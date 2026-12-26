



import DOMPurify from "dompurify";

let configured = false;
function purifier() {
  if (!configured) {

    DOMPurify.addHook("afterSanitizeAttributes", (node) => {
      for (const name of ["href", "xlink:href"]) {
        const value = node.getAttribute?.(name);
        if (value && !/^(#|data:image\/)/i.test(value.trim())) node.removeAttribute(name);
      }
    });

    DOMPurify.addHook("uponSanitizeElement", (node, data) => {
      if (data.tagName === "style" && node.textContent)
        node.textContent = node.textContent
          .replace(/@import[^;]*;?/gi, "")
          .replace(/url\(\s*(['"]?)(?!#|data:)[^)]*\)/gi, "none");
    });
    configured = true;
  }
  return DOMPurify;
}

type Options = {

  allowStyle?: boolean;
};

export function sanitizeSvg(svg: string, options: Options = {}): string {
  if (!svg.trim()) return "";
  const clean = purifier().sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: options.allowStyle
      ? ["script", "foreignObject"]
      : ["script", "foreignObject", "style"],
    FORBID_ATTR: ["style"],
  });
  return /<svg[\s>]/i.test(clean) ? clean : "";
}


export function svgDataUrl(svg: string, options: Options = {}): string | null {
  const clean = sanitizeSvg(svg, options);
  return clean ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(clean)}` : null;
}
