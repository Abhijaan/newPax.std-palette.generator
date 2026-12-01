/**
 * SVG path data maths (pure, Node-testable).
 *
 * Normalises any path to absolute M / L / C / Z commands, applies 2D
 * transforms, and converts basic shapes (rect, circle, ellipse, line,
 * polygon) to path data. Used to flatten SVGs for Android, whose vector
 * importer only handles simple paths reliably.
 */

/** 2D affine matrix [a, b, c, d, e, f] (x' = a x + c y + e, y' = b x + d y + f). */
export const IDENTITY = [1, 0, 0, 1, 0, 0];

export function multiply(m, n) {
  return [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]
  ];
}

export const applyMatrix = (m, [x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** Parse an SVG transform attribute into one matrix. */
export function parseTransform(text = '') {
  let m = IDENTITY;
  for (const [, name, args] of text.matchAll(/(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g)) {
    const v = args.trim().split(/[\s,]+/).filter(Boolean).map(Number);
    let t;
    switch (name) {
      case 'matrix': t = v; break;
      case 'translate': t = [1, 0, 0, 1, v[0] || 0, v[1] || 0]; break;
      case 'scale': t = [v[0], 0, 0, v[1] ?? v[0], 0, 0]; break;
      case 'rotate': {
        const a = (v[0] || 0) * Math.PI / 180;
        const r = [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0];
        t = v.length > 2 ? multiply(multiply([1, 0, 0, 1, v[1], v[2]], r), [1, 0, 0, 1, -v[1], -v[2]]) : r;
        break;
      }
      case 'skewX': t = [1, 0, Math.tan(v[0] * Math.PI / 180), 1, 0, 0]; break;
      default: t = [1, Math.tan(v[0] * Math.PI / 180), 0, 1, 0, 0];
    }
    m = multiply(m, t);
  }
  return m;
}

/** Tokenise path data into [command, numbers[]] pairs. */
export function parsePath(d) {
  const out = [];
  const re = /([MmLlHhVvCcSsQqTtAaZz])|(-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/g;
  let current = null;
  for (const [, cmd, num] of String(d).matchAll(re)) {
    if (cmd) { current = [cmd, []]; out.push(current); } else if (current) current[1].push(Number(num));
  }
  return out;
}

/** Convert one elliptical arc to cubic curves (SVG spec, implementation notes F.6). */
function arcToCubics([x1, y1], rx, ry, angle, largeArc, sweep, [x2, y2]) {
  if (!rx || !ry) return [[x1, y1, x2, y2, x2, y2]];
  const phi = angle * Math.PI / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const xp = cos * dx + sin * dy;
  const yp = -sin * dx + cos * dy;
  rx = Math.abs(rx); ry = Math.abs(ry);
  const lambda = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry);
  if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda); }
  const sign = largeArc === sweep ? -1 : 1;
  const num = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp;
  const coef = sign * Math.sqrt(Math.max(0, num / (rx * rx * yp * yp + ry * ry * xp * xp)));
  const cxp = coef * (rx * yp / ry);
  const cyp = coef * (-ry * xp / rx);
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
  const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const ang = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const t1 = ang(1, 0, (xp - cxp) / rx, (yp - cyp) / ry);
  let dt = ang((xp - cxp) / rx, (yp - cyp) / ry, (-xp - cxp) / rx, (-yp - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  const segments = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2)));
  const delta = dt / segments;
  const k = 4 / 3 * Math.tan(delta / 4);
  const point = t => [cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos];
  const deriv = t => [-rx * Math.sin(t) * cos - ry * Math.cos(t) * sin, -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos];
  const curves = [];
  for (let i = 0; i < segments; i += 1) {
    const a = t1 + i * delta;
    const b = a + delta;
    const p1 = point(a);
    const p2 = point(b);
    const d1 = deriv(a);
    const d2 = deriv(b);
    curves.push([p1[0] + k * d1[0], p1[1] + k * d1[1], p2[0] - k * d2[0], p2[1] - k * d2[1], p2[0], p2[1]]);
  }
  curves[curves.length - 1][4] = x2;
  curves[curves.length - 1][5] = y2;
  return curves;
}

/**
 * Absolute M / L / C / Z commands: [['M', x, y], ['L', x, y], ['C', x1, y1, x2, y2, x, y], ['Z']].
 */
