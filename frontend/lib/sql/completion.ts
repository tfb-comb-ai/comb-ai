import type {
  Completion,
  CompletionContext,
  CompletionResult,
  CompletionSource,
} from "@codemirror/autocomplete";
import { analyzeRules, type CompletionPlan, type Suggestion } from "./context";
import { functionsOf, keywordsOf } from "./dialects";
import type { SqlSchemaProvider } from "./schema-provider";
import { identText, lexicalOptions, type SqlDialect } from "./source";

export interface CompletionDeps {
  provider: SqlSchemaProvider;
  dialect: SqlDialect;

  planner?: (sql: string, offset: number) => Promise<CompletionPlan | null>;




  metadataTimeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 1500;


function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("metadata timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export type SqlOptionKind = "database" | "table" | "view" | "column" | "function" | "keyword";


const BOOST_STEP = 20;


export async function buildOptions(
  plan: CompletionPlan,
  deps: CompletionDeps,
): Promise<Completion[]> {
  const { provider, dialect } = deps;
  const wait = deps.metadataTimeoutMs ?? DEFAULT_TIMEOUT_MS;
  const text = (name: string) => (plan.inQuote ? name : identText(dialect, name));
  const out: Completion[] = [];
  const total = plan.suggest.length;

  const add = async (suggestion: Suggestion, rank: number): Promise<void> => {
    const boost = (total - rank) * BOOST_STEP;
    switch (suggestion.type) {
      case "database":
        for (const d of await within(provider.databases(), wait))
          out.push({
            label: d.name,
            type: "namespace",
            detail: d.isDefault ? "default" : "",
            apply: `${text(d.name)}.`,
            boost: boost + (d.isDefault ? 5 : 0),
          });
        break;
      case "table": {
        const database = suggestion.database ?? provider.defaultDatabase();
        for (const t of await within(provider.tables(database), wait))
          out.push({
            label: t.name,
            type: t.kind === "view" ? "type" : "class",

            detail: [t.conflict ? "⚠" : "", t.kind === "view" ? "view" : "", t.comment]
              .filter(Boolean)
              .join(" · "),
            info: t.comment || undefined,
            apply: text(t.name),
            boost,
          });
        break;
      }
      case "column": {

        const seen = new Set<string>();
        const refs = suggestion.refs.filter((ref) => {
          const key = JSON.stringify([ref.database ?? provider.defaultDatabase(), ref.table]);
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        const multi = refs.length > 1;

        const perRef = await Promise.all(
          refs.map(async (ref) => {
            const database = ref.database ?? provider.defaultDatabase();


            try {
              const columns = await within(provider.columns(database, ref.table), wait);
              return columns.map((c): Completion => ({
                label: c.name,
                type: "property",

                detail: [multi ? ref.table : "", c.comment, c.type].filter(Boolean).join(" · "),
                info: c.comment || undefined,
                apply: text(c.name),
                boost,
              }));
            } catch {
              return [];
            }
          }),
        );
        for (const group of perRef) out.push(...group);
        break;
      }
      case "function":

        for (const f of functionsOf(dialect))
          out.push({ label: f, type: "function", apply: `${f}(`, boost });
        break;
      case "keyword": {


        const lower = /[a-z]/.test(plan.prefix) && !/[A-Z]/.test(plan.prefix);
        for (const k of keywordsOf(dialect)) {
          const word = lower ? k.toLowerCase() : k.toUpperCase();
          out.push({ label: word, type: "keyword", apply: word, boost });
        }
        break;
      }
    }
  };

  await Promise.all(
    plan.suggest.map((s, i) =>
      add(s, i).catch(() => {

      }),
    ),
  );




  const functionNames = new Set(
    out.filter((o) => o.type === "function").map((o) => o.label.toLowerCase()),
  );
  return out.filter((o) => o.type !== "keyword" || !functionNames.has(o.label.toLowerCase()));
}


const NUMBER_BEFORE = /(?:^|[^\w$\u0080-\uFFFF])\d+\.?$/;

export function sqlCompletionSource(deps: CompletionDeps): CompletionSource {
  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    const sql = context.state.doc.toString();
    const offset = context.pos;
    const options = lexicalOptions(deps.dialect);


    const { planner } = deps;
    const planned = planner
      ? await within(
          Promise.resolve().then(() => planner(sql, offset)),
          deps.metadataTimeoutMs ?? DEFAULT_TIMEOUT_MS,
        ).catch(() => null)
      : null;
    const plan = planned ?? analyzeRules(sql, offset, options);
    if (context.aborted || plan.suggest.length === 0) return null;



    const afterDot = sql[offset - 1] === "." && !NUMBER_BEFORE.test(sql.slice(0, offset));
    if (!context.explicit && !plan.prefix && !afterDot) return null;
    const result = await buildOptions(plan, deps);
    if (context.aborted || result.length === 0) return null;
    return {
      from: offset - plan.prefix.length,
      options: result,

      validFor: plan.inQuote ? /^[^`"\]\s.]*$/ : /^[\w$\u0080-\uFFFF]*$/,
    };
  };
}
