// Stand-in for the two Angular signal primitives what-iff's workspace classes use (SHUZI, not from what-iff).
// The converters only read signals once per call, so a plain getter is enough; nothing subscribes.
export type Signal<T> = () => T;
export interface WritableSignal<T> extends Signal<T> { set(v: T): void; update(f: (x: T) => T): void; asReadonly(): Signal<T> }
export function signal<T>(v: T): WritableSignal<T> { const s = (() => v) as WritableSignal<T>; s.set = (n: T) => { v = n; }; s.update = (f: (x: T) => T) => { v = f(v); }; s.asReadonly = () => s; return s; }
export function computed<T>(f: () => T): Signal<T> { return () => f(); }
