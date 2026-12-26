import type { SpaceRole } from "@/lib/contracts.gen";
import { t } from "@/lib/assistant/text";






const NAMES: Record<string, () => string> = {
  report_viewer: t.presetRoleViewer,
  report_admin: t.presetRoleAdmin,
  data_analyst: t.presetRoleAnalyst,
  data_engineer: t.presetRoleEngineer,
  space_admin: t.presetRoleSpaceAdmin,
};



const DESCRIPTIONS: Record<string, { seeded: string; legacy?: string; text: () => string }> = {
  report_viewer: {
    seeded:
      "看报表、自己查数、用 AI 工作台分析，新建报表和 PPT，改、删自己做的；看不到数据集，不能改别人的报表，也不能下载数据",
    legacy: "看已发布的报表、自己查数、用 AI 助手出分析并分享；不能改报表，也不能下载数据",
    text: t.presetRoleViewerDesc,
  },
  report_admin: {
    seeded: "改、删别人的报表，整理报表中心，批准并发布别人的申请，决定共享给谁；看不到数据集",
    legacy:
      "批准并发布别人的申请，决定共享给谁、允不允许另存副本；空间设置允许时可以直接发布自己的修改",
    text: t.presetRoleAdminDesc,
  },
  data_analyst: {
    seeded:
      "从数据集、模型到报表都能做：预览和运行数据集、上线、设置定时刷新；不能管理空间成员和权限",
    text: t.presetRoleAnalystDesc,
  },
  data_engineer: {
    seeded:
      "管数据集和表资产：预览和运行数据集、上线、设置定时刷新，也能改模型和报表；不能管理空间成员和权限",
    text: t.presetRoleEngineerDesc,
  },
  space_admin: {
    seeded: "空间里的事都能管：成员、角色、授权，数据和报表，使用和共享连接；不能删除或转让空间",
    text: t.presetRoleSpaceAdminDesc,
  },
};

export const isPresetRole = (role: Pick<SpaceRole, "system">): boolean => !!role.system;


export function roleDisplayName(role: Pick<SpaceRole, "name" | "system">): string {
  return (role.system && NAMES[role.system]?.()) || role.name;
}

export function roleDisplayDescription(role: Pick<SpaceRole, "description" | "system">): string {
  const preset = role.system ? DESCRIPTIONS[role.system] : undefined;
  return preset && (role.description === preset.seeded || role.description === preset.legacy)
    ? preset.text()
    : role.description;
}
