#include <ctype.h>
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <unistd.h>

#include "http.h"
#include "util.h"

#define COPY_CHUNK 65536

static int header_is(const char *name, size_t nlen, const char *want)
{
    size_t wl = strlen(want);
    return nlen == wl && strncasecmp(name, want, wl) == 0;
}

static int parse_request(http_req_t *req)
{
    char *end = req->buf + req->head_len;

    char *line_end = memmem(req->buf, req->head_len, "\r\n", 2);
    if (!line_end)
        return HTTP_ERR_BAD;
    size_t rl = (size_t)(line_end - req->buf);
    if (rl >= 1024)
        return HTTP_ERR_BAD;

    char line[1024];
    memcpy(line, req->buf, rl);
    line[rl] = '\0';

    char version[16];
    if (sscanf(line, "%7s %2047s %15s", req->method, req->target, version) != 3)
        return HTTP_ERR_BAD;
    if (strncmp(version, "HTTP/1.", 7) != 0)
        return HTTP_ERR_BAD;

    /* Header lines run until the blank line that ends the header block. */
    char *cur = line_end + 2;
    while (cur < end - 2) {
        char *eol = memmem(cur, (size_t)(end - cur), "\r\n", 2);
        if (!eol)
            return HTTP_ERR_BAD;
        size_t len = (size_t)(eol - cur);
        char *colon = memchr(cur, ':', len);
        if (!colon)
            return HTTP_ERR_BAD;

        size_t nlen = (size_t)(colon - cur);
        char *v = colon + 1;
        size_t vlen = len - nlen - 1;
        while (vlen && (*v == ' ' || *v == '\t')) { v++; vlen--; }
        while (vlen && (v[vlen - 1] == ' ' || v[vlen - 1] == '\t')) vlen--;

        if (header_is(cur, nlen, "Content-Length")) {
            if (vlen == 0 || vlen > 18)
                return HTTP_ERR_BAD;
            long long cl = 0;
            for (size_t i = 0; i < vlen; i++) {
                if (!isdigit((unsigned char)v[i]))
                    return HTTP_ERR_BAD;
                cl = cl * 10 + (v[i] - '0');
            }
            req->content_length = cl;
        } else if (header_is(cur, nlen, "Authorization")) {
            size_t n = vlen < sizeof req->authorization - 1 ? vlen : sizeof req->authorization - 1;
            memcpy(req->authorization, v, n);
            req->authorization[n] = '\0';
        } else if (header_is(cur, nlen, "Range")) {
            /* A value that does not fit is ignored, which sends the whole file. */
            if (vlen < sizeof req->range) {
                memcpy(req->range, v, vlen);
                req->range[vlen] = '\0';
            }
        } else if (header_is(cur, nlen, "Transfer-Encoding")) {
            return HTTP_ERR_UNSUPPORTED;
        }
        cur = eol + 2;
    }
    return HTTP_OK;
}

int http_read_request(int fd, http_req_t *req)
{
    memset(req, 0, sizeof *req);
    req->fd = fd;
    req->content_length = -1;

    for (;;) {
        if (req->buf_len == sizeof req->buf)
            return HTTP_ERR_TOO_BIG;
        ssize_t n = read(fd, req->buf + req->buf_len, sizeof req->buf - req->buf_len);
        if (n < 0 && errno == EINTR)
            continue;
        if (n <= 0)
            return HTTP_ERR_IO;
        req->buf_len += (size_t)n;
        char *end = memmem(req->buf, req->buf_len, "\r\n\r\n", 4);
        if (end) {
            req->head_len = (size_t)(end - req->buf) + 4;
            break;
        }
    }
    req->body_pos = req->head_len;
    return parse_request(req);
}

ssize_t http_read_body(http_req_t *req, void *out, size_t n)
{
    if (req->body_pos < req->buf_len) {
        size_t avail = req->buf_len - req->body_pos;
        if (avail > n)
            avail = n;
        memcpy(out, req->buf + req->body_pos, avail);
        req->body_pos += avail;
        return (ssize_t)avail;
    }
    for (;;) {
        ssize_t r = read(req->fd, out, n);
        if (r < 0 && errno == EINTR)
            continue;
        return r;
    }
}

static const char *reason_phrase(int status)
{
    switch (status) {
    case 200: return "OK";
    case 201: return "Created";
    case 206: return "Partial Content";
    case 400: return "Bad Request";
    case 401: return "Unauthorized";
    case 403: return "Forbidden";
    case 404: return "Not Found";
    case 405: return "Method Not Allowed";
    case 409: return "Conflict";
    case 411: return "Length Required";
    case 413: return "Payload Too Large";
    case 414: return "URI Too Long";
    case 416: return "Range Not Satisfiable";
    case 431: return "Request Header Fields Too Large";
    case 500: return "Internal Server Error";
    case 501: return "Not Implemented";
    case 507: return "Insufficient Storage";
    default:  return "Unknown";
    }
}

int http_send_head(int fd, int status, const char *content_type,
                   long long length, const char *extra_headers)
{
    char hdr[1024];
    int n = snprintf(hdr, sizeof hdr,
                     "HTTP/1.1 %d %s\r\n"
                     "Content-Type: %s\r\n"
                     "Content-Length: %lld\r\n"
                     "Connection: close\r\n"
                     "X-Content-Type-Options: nosniff\r\n"
                     "%s"
                     "\r\n",
                     status, reason_phrase(status), content_type, length,
                     extra_headers ? extra_headers : "");
    if (n < 0 || (size_t)n >= sizeof hdr)
        return -1;
    return write_all(fd, hdr, (size_t)n);
}

void http_send_json(int fd, int status, const char *json)
{
    size_t len = strlen(json);
    if (http_send_head(fd, status, "application/json; charset=utf-8",
                       (long long)len, NULL) == 0)
        write_all(fd, json, len);
}

void http_send_error(int fd, int status, const char *message, const char *extra_headers)
{
    char body[256];
    int n = snprintf(body, sizeof body, "{\"error\":\"%s\"}", message);
    if (n < 0 || (size_t)n >= sizeof body)
        n = 0;
    if (http_send_head(fd, status, "application/json; charset=utf-8",
                       (long long)n, extra_headers) == 0)
        write_all(fd, body, (size_t)n);
}

int http_send_fd(int sock, int file_fd, long long len)
{
    char *buf = malloc(COPY_CHUNK);
    if (!buf)
        return -1;
    int rc = 0;
    long long left = len;
    while (left > 0) {
        size_t want = left < COPY_CHUNK ? (size_t)left : COPY_CHUNK;
        ssize_t n = read(file_fd, buf, want);
        if (n < 0 && errno == EINTR)
            continue;
        if (n <= 0) {
            rc = -1;
            break;
        }
        if (write_all(sock, buf, (size_t)n) != 0) {
            rc = -1;
            break;
        }
        left -= n;
    }
    free(buf);
    return rc;
}
