"use client";
import { useEffect, useRef } from "react";

import { ORDER_BY_STAGE, band, orderedY, strandPoints, type Field } from "@/lib/comb-field";

type RGB = [number, number, number];
type Palette = { accent: RGB; second: RGB; third: RGB };

const WHITE: RGB = [226, 232, 255];
const luminance = ([r, g, b]: RGB) => {
  const lin = [r, g, b].map((v) => {
    v /= 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
};

const lift = (c: RGB): RGB => {
  let out = c;
  for (let step = 0; step < 6 && luminance(out) < 0.42; step += 1)
    out = out.map((v) => Math.round(v + (255 - v) * 0.18)) as RGB;
  return out;
};








export function CombArt({
  stage,
  snag,
  className,
}: {
  stage: 0 | 1 | 2 | 3;
  snag: number;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const live = useRef({ stage, snag, redraw: () => {}, kick: () => {} });

  useEffect(() => {
    live.current.stage = stage;
    live.current.redraw();
  }, [stage]);
  useEffect(() => {
    if (snag > live.current.snag) live.current.kick();
    live.current.snag = snag;
  }, [snag]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const host = canvas?.parentElement;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !host || !ctx) return;

    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const probe = document.createElement("span");
    probe.setAttribute("aria-hidden", "true");
    probe.style.cssText = "position:absolute;width:0;height:0;overflow:hidden;visibility:hidden";
    host.appendChild(probe);
    const pixel = document.createElement("canvas");
    pixel.width = pixel.height = 1;
    const pctx = pixel.getContext("2d", { willReadFrequently: true });

    const rgbOf = (css: string, fallback: RGB): RGB => {
      if (!pctx) return fallback;
      probe.style.color = "";
      probe.style.color = css;
      pctx.clearRect(0, 0, 1, 1);
      pctx.fillStyle = getComputedStyle(probe).color;
      pctx.fillRect(0, 0, 1, 1);
      const d = pctx.getImageData(0, 0, 1, 1).data;
      return d[3] === 0 ? fallback : [d[0], d[1], d[2]];
    };

    const readPalette = (): Palette => ({
      accent: lift(rgbOf("var(--login-accent)", [150, 130, 230])),
      second: lift(rgbOf("var(--login-accent-2)", [110, 170, 255])),
      third: lift(rgbOf("var(--login-accent-3)", [255, 150, 190])),
    });
    let palette = readPalette();

    let width = 0;
    let height = 0;
    const fit = () => {

      const dpr = Math.min(1.5, window.devicePixelRatio || 1);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    let order: number = ORDER_BY_STAGE[live.current.stage];
    let snagLevel = 0;
    let time = 0;
    let reveal = reduceMotion.matches ? 1 : 0;
    let celebrate = 0;
    let lastStage = live.current.stage;
    let pointer: { x: number; y: number } | null = null;
    let combShift = 0;

    const draw = () => {
      if (width < 8 || height < 8) return;
      ctx.clearRect(0, 0, width, height);
      const count = width < 560 ? 30 : 56;
      const field: Field = {
        width,
        height,
        combX: width * 0.56 + combShift,
        count,
        order,
        snag: snagLevel,
        time,
        pointer,
      };
      const samples = Math.round(Math.min(110, Math.max(40, width / 9)));
      const marked = Math.round(count * 0.42);
      const { top, bottom } = band(height);
      const eased = 1 - (1 - reveal) ** 3;

      if (pointer) {
        const glow = ctx.createRadialGradient(pointer.x, pointer.y, 0, pointer.x, pointer.y, 220);
        const [r, g, b] = palette.accent;
        glow.addColorStop(0, `rgba(${r},${g},${b},0.16)`);
        glow.addColorStop(1, `rgba(${r},${g},${b},0)`);
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, width, height);
      }


      ctx.globalCompositeOperation = "lighter";
      ctx.lineJoin = "round";
      for (let i = 0; i < count; i += 1) {
        const points = strandPoints(i, field, samples, eased);
        const isMarked = i === marked;
        const color = isMarked
          ? palette.accent
          : i % 9 === 4
            ? palette.second
            : i % 13 === 7
              ? palette.third
              : WHITE;
        const tone = ((i * 37) % 100) / 100;
        const alpha = isMarked ? 0.95 : color === WHITE ? 0.07 + tone * 0.1 : 0.26 + tone * 0.14;
        ctx.strokeStyle = `rgba(${color[0]},${color[1]},${color[2]},${alpha * (0.35 + 0.65 * eased)})`;
        ctx.lineWidth = isMarked ? 1.8 : 1;
        ctx.beginPath();
        for (let k = 0; k < points.length; k += 2) {
          if (k === 0) ctx.moveTo(points[k], points[k + 1]);
          else ctx.lineTo(points[k], points[k + 1]);
        }
        ctx.stroke();
      }
      ctx.globalCompositeOperation = "source-over";


      const cx = field.combX;
      ctx.strokeStyle = "rgba(255,255,255,0.16)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, top - 22);
      ctx.lineTo(cx, bottom + 22);
      ctx.stroke();
      ctx.strokeStyle = "rgba(255,255,255,0.3)";
      ctx.beginPath();
      for (let i = 0; i < count; i += 1) {
        const y = orderedY(i, count, height);
        const reach = i === marked ? 9 : 4;
        ctx.moveTo(cx - reach, y);
        ctx.lineTo(cx + reach, y);
      }
      ctx.stroke();


      const dotX = width * 0.9;
      const dotY = orderedY(marked, count, height);
      const [ar, ag, ab] = palette.accent;
      const ring = (time * 0.42) % 1;
      ctx.lineWidth = 1;
      ctx.strokeStyle = `rgba(${ar},${ag},${ab},${(1 - ring) * 0.5 * eased})`;
      ctx.beginPath();
      ctx.arc(dotX, dotY, 6 + ring * 22, 0, Math.PI * 2);
      ctx.stroke();
      if (celebrate > 0) {
        ctx.strokeStyle = `rgba(${ar},${ag},${ab},${celebrate * 0.8})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(dotX, dotY, 8 + (1 - celebrate) * 120, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.save();
      ctx.shadowColor = `rgba(${ar},${ag},${ab},0.9)`;
      ctx.shadowBlur = 16;
      ctx.fillStyle = `rgb(${ar},${ag},${ab})`;
      ctx.globalAlpha = eased;
      ctx.beginPath();
      ctx.arc(dotX, dotY, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      canvas.dataset.painted = "1";
    };

    let raf = 0;
    let last = performance.now();
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const target = ORDER_BY_STAGE[live.current.stage];
      order += (target - order) * (1 - Math.exp(-dt * 3.2));
      snagLevel = Math.max(0, snagLevel - dt * 1.3);
      reveal = Math.min(1, reveal + dt / 1.6);
      celebrate = Math.max(0, celebrate - dt * 1.4);
      time += dt * (live.current.stage === 3 ? 1.3 : 0.38);
      if (pointer)
        combShift += ((pointer.x / Math.max(1, width) - 0.5) * width * 0.06 - combShift) * 0.08;
      draw();
      raf = requestAnimationFrame(frame);
    };

    const staticDraw = () => {
      order = ORDER_BY_STAGE[live.current.stage];
      reveal = 1;
      draw();
    };
    live.current.redraw = () => {
      if (live.current.stage === 3 && lastStage !== 3) celebrate = 1;
      lastStage = live.current.stage;
      if (reduceMotion.matches) staticDraw();
    };
    live.current.kick = () => {
      snagLevel = 1;
      if (reduceMotion.matches) draw();
    };

    const start = () => {
      cancelAnimationFrame(raf);
      if (reduceMotion.matches) staticDraw();
      else {
        last = performance.now();
        raf = requestAnimationFrame(frame);
      }
    };

    const resize = new ResizeObserver(() => {
      fit();
      if (reduceMotion.matches) staticDraw();
    });
    resize.observe(canvas);
    const restyle = new MutationObserver(() => {
      palette = readPalette();
      if (reduceMotion.matches) staticDraw();
    });
    restyle.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme", "data-scheme", "data-preset", "data-comb-day"],
    });
    const move = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    const leave = () => {
      pointer = null;
    };
    host.addEventListener("pointermove", move, { passive: true });
    host.addEventListener("pointerleave", leave);
    reduceMotion.addEventListener("change", start);
    fit();
    start();

    return () => {
      cancelAnimationFrame(raf);
      resize.disconnect();
      restyle.disconnect();
      host.removeEventListener("pointermove", move);
      host.removeEventListener("pointerleave", leave);
      reduceMotion.removeEventListener("change", start);
      probe.remove();
      live.current.redraw = () => {};
      live.current.kick = () => {};
    };
  }, []);

  return <canvas ref={canvasRef} aria-hidden className={className} />;
}
