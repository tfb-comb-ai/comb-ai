"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { useLocation, useNavigate, useNavigationType } from "react-router";
import { toHostUrl } from "./routing";








export function RouteBridge({ reportId }: { reportId?: string }) {
  const location = useLocation();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const router = useRouter();
  const bridged = useRef<string>(undefined);
  useEffect(() => {
    const url = toHostUrl(location.pathname);
    if (!url || (reportId && url === `/reports?file=${encodeURIComponent(reportId)}`)) return;

    if (bridged.current === location.key) return;
    bridged.current = location.key;
    router.push(url);
    if (navigationType === "PUSH") void navigate(-1);
  }, [location.pathname, location.key, navigationType, reportId, router, navigate]);
  return null;
}
