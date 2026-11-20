import { describe, expect, it } from "vitest";
import { SDK_NAME } from "./index";

describe("scaffold", () => {
  it("exports the SDK name", () => {
    expect(SDK_NAME).toBe("aries-js");
  });
});
