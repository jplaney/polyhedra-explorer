import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { SOLIDS, FAMILIES, buildSolid, describeFaces, faceNoun, vertexConfiguration } from './geometry.js';
import { IDENTITY, makeInstance, snapOptions, SpatialIndex, grow, faceVertices } from './snap.js';
import { JOHNSON_GROUPS } from './johnson.js';
import './catalan.js';
import { partsList } from './parts.js';
import { createFourD } from './fourd.js';
import { POLYTOPES, polytope } from './polytopes.js';
import { fillingRule } from './tiling.js';
import { HONEYCOMB_GROUPS, HONEYCOMBS, honeycomb, ingredients } from './honeycombs.js';
import { tileDesign, tileTriangles, toSTL, toZip } from './tiles.js';
import { edgeFan, gapPlacements, fillGap, angleLibrary, exactFills, toDegrees, ANGLE_TOLERANCE } from './edges.js';

const MAX_SOLIDS = 1500;
const STORAGE_KEY = 'polyhedra-explorer:v1';
const FACE_TOKENS = { 3: '--tri', 4: '--sq', 5: '--pent', 6: '--hex', 8: '--oct', 10: '--dec' };

const $ = (sel) => document.querySelector(sel);
const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
// "a cube", "an octahedron": every solid name here starts with a letter
// whose sound matches its spelling.
const capitalize = (text) => text[0].toUpperCase() + text.slice(1);
const aOrAn = (word) => `${/^[aeiou]/i.test(word) ? 'an' : 'a'} ${word}`;

const plural = (name) => (/(hedron|gium)$/.test(name) ? name.replace(/(on|um)$/, 'a') : `${name}s`);

// ------------------------------------------------------------ three.js setup

const stage = $('#stage');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
stage.prepend(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 2000);
camera.position.set(6, 4.5, 8);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.12;

scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(0.6, 1, 0.8);
camera.add(sun); // light follows the viewer so every face stays readable
scene.add(camera);

const solidMat = new THREE.MeshStandardMaterial({
  vertexColors: true, flatShading: true, roughness: 0.6, metalness: 0.05,
  polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
});
const edgeMat = new THREE.LineBasicMaterial({ transparent: true, opacity: 0.55 });
const ghostMat = new THREE.MeshStandardMaterial({
  vertexColors: true, flatShading: true, transparent: true, opacity: 0.5, depthWrite: false,
});
const ghostEdgeMat = new THREE.LineBasicMaterial({ transparent: true, opacity: 0.9 });
const highlightMat = new THREE.LineBasicMaterial({ depthTest: false });
// Drawn over a solid that a click would remove; pulled forward so it wins
// the depth test against the solid's own faces.
const removalMat = new THREE.MeshBasicMaterial({
  transparent: true, opacity: 0.55, depthWrite: false,
  polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4,
});
const removalEdgeMat = new THREE.LineBasicMaterial();

const solidsGroup = new THREE.Group();
scene.add(solidsGroup);

function applyTheme() {
  scene.background = new THREE.Color(cssVar('--stage'));
  edgeMat.color.set(cssVar('--edge'));
  highlightMat.color.set(cssVar('--hilite'));
  removalMat.color.set(cssVar('--blocked'));
  removalEdgeMat.color.set(cssVar('--blocked'));
}
applyTheme();
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
new MutationObserver(applyTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

// ------------------------------------------------------------ geometry cache

const geometryCache = new Map();

function solidGeometry(key) {
  if (geometryCache.has(key)) return geometryCache.get(key);
  const s = buildSolid(key);
  const positions = [], colors = [], triFace = [];
  s.faces.forEach((f, fi) => {
    const color = new THREE.Color(cssVar(FACE_TOKENS[f.sides]) || '#999');
    for (let i = 1; i < f.sides - 1; i++) {
      for (const vi of [f.verts[0], f.verts[i], f.verts[i + 1]]) {
        positions.push(...s.vertices[vi]);
        colors.push(color.r, color.g, color.b);
      }
      triFace.push(fi);
    }
  });
  const mesh = new THREE.BufferGeometry();
  mesh.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  mesh.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  mesh.computeVertexNormals();

  const edgePositions = [];
  for (const [a, b] of s.edges) edgePositions.push(...s.vertices[a], ...s.vertices[b]);
  const edges = new THREE.BufferGeometry();
  edges.setAttribute('position', new THREE.Float32BufferAttribute(edgePositions, 3));

  const g = { mesh, edges, triFace };
  geometryCache.set(key, g);
  return g;
}

const toMatrix4 = ({ R, t }) =>
  new THREE.Matrix4().set(R[0], R[1], R[2], t[0], R[3], R[4], R[5], t[1], R[6], R[7], R[8], t[2], 0, 0, 0, 1);

function setTransform(obj, T) {
  obj.matrixAutoUpdate = false;
  obj.matrix.copy(toMatrix4(T));
  obj.matrixWorldNeedsUpdate = true;
}

// ------------------------------------------------------------ state

const state = {
  selected: 'truncatedIcosahedron',
  instances: [],
  index: new SpatialIndex(),
  hover: null, // { inst, fi, options: [{ T, blocked }], choice }
  removal: null, // instance a click would remove while Shift or Alt is held
  edgeMode: false, // the edge tool is on: the pointer measures edges
  edgeHover: null, // { inst, a, b } edge under the pointer
  edge: null, // { a, b } edge being inspected, with its current fan
  fourD: false, // the 4D view is showing in place of the scene
  explode: 0, // how far the solids are drawn apart, as a share of their distance from the middle
  colorBySolid: false, // colour each kind of solid instead of each kind of face
  likesSolidColors: true, // whether new honeycombs are coloured that way
  kinds: [], // solids given a colour so far, in order
  allowOverlap: false,
  undo: [],
};

// One colour per kind of solid, kept apart from the face colours so amber
// still only ever means a triangle.
const KIND_COLORS = ['#d9c7a3', '#4a6f8f', '#b0566a', '#7d9a6f', '#7a6a99', '#c98a5e', '#5f9a98', '#8c8c86'];
const kindMats = KIND_COLORS.map((color) => {
  const m = solidMat.clone();
  m.vertexColors = false;
  m.color.set(color);
  return m;
});

function kindIndex(key) {
  if (!state.kinds.includes(key)) state.kinds.push(key);
  return state.kinds.indexOf(key) % KIND_COLORS.length;
}
const materialFor = (key) => (state.colorBySolid ? kindMats[kindIndex(key)] : solidMat);

function setColorBySolid(on) {
  state.colorBySolid = on;
  $('#color-solids').checked = on;
  for (const inst of state.instances) inst.object.material = materialFor(inst.key);
}

function addInstance(inst) {
  const g = solidGeometry(inst.key);
  const mesh = new THREE.Mesh(g.mesh, materialFor(inst.key));
  mesh.add(new THREE.LineSegments(g.edges, edgeMat));
  setTransform(mesh, inst.T);
  mesh.userData.inst = inst;
  inst.object = mesh;
  solidsGroup.add(mesh);
  state.instances.push(inst);
  state.index.insert(inst);
}

function removeInstance(inst) {
  solidsGroup.remove(inst.object);
  state.index.remove(inst);
  state.instances.splice(state.instances.indexOf(inst), 1);
}

const snapshot = () => state.instances.map(({ key, T }) => ({ key, T }));

function restore(snap) {
  solidsGroup.clear();
  state.instances = [];
  state.index = new SpatialIndex();
  for (const { key, T } of snap) if (SOLIDS[key]) addInstance(makeInstance(key, T));
}

function checkpoint() {
  state.undo.push({ scene: snapshot(), colorBySolid: state.colorBySolid, kinds: [...state.kinds] });
  if (state.undo.length > 100) state.undo.shift();
}

function save() {
  const { selected, colorBySolid, kinds } = state;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ selected, scene: snapshot(), colorBySolid, kinds }));
  } catch {
    // storage unavailable: the scene just won't survive a reload
  }
}

