import { translate } from "@/i18n/runtime";









import {
  ArrowDownToLine,
  Bell,
  Braces,
  CirclePlay,
  CircleStop,
  Database,
  FileText,
  Merge,
  Package,
  RefreshCw,
  Upload,
  GitBranch,
  Globe,
  Repeat,
  Table2,
  Tags,
  Timer,
  FileCode2,
  Plug,
  type LucideIcon,
} from "lucide-react";

export type NodeKind =
  | "start"
  | "http"
  | "poll"
  | "iterate"
  | "transform"
  | "rename"
  | "template"
  | "script"
  | "tool"
  | "condition"
  | "loop"
  | "aggregate"
  | "database"
  | "object"
  | "file"
  | "notify"
  | "write"
  | "land"
  | "end";


export type NodeGroup = "边界" | "取数" | "数据处理" | "控制" | "数据存储";

export function isBoundary(kind: NodeKind): boolean {
  return kind === "start" || kind === "end";
}

export interface NodeMeta {
  label: string;
  group: NodeGroup;
  hint: string;

  doc: { when: string; how: string[]; caveat?: string };




  since: string;

  legacy?: boolean;
}





export const NODE_OWNER = "内置节点 · 随系统发布 · 平台团队维护";

export const NODE_META: Record<NodeKind, NodeMeta> = {
  tool: {
    get label() {
      return translate("host:m_39213ec38c4e");
    },
    group: "取数",
    get hint() {
      return translate("host:m_da36df1cd58d");
    },
    doc: {
      get when() {
        return translate("host:m_7d7ec03bff5c");
      },
      get how() {
        return [
          translate("host:m_3e47f52bae65"),
          translate("host:m_db68d463574b"),
          translate("host:m_b2a1fc5a804e"),
        ];
      },
      get caveat() {
        return translate("host:m_c918ab189cf5") + translate("host:m_8709b29dfe6e");
      },
    },
    since: "v1",
  },
  script: {
    get label() {
      return translate("host:m_ba4937ce51bb");
    },
    group: "数据处理",
    get hint() {
      return translate("host:m_a1e407f62dbe");
    },
    doc: {
      get when() {
        return translate("host:m_03f185c7a3cb");
      },
      get how() {
        return [
          translate("host:m_1d923cfcc15e"),
          translate("host:m_8a3704511444"),
          translate("host:m_a41f01c50b5b"),
        ];
      },
      get caveat() {
        return translate("host:m_0e224848e734") + translate("host:m_788348eac173");
      },
    },
    since: "v1",
  },
  start: {
    get label() {
      return translate("host:m_d2bb025a2e51");
    },
    group: "边界",
    get hint() {
      return translate("host:m_0d591c80d551");
    },
    doc: {
      get when() {
        return translate("host:m_03c3b1baaf2e");
      },
      get how() {
        return [
          translate("host:m_a9205b2ff7be"),
          translate("host:m_e84e00a2dcc2"),
          translate("host:m_813b567ed46f"),
        ];
      },
      get caveat() {
        return translate("host:m_2e7fbd8181da");
      },
    },
    since: "v1",
  },
  end: {
    get label() {
      return translate("host:m_c7b24e7997e9");
    },
    group: "边界",
    get hint() {
      return translate("host:m_a91aa7f4db8b");
    },
    doc: {
      get when() {
        return translate("host:m_7010636bcbe0");
      },
      get how() {
        return [translate("host:m_7fd787e4f4ec"), translate("host:m_101c8a8c1876")];
      },
      get caveat() {
        return translate("host:m_b5f112b39660");
      },
    },
    since: "v1",
  },
  http: {
    get label() {
      return translate("host:m_d322a387227a");
    },
    group: "取数",
    get hint() {
      return translate("host:m_99b142f38068");
    },
    doc: {
      get when() {
        return translate("host:m_8e0b2e1586ab");
      },
      get how() {
        return [
          translate("host:m_5d9d4b3e5083"),
          translate("host:m_4a05d0656ecf"),
          translate("host:m_94ebab189641"),
          translate("host:m_dcb666cf5225"),
          translate("host:m_16d6751321aa"),
        ];
      },
      get caveat() {
        return translate("host:m_c0c39c361db9");
      },
    },
    since: "v1",
  },
  poll: {
    get label() {
      return translate("host:m_c0ef7dd8e4e4");
    },
    group: "取数",
    legacy: true,
    get hint() {
      return translate("host:m_66e8a767e1d4");
    },
    doc: {
      get when() {
        return translate("host:m_b726fb690cb3");
      },
      get how() {
        return [
          translate("host:m_7d2e29741e01"),
          translate("host:m_b0035bbda3c8"),
          translate("host:m_8069aa1f006e"),
        ];
      },
      get caveat() {
        return translate("host:m_704d68109768");
      },
    },
    since: "v1",
  },
  iterate: {
    get label() {
      return translate("host:m_baef8177d67c");
    },
    group: "取数",
    get hint() {
      return translate("host:m_7d4d43e7120e");
    },
    doc: {
      get when() {
        return translate("host:m_4864cd97f3e7");
      },
      get how() {
        return [
          translate("host:m_1b9bbbd4cf97"),
          translate("host:m_c460acc69b19"),
          translate("host:m_5faac924d31b"),
        ];
      },
      get caveat() {
        return translate("host:m_e0dcaf97c30d");
      },
    },
    since: "v1",
  },
  transform: {
    get label() {
      return translate("host:m_c381f106f1e8");
    },
    group: "数据处理",
    get hint() {
      return translate("host:m_b8d6a1da8dc0");
    },
    doc: {
      get when() {
        return translate("host:m_b12a80c18f28");
      },
      get how() {
        return [
          translate("host:m_0cf5c5800974"),
          translate("host:m_2d434b86c7a4"),
          translate("host:m_f8d27fdcc711"),
          translate("host:m_baac2bcfb4fb"),
        ];
      },
      get caveat() {
        return translate("host:m_4dade63abcbc");
      },
    },
    since: "v2",
  },
  rename: {
    get label() {
      return translate("host:m_4c03d0cff83b");
    },
    group: "数据处理",
    get hint() {
      return translate("host:m_c45caa201b39");
    },
    doc: {
      get when() {
        return translate("host:m_98eaccc47ae3");
      },
      get how() {
        return [translate("host:m_578f9be4a9db"), translate("host:m_baf1b42cb829")];
      },
      get caveat() {
        return translate("host:m_acadbaaf56e3");
      },
    },
    since: "v1",
  },
  template: {
    get label() {
      return translate("host:m_62b95daecb7f");
    },
    group: "数据处理",
    get hint() {
      return translate("host:m_fa49feab89a8");
    },
    doc: {
      get when() {
        return translate("host:m_cde0bc306e66");
      },
      get how() {
        return [
          translate("host:m_1a8d4d3130e0"),
          translate("host:m_c34272543310"),
          translate("host:m_9abfa19ad094"),
        ];
      },
      get caveat() {
        return translate("host:m_3c18e085813a");
      },
    },
    since: "v1",
  },
  loop: {
    get label() {
      return translate("host:m_adff203576d7");
    },
    group: "控制",
    get hint() {
      return translate("host:m_3ece09b361b7");
    },
    doc: {
      get when() {
        return translate("host:m_f3f544db4fd7");
      },
      get how() {
        return [
          translate("host:m_38840528be6b"),
          translate("host:m_0d42f2d5a17c"),
          translate("host:m_342a6c7acdf8"),
        ];
      },
      get caveat() {
        return translate("host:m_dc821ab9f4d7");
      },
    },
    since: "v1",
  },
  aggregate: {
    get label() {
      return translate("host:m_5f689ab5beaf");
    },
    group: "控制",
    get hint() {
      return translate("host:m_b63ae4ad6e79");
    },
    doc: {
      get when() {
        return translate("host:m_e320b733e366");
      },
      get how() {
        return [translate("host:m_eab0e14ec000"), translate("host:m_162e2a366cac")];
      },
      get caveat() {
        return translate("host:m_e230db3704c0");
      },
    },
    since: "v1",
  },
  database: {
    get label() {
      return translate("host:m_17e6ee6b7114");
    },
    group: "取数",
    get hint() {
      return translate("host:m_8f6a6829fe2a");
    },
    doc: {
      get when() {
        return translate("host:m_60044c216155");
      },
      get how() {
        return [
          translate("host:m_f6bb5e0f8a80"),
          translate("host:m_e8239a646745"),
          translate("host:m_a565449bb26e"),
        ];
      },
      get caveat() {
        return translate("host:m_eff579fbd3aa");
      },
    },
    since: "v1",
  },
  object: {
    get label() {
      return translate("host:m_2caed1794b3f");
    },
    group: "取数",
    get hint() {
      return translate("host:m_e29c9b6d25bf");
    },
    doc: {
      get when() {
        return translate("host:m_2c409d0cd7c8");
      },
      get how() {
        return [
          translate("host:m_a60acb5dd7b8"),
          translate("host:m_e273bab0a08d"),
          translate("host:m_c857dff3cb3e"),
        ];
      },
      get caveat() {
        return translate("host:m_1ff7df1d8d3c");
      },
    },
    since: "v1",
  },
  file: {
    get label() {
      return translate("host:m_160549b61890");
    },
    group: "取数",
    get hint() {
      return translate("host:m_b2035573980f");
    },
    doc: {
      get when() {
        return translate("host:m_a13bd5e6891d");
      },
      get how() {
        return [
          translate("host:m_040b846cf4ff"),
          translate("host:m_423b67ddd097"),
          translate("host:m_b2a71380efe5"),
        ];
      },
      get caveat() {
        return translate("host:m_d035cea7960f");
      },
    },
    since: "v1",
  },
  write: {
    get label() {
      return translate("host:m_aaa6eeb84647");
    },
    group: "数据存储",
    get hint() {
      return translate("host:m_501c3e0038ee");
    },
    doc: {
      get when() {
        return translate("host:m_721ec0ea5583");
      },
      get how() {
        return [
          translate("host:m_58cc40c7f17a"),
          translate("host:m_580e1aaa5d6c"),
          translate("host:m_c2a1c43b5311"),
        ];
      },
      get caveat() {
        return translate("host:m_0a10aa9a93ea");
      },
    },
    since: "v1",
  },
  notify: {
    get label() {
      return translate("host:m_4b6ded8a7f18");
    },
    group: "数据存储",
    get hint() {
      return translate("host:m_906f57a546fa");
    },
    doc: {
      get when() {
        return translate("host:m_4e82c6763b8f");
      },
      get how() {
        return [
          translate("host:m_27aad62d26e7"),
          translate("host:m_1acb9b2f2247"),
          translate("host:m_dc6f3fea7424"),
        ];
      },
      get caveat() {
        return translate("host:m_a7c3ef767398");
      },
    },
    since: "v1",
  },
  condition: {
    get label() {
      return translate("host:m_c6de23d6f88f");
    },
    group: "控制",
    get hint() {
      return translate("host:m_f816504cdc00");
    },
    doc: {
      get when() {
        return translate("host:m_7f24f85a3337");
      },
      get how() {
        return [
          translate("host:m_2e6e2f679077"),
          translate("host:m_6ffe6c98b4b2"),
          translate("host:m_090183ac8881"),
        ];
      },
      get caveat() {
        return translate("host:m_64291495e849");
      },
    },
    since: "v1",
  },
  land: {
    get label() {
      return translate("host:m_d380ef62d587");
    },
    group: "数据存储",
    get hint() {
      return translate("host:m_cd42f97d3093");
    },
    doc: {
      get when() {
        return translate("host:m_3e42beb8ec5d");
      },
      get how() {
        return [translate("host:m_1cff3956c68c"), translate("host:m_5c49ac071373")];
      },
      get caveat() {
        return translate("host:m_886751d056c7");
      },
    },
    since: "v1",
  },
};


