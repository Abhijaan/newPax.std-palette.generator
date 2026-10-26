/** Local PNG vectorization powered by the VTracer WebAssembly worker. */
import { createVTracer } from '../../assets/vendor/vtracer-browser/index.js';
import Tesseract from '../../assets/vendor/tesseract/tesseract.esm.min.js';

const byId = id => document.getElementById(id);
const state = { file: null, tracer: null, ocrWorker: null, svg: '', sourceUrl: '', svgUrl: '', timer: 0, runId: 0, autoPreset: 'poster', likelyPhoto: false, downscaled: false, ocrRunId: 0, ocrScale: 1 };
const setStatus = (message, kind = '') => {
  const node = byId('pngVectorizerStatus');
  node.textContent = message;
  node.className = `asset-message ${kind}`.trim();
};

function revokePreviewUrls() {
  if (state.sourceUrl) URL.revokeObjectURL(state.sourceUrl);
  if (state.svgUrl) URL.revokeObjectURL(state.svgUrl);
  state.sourceUrl = '';
  state.svgUrl = '';
}

function setPreview(containerId, url, alt) {
  const container = byId(containerId);
  container.replaceChildren();
  const image = document.createElement('img');
  image.alt = alt;
  image.src = url;
  container.append(image);
}

async function inspectPng(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('This PNG could not be decoded.'));
      image.src = url;
    });
    const sampleSide = 48;
    const canvas = document.createElement('canvas');
    canvas.width = sampleSide;
    canvas.height = sampleSide;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0, sampleSide, sampleSide);
    const pixels = context.getImageData(0, 0, sampleSide, sampleSide).data;
    const colors = new Set();
    let grayscale = 0;
    let visible = 0;
    for (let index = 0; index < pixels.length; index += 4) {
      if (pixels[index + 3] < 24) continue;
      visible++;
      const red = pixels[index], green = pixels[index + 1], blue = pixels[index + 2];
      colors.add(`${red >> 4}:${green >> 4}:${blue >> 4}`);
      if (Math.max(red, green, blue) - Math.min(red, green, blue) < 20) grayscale++;
    }
    const likelyLineArt = colors.size < 30 && grayscale > visible * 0.84;
    return {
      width: image.naturalWidth,
      height: image.naturalHeight,
      likelyLineArt,
      likelyPhoto: colors.size > 150,
      colors: colors.size,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function loadPng(file) {
  if (!file) return;
  if (file.type !== 'image/png' && !file.name.toLowerCase().endsWith('.png')) {
    setStatus('Choose a PNG file to vectorize.', 'error');
    return;
  }
  clearTimeout(state.timer);
  state.runId++;
  state.ocrRunId++;
  revokePreviewUrls();
  state.file = null;
  byId('pngVectorizerRun').disabled = true;
  state.svg = '';
  byId('pngVectorizerDownload').disabled = true;
  byId('pngVectorizerUseSvg').disabled = true;
  byId('pngVectorizerOcr').disabled = true;
  byId('pngVectorizerOcrResults').hidden = true;
  byId('pngVectorizerOcrResults').replaceChildren();
  byId('pngVectorizerOcrStatus').textContent = '';
  byId('pngVectorizerStats').textContent = 'No SVG generated';
  const metadata = await inspectPng(file).catch(error => {
    setStatus(error.message, 'error');
    return null;
  });
  if (!metadata) return;
  state.file = file;
  state.autoPreset = metadata.likelyLineArt ? 'bw' : 'poster';
  state.likelyPhoto = metadata.likelyPhoto;
  state.downscaled = Math.max(metadata.width, metadata.height) > 4096;
  state.sourceUrl = URL.createObjectURL(file);
  setPreview('pngVectorizerOriginalPreview', state.sourceUrl, `Original PNG: ${file.name}`);
  byId('pngVectorizerRun').disabled = false;
  byId('pngVectorizerOcr').disabled = false;
  const megabytes = (file.size / 1024 / 1024).toFixed(1);
  byId('pngVectorizerStats').textContent = `${metadata.width} × ${metadata.height} px · ${megabytes} MB`;
  if (metadata.likelyPhoto) {
    setStatus(`This image has many color variations and may be a photo. Tracing may create a large SVG. ${state.downscaled ? 'It will be proportionally downscaled to a 4096 px maximum edge for processing.' : 'Try fewer colors or keep it as a raster image.'}`, '');
  } else if (metadata.likelyLineArt) {
    setStatus('Auto-detected likely monochrome line art. Check the result, then adjust smoothness if needed.', '');
  } else {
    setStatus('PNG ready. Auto mode will use a color illustration trace; choose another artwork type if that fits better.', '');
  }
  scheduleTrace();
}

function selectedPreset() {
  const value = byId('pngVectorizerPreset').value;
  if (value !== 'auto') return value;
  return state.autoPreset === 'bw' ? 'lineart' : 'illustration';
}

function getTraceOptions(width, height) {
  const type = selectedPreset();
  const isMono = type === 'lineart' || type === 'text';
  const smoothness = Number(byId('pngVectorizerSmoothness').value);
  const colors = Number(byId('pngVectorizerColors').value);
  const maxDimension = 4096;
  const sourceScale = Math.min(1, maxDimension / Math.max(width, height));
  const options = {
    preset: isMono ? 'bw' : (type === 'illustration' ? 'poster' : 'poster'),
    clustering: isMono ? 'binary' : 'color-cluster',
    binaryAdaptive: isMono,
    hierarchical: 'cutout',
    mode: 'spline',
    maxColors: isMono ? 2 : colors,
    filterSpeckle: Math.round(2 + smoothness / 24),
    lengthThreshold: 3 + smoothness / 16,
    maxIterations: 10,
    simplify: smoothness < 8 ? null : Number((smoothness / 38).toFixed(2)),
    pathPrecision: 2,
    optimize: 2,
    width: Math.max(1, Math.round(width * sourceScale)),
    height: Math.max(1, Math.round(height * sourceScale)),
  };
  if (byId('pngVectorizerPaletteLock').checked) {
    options.clustering = 'color-cluster';
    options.palette = [byId('pngVectorizerPaletteColor').value];
    options.maxColors = 1;
  }
  return options;
}

function pathStats(svg) {
  const paths = [...svg.matchAll(/<path\b[^>]*\bd="([^"]*)"/g)];
  const commands = paths.reduce((total, match) => total + (match[1].match(/[MmLlHhVvCcQqSsTtAaZz]/g)?.length || 0), 0);
  return `${paths.length.toLocaleString()} paths · ~${commands.toLocaleString()} path commands`;
}

function replaceConfidentPrimitives(svgText) {
  const documentSvg = new DOMParser().parseFromString(svgText, 'image/svg+xml');
  const svgRoot = documentSvg.documentElement;
  if (svgRoot.localName !== 'svg' || documentSvg.querySelector('parsererror')) return { svg: svgText, count: 0 };
  const measuringHost = document.createElement('div');
  measuringHost.style.cssText = 'position:fixed;left:-100000px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;overflow:hidden';
  const measuredSvg = document.importNode(svgRoot, true);
  measuringHost.append(measuredSvg);
  document.body.append(measuringHost);
  let count = 0;
  try {
    const paths = [...measuredSvg.querySelectorAll('path')];
    paths.forEach(path => {
      const data = path.getAttribute('d') || '';
      if ((data.match(/[Mm]/g) || []).length !== 1 || !/[Zz]\s*$/.test(data) || path.hasAttribute('vector-effect')) return;
      let length;
      let bounds;
      try { length = path.getTotalLength(); bounds = path.getBBox(); } catch { return; }
      if (!Number.isFinite(length) || length <= 0 || bounds.width < 3 || bounds.height < 3) return;
      const centerX = bounds.x + bounds.width / 2;
      const centerY = bounds.y + bounds.height / 2;
      const radiusX = bounds.width / 2;
      const radiusY = bounds.height / 2;
      const samples = 96;
      const points = Array.from({ length: samples }, (_, index) => path.getPointAtLength(length * index / samples));
      const radialErrors = points.map(point => Math.abs(Math.hypot((point.x - centerX) / radiusX, (point.y - centerY) / radiusY) - 1));
      const radialError = Math.sqrt(radialErrors.reduce((sum, error) => sum + error * error, 0) / samples);
      const aspect = bounds.width / bounds.height;
      let tag = '';
      if (radialError < 0.035) tag = aspect > 0.99 && aspect < 1.01 ? 'circle' : 'ellipse';
      if (!tag) {
        const edgeTolerance = Math.max(0.8, Math.min(bounds.width, bounds.height) * 0.008);
        const sideCounts = [0, 0, 0, 0];
        let onEdge = 0;
        points.forEach(point => {
          const distances = [Math.abs(point.x - bounds.x), Math.abs(point.x - bounds.x - bounds.width), Math.abs(point.y - bounds.y), Math.abs(point.y - bounds.y - bounds.height)];
          const nearest = Math.min(...distances);
          if (nearest > edgeTolerance) return;
          const side = distances.indexOf(nearest);
          sideCounts[side]++;
          onEdge++;
        });
        if (onEdge / samples > 0.98 && sideCounts.every(sideCount => sideCount > samples * 0.1)) tag = 'rect';
      }
      if (!tag) return;
      const replacement = document.createElementNS('http://www.w3.org/2000/svg', tag);
      [...path.attributes].forEach(attribute => {
        if (attribute.name !== 'd' && attribute.name !== 'pathLength') replacement.setAttribute(attribute.name, attribute.value);
      });
      if (tag === 'circle') {
        replacement.setAttribute('cx', String(centerX));
        replacement.setAttribute('cy', String(centerY));
        replacement.setAttribute('r', String((radiusX + radiusY) / 2));
      } else if (tag === 'ellipse') {
        replacement.setAttribute('cx', String(centerX));
        replacement.setAttribute('cy', String(centerY));
        replacement.setAttribute('rx', String(radiusX));
        replacement.setAttribute('ry', String(radiusY));
      } else {
        replacement.setAttribute('x', String(bounds.x));
        replacement.setAttribute('y', String(bounds.y));
        replacement.setAttribute('width', String(bounds.width));
        replacement.setAttribute('height', String(bounds.height));
      }
      path.parentNode.replaceChild(replacement, path);
      count++;
    });
    return { svg: new XMLSerializer().serializeToString(measuredSvg), count };
  } finally {
    measuringHost.remove();
  }
}

async function trace() {
  if (!state.file) return;
  const runId = ++state.runId;
  byId('pngVectorizerRun').disabled = true;
  setStatus('Preparing local vectorizer…');
  try {
    state.tracer ||= createVTracer();
    const image = new Image();
    const sourceUrl = URL.createObjectURL(state.file);
    try {
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = () => reject(new Error('The selected PNG could not be decoded.'));
        image.src = sourceUrl;
      });
      const options = getTraceOptions(image.naturalWidth, image.naturalHeight);
      let svg = await state.tracer.convert(state.file, {
        ...options,
        onProgress: ({ phase, fraction }) => {
          if (runId !== state.runId) return;
          const readable = phase === 'segment' ? 'Finding shapes' : phase === 'compose' ? 'Fitting curves' : 'Optimizing SVG';
          setStatus(`${readable} · ${Math.round(fraction * 100)}%`);
        },
      });
      if (runId !== state.runId) return;
      if (!/<svg\b/i.test(svg)) throw new Error('The vectorizer did not return a valid SVG.');
      let primitiveCount = 0;
      if (byId('pngVectorizerRecognizeShapes').checked) {
        const result = replaceConfidentPrimitives(svg);
        svg = result.svg;
        primitiveCount = result.count;
      }
      if (state.svgUrl) URL.revokeObjectURL(state.svgUrl);
      state.svg = svg;
      state.svgUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
      setPreview('pngVectorizerSvgPreview', state.svgUrl, 'Vectorized SVG preview');
      const primitiveSummary = primitiveCount ? ` · ${primitiveCount} primitive${primitiveCount === 1 ? '' : 's'} recognized` : '';
      byId('pngVectorizerStats').textContent = `${pathStats(svg)}${primitiveSummary} · ${(new Blob([svg]).size / 1024).toFixed(1)} KB`;
      byId('pngVectorizerDownload').disabled = false;
      byId('pngVectorizerUseSvg').disabled = false;
      setStatus(state.likelyPhoto
        ? 'SVG ready. This image looks photo-like; inspect detail and file size before using the paths.'
        : 'SVG ready. Inspect small details and text before using the exported paths.', 'success');
      if (state.downscaled) setStatus('SVG ready. The image was proportionally downscaled to a 4096 px maximum edge for processing; it was not stretched.', 'success');
    } finally {
      URL.revokeObjectURL(sourceUrl);
    }
  } catch (error) {
    setStatus(error.message || 'Vectorization failed. Try a smaller PNG or another preset.', 'error');
  } finally {
    if (runId === state.runId) byId('pngVectorizerRun').disabled = !state.file;
  }
}

