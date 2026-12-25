// Honeycombs: ways to fill space face to face, mostly with more than one kind
// of solid.
//
// Each recipe is a lattice (three translations that repeat the pattern) and
// the cells in one repeat, as [solid, centre, turn]. All have unit edges. The
// solids made from coordinates keep their axes aligned with x, y and z, so in
// the cubic recipes most need no turn. The tests check that every recipe
// really fills space. The gyrobifastigium has no recipe: its neighbours are
// found by the search in tiling.js.

import { axisAngle, buildSolid, distance } from './geometry.js';
import { IDENTITY, SpatialIndex, compose, grow, makeInstance } from './snap.js';
import { fillingRule } from './tiling.js';

const Q = Math.SQRT2, H = Math.sqrt(3);
const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];
const turn = (axis, degrees) => axisAngle(axis, (degrees * Math.PI) / 180);
const both = (A, B) => compose({ R: A, t: [0, 0, 0] }, { R: B, t: [0, 0, 0] }).R;

// Cubic lattices with cube side a: primitive, face-centred, body-centred.
const primitive = (a) => [[a, 0, 0], [0, a, 0], [0, 0, a]];
const faceCentred = (a) => [[0, a / 2, a / 2], [a / 2, 0, a / 2], [a / 2, a / 2, 0]];
const bodyCentred = (a) => [[-a / 2, a / 2, a / 2], [a / 2, -a / 2, a / 2], [a / 2, a / 2, -a / 2]];
const at = (a, x, y, z) => [a * x, a * y, a * z];

// Cubes standing on edge along each axis, in the middle of the cell's faces.
const tiltedCubes = (a) => [
  ['cube', at(a, 0, 0.5, 0.5), turn(X, 45)],
  ['cube', at(a, 0.5, 0, 0.5), turn(Y, 45)],
  ['cube', at(a, 0.5, 0.5, 0), turn(Z, 45)],
];
// Octagonal prisms along each axis, flats facing the other two.
const octagonalPrisms = (a) => [
  ['prism8', at(a, 0.5, 0, 0), both(turn(Y, 90), turn(Z, 22.5))],
  ['prism8', at(a, 0, 0.5, 0), both(turn(X, 90), turn(Z, 22.5))],
  ['prism8', at(a, 0, 0, 0.5), turn(Z, 22.5)],
];
// A tetrahedron and a truncated tetrahedron each come in two turns.
const FLIP = turn(Z, 90);

const recipe = (build) => ({ build });
const cubic = (centring, a, cells) => recipe(() => ({ lattice: centring(a), cells: cells(a) }));
// Layers of prisms, one edge high, over a flat tiling.
const prismatic = (u, v, cells) =>
  recipe(() => ({ lattice: [[...u, 0], [...v, 0], [0, 0, 1]], cells: cells.map(([key, [x, y], degrees = 0]) => [key, [x, y, 0], turn(Z, degrees)]) }));
// Each one's twelve neighbours lie straight across its faces.
const rhombicDodecahedra = recipe(() => {
  const [face] = buildSolid('rhombicDodecahedron').faces;
  return { lattice: faceCentred(2 * Q * Math.hypot(...face.center)), cells: [['rhombicDodecahedron', [0, 0, 0]]] };
});

