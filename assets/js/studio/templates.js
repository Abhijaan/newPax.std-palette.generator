/**
 * "In context" previews, drawn as plain SVG.
 *
 * Plain SVG (no HTML inside) renders to PNG in every browser, so Copy image and
 * Download always give exactly what is on screen. Layouts follow the fixed
 * reference designs; only the colours and the artwork change.
 */

const FONT = "Roboto, 'Segoe UI', Inter, Arial, sans-serif";
const esc = value => String(value).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function navBar(y, colour) {
  return `<g fill="${colour}"><path d="M60 ${y} l13 -8 v16 z"/><circle cx="110" cy="${y}" r="6"/><rect x="152" y="${y - 6}" width="12" height="12" rx="2"/></g>`;
}

/**
 * Android welcome screen (fixed reference layout, 220 × 488).
 * Only the background changes; the Get Started label uses the same colour.
 */
export function welcomeScreenSvg({ iconHref, background }) {
  const bg = esc(background);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="488" viewBox="0 0 220 488">
<defs><clipPath id="screen"><rect x="2" y="2" width="216" height="484" rx="27"/></clipPath></defs>
<rect x="1" y="1" width="218" height="486" rx="29" fill="#15171B" stroke="#25282D" stroke-width="2"/>
<g clip-path="url(#screen)">
<rect width="220" height="488" fill="${bg}"/>
<text x="16" y="17" font-family="${FONT}" font-size="10" font-weight="500" fill="#2E241D">2:19</text>
<g fill="#38281F"><path d="M176 15 l4 -7 l4 7 z"/><rect x="188" y="8" width="7" height="8" rx="1" fill="none" stroke="#38281F" stroke-width="1.5"/><rect x="199" y="6" width="7" height="10" rx="1"/></g>
<circle cx="110" cy="19.5" r="6.5" fill="#08090B"/>
${iconHref ? `<image href="${esc(iconHref)}" x="60" y="115.9" width="100" height="100" preserveAspectRatio="xMidYMid meet"/>` : ''}
<text x="110" y="346" text-anchor="middle" font-family="${FONT}" font-size="30" letter-spacing="-0.8" fill="#FFFFFF">Welcome</text>
<text x="110" y="366" text-anchor="middle" font-family="${FONT}" font-size="12" fill="#FFFFFF"><tspan x="110">Enjoy a smoother, faster experience</tspan><tspan x="110" dy="16">by booking your ride with WEBTAXI</tspan></text>
<rect x="11" y="390.2" width="198" height="49" rx="18" fill="#FFFFFF"/>
<text x="110" y="420.5" text-anchor="middle" font-family="${FONT}" font-size="17" font-weight="600" letter-spacing="-0.3" fill="${bg}">Get Started</text>
${navBar(473, '#55525B')}
</g></svg>`;
}

/**
 * Android splash window: the splash icon centred on a 412 dp wide phone (shown 220 px wide).
 * `iconDp` is 288 without an icon background and 240 with one.
 */
export function splashWindowSvg({ iconHref, iconDp, windowBackground = '#FFFFFF' }) {
  const scale = 216 / 412;
  const size = iconDp * scale;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="488" viewBox="0 0 220 488">
<defs><clipPath id="screen"><rect x="2" y="2" width="216" height="484" rx="27"/></clipPath></defs>
<rect x="1" y="1" width="218" height="486" rx="29" fill="#15171B" stroke="#25282D" stroke-width="2"/>
<g clip-path="url(#screen)">
<rect width="220" height="488" fill="${esc(windowBackground)}"/>
<circle cx="110" cy="19.5" r="6.5" fill="#08090B"/>
${iconHref ? `<image href="${esc(iconHref)}" x="${110 - size / 2}" y="${244 - size / 2}" width="${size}" height="${size}"/>` : ''}
${navBar(473, '#9A9A9A')}
</g></svg>`;
}

/** iOS home screen tile: the icon with Apple's corner mask on a dark wallpaper. */
export function iosHomeSvg({ iconHref, label = 'App' }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 320 320">
<defs><linearGradient id="wall" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2B3A55"/><stop offset="1" stop-color="#14161C"/></linearGradient>
<clipPath id="mask"><rect x="100" y="80" width="120" height="120" rx="26.8"/></clipPath></defs>
<rect width="320" height="320" rx="24" fill="url(#wall)"/>
${iconHref ? `<image href="${esc(iconHref)}" x="100" y="80" width="120" height="120" clip-path="url(#mask)"/>` : ''}
<text x="160" y="226" text-anchor="middle" font-family="-apple-system, 'SF Pro Text', ${FONT}" font-size="14" fill="#FFFFFF">${esc(label)}</text>
</svg>`;
}

/**
 * Android notification context: the icon in the status bar (its own colour) and
 * in a notification card, where Android tints it with the app's brand colour.
 * `dark` = dark status bar (for a white icon); otherwise a light one (black icon).
 */
export function notificationSvg({ iconHref, tintHref, dark = true }) {
  const bar = dark ? '#1C1B1F' : '#F3EDF7';
  const ink = dark ? '#FFFFFF' : '#1C1B1F';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="300" viewBox="0 0 320 300">
<defs><clipPath id="panel"><rect width="320" height="300" rx="24"/></clipPath></defs>
<g clip-path="url(#panel)">
<rect width="320" height="300" fill="#E6E0E9"/>
<rect width="320" height="44" fill="${bar}"/>
<text x="18" y="28" font-family="${FONT}" font-size="14" font-weight="500" fill="${ink}">12:30</text>
<image href="${esc(iconHref)}" x="64" y="13" width="18" height="18"/>
<g fill="${ink}"><path d="M262 30 l10 -12 l10 12 z"/><rect x="288" y="15" width="9" height="15" rx="2"/></g>
<rect x="16" y="64" width="288" height="104" rx="20" fill="#FFFFFF"/>
<image href="${esc(tintHref)}" x="32" y="80" width="18" height="18"/>
<text x="58" y="94" font-family="${FONT}" font-size="12" fill="#49454F">Your app · now</text>
<text x="32" y="126" font-family="${FONT}" font-size="15" font-weight="600" fill="#1C1B1F">Your driver is arriving</text>
<text x="32" y="148" font-family="${FONT}" font-size="13" fill="#49454F">Pickup in 3 min</text>
<rect x="16" y="180" width="288" height="72" rx="20" fill="#FFFFFF" opacity=".7"/>
<image href="${esc(tintHref)}" x="32" y="196" width="18" height="18"/>
<text x="58" y="210" font-family="${FONT}" font-size="12" fill="#49454F">Your app · 2m</text>
<text x="32" y="236" font-family="${FONT}" font-size="13" fill="#49454F">Trip receipt is ready</text>
<text x="160" y="284" text-anchor="middle" font-family="${FONT}" font-size="11" fill="#79747E">Status bar: icon colour · Cards: brand tint</text>
</g></svg>`;
}
