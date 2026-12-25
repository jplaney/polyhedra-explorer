// The six regular 4D shapes: solids glued face to face until they close up in
// the fourth dimension, the way regular polygons close up into the Platonic
// solids.
//
// Each can be unfolded. A net joins every cell to one parent across a shared
// face, all the way back to a first cell. Flat, the whole net lies in ordinary
// 3D space; folding swings each cell about the face it hangs from, into the
// fourth dimension, until the loose faces meet.

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
const add = (a, b) => a.map((x, i) => x + b[i]);
const sub = (a, b) => a.map((x, i) => x - b[i]);
const scale = (a, s) => a.map((x) => x * s);
const length = (a) => Math.sqrt(dot(a, a));
const unit = (a) => scale(a, 1 / length(a));
const mean = (pts) => scale(pts.reduce(add), 1 / pts.length);
const near = (a, b) => Math.abs(a - b) < 1e-6;

const PHI = (1 + Math.sqrt(5)) / 2;

// ------------------------------------------------------------ vertices

const signs = (p) => p.reduce((out, x) => out.flatMap((q) => (x ? [[...q, x], [...q, -x]] : [[...q, 0]])), [[]]);

function permutations(p, evenOnly) {
  const out = new Map();
  const visit = (rest, chosen, odd) => {
    if (!rest.length) return void ((!evenOnly || !odd) && out.set(chosen.join(), chosen));
    rest.forEach((x, i) => visit([...rest.slice(0, i), ...rest.slice(i + 1)], [...chosen, x], odd !== (i % 2 === 1)));
  };
  visit(p, [], false);
  return [...out.values()];
}
// Every arrangement of the coordinates with every choice of signs. (Even
// arrangements only, for the coordinates of the 600-cell.)
const spread = (p, evenOnly = false) => permutations(p, evenOnly).flatMap(signs);

const VERTICES = {
  simplex: () => {
    const h = 1 / Math.sqrt(5);
    return [[1, 1, 1, -h], [1, -1, -1, -h], [-1, 1, -1, -h], [-1, -1, 1, -h], [0, 0, 0, 4 * h]];
  },
  tesseract: () => spread([1, 1, 1, 1]),
  cross: () => spread([1, 0, 0, 0]),
  octaplex: () => spread([1, 1, 0, 0]),
  tetraplex: () => [...spread([1, 0, 0, 0]), ...spread([0.5, 0.5, 0.5, 0.5]), ...spread([PHI / 2, 0.5, 1 / (2 * PHI), 0], true)],
};

// Corners of the dual: one for each cell, straight out through its middle.
// A cell is a largest set of corners that are all joined to one another, for
// the shapes whose cells are tetrahedra.
function tetrahedralCells(V) {
  const edge = Math.min(...V.slice(1).map((v) => length(sub(v, V[0]))));
  const joined = V.map((v) => V.flatMap((w, j) => (near(length(sub(v, w)), edge) ? [j] : [])));
  const out = [];
  joined.forEach((ns, a) => {
    for (const b of ns) if (b > a)
      for (const c of ns) if (c > b && joined[b].includes(c))
        for (const d of ns) if (d > c && joined[b].includes(d) && joined[c].includes(d)) out.push(unit(mean([V[a], V[b], V[c], V[d]])));
  });
  return out;
}

