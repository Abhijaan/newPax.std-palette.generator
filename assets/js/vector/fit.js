/**
 * Shape-aware outline fitting (pure, Node-testable).
 *
 * For each traced outline:
 *   1. Try exact shapes: circle, ellipse, rectangle / rounded rectangle.
 *   2. Otherwise find real corners, then fit each stretch between corners
 *      with a straight line if it is straight, or with as few smooth cubic
 *      curves as needed (Schneider's least-squares curve fitting).
 * The result keeps sharp corners sharp, straight edges straight and curves smooth,
 * which is what text and logos need.
 */

/* ------------------------------------------------------------- utilities */

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mul = (a, s) => [a[0] * s, a[1] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const len = a => Math.hypot(a[0], a[1]);
const norm = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l]; };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * Dense, staircase-free points along a pixel-edge loop: one point per pixel
 * edge midpoint, lightly smoothed so diagonal staircases become straight.
 */
export function densify(corners, smoothing = 1) {
  const pts = [];
  for (let i = 0; i < corners.length; i += 1) {
    const a = corners[i];
    const b = corners[(i + 1) % corners.length];
    const steps = Math.max(1, Math.round(dist(a, b)));
    for (let s = 0; s < steps; s += 1) pts.push([a[0] + (b[0] - a[0]) * (s + 0.5) / steps, a[1] + (b[1] - a[1]) * (s + 0.5) / steps]);
  }
  let out = pts;
  for (let pass = 0; pass < smoothing; pass += 1) {
    const n = out.length;
    out = out.map((p, i) => {
      const a = out[(i - 1 + n) % n];
      const c = out[(i + 1) % n];
      return [(a[0] + 2 * p[0] + c[0]) / 4, (a[1] + 2 * p[1] + c[1]) / 4];
    });
  }
  return out;
}

/* ---------------------------------------------------------- exact shapes */

/** Least-squares circle (Kåsa fit). */
function fitCircle(pts) {
  let sx = 0, sy = 0;
  for (const p of pts) { sx += p[0]; sy += p[1]; }
  const mx = sx / pts.length;
  const my = sy / pts.length;
  let suu = 0, svv = 0, suv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
  for (const [x, y] of pts) {
    const u = x - mx;
    const v = y - my;
    suu += u * u; svv += v * v; suv += u * v;
    suuu += u * u * u; svvv += v * v * v; suvv += u * v * v; svuu += v * u * u;
  }
  const det = suu * svv - suv * suv;
  if (Math.abs(det) < 1e-9) return null;
  const c1 = (suuu + suvv) / 2;
  const c2 = (svvv + svuu) / 2;
  const uc = (c1 * svv - c2 * suv) / det;
  const vc = (suu * c2 - suv * c1) / det;
  const cx = uc + mx;
  const cy = vc + my;
  const r = Math.sqrt(uc * uc + vc * vc + (suu + svv) / pts.length);
  return { cx, cy, r };
}

function bbox(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
}

/** Distance from a point to the outline of a rounded rectangle. */
function roundedRectDistance([px, py], { x0, y0, w, h }, r) {
  const cx = x0 + w / 2;
  const cy = y0 + h / 2;
  const qx = Math.abs(px - cx) - (w / 2 - r);
  const qy = Math.abs(py - cy) - (h / 2 - r);
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  return Math.abs(outside + Math.min(Math.max(qx, qy), 0) - r);
}

/**
 * Recognise an exact shape. Returns null when none fits within `tolerance`.
 * @returns {{type: 'circle', cx, cy, r} | {type: 'ellipse', cx, cy, rx, ry} | {type: 'rect', x, y, w, h, rx} | null}
 */
