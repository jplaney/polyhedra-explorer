// Can copies of one solid fill space face to face, and how do they turn?
//
// The answer is a rule: for every face, where the neighbour across it goes.
// Copies all follow the same rule, so the whole lattice grows from it. A rule
// works if
//   - crossing a face and coming back through the face you landed on returns
//     you to where you started, and
//   - going round any edge, cell by cell, brings you back after exactly 360°.
// By Poincaré's polyhedron theorem that is enough: cells following such a rule
// fill space with no gaps or overlaps.

import { distance, buildSolid } from './geometry.js';
import { IDENTITY, applyTransform, makeInstance, placementsOnFace } from './snap.js';
import { dihedralAt, toDegrees } from './edges.js';

const FULL = 360;
const TOL = 1e-6;
const MAX_STEPS = 200000;

// Whether `left` degrees can be made up from the given angles.
function canFill(left, angles, from = 0) {
  if (Math.abs(left) < TOL) return true;
  for (let i = from; i < angles.length; i++) if (angles[i] < left + TOL && canFill(left - angles[i], angles, i)) return true;
  return false;
}

// How simple a neighbour's turn is: slid across, mirrored, then anything else.
function complexity({ T }, solid, f) {
  if (T.R.every((x, i) => Math.abs(x - IDENTITY.R[i]) < 1e-9)) return 0;
  return solid.faces[f].verts.every((v) => distance(applyTransform(T, solid.vertices[v]), solid.vertices[v]) < 1e-6) ? 1 : 2;
}

const cache = new Map();

/**
 * { rule, reason }. `rule` holds one transform per face, taking the solid to
 * its neighbour across that face, or is null. Then `reason` is 'angles' if the
 * solid can't fill space face to face at all, because some edge can never add
 * up to 360°, or 'none' if no rule was found.
 */
export function fillingRule(key) {
  if (!cache.has(key)) cache.set(key, search(key));
  return cache.get(key);
}

function search(key) {
  const solid = buildSolid(key);
  const cell = makeInstance(key, IDENTITY);
  const edgeId = (a, b) => (a < b ? `${a},${b}` : `${b},${a}`);
  const edges = new Map(); // edge → { angle, faces }
  for (const [a, b] of solid.edges)
    edges.set(edgeId(a, b), { angle: toDegrees(dihedralAt(cell, cell.vertices[a], cell.vertices[b])), faces: [] });
  solid.faces.forEach((f, fi) => f.verts.forEach((v, i) => edges.get(edgeId(v, f.verts[(i + 1) % f.sides])).faces.push(fi)));

  const angles = [];
  for (const { angle } of edges.values()) if (!angles.some((a) => Math.abs(a - angle) < TOL)) angles.push(angle);
  const fillable = new Map();
  const canClose = (left) => {
    const k = left.toFixed(5);
    if (!fillable.has(k)) fillable.set(k, canFill(left, angles));
    return fillable.get(k);
  };
  if (!angles.every((a) => canClose(FULL - a))) return { rule: null, reason: 'angles' };

  // Every way to put a neighbour on each face, with the neighbour's own name
  // for each corner of the face they share.
  const options = solid.faces.map((face, f) =>
    placementsOnFace(key, cell, f)
      .map(({ T, face: onto }) => ({
        T, onto,
        corner: new Map(face.verts.map((v) => [v, solid.faces[onto].verts.find((w) => distance(applyTransform(T, solid.vertices[w]), solid.vertices[v]) < 1e-6)])),
      }))
      .filter((o) => o.onto !== f || [...o.corner].every(([v, w]) => o.corner.get(w) === v))
      .map((o) => ({ ...o, cost: complexity(o, solid, f) }))
      .sort((a, b) => a.cost - b.cost),
  );
  const inverse = (f, { onto, corner }) =>
    options[onto].find((o) => o.onto === f && [...corner].every(([v, w]) => o.corner.get(w) === v));

  const rule = solid.faces.map(() => null);

  // Go round an edge from inside the cell, out through face f, until back at
  // the start or at a face with no rule yet.
  const edgeWorks = (f0, a0, b0) => {
    let f = f0, a = a0, b = b0, turned = 0;
    for (;;) {
      const e = edges.get(edgeId(a, b));
      turned += e.angle;
      if (!canClose(FULL - turned)) return false;
      const step = rule[f];
      if (!step) return true;
      (a = step.corner.get(a)), (b = step.corner.get(b));
      f = edges.get(edgeId(a, b)).faces.find((x) => x !== step.onto);
      if (f === f0 && a === a0 && b === b0) return Math.abs(FULL / turned - Math.round(FULL / turned)) < TOL;
      if (FULL - turned < TOL) return false; // full circle, but turned some other way
    }
  };
  const faceWorks = (f) =>
    solid.faces[f].verts.every((v, i, vs) => {
      const w = vs[(i + 1) % vs.length];
      return edgeWorks(f, v, w);
    });

  let steps = 0;
  const assign = () => {
    const f = rule.indexOf(null);
    if (f < 0) return true;
    for (const o of options[f]) {
      if (rule[o.onto] || ++steps > MAX_STEPS) continue;
      const back = inverse(f, o);
      if (!back) continue;
      rule[f] = o;
      rule[o.onto] = o.onto === f ? o : back;
      if (faceWorks(f) && faceWorks(o.onto) && assign()) return true;
      rule[f] = rule[o.onto] = null;
    }
    return false;
  };
  return assign() ? { rule: rule.map((o) => o.T), reason: null } : { rule: null, reason: 'none' };
}
