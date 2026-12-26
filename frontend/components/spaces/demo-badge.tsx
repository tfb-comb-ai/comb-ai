import { translate } from "@/i18n/runtime";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";





export function DemoBadge({ demo, className }: { demo?: boolean; className?: string }) {
  if (!demo) return null;
  return (
    <Badge
      variant="outline"
      data-slot="demo-badge"
      className={cn("text-muted-foreground shrink-0 font-normal", className)}
    >
      {translate("host:m_591a20411e75")}
    </Badge>
  );
}
