#!/bin/sh
# Install bbb-hub as a systemd service, or update an installed copy.
# Run "make" first, then this script as root on the board.
#
# Optional settings (environment variables):
#   SHARE=/dir       shared folder             (default /srv/bbb-hub/share)
#   BBB_BIND=x       interface or IPv4 address (default tailscale0)
#   BBB_USER=name    login name                (default admin)
#   DESTDIR=/dir     only copy the files there; no user, no service start
#
# BBB_BIND and BBB_USER matter on the first install only. After that, edit
# /etc/bbb-hub/bbb-hub.env, which updates never overwrite.
set -eu

PREFIX=/opt/bbb-hub
CONFIG=/etc/bbb-hub/bbb-hub.env
UNIT=/etc/systemd/system/bbb-hub.service
SHARE=${SHARE:-/srv/bbb-hub/share}
DESTDIR=${DESTDIR:-}

die() { echo "install: $*" >&2; exit 1; }

cd "$(dirname "$0")/.."

case $SHARE in
    /home/*|/root/*|/run/user/*) die "SHARE cannot be under /home or /root: the service is not allowed to see them" ;;
    /*[!A-Za-z0-9/._-]*) die "SHARE may only contain letters, digits and / . _ -" ;;
    /*) ;;
    *) die "SHARE must be an absolute path" ;;
esac
[ -f bbb-hub ] || die "bbb-hub is not built yet, run make first"

if [ -z "$DESTDIR" ]; then
    [ "$(id -u)" = 0 ] || die "run this as root"
    # -h prints the usage text and exits with 2. Anything else means the
    # binary cannot run here, for example because it was built for another CPU.
    rc=0
    ./bbb-hub -h >/dev/null 2>&1 || rc=$?
    [ "$rc" = 2 ] || die "./bbb-hub does not run on this machine, rebuild it for this board"

    if ! id bbb-hub >/dev/null 2>&1; then
        if command -v useradd >/dev/null 2>&1; then
            useradd -r -U -M -d / -s /bin/false bbb-hub
        else
            addgroup -S bbb-hub
            adduser -S -D -H -h / -s /bin/false -G bbb-hub bbb-hub
        fi
    fi
fi

# Program and web files. Build the new copy next to the old one, then swap, so
# a failed copy never leaves a half-updated install.
mkdir -p "$DESTDIR$PREFIX"
cp bbb-hub "$DESTDIR$PREFIX/bbb-hub.new"
chmod 755 "$DESTDIR$PREFIX/bbb-hub.new"
rm -rf "$DESTDIR$PREFIX/web.new"
cp -r web "$DESTDIR$PREFIX/web.new"
chmod -R u=rwX,go=rX "$DESTDIR$PREFIX/web.new"
mv -f "$DESTDIR$PREFIX/bbb-hub.new" "$DESTDIR$PREFIX/bbb-hub"
rm -rf "$DESTDIR$PREFIX/web"
mv "$DESTDIR$PREFIX/web.new" "$DESTDIR$PREFIX/web"

# Shared folder. An existing one is left exactly as it is.
if [ ! -d "$DESTDIR$SHARE" ]; then
    mkdir -p "$DESTDIR$SHARE"
    [ -n "$DESTDIR" ] || chown bbb-hub:bbb-hub "$SHARE"
fi

# Config with a random password, on the first install only.
if [ ! -f "$DESTDIR$CONFIG" ]; then
    bind=${BBB_BIND:-tailscale0}
    if [ -z "${BBB_BIND:-}" ] && [ -z "$DESTDIR" ] && [ ! -d /sys/class/net/tailscale0 ]; then
        bind=127.0.0.1
        echo "Note: there is no tailscale0 interface, so BBB_BIND is set to 127.0.0.1."
        echo "      That is right if tailscaled runs with --tun=userspace-networking."
    fi
    pass=$(head -c 512 /dev/urandom | tr -dc 'A-Za-z0-9' | cut -c1-20)
    [ "${#pass}" = 20 ] || die "could not make a random password"
    mkdir -p "$DESTDIR$(dirname "$CONFIG")"
    (
        umask 077
        cat > "$DESTDIR$CONFIG" <<EOF
# bbb-hub settings. After a change: systemctl restart bbb-hub
BBB_USER='${BBB_USER:-admin}'
BBB_PASS='$pass'
# Interface name or IPv4 address to listen on
BBB_BIND='$bind'
BBB_PORT='8080'
EOF
    )
    echo "Created $CONFIG with a random password. To see it: cat $CONFIG"
fi

# Service file. Keep a copy of a unit that was written by hand.
mkdir -p "$DESTDIR$(dirname "$UNIT")"
if [ -f "$DESTDIR$UNIT" ] && ! grep -q 'deploy/install.sh' "$DESTDIR$UNIT"; then
    cp -p "$DESTDIR$UNIT" "$DESTDIR$UNIT.old"
    chmod 600 "$DESTDIR$UNIT.old"      # it may hold a password
    echo "Saved the previous service file as $UNIT.old"
fi
sed -e "s|@PREFIX@|$PREFIX|g" -e "s|@CONFIG@|$CONFIG|g" -e "s|@SHARE@|$SHARE|g" \
    deploy/bbb-hub.service > "$DESTDIR$UNIT"
chmod 644 "$DESTDIR$UNIT"

if [ -n "$DESTDIR" ]; then
    echo "Files staged in $DESTDIR"
    exit 0
fi

systemctl daemon-reload
systemctl enable bbb-hub
systemctl restart bbb-hub
echo "Installed. Check it with: systemctl status bbb-hub"
