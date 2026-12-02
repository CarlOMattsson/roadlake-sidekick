/**
 * The way into the priorities card's add flow from a record elsewhere (issue #62, design §6.1 phase 2): "Gör till
 * prioritering" on a Project, a Process or a Contact, and "Lyft till prioritering" on a Task (an ambition is a Task).
 * The record comes along as the new entry's link, and a lifted Task also as its title. Nothing is written until the
 * owner adds. It lives here, in the shared folder, because Work and Contacts offer it and the Start room reads it.
 */
import type { PriorityLinkRecord } from "../../lib/mcp/tool-results.generated";
import type { RoomTarget } from "./room-types";

export type PrefillLinkKind = PriorityLinkRecord["kind"];

/** A link the add flow starts with: the record and the name to show for it. */
export type PrefillLink = { kind: PrefillLinkKind; id: string; label: string };

/** What the card's add flow starts with: a link, and a title when a Task is lifted. */
export type PriorityPrefill = { link: PrefillLink; title?: string };

/** The key of the target's `data` that carries the prefill to the Start room. */
const PREFILL_KEY = "priority_prefill";

const LINK_KINDS: ReadonlySet<string> = new Set<PrefillLinkKind>([
  "domain",
  "project",
  "process",
  "contact",
  "task",
]);

const shortcutSv = {
  /** The card's title, for the shell's line to the host model. */
  card: "Prioriteringar",
  make: "Gör till prioritering",
  lift: "Lyft till prioritering",
};
const shortcutEn: typeof shortcutSv = {
  card: "Priorities",
  make: "Make it a priority",
  lift: "Raise to a priority",
};

/** Both languages, for the locale parity test. */
export const PRIORITY_SHORTCUT_LABELS = {
  sv: shortcutSv,
  en: shortcutEn,
} as const;

/**
 * The menu choice for a record, in the app's language: "Lyft till prioritering" for a Task (its title comes along) and
 * "Gör till prioritering" for the rest, with the target that opens the card's add flow. The caller offers it only where
 * the host answers set_priorities and the shell can navigate.
 */
export function priorityShortcut(
  link: PrefillLink,
  locale: string,
): { label: string; target: RoomTarget } {
  const t = locale.startsWith("en") ? shortcutEn : shortcutSv;
  const prefill: PriorityPrefill =
    link.kind === "task" ? { link, title: link.label } : { link };
  return {
    label: link.kind === "task" ? t.lift : t.make,
    target: {
      room: "start",
      view: "priorities",
      label: t.card,
      data: { [PREFILL_KEY]: prefill },
    },
  };
}

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The prefill a target carried into the Start room, or undefined for any other `initial`. */
export function prefillOf(initial: unknown): PriorityPrefill | undefined {
  if (!isObj(initial)) return undefined;
  const prefill = initial[PREFILL_KEY];
  if (!isObj(prefill) || !isObj(prefill.link)) return undefined;
  const { kind, id, label } = prefill.link;
  if (
    typeof kind !== "string" ||
    !LINK_KINDS.has(kind) ||
    typeof id !== "string" ||
    id === "" ||
    typeof label !== "string"
  )
    return undefined;
  const link: PrefillLink = { kind: kind as PrefillLinkKind, id, label };
  return typeof prefill.title === "string" && prefill.title.trim() !== ""
    ? { link, title: prefill.title }
    : { link };
}