function changed() {
  leaveFourD();
  clearHover();
  renderPanel();
  if (state.edge) refreshEdge();
  if (state.explode) spread();
  save();
}

// ------------------------------------------------------------ solid preview card

const previewEl = $('#preview');
const previewRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
previewRenderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
previewEl.append(previewRenderer.domElement);
const previewScene = new THREE.Scene();
const previewCamera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
previewCamera.position.set(0, 0, 1.08 / Math.sin(THREE.MathUtils.degToRad(15)));
previewScene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.6));
const previewSun = new THREE.DirectionalLight(0xffffff, 1.6);
previewSun.position.set(0.6, 1, 0.8);
previewScene.add(previewSun);
const previewMesh = new THREE.Mesh(undefined, solidMat);
previewMesh.add(new THREE.LineSegments(undefined, edgeMat));
previewMesh.rotation.x = 0.4;
previewScene.add(previewMesh);
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function showPreview(key) {
  const g = solidGeometry(key);
  previewMesh.geometry = g.mesh;
  previewMesh.children[0].geometry = g.edges;
  previewMesh.scale.setScalar(1 / buildSolid(key).circumradius); // every solid fills the card
}

new ResizeObserver(() => {
  const { clientWidth: w, clientHeight: h } = previewEl;
  previewRenderer.setSize(w, h, false);
  previewCamera.aspect = w / h;
  previewCamera.updateProjectionMatrix();
}).observe(previewEl);

// ------------------------------------------------------------ placement preview

const ghost = new THREE.Mesh(undefined, ghostMat);
const ghostEdges = new THREE.LineSegments(undefined, ghostEdgeMat);
ghost.add(ghostEdges);
ghost.visible = false;
ghost.renderOrder = 1;
scene.add(ghost);

const highlight = new THREE.LineLoop(new THREE.BufferGeometry(), highlightMat);
highlight.renderOrder = 2;
highlight.visible = false;
scene.add(highlight);

const doomed = new THREE.Mesh(undefined, removalMat);
doomed.add(new THREE.LineSegments(undefined, removalEdgeMat));
doomed.renderOrder = 1;
doomed.visible = false;
scene.add(doomed);

function clearHover() {
  state.removal = null;
  doomed.visible = false;
  highlight.visible = false;
  setEdgeHover(null);
  if (!state.edge) {
    state.hover = null;
    ghost.visible = false;
  }
  renderStatus();
}

// Removal mode (Shift or Alt held): mark the solid under the pointer instead
// of previewing an addition.
function showRemoval(inst) {
  clearHover();
  state.removal = inst;
  const g = solidGeometry(inst.key);
  doomed.geometry = g.mesh;
  doomed.children[0].geometry = g.edges;
  setTransform(doomed, inst.T);
  doomed.visible = true;
  renderStatus();
}

function setHover(inst, fi) {
  const options = snapOptions(state.selected, inst, fi).map((T) => ({
    T,
    blocked: state.index.collides(makeInstance(state.selected, T)),
  }));
  const free = options.findIndex((o) => !o.blocked);
  state.hover = { inst, fi, options, choice: Math.max(free, 0) };
  state.removal = null;
  doomed.visible = false;

  const f = inst.faces[fi];
  const pts = faceVertices(inst, fi).map((p) => new THREE.Vector3(...p).addScaledVector(new THREE.Vector3(...f.normal), 0.004));
  highlight.geometry.setFromPoints(pts);
  highlight.visible = true;
  showGhost();
}

function showGhost() {
  const h = state.hover;
  if (!h || !h.options.length) {
    ghost.visible = false;
    renderStatus();
    return;
  }
  const opt = h.options[h.choice];
  const g = solidGeometry(state.selected);
  ghost.geometry = g.mesh;
  ghostEdges.geometry = g.edges;
  setTransform(ghost, opt.T);
  const bad = opt.blocked && !state.allowOverlap;
  ghostMat.color.set(bad ? cssVar('--blocked') : '#ffffff');
  ghostEdgeMat.color.set(bad ? cssVar('--blocked') : cssVar('--edge'));
  ghost.visible = true;
  renderStatus();
}

function cycleOrientation(step) {
  const h = state.hover;
  if (!h || h.options.length < 2) return;
  h.choice = (h.choice + step + h.options.length) % h.options.length;
  showGhost();
  if (state.edge) drawFan();
}

// ------------------------------------------------------------ picking

const raycaster = new THREE.Raycaster();
const pointer = { x: 0, y: 0, inside: false, removing: false };

function pick(clientX, clientY) {
  const rect = renderer.domElement.getBoundingClientRect();
  const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const hit = raycaster.intersectObjects(solidsGroup.children, false)[0];
  if (!hit) return null;
  const inst = hit.object.userData.inst;
  return { inst, fi: solidGeometry(inst.key).triFace[hit.faceIndex], point: hit.point.toArray() };
}

function hoverAt(clientX, clientY, removing = pointer.removing) {
  if (state.explode || state.fourD) return; // look, don't touch: nothing is drawn where it is
  const p = pick(clientX, clientY);
  if (!p) return clearHover();
  if (removing) {
    if (state.removal !== p.inst) showRemoval(p.inst);
    return;
  }
  if (state.edgeMode) return hoverEdge(p);
  const h = state.hover;
  if (h && h.inst === p.inst && h.fi === p.fi) return;
  setHover(p.inst, p.fi);
}

function place() {
  const h = state.hover;
  if (!h || !h.options.length) return;
  const opt = h.options[h.choice];
  if (opt.blocked && !state.allowOverlap) return toast('That spot overlaps another solid. Try another orientation.');
  if (state.instances.length >= MAX_SOLIDS) return toast(`The scene is capped at ${MAX_SOLIDS} solids.`);
  checkpoint();
  addInstance(makeInstance(state.selected, opt.T));
  changed();
  if (pointer.inside) hoverAt(pointer.x, pointer.y);
}

function removeAt(clientX, clientY) {
  if (state.explode || state.fourD) return;
  const p = pick(clientX, clientY);
  if (!p) return;
  checkpoint();
  removeInstance(p.inst);
  changed();
  if (pointer.inside) hoverAt(pointer.x, pointer.y);
}

function setRemoving(on) {
  if (pointer.removing === on) return;
  pointer.removing = on;
  if (pointer.inside && !down) hoverAt(pointer.x, pointer.y);
}

const canvas = renderer.domElement;
let down = null;
let moveQueued = false;

