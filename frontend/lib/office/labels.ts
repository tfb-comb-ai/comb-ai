import { ot } from "./text";


export function lossyLabel(feature: string): string {
  const labels: Record<string, () => string> = {
    vba: ot.lossyVba,
    smartart: ot.lossySmartart,
    embedded: ot.lossyEmbedded,
    ole: ot.lossyOle,
    activex: ot.lossyActivex,
    ink: ot.lossyInk,
    "drawing-group": ot.lossyDrawing,
    revisions: ot.lossyRevisions,
    unchecked: ot.lossyUnchecked,
  };
  return labels[feature]?.() ?? feature;
}
