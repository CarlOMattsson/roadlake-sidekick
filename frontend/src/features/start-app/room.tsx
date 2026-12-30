/**
 * The Start room (room contract: mcp-apps/room-types.ts): what needs the owner now, and the suggestion inbox where what
 * the owner's automations propose is decided without a new turn of the model. Its views:
 *
 * - root, full: the home view (StartHomeView) on get_start, which leads to the inbox and the automations.
 *   Where the host cannot answer get_start, or the result that opened the room is a suggestion page, the root is the
 *   inbox as before. Inline the root is the inbox's card.
 * - `suggestions`: the inbox (SuggestionsInbox); inline, its card (SuggestionsCard).
 * - `suggestion`: one suggestion in full, the detail beside the inbox in a wide frame; inline, its decision card.
 * - `decided`: the receipt card of what Claude decided or undid in the chat; in the full view, the inbox.
 * - `automations`: the automations (AutomationsList), reached from the inbox's lead row and its ⋯.
 * - `automation`: one automation in full, with its runs and its approval (AutomationDetailView), beside the list in a
 *   wide frame; inline, a card that leads here for the approval (AutomationInlineCard).
 * - `priorities`: the owner's priorities board (PrioritiesCard, issue #62), reached from the home view's "Viktigast nu"
 *   line; inline, the same board as a card that fits one phone screen.
 * - `review`: the day's review, one card at a time (ReviewView), reached from the home view's row; inline, the same
 *   cards in the conversation.
 * - `health`: the last days of sleep, movement and own answers (HealthPage), reached from the home view's line and its ⋯;
 *   `check-in`: the questions of one part of the day by themselves. Neither exists where the server has health off.
 * - `facts`: the fact cards Claude proposes, where the owner chooses which to keep (FactProposalCard).
 *
 * Every read and write goes through `props.transport` (the host's tools/call): no credential and no request of its
 * own.
 */
import { useContext, useMemo } from "react";

import { appLocale } from "../mcp-apps/app-locale";
import { roomEnabled } from "../mcp-apps/enabled-rooms";
import type {
  HostSettingsEntry,
  RoomProps,
  RoomTarget,
} from "../mcp-apps/room-types";
import { controlEntry } from "../mcp-apps/ui/control-entry";
import { AppFrame } from "../mcp-apps/ui/layout";
import {
  DecidedCard,
  SuggestionInlineCard,
  SuggestionsCard,
} from "./suggestions/inbox-card";
import { SuggestionsInbox } from "./suggestions/inbox";
import { suggestionLabelsFor } from "./suggestions/labels";
import {
  isDecisions,
  isSuggestionDetail,
  isSuggestionPage,
  isUndo,
  suggestionIdOf,
  suggestionTitle,
  type SuggestionItem,
} from "./suggestions/model";
import { SuggestionDetailView } from "./suggestions/suggestion-detail";
import { createSuggestionTransport } from "./suggestions/transport";
import { AutomationInlineCard } from "./automations/automation-card";
import { AutomationDetailView } from "./automations/automation-detail";
import {
  AutomationsEntry,
  automationsTarget,
} from "./automations/automations-entry";
import { AutomationsList } from "./automations/automations-list";
import { automationLabelsFor } from "./automations/labels";
import {
  automationIdOf,
  isAutomationPage,
  isAutomationResult,
} from "./automations/model";
import { createAutomationTransport } from "./automations/transport";
import { HealthPage } from "./health/health-page";
import { momentOf } from "./health/model";
import { createToolHealth, HealthHostContext } from "./health/transport";
import { homeLabelsFor } from "./home/labels";
import { isStartHome } from "./home/model";
import { StartHomeView } from "./home/start-home";
import { createHomeTransport } from "./home/transport";
import { prefillOf } from "../mcp-apps/priority-prefill";
import { prioritiesLabelsFor } from "./priorities/labels";
import { isPrioritiesBoard } from "./priorities/model";
import { PrioritiesCard } from "./priorities/priorities-card";
import { createPrioritiesTransport } from "./priorities/transport";
import { FactProposalCard } from "./review/fact-proposal";
import { reviewViewLabelsFor } from "./review/labels";
import { isFactProposal, isReviewCounts } from "./review/model";
import { ReviewInlineCard, ReviewView } from "./review/review-view";
import { createReviewTransport } from "./review/transport";

