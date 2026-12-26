import {
  insertCompletionText,
  snippetCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  type CompletionSource,
} from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";

import type { SqlSnippet } from "@/lib/semantic-measure-help";
import type { SqlReference } from "@/lib/semantic-members";








const IN_BRACE = /\{[\w. ]*/;
const WORD = /[A-Za-z_]\w*/;


export type ReferenceResult = CompletionResult & { exclusive?: boolean };

function option(ref: SqlReference, label: string): Completion {
  return {
    label,
    displayLabel: ref.label,
    detail: ref.detail,
    type: ref.type,

    boost: ref.type === "property" ? 1 : 0,


    apply: (view: EditorView, _completion: Completion, from: number, to: number) => {
      const end = view.state.sliceDoc(to, to + 1) === "}" ? to + 1 : to;
      view.dispatch(insertCompletionText(view.state, ref.apply, from, end));
    },
  };
}

export function referenceCompletionSource(references: SqlReference[], snippets: SqlSnippet[] = []) {
  return (context: CompletionContext): ReferenceResult | null => {
    const braced = references.length ? context.matchBefore(IN_BRACE) : null;
    if (braced)
      return {
        from: braced.from,

        options: references.map((ref) => option(ref, ref.match)),
        validFor: /^\{[\w. ]*$/,
        exclusive: true,
      };
    const word = context.matchBefore(WORD);
    if (!word && !context.explicit) return null;
    const options = [

      ...references.map((ref) => option(ref, ref.match.replace(/^\{|\}$/g, ""))),
      ...snippets.map((item) =>
        snippetCompletion(item.template, {


          label: item.label.toLowerCase(),
          displayLabel: item.label,
          detail: item.detail,
          info: item.info,
          type: "function",
          boost: 2,
        }),
      ),
    ];
    return options.length ? { from: word ? word.from : context.pos, options } : null;
  };
}


export function withReferences(
  own: (context: CompletionContext) => ReferenceResult | null,
  fallback: CompletionSource,
): CompletionSource {
  return async (context) => {
    const mine = own(context);
    if (mine?.exclusive) {
      const { exclusive: _exclusive, ...result } = mine;
      return result;
    }
    const other = await fallback(context);
    if (!mine) return other;
    if (!other) return mine;

    if (other.from !== mine.from) return other;
    const taken = new Set(mine.options.map((item) => item.label.toUpperCase()));

    const top = Math.max(0, ...other.options.map((item) => item.boost ?? 0));
    return {
      from: mine.from,
      options: [
        ...mine.options.map((item) => ({ ...item, boost: (item.boost ?? 0) + top + 1 })),
        ...other.options.filter((item) => !taken.has(item.label.toUpperCase())),
      ],
    };
  };
}
