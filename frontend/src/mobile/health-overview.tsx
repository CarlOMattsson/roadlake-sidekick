/**
 * The health screen's first page: the choice to begin with while nothing is on, else the state of each part in words,
 * and restored data that waits for its answer.
 */
import { useMemo } from "react";

import { Button } from "@/features/mcp-apps/ui/button";
import { workDate } from "@/features/mcp-apps/ui/due";
import { ChevronRightIcon } from "@/features/mcp-apps/ui/icons";
import { ErrorNotice } from "@/features/mcp-apps/ui/states";
import { MEASURED } from "@/features/start-app/health/model";
import { ConfirmDelete } from "./attention-delete";
import { clockOf } from "./clock";
import type { HealthCategory, HealthPurpose } from "./health-native";
import {
  consentOf,
  listed,
  useHealthAction,
  type HealthSetupContext,
  type HealthStepAt,
} from "./health-parts";
import type { HeldHealth } from "./health-server";

/** What "Sleep and movement" stands for. The heart's two are chosen by themselves. */
const SLEEP_AND_MOVEMENT: readonly HealthCategory[] = [
  "sleep",
  "steps",
  "distance",
  "active_minutes",
  "exercise",
];

/** The state of everything in words, each row a way in. */
export function HealthOverviewList({
  context,
  said,
  onEnter,
}: {
  context: HealthSetupContext;
  said?: string;
  onEnter: (step: HealthStepAt) => void;
}) {
  const { overview, plugin, t, words, locale, reload } = context;
  const { status, asking, server, refused } = overview;
  const { run, notice } = useHealthAction(context);
  const held = server?.consents.held;
  if (held) return <Held context={context} held={held} />;
  // Nothing is on here, and nothing can be until the phone holds the right.
  if (refused && status.feature === "off") return <Refused context={context} />;
  const name = (purpose: HealthPurpose) =>
    purpose === "check_ins"
      ? t.questions.title
      : purpose === "claude_measured"
        ? t.claude.measured
        : purpose === "claude_own_answers"
          ? t.claude.own
          : words.category[purpose];
  const stored = status.categories.filter(({ storage }) => storage !== "off");
  const { availability } = status;
  const answers = status.checkIns.storage;
  const stateOf = ({
    category,
    storage,
    state,
  }: (typeof status.categories)[number]): string => {
    if (storage === "deleting") return t.states.deleting;
    if (consentOf(overview, category) === "outdated") return t.states.outdated;
    if (storage === "off") return t.states.off;
    if (storage === "paused") return t.states.paused;
    return {
      off: t.states.on,
      ready: t.states.on,
      unavailable: t.states.unavailable,
      not_allowed: t.states.notAllowed,
      no_data: t.states.noData,
      failed: t.states.readFailed,
    }[state];
  };
  const open = (category: HealthCategory, storage: string) => {
    if (storage === "deleting") return undefined;
    const on =
      storage !== "off" && consentOf(overview, category) !== "outdated";
    if (on) return () => onEnter({ at: "category", category });
    return server && availability === "available"
      ? () => onEnter({ at: "read", categories: [category] })
      : undefined;
  };
  const askedText =
    answers === "deleting"
      ? t.states.deleting
      : consentOf(overview, "check_ins") === "outdated"
        ? t.states.outdated
        : answers === "off"
          ? t.states.off
          : answers === "paused" || asking.mode === "paused"
            ? t.states.paused
            : asking.questions.length
              ? [...asking.questions]
                  .sort((a, b) => a.from - b.from)
                  .map(
                    ({ slot, from }) =>
                      `${t.questions.slot[slot]} ${clockOf(from)}`,
                  )
                  .join(" · ")
              : t.states.on;
  const claude = (["claude_measured", "claude_own_answers"] as const).filter(
    (purpose) =>
      server &&
      ((purpose === "claude_measured"
        ? stored.length > 0
        : answers === "on" || answers === "paused") ||
        consentOf(overview, purpose) === "active"),
  );
  return (
    <>
      {said ? (
        <p role="status" className="mobile-settings__text">
          {said}
        </p>
      ) : null}
      {server ? null : refused ? (
        <Refused context={context} />
      ) : (
        <ErrorNotice
          locale={locale}
          message={t.offline}
          placement="row"
          onRetry={() => void reload()}
        />
      )}
      {status.deleting.length ? (
        <p role="status" className="mobile-settings__text">
          {t.deleting(listed(status.deleting.map(name), locale))}
        </p>
      ) : null}
      {availability === "available" ? null : (
        <div className="mobile-health__notice">
          <p className="mobile-settings__text">
            {t.availability[availability]}
          </p>
          {availability === "old_android" ? null : (
            <Button
              variant="secondary"
              onClick={() => run(() => plugin.openSettings())}
            >
              {t.getHealthConnect[availability]}
            </Button>
          )}
          {notice}
        </div>
      )}
      {stored.length === 0 ? (
        availability === "available" ? (
          <>
            <p className="mobile-settings__text">{t.empty}</p>
            <div className="mobile-settings__actions">
              <Button
                variant="primary"
                aria-disabled={!server || undefined}
                onClick={() => {
                  if (server)
                    onEnter({ at: "read", categories: SLEEP_AND_MOVEMENT });
                }}
              >
                {t.sleepAndMovement}
              </Button>
              <Button
                variant="quiet"
                aria-disabled={!server || undefined}
                onClick={() => {
                  if (server) onEnter({ at: "choose" });
                }}
              >
                {t.chooseMyself}
              </Button>
            </div>
          </>
        ) : null
      ) : (
        <>
          <h3 className="mobile-settings__section">{t.measuredHeading}</h3>
          <div>
            {MEASURED.flatMap(
              (category) =>
                status.categories.find((item) => item.category === category) ??
                [],
            ).map((item) => (
              <StateRow
                key={item.category}
                name={words.category[item.category]}
                state={stateOf(item)}
                onOpen={open(item.category, item.storage)}
              />
            ))}
          </div>
        </>
      )}
      <h3 className="mobile-settings__section">{words.howAreYou}</h3>
      <div>
        <StateRow
          name={t.questions.title}
          state={askedText}
          onOpen={
            answers === "deleting" || (!server && answers === "off")
              ? undefined
              : () => onEnter({ at: "questions" })
          }
        />
      </div>
      {claude.length ? (
        <>
          <h3 className="mobile-settings__section">{t.claude.heading}</h3>
          <div>
            {claude.map((purpose) => {
              const consent = consentOf(overview, purpose);
              return (
                <StateRow
                  key={purpose}
                  name={name(purpose)}
                  state={
                    t.states[
                      consent === "active" || consent === "paused"
                        ? consent === "active"
                          ? "on"
                          : "paused"
                        : consent === "outdated"
                          ? "outdated"
                          : "off"
                    ]
                  }
                  onOpen={
                    status.deleting.includes(purpose)
                      ? undefined
                      : () => onEnter({ at: "claude", purpose })
                  }
                />
              );
            })}
          </div>
        </>
      ) : null}
      <p className="mobile-settings__meta mobile-health__purpose">
        {words.purpose}
      </p>
    </>
  );
}

