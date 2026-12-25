// The 4D view: a regular 4D shape, folded up from its net, drawn as its
// shadow in 3D.
//
// The shadow is cast from a point beyond the far end of the shape, so cells
// further along the fourth axis look bigger. The first cell never moves and
// always looks its true size. Cells close to the viewpoint would hide all the
// others, so they are drawn as outlines only.

import * as THREE from 'three';
import { folded, move, netOfLayers, netRoundEdge, openAngle, polytope } from './polytopes.js';

const VIEW_RADIUS = 3; // every stage is drawn to fit a ball this big
const RAMP = ['#e6c88f', '#c98a5e', '#b0566a', '#7a6a99', '#4a6f8f'].map((c) => new THREE.Color(c));

function rampColor(t) {
  const x = THREE.MathUtils.clamp(t, 0, 1) * (RAMP.length - 1), i = Math.min(Math.floor(x), RAMP.length - 2);
  return RAMP[i].clone().lerp(RAMP[i + 1], x - i);
}

// The turn that stands the shape up: its first edge points at the viewer and
// the gap round that edge opens upwards.
function uprightTurn(shape) {
  const { net, edge, ends } = netRoundEdge(shape);
  const at = folded(shape, net, 0);
  const middle = (c, ids) => ids.reduce((s, v) => s.add(new THREE.Vector3(...move(at.get(c), shape.corners[v]))), new THREE.Vector3()).divideScalar(ids.length);
  const mid = middle(net[0][0], edge);
  const z = middle(net[0][0], [edge[0]]).sub(mid).normalize();
  const y = ends.reduce((s, [c, face]) => s.add(middle(c, face).sub(mid).normalize()), new THREE.Vector3()).normalize();
  const x = new THREE.Vector3().crossVectors(y, z);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)).invert();
}