canvas.addEventListener('pointerdown', (e) => {
  down = { x: e.clientX, y: e.clientY, button: e.button };
});
canvas.addEventListener('pointermove', (e) => {
  Object.assign(pointer, { x: e.clientX, y: e.clientY, inside: true, removing: e.shiftKey || e.altKey });
  if (e.pointerType === 'touch' || e.buttons) return;
  if (moveQueued) return;
  moveQueued = true;
  requestAnimationFrame(() => {
    moveQueued = false;
    hoverAt(pointer.x, pointer.y);
  });
});
canvas.addEventListener('pointerleave', () => {
  pointer.inside = false;
  if (!down) clearHover();
});
canvas.addEventListener('pointerup', (e) => {
  const d = down;
  down = null;
  if (!d || d.button !== 0 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6 || state.fourD) return;
  if (state.instances.length === 0) {
    checkpoint();
    addInstance(makeInstance(state.selected, IDENTITY));
    changed();
    return frame();
  }
  if (state.explode) return;
  if (e.shiftKey || e.altKey) return removeAt(e.clientX, e.clientY);
  if (state.edgeMode) {
    const p = pick(e.clientX, e.clientY);
    const edge = p && nearestEdge(p);
    return edge ? selectEdge(edge.a, edge.b) : clearEdge();
  }
  if (e.pointerType === 'touch') {
    // First tap previews, a second tap on the same face places.
    const p = pick(e.clientX, e.clientY);
    const h = state.hover;
    if (p && h && p.inst === h.inst && p.fi === h.fi) return place();
    return p ? setHover(p.inst, p.fi) : clearHover();
  }
  hoverAt(e.clientX, e.clientY, false);
  place();
});

const isRemoveModifier = (e) => e.key === 'Shift' || e.key === 'Alt';
// On release, removal mode stays on only if the other modifier is still held.
window.addEventListener('keyup', (e) => isRemoveModifier(e) && setRemoving(e.key === 'Shift' ? e.altKey : e.shiftKey));
window.addEventListener('blur', () => setRemoving(false));

window.addEventListener('keydown', (e) => {
  if (isRemoveModifier(e)) {
    if (e.key === 'Alt') e.preventDefault(); // keep Alt from focusing the browser menu
    return setRemoving(true);
  }
  if (e.target.closest('input, select, textarea')) return;
  const k = e.key.toLowerCase();
  if (k === 'r' || k === ' ') {
    e.preventDefault();
    cycleOrientation(1);
  } else if (k === 'e') {
    cycleOrientation(-1);
  } else if (k === 'z' && !e.shiftKey) {
    e.preventDefault();
    undo();
  } else if (k === 'f') {
    frame();
  } else if (k === 'g') {
    setEdgeMode(!state.edgeMode);
  } else if (k === 'escape' && state.fourD) {
    leaveFourD();
  } else if (k === 'escape' && state.edgeMode) {
    if (state.edge) clearEdge();
    else setEdgeMode(false);
  } else if (k === 'enter' && state.edge) {
    e.preventDefault();
    place();
  } else if ((k === 'delete' || k === 'backspace') && pointer.inside) {
    removeAt(pointer.x, pointer.y);
  }
});

// ------------------------------------------------------------ edge angles

const degrees = (radians) => `${toDegrees(radians).toFixed(2)}°`;
const facePair = (inst, faces) =>
  faces.map((fi) => inst.faces[fi].sides).sort((x, y) => x - y).map((n) => faceNoun(inst.solid, n)[0]).join('–');

const markerGeometry = new THREE.CylinderGeometry(1, 1, 1, 12);
const edgeMarker = (token) => {
  const m = new THREE.Mesh(markerGeometry, new THREE.MeshBasicMaterial({ depthTest: false, transparent: true }));
  m.userData.token = token;
  m.renderOrder = 3;
  m.visible = false;
  scene.add(m);
  return m;
};
const hoverMarker = edgeMarker('--hilite');
const selectedMarker = edgeMarker('--warn');
const fanGroup = new THREE.Group();
fanGroup.matrixAutoUpdate = false;
scene.add(fanGroup);

function placeMarker(marker, a, b, radius) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
  marker.position.copy(A).add(B).multiplyScalar(0.5);
  marker.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize());
  marker.scale.set(radius, A.distanceTo(B), radius);
  marker.material.color.set(cssVar(marker.userData.token));
  marker.visible = true;
}

// The edge of the picked face nearest to the hit point.
function nearestEdge({ inst, fi, point }) {
  const verts = faceVertices(inst, fi);
  let best = null;
  verts.forEach((a, i) => {
    const b = verts[(i + 1) % verts.length];
    const ab = new THREE.Vector3(...b).sub(new THREE.Vector3(...a));
    const t = THREE.MathUtils.clamp(new THREE.Vector3(...point).sub(new THREE.Vector3(...a)).dot(ab) / ab.lengthSq(), 0, 1);
    const d = new THREE.Vector3(...a).addScaledVector(ab, t).distanceTo(new THREE.Vector3(...point));
    if (!best || d < best.d) best = { d, a, b };
  });
  return best;
}

function setEdgeHover(eh) {
  state.edgeHover = eh;
  if (eh) placeMarker(hoverMarker, eh.a, eh.b, 0.022);
  else hoverMarker.visible = false;
}

function hoverEdge(p) {
  const { a, b } = nearestEdge(p);
  const eh = state.edgeHover;
  if (eh && eh.a === a && eh.b === b) return;
  const fan = edgeFan([p.inst], a, b);
  const w = fan.wedges[0];
  setEdgeHover({ inst: p.inst, a, b, angle: w.size, between: facePair(p.inst, [w.startFace, w.endFace]) });
  renderStatus();
}

function setEdgeMode(on) {
  if (on) leaveFourD();
  if (on && state.explode) setExplode(0);
  state.edgeMode = on;
  $('#edge-mode').setAttribute('aria-pressed', on);
  if (!on) clearEdge();
  clearHover();
  if (on && pointer.inside) hoverAt(pointer.x, pointer.y);
}

function selectEdge(a, b) {
  state.edge = { a, b };
  setEdgeHover(null);
  refreshEdge();
}

function clearEdge() {
  state.edge = null;
  state.hover = null;
  ghost.visible = false;
  selectedMarker.visible = false;
  clearFan();
  $('#edge-card').hidden = true;
  renderStatus();
}

// Recompute the fan around the inspected edge and offer the selected solid
// for its largest gap.
function refreshEdge() {
  const { a, b } = state.edge;
  const mid = a.map((x, i) => (x + b[i]) / 2);
  const fan = edgeFan(state.index.near(mid, 0), a, b);
  if (!fan.wedges.length) return clearEdge();
  const gap = fan.gaps.reduce((x, y) => (y.size > x.size ? y : x));
  state.edge.fan = fan;
  state.edge.gap = gap.size > ANGLE_TOLERANCE ? gap : null;

  if (state.edge.gap) {
    const options = gapPlacements(state.selected, gap, fan.frame).map((o) => ({
      ...o,
      blocked: o.angle > gap.size + ANGLE_TOLERANCE || state.index.collides(o.cand),
    }));
    const free = options.findIndex((o) => !o.blocked);
    state.hover = { inst: gap.after.inst, fi: gap.after.endFace, options, choice: Math.max(free, 0) };
  } else state.hover = null;

  placeMarker(selectedMarker, a, b, 0.03);
  showGhost();
  drawFan();
}

