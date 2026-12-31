// No text the owner reads or copies names a tool or a field by its code name (such as get_communications).
// Every string literal, template and JSX text of the rooms and the phone app is looked at, found with the
// TypeScript parser. A text is a string of several words or a JSX text; in a file of words (*labels, *-text)
// a single word that is the value of a property counts too. Identifiers, keys and types are never texts.
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { readText, sourceFiles, srcDir } from "@tests/helpers/source-files";

const roots = ["features", "mobile", "standalone", "web"];
const codeName = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/gi;
const wordFile = /(?:labels|-text)\.tsx?$/;

/** The code names a text may hold, because it is read by Claude and never by the owner. */
const readByClaude = [
  {
    file: "features/work-app/triage/triage-view-tools.ts",
    names: ["item_id"],
    why: "The descriptions and answers of the app's own tools, whose arguments Claude fills in.",
  },
  {
    file: "features/communications-app/view-tools.ts",
    names: ["item_id", "item_ids"],
    why: "The descriptions and answers of the app's own tools, whose arguments Claude fills in.",
  },
  {
    file: "features/start-app/priorities/model.ts",
    names: ["get_priorities"],
    why: "The line for Claude's context after the owner changed the board.",
  },
];

/** A thrown error's message is for a developer: the rooms say a failure in words of their own. */
function isErrorMessage(node: ts.Node): boolean {
  const made = node.parent;
  return ts.isNewExpression(made) && /Error$/.test(made.expression.getText());
}

function textOf(node: ts.Node): string | undefined {
  if (ts.isStringLiteralLike(node) || ts.isJsxText(node)) return node.text;
  if (ts.isTemplateExpression(node))
    return [
      node.head.text,
      ...node.templateSpans.map((span) => span.literal.text),
    ].join(" x ");
  return undefined;
}

/** The code names in the texts of one source file. */
function codeNamesIn(fileName: string, source: string) {
  const file = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  const found: { line: number; name: string }[] = [];
  const visit = (node: ts.Node) => {
    const text = textOf(node);
    const shown =
      text !== undefined &&
      (ts.isJsxText(node) ||
        /\S\s+\S/.test(text) ||
        (wordFile.test(fileName) &&
          ts.isPropertyAssignment(node.parent) &&
          node.parent.initializer === node));
    if (shown && !isErrorMessage(node)) {
      const { line } = file.getLineAndCharacterOfPosition(node.getStart());
      for (const name of text.match(codeName) ?? [])
        found.push({ line: line + 1, name });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe("the texts the owner reads or copies", () => {
  const files = roots.flatMap((root) =>
    sourceFiles(path.join(srcDir, root), /\.tsx?$/),
  );
  const found = files.flatMap((full) => {
    const file = path.relative(srcDir, full).split(path.sep).join("/");
    return codeNamesIn(file, readText(full)).map((hit) => ({ file, ...hit }));
  });
  const allowed = (file: string, name: string) =>
    readByClaude.some((one) => one.file === file && one.names.includes(name));

  it("name no tool or field by its code name", () => {
    expect(files.length).toBeGreaterThan(300);
    expect(
      found
        .filter((hit) => !allowed(hit.file, hit.name))
        .map((hit) => `${hit.file}:${hit.line} ${hit.name}`),
    ).toEqual([]);
  });

  it("has no exception that is not needed", () => {
    const unused = readByClaude.flatMap(({ file, names }) =>
      names
        .filter(
          (name) =>
            !found.some((hit) => hit.file === file && hit.name === name),
        )
        .map((name) => `${file} ${name}`),
    );
    expect(unused).toEqual([]);
  });

  it("finds a code name in each kind of text, and not in code", () => {
    const names = (file: string, source: string) =>
      codeNamesIn(file, source).map((hit) => hit.name);
    expect(names("a.ts", 'const t = "Start with get_a now";')).toEqual([
      "get_a",
    ]);
    expect(
      names("a.ts", "const t = (n: string) => `Call save_b ${n}`;"),
    ).toEqual(["save_b"]);
    expect(names("a.tsx", "const t = <p>source_verified</p>;")).toEqual([
      "source_verified",
    ]);
    expect(names("a-labels.ts", 'const t = { via: "list_c" };')).toEqual([
      "list_c",
    ]);
    expect(
      names(
        "a-labels.ts",
        'type T = "get_a"; const t = { get_a: "Show", c: "sk-card__title x" }; if (t.c === "save_b") throw new Error("get_a failed");',
      ),
    ).toEqual([]);
  });
});
