


import { Component, type ReactNode } from "react";

const noop = (): void => undefined;

export const addBreadcrumb = noop;
export const captureException = (_error?: unknown): string => "";
export const setTag = noop;
export const setTags = noop;
export const setUser = noop;
export const init = noop;
export const isInitialized = (): boolean => false;
export const spanToTraceHeader = (_span?: unknown): string => "";
export function startSpan<T>(_context: unknown, callback: (span: unknown) => T): T {
  return callback({});
}
export const reactRouterV7BrowserTracingIntegration = (): object => ({});
export const replayIntegration = (): object => ({});
export const wrapCreateBrowserRouterV7 = <T,>(create: T): T => create;

type Fallback = ReactNode | ((props: { error: unknown; resetError: () => void }) => ReactNode);

export class ErrorBoundary extends Component<
  { children?: ReactNode; fallback?: Fallback },
  { error: unknown; failed: boolean }
> {
  state = { error: null as unknown, failed: false };

  static getDerivedStateFromError(error: unknown) {
    return { error, failed: true };
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children ?? null;
    const { fallback } = this.props;
    const resetError = () => this.setState({ error: null, failed: false });
    return typeof fallback === "function"
      ? fallback({ error: this.state.error, resetError })
      : (fallback ?? null);
  }
}
