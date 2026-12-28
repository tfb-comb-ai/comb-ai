"use client";
import { translate } from "@/i18n/runtime";
import { useLocale } from "@/i18n/provider";

import { useRef, useState } from "react";
import { Save, FolderOpen } from "lucide-react";
import { Download, Upload, RotateCcw } from "@/components/icons/animated";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { downloadText, parseExplorerConfig, type ExplorerIdentity } from "@/lib/explorer-data";
export interface ExplorerControls {
  save: () => Promise<unknown>;
  restore: (config: unknown) => Promise<void>;
  reset: () => Promise<void>;

  resumed?: boolean;

  settled?: () => void;
}
export function ConfigToolbar({
  identity,
  owner,
  controls,
  transferOnly = false,
  canExport = true,
  beforeExport,
}: {
  identity: ExplorerIdentity;
  owner: string;
  controls: ExplorerControls | null;
  transferOnly?: boolean;
  canExport?: boolean;
  beforeExport?: () => Promise<void>;
}) {
  const { locale: uiLocale } = useLocale();

  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const key = "shuzi:explorer:" + owner + ":" + JSON.stringify(identity);
  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : translate("host:m_0c3b4cf7aa25"));
    } finally {
      setBusy(false);
    }
  }
  async function serialized() {
    return JSON.stringify({ format: 1, ...identity, config: await controls!.save() }, null, 2);
  }
  return (
    <div className="ml-auto min-w-0">
      <div className="flex items-center gap-1">
        {!transferOnly && (
          <>
            <Button
              aria-label={translate("host:m_6e584e3d5ce6")}
              title={translate("host:m_6e584e3d5ce6")}
              size="sm"
              variant="outline"
              disabled={!controls || busy}
              onClick={() =>
                void act(async () => {
                  localStorage.setItem(key, await serialized());
                  setMessage(translate("host:m_192c579fa8c1"));
                })
              }
            >
              <Save />
              <span className="hidden xl:inline">{translate("host:m_6e584e3d5ce6")}</span>
            </Button>
          </>
        )}
        <Button
          aria-label={
            transferOnly ? translate("host:m_d9ccc3513976") : translate("host:m_d0c177085fc1")
          }
          title={transferOnly ? translate("host:m_d9ccc3513976") : translate("host:m_d0c177085fc1")}
          size="sm"
          variant="outline"
          disabled={!controls || busy}
          onClick={() =>
            void act(async () => {
              const data = localStorage.getItem(key);
              if (!data) throw new Error(translate("host:m_90e5eb0bef2d"));
              await controls!.restore(parseExplorerConfig(data, identity).config);
              setMessage(translate("host:m_c0c191729932"));
            })
          }
        >
          <FolderOpen />
          <span className="hidden xl:inline">
            {transferOnly ? translate("host:m_ec896b55fa56") : translate("host:m_d0c177085fc1")}
          </span>
        </Button>
        <Button
          aria-label={translate("host:m_429ea3af443d")}
          title={translate("host:m_429ea3af443d")}
          size="sm"
          variant="outline"
          disabled={!controls || busy || !canExport}
          onClick={() =>
            void act(async () => {
              await beforeExport?.();
              downloadText(identity.tool + "-config.json", await serialized());
            })
          }
        >
          <Download />
          <span className="hidden xl:inline">{translate("host:m_429ea3af443d")}</span>
        </Button>
        <Button
          aria-label={translate("host:m_b48b6518293a")}
          title={translate("host:m_b48b6518293a")}
          size="sm"
          variant="outline"
          disabled={!controls || busy}
          onClick={() => input.current?.click()}
        >
          <Upload />
          <span className="hidden xl:inline">{translate("host:m_b48b6518293a")}</span>
        </Button>
        <Button
          aria-label={translate("host:m_b74829d20f7d")}
          title={translate("host:m_b74829d20f7d")}
          size="sm"
          variant="ghost"
          disabled={!controls || busy}
          onClick={() =>
            void act(async () => {
              await controls!.reset();
              setMessage(translate("host:m_1d6df9873c62"));
            })
          }
        >
          <RotateCcw />
          <span className="hidden xl:inline">{translate("host:m_b74829d20f7d")}</span>
        </Button>
        <input
          ref={input}
          type="file"
          accept="application/json,.json"
          className="hidden"
          aria-label={translate("host:m_ae2004af9ea4")}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file)
              void act(async () => {
                if (file.size > 2_000_000) throw new Error(translate("host:m_18bd0feafd36"));
                await controls!.restore(parseExplorerConfig(await file.text(), identity).config);
                setMessage(translate("host:m_d4ebc544f8b1"));
              });
          }}
        />
      </div>
      {error && (
        <Alert
          variant="destructive"
          className="absolute top-14 right-2 z-20 w-auto max-w-[calc(100%-1rem)] shadow-sm"
        >
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {message && (
        <p
          role="status"
          className="bg-popover text-popover-foreground pointer-events-none absolute top-14 right-2 z-20 max-w-[calc(100%-1rem)] rounded-md border px-3 py-2 text-xs shadow-sm"
        >
          {message}
        </p>
      )}
    </div>
  );
}
