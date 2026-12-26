"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useState, type ReactNode } from "react";
import {
  ConnectionMode,
  Panel,
  useReactFlow,
  useEdges,
  useStore,
  type Connection,
  type Edge,
} from "@xyflow/react";
import { Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";

export function ConnectionDialog({
  onConnect,
  isValidConnection,
  onDeleteEdge,
  disabled,
  portLabel,
  extra,
}: {
  onConnect: (connection: Connection) => void;
  isValidConnection?: (connection: Connection | Edge) => boolean;
  disabled?: boolean;
  onDeleteEdge?: (id: string) => void;

  portLabel?: (handleId: string) => string | null;

  extra?: ReactNode;
}) {
  const { locale: uiLocale } = useLocale();

  const flow = useReactFlow();
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState("");
  const [target, setTarget] = useState("");
  const [sourceHandle, setSourceHandle] = useState("");
  const [targetHandle, setTargetHandle] = useState("");
  const nodes = flow.getNodes();
  const edges = useEdges();

  const loose = useStore((state) => state.connectionMode) === ConnectionMode.Loose;
  const handles = (id: string, kind: "source" | "target") => {
    const bounds = flow.getInternalNode(id)?.internals.handleBounds;
    const all = loose
      ? [...(bounds?.source ?? []), ...(bounds?.target ?? [])]
      : (bounds?.[kind] ?? []);
    return portLabel ? all.filter((port) => port.id && portLabel(port.id) !== null) : all;
  };
  const sourcePorts = handles(source, "source"),
    targetPorts = handles(target, "target");
  const connection: Connection = {
    source,
    target,
    sourceHandle: sourceHandle || sourcePorts[0]?.id || null,
    targetHandle: targetHandle || targetPorts[0]?.id || null,
  };
  const valid =
    source &&
    target &&
    source !== target &&
    sourcePorts.length > 0 &&
    targetPorts.length > 0 &&
    (!isValidConnection || isValidConnection(connection));
  const selectClass = "border-input bg-background h-11 w-full rounded-md border px-3 text-sm";
  return (
    <Panel position="top-right" className="flex items-center gap-1.5">
      {extra}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button variant="outline" disabled={disabled}>
            <Link2 data-icon="inline-start" /> {translate("host:m_a5574109f020")}{" "}
          </Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{translate("host:m_15b78a1b3f51")}</DialogTitle>
            <DialogDescription> {translate("host:m_9e98388626dc")} </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            {(["source", "target"] as const).map((kind) => {
              const id = kind === "source" ? source : target;
              const ports = kind === "source" ? sourcePorts : targetPorts;
              return (
                <Field key={kind}>
                  <FieldLabel htmlFor={`connect-${kind}`}>
                    {kind === "source"
                      ? translate("host:m_322ee3ccb23c")
                      : translate("host:m_2b6637bf6687")}
                  </FieldLabel>
                  <select
                    id={`connect-${kind}`}
                    className={selectClass}
                    value={id}
                    onChange={(e) => {
                      if (kind === "source") {
                        setSource(e.target.value);
                        setSourceHandle("");
                      } else {
                        setTarget(e.target.value);
                        setTargetHandle("");
                      }
                    }}
                  >
                    <option value="">{translate("host:m_86b4062627ff")}</option>
                    {nodes
                      .filter((n) => handles(n.id, kind).length)
                      .map((n) => (
                        <option key={n.id} value={n.id}>
                          {String(n.data.title ?? n.data.label ?? n.id)}
                        </option>
                      ))}
                  </select>
                  <FieldLabel htmlFor={`port-${kind}`}>
                    {kind === "source"
                      ? translate("host:m_4a12a280ceb8")
                      : translate("host:m_743acd5e2d78")}
                  </FieldLabel>
                  <select
                    id={`port-${kind}`}
                    className={selectClass}
                    value={(kind === "source" ? sourceHandle : targetHandle) || ports[0]?.id || ""}
                    onChange={(e) =>
                      (kind === "source" ? setSourceHandle : setTargetHandle)(e.target.value)
                    }
                  >
                    {ports.map((p, i) => (
                      <option key={p.id ?? i} value={p.id ?? ""}>
                        {(p.id && portLabel?.(p.id)) || p.id || translate("host:m_ea7723bf120b")}
                      </option>
                    ))}
                  </select>
                </Field>
              );
            })}
          </FieldGroup>
          <Button
            disabled={!valid || disabled}
            onClick={() => {
              onConnect(connection);
              setOpen(false);
            }}
          >
            {" "}
            {translate("host:m_bae2c4190146")}{" "}
          </Button>
          {onDeleteEdge && edges.length > 0 && (
            <section
              aria-label={translate("host:m_c9df4ee8e975")}
              className="flex max-h-48 flex-col gap-2 overflow-y-auto"
            >
              <h3 className="text-sm font-medium">{translate("host:m_c9df4ee8e975")}</h3>
              {edges.map((edge) => (
                <div key={edge.id} className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-xs">
                    {edge.source} → {edge.target}
                  </span>
                  <Button
                    variant="ghost"
                    disabled={disabled}
                    aria-label={translate("host:m_a602a08cd5fb", {
                      v0: edge.source,
                      v1: edge.target,
                    })}
                    onClick={() => onDeleteEdge(edge.id)}
                  >
                    {" "}
                    {translate("host:m_2f9daa828907")}{" "}
                  </Button>
                </div>
              ))}
            </section>
          )}
        </DialogContent>
      </Dialog>
    </Panel>
  );
}