function clearFan() {
  for (const m of fanGroup.children) {
    m.geometry.dispose();
    m.material.dispose();
  }
  fanGroup.clear();
}

function drawFan() {
  const { fan } = state.edge;
  const { mid, u, w, axis } = fan.frame;
  clearFan();
  fanGroup.matrix.makeBasis(new THREE.Vector3(...u), new THREE.Vector3(...w), new THREE.Vector3(...axis));
  fanGroup.matrix.setPosition(...mid);
  fanGroup.matrixWorldNeedsUpdate = true;
  const material = (token, opacity) =>
    new THREE.MeshBasicMaterial({
      color: cssVar(token), transparent: true, opacity, side: THREE.DoubleSide, depthTest: false, depthWrite: false,
    });
  const sector = (start, size, token, opacity, outer) => {
    if (size <= ANGLE_TOLERANCE) return;
    const geometry = new THREE.RingGeometry(0.04, outer, Math.max(2, Math.ceil(size / 0.05)), 1, start, size);
    const mesh = new THREE.Mesh(geometry, material(token, opacity));
    mesh.renderOrder = 2;
    fanGroup.add(mesh);
  };
  const spokes = (angles, token, outer) => {
    const pts = angles.flatMap((t) => [new THREE.Vector3(0, 0, 0), new THREE.Vector3(outer * Math.cos(t), outer * Math.sin(t), 0)]);
    const lines = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: cssVar(token), depthTest: false }));
    lines.renderOrder = 3;
    fanGroup.add(lines);
  };
  // Solids: faint wedges with crisp edges. Gaps: a strong colour no face
  // uses, reaching further out so even a sliver shows.
  fan.wedges.forEach((wg, i) => sector(wg.start, wg.size, i % 2 ? '--fan-b' : '--fan-a', 0.3, 0.6));
  spokes(fan.wedges.flatMap((wg) => [wg.start, wg.start + wg.size]), '--fan-a', 0.6);
  for (const g of fan.gaps) {
    if (g.size === 0) continue;
    const token = g.size < 0 ? '--blocked' : '--gap';
    sector(g.start, Math.abs(g.size), token, 0.55, 0.9);
    spokes([g.start, g.start + g.size], token, 0.9);
  }
  // What the previewed solid would take, when it fits by angle.
  const h = state.hover;
  const opt = h && state.edge.gap && h.options[h.choice];
  if (opt && opt.angle <= state.edge.gap.size + ANGLE_TOLERANCE)
    sector(state.edge.gap.start, opt.angle, opt.blocked ? '--blocked' : '--ok', 0.5, 0.75);
}

let library = null;
const rank = (key) => ORDER.indexOf(key);

function renderEdgeCard() {
  const { fan, gap } = state.edge;
  const card = $('#edge-card');
  card.hidden = false;
  const first = fan.wedges[0];
  $('#edge-title').textContent = `${facePair(first.inst, [first.startFace, first.endFace])} edge`;

  $('#edge-rows').innerHTML = fan.wedges
    .map((wg, i) => `<li><i class="${i % 2 ? 'fan-b' : 'fan-a'}"></i><span>${wg.inst.solid.name}</span><b>${degrees(wg.size)}</b></li>`)
    .join('');

  const overlap = fan.gaps.filter((g) => g.size < 0).reduce((s, g) => s - g.size, 0);
  const open = fan.gaps.filter((g) => g.size > 0).reduce((s, g) => s + g.size, 0);
  const total = $('#edge-total');
  total.dataset.state = overlap ? 'blocked' : open ? 'warn' : 'ok';
  total.innerHTML = overlap
    ? `<span>Overlap</span><b>${degrees(overlap)}</b>`
    : open
      ? `<span>Gap</span><b>${degrees(open)}</b>`
      : '<span>Closed</span><b>360.00°</b>';
  $('#edge-filled').textContent = `${fan.wedges.length} solid${fan.wedges.length > 1 ? 's' : ''} · ${degrees(fan.filled)} filled`;

  const sel = buildSolid(state.selected);
  const h = state.hover;
  const add = $('#edge-add');
  add.textContent = `Add ${sel.name.toLowerCase()}`;
  add.disabled = !h || !h.options.length;
  $('#edge-fill').disabled = add.disabled;
  const opt = h && h.options[h.choice];
  const fit = $('#edge-fit');
  if (!gap) fit.textContent = 'Nothing more fits around this edge.';
  else if (!h || !h.options.length)
    fit.textContent = `${capitalize(aOrAn(sel.name.toLowerCase()))} has no face that matches the ${faceNoun(gap.after.inst.solid, gap.after.inst.faces[gap.after.endFace].sides)[0]} on this side of the gap.`;
  else if (opt.angle > gap.size + ANGLE_TOLERANCE)
    fit.textContent = `Needs ${degrees(opt.angle)}, but the gap is ${degrees(gap.size)}.`;
  else if (gap.size - opt.angle < ANGLE_TOLERANCE) fit.textContent = `Takes ${degrees(opt.angle)} and closes the edge exactly.`;
  else
    fit.textContent = `Takes ${degrees(opt.angle)}, leaving ${degrees(gap.size - opt.angle)}` + (opt.blocked ? ', but it hits another solid.' : '.');

  // Combinations from the whole library whose angles close the gap.
  const list = $('#edge-suggest');
  if (!gap) return void (list.innerHTML = '');
  library ??= angleLibrary(ORDER);
  const fills = exactFills(gap.size, library, { rank });
  list.innerHTML = fills.length
    ? `<p>Closes the gap exactly, by angle. Faces must match too, so not all of these can snap on here.</p><ul>${fills.map(describeFill).join('')}</ul>`
    : '<p>No combination of up to three solids closes this gap exactly.</p>';
}

function describeFill(combo) {
  const counts = new Map();
  for (const e of combo) counts.set(e, (counts.get(e) || 0) + 1);
  const parts = [...counts].map(([e, n]) => {
    const [key] = [...e.keys].sort((x, y) => rank(x) - rank(y));
    const others = e.keys.length - 1;
    return `${n > 1 ? `${n} × ` : ''}<button type="button" class="link" data-key="${key}">${SOLIDS[key].name}</button>` +
      `${others ? ` <span class="muted">or ${others} other${others > 1 ? 's' : ''}</span>` : ''} <span class="muted">${degrees(e.angle)}</span>`;
  });
  return `<li>${parts.join(' + ')}</li>`;
}

// Fill the gap with the selected solid, closing it if any arrangement does.
function fillEdge() {
  checkpoint();
  let added = 0;
  // Filling one gap can leave another elsewhere round the edge.
  while (state.edge?.gap) {
    const { placed } = fillGap(state.selected, state.edge.gap, state.edge.fan.frame, (inst) => state.index.collides(inst));
    const room = placed.slice(0, MAX_SOLIDS - state.instances.length);
    if (!room.length) break;
    room.forEach(addInstance);
    added += room.length;
    refreshEdge();
  }
  if (!added) {
    state.undo.pop();
    return toast(`No ${buildSolid(state.selected).name.toLowerCase()} fits into this gap.`);
  }
  changed();
  const left = state.edge?.gap ? `${degrees(state.edge.gap.size)} left` : 'the edge is closed';
  toast(`Added ${added} solid${added > 1 ? 's' : ''}; ${left}.`);
}