function scheduleTrace() {
  if (!state.file) return;
  clearTimeout(state.timer);
  state.timer = setTimeout(trace, 350);
}

function createOcrWorker() {
  const base = new URL('../../assets/vendor/tesseract/', import.meta.url);
  return Tesseract.createWorker('eng', Tesseract.OEM.LSTM_ONLY, {
    workerPath: new URL('worker.min.js', base).href,
    corePath: new URL('core/tesseract-core-lstm.wasm.js', base).href,
    langPath: new URL('lang/eng/', base).href,
    gzip: true,
    workerBlobURL: false,
    logger: message => {
      if (message.status) {
        const percent = Number.isFinite(message.progress) ? ` · ${Math.round(message.progress * 100)}%` : '';
        byId('pngVectorizerOcrStatus').textContent = `${message.status}${percent}`;
      }
    },
  });
}

function summarizeOcrStyle(words = []) {
  const classified = words.filter(word => typeof word.is_serif === 'boolean' || typeof word.is_bold === 'boolean' || typeof word.is_italic === 'boolean' || typeof word.is_monospace === 'boolean');
  if (!classified.length) return 'Style hint unavailable';
  const countTrue = key => classified.filter(word => word[key] === true).length;
  const family = countTrue('is_monospace') > classified.length / 2 ? 'Monospace'
    : countTrue('is_serif') > classified.length / 2 ? 'Serif'
      : 'Sans serif';
  const style = [countTrue('is_bold') > classified.length / 2 ? 'Bold' : '', countTrue('is_italic') > classified.length / 2 ? 'Italic' : ''].filter(Boolean);
  const fontName = words.find(word => typeof word.font_name === 'string' && word.font_name.trim() && !/^(unknown|none)$/i.test(word.font_name.trim()))?.font_name.trim();
  return `${fontName ? `${fontName} · ` : ''}${family}${style.length ? ` · ${style.join(' ')}` : ' · Regular-like'}`;
}

