import type { ComponentType, MutableRefObject } from "react";

import type {
  NativeQueryRequest,
  SpaceDirectoryPerson,
  SpaceDirectorySource,
  SpaceSummary,
  SsoGroupRef,
} from "@/lib/contracts.gen";
import type { ClientTiming } from "@/lightdash/adapter";









export interface TrialPerfProps {
  space: SpaceSummary | undefined;

  analyzable: NativeQueryRequest | undefined;

  clientTiming: () => ClientTiming | undefined;
  subject: { id: string; label: string };

  previewTarget: { space_id: string; change_id: string; artifact_id: string };

  bringBack: (variant: NativeQueryRequest) => Promise<boolean>;
}

export interface SpaceSection {
  useVisible: (space: SpaceSummary | undefined) => boolean;
  Component: ComponentType<{ space: SpaceSummary }>;
}






export interface OfficeEditorControl {

  flush: () => Promise<void>;
}


export interface OfficeEditorProps {




  sessionId: string | null;
  artifactId: string;

  version: number;
  format: "xlsx" | "docx" | "pptx";
  onClose: () => void;

  control?: MutableRefObject<OfficeEditorControl | null>;
}

export interface OfficeEditorSlot {
  id: string;

  label: () => string;
  useVisible: () => boolean;
  Component: ComponentType<OfficeEditorProps>;
}


export interface LicenseSection {
  id: string;
  useVisible: () => boolean;
  Component: ComponentType;
}





export interface DirectorySyncSlot {

  useCanAdd: () => boolean;

  UserActions: ComponentType<{ onChanged: () => void }>;

  UserSettings: ComponentType;
  GroupPicker: ComponentType<{
    spaceId: string;
    value: SsoGroupRef | null;
    onChange: (group: SsoGroupRef | null) => void;
    disabled?: boolean;
  }>;

  useSpaceDirectory: (spaceId: string, enabled: boolean) => SpaceDirectoryAccess;
  FeishuProvision: ComponentType<{
    source: SpaceDirectorySource;
    lookup: SpaceDirectoryAccess["lookup"];
    onPick: (person: SpaceDirectoryPerson) => void;
  }>;
}

export interface SpaceDirectoryAccess {
  entra: boolean;
  feishu: SpaceDirectorySource[];
  searchKey: readonly unknown[];
  search: (q: string, signal?: AbortSignal) => Promise<SpaceDirectoryPerson[]>;
  lookup: (providerId: string, query: string) => Promise<SpaceDirectoryPerson>;
}

export interface EeSlots {

  shell: ComponentType[];

  spaceSections: Record<string, SpaceSection>;

  semanticServerTabs: {
    value: string;
    label: () => string;
    useVisible: () => boolean;
    Component: ComponentType;
  }[];

  trialQueryActions: ComponentType<TrialPerfProps>[];

  officeEditors: OfficeEditorSlot[];

  licenseSections: LicenseSection[];
  directorySync?: DirectorySyncSlot;
}

export const ee: EeSlots = {
  shell: [],
  spaceSections: {},
  semanticServerTabs: [],
  trialQueryActions: [],
  officeEditors: [],
  licenseSections: [],
};