$('#edge-suggest').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-key]');
  if (btn) {
    select(btn.dataset.key);
    revealSelected();
  }
});

// ------------------------------------------------------------ exploded view

// Draw the solids apart from the middle of the scene. Only the drawing moves:
// the scene itself, and everything worked out from it, stays put.
function spread() {
  const n = state.instances.length;
  const mid = [0, 1, 2].map((d) => state.instances.reduce((s, i) => s + i.center[d], 0) / (n || 1));
  for (const inst of state.instances)
    setTransform(inst.object, { R: inst.T.R, t: inst.T.t.map((x, d) => x + (x - mid[d]) * state.explode) });
}

function setExplode(share) {
  if (share) leaveFourD();
  if (share && !state.explode) {
    if (state.edgeMode) setEdgeMode(false);
    clearHover();
  }
  state.explode = share;
  $('#explode').value = share * 100;
  spread();
  renderStatus();
}

// ------------------------------------------------------------ fourth dimension

const fourD = createFourD({ lineMat: edgeMat, spineColor: () => cssVar('--warn') });
scene.add(fourD.group);
const FOLD_SECONDS = 4;
let folding = 0; // +1 folding up, -1 laying flat, 0 still
let cameraBefore = null;
let atEdge = true; // showing just the cells round one edge

const inWords = (n) => ['zero', 'one', 'two', 'three', 'four', 'five'][n] ?? String(n);
const cellName = (shape, n) => (n === 1 ? shape.cell : plural(shape.cell));

function fourDStatus() {
  const { shape, count, gap } = fourD.describe();
  const { fold } = fourD.view;
  if (gap !== null)
    return fold === 1
      ? `Folded: the gap round the marked edge is closed.`
      : `${capitalize(inWords(count))} ${cellName(shape, count)} round the marked edge: ${gap.toFixed(1)}° gap.`;
  const all = count === shape.cells.length;
  if (fold === 0) return `${count} ${cellName(shape, count)} laid flat in ordinary space.`;
  if (fold < 1) return `Folding ${count} ${cellName(shape, count)} into the fourth dimension.`;
  return all ? `The whole ${shape.name}: ${count} ${cellName(shape, count)}, no loose faces.` : `${count} of ${shape.cells.length} cells, folded.`;
}

function fourDStory() {
  const { shape, stage } = fourD.describe();
  if (stage === 0)
    return `Laid flat, ${inWords(shape.perEdge)} ${plural(shape.cell)} leave a gap round an edge. Fold them into the fourth dimension and it closes, with every one still perfect. Then add more cells.`;
  if (stage < shape.layers.length - 1)
    return 'Every cell stays the same size. The ones that look bigger are nearer to you along the fourth dimension, as in any picture with depth.';
  return 'All the cells are joined, with none left over. The nearest are drawn as outlines so you can see past them.';
}

function renderFourD() {
  const { shape, stage, count } = fourD.describe();
  $('#fourd-note').textContent = `${shape.cells.length} ${plural(shape.cell)}, ${inWords(shape.perEdge)} round every edge. ${shape.note}`;
  $('#fourd-count').textContent = count === shape.cells.length ? `all ${count}` : count;
  $('#fourd-layers').setAttribute('aria-valuetext', stage === 0 ? `${count} cells round one edge` : `${count} cells`);
  $('#fourd-play').textContent = folding ? 'Pause' : fourD.view.fold < 1 ? 'Fold up' : 'Lay flat';
  $('#fourd-story').textContent = fourDStory();
  renderStatus();
}

// Folding by hand or with the button; turning needs the shape closed up.
function setFold(fold) {
  fourD.view.fold = fold;
  $('#fourd-fold').value = fold;
  if (fold < 1) {
    fourD.view.turn = 0;
    $('#fourd-turn').checked = false;
  }
  fourD.draw();
  renderFourD();
}

// Whole cells show the gap at an edge best; shrunken ones let you see in.
function setStage(id, stage) {
  if ((stage === 0) !== atEdge) $('#fourd-size').value = stage === 0 ? 1 : polytope(id).cells.length > 24 ? 0.7 : 0.45;
  atEdge = stage === 0;
  fourD.view.size = Number($('#fourd-size').value);
  $('#fourd-layers').max = polytope(id).layers.length - 1;
  $('#fourd-layers').value = stage;
  fourD.show(id, stage);
  renderFourD();
}

function setFourD(on) {
  if (state.fourD === on) return;
  if (on) {
    if (state.edgeMode) setEdgeMode(false);
    clearHover();
    cameraBefore = { position: camera.position.clone(), target: controls.target.clone() };
  }
  state.fourD = on;
  solidsGroup.visible = !on;
  fourD.group.visible = on;
  folding = 0;
  if (on) {
    setStage($('#fourd-shape').value, Number($('#fourd-layers').value));
    // Look almost straight down the marked edge.
    controls.target.set(0, 0, 0);
    camera.position.set(0.12, 0.16, 1);
    frame();
  } else {
    camera.position.copy(cameraBefore.position);
    controls.target.copy(cameraBefore.target);
    renderStatus();
  }
}

// At once, rather than when the browser gets round to the fold-out's event.
function leaveFourD() {
  if (!state.fourD) return;
  setFourD(false);
  $('#fourd').open = false;
}

function tickFourD(dt) {
  if (!state.fourD) return;
  if (folding) {
    const fold = THREE.MathUtils.clamp(fourD.view.fold + (folding * dt) / FOLD_SECONDS, 0, 1);
    if (fold === (folding > 0 ? 1 : 0)) folding = 0;
    setFold(fold);
  } else if ($('#fourd-turn').checked) {
    fourD.view.turn += dt * 0.35;
    fourD.draw();
  }
}

$('#fourd-shape').innerHTML = POLYTOPES.map((p) => `<option value="${p.id}">${capitalize(p.name)}: ${plural(p.cell)}</option>`).join('');
$('#fourd-shape').value = 'c120';
$('#fourd').addEventListener('toggle', (e) => setFourD(e.target.open));
$('#fourd-shape').addEventListener('change', (e) => {
  folding = 0;
  fourD.view.turn = 0;
  $('#fourd-turn').checked = false;
  setStage(e.target.value, 0);
  setFold(0);
});
$('#fourd-fold').addEventListener('input', (e) => {
  folding = 0;
  setFold(Number(e.target.value));
});
$('#fourd-play').addEventListener('click', () => {
  folding = folding ? 0 : fourD.view.fold < 1 ? 1 : -1;
  renderFourD();
});
$('#fourd-layers').addEventListener('input', (e) => setStage($('#fourd-shape').value, Number(e.target.value)));
$('#fourd-size').addEventListener('input', (e) => {
  fourD.view.size = Number(e.target.value);
  fourD.draw();
});
$('#fourd-turn').addEventListener('change', (e) => {
  if (!e.target.checked) return;
  folding = 0;
  if (fourD.view.fold < 1) {
    setFold(1);
    e.target.checked = true;
  }
});

// ------------------------------------------------------------ honeycombs

