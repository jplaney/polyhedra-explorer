import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSolid } from '../src/geometry.js';
import '../src/johnson.js';
import '../src/catalan.js';
import { IDENTITY, makeInstance, snapOptions } from '../src/snap.js';
import { partsList, facePolygon } from '../src/parts.js';
import { tileDesign, tileTriangles, toSTL, toZip } from '../src/tiles.js';

const key = (p) => p.map((c) => c.toFixed(5)).join(',');

// A closed, consistently wound surface: every edge is used exactly once in
// each direction.
function assertWatertight(tris) {
  const edges = new Map();
  for (const t of tris)
    for (let i = 0; i < 3; i++) {
      const k = `${key(t[i])}>${key(t[(i + 1) % 3])}`;
      edges.set(k, (edges.get(k) || 0) + 1);
    }
  for (const [k, n] of edges) {
    assert.equal(n, 1, `edge ${k} used ${n} times`);
    const [a, b] = k.split('>');
    assert.equal(edges.get(`${b}>${a}`), 1, `edge ${k} has no partner`);
  }
}

const volume = (tris) =>
  tris.reduce((s, [a, b, c]) => s + (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6, 0);

const regular = (n) => Array.from({ length: n }, (_, k) => {
  const R = 1 / (2 * Math.sin(Math.PI / n));
  return [R * Math.cos((2 * Math.PI * k) / n), R * Math.sin((2 * Math.PI * k) / n)];
});

const settings = [
  {}, { magnetsPerEdge: 2 }, { thickness: 6.5 }, { thickness: 12 }, { clearance: 0 },
  { ballDiameter: 3, thickness: 5 }, { ballDiameter: 10, thickness: 13, edge: 80 },
];

// The rim's stand-off from the polygon at height z, stated independently of
// the code: a circle of radius r down to 45°, then its tangent.
const rim = (r, z) => (z - r < -r * Math.SQRT1_2 ? r * Math.SQRT2 - (r - z) : Math.sqrt(r * r - (z - r) ** 2));

test('tiles are watertight, with the volume of the rounded polygon less the wells', () => {
  for (const n of [3, 4, 5, 6, 8, 10]) {
    const design = tileDesign(regular(n));
    const tris = tileTriangles(design, { arcSteps: 12, profileSteps: 24, bowlSteps: 16 });
    assertWatertight(tris);
    // Each slice is the polygon pushed out by the rim: A + perimeter·o + πo².
    const L = 40, A = (n * L * L) / (4 * Math.tan(Math.PI / n));
    let expected = 0;
    for (let k = 0; k < 2000; k++) {
      const o = rim(3.5, (7 * (k + 0.5)) / 2000);
      expected += (A + n * L * o + Math.PI * o * o) * (7 / 2000);
    }
    const { radius: R, floor, pauseAt } = design;
    expected -= n * ((2 / 3) * Math.PI * R ** 3 + Math.PI * R * R * (pauseAt - floor - R));
    assert.ok(Math.abs(volume(tris) / expected - 1) < 0.005, `${n}-gon: ${volume(tris)} vs ${expected}`);
  }
});

// Heights at which the vertical line through (x, y) crosses the mesh.
function crossings(tris, x, y) {
  const zs = [];
  for (const [a, b, c] of tris) {
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(area) < 1e-9) continue;
    const u = ((x - a[0]) * (c[1] - a[1]) - (y - a[1]) * (c[0] - a[0])) / area;
    const v = ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / area;
    if (u >= 0 && v >= 0 && u + v <= 1) zs.push(a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]));
  }
  return zs.sort((p, q) => p - q);
}

test('a ball drops into every well at the pause height and is covered by the next layer', () => {
  for (const opts of settings) {
    const { ballDiameter = 5, thickness = 7 } = opts;
    const design = tileDesign(regular(4), { edge: 40, ...opts });
    assert.ok(design.fits, JSON.stringify(opts));
    const tris = tileTriangles(design);
    const R = ballDiameter / 2;
    for (const [cx, cy, cz] of design.magnets) {
      let lift = 0; // how far the bowl's facets hold the ball up
      // Over the whole width of the ball, the way in is open from the ball up
      // to the pause height, with plastic below it and a roof above.
      for (const f of [0.03, 0.5, 0.9, 0.995])
        for (let k = 0; k < 24; k++) {
          const t = (2 * Math.PI * k) / 24 + 0.013;
          const zs = crossings(tris, cx + f * R * Math.cos(t), cy + f * R * Math.sin(t));
          assert.equal(zs.length, 4, `${JSON.stringify(opts)}: ${zs}`);
          const [bed, floor, roof, top] = zs;
          assert.ok(floor - bed >= 0.59, 'plastic under the ball');
          lift = Math.max(lift, floor - (cz - R * Math.sqrt(1 - f * f)));
          assert.ok(Math.abs(roof - design.pauseAt) < 1e-6, 'open up to the pause height');
          assert.ok(top - roof > 0, 'roofed over');
        }
      assert.ok(cz + R + lift <= design.pauseAt - 0.1, `ball sits below the nozzle: lifted ${lift} for ${JSON.stringify(opts)}`);
    }
    assert.ok(thickness - design.pauseAt >= 0.6 - 1e-9);
  }
});