export function detectShape(pts, tolerance) {
  if (pts.length < 12) return null;
  const box = bbox(pts);
  const maxErr = f => pts.reduce((m, p) => Math.max(m, f(p)), 0);
  const candidates = [];

  const circle = fitCircle(pts);
  if (circle && Math.abs(box.w - box.h) < tolerance * 2) {
    candidates.push({ err: maxErr(p => Math.abs(dist(p, [circle.cx, circle.cy]) - circle.r)), shape: { type: 'circle', ...circle } });
  }

  const ex = { cx: box.x0 + box.w / 2, cy: box.y0 + box.h / 2, rx: box.w / 2, ry: box.h / 2 };
  if (ex.rx > tolerance && ex.ry > tolerance) {
    const err = maxErr(p => Math.abs(Math.hypot((p[0] - ex.cx) / ex.rx, (p[1] - ex.cy) / ex.ry) - 1) * Math.min(ex.rx, ex.ry));
    candidates.push({ err, shape: { type: 'ellipse', ...ex } });
  }

  // Rounded rectangle, r from 0 (square corners) to half the short side (pill).
  let bestRect = null;
  const limit = Math.min(box.w, box.h) / 2;
  for (let step = 0; step <= 24; step += 1) {
    const r = limit * step / 24;
    const err = maxErr(p => roundedRectDistance(p, box, r));
    if (!bestRect || err < bestRect.err) bestRect = { r, err };
  }
  candidates.push({ err: bestRect.err, shape: { type: 'rect', x: box.x0, y: box.y0, w: box.w, h: box.h, rx: bestRect.r < tolerance * 2 ? 0 : bestRect.r } }); // blur makes square corners look slightly round

  // Long thin shapes are bars or lines: a pill-shaped rect, never a flat ellipse.
  const elongated = Math.max(box.w, box.h) > 4 * Math.min(box.w, box.h);
  const fitting = candidates.filter(c => c.err < tolerance && !(elongated && c.shape.type === 'ellipse'));
  if (!fitting.length) return null;
  fitting.sort((a, b) => a.err - b.err);
  // A round shape that fits as a circle is a circle, even if the ellipse is marginally closer.
  // (A circle also fits as a fully rounded square or an ellipse; call it a circle.)
  const roundOne = fitting.find(c => c.shape.type === 'circle');
  if (roundOne) return roundOne.shape;
  return fitting[0].shape;
}

/* --------------------------------------------------------------- corners */

/**
 * Indices of real corners: points where the outline turns by more than
 * `angle` degrees, measured over a window of `k` points (so pixel noise is ignored).
 */
export function findCorners(pts, angle, k) {
  const n = pts.length;
  if (n < k * 4) return [];
  const turn = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const a = norm(sub(pts[i], pts[(i - k + n) % n]));
    const b = norm(sub(pts[(i + k) % n], pts[i]));
    turn[i] = Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * 180 / Math.PI;
  }
  const corners = [];
  for (let i = 0; i < n; i += 1) {
    if (turn[i] < angle) continue;
    // Keep only the sharpest point within the window (the earliest one on ties).
    let isPeak = true;
    for (let j = 1; j <= k && isPeak; j += 1) {
      const ahead = turn[(i + j) % n];
      const behind = turn[(i - j + n) % n];
      if (ahead > turn[i] || behind >= turn[i]) isPeak = false;
    }
    if (isPeak) corners.push(i);
  }
  return corners;
}

/* ------------------------------------------------ Schneider curve fitting */

const B0 = u => (1 - u) ** 3;
const B1 = u => 3 * u * (1 - u) ** 2;
const B2 = u => 3 * u * u * (1 - u);
const B3 = u => u ** 3;
const bez = (c, u) => add(add(mul(c[0], B0(u)), mul(c[1], B1(u))), add(mul(c[2], B2(u)), mul(c[3], B3(u))));

function chordParams(pts) {
  const u = [0];
  for (let i = 1; i < pts.length; i += 1) u.push(u[i - 1] + dist(pts[i], pts[i - 1]));
  const total = u[u.length - 1] || 1;
  return u.map(v => v / total);
}

function generateBezier(pts, u, t1, t2) {
  const first = pts[0];
  const last = pts[pts.length - 1];
  let c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const a1 = mul(t1, B1(u[i]));
    const a2 = mul(t2, B2(u[i]));
    c00 += dot(a1, a1); c01 += dot(a1, a2); c11 += dot(a2, a2);
    const tmp = sub(pts[i], add(mul(first, B0(u[i]) + B1(u[i])), mul(last, B2(u[i]) + B3(u[i]))));
    x0 += dot(a1, tmp); x1 += dot(a2, tmp);
  }
  const det = c00 * c11 - c01 * c01;
  const segLen = dist(first, last);
  let alpha1 = det ? (x0 * c11 - x1 * c01) / det : 0;
  let alpha2 = det ? (c00 * x1 - c01 * x0) / det : 0;
  if (alpha1 < segLen * 1e-6 || alpha2 < segLen * 1e-6) { alpha1 = segLen / 3; alpha2 = segLen / 3; }
  return [first, add(first, mul(t1, alpha1)), add(last, mul(t2, alpha2)), last];
}

function maxError(pts, curve, u) {
  let max = 0;
  let index = Math.floor(pts.length / 2);
  for (let i = 1; i < pts.length - 1; i += 1) {
    const d = dist(bez(curve, u[i]), pts[i]);
    if (d > max) { max = d; index = i; }
  }
  return { max, index };
}

