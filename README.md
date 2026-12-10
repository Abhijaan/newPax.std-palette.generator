# New Pax App Studio

A browser tool for rebranding the white-label app per client: generate the 10-shade brand palette from one colour, and prepare every logo asset for Android and iOS. Everything runs locally in the browser. No backend, no build step, no dependencies.

## Run it

```bash
python3 -m http.server 8000
```

Open <http://localhost:8000>. (Or double-click `run-local.command` on macOS.) Opening `index.html` as a file will not work, because the app uses ES modules.

## Deploying (GitHub Pages or any static host)

Run this before every deploy, then commit `index.html` with your changes:

```bash
npm run stamp
```

GitHub Pages tells browsers to keep files for 10 minutes. Without stamping, people can get a new `index.html` with old JavaScript (for example, a tab that shows but does nothing). `npm run stamp` gives every CSS and JavaScript file a version based on its content (`?v=…`) and writes an import map into `index.html`, so a deploy always loads every changed file. Unchanged files keep their version and stay cached.

Needs a browser with import map support (Chrome/Edge 89+, Safari 16.4+, Firefox 108+). Older browsers still run the app, just without the cache-busting.

## Checks

**Converter test bench:** open <http://localhost:8000/tests/bench/> with the server running. It traces every image in `tests/fixtures/` and scores the SVG against the true shapes (average overlap per colour). Run it before and after any change to the converter. Add your own images by putting them in `tests/fixtures/` and listing them in `manifest.json` (`truth` can be null). Settings can be tried from the URL, e.g. `?detail=0.4&corners=70`.

```bash
npm run check   # syntax check + all unit tests (Node 20+)
```

Tests cover the palette engine and exporters (unchanged), the Home preview colour mapping, contrast, the ZIP writer, the opaque PNG encoder, artwork placement maths, the magic eraser and the output definitions. Browser-only behaviour (canvas clicks, clipboard, downloads) still needs a quick manual pass: see CONTRIBUTING.md.

## How to use it

**Palette**
1. Type or pick the brand colour. The 10 shades update as you type; 600 is your exact colour.
2. Click any shade to copy it. Light/Dark switches the Home preview and the PRIMARY mark (600 in light, 500 in dark).
3. Set the text-on-primary colours. Each shows its contrast ratio.
4. Pick one file type and download it. Xcode colours come as a ready `BrandColors.xcassets` folder.

**Image Studio**
1. Upload the client logo once (SVG works best, PNG works too). Drop it anywhere on the page, or paste SVG code.
2. Pick an output on the left. The canvas and right panel show only what that output needs.
3. SVG logos: click a shape on the canvas (or in Layers) to select it, press Delete to remove it, or Hide to leave it out of exports. "Find background" highlights a likely background and asks before removing it.
4. Drag the artwork to move it; it snaps to the centre. Arrow keys nudge it (Shift for bigger steps). Ctrl/Cmd+Z undoes, Ctrl/Cmd+Shift+Z redoes.
5. Brand icon + Welcome (and the splash icon with a PNG logo): use Auto-erase, then turn on the eraser for leftovers. A click highlights what would go in red; tick "Same colour everywhere" to include enclosed bits, then Remove (Enter) or Cancel (Esc). The Welcome screen tab shows the icon on the fixed welcome layout; only its background colour changes.
6. Crop (splash and Brand icon): pick Square, Circle or Free, drag the box, Apply. The crop is baked into every export; Android vectors keep it as a clip path.
7. Colours: every colour field has an eyedropper (Chrome and Edge) and swatches taken from the logo. On the Palette tab, click a logo swatch to use it as the brand colour.
8. Notification icon: pick White or Black. Shapes lighter than the threshold become cut-outs (holes), the rest are filled. Click any shape and switch it between Fill and Cut out (or press X), hide or delete it. PNG logos use the same threshold on pixels, plus the eraser. The Status bar tab shows the icon in the status bar and tinted with the brand colour in notification cards.
9. Copy image / Download PNG save exactly what the stage shows. Export this asset downloads the real file(s).

**PNG to SVG**
1. Drop, paste (Ctrl+V) or upload a PNG. Best for logos, icons, text and flat graphics; photos will not trace well.
2. Pick the artwork type (Logo, Icon, Text, Detailed). Colours: Auto finds the flat colours and ignores anti-aliasing blends, or set a number.
3. Background: Auto removes a solid background when the PNG has no transparency.
4. Shapes are detected: outlines that fit a circle, ellipse or (rounded) rectangle are written as exact <circle>, <ellipse> and <rect> elements. Other outlines are fitted with straight lines between real corners and smooth curves only where they bend. A hole filled by a colour on top is not treated as a cut-out (a circle with a tick on it stays a circle); holes that show transparency stay cut out. Thin colour fringes along edges are dropped.
5. A tidy-up pass makes near-horizontal and near-vertical edges exact and aligns edges that are almost level across the whole image (letter tops, baselines, stems).
6. Simplify (closeness of fit), Corner sensitivity and Remove specks fine-tune the result. Drag across the comparison to check it; Outlines shows the curves.
7. Change or hide any detected colour. Download SVG (plain paths, imports into Android Studio), Download Android XML (a ready Vector Drawable for res/drawable/), copy the code, or send it straight to Image Studio as the client logo.

