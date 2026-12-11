#include <stdio.h>
#include <string.h>
#include <strings.h>

#include "auth.h"
#include "server.h"

static int b64_val(unsigned char c)
{
    if (c >= 'A' && c <= 'Z') return c - 'A';
    if (c >= 'a' && c <= 'z') return c - 'a' + 26;
    if (c >= '0' && c <= '9') return c - '0' + 52;
    if (c == '+') return 62;
    if (c == '/') return 63;
    return -1;
}

/* Decode standard base64. Returns decoded length, or -1 on error. */
static long b64_decode(const char *in, size_t inlen, char *out, size_t outsz)
{
    size_t o = 0;
    unsigned acc = 0;
    int bits = 0;
    for (size_t i = 0; i < inlen; i++) {
        if (in[i] == '=')
            break;
        int v = b64_val((unsigned char)in[i]);
        if (v < 0)
            return -1;
        acc = (acc << 6) | (unsigned)v;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            if (o + 1 >= outsz)
                return -1;
            out[o++] = (char)((acc >> bits) & 0xFF);
        }
    }
    out[o] = '\0';
    return (long)o;
}

int auth_ok(const char *authorization)
{
    if (!g_cfg.user)
        return 1;
    if (strncasecmp(authorization, "Basic ", 6) != 0)
        return 0;

    const char *b64 = authorization + 6;
    char got[600];
    long gl = b64_decode(b64, strlen(b64), got, sizeof got);
    if (gl < 0)
        return 0;

    char want[600];
    int wl = snprintf(want, sizeof want, "%s:%s", g_cfg.user, g_cfg.pass);
    if (wl < 0 || (size_t)wl >= sizeof want)
        return 0;
    if ((size_t)gl != (size_t)wl)
        return 0;

    /* Compare every byte so the response time does not reveal the password. */
    unsigned char diff = 0;
    for (size_t i = 0; i < (size_t)wl; i++)
        diff |= (unsigned char)(got[i] ^ want[i]);
    return diff == 0;
}
