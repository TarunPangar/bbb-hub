#!/bin/sh
# Make browser-friendly copies of videos (H.264 8-bit + AAC, at most 1920 wide).
#
#   tools/make-web-video.sh FILE_OR_FOLDER...
#
# For movie.mp4 this writes movie.mp4.web.mp4 next to it, and the viewer plays
# that copy. The original is never changed. Files that browsers can already
# play are skipped. Needs ffmpeg. Run it on a PC: the BBB is too slow.
set -u

command -v ffmpeg >/dev/null && command -v ffprobe >/dev/null ||
    { echo "error: ffmpeg is not installed" >&2; exit 1; }
[ $# -gt 0 ] || { echo "usage: $0 FILE_OR_FOLDER..." >&2; exit 2; }

convert() {
    src=$1
    out=$src.web.mp4
    case $src in *.web.mp4) return 0 ;; esac
    [ -e "$out" ] && { echo "skip (copy exists): $src"; return 0; }

    info=$(ffprobe -v error -select_streams v:0 \
        -show_entries stream=codec_name,pix_fmt -of csv=p=0 "$src" | head -n 1)
    case $info in
        h264,yuv420p*|h264,yuvj420p*|vp8,*|vp9,*|av1,*) echo "skip (plays already): $src"; return 0 ;;
        "") echo "skip (no video stream): $src"; return 0 ;;
    esac

    echo "converting ($info): $src"
    # The name starts with "." so the server hides the file until it is complete.
    tmp=$(dirname -- "$out")/.$(basename -- "$out").part
    if ffmpeg -nostdin -v error -stats -y -i "$src" -map 0:v:0 -map '0:a:0?' \
        -vf "scale='min(1920,iw)':-2,format=yuv420p" \
        -c:v libx264 -preset veryfast -crf 23 -c:a aac -b:a 160k \
        -movflags +faststart -f mp4 "$tmp"; then
        mv -- "$tmp" "$out"
    else
        rm -f -- "$tmp"
        echo "FAILED: $src" >&2
        return 1
    fi
}

status=0
for arg in "$@"; do
    case $arg in -*) arg=./$arg ;; esac
    if [ -d "$arg" ]; then
        list=$(mktemp)
        find "$arg" -type f \( -iname '*.mp4' -o -iname '*.mov' -o -iname '*.mkv' \
            -o -iname '*.m4v' -o -iname '*.avi' \) ! -name '.*' > "$list"
        while IFS= read -r f; do convert "$f" || status=1; done < "$list"
        rm -f -- "$list"
    elif [ -f "$arg" ]; then
        convert "$arg" || status=1
    else
        echo "not found: $arg" >&2
        status=1
    fi
done
exit $status
