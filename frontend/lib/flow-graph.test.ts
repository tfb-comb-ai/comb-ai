import { expect, it } from "vitest";
import { fromSpec, toSpec } from "./flow-graph";

it("读写、复制和保存保留固定版本及零超时，不保存运行状态", () => {
  const canvas = fromSpec({
    nodes: [
      {
        id: "a",
        kind: "http",
        label: "请求",
        version: "2",
        config: { target: "example" },
        request_timeout_seconds: 0,
        retry: { attempts: 0, interval_seconds: 2 },
        position: { x: 10, y: 20 },
      },
    ],
    edges: [],
  });
  canvas.nodes[0].data.runStatus = "success";
  const saved = toSpec(canvas.nodes, canvas.edges).nodes![0];
  expect(saved.version).toBe("2");
  expect(saved.request_timeout_seconds).toBe(0);
  expect(saved.config).toEqual({ target: "example" });
  expect(saved).not.toHaveProperty("runStatus");
  const legacy = fromSpec({
    nodes: [{ id: "b", kind: "http", label: "旧节点", config: {} }],
    edges: [],
  });
  expect(toSpec(legacy.nodes, []).nodes![0].version).toBe("1");
});
