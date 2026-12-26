"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";

import { PersonalSettingsButton } from "@/components/assistant-settings/personal-settings";
import {
  WorkspaceChat,
  useWorkspace,
  type WorkspaceTarget,
} from "@/components/assistant/assistant-workspace";
import { SessionList } from "@/components/assistant/session-list";
import { KeepAlive } from "@/components/keep-alive";
import { useLocale } from "@/i18n/provider";
import { t } from "@/lib/assistant/text";
import { tabKeyFor } from "@/lib/page-tabs";

function Workspace({ target }: { target: WorkspaceTarget }) {
  useLocale();
  const ws = useWorkspace(target);
  const router = useRouter();

  const back = () => (window.history.length > 1 ? router.back() : router.push("/"));
  return (
    <div className="grid h-[calc(100dvh-7rem)] min-h-[32rem] gap-4 md:grid-cols-[18rem_1fr]">
      <div className="hidden min-h-0 md:flex">
        <SessionList
          activeId={ws.open.sessionId}
          onSelect={ws.select}
          onNew={ws.startNew}
          settings={<PersonalSettingsButton />}
        />
      </div>
      <div className="min-h-0 min-w-0">
        <WorkspaceChat ws={ws} onBack={back} backLabel={t.backToPreviousPage()} />
      </div>
    </div>
  );
}

let nonce = 0;





function AiRoute() {
  const params = useSearchParams();
  const router = useRouter();
  const wanted = params.get("session");
  const [target, setTarget] = useState<WorkspaceTarget>(() =>
    wanted ? { id: wanted, nonce: ++nonce } : null,
  );
  const handled = useRef<string | null>(wanted);
  useEffect(() => {
    if (!wanted) {
      handled.current = null;
      return;
    }
    if (wanted !== handled.current) {
      handled.current = wanted;
      setTarget({ id: wanted, nonce: ++nonce });
    }
    router.replace("/ai");
  }, [wanted, router]);


  return (
    <KeepAlive id={tabKeyFor("/ai", "")}>
      <Workspace target={target} />
    </KeepAlive>
  );
}

export default function AiPage() {
  return (
    <Suspense fallback={null}>
      <AiRoute />
    </Suspense>
  );
}
