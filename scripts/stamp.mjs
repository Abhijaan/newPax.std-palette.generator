/**
 * Cache-busting for static hosting (GitHub Pages caches files for 10 minutes).
 *
 * Gives every CSS and JavaScript file a version based on its content:
 *   - stylesheet links and the main script in index.html get ?v=<hash>
 *   - an import map in index.html points every module to its ?v=<hash> URL,
 *     so modules imported by other modules are versioned too.
 * Only files that changed get a new hash, so browsers re-download just those.
 *
 * Run before every deploy:  npm run stamp
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const hash = file => createHash('sha1').update(readFileSync(join(root, file))).digest('hex').slice(0, 10);
const posix = p => p.split(sep).join('/');

function walk(dir) {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(path) : [posix(path)];
  });
}

const modules = walk('assets/js').filter(file => file.endsWith('.js')).sort();
const importMap = { imports: Object.fromEntries(modules.map(file => [`./${file}`, `./${file}?v=${hash(file)}`])) };

let html = readFileSync(join(root, 'index.html'), 'utf8');

// 1. Import map between the markers (must come before any module script).
const START = '<!-- stamp:importmap -->';
const END = '<!-- /stamp:importmap -->';
const block = `${START}\n  <script type="importmap">\n${JSON.stringify(importMap, null, 2).replace(/^/gm, '  ')}\n  </script>\n  ${END}`;
if (!html.includes(START)) throw new Error('index.html is missing the <!-- stamp:importmap --> markers.');
html = html.replace(new RegExp(`${START}[\\s\\S]*?${END}`), block);

// 2. Version stylesheet links and the entry script.
html = html.replace(/(href|src)="(assets\/(?:css|js)\/[^"?]+\.(?:css|js))(?:\?v=[^"]*)?"/g, (_, attr, file) => `${attr}="${file}?v=${hash(file)}"`);

writeFileSync(join(root, 'index.html'), html);
console.log(`Stamped ${modules.length} modules and ${html.match(/\.css\?v=/g)?.length ?? 0} stylesheets in index.html.`);
console.log(relative(process.cwd(), join(root, 'index.html')) || 'index.html', 'updated.');
