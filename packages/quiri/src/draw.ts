// Drawing a field (ui.field) and a picture (ui.pixels) on a 2D canvas: the same code in the page (ui-render.ts) and in
// the kernel's worker, on a canvas the page handed over (OffscreenCanvas; app-remote.ts). No DOM here.
/* eslint-disable @typescript-eslint/no-explicit-any */

export type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
/** a canvas: the page's own, or one it handed to the worker */
export interface CanvasLike {
  width: number;
  height: number;
  getContext(kind: '2d'): any;
}

// marks drawn over a field or a picture: kind says the shape, label is written above
export const drawMarks = (c: Ctx2D, marks: any[] | undefined, sx: number, sy: number) => {
  const u = Math.max(5, Math.min(sx, sy) * 1.6);
  for (const m of marks ?? []) {
    const x = (Number(m.x) + 0.5) * sx,
      y = (Number(m.y) + 0.5) * sy;
    c.lineWidth = 2;
    c.strokeStyle = '#1d1f24';
    c.fillStyle = '#1d1f24';
    switch (m.kind) {
      case 'target':
        c.fillStyle = '#e8853d';
        c.beginPath();
        c.moveTo(x, y - u * 1.6);
        c.lineTo(x + u * 0.8, y + u * 0.6);
        c.lineTo(x - u * 0.8, y + u * 0.6);
        c.closePath();
        c.fill();
        c.stroke();
        break;
      case 'protect':
        c.fillStyle = '#2ba678';
        c.fillRect(x - u * 0.7, y - u * 0.4, u * 1.4, u);
        c.strokeRect(x - u * 0.7, y - u * 0.4, u * 1.4, u);
        c.beginPath();
        c.moveTo(x - u, y - u * 0.4);
        c.lineTo(x, y - u * 1.3);
        c.lineTo(x + u, y - u * 0.4);
        c.closePath();
        c.fill();
        c.stroke();
        break;
      case 'sensor':
        c.beginPath();
        c.moveTo(x - u * 0.55, y - u * 0.5);
        c.lineTo(x + u * 0.55, y - u * 0.5);
        c.lineTo(x, y + u * 0.4);
        c.closePath();
        c.fill();
        break;
      case 'source':
        c.fillStyle = '#ffd23f';
        c.beginPath();
        c.arc(x, y, u * 0.55, 0, 7);
        c.fill();
        c.stroke();
        break;
      case 'guess':
        c.strokeStyle = '#3d7be0';
        c.lineWidth = 3;
        c.beginPath();
        c.arc(x, y, u, 0, 7);
        c.stroke();
        break;
      case 'truth':
        c.lineWidth = 3;
        c.beginPath();
        c.moveTo(x - u, y - u);
        c.lineTo(x + u, y + u);
        c.moveTo(x + u, y - u);
        c.lineTo(x - u, y + u);
        c.stroke();
        break;
      case 'smoke':
        c.fillStyle = 'rgba(255,255,255,.8)';
        c.beginPath();
        c.arc(x, y, Math.max(1.1, Math.min(sx, sy) * 0.42), 0, 7);
        c.fill();
        break;
      case 'fallen':
        c.fillStyle = '#8c8c8c';
        c.fillRect(x - u, y, u * 2, u * 0.5);
        break;
      case 'tick': {
        // a scale mark: a short line at the left of the point, its label to the right of it
        c.strokeStyle = '#1d1f24';
        c.beginPath();
        c.moveTo(x - sx * 0.5, y);
        c.lineTo(x - sx * 0.5 + u * 1.4, y);
        c.stroke();
        if (m.label) {
          c.font = `600 ${Math.round(Math.max(11, u * 1.1))}px system-ui,sans-serif`;
          c.textAlign = 'left';
          c.textBaseline = 'middle';
          c.lineWidth = 3;
          c.strokeStyle = 'rgba(255,255,255,.85)';
          c.strokeText(String(m.label), x - sx * 0.5 + u * 1.8, y);
          c.fillStyle = '#1d1f24';
          c.fillText(String(m.label), x - sx * 0.5 + u * 1.8, y);
          c.textBaseline = 'alphabetic';
        }
        continue;
      }
      default:
        c.beginPath();
        c.arc(x, y, u * 0.4, 0, 7);
        c.fill();
    }
    if (m.label) {
      c.font = `600 ${Math.round(Math.max(11, u * 1.1))}px system-ui,sans-serif`;
      c.textAlign = 'center';
      c.lineWidth = 3;
      c.strokeStyle = 'rgba(255,255,255,.85)';
      c.strokeText(String(m.label), x, y - u * 1.9);
      c.fillStyle = '#1d1f24';
      c.fillText(String(m.label), x, y - u * 1.9);
    }
  }
};

