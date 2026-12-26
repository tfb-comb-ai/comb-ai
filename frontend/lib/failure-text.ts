
import { translate } from "@/i18n/runtime";

export const failureText = {
  viewDetails: () => translate("host:m_a748cc074f78"),
  detailsTitle: () => translate("host:m_db5cb5a070e6"),
  resourceNamed: (v0: string, v1: string, v2: string) =>
    translate("host:m_eb0f4e208ef5", { v0, v1, v2 }),
  cube: (v0: string) => translate("host:m_dcc9ffe5e7a7", { v0 }),
  view: (v0: string) => translate("host:m_576dfaddc9fb", { v0 }),
  dimension: (v0: string) => translate("host:m_79329908e8ba", { v0 }),
  measure: (v0: string) => translate("host:m_aaa47ab29a78", { v0 }),
  segment: (v0: string) => translate("host:m_3ce3e363aed7", { v0 }),
  usedBy: (v0: string) => translate("host:m_b54f96548e51", { v0 }),
};
