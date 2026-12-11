#ifndef MIME_H
#define MIME_H

/* ext is the extension without the dot, or NULL. Unknown types map to
 * application/octet-stream. */
const char *mime_for_ext(const char *ext);

#endif
