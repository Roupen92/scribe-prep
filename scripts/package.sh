#!/bin/sh
# Build dist/scribe-prep-extension.zip for people who install with "Load unpacked".
# Chrome 116+ (the manifest minimum) always has relaxed SIMD, so tesseract.js only ever loads the
# relaxed-SIMD core: the two other cores are left out (keeps the zip under 7 MB).
set -e
cd "$(dirname "$0")/.."
rm -rf dist && mkdir -p dist/stage
cp -R extension dist/stage/scribe-prep-extension
rm dist/stage/scribe-prep-extension/vendor/tesseract/tesseract-core-lstm.wasm.js \
   dist/stage/scribe-prep-extension/vendor/tesseract/tesseract-core-simd-lstm.wasm.js
cp scripts/HOW-TO-INSTALL.txt dist/stage/scribe-prep-extension/
find dist/stage -name .DS_Store -delete
(cd dist/stage && zip -qr -9 ../scribe-prep-extension.zip scribe-prep-extension)
rm -rf dist/stage
ls -la dist/scribe-prep-extension.zip
