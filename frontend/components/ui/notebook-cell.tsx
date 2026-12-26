import { useId } from "react";

import { cn } from "@/lib/utils";












export function NotebookCell({
  label,
  action,
  active,
  className,
  bodyClassName,
  children,
  ...props
}: Omit<React.ComponentProps<"div">, "children"> & {
  label: React.ReactNode;
  action?: React.ReactNode;
  active?: boolean;
  bodyClassName?: string;
  children: React.ReactNode;
}) {
  const labelId = useId();
  return (
    <div
      data-slot="workspace-cell"
      role="group"
      aria-labelledby={labelId}
      className={cn("minimal-cell", className)}
      data-active={active ? "" : undefined}
      {...props}
    >
      <span id={labelId} className="minimal-label minimal-cell-label">
        {label}
      </span>
      {action ? (
        <div className="text-muted-foreground flex items-center justify-end gap-3 px-3 pt-3 pb-1.5 text-xs">
          {action}
        </div>
      ) : null}
      <div className={bodyClassName}>{children}</div>
    </div>
  );
}
