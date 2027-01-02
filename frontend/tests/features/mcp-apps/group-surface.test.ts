import { afterEach, describe, expect, it, vi } from "vitest";

import {
  readSurface,
  surfaceOf,
  type SurfaceFacts,
} from "@/features/mcp-apps/group-surface";

// Which devices may approve many rows at once. The server cannot check it for a Claude host, so every way a hand-held
// device can look like a computer stands here by name.

const computer: SurfaceFacts = {
  platform: "desktop",
  touch: false,
  hover: true,
  finePointer: true,
  canHover: true,
  touchPoints: 0,
  userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0.0.0 Safari/537.36",
  device: "Linux x86_64",
};
const windows = {
  userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0.0.0",
  device: "Win32",
};
const mac = {
  userAgent:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/19.0 Safari/605.1.15",
  device: "MacIntel",
};
const androidPhone = {
  userAgent:
    "Mozilla/5.0 (Linux; Android 10; K) Chrome/140.0.0.0 Mobile Safari/537.36",
  device: "Linux armv81",
  touchPoints: 5,
};
const byHand = {
  touch: true,
  hover: false,
  finePointer: false,
  canHover: false,
};

describe("a computer", () => {
  it.each<[string, Partial<SurfaceFacts>]>([
    ["Claude on a computer", {}],
    ["Claude on the web", { platform: "web" }],
    ["a Mac", mac],
    [
      "a laptop whose screen takes touch too",
      { ...windows, touch: true, touchPoints: 10 },
    ],
    [
      "a host that names the platform and nothing of the device",
      { touch: undefined, hover: undefined },
    ],
  ])("%s may", (_name, facts) => {
    expect(surfaceOf({ ...computer, ...facts })).toBe("desktop");
  });
});

describe("anything else, and every doubt", () => {
  it.each<[string, Partial<SurfaceFacts>]>([
    ["Claude's phone app", { ...androidPhone, ...byHand, platform: "mobile" }],
    [
      "Claude's phone app on a phone with a mouse",
      { ...androidPhone, platform: "mobile" },
    ],
    ["a phone browser", { ...androidPhone, ...byHand, platform: "web" }],
    [
      "a phone browser that asks for the desktop site: a computer's name and a wide page",
      {
        ...computer,
        ...byHand,
        platform: "web",
        device: "Linux armv81",
        touchPoints: 5,
      },
    ],
    [
      "the same phone when it says that a finger can hover, as some do",
      {
        platform: "web",
        touch: undefined,
        hover: undefined,
        device: "Linux armv81",
        touchPoints: 5,
      },
    ],
    [
      "a touch screen on a 64-bit ARM processor, named after the system",
      { platform: "web", device: "Linux aarch64", touchPoints: 5 },
    ],
    [
      "an iPad, which calls itself a Mac",
      { ...mac, ...byHand, platform: "web", touchPoints: 5 },
    ],
    [
      "an iPad with a trackpad",
      {
        ...mac,
        platform: "web",
        touch: undefined,
        hover: undefined,
        touchPoints: 5,
      },
    ],
    [
      "an Android tablet with a mouse",
      {
        platform: "web",
        userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel Tablet)",
      },
    ],
    ["a host that says nothing", { platform: undefined }],
    ["a host that says something new", { platform: "watch" }],
    ["a platform that is no text", { platform: ["desktop"] }],
    ["a host that says there is no hover", { hover: false }],
    [
      "a host that says touch and nothing of hover",
      { touch: true, hover: undefined },
    ],
    ["a coarse pointer, whatever the host says", { finePointer: false }],
    [
      "a pointer that cannot hover, whatever the host says",
      { canHover: false },
    ],
  ])("%s may not", (_name, facts) => {
    expect(surfaceOf({ ...computer, ...facts })).toBe("other");
  });
});

describe("read from the browser", () => {
  afterEach(() => vi.unstubAllGlobals());
  const media = (matching: readonly string[]) =>
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: matching.includes(query),
    }));

  it("asks for the primary pointer and its hover, and never for a width", () => {
    const asked: string[] = [];
    vi.stubGlobal("matchMedia", (query: string) => {
      asked.push(query);
      return { matches: true };
    });
    expect(readSurface({ platform: "desktop" })).toBe("desktop");
    expect(asked.sort()).toEqual(["(hover: hover)", "(pointer: fine)"]);
  });

  it("follows the device: what holds now is what counts", () => {
    media(["(pointer: fine)", "(hover: hover)"]);
    expect(readSurface({ platform: "web" })).toBe("desktop");
    media(["(pointer: coarse)"]);
    expect(readSurface({ platform: "web" })).toBe("other");
  });

  it("is other where the browser cannot tell", () => {
    vi.stubGlobal("matchMedia", undefined);
    expect(readSurface({ platform: "desktop" })).toBe("other");
  });

  it("is other for a host with an empty context", () => {
    media(["(pointer: fine)", "(hover: hover)"]);
    expect(readSurface({})).toBe("other");
    expect(readSurface({ platform: "mobile", deviceCapabilities: null })).toBe(
      "other",
    );
  });
});
