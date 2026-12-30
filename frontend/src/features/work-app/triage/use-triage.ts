import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  errorReason,
  isConflict,
  isForbidden,
  isNotFound,
  writeFailure,
} from "../../../lib/mcp/errors";
import { keyFor, type PendingKey } from "../../mcp-apps/idempotency";
import { maybeConnection } from "../../mcp-apps/ui/states";
import { useMounted } from "../../mcp-apps/ui/use-mounted";
import type { TriageLabels } from "./triage-labels";
import { sectionKey, type SectionKey } from "./triage-model";
import {
  advance,
  heldPage,
  outdated,
  overviewOf,
  rowsOf,
  runOf,
  say,
  showNewer,
  standOn,
  startState,
  toSection,
  wishFocus,
  withAnswer,
  withOverview,
  withPage,
  type Made,
  type TriageState,
  type Unsure,
} from "./triage-state";
import type {
  FinishTo,
  TriageAnswer,
  TriageChoice,
  TriageOverview,
  TriageRow,
  TriageTransport,
} from "./triage-transport";

/** The change poll names what the app itself just wrote too; for this long such news alone reads nothing again. */
const OWN_WRITE_MS = 15_000;

/** What a saved decision is called in the receipt. */
export function outcomeWord(row: TriageRow, t: TriageLabels): string {
  const verdict = row.outcome?.final_verdict;
  return verdict ? t.outcome[verdict] : t.rejected;
}

/** A decision is saved: it can be taken back, and the review goes on. The receipt tells of it, so only what is next is said here. */
function onFrom(state: TriageState, made: Made, t: TriageLabels): TriageState {
  const on = advance({ ...state, made: [...state.made, made] }, made.itemId);
  const next = rowsOf(on).find((one) => one.item_id === on.currentId);
  return on.focus.target === "row" && next && next.item_id !== made.itemId
    ? say(on, t.next(next.task.title ?? t.noTitle))
    : on;
}

export type Triage = ReturnType<typeof useTriage>;

/**
 * The triage review's reads and writes over one state (triage-state.ts). One decision is sent at a time and nothing is
 * drawn as decided before its answer has come. A call without an answer closes the review for decisions (`lost`) until
 * one gets through. `onSaved` and `onUndone` are told of each, for the receipt.
 */
