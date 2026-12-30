import { useCallback, useMemo, useState } from "react";

import { appLocale } from "../../mcp-apps/app-locale";
import type { RoomProps } from "../../mcp-apps/room-types";
import { Card } from "../../mcp-apps/ui/card";
import { OpenLink } from "../../mcp-apps/ui/open-link";
import { Progress } from "../../mcp-apps/ui/progress";
import {
  ErrorNotice,
  Skeleton,
  toolResultCause,
} from "../../mcp-apps/ui/states";
import { useRead } from "../../mcp-apps/ui/use-read";
import type { WorkLabels } from "../shared/labels";
import type { WorkTransport } from "../transport/transport";
import { Ended, NoRun } from "./triage-ends";
import { triageLabelsFor, type TriageLabels } from "./triage-labels";
import { decidedIn } from "./triage-model";
import { TriageReview } from "./triage-review";
import {
  createTriageTransport,
  triageOverviewOf,
  type TriageOverview,
  type TriageTransport,
} from "./triage-transport";

/**
 * The view a get_triage_run result opens, and Work's row leads to: the review in full, or its card in the conversation.
 * A result of another run starts the review over; the same run again is read in place.
 */
export function TriageRoom({
  room,
  work,
  workLabels,
  onOpen,
}: {
  room: RoomProps;
  work: WorkTransport;
  workLabels: WorkLabels;
  /** Opens the card in full. */
  onOpen: () => void;
}) {
  const { call, holdsDecision, supportsTool, surface } = room.transport;
  const api = useMemo(
    () => createTriageTransport({ call, holdsDecision, supportsTool, surface }),
    [call, holdsDecision, supportsTool, surface],
  );
  const labels = triageLabelsFor(appLocale());
  const failure = room.initialError ? toolResultCause(room.initial) : undefined;
  const initial = failure ? undefined : triageOverviewOf(room.initial);
  if (room.mode !== "full")
    return (
      <TriageCard
        key={room.resultId}
        room={room}
        api={api}
        initial={initial}
        failure={failure}
        labels={labels}
        onOpen={onOpen}
      />
    );
  return (
    <TriageReview
      key={initial?.run?.id ?? (failure ? `failed:${room.resultId}` : "read")}
      room={room}
      api={api}
      initial={initial}
      failure={failure}
      labels={labels}
      work={work}
      workLabels={workLabels}
    />
  );
}

/** The run in the conversation: where it stands, and the way into the review. Nothing is decided on the card. */
function TriageCard({
  room,
  api,
  initial,
  failure,
  labels: t,
  onOpen,
}: {
  room: RoomProps;
  api: TriageTransport;
  initial: TriageOverview | undefined;
  failure: unknown;
  labels: TriageLabels;
  onOpen: () => void;
}) {
  const runId = initial?.run?.id ?? room.toolArgs?.id;
  const readRun = useCallback(() => api.readRun(runId), [api, runId]);
  // The error that opened the card stands until the owner asks for the run again.
  const [asked, setAsked] = useState(failure === undefined);
  const [read, retry] = useRead(
    asked ? readRun : undefined,
    room.refreshKey,
    initial,
  );
  const shown: typeof read = asked ? read : { phase: "failed", cause: failure };
  const { sendMessage } = room;
  const chat = sendMessage && {
    onSend: (text: string) => void sendMessage(text),
  };
  const run = shown.phase === "ready" ? shown.value.run : undefined;
  const chapters = shown.phase === "ready" ? shown.value.chapters : [];
  const toCheck = chapters
    .filter((tally) => tally.chapter === "check_yourself")
    .reduce((sum, tally) => sum + tally.proposed, 0);
  const open = run && (run.state === "ready" || run.state === "investigating");
  return (
    <section className="sidekick-work" aria-label={t.title}>
      <Card
        className="work-compact-card"
        eyebrow={`${t.appName} · ${t.title}`}
        aria-label={t.title}
      >
        {shown.phase === "failed" ? (
          <ErrorNotice
            locale={t.dateLocale}
            subject="work:triage"
            cause={shown.cause}
            onRetry={asked ? retry : () => setAsked(true)}
          />
        ) : shown.phase === "reading" ? (
          <Skeleton />
        ) : !run ? (
          <NoRun labels={t} {...chat} />
        ) : !open ? (
          <Ended run={run} labels={t} shown {...chat} />
        ) : run.state === "investigating" ? (
          <Progress
            layout="bar"
            done={run.task_total - run.not_investigated}
            total={run.task_total}
            label={t.investigated(
              run.task_total - run.not_investigated,
              run.task_total,
            )}
          />
        ) : (
          <>
            <Progress
              layout="bar"
              done={decidedIn(run)}
              total={run.task_total - run.not_investigated}
              label={t.progress(
                decidedIn(run),
                run.task_total - run.not_investigated,
              )}
            />
            {toCheck > 0 ? (
              <p className="work-compact-status">{t.cardCheck(toCheck)}</p>
            ) : null}
          </>
        )}
        {open ? <OpenLink label={t.open} onOpen={onOpen} /> : null}
      </Card>
    </section>
  );
}
