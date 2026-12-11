#include <fcntl.h>
#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

#include "http.h"
#include "mime.h"
#include "util.h"
#include "web.h"

static char web_real[PATH_MAX];

int web_init(const char *web_dir)
{
    if (!realpath(web_dir, web_real)) {
        perror(web_dir);
        return -1;
    }
    return 0;
}

void web_serve(http_req_t *req, const char *urlpath)
{
    char dec[1024];
    if (url_decode(urlpath, dec, sizeof dec, 0) != 0) {
        http_send_error(req->fd, 400, "bad url", NULL);
        return;
    }

    const char *rel = dec;
    if (rel[0] == '\0' || strcmp(rel, "/") == 0)
        rel = "index.html";

    char real[PATH_MAX];
    if (safe_resolve(web_real, rel, real, sizeof real) != 0) {
        http_send_error(req->fd, 404, "not found", NULL);
        return;
    }

    int fd = open(real, O_RDONLY);
    if (fd < 0) {
        http_send_error(req->fd, 404, "not found", NULL);
        return;
    }
    struct stat st;
    if (fstat(fd, &st) != 0 || !S_ISREG(st.st_mode)) {
        close(fd);
        http_send_error(req->fd, 404, "not found", NULL);
        return;
    }

    const char *base = strrchr(real, '/');
    base = base ? base + 1 : real;
    const char *dot = strrchr(base, '.');

    http_send_head(req->fd, 200, mime_for_ext(dot ? dot + 1 : NULL),
                   (long long)st.st_size, "Cache-Control: no-cache\r\n");
    http_send_fd(req->fd, fd, (long long)st.st_size);
    close(fd);
}
