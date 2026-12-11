#include <errno.h>
#include <limits.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <ctype.h>
#include <unistd.h>

#include "util.h"

void sb_init(sbuf_t *sb)
{
    sb->data = NULL;
    sb->len = 0;
    sb->cap = 0;
}

void sb_free(sbuf_t *sb)
{
    free(sb->data);
    sb_init(sb);
}

static int sb_reserve(sbuf_t *sb, size_t extra)
{
    if (sb->len + extra + 1 <= sb->cap)
        return 0;
    size_t ncap = sb->cap ? sb->cap : 256;
    while (ncap < sb->len + extra + 1)
        ncap *= 2;
    char *p = realloc(sb->data, ncap);
    if (!p)
        return -1;
    sb->data = p;
    sb->cap = ncap;
    return 0;
}

int sb_append(sbuf_t *sb, const char *s)
{
    size_t n = strlen(s);
    if (sb_reserve(sb, n) != 0)
        return -1;
    memcpy(sb->data + sb->len, s, n);
    sb->len += n;
    sb->data[sb->len] = '\0';
    return 0;
}

int sb_printf(sbuf_t *sb, const char *fmt, ...)
{
    va_list ap;
    va_start(ap, fmt);
    int n = vsnprintf(NULL, 0, fmt, ap);
    va_end(ap);
    if (n < 0 || sb_reserve(sb, (size_t)n) != 0)
        return -1;
    va_start(ap, fmt);
    vsnprintf(sb->data + sb->len, sb->cap - sb->len, fmt, ap);
    va_end(ap);
    sb->len += (size_t)n;
    return 0;
}

int sb_json_string(sbuf_t *sb, const char *s)
{
    if (sb_append(sb, "\"") != 0)
        return -1;
    for (const unsigned char *p = (const unsigned char *)s; *p; p++) {
        char tmp[8];
        int rc;
        switch (*p) {
        case '"':  rc = sb_append(sb, "\\\""); break;
        case '\\': rc = sb_append(sb, "\\\\"); break;
        case '\n': rc = sb_append(sb, "\\n"); break;
        case '\r': rc = sb_append(sb, "\\r"); break;
        case '\t': rc = sb_append(sb, "\\t"); break;
        default:
            if (*p < 0x20) {
                snprintf(tmp, sizeof tmp, "\\u%04x", *p);
                rc = sb_append(sb, tmp);
            } else {
                tmp[0] = (char)*p;
                tmp[1] = '\0';
                rc = sb_append(sb, tmp);
            }
        }
        if (rc != 0)
            return -1;
    }
    return sb_append(sb, "\"");
}

static int hexval(unsigned char c)
{
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

int url_decode(const char *src, char *dst, size_t dstsz, int plus_is_space)
{
    size_t o = 0;
    for (const char *s = src; *s; s++) {
        char c;
        if (*s == '%') {
            int hi = hexval((unsigned char)s[1]);
            int lo = hi < 0 ? -1 : hexval((unsigned char)s[2]);
            if (hi < 0 || lo < 0)
                return -1;
            c = (char)((hi << 4) | lo);
            if (c == '\0')
                return -1;
            s += 2;
        } else if (plus_is_space && *s == '+') {
            c = ' ';
        } else {
            c = *s;
        }
        if (o + 1 >= dstsz)
            return -1;
        dst[o++] = c;
    }
    dst[o] = '\0';
    return 0;
}

int query_get(const char *query, const char *key, char *out, size_t outsz)
{
    size_t klen = strlen(key);
    const char *p = query;
    while (p && *p) {
        const char *amp = strchr(p, '&');
        size_t seglen = amp ? (size_t)(amp - p) : strlen(p);
        if (seglen > klen && strncmp(p, key, klen) == 0 && p[klen] == '=') {
            char raw[1024];
            size_t vlen = seglen - klen - 1;
            if (vlen >= sizeof raw)
                return -1;
            memcpy(raw, p + klen + 1, vlen);
            raw[vlen] = '\0';
            return url_decode(raw, out, outsz, 1) == 0 ? 0 : -1;
        }
        if (!amp)
            break;
        p = amp + 1;
    }
    return 1;
}

int safe_resolve(const char *base_real, const char *rel, char *out, size_t outsz)
{
    while (*rel == '/')
        rel++;

    char joined[PATH_MAX];
    char real[PATH_MAX];
    int n = snprintf(joined, sizeof joined, "%s/%s", base_real, rel);
    if (n < 0 || (size_t)n >= sizeof joined)
        return -1;

    /* realpath() resolves "..", "." and symlinks, so the containment check
     * below sees the true location of the target. */
    if (!realpath(joined, real))
        return -1;

    size_t bl = strlen(base_real);
    if (strncmp(real, base_real, bl) != 0)
        return -1;
    /* Reject "/share2" when the base is "/share". */
    if (!(real[bl] == '\0' || real[bl] == '/' || base_real[bl - 1] == '/'))
        return -1;
    if (strlen(real) >= outsz)
        return -1;
    strcpy(out, real);
    return 0;
}

int write_all(int fd, const void *buf, size_t len)
{
    const char *p = buf;
    while (len > 0) {
        ssize_t n = write(fd, p, len);
        if (n < 0) {
            if (errno == EINTR)
                continue;
            return -1;
        }
        p += n;
        len -= (size_t)n;
    }
    return 0;
}
