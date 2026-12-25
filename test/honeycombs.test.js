import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../src/johnson.js';
import '../src/catalan.js';
import { SpatialIndex, makeInstance, overlaps, sharesFace } from '../src/snap.js';
import { edgeFan } from '../src/edges.js';
import { HONEYCOMBS, honeycomb, ingredients, repeatOf, volumeOf } from '../src/honeycombs.js';

test('the cells of each repeat have exactly the volume of the repeat', () => {
  for (const id of HONEYCOMBS.keys()) {
    const repeat = repeatOf(id);
    if (!repeat) continue;
    const [u, v, w] = repeat.lattice;
    const det = u[0] * (v[1] * w[2] - v[2] * w[1]) - u[1] * (v[0] * w[2] - v[2] * w[0]) + u[2] * (v[0] * w[1] - v[1] * w[0]);
    const filled = repeat.cells.reduce((s, [key]) => s + volumeOf(key), 0);
    assert.ok(Math.abs(filled - Math.abs(det)) < 1e-9, `${id}: ${filled} in ${Math.abs(det)}`);
  }
});

for (const id of HONEYCOMBS.keys())
  test(`${id}: every inner cell is surrounded face to face, with no gaps or overlaps`, () => {
    const cells = honeycomb(id, 330).map(({ key, T }) => makeInstance(key, T));
    const index = new SpatialIndex();
    cells.forEach((c) => index.insert(c));
    // One cell of each kind and turn, among those deep enough inside to be
    // surrounded.
    const far = (c) => Math.hypot(...c.center);
    const rim = far(cells.at(-1)) - 2 * Math.max(...cells.map((c) => c.radius));
    const inner = cells.filter((c) => far(c) <= rim);
    assert.equal(new Set(inner.map((c) => c.key)).size, ingredients(id).length, 'every kind of cell is checked');
    const kinds = new Map();
    for (const c of inner) {
      const k = c.key + c.T.R.map((x) => x.toFixed(3));
      if (!kinds.has(k)) kinds.set(k, c);
    }
    for (const c of kinds.values()) {
      const near = index.near(c.center, c.radius).filter((o) => o !== c);
      c.faces.forEach((f, fi) => assert.ok(near.some((o) => sharesFace(o, c, fi)), `${c.key}: open face`));
      for (const [i, j] of c.solid.edges) {
        const a = c.vertices[i], b = c.vertices[j];
        assert.ok(edgeFan([c, ...near], a, b).gaps.every((g) => g.size === 0), `${c.key}: open edge`);
      }
      assert.ok(!near.some((o) => overlaps(c, o)), `${c.key}: overlap`);
    }
  });

test('pieces are round, near the size asked for, and within the limit', () => {
  for (const id of HONEYCOMBS.keys()) {
    const n = honeycomb(id, 60).length;
    assert.ok(n >= 60 && n < 150, `${id}: ${n}`);
    assert.ok(honeycomb(id, 60, 70).length <= 70);
  }
});
