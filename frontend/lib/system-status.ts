
export interface DayStat {
  day: string;
  calls: number;
  errors: number;
}

export const formatDuration = (ms: number | null | undefined): string =>
  ms == null ? "—" : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;

export const errorRate = (calls: number, errors: number): string =>
  calls === 0 ? "—" : `${Math.round((errors / calls) * 1000) / 10}%`;


export function fillDays(rows: DayStat[], start: string, count: number): DayStat[] {
  const byDay = new Map(rows.map((r) => [r.day, r]));
  const base = Date.parse(`${start}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) => {
    const day = new Date(base + i * 86_400_000).toISOString().slice(0, 10);
    return byDay.get(day) ?? { day, calls: 0, errors: 0 };
  });
}


export function instanceLabel(url: string): string {
  try {
    const u = new URL(url);
    return u.host;
  } catch {
    return url;
  }
}


export const todayIn = (timeZone: string, at: Date = new Date()): string =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
