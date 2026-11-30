# Architecture

## Principles

1. **Pure logic is separate from the page.** Anything that can be a pure function (colour maths, file contents, geometry, pixel algorithms) lives in its own module with no DOM access and has a Node test.
2. **Features talk through data, not each other's DOM.** The palette page writes the current palette to `core/store.js`; the Image Studio and Export kit read it from there.
3. **Preview equals export.** The stage and the exported files call the same functions in `studio/render.js`. Eraser edits are stored relative to the artwork, so they give the same result at every size.
4. **One SVG import path.** All SVG text goes through `studio/svg-source.js`, which strips scripts, event handlers and external references before anything renders.
5. **The palette algorithm is frozen.** `palette-engine.js` and `palette-exporters.js` are unchanged from the original tool. Change them only after agreeing an algorithm change.

## Startup

`index.html` contains all markup and loads one module, `assets/js/main.js`. It imports both page controllers and calls `initPalette()` and `initStudio()`. There are no runtime fetches of HTML fragments, so a missing file cannot leave half the page without event listeners. `byId()` throws with a clear message if markup and code drift apart.

## Why screenshots work now

The old tool drew an HTML-in-SVG image from a `blob:` URL onto a canvas, which Chrome blocks from export ("tainted canvas"). Now:

- Image Studio previews (assets, welcome screen, splash window, iOS home) are drawn as **plain SVG** with the artwork embedded as a data URL. Plain SVG renders to PNG in every browser.
- The Home preview is real HTML, captured with `core/snapshot.js` from a `data:` URL (allowed by Chrome), with images inlined. Pseudo-elements are avoided in that mock because they are not captured.
- Copy starts synchronously inside the click and hands the clipboard a Promise of the PNG, which Safari requires.

## Image Studio data flow

```text
upload / paste → svg-source.prepareSource (sanitise, tag every element with data-nid)
              → doc.shared (or doc.brandOwn for the Brand icon)
output + settings + artwork → render.outputSvg / outputCanvas → stage preview
                                                           → exportFiles → downloads / Export kit
```

`doc` (artwork + all settings) is what undo/redo snapshots. Layer edits (`deleteLayer`, `toggleLayerHidden`) return new SVG text; hidden elements keep `data-hidden="true"` and are removed only in exports.

## Adding things

**A new Image Studio output:** add an entry to `OUTPUTS` in `studio/outputs.js` (id, platform, label, defaults, canvas size, formats). Add a case to `exportFiles` in `render.js` for its file names. If it needs a special control, add it in `renderInspector()` guarded by `output.id`. Add a test in `tests/studio.test.js` for its canvas size.

**A new palette export format:** add it to `PALETTE_FORMATS` and `paletteFile()` in `palette/palette-files.js`, then to `allPaletteEntries()` if it belongs in the Export kit.

**A new phone preview screen:** add the markup next to the Home preview in `index.html`, style it in its own CSS file using only the variables from `preview-tokens.js`, and keep pseudo-elements out of it so screenshots capture everything.

## Website theme vs previews

`app.css` holds the website theme (dark neutrals, #E90000 for primary actions, blue for selection). It is never used inside `home-preview.css` or any exported asset.
