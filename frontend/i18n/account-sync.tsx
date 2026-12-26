"use client";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import { api } from "@/lib/api";
import type { WhoAmI } from "@/lib/contracts.gen";
import { useLocale } from "./provider";

export function AccountLocaleSync() {
  const pathname = usePathname();
  const { bindAccount } = useLocale();
  const client = useQueryClient();
  const generation = useRef(0);
  const [refreshingIdentity, setRefreshingIdentity] = useState(false);
  const identity = useQuery({
    queryKey: ["whoami"],
    queryFn: ({ signal }) => api.get<WhoAmI>("/auth/me", signal),
    enabled: pathname !== "/login",
    retry: false,
  });
  const account =
    pathname !== "/login" &&
    !refreshingIdentity &&
    !identity.isError &&
    identity.data?.actor_type === "user"
      ? JSON.stringify([identity.data.tenant_id, identity.data.actor_id])
      : null;
  useEffect(() => bindAccount(account), [account, bindAccount]);
  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.key !== "shuzi.access_token" && event.key !== null) return;
      const current = ++generation.current;
      bindAccount(null);
      setRefreshingIdentity(true);
      void client
        .cancelQueries({ queryKey: ["whoami"] })
        .then(async () => {
          if (current !== generation.current) return;
          await client.invalidateQueries({ queryKey: ["whoami"] });
        })
        .finally(() => {
          if (current === generation.current) setRefreshingIdentity(false);
        });
    };
    window.addEventListener("storage", changed);
    return () => {
      generation.current++;
      window.removeEventListener("storage", changed);
    };
  }, [bindAccount, client]);
  return null;
}
