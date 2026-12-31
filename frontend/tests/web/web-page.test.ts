import path from "node:path";
import { describe, expect, it } from "vitest";

import contract from "../../../contracts/mcp-tools.generated.json" with { type: "json" };
import {
  entryNames,
  fileExists,
  frontendDir,
  readText,
  repoDir,
} from "@tests/helpers/source-files";
import { WEB_TOOLS } from "@/web/web-tools";
import { CONTENT_SECURITY_POLICY } from "../e2e/fake-web-server";

const server = path.join(repoDir, "backend/src/sidekick/web");
const built = path.join(server, "static");

describe("the browser workspace's page", () => {
  it("asks only for tools that exist", () => {
    const names = JSON.stringify(contract);
    expect(WEB_TOOLS.filter((name) => !names.includes(`"${name}"`))).toEqual(
      [],
    );
  });

  it.skipIf(!fileExists(path.join(server, "tools.py")))(
    "asks for the very tools its server answers",
    () => {
      const table = readText(path.join(server, "tools.py"));
      const listed = [...table.matchAll(/^ {4}"([a-z_]+)",$/gm)].map(
        ([, name]) => name,
      );
      expect([...WEB_TOOLS].sort()).toEqual(listed.sort());
    },
  );

  it.skipIf(!fileExists(path.join(server, "guard.py")))(
    "is tried under the policy its server sends",
    () => {
      const guard = readText(path.join(server, "guard.py"));
      const policy = /CONTENT_SECURITY_POLICY[^(]*\(([\s\S]*?)\n\)/.exec(guard);
      const text = [...(policy?.[1] ?? "").matchAll(/"([^"]*)"/g)]
        .map(([, part]) => part)
        .join("");
      expect(text).toBe(CONTENT_SECURITY_POLICY);
    },
  );

  const pages = [
    path.join(frontendDir, "web.html"),
    ...(fileExists(path.join(built, "index.html"))
      ? [path.join(built, "index.html")]
      : []),
  ];
  it.each(pages)(
    "%s has no inline code and loads nothing from elsewhere",
    (file) => {
      const page = new DOMParser().parseFromString(readText(file), "text/html");
      expect(page.querySelectorAll("style, script:not([src])")).toHaveLength(0);
      const elements = [...page.querySelectorAll("*")];
      const attributes = elements.flatMap((one) => one.getAttributeNames());
      expect(attributes.filter((one) => /^(?:style|on.*)$/.test(one))).toEqual(
        [],
      );
      const addresses = elements.flatMap((one) =>
        ["src", "href"].flatMap((name) => one.getAttribute(name) ?? []),
      );
      expect(addresses.length).toBeGreaterThan(0);
      expect(addresses.filter((one) => /^(?:[a-z]+:|\/\/)/i.test(one))).toEqual(
        [],
      );
    },
  );

  it.skipIf(!fileExists(path.join(built, "index.html")))(
    "has styles that load nothing from elsewhere",
    () => {
      const css = entryNames(path.join(built, "assets"), /\.css$/).map((name) =>
        readText(path.join(built, "assets", name)),
      );
      expect(css.length).toBeGreaterThan(0);
      expect(css.join("")).not.toMatch(/url\(\s*["']?(?:https?:|\/\/)/);
    },
  );
});
