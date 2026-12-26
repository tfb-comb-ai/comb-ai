










export function sumDecimalStrings(values: unknown[]): string {
  const parsed = parseDecimalStrings(values);
  if (parsed.length === 0) return "0";

  const scale = Math.max(0, ...parsed.map((v) => v.split(".")[1]?.length ?? 0));
  const total = parsed.reduce((acc, v) => acc + toFixedPoint(v, scale), 0n);

  return fromFixedPoint(total, scale);
}




export function decimalCompare(a: unknown, b: unknown): number {
  const [validA] = parseDecimalStrings([a]);
  const [validB] = parseDecimalStrings([b]);
  const strA = validA ?? "0";
  const strB = validB ?? "0";

  const scale = Math.max(strA.split(".")[1]?.length ?? 0, strB.split(".")[1]?.length ?? 0);
  const fixedA = toFixedPoint(strA, scale);
  const fixedB = toFixedPoint(strB, scale);
  return fixedA < fixedB ? -1 : fixedA > fixedB ? 1 : 0;
}

function parseDecimalStrings(values: unknown[]): string[] {
  return values
    .map((v) => (v === null || v === undefined ? null : String(v).trim()))
    .filter((v): v is string => v !== null && /^[+-]?\d+(\.\d+)?$/.test(v));
}

function toFixedPoint(value: string, scale: number): bigint {
  const negative = value.startsWith("-");
  const unsigned = value.replace(/^[+-]/, "");
  const [intPart, fracPart = ""] = unsigned.split(".");
  const paddedFrac = fracPart.padEnd(scale, "0");
  const magnitude = BigInt(intPart + paddedFrac || "0");
  return negative ? -magnitude : magnitude;
}

function fromFixedPoint(total: bigint, scale: number): string {
  const negative = total < 0n;
  const digits = (negative ? -total : total).toString().padStart(scale + 1, "0");
  const intPart = scale > 0 ? digits.slice(0, -scale) : digits;
  const fracPart = scale > 0 ? digits.slice(-scale).replace(/0+$/, "") : "";
  const body = fracPart ? `${intPart}.${fracPart}` : intPart;

  return negative && !/^0(\.0*)?$/.test(body) ? `-${body}` : body;
}
