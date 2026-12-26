import { describe, expect, it } from "vitest";

import { createQueue } from "./queue";
import { createSteers, handOver, steerIdsIn } from "./steer";

describe("生成中插话", () => {
  it("送达（流里来了 data-steer）就从待送列表里拿掉", () => {
    const steers = createSteers();
    steers.add({ id: "s1", text: "改看华南" });
    steers.add({ id: "s2", text: "再按月" });
    const ids = steerIdsIn([
      {
        role: "assistant",
        parts: [
          { type: "text", text: "华东" },
          { type: "data-steer", data: { id: "s1", text: "改看华南" } },
        ],
      },
    ]);
    ids.forEach((id) => steers.delivered(id));
    expect(steers.items().map((i) => i.id)).toEqual(["s2"]);
  });

  it("undelivered steers go to the front of the queue", () => {
    const steers = createSteers();
    const queue = createQueue();
    queue.push("本来排着的");
    steers.add({ id: "s1", text: "插话一" });
    steers.add({ id: "s2", text: "插话二" });
    handOver(steers, queue);
    expect(queue.items().map((i) => i.text)).toEqual(["插话一", "插话二", "本来排着的"]);
    expect(steers.items()).toEqual([]);
  });
});
