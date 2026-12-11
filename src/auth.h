#ifndef AUTH_H
#define AUTH_H

/* Returns 1 if the request may proceed. Always 1 when no user is configured.
 * authorization is the raw Authorization header value (may be empty). */
int auth_ok(const char *authorization);

#endif
