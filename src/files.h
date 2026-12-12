#ifndef FILES_H
#define FILES_H

#include "http.h"

/* The File tab. Routes live under /api/files/ and are dispatched here by action:
 *   GET  list      ?path=DIR
 *   GET  download  ?path=FILE[&inline=1]   (inline: image, video, audio, PDF)
 *   POST upload    ?path=DIR&name=NAME     (raw body, Content-Length required)
 *   POST mkdir     ?path=DIR&name=NAME
 */
int files_init(const char *share_dir);
void files_handle(http_req_t *req, const char *action, const char *query);

#endif
