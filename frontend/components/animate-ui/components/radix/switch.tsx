import * as React from "react";

import {
  Switch as SwitchPrimitive,
  SwitchThumb as SwitchThumbPrimitive,
  type SwitchProps as SwitchPrimitiveProps,
} from "@/components/animate-ui/primitives/radix/switch";
import { cn } from "@/lib/utils";



type SwitchProps = SwitchPrimitiveProps & { size?: "sm" | "default" };

function Switch({ className, size = "default", ...props }: SwitchProps) {
  return (
    <SwitchPrimitive
      data-size={size}
      className={cn(
        "peer focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 data-[state=checked]:bg-primary data-[state=unchecked]:bg-input dark:data-[state=unchecked]:bg-input/80 relative flex shrink-0 items-center justify-start rounded-full border border-transparent px-px transition-colors outline-none after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:ring-3 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:justify-end",
        size === "sm" ? "h-[14px] w-[24px]" : "h-[18.4px] w-[32px]",
        className,
      )}
      {...props}
    >
      <SwitchThumbPrimitive
        transition={{ type: "spring", duration: 0.25, bounce: 0 }}
        pressedAnimation={{ width: size === "sm" ? 15 : 19 }}
        className={cn(
          "bg-background dark:data-[state=checked]:bg-primary-foreground dark:data-[state=unchecked]:bg-foreground pointer-events-none relative z-10 block rounded-full ring-0",
          size === "sm" ? "size-3" : "size-4",
        )}
      />
    </SwitchPrimitive>
  );
}

export { Switch, type SwitchProps };