export const HONEYCOMB_GROUPS = [
  {
    name: 'Mixed solids',
    items: [
      {
        id: 'octet', name: 'Octet truss',
        note: 'Tetrahedra fill the gaps between octahedra. Buckminster Fuller patented it as a building frame.',
        ...cubic(faceCentred, Q, (a) => [
          ['octahedron', at(a, 0.5, 0.5, 0.5)], ['tetrahedron', at(a, 0.25, 0.25, 0.25), FLIP], ['tetrahedron', at(a, 0.75, 0.75, 0.75)],
        ]),
      },
      {
        id: 'pyramids', name: 'Pyramids and tetrahedra',
        note: 'The octet truss with every octahedron cut into two square pyramids.',
        ...cubic(faceCentred, Q, (a) => {
          const lift = Q / 10; // the pyramid's centre above its base
          return [
            ['johnson1', [a / 2, a / 2, a / 2 + lift]], ['johnson1', [a / 2, a / 2, a / 2 - lift], turn(X, 180)],
            ['tetrahedron', at(a, 0.25, 0.25, 0.25), FLIP], ['tetrahedron', at(a, 0.75, 0.75, 0.75)],
          ];
        }),
      },
      {
        id: 'rectified', name: 'Cuboctahedra and octahedra',
        note: 'A stack of cubes with every corner cut off at the edge midpoints. The cut corners meet as octahedra.',
        ...cubic(primitive, Q, (a) => [['cuboctahedron', [0, 0, 0]], ['octahedron', at(a, 0.5, 0.5, 0.5)]]),
      },
      {
        id: 'truncated', name: 'Truncated cubes and octahedra',
        note: 'The same idea with smaller cuts, leaving octagons between the cubes.',
        ...cubic(primitive, 1 + Q, (a) => [['truncatedCube', [0, 0, 0]], ['octahedron', at(a, 0.5, 0.5, 0.5)]]),
      },
      {
        id: 'quarter', name: 'Truncated and plain tetrahedra',
        note: 'Truncated tetrahedra share hexagons, with small tetrahedra at the corners.',
        ...cubic(faceCentred, 2 * Q, (a) => [
          ['truncatedTetrahedron', [0, 0, 0]], ['truncatedTetrahedron', at(a, 0.75, 0.75, 0.75), FLIP],
          ['tetrahedron', at(a, 0.25, 0.25, 0.25)], ['tetrahedron', at(a, 0.5, 0.5, 0.5), FLIP],
        ]),
      },
      {
        id: 'cantellated', name: 'Rhombicuboctahedra, cuboctahedra, cubes',
        note: 'Cubes stand on edge between the rhombicuboctahedra.',
        ...cubic(primitive, 1 + Q, (a) => [['rhombicuboctahedron', [0, 0, 0]], ['cuboctahedron', at(a, 0.5, 0.5, 0.5)], ...tiltedCubes(a)]),
      },
      {
        id: 'cantitruncated', name: 'Truncated cuboctahedra, truncated octahedra, cubes',
        note: 'Every truncated octahedron is wrapped by eight truncated cuboctahedra and six cubes.',
        ...cubic(primitive, 1 + 2 * Q, (a) => [['truncatedCuboctahedron', [0, 0, 0]], ['truncatedOctahedron', at(a, 0.5, 0.5, 0.5)], ...tiltedCubes(a)]),
      },
      {
        id: 'runcic', name: 'Rhombicuboctahedra, cubes, tetrahedra',
        note: 'Tetrahedra plug the triangles that the cubes leave open.',
        ...cubic(faceCentred, 2 + Q, (a) => [
          ['rhombicuboctahedron', [0, 0, 0]], ['cube', at(a, 0.5, 0.5, 0.5)],
          ['tetrahedron', at(a, 0.25, 0.25, 0.25)], ['tetrahedron', at(a, 0.75, 0.75, 0.75), FLIP],
        ]),
      },
      {
        id: 'cantic', name: 'Truncated octahedra, cuboctahedra, truncated tetrahedra',
        note: 'Three Archimedean solids, meeting on squares, hexagons and triangles.',
        ...cubic(faceCentred, 3 * Q, (a) => [
          ['truncatedOctahedron', [0, 0, 0]], ['cuboctahedron', at(a, 0.5, 0.5, 0.5)],
          ['truncatedTetrahedron', at(a, 0.25, 0.25, 0.25)], ['truncatedTetrahedron', at(a, 0.75, 0.75, 0.75), FLIP],
        ]),
      },
      {
        id: 'runcicantic', name: 'Truncated cuboctahedra, truncated cubes, truncated tetrahedra',
        note: 'The largest repeat here built from Archimedean solids alone.',
        ...cubic(faceCentred, 2 + 3 * Q, (a) => [
          ['truncatedCuboctahedron', [0, 0, 0]], ['truncatedCube', at(a, 0.5, 0.5, 0.5)],
          ['truncatedTetrahedron', at(a, 0.25, 0.25, 0.25)], ['truncatedTetrahedron', at(a, 0.75, 0.75, 0.75), FLIP],
        ]),
      },
      {
        id: 'runcitruncated', name: 'Truncated cubes, rhombicuboctahedra, octagonal prisms, cubes',
        note: 'Four kinds of cell: octagonal prisms hold the truncated cubes apart.',
        ...cubic(primitive, 2 + Q, (a) => [
          ['truncatedCube', [0, 0, 0]], ['rhombicuboctahedron', at(a, 0.5, 0.5, 0.5)], ...octagonalPrisms(a),
          ['cube', at(a, 0, 0.5, 0.5)], ['cube', at(a, 0.5, 0, 0.5)], ['cube', at(a, 0.5, 0.5, 0)],
        ]),
      },
      {
        id: 'omnitruncated', name: 'Truncated cuboctahedra and octagonal prisms',
        note: 'Two interlocking frames of truncated cuboctahedra, joined by prisms and meeting on hexagons.',
        ...cubic(bodyCentred, 2 + 2 * Q, (a) => [['truncatedCuboctahedron', [0, 0, 0]], ...octagonalPrisms(a)]),
      },
    ],
  },
  {
    name: 'Layers of prisms',
    items: [
      {
        id: 'trihexagonal', name: 'Hexagonal and triangular prisms',
        note: 'Layers of the woven pattern of Japanese kagome baskets.',
        ...prismatic([2, 0], [1, H], [['prism6', [0, 0]], ['prism3', [1, 1 / H], -90], ['prism3', [0, 2 / H], 90]]),
      },
      {
        id: 'rhombitrihexagonal', name: 'Hexagonal and triangular prisms, cubes',
        note: 'Each hexagonal prism is ringed by six cubes and six triangular prisms.',
        ...prismatic([((1 + H) * H) / 2, (1 + H) / 2], [0, 1 + H], [
          ['prism6', [0, 0]],
          ['cube', [((1 + H) * H) / 4, (1 + H) / 4], 30], ['cube', [0, (1 + H) / 2]], ['cube', [((1 + H) * H) / 4, (-(1 + H)) / 4], -30],
          ['prism3', [(1 + H) / H, 0], 180], ['prism3', [(1 + H) / (2 * H), (1 + H) / 2], 240],
        ]),
      },
      {
        id: 'truncatedSquare', name: 'Octagonal prisms and cubes',
        note: 'The classic octagon-and-square floor, stacked.',
        ...prismatic([1 + Q, 0], [0, 1 + Q], [['prism8', [0, 0], 22.5], ['cube', [(1 + Q) / 2, (1 + Q) / 2], 45]]),
      },
      {
        id: 'elongated', name: 'Cubes and triangular prisms',
        note: 'Rows of cubes alternate with rows of triangular prisms.',
        ...prismatic([1, 0], [0.5, 1 + H / 2], [['cube', [0, 0]], ['prism3', [0, 0.5 + H / 6], 90], ['prism3', [0.5, 0.5 + H / 3], -90]]),
      },
    ],
  },
  {
    name: 'One solid',
    items: [
      { id: 'cubes', name: 'Cubes', note: 'The everyday grid: four cubes round every edge.', ...cubic(primitive, 1, () => [['cube', [0, 0, 0]]]) },
      { id: 'truncatedOctahedra', name: 'Truncated octahedra', note: 'The only Archimedean solid that fills space alone. Lord Kelvin based his ideal foam on it.', ...cubic(bodyCentred, 2 * Q, () => [['truncatedOctahedron', [0, 0, 0]]]) },
      { id: 'rhombicDodecahedra', name: 'Rhombic dodecahedra', note: 'The shape that evenly stacked balls swell into when squeezed together.', ...rhombicDodecahedra },
      { id: 'gyrobifastigia', name: 'Gyrobifastigia', note: 'The only Johnson solid that fills space alone.', solid: 'johnson26' },
      { id: 'hexagonalPrisms', name: 'Hexagonal prisms', note: 'Honeycomb cells, stacked.', ...prismatic([1.5, H / 2], [0, H], [['prism6', [0, 0]]]) },
      { id: 'triangularPrisms', name: 'Triangular prisms', note: 'Six round every upright edge.', ...prismatic([1, 0], [0.5, H / 2], [['prism3', [0, 0], 90], ['prism3', [0.5, H / 6], -90]]) },
    ],
  },
];

