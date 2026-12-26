import * as React from "react";

import {
  Tabs as TabsPrimitive,
  TabsList as TabsListPrimitive,
  TabsTrigger as TabsTriggerPrimitive,
  TabsContent as TabsContentPrimitive,
  TabsContents as TabsContentsPrimitive,
  TabsHighlight as TabsHighlightPrimitive,
  TabsHighlightItem as TabsHighlightItemPrimitive,
  type TabsProps as TabsPrimitiveProps,
  type TabsListProps as TabsListPrimitiveProps,
  type TabsTriggerProps as TabsTriggerPrimitiveProps,
  type TabsContentProps as TabsContentPrimitiveProps,
  type TabsContentsProps as TabsContentsPrimitiveProps,
} from "@/components/animate-ui/primitives/radix/tabs";
import { cn } from "@/lib/utils";

type TabsProps = TabsPrimitiveProps;

function Tabs({ className, ...props }: TabsProps) {
  return <TabsPrimitive className={cn("flex flex-col gap-2", className)} {...props} />;
}

type TabsListProps = TabsListPrimitiveProps & { variant?: "default" | "line" };




const SLIDE = { type: "spring", duration: 0.25, bounce: 0 } as const;
const UNDERLINE =
  "after:bg-primary after:absolute after:inset-x-1.5 after:bottom-[-4px] after:h-0.5 after:rounded-full";

function TabsList({ className, variant = "default", ...props }: TabsListProps) {
  return (
    <TabsHighlightPrimitive
      transition={SLIDE}
      className={cn(
        "absolute inset-0 z-0",
        UNDERLINE,
        variant === "default" && "bg-accent rounded-md shadow-sm",
      )}
    >
      <TabsListPrimitive
        data-variant={variant}
        className={cn(
          "group/tabs-list text-muted-foreground inline-flex h-8 w-fit items-center justify-center rounded-lg p-[3px]",
          variant === "default" ? "bg-muted" : "gap-1 rounded-none bg-transparent",
          className,
        )}
        {...props}
      />
    </TabsHighlightPrimitive>
  );
}

type TabsTriggerProps = TabsTriggerPrimitiveProps;

function TabsTrigger({ className, ...props }: TabsTriggerProps) {
  return (
    <TabsHighlightItemPrimitive value={props.value} className="h-full flex-1">
      <TabsTriggerPrimitive
        className={cn(
          "text-foreground/60 hover:text-foreground focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:outline-ring dark:text-muted-foreground dark:hover:text-foreground data-[state=active]:text-accent-foreground group-data-[variant=line]/tabs-list:data-[state=active]:text-foreground relative inline-flex h-[calc(100%-1px)] w-full items-center justify-center gap-1.5 rounded-md border border-transparent px-1.5 py-0.5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:ring-[3px] focus-visible:outline-1 disabled:pointer-events-none disabled:opacity-50 has-data-[icon=inline-end]:pr-1 has-data-[icon=inline-start]:pl-1 data-[state=active]:font-semibold [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
          className,
        )}
        {...props}
      />
    </TabsHighlightItemPrimitive>
  );
}

type TabsContentsProps = TabsContentsPrimitiveProps;

function TabsContents(props: TabsContentsProps) {
  return <TabsContentsPrimitive {...props} />;
}

type TabsContentProps = TabsContentPrimitiveProps;


function TabsContent({ className, ...props }: TabsContentProps) {
  return (
    <TabsContentPrimitive
      layout={false}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15, ease: "easeOut" }}
      className={cn("flex-1 text-sm outline-none", className)}
      {...props}
    />
  );
}

export {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContents,
  TabsContent,
  type TabsProps,
  type TabsListProps,
  type TabsTriggerProps,
  type TabsContentsProps,
  type TabsContentProps,
};
