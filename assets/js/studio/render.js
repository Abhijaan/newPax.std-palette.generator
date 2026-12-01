/**
 * Rendering for every output. Preview and export call the same functions, so
 * what you see on the canvas is what gets exported.
 */
import { artworkMarkup, artworkSize, canvasSvg, composeRaster, erasedArtwork } from './artwork.js';
import { artworkRect, backgroundOf, pngWidth, isRasterMode, NOTIFICATION_DENSITIES } from './outputs.js';
import { monoSvgBody, monoPixels } from './mono.js';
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
    radius: cornerRadius(output, settings, w),
    art: artworkMarkup(art, rect, { forExport })
  });
}

/** The output as a canvas at `pixelWidth`. */
export async function outputCanvas(output, settings, art, pixelWidth) {
  const { w, h } = output.canvas(settings);
  const width = Math.round(pixelWidth);
  const height = Math.round(h * pixelWidth / w);
  if (isRasterMode(output, art)) {
    let artCanvas = await erasedArtwork(art, settings.erase, settings.tolerance);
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
