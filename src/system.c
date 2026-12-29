#include <arpa/inet.h>
#include <dirent.h>
#include <fcntl.h>
#include <ifaddrs.h>
#include <stdio.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/statvfs.h>
#include <sys/utsname.h>
#include <time.h>
#include <unistd.h>

#include "server.h"
#include "system.h"
#include "util.h"

/* Everything here is a plain read of /proc and /sys, with no state kept between
 * requests. CPU and network values are raw counters that only ever grow; the
 * browser subtracts two samples to get a percentage or a rate. That way any
 * number of browsers can poll without disturbing each other. */

/* Read a small text file and strip the trailing newline (or the NUL that ends
 * device tree strings). Returns 0 on success. */
static int read_text(const char *path, char *out, size_t sz)
{
    int fd = open(path, O_RDONLY | O_CLOEXEC);
    if (fd < 0)
        return -1;
    ssize_t n = read(fd, out, sz - 1);
    close(fd);
    if (n <= 0)
        return -1;
    while (n > 0 && (out[n - 1] == '\n' || out[n - 1] == '\0'))
        n--;
    out[n] = '\0';
    return 0;
}

static int read_ll(const char *path, long long *out)
{
    char buf[64];
    return read_text(path, buf, sizeof buf) == 0 && sscanf(buf, "%lld", out) == 1 ? 0 : -1;
}

static void add_identity(sbuf_t *sb)
{
    struct utsname u;
    char model[128];
    if (uname(&u) != 0)
        memset(&u, 0, sizeof u);
    if (read_text("/proc/device-tree/model", model, sizeof model) != 0 &&
        read_text("/sys/class/dmi/id/product_name", model, sizeof model) != 0)
        model[0] = '\0';

    sb_append(sb, "\"host\":");
    sb_json_string(sb, u.nodename);
    sb_append(sb, ",\"model\":");
    sb_json_string(sb, model);
    sb_append(sb, ",\"kernel\":");
    sb_json_string(sb, u.release);
    sb_append(sb, ",\"arch\":");
    sb_json_string(sb, u.machine);

    /* Counter samples are paired with a clock that never jumps. The BBB has no
     * battery-backed clock, so wall time can leap when NTP first syncs. */
    struct timespec ts;
    clock_gettime(CLOCK_BOOTTIME, &ts);
    sb_printf(sb, ",\"uptime_ms\":%lld", (long long)ts.tv_sec * 1000 + ts.tv_nsec / 1000000);
}

static void add_cpu(sbuf_t *sb)
{
    /* First line of /proc/stat, in ticks since boot:
     * cpu user nice system idle iowait irq softirq steal ... */
    unsigned long long v[8] = {0};
    char buf[512];
    if (read_text("/proc/stat", buf, sizeof buf) == 0)
        sscanf(buf, "cpu %llu %llu %llu %llu %llu %llu %llu %llu",
               &v[0], &v[1], &v[2], &v[3], &v[4], &v[5], &v[6], &v[7]);
    unsigned long long total = 0;
    for (int i = 0; i < 8; i++)
        total += v[i];
    unsigned long long idle = v[3] + v[4];   /* waiting for the SD card is idle too */

    sb_printf(sb, ",\"cpu\":{\"cores\":%ld,\"busy\":%llu,\"total\":%llu",
              sysconf(_SC_NPROCESSORS_ONLN), total - idle, total);

    long long khz;
    if (read_ll("/sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq", &khz) == 0)
        sb_printf(sb, ",\"mhz\":%lld", khz / 1000);
    sb_append(sb, "}");

    double l1 = 0, l5 = 0, l15 = 0;
    if (read_text("/proc/loadavg", buf, sizeof buf) == 0)
        sscanf(buf, "%lf %lf %lf", &l1, &l5, &l15);
    sb_printf(sb, ",\"load\":[%.2f,%.2f,%.2f]", l1, l5, l15);
}

static void add_memory(sbuf_t *sb)
{
    long long total = 0, avail = 0, swap_total = 0, swap_free = 0;
    FILE *f = fopen("/proc/meminfo", "re");
    if (f) {
        char line[128];
        while (fgets(line, sizeof line, f)) {
            sscanf(line, "MemTotal: %lld", &total);
            sscanf(line, "MemAvailable: %lld", &avail);
            sscanf(line, "SwapTotal: %lld", &swap_total);
            sscanf(line, "SwapFree: %lld", &swap_free);
        }
        fclose(f);
    }
    /* /proc/meminfo is in kB. MemAvailable counts caches the kernel can drop. */
    sb_printf(sb, ",\"mem\":{\"total\":%lld,\"used\":%lld,\"swap_total\":%lld,\"swap_used\":%lld}",
              total * 1024, (total - avail) * 1024,
              swap_total * 1024, (swap_total - swap_free) * 1024);
}

