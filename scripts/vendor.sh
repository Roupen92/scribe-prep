#!/bin/sh
# Copy the OCR engine into the extension so it runs offline (extensions may not load remote code).
set -e
cd "$(dirname "$0")/.."
V=extension/vendor/tesseract
rm -rf "$V" && mkdir -p "$V/lang"
cp node_modules/tesseract.js/dist/tesseract.min.js node_modules/tesseract.js/dist/worker.min.js "$V/"
cp node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js \
   node_modules/tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js "$V/"
cp node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz "$V/lang/"
cp node_modules/tesseract.js/LICENSE.md "$V/LICENSE-tesseract.js.md" 2>/dev/null || true
du -sh "$V"
