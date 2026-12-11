#ifndef UTIL_H
#define UTIL_H

#include <stddef.h>
#include <sys/types.h>

/* Growable string buffer used to build JSON responses. */
typedef struct {
    char *data;
    size_t len;
    size_t cap;
} sbuf_t;

void sb_init(sbuf_t *sb);
void sb_free(sbuf_t *sb);
int sb_append(sbuf_t *sb, const char *s);
int sb_printf(sbuf_t *sb, const char *fmt, ...) __attribute__((format(printf, 2, 3)));
int sb_json_string(sbuf_t *sb, const char *s);

/* Percent-decode src into dst. Returns 0 on success, -1 on malformed input,
 * embedded NUL (%00), or if dst is too small. */
int url_decode(const char *src, char *dst, size_t dstsz, int plus_is_space);

/* Look up key in a query string ("a=1&b=2").
 * Returns 0 if found (value decoded into out), 1 if missing, -1 if malformed. */
int query_get(const char *query, const char *key, char *out, size_t outsz);

/* Resolve rel beneath base_real (an already-realpath'd directory).
 * Succeeds only if the target exists and its real path stays inside base_real.
 * Returns 0 on success, -1 otherwise. */
int safe_resolve(const char *base_real, const char *rel, char *out, size_t outsz);

int write_all(int fd, const void *buf, size_t len);

#endif