test('there is a solid wall between every well and the rim', () => {
  for (const opts of settings) {
    const design = tileDesign(regular(6), { edge: 40, ...opts });
    const { r, radius, floor, pauseAt, inset } = design;
    for (let k = 0; k <= 200; k++) {
      const z = floor + ((pauseAt - floor) * k) / 200;
      const half = z > floor + radius ? radius : Math.sqrt(radius ** 2 - (floor + radius - z) ** 2);
      assert.ok(rim(r, z) - (half - inset) >= 0.79, `${JSON.stringify(opts)} at ${z}`);
    }
    assert.ok(design.spacing > 0.8);
  }
});

test('nothing outside a well overhangs by more than 45°', () => {
  for (const n of [3, 5, 6]) {
    const design = tileDesign(regular(n));
    for (const [a, b, c] of tileTriangles({ ...design, magnets: [] })) {
      const u = b.map((x, i) => x - a[i]), v = c.map((x, i) => x - a[i]);
      const m = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      if (a[2] + b[2] + c[2] < 1e-9) continue; // on the bed
      assert.ok(m[2] / Math.hypot(...m) >= -Math.SQRT1_2 - 1e-6);
    }
  }
});

test('magnets pair up on any two edges, and tiles too thin for them say so', () => {
  const design = tileDesign(regular(4), { magnetsPerEdge: 2 });
  assert.equal(design.magnets.length, 8);
  const [a, b] = design.magnets, [p, q] = design.pts;
  const along = (m) => ((m[0] - p[0]) * (q[0] - p[0]) + (m[1] - p[1]) * (q[1] - p[1])) / 1600;
  assert.ok(Math.abs(along(a) + along(b) - 1) < 1e-9, 'symmetric about the middle of the edge');
  const thin = tileDesign(regular(4), { thickness: 5 });
  assert.equal(thin.fits, false);
  assert.ok(tileDesign(regular(4), { thickness: thin.minThickness }).fits);
});

test('STL and zip files are well formed', () => {
  const tris = tileTriangles(tileDesign(regular(3)));
  const stl = toSTL(tris, 'triangle');
  const view = new DataView(stl.buffer);
  assert.equal(view.getUint32(80, true), tris.length);
  assert.equal(stl.length, 84 + 50 * tris.length);
  const zip = toZip([{ name: 'a.stl', data: stl }, { name: 'b.stl', data: stl }]);
  const z = new DataView(zip.buffer);
  assert.equal(z.getUint32(0, true), 0x04034b50);
  assert.equal(z.getUint32(zip.length - 22, true), 0x06054b50);
  assert.equal(z.getUint16(zip.length - 22 + 10, true), 2);
});

test('parts list counts a face shared by two solids once', () => {
  const cube = makeInstance('cube', IDENTITY);
  assert.deepEqual(partsList([cube]).types.map((t) => [t.label, t.count]), [['Square', 6]]);
  const [T] = snapOptions('cube', cube, 0);
  const pair = partsList([cube, makeInstance('cube', T)]);
  assert.deepEqual([pair.total, pair.shared], [11, 1]);

  const j92 = makeInstance('johnson92', IDENTITY);
  assert.deepEqual(partsList([j92]).types.map((t) => [t.label, t.count]), [
    ['Triangle', 13], ['Square', 3], ['Pentagon', 3], ['Hexagon', 1],
  ]);
});

test('Catalan faces are their own tile shape', () => {
  const rd = makeInstance('rhombicDodecahedron', IDENTITY);
  const { types } = partsList([rd, makeInstance('cube', [...snapOptions('cube', makeInstance('cube', IDENTITY), 0)][0] ?? IDENTITY)]);
  assert.deepEqual(types.map((t) => t.label), ['Rhombus (rhombic dodecahedron)', 'Square']);
  // The tile polygon is the face itself: a rhombus with equal sides.
  const poly = facePolygon(rd, 0);
  const sides = poly.map((p, i) => Math.hypot(p[0] - poly[(i + 1) % 4][0], p[1] - poly[(i + 1) % 4][1]));
  assert.ok(sides.every((s) => Math.abs(s - sides[0]) < 1e-9));
  assertWatertight(tileTriangles(tileDesign(poly)));
});
