/* SHUZI-SHIM

 */

const noop = (): undefined => undefined;

const QUERY_DEFAULTS: Record<string, unknown> = {
  data: undefined,
  error: null,
  isLoading: false,
  isInitialLoading: false,
  isFetching: false,
  isError: false,
  isSuccess: false,
  isIdle: true,
  status: "idle",
};




const CALLABLE = new Set([
  "refetch",
  "remove",
  "mutate",
  "mutateAsync",
  "reset",
  "fetchNextPage",
  "fetchPreviousPage",
]);





const ACTION = new RegExp(
  `^(?:(?:${[
    "trigger",
    "set",
    "toggle",
    "close",
    "handle",
    "on",
    "fetch",
    "load",
    "refresh",
    "reset",
    "clear",
    "start",
    "stop",
    "cancel",
    "submit",
    "mutate",
    "update",
    "create",
    "delete",
    "remove",
    "add",
    "dispatch",
    "select",
    "register",
    "unregister",
    "generate",
    "invalidate",
    "subscribe",
    "unsubscribe",
    "track",
    "send",
    "save",
    "apply",
    "copy",
    "download",
    "navigate",
    "run",
    "execute",
    "retry",
    "dismiss",
    "confirm",
    "request",
    "poll",
    "refetch",
    "change",
    "edit",
    "publish",
    "upload",
    "attach",
    "detach",
    "restore",
    "rename",
    "move",
    "duplicate",
    "export",
    "import",
    "share",
    "unshare",
    "pin",
    "unpin",
    "focus",
    "scroll",
  ].join("|")})(?:[A-Z]|$)|open[A-Z])`,
);

export function inertHook(): Record<string, unknown> {

  const target = Object.assign(() => undefined, QUERY_DEFAULTS);
  return new Proxy(target, {
    get(t, prop) {


      if (prop === Symbol.iterator) {
        return function* () {
          for (let i = 0; i < 4; i++) yield undefined;
        };
      }

      if (prop === "then") return undefined;
      if (typeof prop === "string" && Object.hasOwn(QUERY_DEFAULTS, prop)) return t[prop as never];
      if (typeof prop === "string" && (CALLABLE.has(prop) || ACTION.test(prop))) return noop;
      return undefined;
    },
  }) as unknown as Record<string, unknown>;
}

export const inertComponent = (): null => null;

export const inertFunction = noop;


export const inertConstant: readonly never[] = Object.freeze([]);




export const inertAction = (payload?: unknown): { type: string; payload: unknown } => ({
  type: "shuzi-shim/inert",
  payload,
});

export const inertReducer = <S>(state: S = {} as S, _action?: unknown): S => state;

export const inertSlice = {
  reducer: inertReducer,
  actions: new Proxy({}, { get: () => inertAction }) as Record<string, typeof inertAction>,
};
