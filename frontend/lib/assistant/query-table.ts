type Cell = unknown;

const decimalParts = (value: string) => {
  const match = value.trim().match(/^(-?)(\d+)(?:\.(\d+))?$/);
  if (!match) return null;
  return {
    negative: match[1] === "-",
    integer: match[2]!.replace(/^0+(?=\d)/, ""),
    fraction: (match[3] ?? "").replace(/0+$/, ""),
  };
};


export const compareDecimalStrings = (left: string, right: string): number | null => {
  const a = decimalParts(left);
  const b = decimalParts(right);
  if (!a || !b) return null;
  if (a.negative !== b.negative) return a.negative ? -1 : 1;
  const sign = a.negative ? -1 : 1;
  if (a.integer.length !== b.integer.length)
    return sign * (a.integer.length < b.integer.length ? -1 : 1);
  if (a.integer !== b.integer) return sign * (a.integer < b.integer ? -1 : 1);
  const width = Math.max(a.fraction.length, b.fraction.length);
  const af = a.fraction.padEnd(width, "0");
  const bf = b.fraction.padEnd(width, "0");
  return af === bf ? 0 : sign * (af < bf ? -1 : 1);
};


export function sortQueryRows(
  rows: Cell[][],
  columnIndex: number,
  type: string,
  locale: string,
  direction: "asc" | "desc",
): Cell[][] {
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const left = a.row[columnIndex];
      const right = b.row[columnIndex];
      let comparison: number;
      const leftEmpty = left == null || left === "";
      const rightEmpty = right == null || right === "";
      if (leftEmpty || rightEmpty) {

        if (leftEmpty && rightEmpty) comparison = 0;
        else return leftEmpty ? 1 : -1;
      } else if (["decimal", "integer", "float"].includes(type))
        comparison =
          compareDecimalStrings(String(left), String(right)) ??
          collator.compare(String(left), String(right));
      else comparison = collator.compare(String(left), String(right));
      return comparison === 0 ? a.index - b.index : direction === "asc" ? comparison : -comparison;
    })
    .map(({ row }) => row);
}
