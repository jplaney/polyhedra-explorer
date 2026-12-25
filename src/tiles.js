// Printable tiles with rolling edges and ball-magnet pockets.
//
// A tile is its face polygon swept by a ball: flat on top and bottom, with
// every edge rounded to a half-cylinder and every corner to part of a sphere.
// Two tiles touching along an edge roll on each other's rounded edges. The one
// departure is for printing: below 45° the rounding would overhang the bed too
// steeply, so it continues straight down as a 45° chamfer. That only shows on
// folds sharper than 90°, and there only if the bed side faces inward.
//
// Each magnet sits in a well with a bowl-shaped floor and straight walls, so a
// ball drops in from above when the print pauses, sits wholly below the pause
// height, and is roofed over by the next layer. A well as tall as the ball is
// wider than the rounded rim near the top, so it is set in from the edge just
// far enough to leave a solid wall outside it.

const TAU = 2 * Math.PI;
const SKIN = 0.6; // least plastic under and over a magnet
const WALL = 0.8; // least plastic between a magnet and the rim: two 0.4 mm lines
const HEADROOM = 0.2; // least gap between a ball's top and the pause height
const LAYER = 0.2; // pause heights are whole numbers of these
const WELL_SIDES = 32;

// How far the rim stands out from the polygon at height z, for a tile of
// half-thickness r.
function rimAt(r, z) {
  const tangent = r * (1 - Math.SQRT1_2);
  return z < tangent ? r * (Math.SQRT2 - 1) + z : Math.sqrt(Math.max(0, r * r - (z - r) ** 2));
}

/**
 * Tile geometry in millimetres for a convex polygon given counter-clockwise
 * in model units (unit edge for the regular faces).
 * Options: edge (mm per model unit), thickness, ballDiameter, clearance,
 * magnetsPerEdge (1 or 2).
 *
 * Returns the polygon (pts), half-thickness r, and the wells: their radius,
 * floor and pauseAt (the top of the well, where the print stops for the
 * magnets), how far they are inset from the polygon's edges, and the centres
 * the balls rest at (magnets). `fits` is false if the tile is thinner than
 * `minThickness`; `spacing` is the least plastic between two wells.
 */
export function tileDesign(polygon, { edge = 40, thickness = 7, ballDiameter = 5, clearance = 0.2, magnetsPerEdge = 1 } = {}) {
  const pts = polygon.map(([x, y]) => [x * edge, y * edge]);
  const r = thickness / 2;
  // The well is faceted both ways round; this keeps the facets off the ball.
  const radius = (ballDiameter / 2 + clearance) / Math.cos(Math.PI / WELL_SIDES) ** 2;
  const topFor = (floor) => Math.ceil((floor + ballDiameter + HEADROOM) / LAYER - 1e-9) * LAYER;
  const minThickness = topFor(SKIN) + SKIN;
  const fits = thickness >= minThickness - 1e-9;

  const insetFor = (floor) => {
    const top = topFor(floor);
    let inset = 0;
    for (let k = 0; k <= 100; k++) {
      const z = floor + ((top - floor) * k) / 100;
      const below = Math.max(0, floor + radius - z);
      inset = Math.max(inset, Math.sqrt(radius * radius - below * below) + WALL - rimAt(r, z));
    }
    return inset;
  };
  // Of the heights the well can sit at, take the one that puts the ball
  // nearest the rounding's axis, where it pulls hardest.
  let floor = SKIN, inset = insetFor(SKIN);
  const off = (f, i) => Math.hypot(i, f + ballDiameter / 2 - r);
  for (let f = SKIN + 0.1; topFor(f) + SKIN <= thickness + 1e-9; f += 0.1) {
    const i = insetFor(f);
    if (off(f, i) < off(floor, inset) - 1e-9) (floor = f), (inset = i);
  }

  const magnets = [];
  pts.forEach((a, i) => {
    const b = pts[(i + 1) % pts.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const inward = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
    for (const t of magnetsPerEdge === 2 ? [0.25, 0.75] : [0.5])
      magnets.push([a[0] + (b[0] - a[0]) * t + inward[0] * inset, a[1] + (b[1] - a[1]) * t + inward[1] * inset, floor + ballDiameter / 2]);
  });
  let spacing = Infinity;
  magnets.forEach((m, i) => {
    for (const n of magnets.slice(i + 1)) spacing = Math.min(spacing, Math.hypot(m[0] - n[0], m[1] - n[1]) - 2 * radius);
  });
  return { pts, r, thickness, radius, floor, inset, magnets, spacing, wall: WALL, fits, minThickness, pauseAt: topFor(floor) };
}

// One ring of the tile's side: the polygon pushed out by `o` with each corner
// rounded by `steps` arc segments, at height z. Corner points are shared when
// o is 0 so the caps meet the side without slivers.
function ring(pts, o, z, steps) {
  const n = pts.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const p = pts[i], prev = pts[(i + n - 1) % n], next = pts[(i + 1) % n];
    const aIn = Math.atan2(-(p[0] - prev[0]), p[1] - prev[1]); // outward normal of the edge into p
    const aOut = Math.atan2(-(next[0] - p[0]), next[1] - p[1]);
    const turn = (((aOut - aIn) % TAU) + TAU) % TAU;
    const corner = o === 0 ? [p[0], p[1], z] : null;
    for (let j = 0; j <= steps; j++) {
      const a = aIn + (turn * j) / steps;
      out.push(corner ?? [p[0] + o * Math.cos(a), p[1] + o * Math.sin(a), z]);
    }
  }
  return out;
}