function reparameterize(pts, curve, u) {
  return u.map((t, i) => {
    const d1 = [0, 1, 2].map(j => mul(sub(curve[j + 1], curve[j]), 3));
    const d2 = [0, 1].map(j => mul(sub(d1[j + 1], d1[j]), 2));
    const q = sub(bez(curve, t), pts[i]);
    const q1 = add(add(mul(d1[0], (1 - t) ** 2), mul(d1[1], 2 * t * (1 - t))), mul(d1[2], t * t));
    const q2 = add(mul(d2[0], 1 - t), mul(d2[1], t));
    const den = dot(q1, q1) + dot(q, q2);
    return den ? Math.min(1, Math.max(0, t - dot(q, q1) / den)) : t;
  });
}

/** Fit an open run of points with cubic curves; returns an array of [p0, c1, c2, p3]. */
export function fitCurves(pts, t1, t2, tolerance, depth = 0) {
  if (pts.length === 2 || depth > 12) {
    const d = dist(pts[0], pts[pts.length - 1]) / 3;
    return [[pts[0], add(pts[0], mul(t1, d)), add(pts[pts.length - 1], mul(t2, d)), pts[pts.length - 1]]];
  }
  let u = chordParams(pts);
  let curve = generateBezier(pts, u, t1, t2);
  let { max, index } = maxError(pts, curve, u);
  if (max < tolerance) return [curve];
  if (max < tolerance * 4) {
    for (let it = 0; it < 6; it += 1) {
      u = reparameterize(pts, curve, u);
      curve = generateBezier(pts, u, t1, t2);
      ({ max, index } = maxError(pts, curve, u));
      if (max < tolerance) return [curve];
    }
  }
  index = Math.max(1, Math.min(pts.length - 2, index));
  const centre = norm(sub(pts[index - 1], pts[index + 1]));
  return [
    ...fitCurves(pts.slice(0, index + 1), t1, centre, tolerance, depth + 1),
    ...fitCurves(pts.slice(index), mul(centre, -1), t2, tolerance, depth + 1)
  ];
}

function isStraight(pts, tolerance) {
  const a = pts[0];
  const b = pts[pts.length - 1];
  const ab = sub(b, a);
  const l = len(ab);
  if (!l) return false;
  return pts.every(p => Math.abs((p[0] - a[0]) * ab[1] - (p[1] - a[1]) * ab[0]) / l < tolerance);
}

const tangentAhead = (pts, i, m) => norm(sub(pts[Math.min(pts.length - 1, i + m)], pts[i]));
const tangentBehind = (pts, i, m) => norm(sub(pts[Math.max(0, i - m)], pts[i]));

/**
 * Fit one closed outline as path commands.
 * @returns {{segments: Array<{type: 'L', to} | {type: 'C', c1, c2, to}>, start: number[], corners: number}}
 */
export function fitLoop(pts, { tolerance, cornerAngle, cornerWindow }) {
  const n = pts.length;
  let corners = findCorners(pts, cornerAngle, cornerWindow);
  let smoothStart = false;
  if (corners.length === 0) {
    corners = [0, Math.floor(n / 2)]; // smooth closed curve: split in two, keep tangents continuous
    smoothStart = true;
  }
  const m = Math.max(2, Math.round(cornerWindow / 2));
  const segments = [];
  for (let c = 0; c < corners.length; c += 1) {
    const from = corners[c];
    const to = corners[(c + 1) % corners.length];
    const run = [];
    for (let i = from; ; i = (i + 1) % n) { run.push(pts[i]); if (i === to && run.length > 1) break; }
    if (run.length < 2) continue;
    // Prefer straight lines: logos and type are mostly straight edges, and blur makes them look slightly wavy.
    if (isStraight(run, tolerance * 1.6)) { segments.push({ type: 'L', to: run[run.length - 1] }); continue; }
    let t1 = tangentAhead(run, 0, m);
    let t2 = tangentBehind(run, run.length - 1, m);
    if (smoothStart) {
      const at = i => norm(sub(pts[(i + m) % n], pts[(i - m + n) % n]));
      t1 = at(from);
      t2 = mul(at(to), -1);
    }
    for (const [, c1, c2, end] of fitCurves(run, t1, t2, tolerance)) segments.push({ type: 'C', c1, c2, to: end });
  }
  return { start: pts[corners[0]], segments, corners: smoothStart ? 0 : corners.length };
}

/** SVG path data for a fitted loop, with coordinates divided by `scale`. */
export function fittedPath({ start, segments }, scale = 1, precision = 2) {
  const f = v => String(Math.round((v / scale) * 10 ** precision) / 10 ** precision);
  const pt = p => `${f(p[0])} ${f(p[1])}`;
  let d = `M${pt(start)}`;
  for (const s of segments) d += s.type === 'L' ? `L${pt(s.to)}` : `C${pt(s.c1)} ${pt(s.c2)} ${pt(s.to)}`;
  return `${d}Z`;
}
