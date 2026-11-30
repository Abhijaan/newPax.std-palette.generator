/**
 * Browser file helpers: downloads, clipboard, reading uploads.
 */

const URL_REVOKE_DELAY_MS = 2000;

/** Save a Blob as a file. */
export function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), URL_REVOKE_DELAY_MS);
}

/** Save text (or bytes) as a file. */
export function downloadData(filename, data, type = 'text/plain;charset=utf-8') {
  downloadBlob(filename, data instanceof Blob ? data : new Blob([data], { type }));
}

/**
 * Copy a PNG to the clipboard.
 *
 * Call this directly inside a click handler and pass the PNG as a Promise:
 * Safari only allows clipboard writes that start synchronously in the user
 * gesture, and Chrome accepts the same pattern.
 *
 * @param {Promise<Blob>} pngPromise
 * @returns {Promise<void>} Rejects with a readable message when copying is not possible.
 */
export async function copyPng(pngPromise) {
  if (!window.isSecureContext || !navigator.clipboard?.write || !window.ClipboardItem) {
    await pngPromise;
    throw new Error('This browser does not allow copying images. Use Download instead.');
  }
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngPromise })]);
  } catch (error) {
    if (error?.name === 'NotAllowedError') throw new Error('Clipboard permission was blocked. Use Download instead.');
    throw error;
  }
}

/** Copy plain text, falling back to a hidden textarea for older browsers. */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.cssText = 'position:fixed;opacity:0';
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    if (!ok) throw new Error('Clipboard access is unavailable in this browser.');
  }
}

/** Read a File as text. */
export const readText = file => file.text();

/** Read a File (or Blob) as a data URL. */
export function readDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read the file.'));
    reader.readAsDataURL(file);
  });
}

/** Turn a canvas into a PNG Blob. */
export function canvasToPng(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('PNG export failed.'))), 'image/png');
  });
}
