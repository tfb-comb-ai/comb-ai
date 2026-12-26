







export interface LiveOfficeEditor {

  tier: string;

  flush: () => Promise<void>;

  reload: () => void;




  show?: (command: LiveOfficeShow) => Promise<string>;
}






export class LiveOfficeHeld extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LiveOfficeHeld";
  }
}


export type LiveOfficeShow = {
  action: "select" | "scroll_to";
  target: Record<string, string | number>;
};



const live = new Map<string, Set<LiveOfficeEditor>>();

export function registerLiveOffice(artifactId: string, editor: LiveOfficeEditor): () => void {
  const set = live.get(artifactId) ?? new Set();
  set.add(editor);
  live.set(artifactId, set);
  return () => {
    set.delete(editor);
    if (!set.size && live.get(artifactId) === set) live.delete(artifactId);
  };
}


export function liveOffice(artifactId: string): LiveOfficeEditor | undefined {
  const editors = [...(live.get(artifactId) ?? [])];
  if (!editors.length) return undefined;
  const show = editors.find((e) => e.show)?.show;
  return {
    tier: editors[0]!.tier,
    flush: async () => {
      await Promise.all(editors.map((e) => e.flush()));
    },
    reload: () => editors.forEach((e) => e.reload()),
    ...(show ? { show } : {}),
  };
}
