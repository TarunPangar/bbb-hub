#ifndef HTTP_H
#define HTTP_H

#include <stddef.h>
#include <sys/types.h>

#define HTTP_HEAD_MAX   8192
#define HTTP_TARGET_MAX 2048

typedef struct {
    int fd;
    char method[8];
    char target[HTTP_TARGET_MAX];
    char authorization[512];
    char range[64];             /* raw Range header, empty when absent */
    long long content_length;   /* -1 when the header is absent */
    char buf[HTTP_HEAD_MAX];
    size_t buf_len;             /* bytes received so far */
    size_t head_len;            /* end of the header block within buf */
    size_t body_pos;            /* next unread body byte within buf */
} http_req_t;

enum {
    HTTP_OK = 0,
    HTTP_ERR_IO = -1,
    HTTP_ERR_BAD = -2,
    HTTP_ERR_TOO_BIG = -3,
    HTTP_ERR_UNSUPPORTED = -4,
};

/* Read and parse the request line and headers. Body bytes that arrived with
 * the headers are kept for http_read_body(). */
int http_read_request(int fd, http_req_t *req);

/* Read up to n body bytes. Returns bytes read, 0 on EOF, -1 on error. */
ssize_t http_read_body(http_req_t *req, void *out, size_t n);

/* Send the status line and headers. extra_headers is either NULL or a
 * string of complete "Name: value\r\n" lines. */
int http_send_head(int fd, int status, const char *content_type,
                   long long length, const char *extra_headers);
void http_send_json(int fd, int status, const char *json);
void http_send_error(int fd, int status, const char *message, const char *extra_headers);

/* Stream exactly len bytes from file_fd to the socket. */
int http_send_fd(int sock, int file_fd, long long len);

#endif
