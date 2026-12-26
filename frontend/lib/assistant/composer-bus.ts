import type { ChatContextItem } from "@/lib/assistant.gen";
import { pinContext, releaseOnceContext } from "@/lib/assistant/context-registry";






type Insert = (items: ChatContextItem[], text?: string) => boolean;

const stack: Insert[] = [];

export function registerComposer(insert: Insert): () => void {
  stack.push(insert);
  return () => {
    const at = stack.lastIndexOf(insert);
    if (at >= 0) stack.splice(at, 1);
  };
}


export const addToComposer = (items: ChatContextItem[], text?: string): boolean =>
  stack.length > 0 && stack.at(-1)!(items, text);


type AddFiles = (files: File[]) => void;
const fileStack: AddFiles[] = [];

export function registerComposerFiles(add: AddFiles): () => void {
  fileStack.push(add);
  return () => {
    const at = fileStack.lastIndexOf(add);
    if (at >= 0) fileStack.splice(at, 1);
  };
}

export const addFilesToComposer = (files: File[]): boolean => {
  if (!fileStack.length) return false;
  fileStack.at(-1)!(files);
  return true;
};






type Send = (text: string) => boolean;
const sendStack: Send[] = [];
const RELEASE_AFTER_MS = 15_000;

export function registerSender(send: Send): () => void {
  sendStack.push(send);
  return () => {
    const at = sendStack.lastIndexOf(send);
    if (at >= 0) sendStack.splice(at, 1);
  };
}

export function sendToChat(text: string, items: ChatContextItem[] = []): boolean {
  const send = sendStack.at(-1);
  if (!send || !text.trim()) return false;
  for (const item of items) pinContext(item, { once: true });
  if (!send(text)) {
    releaseOnceContext();
    return false;
  }
  setTimeout(releaseOnceContext, RELEASE_AFTER_MS);
  return true;
}
