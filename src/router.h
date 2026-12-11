#ifndef ROUTER_H
#define ROUTER_H

#include "http.h"

/* Authenticate, then dispatch to the File tab, the API, or static files.
 * Future tabs get their own /api/<tab>/ prefix and a branch here. */
void router_dispatch(http_req_t *req);

#endif
