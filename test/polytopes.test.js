import { test } from 'node:test';
import assert from 'node:assert/strict';
import { add, buildSolid, cross, distance, dot, normalize, scale, sub } from '../src/geometry.js';
import { IDENTITY, makeInstance, overlaps } from '../src/snap.js';
import { edgeFan, gapPlacements, toDegrees } from '../src/edges.js';
import { POLYTOPES, folded, move, netOfLayers, netRoundEdge, openAngle, polytope } from '../src/polytopes.js';

const gap4 = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]));
const spans = (pts) => pts.flatMap((p, i) => pts.slice(i + 1).map((q) => gap4(p, q))).sort((a, b) => a - b);
const alike = (a, b, tol = 1e-6) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < tol);

// [corners, edges, faces, cells]
const COUNTS = {
  c5: [5, 10, 10, 5], c8: [16, 32, 24, 8], c16: [8, 24, 32, 16],
  c24: [24, 96, 96, 24], c120: [600, 1200, 720, 120], c600: [120, 720, 1200, 600],
};

test('the six shapes have the known numbers of corners, edges, faces and cells', () => {
  for (const { id, perEdge } of POLYTOPES) {
    const s = polytope(id);
    const round = new Map();
    s.cells.forEach((c, ci) => c.faces.forEach(({ verts }) => verts.forEach((v, i) => {
      const w = verts[(i + 1) % verts.length], k = v < w ? `${v},${w}` : `${w},${v}`;
      round.set(k, (round.get(k) ?? new Set()).add(ci));
    })));
    const faces = s.cells.reduce((n, c) => n + c.faces.length, 0) / 2;
    assert.deepEqual([s.corners.length, round.size, faces, s.cells.length], COUNTS[id], id);
    assert.ok([...round.values()].every((cells) => cells.size === perEdge), `${id}: ${perEdge} round every edge`);
    assert.equal(s.layers.flat().length, s.cells.length);
  }
});

test('every cell is the solid it is named for, with unit edges', () => {
  for (const { id, cell } of POLYTOPES) {
    const s = polytope(id), want = spans(buildSolid(cell).vertices);
    for (const c of s.cells) assert.ok(alike(spans(c.verts.map((v) => s.corners[v])), want), id);
  }
});

const placed = (s, at, c) => s.cells[c].verts.map((v) => move(at.get(c), s.corners[v]));

test('folding bends the net without stretching a cell or tearing a joint', () => {
  for (const { id, cell } of POLYTOPES) {
    const s = polytope(id), net = netOfLayers(s, s.layers.length), want = spans(buildSolid(cell).vertices);
    assert.equal(net.length, s.cells.length);
    const some = net.filter((_, i) => i % Math.ceil(net.length / 60) === 0);
    for (const t of [0, 0.37, 1]) {
      const at = folded(s, net, t);
      for (const [c, p] of some) {
        assert.ok(alike(spans(placed(s, at, c)), want), `${id} at ${t}: cell keeps its shape`);
        if (p !== null)
          for (const v of s.cells[c].faces.find((f) => f.to === p).verts)
            assert.ok(gap4(move(at.get(c), s.corners[v]), move(at.get(p), s.corners[v])) < 1e-6, `${id} at ${t}: still joined`);
      }
    }
    const flat = folded(s, net, 0), shut = folded(s, net, 1);
    for (const [c] of net) {
      assert.ok(placed(s, flat, c).every((v) => Math.abs(v[3] + s.inradius) < 1e-6), `${id}: flat net lies in 3D space`);
      assert.ok(s.cells[c].verts.every((v) => gap4(move(shut.get(c), s.corners[v]), s.corners[v]) < 1e-6), `${id}: closes up`);
    }
  }
});

// A flat cell as an instance the 3D overlap test can use.
function flatInstance(s, at, c) {
  const { verts, faces } = s.cells[c];
  const vertices = placed(s, at, c).map((v) => v.slice(0, 3));
  const center = scale(vertices.reduce(add), 1 / vertices.length);
  const edges = new Map();
  return {
    vertices, center, axes: null,
    radius: Math.max(...vertices.map((v) => distance(v, center))),
    faces: faces.map((f) => {
      const ids = f.verts.map((v) => verts.indexOf(v)), q = ids.map((i) => vertices[i]);
      ids.forEach((a, i) => { const e = [a, ids[(i + 1) % ids.length]].sort((x, y) => x - y); edges.set(e.join(), e); });
      const mid = scale(q.reduce(add), 1 / q.length);
      let normal = normalize(cross(sub(q[1], q[0]), sub(q[2], q[1])));
      if (dot(normal, sub(mid, center)) < 0) normal = scale(normal, -1);
      return { normal, center: mid, d: dot(normal, mid) };
    }),
    solid: { get edges() { return [...edges.values()]; } },
  };
}

test('every net lies flat in 3D without its cells overlapping', () => {
  for (const { id } of POLYTOPES) {
    const s = polytope(id), net = netOfLayers(s, s.layers.length), at = folded(s, net, 0);
    const cells = net.map(([c]) => flatInstance(s, at, c));
    cells.forEach((a, i) => cells.slice(i + 1).forEach((b) => assert.equal(overlaps(a, b), false, id)));
  }
});

test('the gap round an edge matches the edge tool when flat, and closes when folded', () => {
  for (const { id, cell, perEdge } of POLYTOPES) {
    const s = polytope(id), round = netRoundEdge(s);
    assert.equal(round.net.length, perEdge);
    // The same number of solids, fanned round an edge in the 3D scene.
    const seed = makeInstance(cell, IDENTITY), [a, b] = seed.solid.edges[0].map((i) => seed.vertices[i]);
    const all = [seed];
    while (all.length < perEdge) {
      const fan = edgeFan(all, a, b), gap = fan.gaps.reduce((x, y) => (y.size > x.size ? y : x));
      all.push(gapPlacements(cell, gap, fan.frame)[0].cand);
    }
    const want = Math.max(...edgeFan(all, a, b).gaps.map((g) => toDegrees(g.size)));
    const open = [0, 0.25, 0.5, 0.75, 1].map((t) => openAngle(s, round, folded(s, round.net, t)));
    assert.ok(Math.abs(open[0] - want) < 1e-4, `${id}: ${open[0]} vs ${want}`);
    assert.ok(open.every((x, i) => !i || x < open[i - 1]), `${id}: closes steadily`);
    assert.ok(open.at(-1) < 1e-4, `${id}: shut`);
  }
});
