




export type CodeBlock = { lang: string; code: string };
type Open = (block: CodeBlock) => boolean;

const stack: Open[] = [];

export function registerCodeTab(open: Open): () => void {
  stack.push(open);
  return () => {
    const at = stack.lastIndexOf(open);
    if (at >= 0) stack.splice(at, 1);
  };
}

export const openCodeTab = (block: CodeBlock): boolean => stack.length > 0 && stack.at(-1)!(block);


const blocks = new Map<string, CodeBlock>();
const MAX_BLOCKS = 20;

export function stashCodeBlock(block: CodeBlock): string {
  const id = Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
  blocks.set(id, block);
  while (blocks.size > MAX_BLOCKS) blocks.delete(blocks.keys().next().value!);
  return id;
}

export const codeBlockOf = (id: string): CodeBlock | undefined => blocks.get(id);
