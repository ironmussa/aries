import { describe, expect, it } from "vitest";
import { devValidator } from "../src/dev";
import { pendingEvents, rig } from "./harness";

describe("development validation", () => {
  it("reports spec violations in the console without blocking the event", async () => {
    const r = await rig();
    r.aries.itemChange({ item_id: "gun", item_type: "weapon", direction: "gain", quantity: 0, reason: "merge" });
    expect(r.warnings.join("\n")).toMatch(/item_change does not conform[\s\S]*quantity must be >= 1/);
    expect((await pendingEvents(r)).map((e) => e.event_name)).toContain("item_change");
  });

  it("is silent when no validator is configured", async () => {
    const r = await rig({ validator: undefined });
    r.aries.itemChange({ item_id: "gun", item_type: "weapon", direction: "gain", quantity: 0, reason: "merge" });
    expect(r.warnings).toEqual([]);
  });

  it("names unknown properties", () => {
    const errors = devValidator({ event_name: "attempt_end", properties: { reslt: "win" } } as never);
    expect(errors.join("\n")).toContain("reslt");
  });
});
