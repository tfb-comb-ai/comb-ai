





export type Box = { x: number; y: number; width: number; height: number };
export type Side = "left" | "right" | "top" | "bottom";


function intersection(from: Box, to: Box): { x: number; y: number } {
  const w = from.width / 2;
  const h = from.height / 2;
  const cx = from.x + w;
  const cy = from.y + h;
  const tx = to.x + to.width / 2;
  const ty = to.y + to.height / 2;
  const xx = (tx - cx) / (2 * w) - (ty - cy) / (2 * h);
  const yy = (tx - cx) / (2 * w) + (ty - cy) / (2 * h);
  const a = 1 / (Math.abs(xx) + Math.abs(yy) || 1);
  return { x: w * (a * xx + a * yy) + cx, y: h * (-a * xx + a * yy) + cy };
}

function side(box: Box, point: { x: number; y: number }): Side {
  const px = Math.round(point.x);
  const py = Math.round(point.y);
  if (px <= Math.round(box.x) + 1) return "left";
  if (px >= Math.round(box.x + box.width) - 1) return "right";
  if (py <= Math.round(box.y) + 1) return "top";
  return "bottom";
}


export function floatingEdge(source: Box, target: Box, offset = 0) {
  const s = intersection(source, target);
  const t = intersection(target, source);
  const sourcePosition = side(source, s);
  const targetPosition = side(target, t);

  const horizontal = sourcePosition === "left" || sourcePosition === "right";
  const dx = horizontal ? 0 : offset;
  const dy = horizontal ? offset : 0;
  return {
    sx: s.x + dx,
    sy: s.y + dy,
    tx: t.x + dx,
    ty: t.y + dy,
    sourcePosition,
    targetPosition,
  };
}
