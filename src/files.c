#include <ctype.h>
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/stat.h>
#include <unistd.h>

#include "files.h"
#include "http.h"
#include "mime.h"
#include "server.h"
#include "util.h"

#define MAX_ENTRIES   5000
#define UPLOAD_CHUNK  65536
#define NAME_MAX_LEN  200   /* leaves room for the ".name.PID-N.part" temp name */

enum { KIND_FILE, KIND_DIR, KIND_LINK, KIND_OTHER };

typedef struct {
    char name[256];
    int kind;
    long long size;
    long long mtime;
} entry_t;

static char share_real[PATH_MAX];
static atomic_uint upload_seq;     /* makes each temp file name unique */

int files_init(const char *share_dir)
{
    if (!realpath(share_dir, share_real)) {
        perror(share_dir);
        return -1;
    }
    struct stat st;
    if (stat(share_real, &st) != 0 || !S_ISDIR(st.st_mode)) {
        fprintf(stderr, "share path is not a directory: %s\n", share_dir);
        return -1;
    }
    return 0;
}

/* Names may not start with '.', which blocks ".." and hides temp files. */
static int valid_name(const char *n)
{
    size_t len = strlen(n);
    if (len == 0 || len > NAME_MAX_LEN || n[0] == '.')
        return 0;
    for (const unsigned char *p = (const unsigned char *)n; *p; p++) {
        if (*p == '/' || *p == '\\' || *p < 0x20 || *p == 0x7f)
            return 0;
    }
    return 1;
}

static int is_dir(const char *path)
{
    struct stat st;
    return stat(path, &st) == 0 && S_ISDIR(st.st_mode);
}

static int resolve_dir(const char *rel, char *out, size_t sz)
{
    return safe_resolve(share_real, rel, out, sz) == 0 && is_dir(out) ? 0 : -1;
}

static const char *kind_name(int kind)
{
    switch (kind) {
    case KIND_DIR:   return "dir";
    case KIND_LINK:  return "link";
    case KIND_OTHER: return "other";
    default:         return "file";
    }
}

static int cmp_entries(const void *a, const void *b)
{
    const entry_t *x = a, *y = b;
    int xd = x->kind == KIND_DIR, yd = y->kind == KIND_DIR;
    if (xd != yd)
        return yd - xd;
    return strcasecmp(x->name, y->name);
}

static void do_list(http_req_t *req, const char *rel)
{
    if (strcmp(req->method, "GET") != 0) {
        http_send_error(req->fd, 405, "use GET", NULL);
        return;
    }
    char dir[PATH_MAX];
    if (resolve_dir(rel, dir, sizeof dir) != 0) {
        http_send_error(req->fd, 404, "folder not found", NULL);
        return;
    }
    DIR *d = opendir(dir);
    if (!d) {
        http_send_error(req->fd, 403, "cannot read folder", NULL);
        return;
    }

    entry_t *ents = NULL;
    size_t n = 0, cap = 0;
    int truncated = 0;
    struct dirent *de;
    while ((de = readdir(d))) {
        if (de->d_name[0] == '.')
            continue;               /* hides dotfiles, ".." and ".part" uploads */
        if (n == MAX_ENTRIES) {
            truncated = 1;
            break;
        }
        if (n == cap) {
            size_t nc = cap ? cap * 2 : 64;
            entry_t *p = realloc(ents, nc * sizeof *ents);
            if (!p) {
                truncated = 1;
                break;
            }
            ents = p;
            cap = nc;
        }

        char full[PATH_MAX];
        if (snprintf(full, sizeof full, "%s/%s", dir, de->d_name) >= (int)sizeof full)
            continue;
        struct stat st;
        if (lstat(full, &st) != 0)
            continue;

        entry_t *e = &ents[n];
        snprintf(e->name, sizeof e->name, "%s", de->d_name);
        e->kind = KIND_OTHER;
        e->size = st.st_size;
        e->mtime = (long long)st.st_mtime;

        if (S_ISREG(st.st_mode)) {
            e->kind = KIND_FILE;
        } else if (S_ISDIR(st.st_mode)) {
            e->kind = KIND_DIR;
        } else if (S_ISLNK(st.st_mode)) {
            struct stat t;
            if (stat(full, &t) == 0) {
                e->kind = S_ISDIR(t.st_mode) ? KIND_DIR : S_ISREG(t.st_mode) ? KIND_FILE : KIND_OTHER;
                e->size = t.st_size;
            } else {
                e->kind = KIND_LINK;    /* broken link */
            }
        }
        n++;
    }
    closedir(d);
    if (n)
        qsort(ents, n, sizeof *ents, cmp_entries);

    sbuf_t sb;
    sb_init(&sb);
    sb_append(&sb, "{\"path\":");
    sb_json_string(&sb, rel);
    sb_append(&sb, ",\"entries\":[");
    for (size_t i = 0; i < n; i++) {
        if (i)
            sb_append(&sb, ",");
        sb_append(&sb, "{\"name\":");
        sb_json_string(&sb, ents[i].name);
        sb_printf(&sb, ",\"type\":\"%s\",\"size\":%lld,\"mtime\":%lld}",
                  kind_name(ents[i].kind), ents[i].size, ents[i].mtime);
    }
    sb_printf(&sb, "],\"truncated\":%s}", truncated ? "true" : "false");

    http_send_json(req->fd, 200, sb.data ? sb.data : "{}");
    sb_free(&sb);
    free(ents);
}

