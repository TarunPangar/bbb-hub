#include <stddef.h>
#include <strings.h>

#include "mime.h"

static const struct {
    const char *ext;
    const char *type;
} table[] = {
    { "html", "text/html; charset=utf-8" },
    { "htm",  "text/html; charset=utf-8" },
    { "css",  "text/css; charset=utf-8" },
    { "js",   "text/javascript; charset=utf-8" },
    { "mjs",  "text/javascript; charset=utf-8" },
    { "json", "application/json" },
    { "txt",  "text/plain; charset=utf-8" },
    { "png",  "image/png" },
    { "jpg",  "image/jpeg" },
    { "jpeg", "image/jpeg" },
    { "gif",  "image/gif" },
    { "webp", "image/webp" },
    { "svg",  "image/svg+xml" },
    { "ico",  "image/x-icon" },
    { "pdf",  "application/pdf" },
};

const char *mime_for_ext(const char *ext)
{
    if (!ext)
        return "application/octet-stream";
    for (size_t i = 0; i < sizeof table / sizeof table[0]; i++) {
        if (strcasecmp(ext, table[i].ext) == 0)
            return table[i].type;
    }
    return "application/octet-stream";
}
