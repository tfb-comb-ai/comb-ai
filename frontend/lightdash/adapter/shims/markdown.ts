/* SHUZI-PATCH





 */
import type { Element, Root, RootContent } from "hast";
import rehypeSanitize, { defaultSchema, type Options } from "rehype-sanitize";
import type { PluggableList } from "unified";


const ABSOLUTE = /^\s*(?:[a-z][a-z\d+.-]*:|\/\/)/i;
const LOADS = ["src", "srcSet", "poster"];

function stripExternalLoads() {
  const walk = (node: Root | RootContent) => {
    if (node.type === "element") {
      const props = (node as Element).properties;
      for (const key of LOADS) {
        const value = props[key];
        const text = Array.isArray(value) ? value.join(" ") : String(value ?? "");
        if (value !== undefined && (key === "srcSet" || ABSOLUTE.test(text))) delete props[key];
      }
      if (typeof props.style === "string" && /url\s*\(|image-set|@import/i.test(props.style))
        delete props.style;
    }
    if ("children" in node) node.children.forEach(walk);
  };
  return (tree: Root) => walk(tree);
}


export const sanitizeMarkdown = (schema: Options = defaultSchema): PluggableList => [
  [rehypeSanitize, schema],
  stripExternalLoads,
];
