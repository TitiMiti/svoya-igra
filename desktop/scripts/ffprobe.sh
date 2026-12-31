#!/usr/bin/env bash
set -euo pipefail
desktop_root="$1"
version="$2"
if command -v cygpath >/dev/null 2>&1; then desktop_root="$(cygpath -u "$desktop_root")"; fi
work="$desktop_root/.runtime/ffmpeg-build"
mkdir -p "$work" "$desktop_root/.runtime/bin" "$desktop_root/.runtime/notices/ffmpeg"
tar --no-same-owner -xf "$desktop_root/.runtime/sources/ffmpeg-$version.tar.xz" -C "$work"
cd "$work/ffmpeg-$version"
# Empty positional parameters are safe with nounset in macOS Bash 3.2; an
# empty array expansion is not. Keep these native flags separate arguments.
set --
target=ffprobe
case "${OSTYPE:-}" in msys*|cygwin*) set -- --target-os=mingw32 --extra-ldflags=-static; target=ffprobe.exe ;; esac
# Separate LGPL executable, no GPL/nonfree/external autodetected libraries.
# No network URL demuxing, encoders or muxers are needed for validation.
# zlib is the system SDK lib on Unix and statically linked on Windows.
if ! ./configure --disable-gpl --disable-nonfree --disable-version3 \
  --disable-autodetect --disable-network --disable-doc --disable-debug \
  --disable-x86asm --disable-programs --enable-ffprobe --enable-small \
  --disable-avdevice --disable-avfilter --disable-swscale \
  --disable-encoders --disable-muxers --disable-hwaccels --enable-zlib \
  --disable-shared --enable-static "$@"; then
  if [[ -f ffbuild/config.log ]]; then
    printf '\nFFprobe configure failed; last 160 diagnostic lines:\n' >&2
    tail -n 160 ffbuild/config.log >&2
  fi
  exit 1
fi
make -j"${FFMPEG_JOBS:-4}" "$target"
extension=''
if [[ -f ffprobe.exe ]]; then extension='.exe'; fi
cp "ffprobe$extension" "$desktop_root/.runtime/bin/ffprobe$extension"
chmod 755 "$desktop_root/.runtime/bin/ffprobe$extension"
cp COPYING.LGPLv2.1 LICENSE.md ffbuild/config.log config.h config_components.h "$desktop_root/.runtime/notices/ffmpeg/"
"$desktop_root/.runtime/bin/ffprobe$extension" -version > "$desktop_root/.runtime/notices/ffmpeg/build-version.txt"