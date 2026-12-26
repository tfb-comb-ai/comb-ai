"use client";

import { useEffect, useState } from "react";
import { setDisplayTimezone } from "@/lib/format";
import { useSystemTimezone } from "@/lib/hooks";





export function TimezoneSync({ children }: { children: React.ReactNode }) {
  const timezone = useSystemTimezone();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (timezone.data?.timezone) setDisplayTimezone(timezone.data.timezone);
    if (!timezone.isPending) setReady(true);
  }, [timezone.data?.timezone, timezone.isPending]);
  return ready ? children : null;
}
