"use client";

import { Copy } from "@/components/icons/animated";
import { ExternalLink } from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useLocale } from "@/i18n/provider";
import { translate } from "@/i18n/runtime";
import { copyToClipboard } from "@/lib/assistant/clipboard";
import { canReadSpaceRoster } from "@/lib/space-role-assignments";
import { settingsHref } from "@/lib/settings-route";
import { profileSections, useSpacePerson, useUserRef, type UserRef as Ref } from "@/lib/user-ref";
import { cn } from "@/lib/utils";


const SYSTEM_LABELS: Record<string, () => string> = {
  system: () => translate("host:m_5b50d7c4b595"),
  scheduler: () => translate("host:m_eed4addf74a7"),
  dev: () => translate("host:m_503055cf69a3"),
  demo: () => translate("host:m_a646e009a119"),
  "code-preview": () => translate("host:m_8d3968661c5b"),
  "code-reconcile": () => translate("host:m_069f33c5fc1a"),
};


export function userRefLabel(id: string, ref: Ref | undefined, fallback?: string | null): string {
  if (ref?.kind === "system" || (!ref && SYSTEM_LABELS[id])) {
    return SYSTEM_LABELS[id]?.() ?? translate("host:m_5b50d7c4b595");
  }
  if (ref?.kind === "client")
    return translate("host:m_f957c4520310", { v0: ref.display_name || id });
  if (ref?.kind === "user" && ref.display_name) return ref.display_name;
  if (fallback) return fallback;
  if (ref?.kind === "unknown") return translate("host:m_055cded060a4");
  return id;
}











export function UserRef({
  id,
  name,
  className,
  plain = false,
  space,
  spacePerms,
}: {
  id: string | null | undefined;

  name?: string | null;
  className?: string;

  plain?: boolean;

  space?: string;

  spacePerms?: readonly string[];
}) {
  useLocale();
  const query = useUserRef(id);
  if (!id) return <span className={cn("text-muted-foreground", className)}>—</span>;
  const ref = query.data;
  const label = userRefLabel(id, ref, name);
  if (plain)
    return (
      <span data-user-ref={id} title={id} className={cn("truncate", className)}>
        {label}
      </span>
    );
  return (
    <UserRefCard
      id={id}
      name={name}
      space={space}
      spacePerms={spacePerms}
      triggerClassName={cn(
        "inline-block max-w-full truncate text-left align-bottom underline decoration-dotted underline-offset-2 hover:decoration-solid",
        ref?.kind === "unknown" && "text-muted-foreground",
        className,
      )}
    >
      {label}
    </UserRefCard>
  );
}





export function UserRefCard({
  id,
  name,
  space,
  spacePerms,
  triggerClassName,
  children,
}: {
  id: string;
  name?: string | null;
  space?: string;
  spacePerms?: readonly string[];
  triggerClassName?: string;
  children: React.ReactNode;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-user-ref={id}
          className={triggerClassName}
          onClick={(event) => event.stopPropagation()}
        >
          {children}
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="w-80 text-xs"
        align="start"
        onClick={(event) => event.stopPropagation()}
        data-user-ref-card={id}
      >

        <UserRefCardBody id={id} name={name} space={space} spacePerms={spacePerms} />
      </PopoverContent>
    </Popover>
  );
}

const names = (items: readonly { name: string }[] | undefined) =>
  items?.length ? items.map((item) => item.name).join(" · ") : "—";