static void add_disk(sbuf_t *sb, const char *label, const char *path, const char *sep)
{
    struct statvfs s;
    if (statvfs(path, &s) != 0)
        return;
    unsigned long long unit = s.f_frsize;
    unsigned long long used = (unsigned long long)(s.f_blocks - s.f_bfree) * unit;
    /* Like df: leave out the blocks reserved for root. */
    unsigned long long total = used + (unsigned long long)s.f_bavail * unit;
    sb_printf(sb, "%s{\"name\":\"%s\",\"used\":%llu,\"total\":%llu}", sep, label, used, total);
}

static void add_disks(sbuf_t *sb)
{
    struct stat root, share;
    int same = stat("/", &root) == 0 && stat(g_cfg.share_dir, &share) == 0 &&
               root.st_dev == share.st_dev;
    sb_append(sb, ",\"disks\":[");
    add_disk(sb, same ? "Storage" : "System storage", "/", "");
    if (!same)
        add_disk(sb, "Share storage", g_cfg.share_dir, ",");
    sb_append(sb, "]");
}

/* Report the hottest sensor. Many AM335x kernels expose none, and then the
 * field is left out. */
static void add_temperature(sbuf_t *sb)
{
    DIR *d = opendir("/sys/class/thermal");
    if (!d)
        return;
    char hottest[64] = "";
    long long max = 0;
    struct dirent *e;
    while ((e = readdir(d))) {
        if (strncmp(e->d_name, "thermal_zone", 12) != 0)
            continue;
        char path[320], type[64];
        long long milli;
        snprintf(path, sizeof path, "/sys/class/thermal/%s/temp", e->d_name);
        if (read_ll(path, &milli) != 0 || (hottest[0] && milli <= max))
            continue;
        snprintf(path, sizeof path, "/sys/class/thermal/%s/type", e->d_name);
        if (read_text(path, type, sizeof type) != 0 || !type[0])
            snprintf(type, sizeof type, "sensor");
        max = milli;
        strcpy(hottest, type);
    }
    closedir(d);
    if (hottest[0]) {
        sb_printf(sb, ",\"temp\":{\"milli_c\":%lld,\"sensor\":", max);
        sb_json_string(sb, hottest);
        sb_append(sb, "}");
    }
}

static void add_network(sbuf_t *sb)
{
    sb_append(sb, ",\"net\":[");
    struct ifaddrs *addrs = NULL;
    if (getifaddrs(&addrs) != 0)
        addrs = NULL;
    FILE *f = fopen("/proc/net/dev", "re");
    if (f) {
        char line[512];
        const char *sep = "";
        while (fgets(line, sizeof line, f)) {
            /* "  eth0: rx_bytes packets errs drop fifo frame compressed multicast tx_bytes ..." */
            char *colon = strrchr(line, ':');
            if (!colon)
                continue;                       /* the two title lines */
            *colon = '\0';
            const char *name = line + strspn(line, " ");
            unsigned long long rx, tx;
            if (strcmp(name, "lo") == 0 ||
                sscanf(colon + 1, "%llu %*u %*u %*u %*u %*u %*u %*u %llu", &rx, &tx) != 2)
                continue;

            char ip[INET_ADDRSTRLEN] = "";
            for (struct ifaddrs *a = addrs; a; a = a->ifa_next) {
                if (a->ifa_addr && a->ifa_addr->sa_family == AF_INET && strcmp(a->ifa_name, name) == 0) {
                    inet_ntop(AF_INET, &((struct sockaddr_in *)a->ifa_addr)->sin_addr, ip, sizeof ip);
                    break;
                }
            }
            sb_printf(sb, "%s{\"name\":", sep);
            sb_json_string(sb, name);
            sb_printf(sb, ",\"ip\":\"%s\",\"rx\":%llu,\"tx\":%llu}", ip, rx, tx);
            sep = ",";
        }
        fclose(f);
    }
    if (addrs)
        freeifaddrs(addrs);
    sb_append(sb, "]");
}

void system_handle(http_req_t *req, const char *action)
{
    if (strcmp(action, "stats") != 0) {
        http_send_error(req->fd, 404, "unknown system action", NULL);
        return;
    }
    if (strcmp(req->method, "GET") != 0) {
        http_send_error(req->fd, 405, "use GET", NULL);
        return;
    }

    sbuf_t sb;
    sb_init(&sb);
    sb_append(&sb, "{");
    add_identity(&sb);
    add_cpu(&sb);
    add_memory(&sb);
    add_disks(&sb);
    add_temperature(&sb);
    add_network(&sb);
    if (sb_append(&sb, "}") == 0)
        http_send_json(req->fd, 200, sb.data);
    else
        http_send_error(req->fd, 500, "out of memory", NULL);
    sb_free(&sb);
}