**Export kit** (top right) downloads one zip with every palette file and every asset at its current settings, plus the welcome screen preview.

## Outputs

| Output | Canvas | Export |
| --- | --- | --- |
| Splash icon | 288 × 288 dp, or 240 × 240 dp with icon background (safe circle 192 / 160 dp), optional rounded corners | Vector Drawable XML (default), Android-safe SVG (plain paths), or PNG at 1×–4× or custom |
| Brand icon + Welcome | 200 × 200 px | PNG at 1×–4× or custom; welcome screen as preview PNG |
| Notification icon | 24 × 24 dp, one colour (white or black) on transparent | Vector Drawable XML (default), plain-path SVG, or PNG set for drawable-mdpi to xxxhdpi (24 to 96 px, zipped) |
| iOS App icon | 1024 × 1024 px, always opaque | PNG with no alpha channel (App Store requirement) |
| iOS Icon sizes | Square | PNG or SVG per size in the list |
| iOS Dynamic Island | width × 18 px | SVG or PNG |

## Project structure

```text
index.html                      App shell and both pages' markup
assets/css/
  app.css                       Website theme tokens and shared controls
  palette.css                   Palette page layout
  home-preview.css              Blueline Home mock (independent of the website theme)
  studio.css                    Image Studio layout
assets/img/home-map.png         Map used by the Home preview
assets/js/
  main.js                       Tabs, client name, Export kit
  palette-engine.js             Colour maths and the palette algorithm (unchanged)
  palette-exporters.js          JSON / XML / Kotlin / Swift / Xcode serializers (unchanged)
  core/                         Shared, feature-free helpers
    store.js                    Shared state (current palette) with subscribe/update
    dom.js                      byId, h(), toast, guard
    files.js                    Downloads, clipboard, file reading
    snapshot.js                 SVG/HTML to canvas/PNG (screenshots)
    zip.js, png.js, crc32.js    ZIP writer, opaque PNG encoder
  palette/
    palette-page.js             Palette page controller
    preview-tokens.js           Palette to Home preview colours (pure)
    contrast.js                 WCAG contrast (pure)
    palette-files.js            Export files per format (pure)
  vector/                       PNG to SVG
    quantize.js                 Flat-colour detection, anti-aliasing blend removal (pure)
    trace.js                    Pixel outline tracing (pure)
    fit.js                      Shape detection, corner finding, line and curve fitting (pure)
    regularize.js               Tidy-up: exact horizontals/verticals, shared edges (pure)
    trace-image.js              Browser glue: working image + pipeline (shared by page and bench)
    vectorize.js                analyse() + buildSvg(), presets (pure)
    vector-page.js              Page controller
  studio/
    studio-page.js              Image Studio controller (state, events, DOM)
    outputs.js                  Output definitions: sizes, defaults, formats
    geometry.js                 Artwork placement, snapping (pure)
    svg-source.js               SVG parsing, sanitising, layers (the only SVG import path)
    artwork.js                  SVG/PNG artwork, rasterising, compositing
    flood.js                    Magic eraser pixel algorithms (pure)
    render.js                   Preview and export rendering (shared)
    templates.js                In-context SVG mockups (welcome, splash, notification, iOS)
    mono.js                     Monochrome conversion for the notification icon
    history.js                  Undo/redo
docs/ARCHITECTURE.md            Design decisions and how to add features
```

## Known limits

- "Find background" and the magic eraser are heuristics. Check edges before exporting.
- Hiding or deleting shapes edits the logo's markup; it is not a full vector editor.
- The Home preview screenshot uses the browser's HTML-in-SVG rendering. Chrome, Edge and Firefox support it; Safari may block it, in which case use a browser screenshot.
- Splash vector exports are flattened to plain paths (no nested SVG, shapes, clips or images), which Android Studio and VectorDrawable support. A PNG logo cannot become a vector: use "Convert logo to vector" (or the PNG to SVG tab) first. Gradients become their first colour; text and masks are left out with a warning.
- PNG to SVG traces flat colour regions. Gradients, shadows and photos come out as bands of flat colour.
- Every SVG the app exports is one `<svg>` of plain `<path>` elements, which Android Studio's Vector Asset / Image Asset import accepts. The notification icon is rendered and traced back into paths with real holes, so its curves can differ very slightly from the preview.