function renderOcrLines(lines) {
  const results = byId('pngVectorizerOcrResults');
  results.replaceChildren();
  const recognized = (lines || []).filter(line => line.text?.trim());
  if (!recognized.length) {
    results.hidden = false;
    results.textContent = 'No text was recognized. Decorative lettering and small text may need a higher-resolution source.';
    return 0;
  }
  recognized.forEach(line => {
    const row = document.createElement('div');
    row.className = 'png-vectorizer-ocr-row';
    const text = document.createElement('div');
    text.className = 'png-vectorizer-ocr-text';
    text.textContent = line.text.trim();
    const meta = document.createElement('div');
    meta.className = 'png-vectorizer-ocr-meta';
    const confidence = Math.round(line.confidence || 0);
    const box = line.bbox;
    const toSourcePx = value => Math.round(value / state.ocrScale);
    const dimensions = box ? ` · ${toSourcePx(Math.max(0, box.x0))}:${toSourcePx(Math.max(0, box.y0))} ${toSourcePx(Math.max(0, box.x1 - box.x0))}×${toSourcePx(Math.max(0, box.y1 - box.y0))} px` : '';
    meta.textContent = `${summarizeOcrStyle(line.words)} · ${confidence}% OCR confidence${dimensions}`;
    row.append(text, meta);
    results.append(row);
  });
  results.hidden = false;
  return recognized.length;
}

