import "./storage-shim";
import { createApp, h, nextTick, shallowRef } from "vue";
import { Plan } from "pev2";
import "bootstrap/dist/css/bootstrap.min.css";
import "pev2/dist/pev2.css";

import { inOpaqueSandbox } from "./guard";



type Shown = { plan: string; query: string; seq: number };
const shown = shallowRef<Shown | null>(null);
let seq = 0;

function onMessage(event: MessageEvent) {

  if (event.source !== window.parent) return;
  const data: unknown = event.data;
  if (typeof data !== "object" || data === null) return;
  const { type, plan, query } = data as Record<string, unknown>;
  if (type !== "pev2:show" || typeof plan !== "string" || typeof query !== "string") return;

  shown.value = { plan, query, seq: ++seq };
  void nextTick(() => {


    window.parent.postMessage({ type: "pev2:ready" }, "*");
  });
}


if (inOpaqueSandbox(window.origin, self.origin)) {
  createApp({

    render: () =>
      shown.value &&
      h(Plan, { key: shown.value.seq, planSource: shown.value.plan, planQuery: shown.value.query }),
  }).mount("#app");
  window.addEventListener("message", onMessage);
} else {
  document.getElementById("app")!.textContent = "执行计划只能在性能分析面板里查看。";
}