/** A row with a name and its state in words; with a way in it is a button. */
function StateRow({
  name,
  state,
  onOpen,
}: {
  name: string;
  state: string;
  onOpen?: () => void;
}) {
  const text = (
    <span>
      {name} <span className="mobile-settings__meta">{state}</span>
    </span>
  );
  return onOpen ? (
    <button
      type="button"
      className="mobile-settings__row mobile-health__row"
      onClick={onOpen}
    >
      {text}
      <ChevronRightIcon />
    </button>
  ) : (
    <p className="mobile-settings__row mobile-health__row">{text}</p>
  );
}

/** This phone may not use health on the server: what that means and the two ways on. It is not an error of the phone. */
function Refused({ context }: { context: HealthSetupContext }) {
  const { t, plugin, reload } = context;
  const { busy, run, notice } = useHealthAction(context);
  return (
    <div className="mobile-health__notice">
      <p className="mobile-settings__text">{t.refused.text}</p>
      <p className="mobile-settings__meta">{t.refused.ways}</p>
      <Button
        variant="secondary"
        aria-disabled={busy || undefined}
        onClick={() => run(() => plugin.refresh().then(reload))}
      >
        {t.refused.again}
      </Button>
      {notice}
    </div>
  );
}

/** Data that came back with a restore: nothing is used until the owner has answered this one question. */
function Held({
  context,
  held,
}: {
  context: HealthSetupContext;
  held: HeldHealth;
}) {
  const { t, words, locale, plugin, reload } = context;
  const { busy, run, notice } = useHealthAction(context, reload);
  const now = useMemo(() => new Date(), []);
  const answer = (choice: "keep" | "delete") =>
    plugin.answerHeld({ answer: choice }).then(reload);
  return (
    <>
      <h3 className="mobile-settings__section">{t.held.heading}</h3>
      <p className="mobile-settings__text">
        {t.held.text(
          held.rows,
          listed(
            held.categories.map((category) =>
              category === "check_ins"
                ? words.ownAnswers
                : words.category[category],
            ),
            locale,
          ),
          held.newest_day
            ? workDate(held.newest_day, now, words.dateLocale, {
                inline: true,
                relative: false,
              })
            : undefined,
        )}
      </p>
      <dl className="mobile-health__choices">
        <dt>{t.held.keep}</dt>
        <dd>{t.held.keepMeans}</dd>
        <dt>{t.held.remove}</dt>
        <dd>{t.held.removeMeans}</dd>
      </dl>
      <div className="mobile-settings__actions">
        <Button
          variant="primary"
          aria-disabled={busy || undefined}
          onClick={() => run(() => answer("keep"))}
        >
          {t.held.keep}
        </Button>
      </div>
      {notice}
      <ConfirmDelete
        label={t.held.remove}
        question={[t.held.removeQuestion, t.backups]}
        labels={t}
        locale={locale}
        onDelete={() => answer("delete").then(() => true)}
        onDeleted={() => undefined}
      />
    </>
  );
}