function renderHoneycomb() {
  const h = HONEYCOMBS.get($('#honeycomb').value);
  $('#honeycomb-note').textContent = h.note;
  const cells = ingredients(h.id);
  const colored = state.likesSolidColors && cells.length > 1;
  $('#honeycomb-cells').innerHTML = cells
    .map(([key, n], i) => {
      const name = SOLIDS[key].name.toLowerCase();
      const swatch = colored ? `<i style="background:${KIND_COLORS[i]}"></i>` : '';
      return `<span>${swatch}${cells.length === 1 ? plural(name) : n === 1 ? `1 ${name}` : `${n} ${plural(name)}`}</span>`;
    })
    .join('');
}

function buildHoneycomb() {
  const id = $('#honeycomb').value;
  checkpoint();
  state.kinds = ingredients(id).map(([key]) => key);
  const mixed = state.kinds.length > 1;
  restore(honeycomb(id, Number($('#honeycomb-size').value), MAX_SOLIDS));
  setColorBySolid(state.likesSolidColors && mixed);
  changed();
  frame();
  toast(`Built ${state.instances.length} solids. Slide Explode to see how they fit.`);
}

$('#honeycomb').innerHTML = HONEYCOMB_GROUPS
  .map((g) => `<optgroup label="${g.name}">${g.items.map((h) => `<option value="${h.id}">${h.name}</option>`).join('')}</optgroup>`)
  .join('');
$('#honeycomb').addEventListener('change', renderHoneycomb);
$('#color-solids').addEventListener('change', (e) => {
  state.likesSolidColors = e.target.checked;
  setColorBySolid(e.target.checked);
  renderHoneycomb();
  save();
});
renderHoneycomb();

// ------------------------------------------------------------ actions

function undo() {
  const snap = state.undo.pop();
  if (!snap) return toast('Nothing to undo.');
  state.kinds = snap.kinds;
  restore(snap.scene);
  setColorBySolid(snap.colorBySolid);
  changed();
}

function startOver() {
  checkpoint();
  setColorBySolid(false);
  restore([{ key: state.selected, T: IDENTITY }]);
  changed();
  frame();
}

function lookAt(center, radius) {
  const dir = camera.position.clone().sub(controls.target).normalize();
  const dist = radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 0.9 / Math.min(1, camera.aspect || 1);
  controls.target.copy(center);
  camera.position.copy(center).addScaledVector(dir, Math.max(dist, 3));
}

function frame() {
  if (state.fourD) return lookAt(new THREE.Vector3(), fourD.radius * 1.2);
  const box = new THREE.Box3();
  for (const inst of state.instances) {
    const r = inst.radius;
    const drawnAt = new THREE.Vector3().setFromMatrixPosition(inst.object.matrix);
    box.expandByPoint(drawnAt.clone().addScalar(r));
    box.expandByPoint(drawnAt.addScalar(-r));
  }
  if (box.isEmpty()) return;
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  lookAt(sphere.center, sphere.radius);
}

function whyNoFilling(kinds) {
  if (kinds.length > 1) return 'None of these solids fills space on its own.';
  const name = aOrAn(buildSolid(kinds[0]).name.toLowerCase());
  return fillingRule(kinds[0]).reason === 'angles'
    ? `${capitalize(name)} can’t fill space on its own: its angles never add up to 360° around every edge.`
    : `Found no way for ${name} to fill space on its own.`;
}

function runGrow() {
  const sides = new Set([...document.querySelectorAll('#grow-sides input:checked')].map((i) => Number(i.value)));
  if (!sides.size) return toast('Pick at least one face type to grow across.');
  const room = MAX_SOLIDS - state.instances.length;
  if (room <= 0) return toast(`The scene is capped at ${MAX_SOLIDS} solids.`);
  const mode = $('#grow-mode').value;
  if (mode === 'rule') {
    const kinds = [...new Set(state.instances.map((i) => i.key))];
    if (!kinds.some((k) => fillingRule(k).rule)) return toast(whyNoFilling(kinds));
  }
  checkpoint();
  const added = grow({
    seeds: [...state.instances],
    index: state.index,
    sides,
    mode,
    ruleFor: (key) => fillingRule(key).rule,
    generations: Number($('#grow-gens').value),
    limit: room,
  });
  // grow() already inserted into the index; add to the scene only.
  for (const inst of added) state.index.remove(inst);
  for (const inst of added) addInstance(inst);
  if (!added.length) {
    state.undo.pop();
    toast('No room to grow: every candidate either overlaps or doesn’t sit flush.');
  } else {
    toast(`Added ${added.length} solid${added.length > 1 ? 's' : ''}.`);
  }
  changed();
  frame();
}

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 3200);
}

// ------------------------------------------------------------ panel

const ORDER = Object.keys(SOLIDS);

function solidButton(key) {
  const s = buildSolid(key);
  const label = s.label ?? vertexConfiguration(s).join('.');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'solid';
  btn.id = `solid-${key}`;
  btn.dataset.key = key;
  btn.dataset.search = `${s.name} ${label}`.toLowerCase();
  btn.title = describeFaces(s) + (s.dual ? `; dual of the ${SOLIDS[s.dual].name.toLowerCase()}` : '');
  const swatches = Object.keys(s.faceCounts)
    .map((n) => `<i style="background:var(${FACE_TOKENS[n]})"></i>`)
    .join('');
  btn.innerHTML = `<span class="solid-name">${s.name}</span><span class="solid-meta"><span class="sw">${swatches}</span><code>${label}</code></span>`;
  btn.addEventListener('click', () => select(key));
  btn.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && showCard(key));
  btn.addEventListener('pointerleave', () => showCard(state.selected));
  btn.addEventListener('focus', () => showCard(key));
  btn.addEventListener('blur', () => showCard(state.selected));
  return btn;
}

// One collapsible section per family; the Johnson solids are further split
// into Johnson's own groups.
function buildPicker() {
  const root = $('#picker');
  for (const { name, note, collapsed } of FAMILIES) {
    const keys = ORDER.filter((k) => SOLIDS[k].family === name);
    const details = document.createElement('details');
    details.className = 'family';
    details.id = `family-${name.toLowerCase()}`;
    details.open = !collapsed;
    details.innerHTML = `<summary>${name}<span class="family-count">${keys.length}</span></summary>`;
    if (note) details.insertAdjacentHTML('beforeend', `<p class="family-note">${note}</p>`);

    const groups = new Map();
    for (const key of keys) {
      const g = SOLIDS[key].group ?? -1;
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(key);
    }
    for (const [g, groupKeys] of groups) {
      const block = document.createElement('div');
      block.className = 'picker';
      if (g >= 0) block.insertAdjacentHTML('beforeend', `<p class="group">${JOHNSON_GROUPS[g]}</p>`);
      for (const key of groupKeys) block.append(solidButton(key));
      details.append(block);
    }
    root.append(details);
  }
  revealSelected();
}

// Make sure the selected solid's section is open.
function revealSelected() {
  const btn = $(`#solid-${state.selected}`);
  if (btn) btn.closest('details').open = true;
}

