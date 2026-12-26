/* SHUZI-PATCH













 */

type Args = readonly unknown[];

const matchers: Array<(args: Args) => boolean> = [
  ([message]) =>
    typeof message === "string" &&
    message.startsWith("forwardRef render functions accept exactly two parameters"),
  ([message, prop]) =>
    typeof message === "string" &&
    message.startsWith("React does not recognize the `%s` prop on a DOM element") &&
    (prop === "isInDashboard" || prop === "$shouldExpand" || prop === "transparentActiveItem"),
  ([message, prop]) =>
    typeof message === "string" &&
    message.startsWith("Invalid attribute name:") &&
    prop === "$shouldExpand",
  ([message, prop]) =>
    typeof message === "string" &&
    message.startsWith("Unsupported style property %s") &&
    prop === '&[data-disabled="true"]',
  ([message]) => message === "State lightdash-muted-series not exists.",
];

export const isKnownUpstreamWarning = (args: Args): boolean => matchers.some((m) => m(args));

const INSTALLED = Symbol.for("shuzi.upstreamWarningFilter");



export function installUpstreamWarningFilter(target: Console = console): void {
  if (process.env.NODE_ENV === "production") return;
  const holder = target as Console & { [INSTALLED]?: true };
  if (holder[INSTALLED]) return;
  holder[INSTALLED] = true;
  const original = target.error.bind(target);
  target.error = (...args: unknown[]) => {
    if (isKnownUpstreamWarning(args)) return;
    original(...args);
  };
}
