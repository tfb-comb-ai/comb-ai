
export function onSchemeChange(callback: () => void): () => void {
  const html = document.documentElement;
  const observer = new MutationObserver((records) => {
    if (records.some((r) => html.getAttribute(r.attributeName!) !== r.oldValue)) callback();
  });
  observer.observe(html, {
    attributes: true,
    attributeFilter: ["data-scheme"],
    attributeOldValue: true,
  });
  return () => observer.disconnect();
}
