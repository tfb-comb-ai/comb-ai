"use client";

import { useState } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { translate } from "@/i18n/runtime";
import { ApiError } from "@/lib/api";
import { mapConnection } from "@/lib/code-platform";
import { useConnections } from "@/lib/hooks";






export function ConnectionSwitch({
  spaceId,
  connection,
  onSwitched,
}: {
  spaceId: string;

  connection: string;
  onSwitched: () => Promise<unknown> | void;
}) {
  const connections = useConnections();
  const [chosen, setChosen] = useState("");
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(false);
  const usable = (connections.data ?? []).filter((c) => c.spec.enabled !== false);
  const apply = async () => {
    setBusy(true);
    try {
      await mapConnection(spaceId, connection, chosen);
      toast.success(translate("host:m_51e32ed1dd5f"));
      await onSwitched();
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) setDenied(true);
      else toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Alert data-slot="connection-switch">
      <AlertDescription className="flex flex-col gap-2 text-xs">
        <span>{translate("host:m_72db098ba0eb", { v0: connection })}</span>
        {denied ? (
          <span className="text-muted-foreground">{translate("host:m_38c089a6c753")}</span>
        ) : (
          <span className="flex flex-wrap items-center gap-2">
            <Select value={chosen} onValueChange={setChosen}>
              <SelectTrigger
                size="sm"
                className="w-56"
                aria-label={translate("host:m_6ad994152597")}
              >
                <SelectValue placeholder={translate("host:m_6ad994152597")} />
              </SelectTrigger>
              <SelectContent>
                {usable.map((c) => (
                  <SelectItem key={c.spec.id} value={c.spec.id}>
                    {c.spec.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              size="sm"
              variant="outline"
              disabled={!chosen || busy}
              onClick={() => void apply()}
            >
              {translate("host:m_01b002e654ef")}
            </Button>
          </span>
        )}
      </AlertDescription>
    </Alert>
  );
}