function applyFilter() {
  const q = $('#solid-filter').value.trim().toLowerCase();
  let total = 0;
  for (const details of document.querySelectorAll('#picker details')) {
    // Remember the open/closed state chosen by hand while a filter is active.
    if (q && details.dataset.wasOpen === undefined) details.dataset.wasOpen = details.open;
    let shown = 0;
    for (const block of details.querySelectorAll('.picker')) {
      let inBlock = 0;
      for (const btn of block.querySelectorAll('.solid')) {
        btn.hidden = q !== '' && !btn.dataset.search.includes(q);
        if (!btn.hidden) inBlock++;
      }
      block.hidden = inBlock === 0;
      shown += inBlock;
    }
    details.hidden = shown === 0;
    if (q) details.open = true;
    else if (details.dataset.wasOpen !== undefined) {
      details.open = details.dataset.wasOpen === 'true';
      delete details.dataset.wasOpen;
    }
    total += shown;
  }
  const empty = $('#filter-empty');
  empty.hidden = total > 0;
  empty.textContent = `No solids match “${$('#solid-filter').value.trim()}”.`;
  if (!q) revealSelected();
}

// The card at the top of the picker shows the selected solid, or whichever
// one the pointer or keyboard focus is on, spinning in its own little view.
function showCard(key) {
  const s = buildSolid(key);
  $('#selected-name').textContent = s.name;
  $('#selected-faces').textContent =
    (s.label ? `${s.label} · ` : '') +
    describeFaces(s) +
    (s.chiral ? ' · chiral' : '') +
    (s.dual ? ` · dual of the ${SOLIDS[s.dual].name.toLowerCase()}` : '');
  $('#selected').toggleAttribute('data-browsing', key !== state.selected);
  showPreview(key);
}

function select(key) {
  state.selected = key;
  const h = state.hover;
  if (state.edge) refreshEdge();
  else if (h) setHover(h.inst, h.fi);
  renderPanel();
  save();
}

function renderPanel() {
  for (const btn of document.querySelectorAll('.solid')) btn.setAttribute('aria-pressed', btn.dataset.key === state.selected);
  showCard(state.selected);
  const s = buildSolid(state.selected);
  $('#start-over').title = `Clear the scene and place one ${s.name.toLowerCase()}`;

  const count = state.instances.length;
  $('#count').textContent = `${count} solid${count === 1 ? '' : 's'}`;
  $('#undo').disabled = !state.undo.length;

  // Face types available to grow across: those present in the scene, by side
  // count, named for every kind present ("squares, rhombi").
  const present = new Map();
  for (const key of new Set(state.instances.map((i) => i.key))) {
    const solid = buildSolid(key);
    for (const n of Object.keys(solid.faceCounts).map(Number)) {
      if (!present.has(n)) present.set(n, new Set());
      present.get(n).add(faceNoun(solid, n)[1]);
    }
  }
  const box = $('#grow-sides');
  const prev = new Map([...box.querySelectorAll('input')].map((i) => [Number(i.value), i.checked]));
  box.innerHTML = '';
  for (const n of [...present.keys()].sort((a, b) => a - b)) {
    const label = document.createElement('label');
    label.className = 'chip';
    label.innerHTML = `<input type="checkbox" id="grow-${n}" value="${n}" ${prev.get(n) ?? true ? 'checked' : ''}><i style="background:var(${FACE_TOKENS[n]})"></i>${[...present.get(n)].join(', ')}`;
    box.append(label);
  }
  $('#grow').disabled = !present.size;
  renderParts();
  renderStatus();
}

// ------------------------------------------------------------ build it: tiles to print

const SETTINGS_KEY = 'polyhedra-explorer:tiles';
const tileInputs = ['tile-edge', 'tile-thickness', 'tile-ball', 'tile-clearance', 'tile-per-edge'];

function tileOptions() {
  const num = (id) => Number($(`#${id}`).value);
  return {
    edge: num('tile-edge'),
    thickness: num('tile-thickness'),
    ballDiameter: num('tile-ball'),
    clearance: num('tile-clearance'),
    magnetsPerEdge: num('tile-per-edge'),
  };
}

let parts = { types: [], total: 0, shared: 0 };
const fileName = (t, opts) => `${t.label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${opts.edge}mm.stl`;
const mm = (x) => `${Math.round(x * 10) / 10} mm`;

function renderParts() {
  parts = partsList(state.instances);
  const opts = tileOptions();
  const rows = $('#parts-rows');
  rows.innerHTML = parts.types.length
    ? parts.types
        .map((t, i) => `<tr><td><span class="tile-name"><i style="background:var(${FACE_TOKENS[t.sides] ?? '--muted'})"></i>${t.label}</span></td>` +
          `<td class="num">${t.count}</td><td><button class="btn small" type="button" data-tile="${i}" title="Download ${fileName(t, opts)}">STL</button></td></tr>`)
        .join('')
    : '<tr><td class="empty" colspan="3">Place a solid to see its tiles.</td></tr>';
  $('#parts-total').textContent = parts.total;
  $('#download-all').disabled = !parts.total;

  const notes = $('#build-notes');
  const warning = $('#build-warning');
  if (!parts.total) {
    notes.textContent = '';
    warning.hidden = true;
    return;
  }
  const balls = parts.types.reduce((s, t) => s + t.count * t.sides * opts.magnetsPerEdge, 0);
  const design = tileDesign(parts.types[0].polygon, opts);
  notes.textContent =
    `${parts.total} tile${parts.total > 1 ? 's' : ''}` +
    (parts.shared ? ` (${parts.shared} shared face${parts.shared > 1 ? 's' : ''} counted once)` : '') +
    ` and ${balls} ball magnets, ${mm(opts.ballDiameter)}. ` +
    `Pause each print once the ${mm(design.pauseAt)} layer is done, drop a ball into every pocket, then resume. ` +
    'The edges are rounded, so any edge joins any edge and swivels freely.';
  const problems = [];
  if (!design.fits) problems.push(`A ${mm(opts.ballDiameter)} magnet needs a tile at least ${mm(design.minThickness)} thick.`);
  const crowded = parts.types.filter((t) => tileDesign(t.polygon, opts).spacing < design.wall);
  if (crowded.length) problems.push(`The magnets are too close together in: ${crowded.map((t) => t.label.toLowerCase()).join(', ')}. Use longer edges, or fewer or smaller magnets.`);
  warning.textContent = problems.join(' ');
  warning.hidden = !problems.length;
}

const tileSTL = (t, opts) => toSTL(tileTriangles(tileDesign(t.polygon, opts)), t.label);