const GROUND: [number, number, number][] = [
  [74, 59, 47],
  [201, 220, 181],
  [236, 229, 211],
  [185, 188, 200]
]; // wall, soft, soil, rock
export const groundAt = (t: number): [number, number, number] => {
  const x = Math.max(0, Math.min(2, t)),
    seg = x < 0.5 ? 0 : x < 1 ? 1 : 2,
    f = seg === 0 ? x / 0.5 : seg === 1 ? (x - 0.5) / 0.5 : x - 1;
  const a = GROUND[seg],
    b = GROUND[seg + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
};

/** the field's colours: red above zero, blue below, up to range, over the ground map (no allocation per cell) */
function fieldColours(o: any, d: Uint8ClampedArray, n: number): void {
  const range = Math.abs(Number(o.range)) || 1,
    vals = o.values,
    gr = o.ground && o.ground.length === vals.length ? o.ground : null;
  let base = groundAt(1),
    b0 = base[0],
    b1 = base[1],
    b2 = base[2];
  for (let i = 0; i < n; i++) {
    if (gr) {
      base = groundAt(Number(gr[i]));
      b0 = base[0];
      b1 = base[1];
      b2 = base[2];
    }
    let v = Number(vals[i] ?? 0) / range;
    v = v > 1 ? 1 : v < -1 ? -1 : v;
    const a = Math.min(1, (v < 0 ? -v : v) * 1.15),
      j = 4 * i;
    if (v >= 0) {
      d[j] = b0 + (215 - b0) * a;
      d[j + 1] = b1 + (38 - b1) * a;
      d[j + 2] = b2 + (61 - b2) * a;
    } else {
      d[j] = b0 + (27 - b0) * a;
      d[j + 1] = b1 + (108 - b1) * a;
      d[j + 2] = b2 + (168 - b2) * a;
    }
    d[j + 3] = 255;
  }
}

function pixelColours(o: any, d: Uint8ClampedArray, n: number): void {
  const R = o.red,
    G = o.green,
    B = o.blue;
  for (let i = 0; i < n; i++) {
    d[4 * i] = R[i] * 255;
    d[4 * i + 1] = G[i] * 255;
    d[4 * i + 2] = B[i] * 255;
    d[4 * i + 3] = 255;
  }
}

/** columns and rows of a field or picture */
export function gridOf(kind: 'field' | 'pixels', o: any): { cols: number; rows: number } {
  const cols = Math.max(1, Math.round(o.columns));
  const n = kind === 'field' ? o.values.length : o.red.length;
  return { cols, rows: Math.max(1, kind === 'field' ? Math.ceil(n / cols) : Math.floor(n / cols)) };
}

/**
 * Draw a field or picture on `target`, `cssW` CSS pixels wide (its height follows the grid's shape), at `dpr` device
 * pixels per CSS pixel. `small` makes the grid-sized canvas the colours are put on first (kept between frames by the
 * caller through `keep`). Returns the CSS height.
 */
export function drawGrid(
  kind: 'field' | 'pixels',
  o: any,
  target: CanvasLike,
  cssW: number,
  dpr: number,
  small: (w: number, h: number) => CanvasLike,
  keep: { small?: CanvasLike }
): number {
  const { cols, rows } = gridOf(kind, o);
  let off = keep.small;
  if (!off || off.width !== cols || off.height !== rows) off = keep.small = small(cols, rows);
  const g = off.getContext('2d')!,
    img = g.createImageData(cols, rows);
  (kind === 'field' ? fieldColours : pixelColours)(o, img.data, cols * rows);
  g.putImageData(img, 0, 0);
  const W = cssW || 320,
    H = Math.round((W * rows) / cols),
    r = Math.min(2, dpr || 1);
  if (target.width !== Math.round(W * r) || target.height !== Math.round(H * r)) {
    target.width = Math.round(W * r);
    target.height = Math.round(H * r);
  }
  const c = target.getContext('2d')! as Ctx2D;
  c.setTransform(r, 0, 0, r, 0, 0);
  c.imageSmoothingEnabled = true;
  if (kind === 'pixels') c.imageSmoothingQuality = 'high';
  c.drawImage(off as any, 0, 0, W, H);
  drawMarks(c, o.marks, W / cols, H / rows);
  return H;
}
