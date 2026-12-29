#ifndef SYSTEM_H
#define SYSTEM_H

#include "http.h"

/* The System tab. Routes live under /api/system/:
 *   GET  stats     live board numbers from /proc and /sys, as JSON
 */
void system_handle(http_req_t *req, const char *action);

#endif