// Save a file: through the viewer's download prompt inside Claude (which
// takes .zip but not .stl), else as an ordinary browser download.
async function saveFile(name, bytes) {
  const downloads = window.claude?.use ? await window.claude.use('downloads') : null;
  if (downloads) {
    const zipped = name.endsWith('.zip') ? { name, bytes } : { name: name.replace(/\.stl$/, '.zip'), bytes: toZip([{ name, data: bytes }]) };
    try {
      await downloads.save({ filename: zipped.name, data: new Blob([zipped.bytes]) });
      toast(`Saved ${zipped.name}.`);
    } catch (err) {
      if (err?.code !== 'declined') toast('This view can’t save files. Open the app on its own page to download tiles.');
    }
    return;
  }
  const url = URL.createObjectURL(new Blob([bytes], { type: name.endsWith('.zip') ? 'application/zip' : 'model/stl' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function partsText(opts) {
  const lines = [
    'Polyhedra Explorer tiles',
    '',
    ...parts.types.map((t) => `${String(t.count).padStart(4)} × ${t.label}  (${fileName(t, opts)})`),
    `${String(parts.total).padStart(4)}   tiles in all`,
    '',
    `Edge length ${opts.edge} mm (between edge centre lines), thickness ${opts.thickness} mm.`,
    `${parts.types.reduce((s, t) => s + t.count * t.sides * opts.magnetsPerEdge, 0)} ball magnets, ${opts.ballDiameter} mm, ${opts.magnetsPerEdge} per edge.`,
    `Pause each print once the ${mm(tileDesign(parts.types[0].polygon, opts).pauseAt)} layer is done, drop a ball into every pocket, then resume.`,
    'Print the chamfered side down and face it outward on the model. The balls turn freely, so any edge attracts any other.',
    'Print one or two tiles first to check the fit on your printer.',
    '',
    'WARNING: small, strong magnets cause serious internal injuries if swallowed. Keep loose magnets and',
    'cracked tiles away from children.',
  ];
  return new TextEncoder().encode(lines.join('\n') + '\n');
}

$('#parts-rows').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-tile]');
  if (!btn) return;
  const opts = tileOptions();
  const t = parts.types[Number(btn.dataset.tile)];
  saveFile(fileName(t, opts), tileSTL(t, opts));
});

$('#download-all').addEventListener('click', () => {
  const opts = tileOptions();
  const files = parts.types.map((t) => ({ name: fileName(t, opts), data: tileSTL(t, opts) }));
  files.push({ name: 'parts-list.txt', data: partsText(opts) });
  saveFile(`polyhedra-tiles-${opts.edge}mm.zip`, toZip(files));
});

// Remember tile settings in this browser.
try {
  const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY));
  if (saved) for (const id of tileInputs) if (saved[id] !== undefined) $(`#${id}`).value = saved[id];
} catch {
  // no saved settings
}
for (const id of tileInputs)
  $(`#${id}`).addEventListener('change', () => {
    renderParts();
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(Object.fromEntries(tileInputs.map((i) => [i, $(`#${i}`).value]))));
    } catch {
      // storage unavailable
    }
  });

function renderStatus() {
  const h = state.hover;
  const status = $('#status');
  const orient = $('#orient');
  const sel = buildSolid(state.selected);
  orient.hidden = true;
  status.dataset.state = 'idle';

  if (state.fourD) {
    status.textContent = fourDStatus();
    return;
  }
  if (!state.instances.length) {
    status.textContent = `Click anywhere to place ${aOrAn(sel.name.toLowerCase())}.`;
    return;
  }
  if (state.explode) {
    status.textContent = 'Exploded view. Slide Explode back to the left to add or remove solids.';
    return;
  }
  if (state.removal) {
    status.dataset.state = 'blocked';
    status.textContent = `Click to remove this ${state.removal.solid.name.toLowerCase()}.`;
    return;
  }
  if (state.edgeMode && !state.edge) {
    const eh = state.edgeHover;
    status.textContent = eh
      ? `${eh.between} edge of the ${eh.inst.solid.name.toLowerCase()}: ${degrees(eh.angle)}. Click to see what fits around it.`
      : 'Hover an edge to measure its dihedral angle. Click it to see what fits around it.';
    return;
  }
  if (state.edge) renderEdgeCard();
  if (state.edge && !h) {
    status.dataset.state = 'ok';
    status.textContent = 'This edge is closed: the solids around it fill 360°. Click another edge, or press Esc.';
    return;
  }
  if (!h) {
    status.textContent = `Hover a face to preview ${aOrAn(sel.name.toLowerCase())} there. Click to snap it on, or hold Shift to remove a solid.`;
    return;
  }
  const n = h.inst.faces[h.fi].sides;
  if (!h.options.length) {
    status.dataset.state = 'blocked';
    status.textContent = `${capitalize(aOrAn(sel.name.toLowerCase()))} has no face that matches this ${faceNoun(h.inst.solid, n)[0]}.`;
    return;
  }
  const opt = h.options[h.choice];
  status.dataset.state = opt.blocked ? (state.allowOverlap ? 'warn' : 'blocked') : 'ok';
  status.textContent = state.edge
    ? `${sel.name} into the gap` + (opt.blocked ? ' · overlaps' : ' · fits') + '. Enter adds it, R/E change orientation, Esc is done.'
    : `${sel.name} on ${faceNoun(h.inst.solid, n)[0]}` + (opt.blocked ? ' · overlaps another solid' : ' · fits');
  if (h.options.length > 1) {
    orient.hidden = false;
    $('#orient-label').textContent = `${h.choice + 1} / ${h.options.length}`;
  }
}

buildPicker();
$('#solid-filter').addEventListener('input', applyFilter);
$('#undo').addEventListener('click', undo);
$('#frame').addEventListener('click', frame);
$('#start-over').addEventListener('click', startOver);
$('#grow').addEventListener('click', runGrow);
$('#honeycomb-build').addEventListener('click', buildHoneycomb);
$('#explode').addEventListener('input', (e) => setExplode(Number(e.target.value) / 100));
$('#orient-prev').addEventListener('click', () => cycleOrientation(-1));
$('#orient-next').addEventListener('click', () => cycleOrientation(1));
$('#allow-overlap').addEventListener('change', (e) => {
  state.allowOverlap = e.target.checked;
  showGhost();
});
$('#edge-mode').addEventListener('click', () => setEdgeMode(!state.edgeMode));
$('#edge-close').addEventListener('click', clearEdge);
$('#edge-add').addEventListener('click', place);
$('#edge-fill').addEventListener('click', fillEdge);
$('#show-edges').addEventListener('change', (e) => {
  edgeMat.visible = e.target.checked;
});

// ------------------------------------------------------------ boot

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved && SOLIDS[saved.selected]) state.selected = saved.selected;
    if (saved && Array.isArray(saved.scene)) {
      if (Array.isArray(saved.kinds)) state.kinds = saved.kinds.filter((k) => SOLIDS[k]);
      setColorBySolid(!!saved.colorBySolid);
      return restore(saved.scene);
    }
  } catch {
    // fall through to the sample scene
  }
  // Sample: a truncated icosahedron with neighbours across two hexagons and a pentagon.
  restore([{ key: 'truncatedIcosahedron', T: IDENTITY }]);
  const seed = state.instances[0];
  for (const sides of [6, 6, 5])
    for (let fi = 0; fi < seed.faces.length; fi++) {
      if (seed.faces[fi].sides !== sides) continue;
      const inst = makeInstance(seed.key, snapOptions(seed.key, seed, fi)[0]);
      if (!state.index.collides(inst)) {
        addInstance(inst);
        break;
      }
    }
}

load();
renderPanel();
frame();

function resize() {
  const { clientWidth: w, clientHeight: h } = stage;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(stage);
resize();

const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = clock.getDelta();
  controls.update();
  tickFourD(Math.min(dt, 0.1));
  renderer.render(scene, camera);
  if (!reducedMotion.matches) previewMesh.rotation.y += dt * 0.5;
  previewRenderer.render(previewScene, previewCamera);
});
