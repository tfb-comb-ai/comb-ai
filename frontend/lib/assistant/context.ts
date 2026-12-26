
export function usagePercent(used: number, window: number | null): number | null {
  if (!window || window <= 0) return null;
  return Math.min(100, Math.round((used / window) * 100));
}
