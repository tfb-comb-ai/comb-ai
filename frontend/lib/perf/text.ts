import { translate } from "@/i18n/runtime";
import type { PerfFinding, PerfRecordItem } from "@/lib/contracts.gen";

import { fmtMs, type PerfLayer } from "./layers";
import type { TryPlan } from "./try-variants";


export const t = {
  title: () => translate("host:m_c3e1fced3659"),
  subtitle: (v0: number | string) => translate("host:m_d5e38ddd4f9d", { v0 }),
  queuedAhead: (v0: number | string) => translate("host:m_446f8058e91f", { v0 }),
  queued: () => translate("host:m_f938cc565569"),
  running: () => translate("host:m_a36b934c0ed5"),
  failed: (v0: number | string) => translate("host:m_023e5e573176", { v0 }),
  failedNoReason: () => translate("host:m_812ae7eb9dcc"),
  retry: () => translate("host:m_734b1551161f"),
  layersTitle: () => translate("host:m_58d1a8d13779"),
  layerPrepare: () => translate("host:m_0c509fddcef0"),
  layerNetwork: () => translate("host:m_21cdb6aae9e0"),
  layerPlatform: () => translate("host:m_e154389c70c6"),
  layerCube: () => translate("host:m_7a78eb570e9d"),
  layerDatabase: () => translate("host:m_c377f04922f7"),
  layerPostprocess: () => translate("host:m_b6e8c8cdf96a"),
  layerRender: () => translate("host:m_e31628b62197"),
  layerMissing: () => translate("host:m_484d55613910"),
  layerMissingHint: () => translate("host:m_7a04bf27a51b"),
  noteCube: () => translate("host:m_d66407ef252a"),
  noteRender: () => translate("host:m_4242d30ba838"),
  findingsTitle: () => translate("host:m_62cf28884986"),
  noFindings: () => translate("host:m_d811087ece35"),
  estimatedTag: () => translate("host:m_29c49fea2749"),
  findingNode: (v0: number | string) => translate("host:m_fd5cd9b2448c", { v0 }),
  severityHigh: () => translate("host:m_73eb0e14e307"),
  severityMedium: () => translate("host:m_91e25f4ddc6f"),
  findingNestedRemoved: (v0: number | string) => translate("host:m_c3afcaf5a5ce", { v0 }),
  findingNestedEstimated: (v0: number | string) => translate("host:m_a9698e161bef", { v0 }),
  findingMisestimate: (v0: number | string, v1: number | string, v2: number | string) =>
    translate("host:m_35509c7f0873", { v0, v1, v2 }),
  findingSpillSort: (v0: number | string, v1: number | string) =>
    translate("host:m_e2635dc773cd", { v0, v1 }),
  findingSpillHash: (v0: number | string, v1: number | string) =>
    translate("host:m_0bcf92e228af", { v0, v1 }),
  findingSeqScan: (v0: number | string, v1: number | string, v2: number | string) =>
    translate("host:m_7a48b9d0d4b6", { v0, v1, v2 }),
  findingUnbounded: (v0: number | string) => translate("host:m_4021586b0f80", { v0 }),
  findingLargeResult: (v0: number | string) => translate("host:m_e2e3d6c7e36a", { v0 }),
  findingCubeQueue: (v0: number | string, v1: number | string) =>
    translate("host:m_f799b07ec04a", { v0, v1 }),
  findingCubeCompile: (v0: number | string) => translate("host:m_06fd112828a0", { v0 }),
  findingSlowNetwork: (v0: number | string, v1: number | string) =>
    translate("host:m_67d1d9d64f41", { v0, v1 }),
  findingSlowRender: (v0: number | string, v1: number | string) =>
    translate("host:m_c6f8b5c8a36a", { v0, v1 }),
  findingUnknown: (v0: number | string) => translate("host:m_bef4aabe4558", { v0 }),
  tryRun: () => translate("host:m_e723de8c397e"),
  tryRange: () => translate("host:m_c95ff6b50078"),
  tryRangeTo: () => translate("host:m_65edbf9f1c67"),
  tryRangeFromLabel: () => translate("host:m_43f261290e2d"),
  tryRangeToLabel: () => translate("host:m_895cd52fbbb6"),
  compareTimedOut: () => translate("host:m_65989f851f27"),
  planLoadFailed: () => translate("host:m_e7ea08c3d78f"),
  tryDims: (v0: number | string) => translate("host:m_90999807d1aa", { v0 }),
  tryLimit: (v0: number | string) => translate("host:m_9228c14a26cf", { v0 }),
  tryGranularity: (v0: number | string, v1: number | string, v2: number | string) =>
    translate("host:m_965a3d1a8578", { v0, v1, v2 }),
  tryRangeLabel: (v0: number | string, v1: number | string) =>
    translate("host:m_7c389433f57a", { v0, v1 }),
  planShow: () => translate("host:m_f7d3c3e735a7"),
  planHide: () => translate("host:m_fd24be1e9601"),
  planTitle: () => translate("host:m_2619ddf6f550"),
  planEstimate: () => translate("host:m_7d7cc92ccca6"),
  planNone: () => translate("host:m_bf1b22d25271"),
  compareHint: () => translate("host:m_1801fecbf76d"),
  compareTotalNote: () => translate("host:m_dd24916d377b"),
  compareTried: (v0: number | string) => translate("host:m_c9558425401d", { v0 }),
  compareRunning: () => translate("host:m_da6e2621257b"),
  bringBack: () => translate("host:m_74dfd5ef6fe6"),
  askAssistant: () => translate("host:m_cfda1677caed"),
  dataNote: () => translate("host:m_e8f34fd12da4"),
  perfHead: (v0: number | string, v1: number | string) =>
    translate("host:m_d3a41b714088", { v0, v1 }),
  perfLayersLine: (v0: number | string) => translate("host:m_b75ed7de3f36", { v0 }),
  perfFindingsHead: () => translate("host:m_dfb927167baf"),
  perfEstimatedMark: () => translate("host:m_92242747abb4"),
  before: () => translate("host:m_629ddd02439d"),
  after: () => translate("host:m_a52cbb58d842"),
  total: () => translate("host:m_e009c148d189"),
  kindChart: () => translate("host:m_8cb443ab8379"),
  kindDashboard: () => translate("host:m_0072da457a09"),
  kindModel: () => translate("host:m_0dcd014156b8"),
  severityInfo: () => translate("host:m_f56c6c82203b"),
  perfMore: (v0: number | string) => translate("host:m_e9581106e338", { v0 }),
  menuLabel: () => translate("host:m_8b8136b3bc7e"),
  dashTitle: () => translate("host:m_92c5597f1122"),
  dashHint: () => translate("host:m_8317f7d2b9ac"),
  dashEmpty: () => translate("host:m_95c855d9e0e6"),
  dashAnalyze: () => translate("host:m_8ac2eedcb436"),
  broughtBack: () => translate("host:m_b30e60bfdd85"),
  broughtBackDropped: (v0: number | string) => translate("host:m_a8f779ce47ce", { v0 }),
  bringBackBlocked: () => translate("host:m_6cbc701febb9"),
  runQueryFirst: () => translate("host:m_8dd090c0a3df"),
  bringBackFailed: (v0: number | string) => translate("host:m_6b101ff85319", { v0 }),
  watchOff: () => translate("host:m_d777c67f6982"),
  watchExpired: () => translate("host:m_b9d8853e0ce7"),
  watchUntil: (v0: number | string) => translate("host:m_5e3ae62046e4", { v0 }),
  pageTitle: () => translate("host:m_4c245d93853a"),
  pageDescription: () => translate("host:m_9b237f623786"),
  platformPaused: () => translate("host:m_4c2c17781a4b"),
  modelsTitle: () => translate("host:m_2c86ef100965"),
  modelsEmpty: () => translate("host:m_b0d697ff7959"),
  colModel: () => translate("host:m_c98e118e0a43"),
  colState: () => translate("host:m_6320b4a8722a"),
  colEnabledBy: () => translate("host:m_d0dc67a3070c"),
  watchBy: (v0: number | string, v1: number | string) =>
    translate("host:m_e891b137f425", { v0, v1 }),
  durationLabel: () => translate("host:m_5b824685b5bc"),
  dur1h: () => translate("host:m_5482d1abc42f"),
  dur24h: () => translate("host:m_9248356749d6"),
  dur7d: () => translate("host:m_38eefacbb326"),
  turnOn: () => translate("host:m_c771248e511f"),
  turnOff: () => translate("host:m_3fd47edce45b"),
  turnOnAll: () => translate("host:m_fb44e56e1c64"),
  turnOffAll: () => translate("host:m_34f7336d3983"),
  summaryTitle: () => translate("host:m_bd3c9358a1f1"),
  summaryHint: () => translate("host:m_04fa058e2c3b"),
  colCount: () => translate("host:m_05c518eb94a0"),
  colSlow: () => translate("host:m_33064f044a1e"),
  colSlowest: () => translate("host:m_702e58dcf387"),
  summaryEmpty: () => translate("host:m_ebd0c2551068"),
  recordsTitle: () => translate("host:m_538f3fc801d3"),
  recordsHint: () => translate("host:m_e37371f491f1"),
  allModels: () => translate("host:m_0164f80178a2"),
  allSources: () => translate("host:m_9f357adb6100"),
  allInitiators: () => translate("host:m_6b697233c7f1"),
  reportPlaceholder: () => translate("host:m_2b05d4fc2962"),
  recordsEmpty: () => translate("host:m_294db00d58b7"),
  loadMore: () => translate("host:m_af90a08fec8e"),
  othersNote: () => translate("host:m_44ba81d4e647"),
  colTime: () => translate("host:m_8b6ff498515b"),
  colSource: () => translate("host:m_a488e93d69cc"),
  colReport: () => translate("host:m_902b4f14042a"),
  colDuration: () => translate("host:m_e77e3d58b0dc"),
  colRows: () => translate("host:m_b64884b06989"),
  colInitiator: () => translate("host:m_07c8087580f5"),
  sourceTrial: () => translate("host:m_c1ce3d062d8c"),
  sourceExplore: () => translate("host:m_98ceb57fd8c4"),
  sourceDataapp: () => translate("host:m_78e74838ab3d"),
  sourceAssistant: () => translate("host:m_1b0049fcfd41"),
  sourceExport: () => translate("host:m_76420433f22d"),
  sourceApi: () => translate("host:m_316a7053f7d8"),
  statusOk: () => translate("host:m_053461ce86d2"),
  statusError: () => translate("host:m_01ad2bc5d2bf"),
  statusTimeout: () => translate("host:m_e512cf016f96"),
  statusUnreachable: () => translate("host:m_80a09e565792"),
  detailTitle: () => translate("host:m_538f3fc801d3"),
  detailTotal: () => translate("host:m_42aa8e01e98c"),
  detailStagesNote: () => translate("host:m_87fc7c8f34b0"),
  reanalyze: () => translate("host:m_2eda7f2efe8e"),
  perfDenied: () => translate("host:m_b6c22cad46b3"),
  platformSwitchLabel: () => translate("host:m_d47f2f402090"),
  platformSwitchHelp: () => translate("host:m_74dce55f3eb9"),
  perfRetentionLabel: () => translate("host:m_192c2c5eb4ef"),
  reanalyzeTrial: () => translate("host:m_6b2982c1de89"),
  refresh: () => translate("host:m_aee887434131"),
  noName: () => translate("host:m_67bee6acfc3c"),
};

