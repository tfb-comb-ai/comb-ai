








export const inOpaqueSandbox = (windowOrigin: string, selfOrigin: string): boolean =>
  windowOrigin === "null" && selfOrigin === "null";
