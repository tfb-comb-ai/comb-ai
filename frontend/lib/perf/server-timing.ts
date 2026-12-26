



export function parseServerTiming(header: string | null): Record<string, number> {
  const out: Record<string, number> = {};
  for (const part of (header ?? "").split(",")) {
    const [name, ...params] = part.split(";").map((s) => s.trim());
    const dur = params.find((p) => p.startsWith("dur="))?.slice(4);
    const ms = dur === undefined || dur === "" ? NaN : Number(dur);
    if (name && Number.isFinite(ms) && ms >= 0) out[name] = ms;
  }
  return out;
}
