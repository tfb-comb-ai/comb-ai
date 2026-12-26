import { toast } from "sonner";

import { t } from "./text";


export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    toast.error(t.copyFailed());
    return false;
  }
}
