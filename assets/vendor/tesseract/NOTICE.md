This directory contains local browser OCR assets used by PNG-to-SVG text analysis.

- Tesseract.js 7.0.0: Apache-2.0; see `LICENSE.md`.
- Tesseract.js Core 7.0.0: Apache-2.0; see `core/LICENSE`.
- English best-int traineddata: distributed by `@tesseract.js-data/eng` 1.0.0 under MIT terms.

The exact package versions and integrity hashes are recorded in the root
`package-lock.json`. Recognition runs in the browser worker; the PNG is not
uploaded.
