import { translate } from "@/i18n/runtime";

import { pe } from "./page-edit-text";






const VALUES: Record<string, () => string> = {
  amount: () => translate("host:m_ffc624300de8"),
  number: () => translate("host:m_c16ec9274e9d"),
  integer: () => translate("host:m_67e2bb6ef67b"),
  currency: () => translate("host:m_04ee13cd1dc5"),
  percent: () => translate("host:m_03af18e36797"),
  auto: () => translate("host:m_7eb336e42cb5"),
  date: () => translate("host:m_70d0c1b33626"),
  text: () => translate("host:m_dd81861811e5"),
  wan: () => translate("host:m_fc227df4fc94"),
  yi: () => translate("host:m_395ae225e5b8"),
  thousand: () => translate("host:m_c5882f6ae2cf"),
  million: () => translate("host:m_3f31a3796582"),
  bottom: () => translate("host:m_b399f3748fa2"),
  top: () => translate("host:m_3e9f8413bca1"),
  left: () => translate("host:m_6a24b14f33c7"),
  right: () => translate("host:m_1cf1d4d0b24b"),
  average: () => translate("host:m_a49ffd73bc85"),
  count: () => translate("host:m_21179deb9a74"),
  sum: () => translate("host:m_2819237ddb01"),
  confirm: () => translate("host:m_2b2e7a2105af"),
  immediate: () => translate("host:m_0d8877c941b6"),
  last3d: () => translate("host:m_63dac3626c6c"),
  last7d: () => translate("host:m_2261b06712a3"),
  last30d: () => translate("host:m_f729bb3d3f7e"),
  last90d: () => translate("host:m_0909522d9092"),
  lastMonth: () => translate("host:m_692c48b73e2d"),
  thisHour: () => translate("host:m_2ba93e083142"),
  thisMonth: () => translate("host:m_0eeecd26f2ba"),
  thisWeek: () => translate("host:m_b4c6c3eb0bce"),
  thisYear: () => translate("host:m_3a7ddf6c862a"),
  lastYear: () => translate("host:m_c5c593d385bf"),
  thisQuarter: () => translate("host:m_f142ffeef6d8"),
  lastQuarter: () => translate("host:m_dfc627f19e48"),
  last3m: () => translate("host:m_9636a4c161e0"),
  last6m: () => translate("host:m_9111ba53c31a"),
  last12m: () => translate("host:m_0c00594c255d"),
  today: () => translate("host:m_d5f5a7a01073"),
  yesterday: () => translate("host:m_0c184871f658"),
  points: () => translate("host:m_29aa77a437e7"),
  rate: () => translate("host:m_184bf30a9688"),
  comfortable: () => translate("host:m_051a34d53a73"),
  compact: () => translate("host:m_5d63d587b0b0"),
  normal: () => translate("host:m_6bea77acefb3"),
  chips: () => translate("host:m_01d70f8715e4"),
  search: () => translate("host:m_1f7f0db90f93"),
  select: () => translate("host:m_2d57905608fe"),
  ratio: () => translate("host:m_a90c82342936"),
  datetime: () => translate("host:m_4388436a54d4"),
  impact: () => translate("host:m_9ac4597a03f3"),
  danger: () => translate("host:m_bf2aee38a21b"),
  info: () => translate("host:m_f56c6c82203b"),
  success: () => translate("host:m_053461ce86d2"),
  warning: () => translate("host:m_a8b7a4480407"),
  bar: () => translate("host:m_f7324c14e23a"),
  line: () => translate("host:m_f5b8cf7d59b7"),
  high: () => translate("host:m_4fab3d808a99"),
  low: () => translate("host:m_54f1c2ba9b6c"),
  up: () => translate("host:m_4fab3d808a99"),
  down: () => translate("host:m_54f1c2ba9b6c"),
  none: () => translate("host:m_fc3ffd80c40a"),
};

const BY_PROP: Record<string, Record<string, () => string>> = {
  units: {
    none: () => translate("host:m_069795d7108d"),
  },
  aggregate: {
    none: () => translate("host:m_fea6a98497cd"),
  },
  sort: {
    none: () => translate("host:m_005812d06063"),
  },
  default: {
    none: () => translate("host:m_f203d577d142"),
  },
  "percent-input": {
    points: () => translate("host:m_aecd97c13df0"),
  },
  precision: {
    date: () => translate("host:m_a9a5f9f61cac"),
    month: () => translate("host:m_ca3c684d88c7"),
    quarter: () => translate("host:m_8193dde42d9e"),
    hour: () => translate("host:m_d92fbdf520ab"),
  },
  "to-date": {
    today: () => translate("host:m_e8f13189ebc0"),
    now: () => translate("host:m_3bd796003ee2"),
    off: () => translate("host:m_5e34a677deb0"),
  },
  "week-start": {
    "0": () => translate("host:m_ee239f394329"),
    "1": () => translate("host:m_c430f4c12eaa"),
  },
};


export function enumLabel(prop: string, value: string): string {
  const label = BY_PROP[prop]?.[value] ?? VALUES[value];
  return label ? label() : value;
}


export const isEnumWord = (prop: string, value: string): boolean =>
  Boolean(BY_PROP[prop]?.[value] ?? VALUES[value]);





export function panelHint(
  spec: { name: string; type: string; enum?: string[]; description?: string },
  props: { name: string; type: string; label?: string; enum?: string[] }[],
): string | undefined {
  if (!spec.description) return undefined;
  const enums = [spec, ...props].filter((prop) => prop.type === "enum" && prop.enum?.length);
  const owner = (word: string) => enums.find((prop) => prop.enum!.includes(word));
  return spec.description
    .replace(
      /(?<![\w.$#(-])([a-z][a-z-]*)=([A-Za-z0-9]+)(?![\w(-])/g,
      (whole, name: string, value: string) => {
        const prop = props.find((item) => item.name === name);
        return prop ? pe.propIs(prop.label ?? name, enumLabel(name, value)) : whole;
      },
    )
    .replace(/(?<![\w.$#(-])([a-z][a-zA-Z0-9]*)(?![\w(-])/g, (word: string) => {
      const prop = owner(word);
      return prop && isEnumWord(prop.name, word) ? enumLabel(prop.name, word) : word;
    });
}
