





export type ZoomWindow =
  | { start: number; end: number }
  | {
      startValue: number;
      endValue: number;
      zoomLock: true;
      minValueSpan: number;
      maxValueSpan: number;
    };

export function zoomWindow(
  axisType: string | undefined,
  startIndex: number,
  endIndex: number,
  lastIndex: number,
  span: number,
): ZoomWindow {
  if (axisType === "category" || axisType === undefined) {
    return {
      startValue: startIndex,
      endValue: endIndex,
      zoomLock: true,
      minValueSpan: span,
      maxValueSpan: span,
    };
  }
  const pct = (i: number) =>
    lastIndex > 0 ? Math.min(100, Math.max(0, (i / lastIndex) * 100)) : 100;
  return { start: pct(startIndex), end: pct(endIndex) };
}