// Join two rings of equal length (lower, upper) with outward-facing
// triangles, skipping slivers where points are shared.
function band(tris, lower, upper) {
  const n = lower.length;
  for (let j = 0; j < n; j++) {
    const a = lower[j], b = lower[(j + 1) % n], c = upper[(j + 1) % n], d = upper[j];
    if (a !== b) tris.push([a, b, c]);
    if (c !== d) tris.push([a, c, d]);
  }
}

// Close a ring with a flat cap, facing up or down. The ring is convex.
function capRing(tris, ring, up) {
  const pts = ring.filter((p, i) => p !== ring[(i + 1) % ring.length]);
  for (let i = 1; i + 1 < pts.length; i++) tris.push(up ? [pts[0], pts[i], pts[i + 1]] : [pts[0], pts[i + 1], pts[i]]);
}

// A magnet well: a bowl, then straight walls, then a flat roof.
function well(tris, [cx, cy], { radius, floor, pauseAt }, bowlSteps) {
  const circle = (rad, z) =>
    Array.from({ length: WELL_SIDES }, (_, j) => [cx + rad * Math.cos((TAU * j) / WELL_SIDES), cy + rad * Math.sin((TAU * j) / WELL_SIDES), z]);
  const bottom = [cx, cy, floor];
  const rings = [new Array(WELL_SIDES).fill(bottom)];
  for (let k = 1; k <= bowlSteps; k++) {
    const phi = (Math.PI / 2) * (k / bowlSteps);
    rings.push(circle(radius * Math.sin(phi), floor + radius * (1 - Math.cos(phi))));
  }
  rings.push(circle(radius, pauseAt));
  const shell = [];
  for (let k = 0; k + 1 < rings.length; k++) band(shell, rings[k], rings[k + 1]);
  capRing(shell, rings.at(-1), true);
  // A well is a hole: its surface faces inward.
  for (const [a, b, c] of shell) tris.push([a, c, b]);
}

/** Triangles of the tile, magnet wells included, as [[x,y,z] × 3] in mm. */
export function tileTriangles(design, { arcSteps = 6, profileSteps = 12, bowlSteps = WELL_SIDES / 4 } = {}) {
  const { pts, r, magnets } = design;
  const tris = [];
  const rings = [ring(pts, rimAt(r, 0), 0, arcSteps)];
  for (let k = 0; k < profileSteps; k++) {
    const phi = -Math.PI / 4 + ((3 * Math.PI) / 4) * (k / profileSteps);
    rings.push(ring(pts, r * Math.cos(phi), r + r * Math.sin(phi), arcSteps));
  }
  rings.push(ring(pts, 0, 2 * r, arcSteps));
  for (let k = 0; k + 1 < rings.length; k++) band(tris, rings[k], rings[k + 1]);
  capRing(tris, rings[0], false);
  capRing(tris, rings.at(-1), true);
  for (const m of magnets) well(tris, m, design, bowlSteps);
  return tris;
}

/** Binary STL of a list of triangles. */
export function toSTL(tris, name = 'tile') {
  const buf = new ArrayBuffer(84 + 50 * tris.length);
  const view = new DataView(buf);
  const header = `Polyhedra Explorer ${name}`.slice(0, 80);
  for (let i = 0; i < header.length; i++) view.setUint8(i, header.charCodeAt(i) & 0x7f);
  view.setUint32(80, tris.length, true);
  let o = 84;
  for (const [a, b, c] of tris) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const len = Math.hypot(...n) || 1;
    for (const x of n) (view.setFloat32(o, x / len, true), (o += 4));
    for (const p of [a, b, c]) for (const x of p) (view.setFloat32(o, x, true), (o += 4));
    view.setUint16(o, 0, true);
    o += 2;
  }
  return new Uint8Array(buf);
}

// ------------------------------------------------------------ zip

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** An uncompressed .zip of { name, data: Uint8Array } files. */
export function toZip(files) {
  const enc = new TextEncoder();
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of files) {
    const fname = enc.encode(name);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, fname.length, true);
    chunks.push(new Uint8Array(local.buffer), fname, data);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, data.length, true);
    entry.setUint32(24, data.length, true);
    entry.setUint16(28, fname.length, true);
    entry.setUint32(42, offset, true);
    central.push(new Uint8Array(entry.buffer), fname);
    offset += 30 + fname.length + data.length;
  }
  const size = central.reduce((s, c) => s + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  const all = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, c) => s + c.length, 0));
  let p = 0;
  for (const c of all) (out.set(c, p), (p += c.length));
  return out;
}