export const POLYTOPES = [
  { id: 'c5', name: '5-cell', cell: 'tetrahedron', perEdge: 3, corners: VERTICES.simplex, normals: () => VERTICES.simplex().map((v) => unit(scale(v, -1))), note: 'The 4D tetrahedron: the simplest shape there is in four dimensions.' },
  { id: 'c8', name: 'tesseract', cell: 'cube', perEdge: 3, corners: VERTICES.tesseract, normals: VERTICES.cross, note: 'The 4D cube. Salvador Dalí painted its flat net as a cross.' },
  { id: 'c16', name: '16-cell', cell: 'tetrahedron', perEdge: 4, corners: VERTICES.cross, normals: () => VERTICES.tesseract().map(unit), note: 'The 4D octahedron, with one corner at each end of the four axes.' },
  { id: 'c24', name: '24-cell', cell: 'octahedron', perEdge: 3, corners: VERTICES.octaplex, normals: () => [...VERTICES.cross(), ...VERTICES.tesseract().map(unit)], note: 'The odd one out: nothing in 3D corresponds to it.' },
  { id: 'c120', name: '120-cell', cell: 'dodecahedron', perEdge: 3, corners: () => tetrahedralCells(VERTICES.tetraplex()), normals: VERTICES.tetraplex, note: 'The 4D dodecahedron.' },
  { id: 'c600', name: '600-cell', cell: 'tetrahedron', perEdge: 5, corners: VERTICES.tetraplex, normals: () => tetrahedralCells(VERTICES.tetraplex()), note: 'The 4D icosahedron, with twenty tetrahedra round every corner.' },
];

// Put a face's corners in order round its middle.
function inOrder(V, face) {
  const c = mean(face.map((i) => V[i]));
  const u = unit(sub(V[face[0]], c));
  const other = face.map((i) => sub(V[i], c)).map((d) => sub(d, scale(u, dot(d, u)))).find((d) => length(d) > 1e-6);
  const w = unit(other);
  const angle = (i) => Math.atan2(dot(sub(V[i], c), w), dot(sub(V[i], c), u));
  return face.slice().sort((a, b) => angle(a) - angle(b));
}

const cache = new Map();

/**
 * A 4D shape with unit edges, centred on the origin and turned so its first
 * cell faces straight down the fourth axis:
 * { corners, cells: [{ verts, normal, center, faces: [{ verts, to }] }],
 *   layers, inradius, circumradius, bend }.
 * `to` is the cell across a face, `layers` lists cells by how directly they
 * face the first one, and `bend` is the fold angle at every face.
 */
export function polytope(id) {
  if (!cache.has(id)) cache.set(id, build(POLYTOPES.find((p) => p.id === id)));
  return cache.get(id);
}

function build(def) {
  let V = def.corners(), N = def.normals();
  // Turn the first cell's outward direction to -w: reflect in the plane
  // halfway between, which only swaps left and right.
  const down = [0, 0, 0, -1];
  const mirror = sub(N[0], down);
  if (length(mirror) > 1e-9) {
    const m = unit(mirror);
    const flip = (v) => sub(v, scale(m, 2 * dot(v, m)));
    (V = V.map(flip)), (N = N.map(flip));
  }
  const members = N.map((n) => {
    const d = V.map((v) => dot(v, n)), top = Math.max(...d);
    return V.flatMap((_, i) => (near(d[i], top) ? [i] : []));
  });
  const closest = Math.max(...N.slice(1).map((n) => dot(n, N[0])));
  const edge = Math.min(...members[0].slice(1).map((i) => length(sub(V[i], V[members[0][0]]))));
  V = V.map((v) => scale(v, 1 / edge));
  const cells = N.map((normal, i) => ({
    verts: members[i],
    normal,
    center: mean(members[i].map((k) => V[k])),
    faces: N.flatMap((m, j) =>
      j !== i && near(dot(normal, m), closest) ? [{ to: j, verts: inOrder(V, members[i].filter((k) => members[j].includes(k))) }] : []),
  }));
  const byHeight = new Map();
  cells.forEach((c, i) => {
    const h = Math.round(c.normal[3] * 1e5) + 0; // no separate -0
    byHeight.set(h, [...(byHeight.get(h) ?? []), i]);
  });
  return {
    ...def,
    corners: V,
    cells,
    layers: [...byHeight].sort(([a], [b]) => a - b).map(([, group]) => group),
    inradius: length(cells[0].center),
    circumradius: length(V[0]),
    bend: Math.acos(closest),
  };
}

// ------------------------------------------------------------ folding

// A rigid motion of 4D space: { M: 4 rows, t }.
const STAY = { M: [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]], t: [0, 0, 0, 0] };
export const move = ({ M, t }, v) => M.map((row, i) => dot(row, v) + t[i]);
const compose = (A, B) => ({
  M: A.M.map((row) => [0, 1, 2, 3].map((j) => row.reduce((s, x, k) => s + x * B.M[k][j], 0))),
  t: move(A, B.t),
});

