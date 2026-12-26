




export type Frequency =
  | { kind: "daily"; hour: number; minute: number }
  | { kind: "weekly"; weekday: number; hour: number; minute: number }
  | { kind: "monthly"; day: number; hour: number; minute: number }
  | { kind: "hours"; every: number; minute: number }
  | { kind: "custom"; cron: string };

const NUM = /^\d+$/;

function int(text: string, low: number, high: number): number | null {
  if (!NUM.test(text)) return null;
  const n = Number(text);
  return n >= low && n <= high ? n : null;
}

export function toCron(f: Frequency): string {
  switch (f.kind) {
    case "daily":
      return `${f.minute} ${f.hour} * * *`;
    case "weekly":
      return `${f.minute} ${f.hour} * * ${f.weekday}`;
    case "monthly":
      return `${f.minute} ${f.hour} ${f.day} * *`;
    case "hours":
      return f.every === 1 ? `${f.minute} * * * *` : `${f.minute} */${f.every} * * *`;
    case "custom":
      return f.cron.trim();
  }
}

export function fromCron(cron: string): Frequency {
  const parts = cron.trim().split(/\s+/);
  const custom: Frequency = { kind: "custom", cron: cron.trim() };
  if (parts.length !== 5) return custom;
  const [mi, ho, dom, mon, dow] = parts;
  const minute = int(mi, 0, 59);
  if (minute === null || mon !== "*") return custom;
  if (dom === "*" && dow === "*") {
    if (ho === "*") return { kind: "hours", every: 1, minute };
    const step = /^\*\/(\d+)$/.exec(ho);
    if (step) {
      const every = int(step[1], 1, 23);
      return every === null ? custom : { kind: "hours", every, minute };
    }
  }
  const hour = int(ho, 0, 23);
  if (hour === null) return custom;
  if (dom === "*" && dow === "*") return { kind: "daily", hour, minute };
  if (dom === "*") {
    const weekday = int(dow, 0, 7);
    return weekday === null ? custom : { kind: "weekly", weekday: weekday % 7, hour, minute };
  }
  if (dow === "*") {
    const day = int(dom, 1, 31);
    return day === null ? custom : { kind: "monthly", day, hour, minute };
  }
  return custom;
}

export const pad = (n: number) => String(n).padStart(2, "0");
