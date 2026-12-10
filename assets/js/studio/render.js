/**
 * Rendering for every output. Preview and export call the same functions, so
 * what you see on the canvas is what gets exported.
 */
import { artworkMarkup, artworkSize, canvasSvg, composeRaster, erasedArtwork } from './artwork.js';
import { artworkRect, backgroundOf, safeZoneBackground, SPLASH, pngWidth, isRasterMode, NOTIFICATION_DENSITIES } from './outputs.js';
import { monoSvgBody, monoPixels, parseColour } from './mono.js';
import { svgToCanvas } from '../core/snapshot.js';
import { canvasToPng, readDataUrl } from '../core/files.js';
import { encodeOpaquePng } from '../core/png.js';
import { iosHomeSvg, notificationSvg, splashWindowSvg, welcomeScreenSvg } from './templates.js';
import { flattenSvg, toCleanSvg, toVectorDrawable, VectorExportError } from './android-vector.js';
import { analyse, buildSvg, PRESETS } from '../vector/vectorize.js';

/** Corner radius in canvas units (`radius` is a % of the side; outputs opt in with roundCorners). */
function cornerRadius(output, settings, side) {
  return output.roundCorners ? side * (settings.radius || 0) / 100 : 0;
}

/**
 * The output as SVG markup.
 * @param {object} output Output definition.
 * @param {object} settings That output's settings.
 * @param {object} art Artwork ({kind:'svg', text} or {kind:'png', dataUrl, width, height}).
 * @param {{forExport?: boolean, pixelWidth?: number, hitLayer?: boolean}} [options]
 *   hitLayer adds an invisible copy of the artwork so shapes stay clickable in the monochrome preview.
 */
export function outputSvg(output, settings, art, { forExport = false, pixelWidth, hitLayer = false } = {}) {
  const { w, h } = output.canvas(settings);
  const rect = artworkRect(output, settings, artworkSize(art));
  const scale = pixelWidth ? pixelWidth / w : 1;
  if (output.mono && art.kind === 'svg') {
    const body = monoSvgBody({ width: w, height: h, colour: settings.monoColor, text: art.text, rect, settings });
    const hit = hitLayer ? `<g data-art="" opacity="0">${artworkMarkup(art, rect)}</g>` : '';
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(w * scale)}" height="${Math.round(h * scale)}" viewBox="0 0 ${w} ${h}">${body}${hit}</svg>`;
  }
  return canvasSvg({
    width: w, height: h,
    outputWidth: Math.round(w * scale), outputHeight: Math.round(h * scale),
    background: backgroundOf(output, settings),
    ...(safeZoneBackground(output, settings)
      ? { bgInset: w * (1 - SPLASH.safeWithBackground / SPLASH.withBackground) / 2, radius: cornerRadius(output, settings, w * SPLASH.safeWithBackground / SPLASH.withBackground) }
      : { radius: cornerRadius(output, settings, w) }),
    art: artworkMarkup(art, rect, { forExport })
  });
}

/** Bounding box of pixels with alpha above 24, or null when empty. */
function alphaBounds(canvas) {
  const { width, height } = canvas;
  const data = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, width, height).data;
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (data[(y * width + x) * 4 + 3] > 24) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/**
 * Notification icon: work out which part of the logo stays visible after
 * cut-outs (in artwork units) so the icon can be sized to it. Cached per
 * artwork and monochrome settings; stored on the settings as `visibleBox`.
 */