export const HONEYCOMBS = new Map(HONEYCOMB_GROUPS.flatMap((g) => g.items.map((h) => [h.id, h])));

/** The lattice and cells of one repeat, or null if it is found by search. */
export const repeatOf = (id) => HONEYCOMBS.get(id).build?.() ?? null;

const ORIGIN = [0, 0, 0];

// Every cell whose centre is within `reach` of the origin.
function cellsWithin(id, reach) {
  const h = HONEYCOMBS.get(id);
  if (h.solid) {
    // Grow from one cell, far enough that the ball of that radius is full.
    const seed = makeInstance(h.solid, IDENTITY);
    const index = new SpatialIndex();
    index.insert(seed);
    let all = [seed], frontier = [seed];
    const sides = new Set(seed.faces.map((f) => f.sides));
    while (frontier.length) {
      frontier = grow({ seeds: frontier, index, sides, mode: 'rule', ruleFor: (k) => fillingRule(k).rule, limit: 5000 })
        .filter((c) => distance(c.center, ORIGIN) <= reach + seed.radius);
      all = all.concat(frontier);
    }
    return all.filter((c) => distance(c.center, ORIGIN) <= reach).map((c) => ({ key: c.key, T: c.T }));
  }
  const { lattice: [u, v, w], cells } = h.build();
  // Rows of the inverse lattice bound how many repeats can matter.
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const det = Math.abs(dot(u, cross(v, w)));
  const span = Math.max(...cells.map(([, c]) => Math.hypot(...c)));
  const [nu, nv, nw] = [cross(v, w), cross(w, u), cross(u, v)].map((n) => Math.ceil(((reach + span) * Math.hypot(...n)) / det));
  const out = [];
  for (let i = -nu; i <= nu; i++)
    for (let j = -nv; j <= nv; j++)
      for (let k = -nw; k <= nw; k++)
        for (const [key, c, R = IDENTITY.R] of cells) {
          const t = c.map((x, d) => x + i * u[d] + j * v[d] + k * w[d]);
          if (Math.hypot(...t) <= reach) out.push({ key, T: { R, t } });
        }
  return out;
}

