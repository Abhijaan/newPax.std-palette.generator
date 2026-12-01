# New Pax App Studio

A browser tool for rebranding the white-label app per client: generate the 10-shade brand palette from one colour, and prepare every logo asset for Android and iOS. Everything runs locally in the browser. No backend, no build step, no dependencies.

## Run it

```bash
python3 -m http.server 8000
```

Open <http://localhost:8000>. (Or double-click `run-local.command` on macOS.) Opening `index.html` as a file will not work, because the app uses ES modules.

## Checks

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
5. Brand icon + Welcome: turn on the eraser and click flat areas to remove them, or use Auto-erase. The Welcome screen tab shows the icon on the fixed welcome layout; only its background colour changes.
6. Notification icon: pick White or Black. Shapes lighter than the threshold become cut-outs (holes), the rest are filled. Click any shape and switch it between Fill and Cut out (or press X), hide or delete it. PNG logos use the same threshold on pixels, plus the eraser. The Status bar tab shows the icon in the status bar and tinted with the brand colour in notification cards.
7. Copy image / Download PNG save exactly what the stage shows. Export this asset downloads the real file(s).

**Export kit** (top right) downloads one zip with every palette file and every asset at its current settings, plus the welcome screen preview.

## Outputs

| Output | Canvas | Export |
| --- | --- | --- |
| Splash icon | 288 × 288 dp, or 240 × 240 dp with icon background (safe circle 192 / 160 dp) | SVG, or PNG at 1×–4× or custom |
| Brand icon + Welcome | 200 × 200 px | PNG at 1×–4× or custom; welcome screen as preview PNG |
| Notification icon | 24 × 24 dp, one colour (white or black) on transparent | PNG set for drawable-mdpi to xxxhdpi (24 to 96 px, zipped), or SVG for handoff |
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
- A generic SVG is not automatically a valid Android VectorDrawable. Test exports in the app project.
- The notification icon SVG uses a mask for cut-outs, which Android Studio's Vector Asset import does not support. Use the PNG set in the app.
