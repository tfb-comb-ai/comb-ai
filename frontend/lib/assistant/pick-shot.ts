






export const SHOT_MAX_SIDE = 1600;
const KEY = "shuzi.pick.shot.v1";

export function readShotPref(): boolean {
  try {
    return localStorage.getItem(KEY) === "on";
  } catch {
    return false;
  }
}

export function saveShotPref(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {

  }
}


export function fitSize(width: number, height: number, max = SHOT_MAX_SIDE) {
  const scale = Math.min(1, max / Math.max(width, height, 1));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}


export const shotName = (title: string) =>
  `${(title.replace(/[^\p{L}\p{N}-]+/gu, "-").replace(/^-+|-+$/g, "") || "card").slice(0, 40)}.png`;


export async function shotFile(dataUrl: string, title: string): Promise<File | null> {
  try {
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    const size = fitSize(image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    canvas.getContext("2d")?.drawImage(image, 0, 0, size.width, size.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    return blob ? new File([blob], shotName(title), { type: "image/png" }) : null;
  } catch {
    return null;
  }
}