/**
 * A round piece of a honeycomb, centred on its first cell: whole shells of
 * cells, nearest first, until there are at least `count`. Stops short of
 * `limit`. Returns [{ key, T }].
 */
export function honeycomb(id, count, limit = Infinity) {
  let reach = 2, cells = [];
  while (cells.length < count * 1.5) cells = cellsWithin(id, (reach *= 1.3));
  const far = (c) => Math.hypot(...c.T.t);
  cells.sort((a, b) => far(a) - far(b));
  const out = [];
  for (let i = 0; i < cells.length && out.length < count; ) {
    let j = i;
    while (j < cells.length && far(cells[j]) - far(cells[i]) < 1e-6) j++;
    if (out.length && out.length + j - i > limit) break;
    out.push(...cells.slice(i, j));
    i = j;
  }
  return out;
}

/** What a honeycomb is made of, per repeat: [[key, how many]]. */
export function ingredients(id) {
  const repeat = repeatOf(id);
  if (!repeat) return [[HONEYCOMBS.get(id).solid, 1]];
  const counts = new Map();
  for (const [key] of repeat.cells) counts.set(key, (counts.get(key) ?? 0) + 1);
  return [...counts];
}

/** Volume of a solid with unit edges. */
export function volumeOf(key) {
  const s = buildSolid(key);
  let six = 0;
  for (const f of s.faces)
    for (let i = 1; i + 1 < f.sides; i++) {
      const [a, b, c] = [f.verts[0], f.verts[i], f.verts[i + 1]].map((v) => s.vertices[v]);
      six += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    }
  return six / 6;
}
