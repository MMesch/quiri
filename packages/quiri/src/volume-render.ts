// Draws a box of cells in 3D (ui.volume) with three.js, made to be redrawn many times a second: the walls are
// built again only when they change, the camera stays where the person turned it, and each update only changes
// the colours of the glow (a cloud of soft points, one per cell of air, brighter where the value is higher)
// and the positions of the dots.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export type VolumeData = {
  columns: number;
  rows: number;
  layers: number;
  cells: number[]; // per cell: 0 air, 1 wall (the bottom layer drawn as floor, the top one left out), 2 and 3 marked cells
  glow: number[]; // per cell, 0 to 1
  tint: { red: number; green: number; blue: number };
  dots: { x: number; y: number; z: number }[];
};

const CSS = `.qv{position:relative;width:100%;border-radius:14px;overflow:hidden;background:#0b0e16;touch-action:none}
.qv canvas{display:block;width:100%}
.qv-hint{position:absolute;left:10px;bottom:8px;font-size:11px;color:#9aa3b5;pointer-events:none;transition:opacity .6s}
.qv-reset{position:absolute;right:8px;top:8px;font:12px system-ui;color:#cfd6e4;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);border-radius:8px;padding:4px 9px;cursor:pointer}`;

function softDot(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!,
    r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)');
  r.addColorStop(0.45, 'rgba(255,255,255,.45)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  return t;
}

