// Draws a 3D model made of named parts (ui.model) with three.js, in place: each part is a shape drawn at many
// positions (an instanced mesh) or a tube along a path. Tapping a part selects it; the selected part glows,
// the others fade, and a label points at it. The model is built again only when its parts change.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type ModelPart = {
  id: string;
  label: string;
  colour: string;
  shape: string;
  size: number;
  length: number;
  opacity: number;
  instances: { x: number; y: number; z: number; dx: number; dy: number; dz: number; s: number }[];
  path: { x: number; y: number; z: number }[];
};
export type ModelData = { title: string; parts: ModelPart[]; selected: string; cut: boolean };

const CSS = `.qm{position:relative;width:100%;border-radius:14px;overflow:hidden;background:radial-gradient(ellipse at 50% 40%,#18203a 0%,#0a0d16 75%);touch-action:none}
.qm canvas{display:block;width:100%}
.qm-label{position:absolute;pointer-events:none;font:600 13px system-ui;color:#fff;background:rgba(12,16,28,.82);border:1px solid rgba(255,255,255,.25);border-radius:8px;padding:4px 9px;white-space:nowrap;transform:translate(-50%,-100%);transition:opacity .2s}
.qm-label:after{content:'';position:absolute;left:50%;top:100%;width:1px;height:22px;background:rgba(255,255,255,.6)}
.qm-hint{position:absolute;left:10px;bottom:8px;font-size:11px;color:#9aa3b5;pointer-events:none;transition:opacity .6s}
.qm-reset{position:absolute;right:8px;top:8px;font:12px system-ui;color:#cfd6e4;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);border-radius:8px;padding:4px 9px;cursor:pointer}`;

const T = (1 + Math.sqrt(5)) / 2;
// unit shapes, along +y: stalked shapes start at the origin, the others are centred on it
function shapeGeometry(shape: string): THREE.BufferGeometry {
  const cyl = (r0: number, r1: number, h: number, seg: number, y: number) =>
    new THREE.CylinderGeometry(r0, r1, h, seg).translate(0, y, 0);
  switch (shape) {
    case 'sphere':
      return new THREE.SphereGeometry(1, 18, 12);
    case 'shell':
      return new THREE.SphereGeometry(1, 64, 40);
    case 'hexagon':
      return new THREE.CylinderGeometry(1, 1, 1, 6);
    case 'pentagon':
      return new THREE.CylinderGeometry(1, 1, 1, 5);
    case 'box':
      return new THREE.BoxGeometry(1, 1, 1);
    case 'ring6':
      return new THREE.TorusGeometry(1, 0.34, 8, 6).rotateX(Math.PI / 2);
    case 'cylinder':
      return cyl(1, 1, 1, 14, 0.5);
    case 'cone':
      return new THREE.ConeGeometry(1, 1, 14).translate(0, 0.5, 0);
    case 'icosahedron':
      return new THREE.IcosahedronGeometry(1, 0).rotateX(-Math.atan(T));
    // a stalk and a round head (a spike)
    case 'club':
      return mergeGeometries([
        cyl(0.28, 0.34, 0.68, 10, 0.34),
        new THREE.SphereGeometry(1, 16, 12).scale(1, 0.2, 1).translate(0, 0.8, 0)
      ])!;
    // a stalk and a square head (a mushroom-shaped spike)
    case 'boxclub':
      return mergeGeometries([cyl(0.16, 0.16, 0.62, 8, 0.31), new THREE.BoxGeometry(2, 0.38, 2).translate(0, 0.8, 0)])!;
    default:
      return new THREE.SphereGeometry(1, 12, 8);
  }
}
const uniform = (shape: string) => shape === 'sphere' || shape === 'shell' || shape === 'ring6';

