#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>

#include "files.h"
#include "server.h"
#include "web.h"

server_config_t g_cfg = {
    .bind_addr = "0.0.0.0",
    .port = 8080,
    .share_dir = "./share",
    .web_dir = "./web",
    .user = NULL,
    .pass = NULL,
    .max_threads = 16,
    .max_upload = 1024LL * 1024LL * 1024LL,
};

static void usage(const char *prog)
{
    fprintf(stderr,
        "usage: %s [options]\n"
        "  -b ADDR   bind address (default 0.0.0.0)\n"
        "  -p PORT   port (default 8080)\n"
        "  -r DIR    folder to share in the Files tab (default ./share)\n"
        "  -w DIR    web front-end folder (default ./web)\n"
        "  -u USER   require HTTP basic auth with this user name\n"
        "            the password is read from the BBB_PASS environment variable\n"
        "  -m MB     maximum upload size in MB (default 1024)\n"
        "  -t N      maximum concurrent connections (default 16)\n",
        prog);
}

int main(int argc, char **argv)
{
    int opt;
    while ((opt = getopt(argc, argv, "b:p:r:w:u:m:t:h")) != -1) {
        switch (opt) {
        case 'b': g_cfg.bind_addr = optarg; break;
        case 'p': g_cfg.port = atoi(optarg); break;
        case 'r': g_cfg.share_dir = optarg; break;
        case 'w': g_cfg.web_dir = optarg; break;
        case 'u': g_cfg.user = optarg; break;
        case 'm': g_cfg.max_upload = atoll(optarg) * 1024LL * 1024LL; break;
        case 't': g_cfg.max_threads = atoi(optarg); break;
        default:
            usage(argv[0]);
            return 2;
        }
    }

    g_cfg.pass = getenv("BBB_PASS");
    if (g_cfg.user && !g_cfg.pass) {
        fprintf(stderr, "error: -u needs the password in the BBB_PASS environment variable\n");
        return 2;
    }
    if (g_cfg.port <= 0 || g_cfg.port > 65535) {
        fprintf(stderr, "error: port must be 1-65535\n");
        return 2;
    }
    if (g_cfg.max_threads < 1 || g_cfg.max_upload <= 0) {
        fprintf(stderr, "error: -t and -m must be positive\n");
        return 2;
    }

    /* A client disconnecting mid-download must not kill the server. */
    signal(SIGPIPE, SIG_IGN);

    if (files_init(g_cfg.share_dir) != 0)
        return 1;
    if (web_init(g_cfg.web_dir) != 0)
        return 1;
    return server_run();
}
