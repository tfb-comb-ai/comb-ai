






const BRANDS: [RegExp, string, boolean?][] = [
  [/deepseek/, "deepseek-color"],
  [/qwen|tongyi|通义|千问/, "qwen-color"],
  [/glm|zhipu|智谱/, "zhipu-color"],
  [/hunyuan|混元/, "hunyuan-color"],
  [/minimax|abab/, "minimax-color"],
  [/kimi/, "kimi-color"],
  [/moonshot|月之暗面/, "moonshot", true],
  [/doubao|豆包/, "doubao-color"],
  [/ernie|wenxin|文心/, "wenxin-color"],
  [/spark|星火|讯飞/, "spark-color"],
  [/\byi-|lingyi|零一/, "yi-color"],
  [/step-|stepfun|阶跃/, "stepfun-color"],
  [/baichuan|百川/, "baichuan-color"],
  [/sensenova|sensechat|日日新|商汤/, "sensenova-color"],
  [/internlm|书生/, "internlm-color"],
  [/claude|anthropic/, "claude-color"],
  [/gemini|gemma/, "gemini-color"],
  [/grok|\bxai\b/, "grok", true],
  [/llama|\bmeta\b/, "meta-color"],
  [/mistral|mixtral|codestral/, "mistral-color"],
  [/command-r|cohere/, "cohere-color"],
  [/gpt|openai|chatgpt|\bo[134](-|$)/, "openai", true],
  [/ollama/, "ollama", true],
];

export type ModelBrand = { src: string; mono: boolean };

const find = (text: string): ModelBrand | null => {
  const lower = text.toLowerCase();
  const hit = BRANDS.find(([pattern]) => pattern.test(lower));
  return hit ? { src: `/model-icons/${hit[1]}.svg`, mono: hit[2] === true } : null;
};

export function modelBrand(model: { label: string; provider?: string | null }): ModelBrand | null {
  return find(model.label) ?? (model.provider ? find(model.provider) : null);
}





export function shortModelName(label: string): string {
  const base = label.trim().split("/").pop() ?? label;
  const short = base
    .replace(/:latest$/i, "")
    .replace(/[-_@]?(20\d{2}-?\d{2}-?\d{2})$/, "")
    .trim();
  return short || label;
}
