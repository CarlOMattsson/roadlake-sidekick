import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";

import { DraftPane } from "@/features/communications-app/draft-pane";
import type { DraftSurroundings } from "@/features/communications-app/draft-notices";
import {
  editorFrom,
  type DraftEditor,
} from "@/features/communications-app/draft-state";
import {
  openDraft,
  sentDraft,
} from "@/features/communications-app/server-draft";
import {
  communicationsSv,
  type CommunicationsLabels,
} from "@/features/communications-app/labels";
import type {
  Decision,
  Draft,
  DraftHead,
  ItemDetail,
} from "@/features/communications-app/transport";
import type { HeadOutcome } from "@/features/communications-app/head-forms";
import { useHeadForm } from "@/features/communications-app/use-head-form";
import type { DraftEditorApi } from "@/features/communications-app/use-draft-editor";
import type { UncertainWrite } from "@/features/mcp-apps/uncertain-writes";
import { draftRecord, TARGET } from "./draft-fixtures";

// The open draft of a matter in jsdom, as the owner meets it: what draft-review.test.tsx and draft-delivery.test.tsx share.
// Fake timers are the test's own (a tap waits SETTLE_MS after the text changed). Synthetic text.

export const ALL: readonly Decision[] = ["approve", "revoke", "reopen"];
/** The matter's id, as get_communication_item reads it. */
export const MATTER = "019f1000-0000-7000-8000-00000000c001";

export const item = (overrides: Partial<ItemDetail> = {}) =>
  ({
    state: "open",
    source_reference: {
      provider: TARGET.provider,
      kind: TARGET.kind,
      title: "Tråden om offerten",
      url: TARGET.url,
    },
    ...overrides,
  }) as ItemDetail;

/** A decision whose answer was lost, as uncertain-writes.ts keeps it. */
export const openApproval = (
  state: UncertainWrite["state"] = "unknown",
): UncertainWrite => ({
  operation: "decide_communication_draft",
  key: "k-1",
  at: 0,
  object: "item-1",
  action: "approve",
  state,
  checking: false,
  checkFailed: false,
});

export function show(
  draft: Partial<Draft> = {},
  options: {
    decisions?: readonly Decision[];
    editor?: Partial<DraftEditor>;
    uncertain?: UncertainWrite;
    /** The view cannot ask Claude (the phone): no sendMessage. */
    noChat?: boolean;
    around?: DraftSurroundings;
    labels?: CommunicationsLabels;
  } = {},
) {
  const record = draftRecord(draft);
  const server = openDraft(
    [record],
    "decisions" in options ? options.decisions : ALL,
  );
  const saveHead = vi.fn<(head: DraftHead) => Promise<HeadOutcome>>();
  const api: Omit<DraftEditorApi, "head"> = {
    editor: { ...editorFrom(server), ...options.editor },
    type: vi.fn(),
    save: vi.fn(),
    decide: vi.fn(),
    keepMine: vi.fn(),
    takeTheirs: vi.fn(),
    seen: vi.fn(),
    summary: vi.fn(),
    uncertain: options.uncertain,
    check: "idle",
    checkDecision: vi.fn(),
    retryDecision: vi.fn(),
  };
  const sendMessage = vi.fn(() => Promise.resolve(true));
  const labels = options.labels ?? communicationsSv;
  function Pane({ with_ }: { with_: typeof api }) {
    const { server: now, stale } = with_.editor;
    const head = useHeadForm(MATTER, now, stale, saveHead);
    return (
      <DraftPane
        labels={labels}
        draft={{ ...with_, head }}
        sent={server ? null : sentDraft([record])}
        item={item()}
        sendMessage={options.noChat ? undefined : sendMessage}
        {...options.around}
      />
    );
  }
  const pane = (with_: typeof api) => <Pane with_={with_} />;
  const view = render(pane(api));
  return {
    api,
    saveHead,
    sendMessage,
    labels,
    update: (editor: Partial<DraftEditor>) =>
      view.rerender(pane({ ...api, editor: { ...api.editor, ...editor } })),
  };
}

export const button = (name: string | RegExp) =>
  screen.getByRole("button", { name });
/** Past the time a tap must wait after the text or state on screen changed. */
export const settle = () => act(() => vi.advanceTimersByTimeAsync(700));
export const user = () =>
  userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
