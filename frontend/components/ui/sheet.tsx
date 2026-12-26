"use client";

import * as React from "react";
import { InModalLayer } from "@/components/ui/popover";
import { Dialog as SheetPrimitive } from "radix-ui";
import { AnimatePresence, motion } from "motion/react";

import { cn } from "@/lib/utils";
import { usePrefersReducedMotion } from "@/hooks/use-reduced-motion";
import { Button } from "@/components/ui/button";
import { XIcon } from "lucide-react";

const SheetOpenContext = React.createContext(false);

function Sheet({
  open,
  defaultOpen,
  onOpenChange,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Root>) {
  const [internalOpen, setInternalOpen] = React.useState(defaultOpen ?? false);
  const isOpen = open ?? internalOpen;
  const setOpen = React.useCallback(
    (value: boolean) => {
      setInternalOpen(value);
      onOpenChange?.(value);
    },
    [onOpenChange],
  );
  return (
    <SheetOpenContext.Provider value={isOpen}>
      <SheetPrimitive.Root data-slot="sheet" open={isOpen} onOpenChange={setOpen} {...props} />
    </SheetOpenContext.Provider>
  );
}

function SheetTrigger({ ...props }: React.ComponentProps<typeof SheetPrimitive.Trigger>) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />;
}

function SheetClose({ ...props }: React.ComponentProps<typeof SheetPrimitive.Close>) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />;
}

function SheetPortal({ children, ...props }: React.ComponentProps<typeof SheetPrimitive.Portal>) {
  const open = React.useContext(SheetOpenContext);
  return (
    <SheetPrimitive.Portal data-slot="sheet-portal" forceMount {...props}>
      <AnimatePresence>{open ? children : null}</AnimatePresence>
    </SheetPrimitive.Portal>
  );
}

function SheetOverlay({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Overlay>) {
  return (
    <SheetPrimitive.Overlay asChild forceMount {...props}>
      <motion.div
        data-slot="sheet-overlay"
        className={cn(
          "fixed inset-0 z-50 bg-black/10 supports-backdrop-filter:backdrop-blur-xs",
          className,
        )}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.15, ease: "easeOut" }}
      />
    </SheetPrimitive.Overlay>
  );
}

const SIDE_OFFSET: Record<"top" | "right" | "bottom" | "left", { x?: string; y?: string }> = {
  top: { y: "-100%" },
  bottom: { y: "100%" },
  left: { x: "-100%" },
  right: { x: "100%" },
};

const SIDE_CLASS: Record<"top" | "right" | "bottom" | "left", string> = {
  bottom: "inset-x-0 bottom-0 h-auto border-t",
  top: "inset-x-0 top-0 h-auto border-b",
  left: "inset-y-0 left-0 h-full w-3/4 border-r sm:max-w-sm",
  right: "inset-y-0 right-0 h-full w-3/4 border-l sm:max-w-sm",
};














const MotionSheetContent = motion.create(SheetPrimitive.Content);

function SheetContent({
  className,
  children,
  side = "right",
  showCloseButton = true,
  style,


  forceMount: _forceMount,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Content> & {
  side?: "top" | "right" | "bottom" | "left";
  showCloseButton?: boolean;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const offset = SIDE_OFFSET[side];
  return (
    <SheetPortal>
      <SheetOverlay key="overlay" />
      <MotionSheetContent
        key="content"
        data-slot="sheet-content"
        data-side={side}
        forceMount
        {...(props as React.ComponentProps<typeof MotionSheetContent>)}
        className={cn(
          "bg-popover text-popover-foreground fixed z-50 flex flex-col gap-4 bg-clip-padding text-sm",
          SIDE_CLASS[side],
          className,
        )}
        style={{ boxShadow: "var(--elevation-3)", ...style }}
        initial={reduceMotion ? { opacity: 0 } : { opacity: 0, ...offset }}
        animate={reduceMotion ? { opacity: 1 } : { opacity: 1, x: 0, y: 0 }}
        exit={reduceMotion ? { opacity: 0 } : { opacity: 0, ...offset }}
        transition={
          reduceMotion ? { duration: 0.1 } : { type: "spring", duration: 0.35, bounce: 0.15 }
        }
      >
        <InModalLayer.Provider value>{children}</InModalLayer.Provider>
        {showCloseButton && (
          <SheetPrimitive.Close data-slot="sheet-close" asChild>
            <Button variant="ghost" className="absolute top-3 right-3" size="icon-sm">
              <XIcon />
              <span className="sr-only">Close</span>
            </Button>
          </SheetPrimitive.Close>
        )}
      </MotionSheetContent>
    </SheetPortal>
  );
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-header"
      className={cn("flex flex-col gap-0.5 p-4", className)}
      {...props}
    />
  );
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn("mt-auto flex flex-col gap-2 p-4", className)}
      {...props}
    />
  );
}

function SheetTitle({ className, ...props }: React.ComponentProps<typeof SheetPrimitive.Title>) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn("font-heading text-foreground text-base font-medium", className)}
      {...props}
    />
  );
}

function SheetDescription({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Description>) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn("text-muted-foreground text-sm", className)}
      {...props}
    />
  );
}

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
};