export function useTriage({
  api,
  initial,
  failure,
  runId: named,
  labels: t,
  onSaved,
}: {
  api: TriageTransport;
  /** What get_triage_run answered when it opened the room; without it the run is read here. */
  initial?: TriageOverview;
  /** Why the result that opened the room failed. */
  failure?: unknown;
  /** The run that result was asked for; without it the open one, else the latest, is read. */
  runId?: string;
  labels: TriageLabels;
  onSaved: (row: TriageRow, made: Made) => void;
}) {
  const mounted = useMounted();
  const [state, setState] = useState<TriageState>(() =>
    failure === undefined
      ? startState(initial)
      : { ...startState(), read: { phase: "failed", cause: failure } },
  );
  // The state as it is now: two answers between renders each build on the other's result.
  const now = useRef(state);
  const update = useCallback(
    (change: (state: TriageState) => TriageState) => {
      if (!mounted.current) return;
      const next = change(now.current);
      if (next === now.current) return;
      now.current = next;
      setState(next);
    },
    [mounted],
  );
  const latest = useRef({ api, t, onSaved, named });
  useEffect(() => {
    latest.current = { api, t, onSaved, named };
  });
  // Bumped by each write: a read of the run that began before it holds counts from before it.
  const writes = useRef(0);
  const pending = useRef<PendingKey | undefined>(undefined);
  const own = useRef<{ ids: ReadonlySet<string>; until: number }>({
    ids: new Set(),
    until: 0,
  });

  /** Reads a section's rows. Rejects as the read does; the failure is on the page unless rows are held. */
  const readPage = useCallback(
    async (key: SectionKey) => {
      const run = runOf(now.current);
      const tally = overviewOf(now.current)?.chapters.find(
        (one) => sectionKey(one) === key,
      );
      if (!run || !tally) return;
      try {
        const page = await latest.current.api.readChapter(
          run.id,
          tally.chapter,
          tally.part,
        );
        update((held) =>
          runOf(held)?.id === run.id ? withPage(held, key, page) : held,
        );
      } catch (cause) {
        update((held) =>
          held.section !== key || heldPage(held)
            ? held
            : { ...held, pageFailure: cause ?? true },
        );
        throw cause;
      }
    },
    [update],
  );

  /** A read failed: without contact the review is closed for decisions until something answers. */
  const readFailed = useCallback(
    (cause: unknown) => {
      if (!maybeConnection(cause)) return;
      update((held) =>
        held.lost && !held.lost.retrying
          ? held
          : { ...held, lost: { ...held.lost, retrying: false } },
      );
    },
    [update],
  );

  /**
   * Whether an unanswered write got through: its row says it. A saved decision then counts as any other: it can be taken
   * back, has its receipt, and the review goes on.
   */
  const settleUnsure = useCallback(async () => {
    const unsure = now.current.lost?.unsure;
    if (!unsure) return;
    const { itemId, title, section, undoes } = unsure;
    const { row, run } = await latest.current.api.readItem(itemId);
    const words = latest.current.t;
    const { outcome } = row;
    const arrived = undoes
      ? outcome?.decision_id !== undoes
      : row.state !== "proposed";
    if (arrived) pending.current = undefined;
    const answered = (held: TriageState) =>
      withAnswer(held, { rows: [row], run });
    if (!arrived || undoes || !outcome) {
      const text = arrived
        ? words.undone(title)
        : (undoes ? words.notUndone : words.notArrived)(title);
      update((held) => ({
        ...say(answered({ ...held, notice: { itemId, text } }), text),
        made: arrived
          ? held.made.filter((one) => one.decision.id !== undoes)
          : held.made,
      }));
      return;
    }
    const made: Made = {
      itemId,
      section,
      title,
      decision: { id: outcome.decision_id, version: outcome.decision_version },
    };
    update((held) => onFrom(answered(held), made, words));
    latest.current.onSaved(row, made);
  }, [update]);

  /**
   * The opened row's text read again, with the old text standing until the new one is here. Not when the row itself has
   * news: then all of it waits for the owner to ask for it.
   */
  const rereadDetail = useCallback(async () => {
    const { openId, details } = now.current;
    if (!openId || details[openId]?.phase !== "ready") return;
    if (heldPage(now.current)?.newer[openId]) return;
    const value = await latest.current.api.readItem(openId);
    update((held) =>
      held.details[openId]?.phase === "ready"
        ? {
            ...held,
            details: { ...held.details, [openId]: { phase: "ready", value } },
          }
        : held,
    );
  }, [update]);

  /** Reads the run and the section shown again, in place. Resolves false when a write came between: read once more. */
  const refresh = useCallback(async (): Promise<boolean> => {
    const began = writes.current;
    const { api: read, named: asked } = latest.current;
    const held = runOf(now.current);
    const overview = await read.readRun(held?.id ?? asked);
    if (began !== writes.current) return false;
    await settleUnsure();
    update((state) => withOverview(outdated(state), overview));
    const { section } = now.current;
    if (section) await readPage(section);
    await rereadDetail();
    update((state) => (state.lost ? { ...state, lost: undefined } : state));
    return true;
  }, [readPage, rereadDetail, settleUnsure, update]);

  const retry = useCallback(() => {
    update((held) =>
      held.lost
        ? { ...held, lost: { ...held.lost, retrying: true } }
        : held.read.phase === "failed"
          ? { ...held, read: { phase: "reading" } }
          : { ...held, pageFailure: undefined },
    );
    refresh().catch((cause: unknown) => {
      update((held) =>
        held.read.phase === "reading"
          ? { ...held, read: { phase: "failed", cause } }
          : held,
      );
      readFailed(cause);
    });
  }, [readFailed, refresh, update]);

  // The first read, when no result opened the room.
  useEffect(() => {
    if (now.current.read.phase !== "reading") return;
    latest.current.api.readRun().then(
      (overview) => update((held) => withOverview(held, overview)),
      (cause: unknown) =>
        update((held) => ({ ...held, read: { phase: "failed", cause } })),
    );
  }, [update]);

  // The section shown is read when it is not held, or when something may have changed since.
  const { section } = state;
  const runId = runOf(state)?.id;
  useEffect(() => {
    if (!section || !runId) return;
    const held = now.current.pages.get(section);
    if (held && !held.old) return;
    readPage(section).catch(readFailed);
  }, [section, runId, readPage, readFailed]);

  /** The text of the opened row's Task: its description, steps and Claude's passes. */
  const readDetail = useCallback(
    (itemId: string) => {
      const put = (detail: TriageState["details"][string]) =>
        update((held) => ({
          ...held,
          details: { ...held.details, [itemId]: detail },
        }));
      put({ phase: "reading" });
      latest.current.api.readItem(itemId).then(
        (value) => put({ phase: "ready", value }),
        (cause: unknown) => put({ phase: "failed", cause }),
      );
    },
    [update],
  );
  const { openId } = state;
  const lacksDetail = openId !== undefined && !state.details[openId];
  useEffect(() => {
    if (openId && lacksDetail) readDetail(openId);
  }, [openId, lacksDetail, readDetail]);

  /** What the server refused, said on the row; the row is read again when what the owner saw no longer holds. */
  const refused = useCallback(
    async (cause: unknown, itemId: string) => {
      const { api: read, t: words } = latest.current;
      const reason = errorReason(cause);
      const tell = (text: string) =>
        update((held) => say({ ...held, notice: { itemId, text } }, text));
      if (reason === "changed_since_decision") return tell(words.undoChanged);
      if (reason === "app_only") {
        tell(words.noTicket);
        // The ticket was spent or too old: the row read again brings a new one, for the next press.
        const { row, run } = await read.readItem(itemId);
        update((held) => withAnswer(held, { rows: [row], run }));
        return;
      }
      if (isForbidden(cause)) return tell(words.forbidden);
      if (reason === "repeating_not_reversible")
        return tell(words.blocked.repeating);
      if (!isConflict(cause) && !isNotFound(cause)) return tell(words.failed);
      const { row, run } = await read.readItem(itemId);
      update((held) => withAnswer(held, { rows: [row], run }));
      if (run.state !== "ready") {
        tell(words.closedNow);
        await refresh();
        return;
      }
      tell(
        reason === "triage_merge_unavailable"
          ? words.mergeGone
          : words.changedSince,
      );
    },
    [refresh, update],
  );

  /**
   * One write at a time: `send` gets the idempotency key, which the same write sent again after a lost answer reuses.
   * Resolves the answer, or undefined when nothing was saved, which is then said.
   */
  const write = useCallback(
    async (
      target: Unsure & { what: string },
      signature: unknown,
      send: (key: string) => Promise<TriageAnswer>,
    ): Promise<TriageAnswer | undefined> => {
      const { t: words } = latest.current;
      if (now.current.busy) {
        update((held) => say(held, words.wait));
        return undefined;
      }
      if (now.current.lost) {
        update((held) => say(held, `${words.lost}. ${words.lostText}`));
        return undefined;
      }
      pending.current = keyFor(pending.current, JSON.stringify(signature));
      const { key } = pending.current;
      const { what, ...unsure } = target;
      const { itemId } = unsure;
      update((held) => ({
        ...held,
        busy: { itemId, what },
        notice: undefined,
      }));
      try {
        const answer = await send(key);
        pending.current = undefined;
        writes.current += 1;
        own.current = {
          ids: new Set([
            answer.run.id,
            answer.decision.id,
            ...answer.rows.flatMap((row) => [row.item_id, row.task.id]),
          ]),
          until: Date.now() + OWN_WRITE_MS,
        };
        update((held) => withAnswer({ ...held, busy: undefined }, answer));
        return answer;
      } catch (cause) {
        if (maybeConnection(cause)) {
          // It may have been saved, and it may not: neither is claimed.
          update((held) =>
            say(
              { ...held, busy: undefined, lost: { unsure } },
              `${words.lost}. ${words.lostUnsure}`,
            ),
          );
          return undefined;
        }
        pending.current = undefined;
        await refused(cause, itemId).catch(readFailed);
        update((held) => ({ ...held, busy: undefined }));
        return undefined;
      }
    },
    [readFailed, refused, update],
  );

  const decide = useCallback(
    async (row: TriageRow, choice: TriageChoice, what: string) => {
      if (heldPage(now.current)?.newer[row.item_id]) {
        update((held) => say(held, latest.current.t.newerFirst));
        return;
      }
      const title = row.task.title ?? latest.current.t.noTitle;
      const itemId = row.item_id;
      // Where it was made: the owner may have gone to another chapter when the answer comes.
      const section = now.current.section;
      if (!section) return;
      const answer = await write(
        { itemId, title, section, what },
        ["decide", itemId, row.digest, choice],
        (key) => latest.current.api.decide(row, choice, key),
      );
      const saved = answer?.rows.find((one) => one.item_id === itemId);
      if (!answer || !saved) return;
      const { id, version } = answer.decision;
      const made: Made = {
        itemId,
        section,
        title,
        decision: { id, version },
      };
      update((held) => onFrom(held, made, latest.current.t));
      latest.current.onSaved(saved, made);
    },
    [update, write],
  );

  const undo = useCallback(
    async (made: Made) => {
      const { itemId, title, section, decision } = made;
      const send = (key: string) => latest.current.api.undo(decision, key);
      const answer = await write(
        { itemId, title, section, what: "undo", undoes: decision.id },
        ["undo", decision],
        (key) =>
          send(key).catch(async (cause: unknown) => {
            // The ticket was spent or too old: the row is read again, which brings a new one, and asked once more.
            if (errorReason(cause) !== "app_only") throw cause;
            await latest.current.api.readItem(itemId);
            return send(key);
          }),
      );
      if (!answer) return;
      update((held) => {
        const back =
          held.section === made.section
            ? standOn(held, itemId, held.openId !== undefined)
            : toSection(held, made.section, false, itemId);
        return say(
          wishFocus(
            {
              ...back,
              made: held.made.filter((one) => one.decision.id !== decision.id),
            },
            "row",
          ),
          latest.current.t.undone(title),
        );
      });
    },
    [update, write],
  );

  /** Ends the investigation early, closes the review or cancels it. */
  const finish = useCallback(
    async (to: FinishTo) => {
      const run = runOf(now.current);
      const { t: words } = latest.current;
      if (!run || now.current.busy) return;
      if (now.current.lost) {
        update((held) => say(held, `${words.lost}. ${words.lostText}`));
        return;
      }
      const signature = JSON.stringify(["finish", run.id, run.version, to]);
      pending.current = keyFor(pending.current, signature);
      update((held) => ({ ...held, busy: { what: to }, notice: undefined }));
      try {
        const overview = await latest.current.api.finish(
          run,
          to,
          pending.current.key,
        );
        pending.current = undefined;
        writes.current += 1;
        update((held) =>
          withOverview(outdated({ ...held, busy: undefined }), overview),
        );
      } catch (cause) {
        update((held) => ({ ...held, busy: undefined }));
        if (maybeConnection(cause)) return readFailed(cause);
        pending.current = undefined;
        const text =
          writeFailure(cause) === "forbidden"
            ? words.forbidden
            : words.finishFailed;
        update((held) => say({ ...held, notice: { text } }, text));
        await refresh().catch(readFailed);
      }
    },
    [readFailed, refresh, update],
  );

  /** Whether the poll's news is only what this app just wrote. */
  const onlyOwn = useCallback((ids: readonly string[]) => {
    const { ids: mine, until } = own.current;
    return Date.now() < until && ids.every((id) => mine.has(id));
  }, []);

  const moves = useMemo(
    () => ({
      say: (text: string) => update((held) => say(held, text)),
      stand: (itemId: string, open: boolean, focus = false) =>
        update((held) => {
          const next = standOn(held, itemId, open);
          return focus ? wishFocus(next, "row") : next;
        }),
      close: () =>
        update((held) =>
          held.changing
            ? { ...held, changing: undefined }
            : { ...held, openId: undefined },
        ),
      change: (changing: TriageState["changing"]) =>
        update((held) => ({ ...held, changing })),
      go: (key: SectionKey, focus: boolean, itemId?: string) =>
        update((held) => toSection(held, key, focus, itemId)),
      showNewer: (itemId: string) => update((held) => showNewer(held, itemId)),
    }),
    [update],
  );

  return {
    state,
    ...moves,
    decide,
    undo,
    finish,
    retry,
    refresh,
    readFailed,
    readDetail,
    onlyOwn,
  };
}