/* Replace characters that could break the Content-Disposition header. */
static void make_ascii_filename(const char *in, char *out, size_t outsz)
{
    size_t i = 0;
    for (; in[i] && i + 1 < outsz; i++) {
        unsigned char c = (unsigned char)in[i];
        out[i] = (c < 0x80 && (isalnum(c) || c == '.' || c == '_' || c == '-' || c == ' '))
                     ? (char)c : '_';
    }
    out[i] = '\0';
}

/* Parse a run of digits. Returns -1 if there are none or too many. */
static long long parse_num(const char **s)
{
    long long v = 0;
    int digits = 0;
    while (isdigit((unsigned char)**s)) {
        if (++digits > 18)
            return -1;
        v = v * 10 + (*(*s)++ - '0');
    }
    return digits ? v : -1;
}

/* Parse a single "bytes=a-b", "bytes=a-" or "bytes=-n" range against a file of
 * the given size. Returns 1 with first/last set, 0 to send the whole file
 * (no header, or a form we do not support), -1 if it cannot be satisfied. */
static int parse_range(const char *h, long long size, long long *first, long long *last)
{
    if (strncmp(h, "bytes=", 6) != 0)
        return 0;
    const char *p = h + 6;
    long long a = -1, b = -1;
    if (*p != '-' && (a = parse_num(&p)) < 0)
        return 0;
    if (*p++ != '-')
        return 0;
    if (*p != '\0' && ((b = parse_num(&p)) < 0 || *p != '\0'))
        return 0;

    if (a < 0) {                        /* suffix: the last b bytes */
        if (b < 0)
            return 0;
        if (b == 0 || size == 0)
            return -1;
        *first = b < size ? size - b : 0;
        *last = size - 1;
        return 1;
    }
    if (b >= 0 && b < a)
        return 0;
    if (a >= size)
        return -1;
    *first = a;
    *last = (b < 0 || b >= size) ? size - 1 : b;
    return 1;
}

/* Types the browser may render in place. HTML is left out on purpose: it would
 * run scripts on this origin. SVG is allowed but sandboxed by the caller. */
static int can_show_inline(const char *type)
{
    return strncmp(type, "image/", 6) == 0 || strncmp(type, "video/", 6) == 0 ||
           strncmp(type, "audio/", 6) == 0 || strcmp(type, "application/pdf") == 0;
}

static void do_download(http_req_t *req, const char *rel, const char *query)
{
    if (strcmp(req->method, "GET") != 0) {
        http_send_error(req->fd, 405, "use GET", NULL);
        return;
    }
    char real[PATH_MAX];
    if (safe_resolve(share_real, rel, real, sizeof real) != 0) {
        http_send_error(req->fd, 404, "file not found", NULL);
        return;
    }
    int fd = open(real, O_RDONLY);
    if (fd < 0) {
        http_send_error(req->fd, 404, "file not found", NULL);
        return;
    }
    struct stat st;
    if (fstat(fd, &st) != 0 || !S_ISREG(st.st_mode)) {
        close(fd);
        http_send_error(req->fd, 400, "not a file", NULL);
        return;
    }

    const char *base = strrchr(real, '/');
    base = base ? base + 1 : real;
    const char *dot = strrchr(base, '.');
    const char *type = mime_for_ext(dot ? dot + 1 : NULL);

    char flag[8] = "";
    int want_inline = query_get(query, "inline", flag, sizeof flag) == 0 && strcmp(flag, "1") == 0;
    int show_inline = want_inline && can_show_inline(type);
    int is_svg = strcmp(type, "image/svg+xml") == 0;

    char safe[256];
    make_ascii_filename(base, safe, sizeof safe);

    long long size = st.st_size, first = 0, last = size - 1;
    int ranged = parse_range(req->range, size, &first, &last);

    char extra[512];
    if (ranged < 0) {
        snprintf(extra, sizeof extra, "Content-Range: bytes */%lld\r\n", size);
        http_send_error(req->fd, 416, "range not satisfiable", extra);
        close(fd);
        return;
    }

    char content_range[96] = "";
    if (ranged)
        snprintf(content_range, sizeof content_range,
                 "Content-Range: bytes %lld-%lld/%lld\r\n", first, last, size);
    snprintf(extra, sizeof extra,
             "Content-Disposition: %s; filename=\"%s\"\r\n"
             "Accept-Ranges: bytes\r\n%s%s",
             show_inline ? "inline" : "attachment", safe, content_range,
             show_inline && is_svg ? "Content-Security-Policy: sandbox\r\n" : "");

    long long length = ranged ? last - first + 1 : size;
    if (lseek(fd, (off_t)first, SEEK_SET) == (off_t)-1) {
        close(fd);
        http_send_error(req->fd, 500, "cannot read file", NULL);
        return;
    }
    if (http_send_head(req->fd, ranged ? 206 : 200,
                       show_inline ? type : "application/octet-stream", length, extra) == 0)
        http_send_fd(req->fd, fd, length);
    close(fd);
}

