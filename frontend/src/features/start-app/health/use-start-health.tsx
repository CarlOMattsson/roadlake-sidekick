import { useContext, type ReactNode, type RefObject } from "react";

import type { RoomTarget } from "../../mcp-apps/room-types";
import type { ReceiptState } from "../../mcp-apps/ui/receipt";
import { Row } from "../../mcp-apps/ui/row";
import { answersText, QuestionPanel } from "./check-in";
import { HealthLine, HeldRow } from "./health-line";
import { healthLabelsFor } from "./labels";
import { askedNow, momentAt, questionsAt } from "./model";
import { HealthHostContext, type HealthApi } from "./transport";
import { useCheckIn } from "./use-check-in";
import { useHealth } from "./use-health";
import "./health.css";

/** The parts of health on Start, each absent until there is something to show. */
export type StartHealthParts = {
  /** The question the phone asks right now, over the day's work while it stands. */
  ask?: ReactNode;
  /** Last night's sleep and today's movement (health-line.tsx), right over the pace they lead to. */
  line?: ReactNode;
  /** The row to the questions at any other time, or to the setup while data from a backup waits for an answer. */
  row?: ReactNode;
};

/** Reads health for Start and draws its parts. Without an `api` nothing is read, and there are none. */
export function useStartHealth({
  api,
  locale,
  refreshKey,
  receipt,
  titleRef,
  onNavigate,
}: {
  api?: HealthApi;
  locale: string;
  refreshKey?: number;
  receipt: ReceiptState;
  /** Start's heading: it takes the focus when the last question leaves. */
  titleRef: RefObject<HTMLElement | null>;
  onNavigate?: (target: RoomTarget) => void;
}): StartHealthParts {
  const health = useHealth(api, refreshKey);
  const host = useContext(HealthHostContext);
  const { read } = health;
  const t = healthLabelsFor(locale);
  const now = new Date();
  const asked = read && askedNow(read, now);
  const checkIn = useCheckIn(health, asked);
  const present = momentAt(now);
  const answered = answersText(useCheckIn(health, present), t);
  if (!read) return {};
  if (read.held) return { row: <HeldRow t={t} onOpen={host?.openSetup} /> };
  const { questions, next: question, answers, answer, skip } = checkIn;
  const open = (view: string, label: string) =>
    onNavigate && (() => onNavigate({ room: "start", view, label }));
  const leave = () => {
    if (questions.at(-1) === question) titleRef.current?.focus();
  };
  const ask = question && answer && (
    <QuestionPanel
      question={question}
      t={t}
      onPick={(step) => {
        leave();
        answer(question, step).then(
          () => {
            if (questions.at(-1) !== question) return;
            const all = { ...answers, [question.key]: step };
            receipt.show({
              message: t.saved(answersText({ questions, answers: all }, t)),
            });
          },
          () => receipt.show({ message: t.saveFailed, tone: "warning" }),
        );
      }}
      onSkip={() => {
        leave();
        skip(question);
      }}
    />
  );
  const toQuestions = open("check-in", t.howAreYou);
  return {
    ask,
    // Last night's number would colour the morning's answers, so it waits for them.
    line:
      ask && asked?.slot === "morning" ? null : (
        <HealthLine
          measured={read.measured}
          t={t}
          now={now}
          onOpen={open("health", t.title)}
        />
      ),
    row:
      !ask &&
      toQuestions &&
      health.record &&
      questionsAt(read, present.slot).length ? (
        <Row
          primary={t.howAreYou}
          secondary={
            answered ? (
              <span className="start-home-meta">{answered}</span>
            ) : undefined
          }
          navigates
          onOpen={toQuestions}
        />
      ) : null,
  };
}
