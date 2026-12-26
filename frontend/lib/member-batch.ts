




export function batchPeople(picked: readonly string[], pasted: string): string[] {
  const typed = pasted
    .split(/[\s,，;；、]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  return [...new Set([...picked, ...typed])];
}





export const DIRECTORY_PICK = "dir:";

export const directoryPickId = (providerId: string, id: string) =>
  `${DIRECTORY_PICK}${providerId}:${id}`;

export function splitDirectoryPicks(picked: readonly string[]): {
  accounts: string[];
  directory: { provider_id: string; id: string }[];
} {
  const accounts: string[] = [];
  const directory: { provider_id: string; id: string }[] = [];
  for (const value of picked) {
    const rest = value.startsWith(DIRECTORY_PICK) ? value.slice(DIRECTORY_PICK.length) : "";
    const cut = rest.lastIndexOf(":");
    if (cut > 0 && cut < rest.length - 1)
      directory.push({ provider_id: rest.slice(0, cut), id: rest.slice(cut + 1) });
    else accounts.push(value);
  }
  return { accounts, directory };
}


export function directoryPerson(p: {
  provider_id: string;
  provider_name?: string;
  id: string;
  name?: string;
  email?: string;
}): { user_id: string; display_name: string; email?: string; sources?: string[] } {
  return {
    user_id: directoryPickId(p.provider_id, p.id),
    display_name: p.name || p.email || p.id,
    email: p.email,
    sources: p.provider_name ? [p.provider_name] : [],
  };
}
