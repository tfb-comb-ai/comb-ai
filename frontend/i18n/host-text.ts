import source from "./locales/zh-CN/host.json";
import { translate } from "./runtime";

const sourceKeys = new Map(Object.entries(source).map(([key, text]) => [text, key]));

export function translateHostText(text: string): string {
  const key = sourceKeys.get(text);
  return key ? translate(`host:${key}`) : text;
}