// Swing cell c about the face it shares with cell p, by `angle`, towards
// lying flat beside p.
function swing(shape, p, c, angle) {
  const from = shape.cells[c].normal, to = shape.cells[p].normal;
  // The turn happens in the plane of the two outward directions, u and w;
  // everything along the face stays put.
  const u = from, w = unit(sub(to, scale(from, dot(to, from))));
  const cos = Math.cos(angle) - 1, sin = Math.sin(angle);
  const M = STAY.M.map((row, i) => row.map((x, j) => x + cos * (u[i] * u[j] + w[i] * w[j]) + sin * (w[i] * u[j] - u[i] * w[j])));
  const pin = shape.corners[shape.cells[c].faces.find((f) => f.to === p).verts[0]];
  return { M, t: sub(pin, move({ M, t: [0, 0, 0, 0] }, pin)) };
}

/**
 * Where each cell of a net goes when it is folded by `fold`, from 0 (flat) to
 * 1 (closed up). `net` lists [cell, parent] with parents first and null for
 * the first cell, which never moves. Returns a Map from cell to its motion.
 */
export function folded(shape, net, fold) {
  const at = new Map();
  for (const [c, p] of net) at.set(c, p === null ? STAY : compose(at.get(p), swing(shape, p, c, (1 - fold) * shape.bend)));
  return at;
}

/**
 * A net of the first `count` layers of cells. Each cell hangs from a
 * neighbour in an earlier layer, by the shortest chain back to the first.
 * Laid flat, no two cells of these nets overlap (the tests check).
 */
export function netOfLayers(shape, count) {
  const steps = new Map([[shape.layers[0][0], 0]]);
  const net = [[shape.layers[0][0], null]];
  for (const layer of shape.layers.slice(1, count)) {
    const hung = layer.map((c) => {
      const parents = shape.cells[c].faces.map((f) => f.to).filter((p) => steps.has(p));
      return [c, parents.reduce((a, b) => (steps.get(b) < steps.get(a) ? b : a))];
    });
    for (const [c, p] of hung) steps.set(c, steps.get(p) + 1);
    net.push(...hung);
  }
  return net;
}

/**
 * The cells round one edge of the first cell, hung in two chains either side
 * of it, so that a gap is left where the chains' ends would meet:
 * { net, edge: [corner, corner], ends: [[cell, face corners] × 2] }.
 */
export function netRoundEdge(shape) {
  const [first] = shape.layers[0];
  const edge = shape.cells[first].faces[0].verts.slice(0, 2);
  const has = (c) => edge.every((v) => shape.cells[c].verts.includes(v));
  const ring = [first];
  while (ring.length < shape.perEdge)
    ring.push(shape.cells[ring.at(-1)].faces.map((f) => f.to).find((c) => has(c) && !ring.includes(c)));
  const half = Math.ceil(ring.length / 2);
  const net = [[first, null]];
  for (let i = 1; i < half; i++) net.push([ring[i], ring[i - 1]]);
  for (let i = ring.length - 1; i >= half; i--) net.push([ring[i], ring[(i + 1) % ring.length]]);
  const a = ring[half - 1], b = ring[half];
  const face = shape.cells[a].faces.find((f) => f.to === b).verts;
  return { net, edge, ends: [[a, face], [b, face]] };
}

/** The angle still open between the two loose ends round an edge, in degrees. */
export function openAngle(shape, { edge, ends }, at) {
  const [d, e] = ends.map(([c, face]) => {
    const m = at.get(c);
    const mid = mean(edge.map((v) => move(m, shape.corners[v])));
    return unit(sub(mean(face.map((v) => move(m, shape.corners[v]))), mid));
  });
  // Half-chord form: exact for tiny angles, where arccos is not.
  return (2 * Math.asin(Math.min(1, length(sub(d, e)) / 2)) * 180) / Math.PI;
}