export function toAbsoluteCubic(d) {
  const out = [];
  let [x, y] = [0, 0];
  let [sx, sy] = [0, 0];
  let lastCtrl = null; // for S
  let lastQuad = null; // for T
  for (const [cmd, nums] of parsePath(d)) {
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    const take = count => nums.splice(0, count);
    if (C === 'Z') { out.push(['Z']); [x, y] = [sx, sy]; lastCtrl = lastQuad = null; continue; }
    while (nums.length) {
      const ox = rel ? x : 0;
      const oy = rel ? y : 0;
      if (C === 'M') {
        const [a, b] = take(2);
        [x, y] = [a + ox, b + oy];
        if (out.length && out[out.length - 1][0] === 'M') out.pop();
        out.push(['M', x, y]);
        [sx, sy] = [x, y];
        lastCtrl = lastQuad = null;
        // Extra pairs after M are line-tos.
        while (nums.length >= 2) {
          const [c, e] = take(2);
          [x, y] = [c + (rel ? x : 0), e + (rel ? y : 0)];
          out.push(['L', x, y]);
        }
      } else if (C === 'L') { const [a, b] = take(2); [x, y] = [a + ox, b + oy]; out.push(['L', x, y]); lastCtrl = lastQuad = null; }
      else if (C === 'H') { const [a] = take(1); x = a + ox; out.push(['L', x, y]); lastCtrl = lastQuad = null; }
      else if (C === 'V') { const [a] = take(1); y = a + oy; out.push(['L', x, y]); lastCtrl = lastQuad = null; }
      else if (C === 'C') {
        const [a, b, c, e, f, g] = take(6);
        out.push(['C', a + ox, b + oy, c + ox, e + oy, f + ox, g + oy]);
        lastCtrl = [c + ox, e + oy]; [x, y] = [f + ox, g + oy]; lastQuad = null;
      } else if (C === 'S') {
        const [c, e, f, g] = take(4);
        const r = lastCtrl ? [2 * x - lastCtrl[0], 2 * y - lastCtrl[1]] : [x, y];
        out.push(['C', r[0], r[1], c + ox, e + oy, f + ox, g + oy]);
        lastCtrl = [c + ox, e + oy]; [x, y] = [f + ox, g + oy]; lastQuad = null;
      } else if (C === 'Q' || C === 'T') {
        let q;
        let end;
        if (C === 'Q') { const [a, b, f, g] = take(4); q = [a + ox, b + oy]; end = [f + ox, g + oy]; }
        else { const [f, g] = take(2); q = lastQuad ? [2 * x - lastQuad[0], 2 * y - lastQuad[1]] : [x, y]; end = [f + ox, g + oy]; }
        out.push(['C', x + 2 / 3 * (q[0] - x), y + 2 / 3 * (q[1] - y), end[0] + 2 / 3 * (q[0] - end[0]), end[1] + 2 / 3 * (q[1] - end[1]), end[0], end[1]]);
        lastQuad = q; [x, y] = end; lastCtrl = null;
      } else if (C === 'A') {
        const [rx, ry, rot, large, sweep, f, g] = take(7);
        const end = [f + ox, g + oy];
        for (const c of arcToCubics([x, y], rx, ry, rot, large ? 1 : 0, sweep ? 1 : 0, end)) out.push(['C', ...c]);
        [x, y] = end; lastCtrl = lastQuad = null;
      } else break;
    }
  }
  return out;
}

/** Apply a matrix to absolute commands. */
export function transformCommands(commands, m) {
  return commands.map(([cmd, ...v]) => {
    const out = [cmd];
    for (let i = 0; i < v.length; i += 2) out.push(...applyMatrix(m, [v[i], v[i + 1]]));
    return out;
  });
}

/** Serialise commands with `precision` decimals. */
export function serialize(commands, precision = 2) {
  const f = n => String(Math.round(n * 10 ** precision) / 10 ** precision);
  return commands.map(([cmd, ...v]) => cmd + v.map(f).join(' ')).join('');
}

/** Path data for basic shapes (attribute values as numbers). */
export function shapeToPath(tag, a) {
  const n = key => Number(a[key]) || 0;
  switch (tag) {
    case 'rect': {
      const [x, y, w, h] = [n('x'), n('y'), n('width'), n('height')];
      if (w <= 0 || h <= 0) return '';
      let rx = a.rx !== undefined ? n('rx') : a.ry !== undefined ? n('ry') : 0;
      let ry = a.ry !== undefined ? n('ry') : rx;
      rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2);
      if (!rx || !ry) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
      return `M${x + rx} ${y}H${x + w - rx}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + h - ry}A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`;
    }
    case 'circle':
    case 'ellipse': {
      const [cx, cy] = [n('cx'), n('cy')];
      const rx = tag === 'circle' ? n('r') : n('rx');
      const ry = tag === 'circle' ? n('r') : n('ry');
      if (rx <= 0 || ry <= 0) return '';
      return `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`;
    }
    case 'line': return `M${n('x1')} ${n('y1')}L${n('x2')} ${n('y2')}`;
    case 'polyline':
    case 'polygon': {
      const pts = String(a.points || '').trim().split(/[\s,]+/).map(Number);
      if (pts.length < 4) return '';
      let d = `M${pts[0]} ${pts[1]}`;
      for (let i = 2; i + 1 < pts.length; i += 2) d += `L${pts[i]} ${pts[i + 1]}`;
      return tag === 'polygon' ? `${d}Z` : d;
    }
    default: return a.d || '';
  }
}