export function mountVolume(node: HTMLElement) {
  if (!document.getElementById('qv-css')) {
    const st = document.createElement('style');
    st.id = 'qv-css';
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  const root = document.createElement('div');
  root.className = 'qv';
  node.appendChild(root);
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true });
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
  renderer.setClearColor(0x0b0e16);
  root.appendChild(renderer.domElement);
  const hint = document.createElement('div');
  hint.className = 'qv-hint';
  hint.textContent = 'drag to turn · pinch or scroll to zoom';
  root.appendChild(hint);
  const reset = document.createElement('button');
  reset.className = 'qv-reset';
  reset.textContent = 'reset';
  root.appendChild(reset);

  const sc = new THREE.Scene();
  sc.add(new THREE.AmbientLight(0xffffff, 0.75));
  const sun = new THREE.DirectionalLight(0xffffff, 1.1);
  sun.position.set(0.4, 1, 0.7);
  sc.add(sun);
  const camera = new THREE.PerspectiveCamera(38, 1, 0.01, 100);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.rotateSpeed = 0.8;
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
  const home = new THREE.Vector3(0.55, 1.35, 1.55);
  camera.position.copy(home);
  controls.target.set(0, -0.08, 0);
  let touched = false,
    dirty = true;
  controls.addEventListener('start', () => {
    touched = true;
    hint.style.opacity = '0';
  });
  controls.addEventListener('change', () => {
    dirty = true;
  });
  reset.onclick = () => {
    camera.position.copy(home);
    controls.target.set(0, -0.08, 0);
    controls.update();
    dirty = true;
  };

  const disc = softDot();
  let shape = '',
    k = 1,
    n = 0;
  let walls: THREE.Object3D[] = [];
  let glow: THREE.Points | undefined,
    glowIdx: Int32Array = new Int32Array(0),
    glowCol: Float32Array = new Float32Array(0);
  const MAXD = 4000,
    dotPos = new Float32Array(MAXD * 3);
  const dotGeo = new THREE.BufferGeometry();
  dotGeo.setAttribute('position', new THREE.BufferAttribute(dotPos, 3));
  dotGeo.setDrawRange(0, 0);
  const dotMat = new THREE.PointsMaterial({
    color: 0xffffff,
    size: 1,
    sizeAttenuation: true,
    map: disc,
    transparent: true,
    depthWrite: false,
    opacity: 0.95
  });
  const dots = new THREE.Points(dotGeo, dotMat);
  dots.frustumCulled = false;
  sc.add(dots);
  let cols = 1,
    rows = 1,
    lays = 1;
  const at = (x: number, y: number, z: number, out: Float32Array | number[], i: number) => {
    out[i] = (x + 0.5 - cols / 2) * k;
    out[i + 1] = (z + 0.5 - lays / 2) * k;
    out[i + 2] = (y + 0.5 - rows / 2) * k;
  };

  // the walls and floor as surfaces: only the faces next to air (or the open top), so that they look like walls,
  // not a heap of boxes; the marked cells as small boxes
  const build = (d: VolumeData) => {
    for (const w of walls) {
      sc.remove(w);
      (w as any).geometry?.dispose();
      (w as any).material?.dispose();
    }
    walls = [];
    cols = d.columns;
    rows = d.rows;
    lays = d.layers;
    n = cols * rows * lays;
    k = 2 / Math.max(cols, rows);
    const raw = (x: number, y: number, z: number) =>
      x < 0 || y < 0 || z < 0 || x >= cols || y >= rows || z >= lays ? -1 : d.cells[x + cols * (y + rows * z)];
    // what a face looks onto: a wall (1), or not (the outside and the left-out ceiling count as open)
    const wallAt = (x: number, y: number, z: number) => z < lays - 1 && raw(x, y, z) === 1;
    const wallP: number[] = [],
      wallN: number[] = [],
      floorP: number[] = [],
      floorN: number[] = [];
    const marked: Record<number, number[]> = { 2: [], 3: [] };
    const faces: [number, number, number][] = [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1]
    ];
    const corner = (x: number, y: number, z: number, out: number[]) => {
      out.push((x - cols / 2) * k, (z - lays / 2) * k, (y - rows / 2) * k);
    };
    for (let z = 0; z < lays - 1; z++)
      for (let y = 0; y < rows; y++)
        for (let x = 0; x < cols; x++) {
          const c = raw(x, y, z);
          if (c === 2 || c === 3) {
            marked[c].push(x, y, z);
            continue;
          }
          if (c !== 1) continue;
          const floor = z === 0;
          for (const [dx, dy, dz] of faces) {
            if (wallAt(x + dx, y + dy, z + dz)) continue;
            if (floor && dz !== 1) continue; // the floor: only its top
            if (z + dz < 0) continue;
            const P = floor ? floorP : wallP,
              N = floor ? floorN : wallN;
            // the face's four corners (in cell units), then two triangles
            const q: number[] = [];
            const a = dx !== 0 ? 0 : dy !== 0 ? 1 : 2; // the axis the face looks along
            const o = [x, y, z];
            if ((dx || dy || dz) > 0) o[a] += 1;
            const u = (a + 1) % 3,
              v = (a + 2) % 3;
            const pts = [
              [0, 0],
              [1, 0],
              [1, 1],
              [0, 1]
            ].map(([i, j]) => {
              const p = [...o];
              p[u] += i;
              p[v] += j;
              return p;
            });
            const order = (dx || dy || dz) > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
            for (const t of order) corner(pts[t][0], pts[t][1], pts[t][2], q);
            P.push(...q);
            const nn = [dx, dz, dy];
            for (let t = 0; t < 6; t++) N.push(...nn);
          }
        }
    const surface = (P: number[], N: number[], mat: THREE.Material) => {
      if (!P.length) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
      const m = new THREE.Mesh(g, mat);
      sc.add(m);
      walls.push(m);
    };
    surface(
      floorP,
      floorN,
      new THREE.MeshStandardMaterial({ color: 0x262d3d, roughness: 0.95, side: THREE.DoubleSide })
    );
    surface(
      wallP,
      wallN,
      new THREE.MeshStandardMaterial({
        color: 0xdfe4ee,
        roughness: 0.8,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
        side: THREE.DoubleSide
      })
    );
    const box = new THREE.BoxGeometry(k, k * 0.5, k);
    const add = (list: number[], mat: THREE.Material) => {
      if (!list.length) return;
      const m = new THREE.InstancedMesh(box, mat, list.length / 3),
        M = new THREE.Matrix4(),
        p = [0, 0, 0];
      for (let i = 0; i < list.length / 3; i++) {
        at(list[3 * i], list[3 * i + 1], list[3 * i + 2], p, 0);
        M.makeTranslation(p[0], p[1] + 0.25 * k, p[2]);
        m.setMatrixAt(i, M);
      }
      sc.add(m);
      walls.push(m);
    };
    add(marked[2], new THREE.MeshStandardMaterial({ color: 0x4f8cff, emissive: 0x1d3f99, roughness: 0.5 }));
    add(marked[3], new THREE.MeshStandardMaterial({ color: 0xff9a3d, emissive: 0x8a3a00, roughness: 0.5 }));
    // the glow: a soft point in every cell of air
    const idx: number[] = [];
    for (let i = 0; i < n; i++) if (d.cells[i] !== 1) idx.push(i);
    glowIdx = Int32Array.from(idx);
    const pos = new Float32Array(idx.length * 3);
    glowCol = new Float32Array(idx.length * 3);
    // each point a little off its cell's centre (the same each time), so that the cloud has no pattern
    let seed = 12345;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647 - 0.5;
    };
    idx.forEach((i, j) =>
      at(
        (i % cols) + 0.8 * rnd(),
        (Math.floor(i / cols) % rows) + 0.8 * rnd(),
        Math.floor(i / (cols * rows)) + 0.8 * rnd(),
        pos,
        3 * j
      )
    );
    if (glow) {
      sc.remove(glow);
      glow.geometry.dispose();
      (glow.material as THREE.Material).dispose();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(glowCol, 3));
    glow = new THREE.Points(
      g,
      new THREE.PointsMaterial({
        size: 2.6 * k,
        sizeAttenuation: true,
        map: disc,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      })
    );
    glow.frustumCulled = false;
    sc.add(glow);
    dotMat.size = 0.55 * k;
  };

  const update = (d: VolumeData) => {
    const key = `${d.columns}x${d.rows}x${d.layers}:${d.cells.length}:${d.cells.reduce((a, c, i) => (a * 31 + c * ((i % 97) + 1)) % 1000000007, 7)}`;
    if (key !== shape) {
      shape = key;
      build(d);
    }
    const t = d.tint,
      kk = 0.085;
    for (let j = 0; j < glowIdx.length; j++) {
      const v = Math.max(0, Math.min(1, d.glow[glowIdx[j]] || 0)),
        b = kk * Math.pow(v, 1.3);
      glowCol[3 * j] = t.red * b;
      glowCol[3 * j + 1] = t.green * b;
      glowCol[3 * j + 2] = t.blue * b;
    }
    if (glow) (glow.geometry.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    const m = Math.min(MAXD, d.dots.length);
    for (let i = 0; i < m; i++) {
      const p = d.dots[i];
      at(p.x - 0.5, p.y - 0.5, p.z - 0.5, dotPos, 3 * i);
    }
    dotGeo.setDrawRange(0, m);
    (dotGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    dirty = true;
  };

  const fit = () => {
    const w = root.clientWidth || node.clientWidth || 320,
      h = Math.round(Math.min(460, Math.max(240, w * 0.72)));
    renderer.setSize(w, h, false);
    renderer.domElement.style.height = h + 'px';
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (!touched) camera.position.copy(home).multiplyScalar(w < h * 1.1 ? 1.25 : 1);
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
    if (dirty) {
      dirty = false;
      renderer.render(sc, camera);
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
      for (const w of walls) {
        (w as any).geometry?.dispose();
        (w as any).material?.dispose();
      }
      glow?.geometry.dispose();
      dotGeo.dispose();
      dotMat.dispose();
      disc.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      root.remove();
    }
  };
}