export function StartRoom(props: RoomProps) {
  const { transport, onNavigate, mode } = props;
  const api = useMemo(() => createSuggestionTransport(transport), [transport]);
  const automations = useMemo(
    () => createAutomationTransport(transport),
    [transport],
  );
  const home = useMemo(() => createHomeTransport(transport), [transport]);
  const priorities = useMemo(
    () => createPrioritiesTransport(transport),
    [transport],
  );
  const review = useMemo(() => createReviewTransport(transport), [transport]);
  const healthHost = useContext(HealthHostContext);
  const health = useMemo(
    () =>
      healthHost === undefined ? createToolHealth(transport) : healthHost?.api,
    [healthHost, transport],
  );
  const locale = appLocale();
  const t = suggestionLabelsFor(locale);
  const ta = automationLabelsFor(locale);
  const th = homeLabelsFor(locale);
  const tp = prioritiesLabelsFor(locale);
  const automationsAt = automations.offered ? automationsTarget(ta) : undefined;
  const prioritiesAt: RoomTarget | undefined = priorities.offered
    ? { room: "start", view: "priorities", label: tp.title }
    : undefined;
  const tr = reviewViewLabelsFor(locale);
  const reviewAt: RoomTarget | undefined = review.offered
    ? { room: "start", view: "review", label: tr.title }
    : undefined;
  const initial = props.initialError ? undefined : props.initial;
  const full = mode === "full";

  const control: HostSettingsEntry | undefined = useMemo(() => {
    if (props.hostSettings) return props.hostSettings;
    if (!onNavigate || !roomEnabled("control")) return undefined;
    const entry = controlEntry(locale);
    return { label: entry.label, onOpen: () => onNavigate(entry.target) };
  }, [props.hostSettings, onNavigate, locale]);
  const openSuggestion = onNavigate
    ? (item: SuggestionItem) =>
        onNavigate({
          room: "start",
          view: "suggestion",
          id: item.id,
          label: suggestionTitle(item.effect, item.summary, t),
        })
    : undefined;

  /**
   * The full view, from an inline card: fullscreen where the host offers it, else (or when the host then refuses it) the
   * shell expands in place, since the full view is where a card sends the owner to read and approve.
   */
  const canOpenFull =
    props.fullscreenAvailable === true || props.onModeGranted !== undefined;
  const openFull = (target?: RoomTarget) => {
    if (props.fullscreenAvailable === true)
      void transport
        .requestDisplayMode("fullscreen")
        .catch(() => undefined)
        .then((granted) => {
          if (granted === "fullscreen") props.onModeGranted?.("full", target);
          else props.onModeGranted?.("full", target, { inPlace: true });
        });
    else props.onModeGranted?.("full", target);
  };
  const openRecord = onNavigate;

  const view = props.view;
  const frameMode = full ? "full" : "inline";

  if (view === "priorities")
    return (
      <AppFrame mode={frameMode}>
        <PrioritiesCard
          api={priorities}
          t={tp}
          mode={frameMode}
          initial={isPrioritiesBoard(initial) ? initial : undefined}
          prefill={prefillOf(initial)}
          refreshKey={props.refreshKey}
          sendMessage={props.sendMessage}
          updateModelContext={transport.updateModelContext}
        />
      </AppFrame>
    );

  // Off on the server (or not heard from yet), the home view stands in their place.
  if (health && (view === "health" || view === "check-in"))
    return (
      <AppFrame mode={frameMode}>
        <HealthPage
          api={health}
          view={view}
          asked={momentOf(props.initial)}
          locale={locale}
          refreshKey={props.refreshKey}
          onNavigate={onNavigate}
          onSetup={healthHost?.openSetup}
        />
      </AppFrame>
    );

  if (view === "review") {
    const counts = isReviewCounts(initial) ? initial : undefined;
    return (
      <AppFrame mode={frameMode}>
        {full ? (
          <ReviewView
            api={review}
            t={tr}
            initial={counts}
            onBack={props.onBack}
          />
        ) : (
          <ReviewInlineCard
            api={review}
            t={tr}
            initial={counts}
            onOpenFull={
              canOpenFull && reviewAt ? () => openFull(reviewAt) : undefined
            }
          />
        )}
      </AppFrame>
    );
  }
  if (view === "facts" && isFactProposal(initial))
    return (
      <section className="sidekick-start" aria-label={tr.factsKicker}>
        <AppFrame mode={frameMode}>
          <FactProposalCard
            key={initial.proposal_id}
            api={review}
            t={tr}
            proposal={initial}
          />
        </AppFrame>
      </section>
    );

  if (view === "automations")
    return (
      <AppFrame mode={frameMode}>
        <AutomationsList
          api={automations}
          t={ta}
          initial={isAutomationPage(initial) ? initial : undefined}
          refreshKey={props.refreshKey}
          onOpen={onNavigate}
          sendMessage={props.sendMessage}
        />
      </AppFrame>
    );
  const automationId =
    view === "automation" ? automationIdOf(initial) : undefined;
  const automation = isAutomationResult(initial)
    ? initial.automation
    : undefined;
  if (automationId !== undefined)
    return (
      <section className="sidekick-start start-detail" aria-label={ta.kicker}>
        <AppFrame mode={frameMode}>
          {full || !canOpenFull ? (
            <AutomationDetailView
              key={automationId}
              api={automations}
              t={ta}
              id={automationId}
              initial={automation}
              refreshKey={props.refreshKey}
            />
          ) : (
            <AutomationInlineCard
              key={automationId}
              api={automations}
              t={ta}
              id={automationId}
              initial={automation}
              refreshKey={props.refreshKey}
              onOpenFull={openFull}
            />
          )}
        </AppFrame>
      </section>
    );

  const id = view === "suggestion" ? suggestionIdOf(initial) : undefined;

  if (view === "suggestion" && id !== undefined) {
    const detail = isSuggestionDetail(initial) ? initial.suggestion : undefined;
    if (!full && detail)
      return (
        <SuggestionInlineCard
          api={api}
          t={t}
          detail={detail}
          onOpenFull={canOpenFull ? openFull : undefined}
          onOpenRecord={openRecord}
        />
      );
    return (
      <section className="sidekick-start start-detail" aria-label={t.kicker}>
        <AppFrame mode={full ? "full" : "inline"}>
          <SuggestionDetailView
            key={id}
            api={api}
            t={t}
            id={id}
            initial={detail}
            refreshKey={props.refreshKey}
            onOpenRecord={openRecord}
          />
        </AppFrame>
      </section>
    );
  }

  const decided = isUndo(initial)
    ? ({ undone: true } as const)
    : isDecisions(initial)
      ? initial
      : undefined;
  if (!full && view === "decided" && decided)
    return (
      <DecidedCard
        t={t}
        result={decided}
        onOpenFull={canOpenFull ? () => openFull() : undefined}
      />
    );

  const page = isSuggestionPage(initial) ? initial : undefined;
  if (full && view === undefined && home.offered && !page)
    return (
      <AppFrame mode="full">
        <StartHomeView
          api={home}
          t={th}
          initial={isStartHome(initial) ? initial : undefined}
          refreshKey={props.refreshKey}
          onNavigate={onNavigate}
          sendMessage={props.sendMessage}
          control={control}
          suggestions={{ room: "start", view: "suggestions", label: t.title }}
          automations={automationsAt}
          priorities={prioritiesAt}
          review={reviewAt}
          health={health}
          healthNeedsStart={healthHost === undefined}
          aside={
            <SuggestionsInbox
              api={api}
              t={t}
              refreshKey={props.refreshKey}
              onOpenSuggestion={openSuggestion}
              onOpenRecord={openRecord}
            />
          }
        />
      </AppFrame>
    );
  if (!full)
    return (
      <SuggestionsCard
        api={api}
        t={t}
        initial={page}
        onOpenFull={canOpenFull ? openFull : undefined}
        onOpenRecord={openRecord}
      />
    );
  return (
    <AppFrame mode="full">
      <SuggestionsInbox
        api={api}
        t={t}
        initial={page}
        refreshKey={props.refreshKey}
        control={control}
        automations={
          automations.offered && onNavigate
            ? {
                label: ta.entry,
                onOpen: () => onNavigate(automationsTarget(ta)),
              }
            : undefined
        }
        lead={
          automations.offered && onNavigate ? (
            <AutomationsEntry
              api={automations}
              t={ta}
              refreshKey={props.refreshKey}
              onOpen={onNavigate}
            />
          ) : undefined
        }
        onOpenSuggestion={openSuggestion}
        onOpenRecord={openRecord}
      />
    </AppFrame>
  );
}