export const NODE_ICONS: Record<NodeKind, LucideIcon> = {
  tool: Plug,
  script: FileCode2,
  start: CirclePlay,
  end: CircleStop,
  http: Globe,
  poll: Timer,
  iterate: Repeat,
  transform: Table2,
  rename: Tags,
  template: Braces,
  condition: GitBranch,
  loop: RefreshCw,
  aggregate: Merge,
  database: Database,
  object: Package,
  file: FileText,
  notify: Bell,
  write: Upload,
  land: ArrowDownToLine,
};





export const NODE_GROUPS: NodeGroup[] = ["取数", "数据处理", "控制", "数据存储"];

export function nodesInGroup(group: NodeGroup): NodeKind[] {
  return (Object.keys(NODE_META) as NodeKind[]).filter(
    (k) => NODE_META[k].group === group && !NODE_META[k].legacy,
  );
}












const STARTERS: Partial<Record<NodeKind, Record<string, unknown>>> = {

  condition: { conditions: [{ left: "", operator: "not_empty", right: "" }] },

  loop: { query: { cursor: "{{loop.cursor}}" } },
};

export function defaultConfig(
  kind: NodeKind,
  defaults: Record<string, unknown>,
): Record<string, unknown> {
  return { ...defaults, ...(STARTERS[kind] ?? {}) };
}


