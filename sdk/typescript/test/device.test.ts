import { describe, expect, it } from "vitest";
import { deviceFromUserAgent } from "../src/index.js";

describe("deviceFromUserAgent", () => {
  it("reads the model and version of an Android WebView", () => {
    expect(deviceFromUserAgent("Mozilla/5.0 (Linux; Android 14; SM-A556E Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36"))
      .toEqual({ os_version: "14", model: "SM-A556E" });
    expect(deviceFromUserAgent("Mozilla/5.0 (Linux; Android 9; moto g(7) play Build/PCYS29.105-134-1; wv) AppleWebKit/537.36"))
      .toEqual({ os_version: "9", model: "moto g(7) play" });
    expect(deviceFromUserAgent("Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36"))
      .toEqual({ os_version: "13", model: "Pixel 7" });
  });
  it("skips Chrome's reduced placeholder model", () => {
    expect(deviceFromUserAgent("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36")).toEqual({ os_version: "10" });
  });
  it("reads the iOS family and version", () => {
    expect(deviceFromUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_4_1 like Mac OS X) AppleWebKit/605.1.15"))
      .toEqual({ os_version: "17.4.1", model: "iPhone" });
  });
  it("returns nothing for desktops", () => {
    expect(deviceFromUserAgent("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36")).toEqual({});
  });
});
