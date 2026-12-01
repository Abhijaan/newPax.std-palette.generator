# Contributing

Read `docs/ARCHITECTURE.md` first. The short version: pure logic in its own module with a test, features share data through `core/store.js`, and the palette algorithm does not change without agreement.

## Conventions

- Small functions with descriptive `camelCase` names; uppercase for shared constants.
- JSDoc on exported functions. Comments say why, not what.
- Build DOM with `h()` from `core/dom.js`; look elements up with `byId()`, which fails loudly if an id is missing.
- Wrap user actions in `guard()` so errors become a readable toast instead of a silent failure.
- Never add a second SVG import path: use `svg-source.js`.
- CSS: shared tokens in `app.css`, page styles in their own file, no `!important`.

## Before merging

```bash
npm run check
npm run stamp   # before deploying: versions every CSS/JS file so browsers don't use stale copies
```

Then a two-minute browser pass (Chrome and Safari if possible):

- Palette: type a colour, try a very dark one (#0B1530), switch Light/Dark, download each format, Copy image and Download on the Home preview.
- Image Studio: upload an SVG and a PNG; select a shape on the canvas, Delete, Ctrl+Z; Hide a layer; Find background; drag (check the centre snap); Brand icon eraser and Auto-erase; Welcome screen tab Copy/Download; export every output; Export kit.
- Open the downloaded files: PNG sizes, transparency, the iOS app icon has no alpha.
- Check the console for errors.