function spellWait(seconds: unknown): string {
  const total = Number(seconds ?? 86400);
  if (total < 60) return translate("host:m_f44035e7b559", { v0: total });
  if (total < 3600) return translate("host:m_a73530ed89fa", { v0: Math.round(total / 60) });
  const hours = total / 3600;
  return translate("host:m_4441899ecf22", {
    v0: Number.isInteger(hours) ? hours : hours.toFixed(1),
  });
}


export function summarize(kind: NodeKind, config: Record<string, unknown>): string {
  const host = (u: unknown) => String(u ?? "").replace(/^https?:\/\//, "");

  if (kind === "start") {
    const params = Object.keys((config.params ?? {}) as Record<string, string>);
    return params.length
      ? translate("host:m_60863dcffb1b", { v0: params.join("、") })
      : translate("host:m_16ab4441a172");
  }
  if (kind === "end") return String(config.note ?? "") || translate("host:m_dbc24eaa4a45");
  if (kind === "http") {
    if (!config.url) return translate("host:m_18d8edc13937");
    if (config.ready_path) {
      return translate("host:m_7105f9c80ca0", {
        v0: config.method ?? "GET",
        v1: host(config.url),
        v2: spellWait(config.timeout_seconds),
      });
    }
    const tail = config.pluck
      ? translate("host:m_9f6e3a4bcd8e", { v0: config.pluck })
      : config.page_param
        ? translate("host:m_5f4060596688")
        : "";
    return `${config.method ?? "GET"} ${host(config.url)}${tail}`;
  }
  if (kind === "poll") {
    if (!config.url) return translate("host:m_18d8edc13937");

    return translate("host:m_16df9ea8e4e9", {
      v0: spellWait(config.timeout_seconds),
      v1: config.interval_seconds,
    });
  }
  if (kind === "iterate") {
    return config.url
      ? translate("host:m_a3fa77c01e94", { v0: host(config.url), v1: config.concurrency })
      : translate("host:m_18d8edc13937");
  }
  if (kind === "rename") {
    const rules = (config.rules ?? []) as { source?: string; target?: string }[];
    const valid = rules.filter((r) => r.source && r.target);
    if (valid.length === 0) return translate("host:m_ce062143cb3d");
    const first = `${valid[0].source} → ${valid[0].target}`;
    return valid.length > 1
      ? translate("host:m_0535a8674cc0", { v0: first, v1: valid.length })
      : first;
  }
  if (kind === "template") {
    const text = String(config.template ?? "")
      .replace(/\s+/g, " ")
      .trim();
    return text ? text.slice(0, 44) : translate("host:m_cccef2da317e");
  }
  if (kind === "loop") {
    if (!config.url) return translate("host:m_18d8edc13937");
    const stop = config.cursor_path
      ? translate("host:m_5f5fc58607d6", { v0: config.cursor_path })
      : translate("host:m_0941d7cb4c68");
    return translate("host:m_5d71b7fed9cb", {
      v0: host(config.url),
      v1: stop,
      v2: config.max_iterations,
    });
  }
  if (kind === "aggregate") {
    const mode =
      config.mode === "first" ? translate("host:m_731909dcc2fe") : translate("host:m_fa11dd431c97");
    const keys = (config.dedupe_by ?? []) as string[];
    return keys.length ? translate("host:m_d6e0e2319fb3", { v0: mode, v1: keys.join("、") }) : mode;
  }
  if (kind === "write") {
    if (!config.table) return translate("host:m_3899aa082774");
    const MODES: Record<string, string> = {
      append: translate("host:m_d91017c932b5"),
      upsert: translate("host:m_a9fdf68cc429"),
      replace: translate("host:m_488a8b86aa8e"),
    };
    return `${MODES[String(config.mode)] ?? ""} → ${config.table}`;
  }
  if (kind === "database") {
    if (!config.connection_id) return translate("host:m_72534d7bc422");
    const sql = String(config.sql ?? "")
      .replace(/\s+/g, " ")
      .trim();
    return sql ? sql.slice(0, 44) : translate("host:m_4bdc37c3470b");
  }
  if (kind === "object") {
    return config.bucket ? `s3://${config.bucket}/${config.key}` : translate("host:m_78fcfaf53a1d");
  }
  if (kind === "file") {
    const where = config.url ? host(config.url) : config.path;
    return where ? `${where}（${config.format}）` : translate("host:m_23af57b1aa27");
  }
  if (kind === "notify") {
    const CHANNELS: Record<string, string> = {
      custom: translate("host:m_4eafa9e925b3"),
      wecom: translate("host:m_f3943a7b3681"),
      dingtalk: translate("host:m_27389885c97c"),
      feishu: translate("host:m_7e4419d1de25"),
      slack: "Slack",
    };
    return config.url
      ? `${CHANNELS[String(config.channel)] ?? ""} → ${host(config.url)}`
      : translate("host:m_18d8edc13937");
  }
  if (kind === "condition") {
    const list = (config.conditions ?? []) as { left?: string }[];
    if (list.length === 0) return translate("host:m_9818045c31b2");
    return `${list[0]?.left || "?"}${list.length > 1 ? translate("host:m_e4e236e5cdd9", { v0: list.length }) : ""}`;
  }
  if (kind === "transform") {
    if (config.mode === "steps") {
      const steps = (config.steps ?? []) as { enabled?: boolean }[];
      const live = steps.filter((s) => s.enabled !== false).length;
      if (steps.length === 0) return translate("host:m_c8d6f209daa3");
      const off = steps.length - live;
      return translate("host:m_42771dfbc7b4", {
        v0: live,
        v1: off ? `（另有 ${off} 步已关掉）` : "",
      });
    }
    return String(config.sql ?? "")
      .replace(/\s+/g, " ")
      .slice(0, 44);
  }
  if (kind === "land") {
    const target = config.dataset_id || (config.new_table as { id?: string } | undefined)?.id;
    return target
      ? `${config.mode === "incremental" ? translate("host:m_d918f7061a80") : translate("host:m_099b7ada37c2")} → ${target}`
      : translate("host:m_16188bd58e67");
  }
  return config.source_id ? `→ ${config.source_id}` : translate("host:m_72534d7bc422");
}


export function nodeGroupLabel(group: NodeGroup): string {
  const keys: Record<NodeGroup, string> = {
    边界: "host:m_7a7e13ca9679",
    取数: "host:m_590a4e600ccb",
    数据处理: "host:m_cdced850e983",
    控制: "host:m_4f51d0285e88",
    数据存储: "host:m_fb587283ec59",
  };
  return translate(keys[group]);
}
