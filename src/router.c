#include <stdio.h>
#include <string.h>

#include "auth.h"
#include "files.h"
#include "http.h"
#include "router.h"
#include "system.h"
#include "web.h"

#define AUTH_CHALLENGE "WWW-Authenticate: Basic realm=\"bbb-hub\", charset=\"UTF-8\"\r\n"

void router_dispatch(http_req_t *req)
{
    char path[1024];
    char query[1024] = "";

    const char *q = strchr(req->target, '?');
    size_t plen = q ? (size_t)(q - req->target) : strlen(req->target);
    if (plen >= sizeof path) {
        http_send_error(req->fd, 414, "uri too long", NULL);
        return;
    }
    memcpy(path, req->target, plen);
    path[plen] = '\0';
    if (q) {
        if (strlen(q + 1) >= sizeof query) {
            http_send_error(req->fd, 414, "uri too long", NULL);
            return;
        }
        strcpy(query, q + 1);
    }

    if (!auth_ok(req->authorization)) {
        http_send_error(req->fd, 401, "authentication required", AUTH_CHALLENGE);
        return;
    }

    if (strncmp(path, "/api/files/", 11) == 0) {
        files_handle(req, path + 11, query);
        return;
    }
    if (strncmp(path, "/api/system/", 12) == 0) {
        system_handle(req, path + 12);
        return;
    }
    if (strncmp(path, "/api/", 5) == 0) {
        http_send_error(req->fd, 404, "unknown api route", NULL);
        return;
    }
    if (strcmp(req->method, "GET") != 0) {
        http_send_error(req->fd, 405, "use GET", NULL);
        return;
    }
    web_serve(req, path);
}
