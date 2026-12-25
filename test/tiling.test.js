import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SOLIDS } from '../src/geometry.js';
import '../src/johnson.js';
import '../src/catalan.js';
import { IDENTITY, SpatialIndex, grow, makeInstance, overlaps } from '../src/snap.js';
import { edgeFan } from '../src/edges.js';
import { fillingRule } from '../src/tiling.js';

const FILLERS = ['cube', 'truncatedOctahedron', 'prism3', 'prism6', 'johnson26', 'rhombicDodecahedron'];

test('exactly the known solids fill space on their own', () => {
  const found = Object.keys(SOLIDS).filter((k) => fillingRule(k).rule);
  assert.deepEqual(found.sort(), [...FILLERS].sort());
});

test('solids that cannot close every edge are ruled out by their angles', () => {
  for (const k of ['tetrahedron', 'octahedron', 'dodecahedron', 'truncatedIcosahedron', 'johnson92'])
    assert.deepEqual(fillingRule(k), { rule: null, reason: 'angles' });
});

test('growing by the rule leaves no gap round any inner cell, and no overlaps', () => {
  for (const key of FILLERS) {
    const seed = makeInstance(key, IDENTITY);
    const index = new SpatialIndex();
    index.insert(seed);
    const added = grow({
      seeds: [seed], index, sides: new Set([3, 4, 5, 6]), mode: 'rule', ruleFor: (k) => fillingRule(k).rule, generations: 4, limit: 400,
    });
    const all = [seed, ...added];
    // The seed and its neighbours are deep enough inside to be surrounded.
    for (const inst of all.slice(0, 1 + seed.faces.length))
      for (const [i, j] of inst.solid.edges) {
        const a = inst.vertices[i], b = inst.vertices[j];
        const fan = edgeFan(all.filter((o) => overlapsReach(o, a)), a, b);
        assert.ok(fan.gaps.every((g) => g.size === 0), `${key}: open edge`);
      }
    const near = all.slice(0, 60);
    near.forEach((p, i) => near.slice(i + 1).forEach((q) => assert.equal(overlaps(p, q), false, key)));
  }
});

const overlapsReach = (o, p) => Math.hypot(...o.center.map((c, i) => c - p[i])) < o.radius + 1e-6;
