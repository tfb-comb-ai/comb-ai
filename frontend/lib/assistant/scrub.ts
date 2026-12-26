/**
 * 编辑面板里数字框的调值规则：纯函数，控件和单测共用。
 *
 * - 按键照 Chrome DevTools（Webstudio 也是这一套）：↑ / ↓ 一步，Shift ×10，Alt ×0.1，PageUp / PageDown ×10；
 * - 拖动调值和按步长取整改编自 GrapesJS（BSD-3-Clause，Copyright (c) 2017-current, Artur Arseniev）
 *   `packages/core/src/domain_abstract/ui/InputNumber.ts` 的 `moveIncrement` / `normalizeValue`：
 *   位移 × 步长、结果按步长的小数位取整（不然 0.1 + 0.2 显示成 0.30000000000000004）。
 *   GrapesJS 是竖着拖输入框，我们改成在标签上横着拖（标签本来空着，Figma / Webstudio 的习惯），每 2 像素一步。
 */

export type StepBounds = { min?: number; max?: number; step?: number };


export function stepFor(
  event: { shiftKey?: boolean; altKey?: boolean; key?: string },
  step = 1,
): number {
  if (event.key === "PageUp" || event.key === "PageDown") return step * 10;
  if (event.shiftKey) return step * 10;
  if (event.altKey) return step / 10;
  return step;
}

const decimals = (n: number) => {
  const text = String(n);
  if (text.includes("e-")) return Number(text.split("e-")[1]);
  return text.split(".")[1]?.length ?? 0;
};


export function normalize(value: number, bounds: StepBounds, delta = bounds.step ?? 1): number {
  if (!Number.isFinite(value)) return bounds.min ?? 0;
  let next = value;
  if (bounds.min !== undefined) next = Math.max(bounds.min, next);
  if (bounds.max !== undefined) next = Math.min(bounds.max, next);
  const places = Math.max(decimals(bounds.step ?? 1), decimals(Math.abs(delta)));
  return Number(next.toFixed(Math.min(places, 6)));
}




export function leadingNumber(text: string): number | null {
  const match = /-?\d+(?:\.\d+)?/.exec(text.trim());
  return match ? Number(match[0]) : null;
}


export function keyStep(
  text: string,
  event: { key: string; shiftKey?: boolean; altKey?: boolean },
  bounds: StepBounds,
): number | null {
  const sign =
    event.key === "ArrowUp" || event.key === "PageUp"
      ? 1
      : event.key === "ArrowDown" || event.key === "PageDown"
        ? -1
        : 0;
  if (!sign) return null;
  const current = leadingNumber(text) ?? bounds.min ?? 0;
  const delta = stepFor(event, bounds.step ?? 1);
  return normalize(current + sign * delta, bounds, delta);
}


export const DRAG_PX_PER_STEP = 2;


export function dragStep(
  start: number,
  dx: number,
  event: { shiftKey?: boolean; altKey?: boolean },
  bounds: StepBounds,
): number {
  const delta = stepFor(event, bounds.step ?? 1);
  const steps = Math.trunc(dx / DRAG_PX_PER_STEP);
  return normalize(start + steps * delta, bounds, delta);
}