async function detectText() {
  if (!state.file) return;
  const runId = ++state.ocrRunId;
  const button = byId('pngVectorizerOcr');
  button.disabled = true;
  byId('pngVectorizerOcrResults').hidden = true;
  byId('pngVectorizerOcrStatus').textContent = 'Starting local English OCR…';
  try {
    state.ocrWorker ||= await createOcrWorker();
    if (runId !== state.ocrRunId) return;
    const image = new Image();
    const url = URL.createObjectURL(state.file);
    let input = state.file;
    try {
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = () => reject(new Error('The selected PNG could not be decoded for OCR.'));
        image.src = url;
      });
      const scale = Math.min(1, 2600 / Math.max(image.naturalWidth, image.naturalHeight));
      state.ocrScale = scale;
      if (scale < 1) {
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(image.naturalWidth * scale);
        canvas.height = Math.round(image.naturalHeight * scale);
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
        input = canvas;
      }
      const result = await state.ocrWorker.recognize(input);
      if (runId !== state.ocrRunId) return;
      const count = renderOcrLines(result.data.lines);
      byId('pngVectorizerOcrStatus').textContent = count
        ? `Found ${count} text line${count === 1 ? '' : 's'}. Family and style are OCR estimates; verify before replacing outline paths.`
        : 'OCR finished. Check the source at full size if you expected text.';
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch (error) {
    byId('pngVectorizerOcrStatus').textContent = error.message || 'Text recognition failed.';
  } finally {
    if (runId === state.ocrRunId) button.disabled = !state.file;
  }
}

