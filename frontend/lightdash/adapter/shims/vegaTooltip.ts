/* SHUZI-PATCH


 */
const text = (value: unknown) => {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
};

export function formatTooltipWithoutImages(
  value: unknown,
  valueToHtml: (value: unknown) => string,
): string {
  if (Array.isArray(value)) return `[${value.map((v) => valueToHtml(text(v))).join(", ")}]`;
  if (value && typeof value === "object") {
    const { title, image: _image, ...rest } = value as Record<string, unknown>;
    let html = title ? `<h2>${valueToHtml(title)}</h2>` : "";
    const keys = Object.keys(rest).filter((key) => rest[key] !== undefined);
    if (keys.length)
      html += `<table>${keys
        .map((key) => {
          const cell = typeof rest[key] === "object" ? text(rest[key]) : rest[key];
          return `<tr><td class="key">${valueToHtml(key)}</td><td class="value">${valueToHtml(cell)}</td></tr>`;
        })
        .join("")}</table>`;
    return html;
  }
  return valueToHtml(value);
}
