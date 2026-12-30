// Draws a 3D view (space.ts: rt.sceneData, packed) with three.js: points, paths and meshes in a box
// you turn with a finger or the mouse (OrbitControls). Used by the notebook renderer (scene-plugin.ts),
// by apps (ui-render.ts) and by built apps (app-main.ts).
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export type SceneLayer = {
  kind: 'points' | 'path' | 'mesh';
  name?: string;
  p: number[];
  c?: number[];
  groups?: string[];
  gi?: number[];
  t?: number[];
  surface?: boolean;
};
export type SceneData = { layers: SceneLayer[]; o: Record<string, unknown> };

/** categorical colours, in a fixed order */
const GROUPS = ['#3d7be0', '#e8853d', '#2ba678', '#d9507a', '#8a63d2', '#b39c2e', '#36b2c4', '#8c8c8c'];
/** colour scales for numbers: stops from low to high */
const SCALES: Record<string, string[]> = {
  viridis: ['#440154', '#414487', '#2a788e', '#22a884', '#7ad151', '#fde725'],
  inferno: ['#000004', '#420a68', '#932667', '#dd513a', '#fca50a', '#fcffa4'],
  coolwarm: ['#3b4cc0', '#7b9ff9', '#c0d4f5', '#f2cbb7', '#ee8468', '#b40426'],
  bone: ['#1c1c24', '#4a4e60', '#7c8496', '#b2b8c4', '#e4e6ea', '#ffffff']
};

const lerpStops = (stops: string[], t: number): THREE.Color => {
  const x = Math.min(1, Math.max(0, t)) * (stops.length - 1),
    i = Math.min(stops.length - 2, Math.floor(x));
  return new THREE.Color(stops[i]).lerp(new THREE.Color(stops[i + 1]), x - i);
};

/** a star's colour from its B−V colour index: temperature (Ballesteros 2012), then a blackbody's colour */
const starColor = (bv: number): THREE.Color => {
  const t = 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62)),
    k = t / 100;
  const r = k <= 66 ? 255 : 329.7 * Math.pow(k - 60, -0.1332);
  const g = k <= 66 ? 99.47 * Math.log(k) - 161.1 : 288.1 * Math.pow(k - 60, -0.0755);
  const b = k >= 66 ? 255 : k <= 19 ? 0 : 138.5 * Math.log(k - 10) - 305.0;
  const c = (v: number) => Math.min(255, Math.max(0, v)) / 255;
  return new THREE.Color(c(r), c(g), c(b));
};

const fmt = (x: number) => {
  const a = Math.abs(x);
  return a !== 0 && (a < 1e-3 || a >= 1e6) ? x.toExponential(2).replace('e+', 'e') : String(+x.toPrecision(3));
};