export async function prepareMono(output, settings, art) {
  if (!output.mono || !art) return;
  const key = JSON.stringify([art.kind === 'svg' ? art.text : art.dataUrl, settings.roles, settings.threshold, settings.invert, settings.erase, settings.tolerance]);
  if (settings.visibleKey === key) return;
  const size = artworkSize(art);
  let bounds;
  let unit;
  if (isRasterMode(output, art)) {
    const raster = monoCanvas(await erasedArtwork(art, settings.erase, settings.tolerance), settings);
    bounds = alphaBounds(raster);
    unit = size.w / raster.width;
  } else {
    const k = 512 / Math.max(size.w, size.h);
    const W = Math.max(1, Math.round(size.w * k));
    const H = Math.max(1, Math.round(size.h * k));
    const body = monoSvgBody({ width: W, height: H, colour: '#FFFFFF', text: art.text, rect: { x: 0, y: 0, w: W, h: H }, settings });
    bounds = alphaBounds(await svgToCanvas(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${body}</svg>`, W, H));
    unit = size.w / W;
  }
  settings.visibleBox = bounds && { x: bounds.x * unit, y: bounds.y * unit, w: bounds.w * unit, h: bounds.h * unit };
  settings.visibleKey = key;
}

/** Shrink a canvas in halving steps: much smoother edges than one big jump down. */
function downscale(source, width, height) {
  let current = source;
  while (current.width / 2 >= width && current.height / 2 >= height) {
    const half = document.createElement('canvas');
    half.width = Math.round(current.width / 2);
    half.height = Math.round(current.height / 2);
    const ctx = half.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(current, 0, 0, half.width, half.height);
    current = half;
  }
  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const ctx = out.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(current, 0, 0, width, height);
  return out;
}

/**
 * Tighten soft edges after downscaling: steepen the alpha ramp so strokes
 * read crisp at 24 to 96 px, and repaint every pixel in the pure icon colour.
 */
function crispen(canvas, colour) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  const [r, g, b] = parseColour(colour) || [255, 255, 255];
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3] / 255;
    const t = Math.min(1, Math.max(0, (a - 0.5) * 1.5 + 0.5));
    d[i] = r; d[i + 1] = g; d[i + 2] = b;
    d[i + 3] = Math.round(t * 255);
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/** The output as a canvas at `pixelWidth`. */
export async function outputCanvas(output, settings, art, pixelWidth) {
  await prepareMono(output, settings, art);
  // Small notification icons are drawn at 8× and scaled down for clean, even edges.
  if (output.mono && pixelWidth < 512 && !settings.supersampled) {
    const big = await outputCanvas(output, { ...settings, supersampled: true }, art, Math.min(1024, Math.round(pixelWidth * 8)));
    const { w, h } = output.canvas(settings);
    return crispen(downscale(big, Math.round(pixelWidth), Math.round(h * pixelWidth / w)), settings.monoColor);
  }
  const { w, h } = output.canvas(settings);
  const width = Math.round(pixelWidth);
  const height = Math.round(h * pixelWidth / w);
  if (isRasterMode(output, art)) {
    let artCanvas = await erasedArtwork(art, art.baked ? [] : settings.erase, settings.tolerance);
    if (output.mono) artCanvas = monoCanvas(artCanvas, settings);
    const rect = artworkRect(output, settings, artworkSize(art), width);
    return composeRaster({ width, height, artCanvas, rect, background: backgroundOf(output, settings), radius: cornerRadius(output, settings, width) });
  }
  return svgToCanvas(outputSvg(output, settings, art, { forExport: true, pixelWidth: width }), width, height);
}

/** A recoloured copy of a raster: one colour, light pixels removed (see mono.js). */
function monoCanvas(source, settings) {
  const canvas = document.createElement('canvas');
  canvas.width = source.width;
  canvas.height = source.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0);
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  monoPixels(image.data, { threshold: settings.threshold, invert: settings.invert, colour: settings.monoColor });
  ctx.putImageData(image, 0, 0);
  return canvas;
}

/**
 * The notification icon as plain paths. Its preview uses an SVG mask for
 * cut-outs, which Android vectors do not support, so the finished icon is
 * rendered large and traced back into clean outlines with real holes.
 */
async function monoVector(output, settings, art) {
  const size = 960;
  const scale = size / 24;
  const canvas = await outputCanvas(output, settings, art, size);
  const data = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, size, size).data;
  const analysis = analyse({ data, width: size, height: size }, { colours: 1, removeBackground: false, scale });
  if (!analysis.colours.length) throw new VectorExportError('The icon is empty: every shape is cut out or hidden.');
  // Units here are dp (24 per icon), so every 'pixel' threshold is set for a tiny canvas: keep thin strokes,
  // fit closely and skip shape guessing (a 1 dp letter stroke must not become a rectangle).
  const { svg } = buildSvg(analysis, { ...PRESETS.icon, scale, detail: 0.08, cornerWindowFactor: 0.15, minThickness: 0.05, specks: 0.01, shapes: false, tidySnap: 0.08 });
  const flat = flattenSvg(svg);
  for (const item of flat.items) if (item.fill) item.fill = { hex: settings.monoColor, alpha: 1 };
  return flat;
}

/** The output as a PNG Blob. The iOS app icon is written without an alpha channel. */
export async function outputPng(output, settings, art, pixelWidth) {
  const canvas = await outputCanvas(output, settings, art, pixelWidth);
  if (output.id === 'appicon') {
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    return new Blob([await encodeOpaquePng(pixels, canvas.width, canvas.height)], { type: 'image/png' });
  }
  return canvasToPng(canvas);
}

/** The files "Export this asset" downloads, honouring format, resolution and size list. */
export async function exportFiles(output, settings, art) {
  await prepareMono(output, settings, art);
  // Every SVG is flattened to one <svg> of plain paths (no nested <svg>), which Android Studio and Xcode accept.
  const svgFile = (name, pixelWidth) => {
    const raw = outputSvg(output, settings, art, { forExport: true, pixelWidth });
    let text = raw;
    try {
      const { w, h } = output.canvas(settings);
      text = toCleanSvg(flattenSvg(raw), pixelWidth || w, (pixelWidth || w) * h / w);
    } catch (error) {
      if (!(error instanceof VectorExportError)) throw error; // PNG logo: keep the embedded image (iOS only)
    }
    return { filename: name, blob: new Blob([text], { type: 'image/svg+xml' }) };
  };
  switch (output.id) {
    case 'splash': {
      const side = output.canvas(settings).w;
      if (settings.format === 'svg' || settings.format === 'xml') {
        // Android only imports plain paths reliably: flatten everything first.
        const flat = flattenSvg(outputSvg(output, settings, art, { forExport: true }));
        const files = settings.format === 'xml'
          ? [{ filename: 'android_splash_icon.xml', blob: new Blob([toVectorDrawable(flat, side, side)], { type: 'application/xml' }) }]
          : [{ filename: 'android-splash-icon.svg', blob: new Blob([toCleanSvg(flat)], { type: 'image/svg+xml' }) }];
        files.warnings = flat.warnings;
        return files;
      }
      const width = pngWidth(output, settings);
      return [{ filename: `android-splash-icon-${width}.png`, blob: await outputPng(output, settings, art, width) }];
    }
    case 'brand': {
      const width = pngWidth(output, settings);
      return [{ filename: `android-brand-icon-${width}.png`, blob: await outputPng(output, settings, art, width) }];
    }
    case 'notification': {
      const name = settings.resourceName || 'ic_stat_notification';
      if (settings.format === 'svg' || settings.format === 'xml') {
        const flat = await monoVector(output, settings, art);
        return settings.format === 'xml'
          ? [{ filename: `${name}.xml`, blob: new Blob([toVectorDrawable(flat, 24, 24)], { type: 'application/xml' }) }]
          : [{ filename: `${name}.svg`, blob: new Blob([toCleanSvg(flat)], { type: 'image/svg+xml' }) }];
      }
      // One PNG per Android density, in res/drawable-* folders (downloaded together as a zip).
      return Promise.all(NOTIFICATION_DENSITIES.map(async ([density, factor]) => ({ filename: `drawable-${density}/${name}.png`, blob: await outputPng(output, settings, art, 24 * factor) })));
    }
    case 'appicon':
      return [{ filename: 'ios-app-icon-1024.png', blob: await outputPng(output, settings, art, 1024) }];
    case 'sizes':
      return Promise.all(settings.sizes.map(async size => (settings.format === 'svg'
        ? svgFile(`ios-icon-${size}x${size}.svg`, size)
        : { filename: `ios-icon-${size}x${size}.png`, blob: await outputPng(output, settings, art, size) })));
    case 'island': {
      if (settings.format === 'svg') return [svgFile(`ios-dynamic-island-${settings.width}x18.svg`, settings.width)];
      const width = pngWidth(output, settings);
      return [{ filename: `ios-dynamic-island-${width}x${Math.round(18 * width / settings.width)}.png`, blob: await outputPng(output, settings, art, width) }];
    }
    default:
      throw new Error(`Unknown output ${output.id}`);
  }
}

/** "In context" preview as SVG markup with its display size, or null when the output has none. */
export async function contextSvg(output, settings, art, { tint = '#20294F' } = {}) {
  if (!output.contextLabel) return null;
  await prepareMono(output, settings, art);
  if (output.mono) {
    const iconHref = await readDataUrl(await outputPng(output, settings, art, 96));
    const tintHref = await readDataUrl(await outputPng(output, { ...settings, monoColor: tint }, art, 96));
    return { svg: notificationSvg({ iconHref, tintHref, dark: settings.monoColor !== '#000000' }), width: 320, height: 300 };
  }
  const width = output.id === 'appicon' ? 240 : 400;
  const iconHref = await readDataUrl(await outputPng(output, settings, art, width));
  if (output.id === 'brand') return { svg: welcomeScreenSvg({ iconHref, background: settings.welcomeBackground }), width: 220, height: 488 };
  if (output.id === 'splash') return { svg: splashWindowSvg({ iconHref, iconDp: output.canvas(settings).w }), width: 220, height: 488 };
  return { svg: iosHomeSvg({ iconHref }), width: 320, height: 320 };
}
