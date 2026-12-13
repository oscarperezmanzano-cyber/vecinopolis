// Procedural isometric pixel-art diorama: one tile per block of dwellings, coloured by use.
// No image assets: everything is drawn from the simulation state, so it is always truthful.
import type { ZoneIndicators } from '../src/indicators';

export const USE_COLORS = {
  ownocc: ['#d8ccb4', '#bfb197', '#a8997e'],
  rent: ['#3c6cc0', '#1f4fa0', '#173b78'],
  temp: ['#f0bc5e', '#e3a33b', '#b9811f'],
  str: ['#ec7448', '#d9542b', '#a83d1c'],
  soc: ['#7fb86b', '#5f9a4b', '#467536'],
  second: ['#b9aed0', '#9c8fb0', '#7a6e8e'],
  vacant: ['#8a8a86', '#6b6b67', '#4f4f4b'],
} as const;
export type UseKey = keyof typeof USE_COLORS;
export const USE_LABELS: Record<UseKey, string> = {
  ownocc: 'En propiedad', rent: 'Alquiler largo', temp: 'Temporada / habitaciones', str: 'Turístico',
  soc: 'Vivienda pública', second: 'Segunda residencia', vacant: 'Vacía',
};
const ORDER: UseKey[] = ['ownocc', 'rent', 'temp', 'str', 'soc', 'second', 'vacant'];

export interface ZoneView { name: string; z: ZoneIndicators; floors: [number, number] }

const TILE_W = 8; // pixel width of an isometric tile (height is half)
const DWELLINGS_PER_TILE = 8_000;

/** Deterministic pseudo-random in [0,1) from an integer. */
function hash(n: number): number {
  let x = (n ^ 0x9e3779b9) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

function counts(v: ZoneView): Record<UseKey, number> {
  const z = v.z;
  return { ownocc: z.stockOwn, rent: z.stockRent, temp: z.stockTemp, str: z.stockStr, soc: z.stockSoc, second: z.stockSecond, vacant: z.stockVacant };
}

/** Draws all zones on a low-resolution canvas; CSS scales it up with pixelated rendering. */
/** perTile: dwellings per block. The lab keeps 8,000; a real province scales it so Madrid and Soria both fit. */
export function drawDiorama(cv: HTMLCanvasElement, zones: ZoneView[], highlight: number, perTile = DWELLINGS_PER_TILE): { hit: (x: number, y: number) => number } {
  const ctx = cv.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, cv.width, cv.height);
  const boxes: { x0: number; x1: number }[] = [];
  const slot = cv.width / zones.length;

  zones.forEach((v, zi) => {
    const c = counts(v);
    const total = ORDER.reduce((s, u) => s + c[u], 0);
    const n = Math.max(1, Math.round(total / perTile));
    const side = Math.ceil(Math.sqrt(n));
    const cum: number[] = [];
    ORDER.reduce((s, u) => (cum.push((s + c[u]) / total), s + c[u]), 0);
    const cx = Math.round(slot * zi + slot / 2);
    const baseY = cv.height - 18;
    const top = baseY - side * (TILE_W / 2);
    boxes.push({ x0: slot * zi, x1: slot * (zi + 1) });

    // Ground diamond.
    ctx.fillStyle = zi === highlight ? '#e9e1cf' : '#ede7da';
    diamond(ctx, cx, top, side * TILE_W, side * (TILE_W / 2));

    // Tiles back to front so nearer buildings overlap farther ones.
    for (let s = 0; s < 2 * side - 1; s++) {
      for (let i = 0; i <= s; i++) {
        const j = s - i;
        if (i >= side || j >= side) continue;
        const idx = i * side + j;
        if (idx >= n) continue;
        const r = hash(idx * 7919 + zi * 104729);
        const use = ORDER[cum.findIndex((x) => r < x)] ?? 'vacant';
        const x = cx + (i - j) * (TILE_W / 2);
        const y = top + (i + j) * (TILE_W / 4) + TILE_W / 4;
        const [f0, f1] = v.floors;
        const h = 2 * (f0 + Math.floor(hash(idx + 31 * zi) * (f1 - f0 + 1)));
        block(ctx, x, y, h, USE_COLORS[use], use === 'vacant');
      }
    }
    ctx.fillStyle = '#2b2b2b';
    ctx.font = '7px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(v.name, cx, cv.height - 8);
    if (zi === highlight) ctx.fillRect(cx - 14, cv.height - 5, 28, 1);
  });

  return {
    hit: (x: number) => boxes.findIndex((b) => x >= b.x0 && x < b.x1),
  };
}

function diamond(ctx: CanvasRenderingContext2D, cx: number, top: number, w: number, h: number): void {
  ctx.beginPath();
  ctx.moveTo(cx, top);
  ctx.lineTo(cx + w / 2, top + h / 2);
  ctx.lineTo(cx, top + h);
  ctx.lineTo(cx - w / 2, top + h / 2);
  ctx.closePath();
  ctx.fill();
}

/** One isometric building: top face, left and right faces, windows. */
function block(ctx: CanvasRenderingContext2D, x: number, y: number, h: number, col: readonly string[], dark: boolean): void {
  const hw = TILE_W / 2 - 1;
  const hh = hw / 2;
  // Left face.
  ctx.fillStyle = col[1]!;
  ctx.beginPath();
  ctx.moveTo(x - hw, y - h);
  ctx.lineTo(x, y + hh - h);
  ctx.lineTo(x, y + hh);
  ctx.lineTo(x - hw, y);
  ctx.closePath();
  ctx.fill();
  // Right face.
  ctx.fillStyle = col[2]!;
  ctx.beginPath();
  ctx.moveTo(x + hw, y - h);
  ctx.lineTo(x, y + hh - h);
  ctx.lineTo(x, y + hh);
  ctx.lineTo(x + hw, y);
  ctx.closePath();
  ctx.fill();
  // Roof.
  ctx.fillStyle = col[0]!;
  ctx.beginPath();
  ctx.moveTo(x, y - hh - h);
  ctx.lineTo(x + hw, y - h);
  ctx.lineTo(x, y + hh - h);
  ctx.lineTo(x - hw, y - h);
  ctx.closePath();
  ctx.fill();
  // Windows: lit unless the building is empty.
  ctx.fillStyle = dark ? '#3a3a37' : '#fff4c9';
  for (let k = 2; k < h - 1; k += 3) {
    ctx.fillRect(Math.round(x - hw + 1), Math.round(y - h + k + 1), 1, 1);
    ctx.fillRect(Math.round(x + 1), Math.round(y - h + k + hh), 1, 1);
  }
}
