# bbb-hub

A small web app for a BeagleBone Black (or any Linux/macOS machine). The server is written in C using POSIX sockets and threads, and the front end is plain HTML, CSS and JavaScript with no build step. The first tab is **Files**, a browser for a shared folder with in-page preview (images, video, audio, PDF, text and code), list and grid views, search, drag-and-drop upload, and new-folder support. More tabs will be added later.

## Build

Requires `gcc` (or any C11 compiler) and `make`. No other libraries are needed.

```sh
make
```

On the BBB, run this directly on the board. The build takes a few seconds.

## Run

```sh
mkdir -p share
./bbb-hub -r ./share -w ./web -p 8080
```

Then open `http://<board-ip>:8080/` in a browser.

### Options

| Flag | Meaning | Default |
|------|---------|---------|
| `-b ADDR` | Bind address | `0.0.0.0` |
| `-p PORT` | Port | `8080` |
| `-r DIR` | Folder shown in the Files tab | `./share` |
| `-w DIR` | Front-end folder | `./web` |
| `-u USER` | Require login with this user name | off |
| `-m MB` | Max upload size | `1024` |
| `-t N` | Max concurrent connections | `16` |

The password for `-u` is read from the `BBB_PASS` environment variable, not from a flag, so it does not show up in `ps`:

```sh
BBB_PASS='choose-a-password' ./bbb-hub -r /media/share -u tarun
```

**Turn on `-u` before you expose the board beyond your LAN.** Without it, anyone who can reach the port can read and write the shared folder. The login uses HTTP Basic auth, so use it only on a LAN or behind HTTPS. It does not encrypt traffic.

### Run at boot (systemd)

Create `/etc/systemd/system/bbb-hub.service`:

```ini
[Unit]
Description=bbb-hub
After=network-online.target

[Service]
WorkingDirectory=/home/debian/bbb-hub
Environment=BBB_PASS=choose-a-password
ExecStart=/home/debian/bbb-hub/bbb-hub -r /media/share -w /home/debian/bbb-hub/web -u tarun -p 8080
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

Then run `sudo systemctl enable --now bbb-hub`. Adjust the paths to match where you cloned the repo.

## Files tab API

All routes are under `/api/files/`. Paths are relative to the shared folder.

| Method | Route | Purpose |
|--------|-------|---------|
| GET | `list?path=DIR` | JSON listing of a folder |
| GET | `download?path=FILE` | Download a file (`&inline=1` previews images, video, audio and PDF). Supports one `Range` |
| POST | `upload?path=DIR&name=NAME` | Upload a file; send the raw body with `Content-Length` |
| POST | `mkdir?path=DIR&name=NAME` | Create a folder |

Safety rules:
- Every path is resolved with `realpath()`. A request is refused if the real location is outside the shared folder, so `..`, encoded `%2e%2e`, and symlinks that point outside all fail.
- Names may not start with `.` or contain `/` or `\`. Dotfiles are hidden from listings.
- Uploads go to a hidden `.name.part` file and are renamed only when complete.
- HTML never renders inline. SVG renders inline only with `Content-Security-Policy: sandbox`, so its scripts do not run. Downloads use `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`.

## Videos that do not play

Browsers cannot decode some formats. HEVC (H.265) from phones and drones often gives sound but no picture. On a PC with `ffmpeg`, make a copy that plays:

```sh
tools/make-web-video.sh path/to/video.MP4    # or a whole folder
```

This writes `video.MP4.web.mp4` next to the original, and the viewer plays it in place of the original. The original is not changed, and Download still gives you the original.

## Design

[docs/design.drawio](docs/design.drawio) explains the server, the file preview, video playback and the git flow as flow charts. Open it at [app.diagrams.net](https://app.diagrams.net) or in the draw.io desktop app, then click the purple boxes to move between pages.

## Adding a tab later

1. Add an entry to `tabs` in `web/app.js` with a `mount(container)` function.
2. Add a backend module, for example `src/notes.c`, with a handler.
3. Add a branch for its `/api/<name>/` prefix in `src/router.c`.

The Makefile picks up new `src/*.c` files automatically.

## Platforms

- **BBB and other Linux (ARM or x86):** supported. The code uses only POSIX and glibc.
- **macOS:** should build with `make`. It is not tested.
- **Windows:** not supported directly. Use WSL, which runs Linux.

Only IPv4 is supported right now.

## Layout

```
src/        C server (http, router, auth, files, web, mime, util)
web/        front end (index.html, app.js, style.css)
Makefile
```
