#include <arpa/inet.h>
#include <errno.h>
#include <ifaddrs.h>
#include <netinet/in.h>
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>

#include "http.h"
#include "router.h"
#include "server.h"

/* Limits concurrent connection threads so a small board does not run out of memory. */
static pthread_mutex_t slot_mu = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t slot_cv = PTHREAD_COND_INITIALIZER;
static int active_threads = 0;

static void release_slot(void)
{
    pthread_mutex_lock(&slot_mu);
    active_threads--;
    pthread_cond_signal(&slot_cv);
    pthread_mutex_unlock(&slot_mu);
}

static void *conn_thread(void *arg)
{
    int fd = (int)(intptr_t)arg;

    /* Drop idle or stalled clients instead of holding a thread forever. */
    struct timeval tv = { 20, 0 };
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof tv);
    setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof tv);

    http_req_t req;
    int rc = http_read_request(fd, &req);
    if (rc == HTTP_OK)
        router_dispatch(&req);
    else if (rc == HTTP_ERR_TOO_BIG)
        http_send_error(fd, 431, "headers too large", NULL);
    else if (rc == HTTP_ERR_UNSUPPORTED)
        http_send_error(fd, 501, "transfer-encoding is not supported", NULL);
    else if (rc == HTTP_ERR_BAD)
        http_send_error(fd, 400, "bad request", NULL);

    close(fd);
    release_slot();
    return NULL;
}

/* Accept an IPv4 address or an interface name. A name follows the interface
 * when its address changes, and never falls back to all interfaces. */
static int resolve_bind(const char *spec, struct in_addr *out)
{
    if (inet_pton(AF_INET, spec, out) == 1)
        return 0;

    struct ifaddrs *list;
    if (getifaddrs(&list) != 0) {
        perror("getifaddrs");
        return -1;
    }
    int rc = -1;
    for (struct ifaddrs *i = list; i; i = i->ifa_next) {
        if (i->ifa_addr && i->ifa_addr->sa_family == AF_INET && strcmp(i->ifa_name, spec) == 0) {
            *out = ((struct sockaddr_in *)i->ifa_addr)->sin_addr;
            rc = 0;
            break;
        }
    }
    freeifaddrs(list);
    if (rc != 0)
        fprintf(stderr, "cannot listen on %s: not an IPv4 address, or an interface "
                        "that does not exist or has no IPv4 address yet\n", spec);
    return rc;
}

int server_run(void)
{
    int srv = socket(AF_INET, SOCK_STREAM, 0);
    if (srv < 0) {
        perror("socket");
        return 1;
    }

    int one = 1;
    setsockopt(srv, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);

    struct sockaddr_in addr;
    memset(&addr, 0, sizeof addr);
    addr.sin_family = AF_INET;
    addr.sin_port = htons((uint16_t)g_cfg.port);
    if (resolve_bind(g_cfg.bind_addr, &addr.sin_addr) != 0) {
        close(srv);
        return 1;
    }
    if (bind(srv, (struct sockaddr *)&addr, sizeof addr) < 0) {
        perror("bind");
        close(srv);
        return 1;
    }
    if (listen(srv, 64) < 0) {
        perror("listen");
        close(srv);
        return 1;
    }

    char ip[INET_ADDRSTRLEN];
    inet_ntop(AF_INET, &addr.sin_addr, ip, sizeof ip);
    printf("bbb-hub listening on %s:%d\n", ip, g_cfg.port);
    printf("  share: %s\n  web:   %s\n  auth:  %s\n",
           g_cfg.share_dir, g_cfg.web_dir, g_cfg.user ? "basic" : "NONE, anyone who can reach this port has full access");
    fflush(stdout);

    for (;;) {
        int fd = accept(srv, NULL, NULL);
        if (fd < 0) {
            if (errno != EINTR) {
                perror("accept");
                usleep(100000);
            }
            continue;
        }

        pthread_mutex_lock(&slot_mu);
        while (active_threads >= g_cfg.max_threads)
            pthread_cond_wait(&slot_cv, &slot_mu);
        active_threads++;
        pthread_mutex_unlock(&slot_mu);

        pthread_attr_t attr;
        pthread_attr_init(&attr);
        pthread_attr_setdetachstate(&attr, PTHREAD_CREATE_DETACHED);
        pthread_t tid;
        int rc = pthread_create(&tid, &attr, conn_thread, (void *)(intptr_t)fd);
        pthread_attr_destroy(&attr);
        if (rc != 0) {
            close(fd);
            release_slot();
        }
    }
}
