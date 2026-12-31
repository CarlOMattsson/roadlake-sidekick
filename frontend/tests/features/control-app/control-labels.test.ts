import { describe, expect, it } from "vitest";

import {
  capabilityLines,
  connectionsEn,
  connectionsSv,
} from "@/features/control-app/connections-labels";
import { roomOfKind } from "@/features/control-app/kind-room";
import { openTargetOf } from "@/features/control-app/open-target";
import { declareEnabledRooms } from "@/features/mcp-apps/enabled-rooms";
import { readRepoFile } from "@tests/helpers/source-files";
import {
  actionName,
  controlEn,
  controlSv,
  trashedWhen,
} from "@/features/control-app/labels";

describe("Swedish participles follow the gender of the kind", () => {
  it("uses the neuter form after a neuter noun and the common form otherwise", () => {
    expect(trashedWhen(controlSv, "igår 14:30", "project")).toBe(
      "borttaget igår 14:30",
    );
    expect(trashedWhen(controlSv, "igår 14:30", "task")).toBe(
      "borttagen igår 14:30",
    );
    expect(actionName(controlSv, "created", "project")).toBe("skapat");
    expect(actionName(controlSv, "updated", "domain")).toBe("ändrat");
    expect(actionName(controlSv, "created", "task")).toBe("skapad");
    expect(actionName(controlEn, "created", "project")).toBe("created");
    expect(actionName(controlSv, "unknown", "project")).toBe("unknown");
  });
});

describe("Control tabs", () => {
  it("are Deleted, History, Memory in both languages, with the same keys", () => {
    expect(Object.keys(controlSv.views)).toEqual([
      "trash",
      "history",
      "memory",
    ]);
    expect(Object.keys(controlEn.views)).toEqual(Object.keys(controlSv.views));
    expect(Object.values(controlSv.views)).toEqual([
      "Borttaget",
      "Historik",
      "Sidekicks minne",
    ]);
    expect(Object.values(controlEn.views)).toEqual([
      "Deleted",
      "History",
      "Sidekick’s memory",
    ]);
  });
});

describe("Connections labels", () => {
  it("cover the same keys, with the same types, in both languages", () => {
    const sv = connectionsSv as Record<string, unknown>;
    const en = connectionsEn as Record<string, unknown>;
    expect(Object.keys(en).sort()).toEqual(Object.keys(sv).sort());
    for (const key of Object.keys(en))
      expect(typeof en[key]).toBe(typeof sv[key]);
  });

  it.each([connectionsSv, connectionsEn])(
    "name every kind and say what revoking costs for each",
    (labels) => {
      const kinds = [
        "browser",
        "companion_device",
        "personal_token",
        "webhook_token",
      ];
      expect(Object.keys(labels.connectionKinds).sort()).toEqual(kinds.sort());
      expect(Object.keys(labels.revokeDetail).sort()).toEqual(kinds.sort());
      for (const kind of kinds as (keyof typeof labels.revokeDetail)[]) {
        expect(labels.connectionKinds[kind]).not.toBe("");
        expect(labels.revokeDetail[kind]).toMatch(/\.$/);
      }
    },
  );

  it("groups the capabilities into a few human lines, one per area", () => {
    const capabilities = [
      "companion:tasks:read",
      "companion:tasks:complete",
      "companion:push",
      "weird:thing",
    ];
    expect(capabilityLines(capabilities, connectionsSv)).toEqual([
      "Uppgifter: läsa, bocka av",
      "Notiser",
      "weird:thing",
    ]);
    expect(capabilityLines(capabilities, connectionsEn)).toEqual([
      "Tasks: read, check off",
      "Notifications",
      "weird:thing",
    ]);
  });

  it("names what a paired watch may read", () => {
    const watch = ["companion:today:read", "companion:tasks:complete"];
    expect(capabilityLines(watch, connectionsSv)).toEqual([
      "Dagens uppgifter: läsa",
      "Uppgifter: bocka av",
    ]);
    expect(capabilityLines(watch, connectionsEn)).toEqual([
      "Today's tasks: read",
      "Tasks: check off",
    ]);
  });

  it("shows an unknown verb as it is and nothing for no capabilities", () => {
    expect(capabilityLines(["webhook:shopping:add"], connectionsSv)).toEqual([
      "Inköp: lägga till",
    ]);
    expect(capabilityLines(["tasks:levitate"], connectionsEn)).toEqual([
      "Tasks: levitate",
    ]);
    expect(capabilityLines([], connectionsSv)).toEqual([]);
  });

  it("counts active and ended in the singular and the plural", () => {
    expect(connectionsSv.connectionsMeta(1, 1)).toBe("1 aktiv · 1 avslutad");
    expect(connectionsSv.connectionsMeta(2, 3)).toBe("2 aktiva · 3 avslutade");
    expect(connectionsSv.connectionsMeta(0, 2)).toBe(
      "Ingen aktiv · 2 avslutade",
    );
    expect(connectionsSv.connectionsMeta(3, 0)).toBe("3 aktiva");
    expect(connectionsEn.connectionsMeta(1, 1)).toBe("1 active · 1 ended");
    expect(connectionsEn.connectionsMeta(0, 2)).toBe("None active · 2 ended");
    expect(connectionsEn.connectionsMeta(3, 0)).toBe("3 active");
  });

  it("count permissions in the singular and the plural", () => {
    expect(connectionsSv.capabilitiesCount(1)).toBe("1 behörighet");
    expect(connectionsSv.capabilitiesLabel(6, "Pixel 8")).toBe(
      "6 behörigheter för Pixel 8",
    );
    expect(connectionsEn.capabilitiesCount(1)).toBe("1 permission");
    expect(connectionsEn.capabilitiesLabel(6, "Pixel 8")).toBe(
      "6 permissions for Pixel 8",
    );
  });
});

describe("the kinds the trash may hold", () => {
  /** Every kind `list_trash` can be asked for, out of the server's own contract. */
  const tools = JSON.parse(
    readRepoFile("contracts/mcp-tools.generated.json"),
  ) as { name: string }[];
  const enums: string[][] = [];
  JSON.stringify(
    tools.find((tool) => tool.name === "list_trash"),
    (key, value: unknown) => {
      if (key === "enum") enums.push(value as string[]);
      return value;
    },
  );
  const kinds = enums.find((values) => values.includes("task")) ?? [];

  it("includes the library's", () => {
    expect(kinds).toEqual(
      expect.arrayContaining(["library_item", "library_page"]),
    );
  });

  it.each(kinds)("%s has a word in both languages, and a room", (kind) => {
    expect(controlSv.kinds[kind]).toBeTruthy();
    expect(controlEn.kinds[kind]).toBeTruthy();
    expect(roomOfKind(kind)).toBeDefined();
  });

  it("opens a restored source only where the Library is on", () => {
    const source = { kind: "library_item", id: "s1", label: "Sömn" };
    expect(openTargetOf(source)).toBeUndefined();
    declareEnabledRooms(["work", "library"]);
    expect(openTargetOf(source)).toEqual({
      room: "library",
      view: "item",
      id: "s1",
      label: "Sömn",
    });
    declareEnabledRooms(undefined);
  });
});
