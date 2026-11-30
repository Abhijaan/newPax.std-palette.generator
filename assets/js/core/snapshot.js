/**
 * Turn SVG markup or a live DOM element into a canvas / PNG.
 *
 * Why data URLs: Chrome refuses to export a canvas that drew an SVG loaded
 * from a blob: URL containing <foreignObject> ("tainted canvas"). The same SVG
 * loaded from a data: URL is allowed. External images cannot load inside an
 * SVG image at all, so every image is inlined as a data URL first.
 */
import { canvasToPng } from './files.js';

const svgDataUrl = svg => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('The image could not be rendered.'));
    image.src = src;
  });
}

/**
 * Draw SVG markup onto a new canvas.
 *
 * @param {string} svg Complete SVG markup with xmlns.
 * @param {number} width Output width in px.
 * @param {number} height Output height in px.
 * @param {{background?: string}} [options]
 */
export async function svgToCanvas(svg, width, height, options = {}) {
  const image = await loadImage(svgDataUrl(svg));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width);
  canvas.height = Math.round(height);
  const ctx = canvas.getContext('2d');
  if (options.background) {
    ctx.fillStyle = options.background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Render SVG markup straight to a PNG Blob. */
export async function svgToPng(svg, width, height, options) {
  return canvasToPng(await svgToCanvas(svg, width, height, options));
}

const dataUrlCache = new Map();

async function toDataUrl(url) {
  if (url.startsWith('data:')) return url;
  if (!dataUrlCache.has(url)) {
    dataUrlCache.set(url, fetch(url).then(r => r.blob()).then(blob => new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsDataURL(blob);
    })));
  }
  return dataUrlCache.get(url);
}

/**
 * Capture a live element as PNG at `scale` × its on-screen size.
 * Used for the Home preview, which is real HTML and CSS.
 */
export async function elementToPng(element, scale = 2) {
  // Layout size, not on-screen size: the preview may be scaled down with CSS zoom.
  const style = getComputedStyle(element);
  const width = Math.ceil(Number.parseFloat(style.width));
  const height = Math.ceil(Number.parseFloat(style.height));
  if (!width || !height) throw new Error('The preview is not visible. Open its page and try again.');

  const clone = element.cloneNode(true);
  const sources = [element, ...element.querySelectorAll('*')];
  const targets = [clone, ...clone.querySelectorAll('*')];

  await Promise.all(sources.map(async (source, index) => {
    const target = targets[index];
    const computed = getComputedStyle(source);
    let css = '';
    for (const property of computed) css += `${property}:${computed.getPropertyValue(property)};`;

    const background = computed.getPropertyValue('background-image');
    const match = background.match(/url\(["']?([^"')]+)["']?\)/);
    if (match && !match[1].startsWith('data:')) {
      css += `background-image:url("${await toDataUrl(match[1])}");`;
    }
    target.setAttribute('style', css);
    if (source instanceof HTMLImageElement && source.currentSrc) target.setAttribute('src', await toDataUrl(source.currentSrc));
  }));

  clone.style.margin = '0';
  clone.style.transform = 'none';
  const markup = new XMLSerializer().serializeToString(clone);
  // viewBox at CSS size + width/height at output size = crisp text at 2×.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width * scale}" height="${height * scale}" viewBox="0 0 ${width} ${height}"><foreignObject width="${width}" height="${height}">${markup}</foreignObject></svg>`;
  const canvas = await svgToCanvas(svg, width * scale, height * scale);
  return canvasToPng(canvas);
}