export function UserRefCardBody({
  id,
  name,
  space,
  spacePerms,
}: {
  id: string;
  name?: string | null;
  space?: string;
  spacePerms?: readonly string[];
}) {
  useLocale();
  const query = useUserRef(id);
  const ref = query.data;
  const label = userRefLabel(id, ref, name);
  const full = ref?.kind === "user" && ref.sources != null;

  const profile = useSpacePerson(
    space,
    id,
    ref?.kind === "user" && canReadSpaceRoster(spacePerms ?? []),
  ).data;
  const sections = profileSections(spacePerms, profile);

  const email = (full && ref.email) || (sections.space ? profile?.email : "") || "";
  const kindText =
    ref?.kind === "system"
      ? translate("host:m_1b46c1d18db9")
      : ref?.kind === "client"
        ? translate("host:m_912dc19246a9")
        : ref?.kind === "unknown"
          ? translate("host:m_4a65d9345ed2")
          : null;
  return (
    <>
      <div className="mb-2 text-sm font-medium">{label}</div>
      {kindText && <p className="text-muted-foreground mb-2">{kindText}</p>}
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
        {full && ref.code && (
          <Row label={translate("host:m_23e44edc413e")}>
            <span className="font-mono">{ref.code}</span>
          </Row>
        )}
        {email && <Row label={translate("host:m_73075237fd0f")}>{email}</Row>}
        {full && (
          <Row label={translate("host:m_80527b7d0f96")}>
            {ref.sources?.length ? ref.sources.join(" · ") : translate("host:m_1ceaefc63b48")}
          </Row>
        )}
        {full && (
          <Row label={translate("host:m_6320b4a8722a")}>
            {ref.enabled === false
              ? translate("host:m_a8c3698b5b8c")
              : translate("host:m_f4f0ead1116b")}
          </Row>
        )}
        <Row label={translate("host:m_fc14772145c2")}>
          <span className="flex min-w-0 items-start gap-1">
            <span className="font-mono break-all" data-user-ref-id>
              {id}
            </span>
            <button
              type="button"
              className="text-muted-foreground hover:text-foreground shrink-0"
              aria-label={translate("host:m_f0048a21fd1c")}
              onClick={async () => {
                if (await copyToClipboard(id)) toast.success(translate("host:m_ced0c42c6d3d"));
              }}
            >
              <Copy className="size-3.5" />
            </button>
          </span>
        </Row>
      </dl>
      {ref?.kind === "user" && !full && !email && (
        <p className="text-muted-foreground mt-2">{translate("host:m_7d50e0ceec8c")}</p>
      )}
      {sections.space && profile && (
        <Section title={translate("host:m_e62999cc3ba7")} name="space">
          <p className="mb-1.5">
            {profile.owner
              ? translate("host:m_43a7f4b4c5c8")
              : profile.member
                ? translate("host:m_6e6d6ddbb7c1")
                : translate("host:m_54940cd1fb4f")}
          </p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
            {(profile.member || !!profile.roles?.length) && (
              <Row label={translate("host:m_c47b54e84e79")}>{names(profile.roles)}</Row>
            )}
            {(profile.member || !!profile.groups?.length) && (
              <Row label={translate("host:m_963ead08d78d")}>{names(profile.groups)}</Row>
            )}
            {!!profile.sso_groups?.length && (
              <Row label={translate("host:m_42c889dbc636")}>{profile.sso_groups.join(" · ")}</Row>
            )}
          </dl>
        </Section>
      )}
      {sections.data && profile?.data && (
        <Section title={translate("host:m_4cffce2eeabc")} name="data">
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
            <Row label={translate("host:m_52b02e711cef")}>{names(profile.data.access_groups)}</Row>
            <Row label={translate("host:m_1c32464abfd4")}>
              {names(profile.data.unrestricted_rules)}
            </Row>
            {!!profile.data.keys?.length && (
              <Row label={translate("host:m_9eeca6e051d0")}>
                {profile.data.keys.map((key) => (
                  <div key={key.key}>
                    {key.name} = {key.value || "—"}
                  </div>
                ))}
              </Row>
            )}
          </dl>
        </Section>
      )}
      {(full || (sections.data && space)) && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
          {sections.data && space && (
            <Link
              href={settingsHref(
                { scope: "spaces", section: "row-policy", targetSpace: space },
                new URLSearchParams({ tab: "people", user: id }),
              )}
              className="text-primary inline-flex items-center gap-1 hover:underline"
            >
              <ExternalLink className="size-3.5" />
              {translate("host:m_a28fde421eca")}
            </Link>
          )}
          {full && (
            <Link
              href={`/settings/users?q=${encodeURIComponent(id)}`}
              className="text-primary inline-flex items-center gap-1 hover:underline"
            >
              <ExternalLink className="size-3.5" />
              {translate("host:m_caf6c49f285b")}
            </Link>
          )}
        </div>
      )}
    </>
  );
}

function Section({
  title,
  name,
  children,
}: {
  title: string;
  name: "space" | "data";
  children: React.ReactNode;
}) {
  return (
    <div className="mt-3 border-t pt-2" data-user-ref-section={name}>
      <div className="text-muted-foreground mb-1.5 font-medium">{title}</div>
      {children}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground whitespace-nowrap">{label}</dt>
      <dd className="min-w-0 break-all">{children}</dd>
    </>
  );
}
