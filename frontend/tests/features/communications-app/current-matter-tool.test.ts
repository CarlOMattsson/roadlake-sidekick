import { expect, it } from "vitest";
import {
  currentMatterTool,
  CURRENT_MATTER_TOOL,
} from "@/features/communications-app/current-matter-tool";

it("reads the open matter as ids and versions only, and changes nothing", async () => {
  const tool = currentMatterTool(() => ({
    filter: { states: ["open"] },
    open: {
      id: "m1",
      version: 4,
      draft: { id: "d1", version: 2, digest: "abcdef0123456789" },
    },
    selected: ["m1", "m2"],
  }));
  expect(tool.name).toBe(CURRENT_MATTER_TOOL);
  expect(tool.annotations?.readOnlyHint).toBe(true);
  const result = await tool.run({});
  const text = result.content[0]?.text ?? "";
  expect(text).toContain("open item m1 v4");
  expect(text).toContain("draft d1 v2");
  expect(result.structuredContent).toMatchObject({ selectedCount: 2 });
});

it("says the room is not open when there is no view", async () => {
  const result = await currentMatterTool(() => undefined).run({});
  expect(result.content[0]?.text ?? "").toMatch(/not open/);
});
