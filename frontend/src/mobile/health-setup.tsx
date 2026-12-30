/**
 * Hälsa in the phone's settings (ADR-018 section 4): what is read, stored and shown to Claude, one purpose at a time. At
 * first it is one choice, "Sleep and movement" or the owner's own; then the yeses in turn (health-consent.tsx). After
 * that it is a list with the state of each category in words, where a row leads to pausing, deleting and stopping
 * (health-category.tsx), the questions (health-questions.tsx) and Claude's two. The screen is there only while the
 * server has the health features on.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import type { AppLocale } from "@/features/mcp-apps/app-locale";
import { Button } from "@/features/mcp-apps/ui/button";
import { AppFrame } from "@/features/mcp-apps/ui/layout";
import { ErrorNotice } from "@/features/mcp-apps/ui/states";
import { useRead } from "@/features/mcp-apps/ui/use-read";
import { MEASURED } from "@/features/start-app/health/model";
import { CategoryStep } from "./health-category";
import { ClaudeStep, ReadStep, StoreStep } from "./health-consent";
import type { HealthCategory } from "./health-native";
import {
  consentOf,
  contextLabels,
  HealthStep,
  type ClaudePurpose,
  type HealthOverview,
  type HealthStepAt,
  type HealthSetupContext,
} from "./health-parts";
import { QuestionsStep } from "./health-questions";
import { lacksRight, readConsents, readQuestions } from "./health-server";
import { HealthOverviewList } from "./health-overview";
import type { PhoneHealth } from "./use-health-host";
import "./settings-panel.css";
import "./attention-screen.css";
import "./health-setup.css";

export function HealthSetup({
  phone: { native, plugin },
  locale,
  refreshKey,
  back,
  onBack,
  registerBack,
  onChanged,
}: {
  phone: PhoneHealth;
  locale: AppLocale;
  /** Changes when the app comes back to the foreground: the owner may have been in Android's settings. */
  refreshKey: number;
  /** What Back leads to: the settings, or the health view. */
  back: string;
  onBack: () => void;
  /** Tells the app what system Back does first: it leaves the step in, when there is one, and says so with true. */
  registerBack?: (handler: (() => boolean) | undefined) => void;
  /** Something was turned on, off or deleted: the rooms read health again. */
  onChanged: () => void;
}) {
  const { t, words } = contextLabels(locale);
  const read = useCallback(async (): Promise<HealthOverview> => {
    const [status, asking, server] = await Promise.all([
      plugin.status(),
      plugin.questions(),
      // Without the server the phone's own part still stands: a pause and a withdrawal wait in its queue.
      Promise.all([readConsents(native), readQuestions(native)]).then(
        ([consents, questions]) => ({ server: { consents, questions } }),
        (error: unknown) => ({ refused: lacksRight(error) }),
      ),
    ]);
    return { status, asking, ...server };
  }, [native, plugin]);
  const [state, retry, replace] = useRead(read, refreshKey);
  const reload = useCallback(
    () =>
      read().then(
        (value) => {
          replace(value);
          onChanged();
          return value;
        },
        () => undefined,
      ),
    [read, replace, onChanged],
  );
  // The server is asked when the screen opens and on every return; what the phone knew is shown meanwhile.
  useEffect(() => {
    let live = true;
    plugin.refresh().then(
      () => (live ? reload() : undefined),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [plugin, refreshKey, reload]);
  const [step, setStep] = useState<HealthStepAt>();
  /** What was just decided, on the list's first line. */
  const [said, setSaid] = useState<string>();
  const enter = (next: HealthStepAt) => {
    setSaid(undefined);
    setStep(next);
  };
  const leave = useCallback(() => setStep(undefined), []);
  // System Back takes the step's own Back, which may have something to turn off first.
  const stepRoot = useRef<HTMLDivElement>(null);
  const inStep = step !== undefined;
  useLayoutEffect(() => {
    if (!inStep) return undefined;
    registerBack?.(() => {
      const button = stepRoot.current?.querySelector<HTMLButtonElement>(
        ".sk-back-header button",
      );
      if (button) button.click();
      else leave();
      return true;
    });
    return () => registerBack?.(undefined);
  }, [inStep, registerBack, leave]);

  // Under Hälsa itself the screen is named by what it holds.
  const title = back === words.title ? words.settings : words.title;
  const frame = (children: ReactNode) => (
    <HealthStep title={title} back={back} onBack={onBack} locale={locale}>
      {children}
    </HealthStep>
  );
  let content: ReactNode;
  if (state.phase === "reading")
    content = frame(
      <p role="status" className="mobile-settings__meta">
        {t.loading}
      </p>,
    );
  else if (state.phase === "failed")
    content = frame(
      <ErrorNotice
        locale={locale}
        message={t.failed}
        placement="row"
        onRetry={retry}
      />,
    );
  else {
    const overview = state.value;
    const context: HealthSetupContext = {
      plugin,
      overview,
      locale,
      t,
      words,
      reload,
    };
    const inside = { context, back: title, onBack: leave };
    /** After a yes to storing or to the questions, Claude is asked about once, when it is not already let in. */
    const thenClaude = (purpose: ClaudePurpose) =>
      void reload().then((next) =>
        setStep(
          next && consentOf(next, purpose) === "active"
            ? undefined
            : { at: "claude", purpose },
        ),
      );
    if (!step)
      content = frame(
        <HealthOverviewList context={context} said={said} onEnter={enter} />,
      );
    else if (step.at === "choose")
      content = (
        <ChooseStep
          {...inside}
          onChosen={(categories) => setStep({ at: "read", categories })}
        />
      );
    else if (step.at === "read")
      content = (
        <ReadStep
          {...inside}
          categories={step.categories}
          onAllowed={(categories, refused) =>
            void reload().then(() =>
              setStep({ at: "store", categories, refused }),
            )
          }
        />
      );
    else if (step.at === "store")
      content = (
        <StoreStep
          {...inside}
          categories={step.categories}
          refused={step.refused}
          onDone={(stored) => {
            if (stored) return thenClaude("claude_measured");
            setSaid(t.noStored);
            void reload().then(leave);
          }}
        />
      );
    else if (step.at === "claude")
      content = (
        <ClaudeStep
          {...inside}
          purpose={step.purpose}
          on={consentOf(overview, step.purpose) === "active"}
          onDone={() => void reload().then(leave)}
        />
      );
    else if (step.at === "category")
      content = <CategoryStep {...inside} category={step.category} />;
    else
      content = (
        <QuestionsStep
          {...inside}
          onTurnedOn={() => thenClaude("claude_own_answers")}
        />
      );
  }
  return (
    <AppFrame mode="full">
      <div ref={stepRoot} key={step?.at ?? "overview"}>
        {content}
      </div>
    </AppFrame>
  );
}

/** The owner's own choice of categories: nothing is ticked beforehand. */
function ChooseStep({
  context: { t, words, locale },
  back,
  onBack,
  onChosen,
}: {
  context: HealthSetupContext;
  back: string;
  onBack: () => void;
  onChosen: (categories: HealthCategory[]) => void;
}) {
  const [chosen, setChosen] = useState<ReadonlySet<HealthCategory>>(new Set());
  return (
    <HealthStep
      title={t.chooseLead}
      back={back}
      onBack={onBack}
      locale={locale}
    >
      <div>
        {MEASURED.map((category) => (
          <label key={category} className="mobile-health__choice">
            <input
              type="checkbox"
              checked={chosen.has(category)}
              onChange={({ target }) => {
                const next = new Set(chosen);
                if (target.checked) next.add(category);
                else next.delete(category);
                setChosen(next);
              }}
            />
            {words.category[category]}
          </label>
        ))}
      </div>
      <div className="mobile-settings__actions">
        <Button
          variant="primary"
          aria-disabled={chosen.size === 0 || undefined}
          onClick={() => {
            if (chosen.size)
              onChosen(MEASURED.filter((category) => chosen.has(category)));
          }}
        >
          {t.next}
        </Button>
      </div>
    </HealthStep>
  );
}
