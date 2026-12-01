/**
 * Outline tracing: turn a filled/empty pixel mask into closed outlines, then
 * simplify and smooth them into SVG path data. Pure functions (Node-testable).
 *
 * Outlines run along pixel edges with the filled side on the right, so outer
 * shapes and holes come out in opposite directions; paths use fill-rule
 * evenodd, so holes are cut out automatically.
 */

/**
 * Trace every outline of a mask.
 * @param {Uint8Array} mask 1 = filled, row-major.
 * @returns {Array<Array<[number, number]>>} Closed loops of corner points.
 */
export function traceMask(mask, width, height) {
  const W = width + 1;
  const vertexCount = W * (height + 1);
  const next = [new Int32Array(vertexCount).fill(-1), new Int32Array(vertexCount).fill(-1)];
  const filled = (x, y) => x >= 0 && y >= 0 && x < width && y < height && mask[y * width + x] === 1;
  const addEdge = (a, b) => { if (next[0][a] === -1) next[0][a] = b; else next[1][a] = b; };

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!filled(x, y)) continue;
      if (!filled(x, y - 1)) addEdge(y * W + x, y * W + x + 1);                 // top, heading east
      if (!filled(x + 1, y)) addEdge(y * W + x + 1, (y + 1) * W + x + 1);       // right, heading south
      if (!filled(x, y + 1)) addEdge((y + 1) * W + x + 1, (y + 1) * W + x);     // bottom, heading west
      if (!filled(x - 1, y)) addEdge((y + 1) * W + x, y * W + x);               // left, heading north
    }
  }

  const loops = [];
  for (let start = 0; start < vertexCount; start += 1) {
    while (next[0][start] !== -1 || next[1][start] !== -1) {
      const loop = [];
      let current = start;
      let dx = 0;
      let dy = 0;
      do {
        const slot = pickSlot(next, current, W, dx, dy);
        const target = next[slot][current];
        next[slot][current] = -1;
        loop.push([current % W, Math.floor(current / W)]);
        dx = (target % W) - (current % W);
        dy = Math.floor(target / W) - Math.floor(current / W);
        current = target;
      } while (current !== start);
      loops.push(removeCollinear(loop));
    }
  }
  return loops;
}

/** At a vertex with two exits (diagonal pixels), turn right so diagonal pixels stay separate shapes. */
function pickSlot(next, vertex, W, dx, dy) {
  const a = next[0][vertex];
  const b = next[1][vertex];
  if (a === -1) return 1;
  if (b === -1) return 0;
  const rightX = -dy;
  const rightY = dx;
  const dirOf = target => [(target % W) - (vertex % W), Math.floor(target / W) - Math.floor(vertex / W)];
  const [ax, ay] = dirOf(a);
  return ax === rightX && ay === rightY ? 0 : (dirOf(b)[0] === rightX && dirOf(b)[1] === rightY ? 1 : 0);
}

/** Drop points that sit on a straight line between their neighbours. */
export function removeCollinear(points) {
  const n = points.length;
  if (n < 4) return points;
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const [ax, ay] = points[(i - 1 + n) % n];
    const [bx, by] = points[i];
    const [cx, cy] = points[(i + 1) % n];
    if ((bx - ax) * (cy - by) - (by - ay) * (cx - bx) !== 0) out.push(points[i]);
  }
  return out;
}

/** Signed area of a loop (shoelace formula). */
export function loopArea(points) {
  let area = 0;
  for (let i = 0; i < points.length; i += 1) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    area += x1 * y2 - x2 * y1;
  }
  return area / 2;
}

function pointLineDistance([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const length2 = dx * dx + dy * dy;
  if (!length2) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function douglasPeucker(points, tolerance) {
  if (points.length < 3) return points;
  let index = 0;
  let max = 0;
  const last = points.length - 1;
  for (let i = 1; i < last; i += 1) {
    const d = pointLineDistance(points[i], points[0], points[last]);
    if (d > max) { max = d; index = i; }
  }
  if (max <= tolerance) return [points[0], points[last]];
  const left = douglasPeucker(points.slice(0, index + 1), tolerance);
  return [...left.slice(0, -1), ...douglasPeucker(points.slice(index), tolerance)];
}

/**
 * Simplify a closed loop. Pixel staircases on slopes and curves collapse into
 * a few points; `tolerance` is in pixels (higher = fewer nodes, less detail).
 */
export function simplifyLoop(points, tolerance) {
  if (points.length <= 4) return points;
  // Use pixel-edge midpoints: staircases become straight slopes before simplifying.
  const mids = points.map((p, i) => {
    const q = points[(i + 1) % points.length];
    return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  });
  const source = isAxisAligned(points) ? points : mids;
  // Split the loop at two far-apart points so both halves simplify as open lines.
  let far = 0;
  let farD = 0;
  for (let i = 1; i < source.length; i += 1) {
    const d = Math.hypot(source[i][0] - source[0][0], source[i][1] - source[0][1]);
    if (d > farD) { farD = d; far = i; }
  }
  const first = douglasPeucker(source.slice(0, far + 1), tolerance);
  const second = douglasPeucker([...source.slice(far), source[0]], tolerance);
  const result = [...first.slice(0, -1), ...second.slice(0, -1)];
  return result.length >= 3 ? result : source;
}

/** A loop of long straight horizontal/vertical runs (a rectangle-ish shape) keeps its exact corners. */
function isAxisAligned(points) {
  if (points.length > 24) return false;
  for (let i = 0; i < points.length; i += 1) {
    const [ax, ay] = points[i];
    const [bx, by] = points[(i + 1) % points.length];
    if (Math.abs(bx - ax) + Math.abs(by - ay) < 3) return false;
  }
  return true;
}

/**
 * SVG path data for a loop. Vertices that turn more than `cornerAngle`
 * degrees stay sharp corners; the rest become smooth curves through edge midpoints.
 * Coordinates are divided by `scale` (the working upscale factor).
 */
export function loopToPath(points, cornerAngle = 60, scale = 1, precision = 2) {
  const n = points.length;
  if (n < 3) return '';
  const f = v => String(Math.round((v / scale) * 10 ** precision) / 10 ** precision);
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const turn = i => {
    const [ax, ay] = points[(i - 1 + n) % n];
    const [bx, by] = points[i];
    const [cx, cy] = points[(i + 1) % n];
    const a1 = Math.atan2(by - ay, bx - ax);
    const a2 = Math.atan2(cy - by, cx - bx);
    let d = Math.abs(a2 - a1) * 180 / Math.PI;
    if (d > 180) d = 360 - d;
    return d;
  };
  const start = mid(points[n - 1], points[0]);
  let d = `M${f(start[0])} ${f(start[1])}`;
  for (let i = 0; i < n; i += 1) {
    const p = points[i];
    const m = mid(p, points[(i + 1) % n]);
    if (turn(i) >= cornerAngle) d += `L${f(p[0])} ${f(p[1])}L${f(m[0])} ${f(m[1])}`;
    else d += `Q${f(p[0])} ${f(p[1])} ${f(m[0])} ${f(m[1])}`;
  }
  return `${d}Z`;
}
