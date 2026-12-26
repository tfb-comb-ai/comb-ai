
export type AskInput = {
  question: string;
  options: string[];
  multiple: boolean;
  allowOther: boolean;

  recommended: number | null;
};


export function askInput(input: unknown): AskInput | null {
  const raw = (input ?? {}) as Record<string, unknown>;
  const options = Array.isArray(raw.options)
    ? raw.options.filter((o): o is string => typeof o === "string")
    : [];
  if (typeof raw.question !== "string" || !raw.question.trim() || options.length < 2) return null;
  return {
    question: raw.question,
    options,
    multiple: raw.multiple === true,
    allowOther: raw.allow_other !== false,

    recommended:
      Number.isInteger(raw.recommended) &&
      (raw.recommended as number) >= 1 &&
      (raw.recommended as number) <= options.length
        ? (raw.recommended as number) - 1
        : null,
  };
}


export function askAnswerText(question: string, picked: string[], other: string): string | null {
  const answers = [...picked, other.trim()].filter(Boolean);
  return answers.length ? `${question} → ${answers.join("、")}` : null;
}