static void do_upload(http_req_t *req, const char *rel, const char *query)
{
    int fd = req->fd;
    if (strcmp(req->method, "POST") != 0) {
        http_send_error(fd, 405, "use POST", NULL);
        return;
    }
    char name[256];
    if (query_get(query, "name", name, sizeof name) != 0 || !valid_name(name)) {
        http_send_error(fd, 400, "invalid file name", NULL);
        return;
    }
    if (req->content_length < 0) {
        http_send_error(fd, 411, "Content-Length required", NULL);
        return;
    }
    if (req->content_length > g_cfg.max_upload) {
        http_send_error(fd, 413, "file too large", NULL);
        return;
    }
    char dir[PATH_MAX];
    if (resolve_dir(rel, dir, sizeof dir) != 0) {
        http_send_error(fd, 404, "folder not found", NULL);
        return;
    }

    /* Write to a hidden temp file, then rename, so a failed upload never
     * leaves a half-written file under the real name. The temp name is unique
     * because a retry can arrive while the broken first attempt still waits for
     * its timeout, and that one deletes its temp file when it ends. */
    char final_path[PATH_MAX], tmp_path[PATH_MAX];
    if (snprintf(final_path, sizeof final_path, "%s/%s", dir, name) >= (int)sizeof final_path ||
        snprintf(tmp_path, sizeof tmp_path, "%s/.%s.%ld-%u.part", dir, name,
                 (long)getpid(), atomic_fetch_add(&upload_seq, 1)) >= (int)sizeof tmp_path) {
        http_send_error(fd, 400, "file name too long", NULL);
        return;
    }
    struct stat st;
    if (lstat(final_path, &st) == 0 && S_ISDIR(st.st_mode)) {
        http_send_error(fd, 409, "a folder with that name exists", NULL);
        return;
    }

    int out = open(tmp_path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0644);
    if (out < 0) {
        http_send_error(fd, 500, "cannot create file", NULL);
        return;
    }

    char *buf = malloc(UPLOAD_CHUNK);
    int ok = buf != NULL;
    long long left = req->content_length;
    while (ok && left > 0) {
        size_t want = left < UPLOAD_CHUNK ? (size_t)left : UPLOAD_CHUNK;
        ssize_t n = http_read_body(req, buf, want);
        if (n <= 0 || write_all(out, buf, (size_t)n) != 0) {
            ok = 0;
            break;
        }
        left -= n;
    }
    free(buf);
    if (close(out) != 0)
        ok = 0;

    if (!ok) {
        unlink(tmp_path);
        http_send_error(fd, 400, "upload incomplete or disk write failed", NULL);
        return;
    }
    if (rename(tmp_path, final_path) != 0) {
        unlink(tmp_path);
        http_send_error(fd, 500, "could not save file", NULL);
        return;
    }
    http_send_json(fd, 201, "{\"ok\":true}");
}

static void do_mkdir(http_req_t *req, const char *rel, const char *query)
{
    if (strcmp(req->method, "POST") != 0) {
        http_send_error(req->fd, 405, "use POST", NULL);
        return;
    }
    char name[256];
    if (query_get(query, "name", name, sizeof name) != 0 || !valid_name(name)) {
        http_send_error(req->fd, 400, "invalid folder name", NULL);
        return;
    }
    char dir[PATH_MAX], target[PATH_MAX];
    if (resolve_dir(rel, dir, sizeof dir) != 0) {
        http_send_error(req->fd, 404, "folder not found", NULL);
        return;
    }
    if (snprintf(target, sizeof target, "%s/%s", dir, name) >= (int)sizeof target) {
        http_send_error(req->fd, 400, "folder name too long", NULL);
        return;
    }
    if (mkdir(target, 0755) != 0) {
        if (errno == EEXIST)
            http_send_error(req->fd, 409, "already exists", NULL);
        else
            http_send_error(req->fd, 500, "could not create folder", NULL);
        return;
    }
    http_send_json(req->fd, 201, "{\"ok\":true}");
}

void files_handle(http_req_t *req, const char *action, const char *query)
{
    char rel[1024] = "";
    int r = query_get(query, "path", rel, sizeof rel);
    if (r < 0) {
        http_send_error(req->fd, 400, "malformed path parameter", NULL);
        return;
    }
    /* r == 1 means no path parameter, which means the share root. */

    if (strcmp(action, "list") == 0)
        do_list(req, rel);
    else if (strcmp(action, "download") == 0)
        do_download(req, rel, query);
    else if (strcmp(action, "upload") == 0)
        do_upload(req, rel, query);
    else if (strcmp(action, "mkdir") == 0)
        do_mkdir(req, rel, query);
    else
        http_send_error(req->fd, 404, "unknown files action", NULL);
}
