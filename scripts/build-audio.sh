#!/usr/bin/env bash
# Build the Windows decoder in Linux / WSL with the MinGW-w64 POSIX toolchain.
set -euo pipefail
out="$(cd "$(dirname "$0")/.." && pwd)/src-tauri/target/audio"
mkdir -p "$out"
work="$(mktemp -d "$HOME/sonora-ffmpeg.XXXXXXXX")"
cd "$work"
curl --fail --location https://ffmpeg.org/releases/ffmpeg-9.1.tar.xz --output ffmpeg-9.1.tar.xz
echo "1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433  ffmpeg-9.1.tar.xz" | sha256sum --check
tar xf ffmpeg-9.1.tar.xz
cd ffmpeg-9.1
./configure \
  --target-os=mingw32 \
  --arch=x86_64 \
  --cross-prefix=x86_64-w64-mingw32- \
  --cc=x86_64-w64-mingw32-gcc-posix \
  --disable-d3d11va \
  --disable-d3d12va \
  --disable-dxva2 \
  --disable-autodetect \
  --disable-debug \
  --disable-doc \
  --disable-everything \
  --disable-ffplay \
  --disable-ffprobe \
  --enable-network \
  --disable-hwaccels \
  --enable-small \
  --enable-protocol=http,tcp,pipe,file \
  --enable-demuxer=mp3,mov,aac,ogg,wav,flac,matroska,mpegts,hls,asf,aiff,ac3,eac3 \
  --enable-decoder=mp3,mp3float,mp2,aac,aac_latm,flac,alac,vorbis,opus,pcm_s16le,pcm_s16be,pcm_s24le,pcm_s32le,pcm_f32le,pcm_u8,wmav1,wmav2,ac3,eac3 \
  --enable-parser=aac,aac_latm,mpegaudio,flac,opus,vorbis,ac3 \
  --enable-muxer=pcm_f32le \
  --enable-encoder=pcm_f32le \
  --enable-filter=atempo,aresample,equalizer,volume,alimiter,aformat \
  --extra-ldflags=-static
make -j"${JOBS:-3}" ffmpeg.exe
install -m 755 ffmpeg.exe "$out/ffmpeg.exe"
echo "Built $out/ffmpeg.exe. Sources and build logs are in $work"
