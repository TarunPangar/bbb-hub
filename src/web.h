#ifndef WEB_H
#define WEB_H

#include "http.h"

/* Resolves the front-end folder. Returns 0 on success. */
int web_init(const char *web_dir);

/* Serve a file from the front-end folder. urlpath is the raw, still
 * percent-encoded request path. */
void web_serve(http_req_t *req, const char *urlpath);

#endif