const fileInput = byId('pngVectorizerFile');
fileInput.addEventListener('change', async event => {
  await loadPng(event.target.files?.[0]);
  event.target.value = '';
});

const dropzone = document.querySelector('.png-vectorizer-dropzone');
dropzone.addEventListener('dragover', event => { event.preventDefault(); dropzone.classList.add('dragover'); });
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
dropzone.addEventListener('drop', async event => {
  event.preventDefault();
  dropzone.classList.remove('dragover');
  await loadPng(event.dataTransfer.files?.[0]);
});

byId('pngVectorizerRun').addEventListener('click', trace);
byId('pngVectorizerOcr').addEventListener('click', detectText);
byId('pngVectorizerPreset').addEventListener('change', scheduleTrace);
byId('pngVectorizerSmoothness').addEventListener('input', event => {
  const value = Number(event.target.value);
  byId('pngVectorizerSmoothnessValue').textContent = value < 20 ? 'Detail' : value > 75 ? 'Smooth' : 'Balanced';
  scheduleTrace();
});
byId('pngVectorizerColors').addEventListener('input', event => {
  byId('pngVectorizerColorsValue').textContent = event.target.value;
  scheduleTrace();
});
byId('pngVectorizerRecognizeShapes').addEventListener('change', scheduleTrace);
byId('pngVectorizerPaletteLock').addEventListener('change', () => {
  byId('pngVectorizerPaletteControls').hidden = !byId('pngVectorizerPaletteLock').checked;
  scheduleTrace();
});
byId('pngVectorizerPaletteColor').addEventListener('input', event => {
  byId('pngVectorizerPaletteHex').textContent = event.target.value.toUpperCase();
  scheduleTrace();
});
byId('pngVectorizerDownload').addEventListener('click', () => {
  if (!state.svg) return;
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([state.svg], { type: 'image/svg+xml;charset=utf-8' }));
  link.download = `${state.file?.name.replace(/\.png$/i, '') || 'vectorized-image'}.svg`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});
byId('pngVectorizerUseSvg').addEventListener('click', () => {
  if (!state.svg) return;
  document.getElementById('svgSourceInput').value = state.svg;
  document.getElementById('loadSvgBtn').click();
  document.getElementById('svgSourceInput').scrollIntoView({ behavior: 'smooth', block: 'center' });
});

window.addEventListener('pagehide', () => {
  clearTimeout(state.timer);
  state.tracer?.terminate();
  state.ocrWorker?.terminate();
  revokePreviewUrls();
});
