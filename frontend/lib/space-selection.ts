import { translate } from "@/i18n/runtime";
export const MEMBER_ACTIONS = [
  {
    id: "members.manage",
    get label() {
      return translate("host:m_a525ac029cb1");
    },
  },
  {
    id: "connections.use",
    get label() {
      return translate("host:m_af45bd2f80c3");
    },
  },
  {
    id: "folders.manage",
    get label() {
      return translate("host:m_5c77a4fc3f67");
    },
  },
  {
    id: "reports.edit",
    get label() {
      return translate("host:m_3a4747c6c214");
    },
  },
  {
    id: "reports.publish",
    get label() {
      return translate("host:m_8b9a77bab6a0");
    },
  },
  {
    id: "rowpolicy.manage",
    get label() {
      return translate("host:m_f62ea2bd4fec");
    },
  },
  {
    id: "rowpolicy.bind",
    get label() {
      return translate("host:m_5505f205efaa");
    },
  },
  {
    id: "alerts.edit",
    get label() {
      return translate("host:m_00a945d2d62d");
    },
  },
] as const;

export function selectedMemberActions(actions: readonly string[]): string[] {
  return MEMBER_ACTIONS.map((action) => action.id).filter((id) => actions.includes(id));
}





export const SPACE_STORAGE_KEY = "shuzi.space";

export function readSpaceChoice(): string | null {
  try {
    return sessionStorage.getItem(SPACE_STORAGE_KEY) ?? localStorage.getItem(SPACE_STORAGE_KEY);
  } catch {
    return null;
  }
}


export function rememberSpaceHere(id: string) {
  try {
    sessionStorage.setItem(SPACE_STORAGE_KEY, id);
  } catch {

  }
}

export function chooseSpace(id: string) {
  rememberSpaceHere(id);
  try {
    localStorage.setItem(SPACE_STORAGE_KEY, id);
  } catch {

  }
}

export function selectSpace<T extends { id: string; kind: string; owner_id?: string }>(
  spaces: T[],
  id: string | null,
  actorId?: string,
): T | undefined {
  return (
    spaces.find((space) => space.id === id) ??
    (actorId
      ? spaces.find((space) => space.kind === "personal" && space.owner_id === actorId)
      : undefined) ??
    spaces.find((space) => space.kind === "personal") ??
    spaces[0]
  );
}

export function spaceQueryKey(
  tenant: string | undefined,
  actor: string | undefined,
  space?: string,
  resource?: string,
) {
  return ["spaces", tenant, actor, ...(space ? [space] : []), ...(resource ? [resource] : [])];
}
