/**
 * Small DOM helpers shared by every page.
 */

/** Find one element by id and fail loudly if markup and code drift apart. */
export function byId(id) {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing element #${id}. The HTML and JavaScript are out of sync.`);
  return element;
}

/** Create an element with properties, attributes and children. */
export function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') element.className = value;
    else if (key === 'style') element.style.cssText = value;
    else if (key.startsWith('on')) element.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key in element && key !== 'list') element[key] = value;
    else element.setAttribute(key, value === true ? '' : value);
  }
  element.append(...children.flat().filter(child => child !== null && child !== undefined && child !== false));
  return element;
}

let toastTimer;

/** Show a short status message. `kind` is 'ok' or 'error'. */
export function toast(message, kind = 'ok') {
  const element = byId('toast');
  element.textContent = message;
  element.dataset.kind = kind;
  element.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.remove('show'), kind === 'error' ? 3600 : 1800);
}

/** Run an action and turn any thrown error into an error toast. */
export async function guard(action) {
  try {
    return await action();
  } catch (error) {
    console.error(error);
    toast(error?.message || 'Something went wrong.', 'error');
    return undefined;
  }
}
