#ifndef SERVER_H
#define SERVER_H

typedef struct {
    const char *bind_addr;      /* IPv4 address or interface name */
    int port;
    const char *share_dir;      /* folder the File tab exposes */
    const char *web_dir;        /* folder with the HTML/JS/CSS front end */
    const char *user;           /* NULL only when login is turned off with -n */
    const char *pass;           /* read from BBB_PASS, never from argv */
    int max_threads;            /* cap on concurrent connections */
    long long max_upload;       /* bytes */
} server_config_t;

extern server_config_t g_cfg;

int server_run(void);

#endif
