/* SHUZI-PATCH







 */
import { isValidElement, type ReactNode } from "react";
import { toast } from "sonner";

export type HostToastVariant = "success" | "error" | "info" | "warning";

export type HostToast = {
  id: string;
  title?: ReactNode;
  subtitle?: ReactNode;

  action?: { children?: ReactNode; onClick?: (event: never) => void } | null;

  autoClose?: number | boolean;
  loading?: boolean;
  onClose?: () => void;
};


const ERROR_MS = 8_000;

type Props = {
  apiError?: { message?: unknown };
  toastsData?: { title?: ReactNode; subtitle?: ReactNode; apiError?: { message?: unknown } }[];
  children?: ReactNode;
};


export function plainText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(plainText).filter(Boolean).join(" ");
  if (!isValidElement<Props>(node)) return "";
  const { apiError, toastsData, children } = node.props;
  if (apiError) return String(apiError.message ?? "");
  if (toastsData)
    return toastsData
      .map((item) =>
        [plainText(item.title), plainText(item.subtitle), String(item.apiError?.message ?? "")]
          .filter(Boolean)
          .filter((text, index, all) => all.indexOf(text) === index)
          .join("："),
      )
      .filter(Boolean)
      .join("\n");
  return plainText(children);
}

const durationOf = (variant: HostToastVariant, autoClose: HostToast["autoClose"]) => {
  if (autoClose === false) return Infinity;
  if (typeof autoClose === "number") return autoClose;
  return variant === "error" ? ERROR_MS : undefined;
};


export function showHostToast(variant: HostToastVariant, data: HostToast): true {
  const title = plainText(data.title);
  const subtitle = plainText(data.subtitle);
  const label = plainText(data.action?.children);
  const options = {
    id: data.id,
    description: title && subtitle && subtitle !== title ? subtitle : undefined,
    duration: durationOf(variant, data.autoClose),
    action:
      data.action && label
        ? { label, onClick: () => data.action?.onClick?.(undefined as never) }
        : undefined,
    onDismiss: data.onClose,
    onAutoClose: data.onClose,
  };
  const message = title || subtitle;
  if (data.loading) toast.loading(message, options);
  else toast[variant](message, options);
  return true;
}

export const dismissHostToast = (id: string) => void toast.dismiss(id);
