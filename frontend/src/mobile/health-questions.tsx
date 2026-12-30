/**
 * The questions about how the owner is: the yes to storing the answers, then which parts of the day bring them and from
 * what time. A question goes away by itself, so its time says when.
 */
import { useId } from "react";

import { Button } from "@/features/mcp-apps/ui/button";
import { Switch } from "@/features/mcp-apps/ui/switch";
import {
  inLocale,
  questionsAt,
  SLOTS,
  type Slot,
} from "@/features/start-app/health/model";
import { ConfirmDelete } from "./attention-delete";
import { HEALTH_QUESTION_HOURS, type HealthQuestion } from "./health-native";
import { clockOf, minutesOf } from "./clock";
import { PurposeNote } from "./health-consent";
import {
  HealthStep,
  useHealthAction,
  type HealthOverview,
  type HealthSetupContext,
} from "./health-parts";

/** How long the questions of each part of the day stand: the length of the hours offered at first. */
const lengthOf = (slot: Slot) =>
  HEALTH_QUESTION_HOURS[slot].until - HEALTH_QUESTION_HOURS[slot].from;

/** The phone's question for one part of the day: the first of its pair, in the server's words. */
export function askFor(
  { server }: HealthOverview,
  slot: Slot,
  from: number,
): HealthQuestion | undefined {
  const first = questionsAt(server, slot)[0];
  return (
    first && {
      slot,
      instrument: first.instrument,
      version: first.instrument_version,
      from,
      until: Math.min(from + lengthOf(slot), 1440),
      everyDays: 1,
      text: first.text,
    }
  );
}

export function QuestionsStep({
  context,
  back,
  onBack,
  onTurnedOn,
}: {
  context: HealthSetupContext;
  back: string;
  onBack: () => void;
  /** The questions were turned on: whether Claude may read the answers is asked next. */
  onTurnedOn: () => void;
}) {
  const { plugin, overview, reload, t, locale } = context;
  const { busy, run, notice } = useHealthAction(context, reload);
  const { asking, server, status } = overview;
  const { storage } = status.checkIns;
  const paused = storage === "paused";
  const id = useId();
  if (storage !== "on" && !paused) {
    if (!server) return null;
    const { texts, consent_version: version } = server.consents;
    const asked = (["morning", "evening"] as const).flatMap((slot) =>
      questionsAt(server, slot),
    );
    return (
      <HealthStep
        title={t.questions.title}
        back={back}
        onBack={onBack}
        locale={locale}
      >
        <p className="mobile-settings__text">
          {t.questions.what(questionsAt(server, "morning").length)}
        </p>
        <ul className="mobile-health__asked">
          {asked.map((question) => (
            <li key={`${question.instrument}/${question.key}`}>
              {inLocale(question.text, locale)}
            </li>
          ))}
        </ul>
        <ul className="mobile-health__statements">
          {texts.check_ins.map((text) => (
            <li key={text.en}>{inLocale(text, locale)}</li>
          ))}
        </ul>
        <div className="mobile-settings__actions">
          <Button
            variant="primary"
            aria-disabled={busy || undefined}
            onClick={() =>
              run(async () => {
                await plugin.allow({ purpose: "check_ins", version });
                await plugin.setQuestions({
                  questions: SLOTS.filter(
                    (slot) => HEALTH_QUESTION_HOURS[slot].on,
                  ).flatMap(
                    (slot) =>
                      askFor(
                        overview,
                        slot,
                        HEALTH_QUESTION_HOURS[slot].from,
                      ) ?? [],
                  ),
                });
                onTurnedOn();
              })
            }
          >
            {t.questions.yes}
          </Button>
          <Button variant="quiet" onClick={onBack}>
            {t.noThanks}
          </Button>
        </div>
        {notice}
        <PurposeNote text={texts.intended_purpose} context={context} />
      </HealthStep>
    );
  }
  const change = (slot: Slot, from: number | undefined) => {
    const others = asking.questions.filter((item) => item.slot !== slot);
    const next = from === undefined ? undefined : askFor(overview, slot, from);
    if (from !== undefined && !next) return;
    run(() =>
      plugin
        .setQuestions({ questions: next ? [...others, next] : others })
        .then(reload),
    );
  };
  return (
    <HealthStep
      title={t.questions.title}
      back={back}
      onBack={onBack}
      locale={locale}
    >
      {asking.mode === "paused" && !paused ? (
        <div className="mobile-health__notice">
          <p className="mobile-settings__text">{t.questions.quiet}</p>
          <Button
            variant="secondary"
            onClick={() => run(() => plugin.resumeQuestions().then(reload))}
          >
            {t.questions.askAgain}
          </Button>
        </div>
      ) : null}
      {paused ? (
        <p role="status" className="mobile-settings__meta">
          {t.states.paused}
        </p>
      ) : (
        <>
          <h3 className="mobile-settings__section">
            {t.questions.timesHeading}
          </h3>
          {SLOTS.map((slot) => {
            const own = asking.questions.find((item) => item.slot === slot);
            const name = t.questions.slot[slot];
            return (
              <div key={slot} className="mobile-health__slot">
                <span className="mobile-settings__text">{name}</span>
                <Switch
                  checked={own !== undefined}
                  label={name}
                  disabled={!server}
                  onChange={(on) =>
                    change(
                      slot,
                      on ? HEALTH_QUESTION_HOURS[slot].from : undefined,
                    )
                  }
                />
                {own ? (
                  <div className="mobile-health__time">
                    <input
                      type="time"
                      aria-label={t.questions.from(name)}
                      aria-describedby={`${id}-${slot}`}
                      value={clockOf(own.from)}
                      disabled={!server}
                      onChange={({ target }) => {
                        // Emptied in the phone's own picker: the time saved before still holds.
                        if (target.value) change(slot, minutesOf(target.value));
                      }}
                    />
                    <p id={`${id}-${slot}`} className="mobile-settings__meta">
                      {t.questions.until(clockOf(own.until % 1440))}
                    </p>
                  </div>
                ) : null}
              </div>
            );
          })}
          {asking.questions.length === 0 ? (
            <p className="mobile-settings__meta">{t.questions.none}</p>
          ) : asking.notificationsAllowed ? null : (
            <p className="mobile-settings__meta">{t.questions.notAllowed}</p>
          )}
        </>
      )}
      <div className="mobile-settings__actions">
        <Button
          variant="secondary"
          aria-disabled={busy || undefined}
          onClick={() =>
            run(() =>
              plugin
                .pause({ purpose: "check_ins", paused: !paused })
                .then(reload),
            )
          }
        >
          {paused ? t.resume : t.pause}
        </Button>
      </div>
      {notice}
      <p className="mobile-settings__meta">{t.questions.pauseMeans}</p>
      <div className="mobile-health__delete">
        <ConfirmDelete
          label={t.deleteData}
          question={[t.deleteAnswersQuestion, t.backups]}
          labels={t}
          locale={locale}
          onDelete={() =>
            plugin.deleteData({ category: "check_ins" }).then(() => true)
          }
          onDeleted={() => void reload()}
        />
        <ConfirmDelete
          label={t.withdrawAnswers}
          question={[t.withdrawAnswersQuestion, t.backups]}
          labels={t}
          locale={locale}
          onDelete={async () => {
            await plugin.setQuestions({ questions: [] });
            await plugin.withdraw({ purpose: "check_ins" });
            return true;
          }}
          onDeleted={() => void reload().then(onBack)}
        />
      </div>
    </HealthStep>
  );
}
