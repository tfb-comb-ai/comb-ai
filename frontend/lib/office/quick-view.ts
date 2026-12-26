import { strFromU8, strToU8, unzip, unzipSync, zip, zipSync, type Unzipped } from "fflate";
















export const QUICK_MIN_BYTES = 1024 * 1024;
export const QUICK_MIN_FORMULAS = 10_000;

const SHEET = /^xl\/worksheets\/sheet[^/]*\.xml$/;

const FORMULA = /<f\b[^>]*\/>|<f\b[^>]*>[\s\S]*?<\/f>/g;


function stripSheet(files: Unzipped, name: string): number {
  let count = 0;
  const xml = strFromU8(files[name]!).replace(FORMULA, () => {
    count++;
    return "";
  });
  files[name] = strToU8(xml);
  return count;
}


export function stripFormulas(bytes: Uint8Array, min = QUICK_MIN_FORMULAS): Uint8Array | null {
  const files = unzipSync(bytes);
  let count = 0;
  for (const name of Object.keys(files)) if (SHEET.test(name)) count += stripSheet(files, name);
  return count < min ? null : zipSync(files, { level: 0 });
}


export async function quickView(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (bytes.byteLength < QUICK_MIN_BYTES) return null;
  try {
    const files = await new Promise<Unzipped>((resolve, reject) =>
      unzip(bytes.slice(), (error, out) => (error ? reject(error) : resolve(out))),
    );
    let count = 0;
    for (const name of Object.keys(files)) {
      if (!SHEET.test(name)) continue;
      count += stripSheet(files, name);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    if (count < QUICK_MIN_FORMULAS) return null;
    return await new Promise<Uint8Array>((resolve, reject) =>
      zip(files, { level: 0 }, (error, out) => (error ? reject(error) : resolve(out))),
    );
  } catch {
    return null;
  }
}