const smooth = (x, from, to) => {
  const t = THREE.MathUtils.clamp((x - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
};

/** `lineMat` draws the cells' edges; `spineColor()` gives the marked edge's colour. */
export function createFourD({ lineMat, spineColor }) {
  const group = new THREE.Group();
  group.visible = false;

  const faceMat = new THREE.MeshStandardMaterial({
    vertexColors: true, flatShading: true, side: THREE.DoubleSide, roughness: 0.6, metalness: 0.05,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
  });
  const faces = new THREE.Mesh(new THREE.BufferGeometry(), faceMat);
  const lines = new THREE.LineSegments(new THREE.BufferGeometry(), lineMat);
  const spine = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 12), new THREE.MeshBasicMaterial({ depthTest: false, transparent: true }));
  spine.renderOrder = 3;
  faces.frustumCulled = lines.frustumCulled = false;
  group.add(faces, lines, spine);

  let shape, stage, net, round, cells, framed;
  const view = { fold: 0, turn: 0, size: 1 };
  let fit = null; // where the drawing is centred and how big it is, eased

  /** Show stage 0, the cells round one edge, or stage n, the first cell and n layers. */
  function show(id, n) {
    shape = polytope(id);
    group.quaternion.copy(uprightTurn(shape));
    stage = n;
    round = n === 0 ? netRoundEdge(shape) : null;
    net = round ? round.net : netOfLayers(shape, n + 1);
    const layerOf = new Map(shape.layers.flatMap((layer, i) => layer.map((c) => [c, i])));
    cells = net.map(([c], i) => {
      const { verts, faces: fs, center } = shape.cells[c];
      const edges = new Map();
      for (const f of fs) f.verts.forEach((v, k) => {
        const w = f.verts[(k + 1) % f.verts.length];
        edges.set(v < w ? `${v},${w}` : `${w},${v}`, [verts.indexOf(v), verts.indexOf(w)]);
      });
      return {
        id: c, center, corners: verts.map((v) => shape.corners[v]), edges: [...edges.values()],
        faces: fs.map((f) => f.verts.map((v) => verts.indexOf(v))),
        color: rampColor(round ? i / (net.length - 1) : layerOf.get(c) / (shape.layers.length - 1)),
      };
    });
    const tris = cells.reduce((s, c) => s + c.faces.reduce((t, f) => t + f.length - 2, 0), 0);
    // The smaller shapes also get their whole frame, with the cells floating
    // inside it. With more cells than this it is only clutter.
    framed = shape.cells.length <= 24;
    const segments = cells.reduce((s, c) => s + c.edges.length, 0) * (framed ? 2 : 1);
    const colors = new Float32Array(tris * 9);
    let o = 0;
    for (const c of cells) for (const f of c.faces) for (let k = 0; k < (f.length - 2) * 3; k++) o = c.color.toArray(colors, o) && o + 3;
    faces.geometry.dispose();
    lines.geometry.dispose();
    faces.geometry = new THREE.BufferGeometry();
    faces.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(tris * 9), 3));
    faces.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    lines.geometry = new THREE.BufferGeometry();
    lines.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(segments * 6), 3));
    fit = null;
    draw();
  }

  function draw() {
    const at = folded(shape, net, view.fold);
    const cos = Math.cos(view.turn), sin = Math.sin(view.turn);
    const turned = ([x, y, z, w]) => [x * cos - w * sin, y, z, x * sin + w * cos];
    const placed = cells.map((c) => {
      const m = at.get(c.id);
      return { corners: c.corners.map((v) => turned(move(m, v))), center: turned(move(m, c.center)) };
    });
    let top = -Infinity;
    for (const c of placed) for (const v of c.corners) top = Math.max(top, v[3]);
    const eye = Math.max(1.5 * shape.circumradius, top + 0.8 * shape.circumradius);
    const shadow = (v) => {
      const s = (eye + shape.inradius) / (eye - v[3]);
      return [v[0] * s, v[1] * s, v[2] * s];
    };

    const P = faces.geometry.attributes.position, L = lines.geometry.attributes.position;
    let p = 0, l = 0;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    cells.forEach((c, i) => {
      const { corners, center } = placed[i];
      // Fade a cell's faces away as it nears the viewpoint.
      const fade = 1 - smooth(center[3] / shape.inradius, 0.3, 0.75);
      const drawn = corners.map((v) => shadow(v.map((x, d) => center[d] + (x - center[d]) * view.size * fade)));
      for (const f of c.faces)
        for (let k = 1; k + 1 < f.length; k++) for (const v of [f[0], f[k], f[k + 1]]) P.array.set(drawn[v], (p += 3) - 3);
      const outline = corners.map((v) => shadow(v.map((x, d) => center[d] + (x - center[d]) * view.size)));
      const frame = framed ? corners.map(shadow) : outline;
      for (const ring of framed ? [drawn, frame] : [frame])
        for (const [a, b] of c.edges) {
          L.array.set(ring[a], (l += 3) - 3);
          L.array.set(ring[b], (l += 3) - 3);
        }
      for (const v of frame) for (let d = 0; d < 3; d++) (lo[d] = Math.min(lo[d], v[d])), (hi[d] = Math.max(hi[d], v[d]));
    });
    P.needsUpdate = L.needsUpdate = true;

    const middle = lo.map((x, d) => (x + hi[d]) / 2);
    let radius = 0;
    for (let k = 0; k < L.array.length; k += 3)
      radius = Math.max(radius, Math.hypot(L.array[k] - middle[0], L.array[k + 1] - middle[1], L.array[k + 2] - middle[2]));
    const now = [...middle, radius];
    fit = fit && view.turn ? fit.map((x, d) => x + (now[d] - x) * 0.15) : now;
    const s = VIEW_RADIUS / fit[3];
    group.scale.setScalar(s);
    group.position.set(-fit[0] * s, -fit[1] * s, -fit[2] * s).applyQuaternion(group.quaternion);

    spine.visible = !!round;
    if (round) {
      spine.material.color.set(spineColor());
      const m = at.get(net[0][0]);
      const [a, b] = round.edge.map((v) => new THREE.Vector3(...shadow(turned(move(m, shape.corners[v])))));
      spine.position.copy(a).add(b).multiplyScalar(0.5);
      spine.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      spine.scale.set(0.03, a.distanceTo(b), 0.03);
    }
  }

  return {
    group,
    radius: VIEW_RADIUS,
    view,
    show,
    draw,
    /** What is on screen: the shape, how many cells, and the gap in degrees (at an edge). */
    describe: () => ({ shape, stage, count: net.length, gap: round ? openAngle(shape, round, folded(shape, net, view.fold)) : null }),
  };
}
