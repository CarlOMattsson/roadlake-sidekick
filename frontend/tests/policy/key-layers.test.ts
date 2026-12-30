import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
  featuresDir,
  readText,
  sourceFiles,
} from "@tests/helpers/source-files";

/**
 * What opens over a room (a menu, a sheet, a question before something is thrown away) must stop the room's keys, or a
 * key aimed at it acts on the row underneath: "a" in a question would approve that row. shortcuts.ts looks for a mark in the page:
 * `<KeyScope onEscape>` sets it by itself, a `Menu` and a `<dialog>` have their own, a `Notice` has `layer`, and any other
 * element says `data-key-layer`. This finds an element that looks like a layer and has none of them.
 */

/** Looks like a layer, but is always there or is a plain button: nothing opens over the room. */
const NOT_LAYERS: Record<string, string> = {
  "control-app/trash-view.tsx": "a row's own button, which opens the question",
  "mcp-apps/ui/states.tsx": "what to say to Claude, in an empty view",
  "start-app/health/check-in.tsx": "the check-in question, part of the card",
};

const LAYER_ROLES = /^(menu|listbox|dialog|alertdialog)$/;
const LAYER_CLASS = /[-_](ask|confirm|sheet|dialog)(?=[\s"'`]|--|$)/;
const DANGER = /(sk-btn--danger|buttonClass\("danger")/;

const CANDIDATE = new RegExp(
  `role="(menu|listbox|dialog|alertdialog)"|${LAYER_CLASS.source}|${DANGER.source}`,
);

const tagOf = (node: ts.JsxOpeningLikeElement) => node.tagName.getText();
const attributeOf = (node: ts.JsxOpeningLikeElement, name: string) =>
  node.attributes.properties.find(
    (one): one is ts.JsxAttribute =>
      ts.isJsxAttribute(one) && one.name.getText() === name,
  );

const isMarked = (node: ts.JsxOpeningLikeElement): boolean =>
  tagOf(node) === "dialog" ||
  tagOf(node) === "Menu" ||
  ["data-key-layer", "data-menu", "layer"].some(
    (name) => attributeOf(node, name) !== undefined,
  ) ||
  (tagOf(node) === "KeyScope" && attributeOf(node, "onEscape") !== undefined);

function looksLikeLayer(node: ts.JsxOpeningLikeElement): boolean {
  const role = attributeOf(node, "role")?.initializer?.getText() ?? "";
  const className = attributeOf(node, "className")?.initializer?.getText();
  if (LAYER_ROLES.test(role.replaceAll('"', ""))) return true;
  if (!className) return false;
  return tagOf(node) === "button"
    ? DANGER.test(className)
    : LAYER_CLASS.test(className);
}

/** The lines of `source` with a layer that neither it nor an element around it marks. */
function unmarkedLayers(source: string): number[] {
  // Parsing every view takes seconds; most have nothing to look for.
  if (!CANDIDATE.test(source)) return [];
  const file = ts.createSourceFile(
    "view.tsx",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const found: number[] = [];
  const visit = (node: ts.Node, marked: boolean) => {
    const opening = ts.isJsxElement(node)
      ? node.openingElement
      : ts.isJsxSelfClosingElement(node)
        ? node
        : undefined;
    const covered = marked || (opening !== undefined && isMarked(opening));
    if (opening && !covered && looksLikeLayer(opening))
      found.push(
        file.getLineAndCharacterOfPosition(opening.getStart()).line + 1,
      );
    ts.forEachChild(node, (child) => visit(child, covered));
  };
  visit(file, false);
  return found;
}

describe("the layers of the app", () => {
  it("each carry the mark that stops the room's keys", () => {
    const unmarked = sourceFiles(featuresDir, /\.tsx$/).flatMap((file) => {
      const name = path.relative(featuresDir, file);
      if (name in NOT_LAYERS) return [];
      return unmarkedLayers(readText(file)).map((line) => `${name}:${line}`);
    });
    expect(unmarked).toEqual([]);
  });

  it.each([
    ['<div role="menu"><button /></div>', 1],
    ['<div className="work-ask"><button /></div>', 1],
    ['<p><button className="sk-btn--danger">x</button></p>', 1],
    ['<KeyScope className="work-sheet" roving />', 1],
    ['<KeyScope className="work-sheet" onEscape={close} />', 0],
    ['<div data-key-layer="" className="work-ask"><button /></div>', 0],
    ['<Menu><button className={buttonClass("danger")} /></Menu>', 0],
    ['<p className="work-task" />', 0],
  ])("are recognised: %s", (element, count) => {
    expect(unmarkedLayers(`const view = ${element};`)).toHaveLength(count);
  });
});
