import week from "./comb-week.json";






const ART = [
  ["#81CBBF", "#FCF1CE", "#FFDC8F", "#388777"],
  ["#579AD9", "#E6F8FF", "#B2E5EE", "#225F99"],
  ["#9C89E1", "#F9EDFF", "#D4C9FA", "#6655A4"],
  ["#97C875", "#FDF5C5", "#EEEF9D", "#49754D"],
  ["#F08E8A", "#FFEABC", "#FFB75A", "#B75A43"],
  ["#39ADD7", "#D5F8FF", "#FFE064", "#007D9A"],
  ["#CEB2CC", "#FAE2DF", "#FFE6B9", "#947288"],
] as const;

const rgb = (h: string) =>
  h
    .slice(1)
    .match(/../g)!
    .map((x) => parseInt(x, 16));
const hex = (a: number[]) =>
  "#" + a.map((x) => Math.round(x).toString(16).padStart(2, "0")).join("");
const mix = (x: string, y: string, p: number) => {
  const b = rgb(y);
  return hex(rgb(x).map((n, k) => n * (1 - p) + b[k]! * p));
};


export function drawLight(canvas: HTMLCanvasElement, j: number, dark: boolean) {
  const dims = canvas.getBoundingClientRect();
  const w = (canvas.width = Math.max(120, Math.round(dims.width * 1.6)));
  const h = (canvas.height = Math.max(120, Math.round(dims.height * 1.6)));
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const [sky, haze, gold, hill] = ART[j]!;
  const [a, b, c, e] = week[j]!.colors as [string, string, string, string];
  let state = 9013 + j;
  const rand = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  const X = [0.42, 0.66, 0.54, 0.35, 0.57, 0.68, 0.39][j]! * w;
  const Y = [0.47, 0.32, 0.36, 0.3, 0.45, 0.26, 0.47][j]! * h;
  const R = Math.min(w, h) * [0.15, 0.115, 0.14, 0.135, 0.195, 0.154, 0.13][j]!;
  const ramp = (g: CanvasGradient, stops: [number, string][]) => {
    stops.forEach(([x, k]) => g.addColorStop(x, k));
    return g;
  };
  const vertical = (stops: [number, string][]) => ramp(ctx.createLinearGradient(0, 0, 0, h), stops);
  const fill = (k: CanvasGradient) => {
    ctx.fillStyle = k;
    ctx.fillRect(0, 0, w, h);
  };
  fill(
    vertical([
      [0, dark ? mix("#0B1021", hill, 0.26) : sky],
      [0.38, dark ? mix("#152439", sky, 0.37) : mix(sky, haze, 0.7)],
      [0.61, dark ? mix(hill, haze, 0.22) : haze],
      [1, hill],
    ]),
  );
  fill(
    ramp(ctx.createRadialGradient(X, Y, 0, X, Y, Math.max(w, h) * 0.64), [
      [0, gold + (dark ? "77" : "fb")],
      [0.32, gold + (dark ? "44" : "95")],
      [1, sky + "00"],
    ]),
  );
  if (dark)
    for (let n = 0; n < 65; n++) {
      ctx.fillStyle = `rgba(255,255,255,${0.22 + rand() * 0.65})`;
      ctx.beginPath();
      ctx.arc(rand() * w, rand() * 0.45 * h, 0.35 + rand() * 0.8, 0, 7);
      ctx.fill();
    }
  ctx.fillStyle = dark ? "#FFFAEB" : j === 5 ? "#FFE26C" : j === 4 ? "#FFEDAA" : "#FFFEEE";
  ctx.beginPath();
  ctx.arc(X, Y, R, 0, 7);
  ctx.fill();
  if (!dark)
    for (let n = 0; n < 44; n++) {
      const q = rand() * h * 0.53;
      ctx.fillStyle = `rgba(255,254,238,${rand() * 0.094})`;
      ctx.fillRect(rand() * w * 0.95, q, w * (0.05 + rand() * 0.55), 0.5 + rand() * 1.4);
    }
  const range = (x: number, k: number) => {
    const u = x / w + j;
    return (
      h *
      (0.535 +
        k * 0.076 +
        Math.sin(3.63 * u + k * 2.8) * 0.077 +
        Math.sin(8.7 * u + 1.1 * k) * 0.025 +
        Math.sin(20 * u + 5.94 * k) * 0.008 +
        Math.cos(42 * u + 2 * k) * 0.003 +
        (rand() - 0.5) * 0.004)
    );
  };
  for (let k = 0; k < 4; k++) {
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w; x++) ctx.lineTo(x, range(x, k));
    ctx.lineTo(w, h);
    ctx.closePath();
    const fog = dark ? mix("#0D1321", hill, 0.62) : haze;
    const shade = dark ? mix("#070F1C", hill, 0.27) : hill;
    ctx.fillStyle = vertical([
      [0, fog],
      [0.43 + k * 0.08, mix(fog, shade, 0.23 + k * 0.208)],
      [0.66 + k * 0.08, mix(fog, shade, 0.02 + k * 0.176)],
      [1, shade],
    ]);
    ctx.fill();
  }
  const water = 0.718 * h;
  const base = dark ? mix("#071325", hill, 0.4) : mix(hill, [b, e, a, b, a, e, b][j]!, 0.32);
  ctx.fillStyle = vertical([
    [0, haze],
    [0.717, dark ? mix(sky, hill, 0.3) : mix(haze, [a, e, e, b, c, a, b][j]!, 0.36)],
    [0.82, dark ? mix(base, sky, 0.14) : mix(base, haze, 0.39)],
    [1, base],
  ]);
  ctx.fillRect(0, water, w, h);
  for (let n = 0; n < w * 1.9; n++) {
    const y = rand();
    const p = (rand() + rand() + rand() - 1.5) * (0.085 + y * 0.32);
    ctx.fillStyle =
      (dark ? "rgba(235,231,255," : "rgba(255,254,222,") + rand() * (1 - y) * 0.57 + ")";
    ctx.fillRect(
      X + p * w,
      water + y * (h - water),
      rand() * (0.09 + 0.06 * y) * w,
      0.5 + rand() * 0.85,
    );
  }
  for (let n = 0; n < w * 0.66; n++) {
    ctx.fillStyle = `rgba(255,255,255,${rand() * 0.27})`;
    ctx.fillRect(rand() * w, water + rand() * (h - water), rand() * w * 0.2, 0.6 + rand() * 0.6);
  }
  for (let k = 0; k < 2; k++) {
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w; x++) {
      const u = x / w + j;
      const y =
        h *
        (0.979 +
          0.114 * Math.sin(2.8 * u + k * 2.1) +
          0.057 * Math.cos(6.24 * u + k * 4) +
          0.009 * Math.sin(19.5 * u) +
          rand() * 0.007);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(w, h);
    ctx.fillStyle = dark
      ? mix("#090D16", base, 0.42 - k * 0.3)
      : mix(hill, "#071C34", 0.08 + k * 0.2);
    ctx.fill();
  }
  const img = ctx.getImageData(0, 0, w, h);
  for (let n = 0; n < img.data.length; n += 4) {
    const v = (rand() + rand() - 1) * 14;
    for (let q = 0; q < 3; q++) img.data[n + q]! += v;
  }
  ctx.putImageData(img, 0, 0);
}
