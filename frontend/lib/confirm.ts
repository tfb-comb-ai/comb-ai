









export type ConfirmOptions = {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;

  destructive?: boolean;
};
type Pending = ConfirmOptions & { resolve: (ok: boolean) => void };

let current: Pending | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

export function subscribeConfirm(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export const currentConfirm = (): ConfirmOptions | null => current;


export function settleConfirm(ok: boolean): void {
  const pending = current;
  current = null;
  emit();
  pending?.resolve(ok);
}

export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  if (listeners.size === 0) {
    const text = options.description ? `${options.title}\n${options.description}` : options.title;
    return Promise.resolve(typeof window === "undefined" ? false : window.confirm(text));
  }

  const stale = current;
  return new Promise<boolean>((resolve) => {
    current = { ...options, resolve };
    stale?.resolve(false);
    emit();
  });
}