export function mountModel(node: HTMLElement, pick: (id: string) => void) {
  if (!document.getElementById('qm-css')) {
    const st = document.createElement('style');
    st.id = 'qm-css';
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  const root = document.createElement('div');
  root.className = 'qm';
  node.appendChild(root);
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  } catch {
    root.innerHTML =
      '<div style="padding:14px;color:#9aa3b5;font-size:13px">This 3D view needs WebGL, which this browser has switched off or does not have.</div>';
    return {
      update() {},
      stop() {
        root.remove();
      }
    };
  }
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  renderer.setClearColor(0x000000, 0);
  renderer.localClippingEnabled = true;
  root.appendChild(renderer.domElement);
  const label = document.createElement('div');
  label.className = 'qm-label';
  label.style.opacity = '0';
  root.appendChild(label);
  const hint = document.createElement('div');
  hint.className = 'qm-hint';
  hint.textContent = 'tap a part · drag to turn · pinch or scroll to zoom';
  root.appendChild(hint);
  const reset = document.createElement('button');
  reset.className = 'qm-reset';
  reset.textContent = 'reset';
  root.appendChild(reset);

  const sc = new THREE.Scene();
  sc.add(new THREE.HemisphereLight(0xdfe8ff, 0x1a1626, 0.9));
  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  key.position.set(0.6, 1, 0.9);
  sc.add(key);
  const rim = new THREE.DirectionalLight(0x88aaff, 0.7);
  rim.position.set(-1, -0.4, -0.8);
  sc.add(rim);
  const camera = new THREE.PerspectiveCamera(36, 1, 0.01, 100);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.1;
  controls.rotateSpeed = 0.8;
  controls.autoRotate = true;
  controls.autoRotateSpeed = 0.7;
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
  const home = new THREE.Vector3(0.35, 0.45, 3.1);
  camera.position.copy(home);
  let dirty = true;
  controls.addEventListener('start', () => {
    controls.autoRotate = false;
    hint.style.opacity = '0';
  });
  controls.addEventListener('change', () => {
    dirty = true;
  });
  reset.onclick = () => {
    camera.position.copy(home);
    controls.target.set(0, 0, 0);
    controls.update();
    dirty = true;
  };

  const group = new THREE.Group();
  sc.add(group);
  const plane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);
  let key0 = '';
  let meshes: { part: ModelPart; obj: THREE.Mesh; mat: THREE.MeshStandardMaterial; base: THREE.Color; op: number }[] =
    [];
  let current: ModelData | undefined;

  const build = (d: ModelData) => {
    for (const m of meshes) {
      group.remove(m.obj);
      m.obj.geometry.dispose();
      m.mat.dispose();
    }
    meshes = [];
    // the model's size: everything is scaled to fit a sphere of radius 1
    let r = 1;
    for (const p of d.parts) {
      const stalked = ['cylinder', 'cone', 'club', 'boxclub'].includes(p.shape);
      for (const q of p.instances) {
        if (stalked) {
          const n = Math.hypot(q.dx, q.dy, q.dz) || 1,
            l = ((p.length || p.size) * q.s) / n;
          r = Math.max(
            r,
            Math.hypot(q.x, q.y, q.z) + p.size * q.s,
            Math.hypot(q.x + q.dx * l, q.y + q.dy * l, q.z + q.dz * l) + p.size * q.s
          );
        } else r = Math.max(r, Math.hypot(q.x, q.y, q.z) + Math.max(p.size, p.length / 2) * q.s);
      }
      for (const q of p.path) r = Math.max(r, Math.hypot(q.x, q.y, q.z));
    }
    group.scale.setScalar(1 / r);
    const up = new THREE.Vector3(0, 1, 0),
      M = new THREE.Matrix4(),
      Q = new THREE.Quaternion(),
      P = new THREE.Vector3(),
      S = new THREE.Vector3(),
      D = new THREE.Vector3();
    for (const p of d.parts) {
      const base = new THREE.Color(p.colour);
      const mat = new THREE.MeshStandardMaterial({
        color: base.clone(),
        roughness: 0.5,
        metalness: 0.05,
        transparent: p.opacity < 1,
        opacity: p.opacity,
        depthWrite: p.opacity >= 1,
        side: p.shape === 'shell' ? THREE.DoubleSide : THREE.FrontSide,
        flatShading: p.shape === 'icosahedron' || p.shape === 'hexagon' || p.shape === 'pentagon'
      });
      let obj: THREE.Mesh;
      if (p.shape === 'tube' && p.path.length > 1) {
        const curve = new THREE.CatmullRomCurve3(p.path.map(q => new THREE.Vector3(q.x, q.y, q.z)));
        obj = new THREE.Mesh(new THREE.TubeGeometry(curve, Math.min(4000, p.path.length * 6), p.size, 8, false), mat);
      } else {
        const inst = new THREE.InstancedMesh(shapeGeometry(p.shape), mat, Math.max(1, p.instances.length));
        p.instances.forEach((q, i) => {
          D.set(q.dx, q.dy, q.dz);
          if (D.lengthSq() < 1e-12) D.set(0, 1, 0);
          D.normalize();
          Q.setFromUnitVectors(up, D);
          P.set(q.x, q.y, q.z);
          if (uniform(p.shape)) S.setScalar(p.size * q.s);
          else S.set(p.size * q.s, (p.length || p.size) * q.s, p.size * q.s);
          M.compose(P, Q, S);
          inst.setMatrixAt(i, M);
        });
        inst.count = p.instances.length;
        obj = inst;
      }
      obj.userData.part = p.id;
      group.add(obj);
      meshes.push({ part: p, obj, mat, base, op: p.opacity });
    }
  };

  const style = (d: ModelData) => {
    const sel = d.selected;
    for (const m of meshes) {
      const on = sel === '' || m.part.id === sel;
      const op = on ? m.op : Math.min(m.op, 0.14);
      m.mat.opacity = op;
      m.mat.transparent = op < 1;
      m.mat.depthWrite = op >= 1;
      m.mat.color.copy(m.base);
      if (!on) m.mat.color.lerp(new THREE.Color(0x8890a0), 0.6);
      m.mat.emissive.copy(sel !== '' && m.part.id === sel ? m.base : new THREE.Color(0)).multiplyScalar(0.35);
      m.mat.clippingPlanes = d.cut ? [plane] : [];
      m.mat.needsUpdate = true;
    }
    dirty = true;
  };

  const update = (d: ModelData) => {
    current = d;
    const k =
      d.title +
      '|' +
      d.parts.map(p => `${p.id}:${p.shape}:${p.size}:${p.length}:${p.instances.length}:${p.path.length}`).join('|');
    if (k !== key0) {
      key0 = k;
      build(d);
    }
    style(d);
  };

  // where the label points: the copy of the selected part nearest the viewer (or the middle of its path)
  const V = new THREE.Vector3(),
    W = new THREE.Vector3();
  const anchor = (): THREE.Vector3 | undefined => {
    const m = current && meshes.find(x => x.part.id === current!.selected);
    if (!m) return undefined;
    const pts = m.part.instances.length
      ? m.part.instances.map(q => W.set(q.x, q.y, q.z).clone())
      : m.part.path.length
        ? [
            new THREE.Vector3(
              m.part.path[m.part.path.length >> 1].x,
              m.part.path[m.part.path.length >> 1].y,
              m.part.path[m.part.path.length >> 1].z
            )
          ]
        : [];
    let best: THREE.Vector3 | undefined,
      bd = Infinity;
    for (const p of pts) {
      V.copy(p).applyMatrix4(group.matrixWorld);
      if (current!.cut && V.z > 0 && m.part.instances.length > 1) continue;
      const dd = V.distanceTo(camera.position);
      if (dd < bd) {
        bd = dd;
        best = V.clone();
      }
    }
    return best;
  };
  const place = () => {
    const a = anchor();
    if (!a) {
      label.style.opacity = '0';
      return;
    }
    const p = a.project(camera),
      w = root.clientWidth,
      h = renderer.domElement.clientHeight;
    label.textContent = meshes.find(x => x.part.id === current!.selected)!.part.label;
    label.style.left = `${((p.x + 1) / 2) * w}px`;
    label.style.top = `${((1 - p.y) / 2) * h - 22}px`;
    label.style.opacity = p.z < 1 ? '1' : '0';
  };

  // a tap (not a drag) picks the part under it
  const ray = new THREE.Raycaster();
  let down: { x: number; y: number } | null = null;
  renderer.domElement.addEventListener('pointerdown', e => {
    down = { x: e.clientX, y: e.clientY };
  });
  renderer.domElement.addEventListener('pointerup', e => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) {
      down = null;
      return;
    }
    down = null;
    const b = renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(
      new THREE.Vector2(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1),
      camera
    );
    const hits = ray
      .intersectObjects(
        meshes.filter(m => m.mat.opacity > 0.2).map(m => m.obj),
        false
      )
      .filter(h => !current?.cut || h.point.z <= 1e-6);
    pick(hits.length ? String(hits[0].object.userData.part) : '');
  });

  const fit = () => {
    const w = root.clientWidth || node.clientWidth || 320,
      h = Math.round(Math.min(480, Math.max(260, w * 0.78)));
    renderer.setSize(w, h, false);
    renderer.domElement.style.height = h + 'px';
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    dirty = true;
  };
  const ro = new ResizeObserver(fit);
  ro.observe(root);
  fit();
  let raf = 0,
    visible = true;
  const io = new IntersectionObserver(es => {
    visible = es.some(e => e.isIntersecting);
  });
  io.observe(root);
  const tick = () => {
    raf = requestAnimationFrame(tick);
    if (!visible) return;
    controls.update();
    if (dirty || controls.autoRotate) {
      dirty = false;
      renderer.render(sc, camera);
      place();
    }
  };
  tick();
  return {
    update,
    stop() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      controls.dispose();
      for (const m of meshes) {
        m.obj.geometry.dispose();
        m.mat.dispose();
      }
      renderer.dispose();
      renderer.forceContextLoss();
      root.remove();
    }
  };
}