/** a round, soft point */
const dot = (() => {
  let tex: THREE.Texture | undefined;
  return () => {
    if (tex) return tex;
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!,
      r = g.createRadialGradient(32, 32, 0, 32, 32, 31);
    r.addColorStop(0, 'rgba(255,255,255,1)');
    r.addColorStop(0.7, 'rgba(255,255,255,1)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r;
    g.beginPath();
    g.arc(32, 32, 31, 0, 7);
    g.fill();
    return (tex = new THREE.CanvasTexture(c));
  };
})();

const CSS = `
.q3{position:relative;width:100%;font:13px ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:var(--jp-ui-font-color1,#222)}
.q3-title{font-weight:600;margin:2px 0 0}
.q3-sub{color:var(--jp-ui-font-color2,#777);margin:1px 0 4px}
.q3-canvas{position:relative;width:100%;border-radius:10px;overflow:hidden;touch-action:none;background:var(--q3-bg,transparent)}
.q3-canvas canvas{display:block;width:100%!important}
.q3-hint{position:absolute;right:8px;bottom:6px;font-size:11px;color:var(--jp-ui-font-color3,#999);pointer-events:none;transition:opacity .6s}
.q3-reset{position:absolute;right:6px;top:6px;border:0;border-radius:8px;padding:3px 8px;font-size:12px;background:var(--jp-layout-color2,#eee);color:var(--jp-ui-font-color2,#666);opacity:.8}
.q3-legend{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:center;margin:6px 0 2px;color:var(--jp-ui-font-color2,#666);font-size:12px}
.q3-sw{display:inline-block;width:10px;height:10px;border-radius:5px;margin-right:4px;vertical-align:-1px}
.q3-bar{display:inline-block;width:120px;height:9px;border-radius:5px;vertical-align:-1px;margin:0 6px}
.q3-axes{color:var(--jp-ui-font-color3,#999);font-size:11px;margin-top:2px}
`;

/** where the camera was: kept by an app between draws, so a slider does not turn the view back */
export type SceneKeep = { pos?: number[]; target?: number[]; touched?: boolean };

/** Draws the scene into node; returns a function that removes it and frees the GPU memory. */
export function mountScene(node: HTMLElement, data: SceneData, keep: SceneKeep = {}): () => void {
  if (!document.getElementById('q3-css')) {
    const st = document.createElement('style');
    st.id = 'q3-css';
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  const o = data.o ?? {};
  const root = document.createElement('div');
  root.className = 'q3';
  if (o.title) {
    const t = document.createElement('div');
    t.className = 'q3-title';
    t.textContent = String(o.title);
    root.appendChild(t);
  }
  if (o.subtitle) {
    const t = document.createElement('div');
    t.className = 'q3-sub';
    t.textContent = String(o.subtitle);
    root.appendChild(t);
  }
  const box = document.createElement('div');
  box.className = 'q3-canvas';
  root.appendChild(box);
  const legend = document.createElement('div');
  legend.className = 'q3-legend';
  root.appendChild(legend);
  const axesNote = document.createElement('div');
  axesNote.className = 'q3-axes';
  root.appendChild(axesNote);
  node.appendChild(root);

  // the extent of every layer; a surface's heights are scaled to fit, everything else keeps true proportions
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (const l of data.layers)
    for (let i = 0; i < l.p.length; i += 3)
      for (let a = 0; a < 3; a++) {
        const v = l.p[i + a];
        if (Number.isFinite(v)) {
          lo[a] = Math.min(lo[a], v);
          hi[a] = Math.max(hi[a], v);
        }
      }
  for (let a = 0; a < 3; a++)
    if (!(hi[a] >= lo[a])) {
      lo[a] = 0;
      hi[a] = 1;
    }
  const span = Math.max(...hi.map((h, a) => h - lo[a])) || 1;
  const ext = hi.map((h, a) => h - lo[a] || span * 0.02),
    centre = hi.map((h, a) => (h + lo[a]) / 2); // a flat layer: a thin box, not a cube
  const surface = data.layers.some(l => l.surface);
  const zScale = surface ? (0.6 * Math.max(ext[0], ext[1])) / ext[2] : 1;
  const size = Math.max(ext[0], ext[1], ext[2] * zScale);
  const k = 2 / size; // the scene fits a box of side about 2
  // data axes x, y, z: three's y is up, so data z goes up
  const place = (x: number, y: number, z: number, out: number[], i: number) => {
    out[i] = (x - centre[0]) * k;
    out[i + 1] = (z - centre[2]) * zScale * k;
    out[i + 2] = -(y - centre[1]) * k;
  };

  const sc = new THREE.Scene();
  const dark =
    document.body.dataset.jpThemeLight === 'false' ||
    (!document.body.dataset.jpThemeLight && matchMedia('(prefers-color-scheme: dark)').matches);
  const scaleName = String(o.palette ?? 'viridis');
  if (scaleName === 'bv') box.style.background = '#0a0d17'; // star colours on the night sky
  // a mesh whose values are all the same (an isosurface) takes its layer's colour, not a colour scale
  for (const l of data.layers) if (l.kind === 'mesh' && l.c && l.c.every(v => v === l.c![0])) delete l.c;
  const allC = data.layers.flatMap(l => l.c ?? []).filter(Number.isFinite);
  let cLo = Infinity,
    cHi = -Infinity;
  for (const v of allC) {
    if (v < cLo) cLo = v;
    if (v > cHi) cHi = v;
  }
  if (!allC.length) {
    cLo = 0;
    cHi = 1;
  }
  if (scaleName === 'coolwarm' && allC.length) {
    // a two-sided scale, 0 in the middle; a few extreme values (at a source) do not wash out the rest
    const a = allC.map(Math.abs).sort((x, y) => x - y),
      m = a[Math.floor(0.99 * (a.length - 1))] || a[a.length - 1] || 1;
    cLo = -m;
    cHi = m;
  }
  const colourOf = (v: number) =>
    scaleName === 'bv' ? starColor(v) : lerpStops(SCALES[scaleName] ?? SCALES.viridis, (v - cLo) / (cHi - cLo || 1));
  const disposables: { dispose(): void }[] = [];
  let groupNames: string[] = [];
  data.layers.forEach((l, li) => {
    const n = l.p.length / 3,
      pos = new Float32Array(l.p.length);
    for (let i = 0; i < n; i++) place(l.p[3 * i], l.p[3 * i + 1], l.p[3 * i + 2], pos as unknown as number[], 3 * i);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    disposables.push(g);
    const base = new THREE.Color(GROUPS[li % GROUPS.length]);
    let colours: Float32Array | undefined;
    if (l.c || l.gi) {
      colours = new Float32Array(n * 3);
      if (l.gi && l.groups) groupNames = l.groups;
      for (let i = 0; i < n; i++) {
        const c = l.gi ? new THREE.Color(GROUPS[l.gi[i] % GROUPS.length]) : colourOf(l.c![i]);
        colours[3 * i] = c.r;
        colours[3 * i + 1] = c.g;
        colours[3 * i + 2] = c.b;
      }
      g.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    }
    if (l.kind === 'points') {
      // a point's diameter in CSS pixels; the drawing buffer has min(2, devicePixelRatio) pixels for each
      const px = Number(o.pointSize ?? (n > 5000 ? 2 : 3));
      const m = new THREE.PointsMaterial({
        size: px * Math.min(2, devicePixelRatio),
        sizeAttenuation: false,
        map: dot(),
        alphaTest: 0.4,
        transparent: true,
        vertexColors: !!colours,
        color: colours ? 0xffffff : base
      });
      disposables.push(m);
      sc.add(new THREE.Points(g, m));
    } else if (l.kind === 'path') {
      const m = new THREE.LineBasicMaterial({ vertexColors: !!colours, color: colours ? 0xffffff : base });
      disposables.push(m);
      sc.add(new THREE.Line(g, m));
    } else {
      g.setIndex(l.t ?? []);
      g.computeVertexNormals();
      const m = new THREE.MeshStandardMaterial({
        vertexColors: !!colours,
        color: colours ? 0xffffff : base,
        side: THREE.DoubleSide,
        roughness: 0.62,
        metalness: 0.05
      });
      disposables.push(m);
      sc.add(new THREE.Mesh(g, m));
    }
  });
  // a light box around the data, and the three axis directions in their colours at the low corner
  const boxGeo = new THREE.BoxGeometry(ext[0] * k, ext[2] * zScale * k, ext[1] * k),
    edges = new THREE.EdgesGeometry(boxGeo);
  const boxMat = new THREE.LineBasicMaterial({ color: dark ? 0x5a6070 : 0xc4c8d0, transparent: true, opacity: 0.7 });
  sc.add(new THREE.LineSegments(edges, boxMat));
  disposables.push(boxGeo, edges, boxMat);
  const corner = new THREE.Vector3((-ext[0] * k) / 2, (-ext[2] * zScale * k) / 2, (ext[1] * k) / 2),
    len = 0.35;
  for (const [dir, col] of [
    [new THREE.Vector3(1, 0, 0), 0xd9507a],
    [new THREE.Vector3(0, 0, -1), 0x2ba678],
    [new THREE.Vector3(0, 1, 0), 0x3d7be0]
  ] as const) {
    const a = new THREE.ArrowHelper(dir, corner, len, col, 0.08, 0.05);
    sc.add(a);
  }
  sc.add(new THREE.AmbientLight(0xffffff, 0.55));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  } catch {
    // no WebGL here (switched off, or an old device): say so instead of an empty space
    for (const d of disposables) d.dispose();
    box.innerHTML =
      '<div style="padding:14px;color:var(--jp-ui-font-color2,#777);font-size:13px">This 3D view needs WebGL, which this browser has switched off or does not have.</div>';
    return () => root.remove();
  }
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  box.appendChild(renderer.domElement);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 100);
  // the camera starts where the whole box fits the view, from a little above and to the side
  const radius = 0.5 * Math.hypot(ext[0] * k, ext[2] * zScale * k, ext[1] * k);
  // a flat scene (a slice) is seen face on, a little from above; anything else from above and to the side
  const thin = [ext[0], ext[1], ext[2] * zScale].map(e => e / Math.max(ext[0], ext[1], ext[2] * zScale));
  const dir =
    thin[1] < 0.12
      ? new THREE.Vector3(0.18, 0.3, 1)
      : thin[0] < 0.12
        ? new THREE.Vector3(1, 0.3, 0.18)
        : thin[2] < 0.12
          ? new THREE.Vector3(0.3, 1, 0.5)
          : new THREE.Vector3(1, 0.75, 1.25);
  const home = dir.normalize().multiplyScalar((1.12 * radius) / Math.sin(((40 / 2) * Math.PI) / 180));
  camera.position.copy(home);
  camera.add(sun);
  sun.position.set(1, 2, 3);
  sc.add(camera);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.rotateSpeed = 0.8;
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
  controls.autoRotate = Math.min(...thin) >= 0.12;
  controls.autoRotateSpeed = 0.8; // turns slowly until touched (a flat slice stays facing you)
  const hint = document.createElement('div');
  hint.className = 'q3-hint';
  hint.textContent = 'drag to turn · pinch or scroll to zoom';
  box.appendChild(hint);
  const reset = document.createElement('button');
  reset.className = 'q3-reset';
  reset.textContent = 'reset';
  box.appendChild(reset);
  reset.onclick = () => {
    camera.position.copy(home);
    controls.target.set(0, 0, 0);
    controls.update();
    draw();
  };
  controls.addEventListener('start', () => {
    controls.autoRotate = false;
    keep.touched = true;
    hint.style.opacity = '0';
  });
  if (keep.pos) {
    camera.position.fromArray(keep.pos);
    controls.target.fromArray(keep.target ?? [0, 0, 0]);
  }
  if (keep.touched) {
    controls.autoRotate = false;
    hint.style.opacity = '0';
  }

  const draw = () => renderer.render(sc, camera);
  const fit = () => {
    const w = box.clientWidth || node.clientWidth || 320;
    // a slice seen face on gets the height its shape needs; anything else a box nearly as tall as wide
    const flatRatio = thin[1] < 0.12 ? (ext[2] * zScale) / ext[0] : thin[0] < 0.12 ? (ext[2] * zScale) / ext[1] : 0.78;
    const h = Number(o.height) || Math.round(Math.min(440, Math.max(220, w * Math.min(0.78, flatRatio * 1.1 + 0.12))));
    renderer.setSize(w, h, false);
    renderer.domElement.style.height = h + 'px';
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (!keep.touched && w < h) camera.position.copy(home).multiplyScalar(h / w);
    draw();
  };
  const ro = new ResizeObserver(fit);
  ro.observe(box);
  fit();
  let visible = true,
    raf = 0;
  const io = new IntersectionObserver(es => {
    visible = es.some(e => e.isIntersecting);
  });
  io.observe(box);
  const tick = () => {
    raf = requestAnimationFrame(tick);
    if (!visible) return;
    if (controls.update()) draw();
  };
  tick();

  // legend: groups, or the colour scale with its range; then what the axes are
  if (groupNames.length)
    legend.innerHTML = groupNames
      .map(
        (g, i) => `<span><span class="q3-sw" style="background:${GROUPS[i % GROUPS.length]}"></span>${esc(g)}</span>`
      )
      .join('');
  else if (allC.length) {
    const stops =
      scaleName === 'bv'
        ? [-0.3, 0.3, 0.8, 1.4, 2].map(v => '#' + starColor(v).getHexString())
        : (SCALES[scaleName] ?? SCALES.viridis);
    legend.innerHTML = `<span>${esc(String(o.colorLabel ?? ''))}</span><span>${fmt(cLo)}<span class="q3-bar" style="background:linear-gradient(90deg,${stops.join(',')})"></span>${fmt(cHi)}</span>`;
  }
  const names = data.layers
    .filter(l => l.name)
    .map(
      l =>
        `<span><span class="q3-sw" style="background:${GROUPS[data.layers.indexOf(l) % GROUPS.length]}"></span>${esc(l.name!)}</span>`
    );
  if (names.length && !groupNames.length) legend.innerHTML += names.join('');
  const ax = (a: number, label: unknown, col: string) =>
    `<span style="color:${col}">■</span> ${esc(String(label ?? 'xyz'[a]))} ${fmt(lo[a])} … ${fmt(hi[a])}`;
  axesNote.innerHTML =
    [ax(0, o.xLabel, '#d9507a'), ax(1, o.yLabel, '#2ba678'), ax(2, o.zLabel, '#3d7be0')].join(' &nbsp; ') +
    (surface ? ' (height scaled to fit)' : '');

  return () => {
    keep.pos = camera.position.toArray();
    keep.target = controls.target.toArray();
    cancelAnimationFrame(raf);
    ro.disconnect();
    io.disconnect();
    controls.dispose();
    for (const d of disposables) d.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    root.remove();
  };
}

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
