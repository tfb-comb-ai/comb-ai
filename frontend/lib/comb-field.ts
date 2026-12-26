



export type Field = {

  width: number;
  height: number;

  combX: number;

  count: number;

  order: number;

  snag: number;
  time: number;

  pointer?: { x: number; y: number } | null;
};

const TAU = Math.PI * 2;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};



function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Strand = {
  offset: number;
  a: [number, number, number];
  f: [number, number, number];
  phase: [number, number, number];
  speed: [number, number, number];

  tone: number;
};

const cache = new Map<number, Strand>();
export function strandOf(index: number): Strand {
  let strand = cache.get(index);
  if (!strand) {
    const rand = mulberry32(index * 7919 + 17);
    const pick = (lo: number, hi: number) => lo + (hi - lo) * rand();
    strand = {
      offset: pick(-1, 1),
      a: [pick(0.5, 1), pick(0.3, 0.7), pick(0.1, 0.4)],
      f: [pick(0.6, 1.4), pick(1.4, 2.6), pick(2.6, 4.2)],
      phase: [pick(0, TAU), pick(0, TAU), pick(0, TAU)],
      speed: [pick(0.2, 0.6), pick(0.3, 0.8), pick(0.4, 1)],
      tone: rand(),
    };
    cache.set(index, strand);
  }
  return strand;
}


export function band(height: number) {
  return { top: height * 0.17, bottom: height * 0.62 };
}


export function orderedY(index: number, count: number, height: number) {
  const { top, bottom } = band(height);
  return top + ((bottom - top) * index) / Math.max(1, count - 1);
}


export function strandY(index: number, x: number, field: Field): number {
  const { width, height, combX, count, order, snag, time, pointer } = field;
  const s = strandOf(index);
  const { top, bottom } = band(height);
  const mid = (top + bottom) / 2;
  const u = x / width;


  const tangle = clamp01(1 - order * 0.72 + snag * 0.6);
  const wave =
    s.a[0] * Math.sin(u * s.f[0] * TAU + s.phase[0] + time * s.speed[0]) +
    s.a[1] * Math.sin(u * s.f[1] * TAU + s.phase[1] - time * s.speed[1]) +
    s.a[2] * Math.sin(u * s.f[2] * TAU + s.phase[2] + time * s.speed[2]);
  const loose = mid + s.offset * height * 0.2 + wave * height * 0.1 * tangle;


  const target = orderedY(index, count, height);
  const funnel = smooth(combX - width * 0.3, combX - 2, x);
  let y = loose + (target - loose) * funnel;


  const after = smooth(combX, combX + width * 0.12, x);
  y += after * (1 - order) * 5 * Math.sin(u * 9 + s.phase[1] + time * 0.7 * s.speed[1]);


  if (pointer) {
    const dx = x - pointer.x;
    const dy = y - pointer.y;
    const reach = 130;
    const d2 = dx * dx + dy * dy;
    if (d2 < reach * reach * 4) {
      const push = Math.exp(-d2 / (reach * reach)) * 20 * (1 - after);
      y += (dy >= 0 ? 1 : -1) * push;
    }
  }
  return y;
}


export function strandPoints(index: number, field: Field, samples: number, reveal = 1): number[] {
  const out: number[] = [];
  const last = Math.max(1, Math.round(samples * clamp01(reveal)));
  for (let k = 0; k <= last; k += 1) {
    const x = (field.width * k) / samples;
    out.push(x, strandY(index, x, field));
  }
  return out;
}


export const ORDER_BY_STAGE = [0.1, 0.42, 0.74, 1] as const;
