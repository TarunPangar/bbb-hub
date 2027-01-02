# bbb-hub

A small home hub for the BeagleBone Black: one C program that serves a web page for your files and your board's health. It needs no libraries beyond glibc, no database and no front-end build step.

**Files tab**
- Browse a shared folder in list or grid view, with search and sorting
- Preview images, video, audio, PDF, text and code in the page
- Upload by button or drag and drop, create folders, and seek in videos (HTTP `Range`)
- Uploads of many files continue after a lost connection, and skip files that are already there

**System tab**
- Live CPU, load, memory, storage, temperature and uptime
- Charts of CPU use and network traffic for the last 5 minutes
- Address, speed and totals for each network interface

**Safe by default**
- Login is required, and the server does not start without a password
- Listens on `127.0.0.1` unless you choose an address or an interface such as `tailscale0`
- Runs as its own user in a locked-down systemd service

## Contents

[How it works](#how-it-works) ·
[Quick start](#quick-start) ·
[Build](#build) ·
[Install on the board](#install-on-the-board) ·
[Troubleshooting](#troubleshooting) ·
[Command line options](#command-line-options) ·
[API](#api) ·
[Videos that do not play](#videos-that-do-not-play) ·
[Development](#development)

## How it works

```mermaid
flowchart LR
    B[Browser] -->|HTTP over Tailscale| S[server.c<br>one thread per connection]
    S --> H[http.c<br>parse request] --> A[auth.c<br>login] --> R[router.c]
    R -->|"/api/files/"| F[files.c] --> D[(shared folder)]
    R -->|"/api/system/"| Y[system.c] --> P["/proc and /sys"]
    R -->|everything else| W[web.c] --> U["web/ front end"]
```

Each connection gets its own POSIX thread, up to a limit, so a small board does not run out of memory. The server keeps no state for the System tab: it sends raw kernel counters and the browser turns them into percentages and rates.

## Quick start

To try it on any Linux machine with `gcc` and `make`:

```sh
make run
```

Open `http://127.0.0.1:8080/`. This serves `./share` with no login, and only programs on the same machine can reach it.

## Build

On the board, or for the machine you are on:

```sh
make
```

To cross-compile for the BeagleBone on a PC, give the toolchain prefix, including the last `-`:

```sh
make clean
make CROSS_COMPILE=/path/to/toolchain/bin/arm-none-linux-gnueabihf-
file bbb-hub        # should say: ELF 32-bit LSB executable, ARM
```

Run `make clean` whenever you switch between ARM and PC builds, because both use the same `build/` folder. The toolchain's glibc must not be newer than the one on the board.

## Install on the board

Copy the repo to the board, with a `bbb-hub` binary built for ARM (see [Build](#build)). Then run this as root:

```sh
make install
```

If the board has no `make`, run `sh deploy/install.sh`. The script:

- creates a `bbb-hub` system user with no shell and no special rights,
- copies the program and web files to `/opt/bbb-hub`,
- creates the shared folder `/srv/bbb-hub/share`,
- writes `/etc/bbb-hub/bbb-hub.env` with the login name `admin` and a random password,
- installs `bbb-hub.service`, starts it, and enables it at boot.

See the password with `cat /etc/bbb-hub/bbb-hub.env`, then open `http://<tailscale-ip>:8080/`.

To update, build again and run `make install` again. It keeps your settings and files. To use another shared folder, run `SHARE=/media/share sh deploy/install.sh`, and pass the same `SHARE` when you update. The `bbb-hub` user needs write access to that folder.

### Moving from an older setup

The service can no longer see `/home` or `/root`, so move the files and give them to the new user:

```sh
mv /home/root/share/* /srv/bbb-hub/share/
chown -R bbb-hub:bbb-hub /srv/bbb-hub/share
```

An older `bbb-hub.service` is saved as `bbb-hub.service.old`.

### Settings

Edit `/etc/bbb-hub/bbb-hub.env`, then run `systemctl restart bbb-hub`.

| Setting | Meaning | First value |
|---------|---------|-------------|
| `BBB_USER` | Login name | `admin` |
| `BBB_PASS` | Password | random |
| `BBB_BIND` | Interface name or IPv4 address to listen on | `tailscale0` |
| `BBB_PORT` | Port | `8080` |

With `tailscale0`, only devices on your Tailscale network can connect, and Tailscale encrypts the traffic. If that interface has no address yet after boot, the service tries again every 5 seconds.

If `tailscaled` runs with `--tun=userspace-networking`, there is no `tailscale0` interface. Use `127.0.0.1` then: `tailscaled` passes incoming connections to it.

The login uses HTTP Basic auth, which does not encrypt anything. If you listen on a LAN address or `0.0.0.0`, others on that network can read the password.

## Troubleshooting

Start with `systemctl status bbb-hub` and `journalctl -u bbb-hub -n 30`.

| Message or symptom | Cause and fix |
|--------------------|---------------|
| `login needs a user name ... and a password` | `BBB_USER` or `BBB_PASS` is empty in the settings file. The service does not retry after this, so restart it once fixed |
| `cannot listen on tailscale0` | Tailscale is not up yet, or it runs without that interface. See [Settings](#settings) |
| `bind: Address already in use` | Another program uses the port. Change `BBB_PORT` |
| `./bbb-hub does not run on this machine` | The binary was built for another CPU, or needs a newer glibc. Rebuild it |
| Uploads fail in a folder you moved in | The `bbb-hub` user does not own it. Run the `chown` command above |
| No temperature tile | The kernel has no thermal sensor in `/sys/class/thermal` |

## Command line options

| Flag | Meaning | Default |
|------|---------|---------|
| `-b ADDR` | IPv4 address or interface name to listen on | `127.0.0.1` |
| `-p PORT` | Port | `8080` |
| `-r DIR` | Folder shown in the Files tab | `./share` |
| `-w DIR` | Front-end folder | `./web` |
| `-u USER` | Login name | `BBB_USER` variable |
| `-n` | No login | off |
| `-m MB` | Max upload size | `1024` |
| `-t N` | Max concurrent connections | `16` |

The password is read only from the `BBB_PASS` environment variable, not from a flag, so it does not show up in `ps`. Without a name and a password the server does not start, unless you pass `-n`.

## API

Every route needs the login, unless the server runs with `-n`.

### System tab API

`GET /api/system/stats` returns one JSON object. CPU and network values are counters since boot, so take two samples and subtract them to get a percentage or a rate. `uptime_ms` is the time to divide by.

| Field | Source |
|-------|--------|
| `cpu.busy`, `cpu.total` | `/proc/stat`, in ticks |
| `cpu.mhz` | cpufreq in `/sys` (left out if missing) |
| `load` | `/proc/loadavg` |
| `mem` | `/proc/meminfo`, in bytes |
| `disks` | `statvfs()` on `/` and the shared folder, in bytes |
| `temp` | hottest `/sys/class/thermal` sensor (left out if there is none) |
| `net` | `/proc/net/dev` and `getifaddrs()`, in bytes |

The page asks every 2 seconds, and only while the System tab is visible.

Example:

```sh
curl -u admin http://<tailscale-ip>:8080/api/system/stats
```

### Files tab API

All routes are under `/api/files/`. Paths are relative to the shared folder.

| Method | Route | Purpose |
|--------|-------|---------|
| GET | `list?path=DIR` | JSON listing of a folder |
| GET | `download?path=FILE` | Download a file (`&inline=1` previews images, video, audio and PDF). Supports one `Range` |
| POST | `upload?path=DIR&name=NAME` | Upload a file; send the raw body with `Content-Length` |
| POST | `mkdir?path=DIR&name=NAME` | Create a folder |

Safety rules for files:
- Every path is resolved with `realpath()`. A request is refused if the real location is outside the shared folder, so `..`, encoded `%2e%2e`, and symlinks that point outside all fail.
- Names may not start with `.` or contain `/` or `\`. Dotfiles are hidden from listings.
- Uploads go to a hidden `.part` file and are renamed only when complete.
- HTML never renders inline. SVG renders inline only with `Content-Security-Policy: sandbox`, so its scripts do not run. Downloads use `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`.

## Videos that do not play

Browsers cannot decode some formats. HEVC (H.265) from phones and drones often gives sound but no picture. On a PC with `ffmpeg`, make a copy that plays:

```sh
tools/make-web-video.sh path/to/video.MP4    # or a whole folder
```

This writes `video.MP4.web.mp4` next to the original, and the viewer plays it in place of the original. The original is not changed, and Download still gives you the original.

## Development

### Layout

```
src/        C server
  main.c      options and start-up checks
  server.c    listening socket and connection threads
  http.c      request parsing and responses
  auth.c      login check
  router.c    sends each URL to its module
  files.c     Files tab API
  system.c    System tab API
  web.c       serves the front end
web/        front end: index.html, app.js, style.css
deploy/     systemd unit and install script
tools/      make-web-video.sh
docs/       design flow charts
```

### Adding a tab

1. Add an entry to `tabs` in `web/app.js` with a `mount(container)` function.
2. Add a backend module, for example `src/notes.c`, with a handler.
3. Add a branch for its `/api/<name>/` prefix in `src/router.c`.

The Makefile picks up new `src/*.c` files automatically.

### Design charts

[docs/design.drawio](docs/design.drawio) explains the server, the file preview, video playback and the git flow as flow charts. Open it at [app.diagrams.net](https://app.diagrams.net) or in the draw.io desktop app, then click the purple boxes to move between pages.

### Branches

The repo uses git flow. Work starts on a `feature/*` branch from `develop`, and reaches `main` through a `release/*` branch and a pull request.

### Platforms

- **BBB and other Linux (ARM or x86):** supported. The code uses only POSIX and glibc.
- **macOS:** no longer supported, because the System tab reads Linux `/proc` and `/sys`.
- **Windows:** not supported directly. Use WSL, which runs Linux.

Only IPv4 is supported right now.