const LAYER_NAME: Record<PerfLayer, () => string> = {
  prepare: t.layerPrepare,
  network: t.layerNetwork,
  platform: t.layerPlatform,
  cube: t.layerCube,
  database: t.layerDatabase,
  postprocess: t.layerPostprocess,
  render: t.layerRender,
};
export const layerName = (layer: PerfLayer): string => LAYER_NAME[layer]();

const SEVERITY_NAME: Record<PerfFinding["severity"], () => string> = {
  high: t.severityHigh,
  medium: t.severityMedium,
  info: t.severityInfo,
};
export const severityName = (severity: PerfFinding["severity"]): string =>
  SEVERITY_NAME[severity]();

const count = (value: unknown): string => Math.round(Number(value) || 0).toLocaleString("en-US");
const percent = (share: number): string => `${Math.round(share * 100)}%`;
const word = (value: unknown): string => (typeof value === "string" ? value : "");





export function findingText(finding: PerfFinding): string {
  const p = finding.params ?? {};
  switch (finding.rule) {
    case "nested_loop_explosion":
      return p.rows_removed !== undefined
        ? t.findingNestedRemoved(count(p.rows_removed))
        : t.findingNestedEstimated(count(p.join_rows));
    case "misestimate":
      return t.findingMisestimate(
        word(p.relation) || word(p.node_type),
        count(p.plan_rows),
        count(p.actual_rows),
      );
    case "spill_to_disk":
      return p.batches !== undefined
        ? t.findingSpillHash(word(p.node_type), count(p.batches))
        : t.findingSpillSort(word(p.node_type), count(p.space_kb));
    case "large_seq_scan":
      return t.findingSeqScan(
        word(p.relation) || "Seq Scan",
        count(p.rows),
        percent(Number(p.time_share) || 0),
      );
    case "unbounded_time_range":
      return t.findingUnbounded(word(p.dimensions).split(",").join(", "));
    case "large_result":
      return t.findingLargeResult(count(p.rows));
    case "cube_queue_wait": {
      const queue = Number(p.queue_ms) || 0;
      const cube = Number(p.cube_ms) || 0;
      return t.findingCubeQueue(fmtMs(queue), percent(cube > 0 ? queue / cube : 0));
    }
    case "cube_compile":
      return t.findingCubeCompile(fmtMs(Number(p.cube_meta_ms) || 0));
    case "slow_network":
    case "slow_render":
      return (finding.rule === "slow_network" ? t.findingSlowNetwork : t.findingSlowRender)(
        fmtMs(Number(p.ms) || 0),
        percent(Number(p.share) || 0),
      );
    default:
      return t.findingUnknown(finding.rule);
  }
}


export function tryText(plan: TryPlan): string {
  if (plan.kind === "time_range") return t.tryRangeLabel(plan.range[0], plan.range[1]);
  if (plan.kind === "limit") return t.tryLimit(count(plan.limit));
  return t.tryGranularity(plan.dim, plan.from, plan.to);
}

const SOURCE_NAME: Record<PerfRecordItem["source"], () => string> = {
  chart: t.kindChart,
  dashboard: t.kindDashboard,
  trial: t.sourceTrial,
  explore: t.sourceExplore,
  dataapp: t.sourceDataapp,
  assistant: t.sourceAssistant,
  export: t.sourceExport,
  api: t.sourceApi,
};

export const SOURCES = Object.keys(SOURCE_NAME) as PerfRecordItem["source"][];
export const sourceName = (source: PerfRecordItem["source"]): string =>
  (SOURCE_NAME[source] ?? (() => source))();

const STATUS_NAME: Record<string, () => string> = {
  ok: t.statusOk,
  error: t.statusError,
  timeout: t.statusTimeout,
  unreachable: t.statusUnreachable,
};

export const statusName = (status: string): string => (STATUS_NAME[status] ?? (() => status))();
