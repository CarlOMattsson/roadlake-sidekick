/** What the steps of the health screen share: the overview they draw from, the frame of a step, and an action's way. */
import { useRef, useState, type ReactNode } from "react";

import type { AppLocale } from "@/features/mcp-apps/app-locale";
import { BackHeader } from "@/features/mcp-apps/ui/back-header";
import { ErrorNotice } from "@/features/mcp-apps/ui/states";
import {
  healthLabelsFor,
  type HealthLabels,
} from "@/features/start-app/health/labels";
import type { HealthQuestion } from "@/features/start-app/health/model";
import type {
  HealthCategory,
  HealthPurpose,
  HealthQuestions,
  HealthStatus,
  SidekickHealthPlugin,
} from "./health-native";
import {
  healthSetupLabelsFor,
  type HealthSetupLabels,
} from "./health-setup-labels";
import type { HealthConsent, HealthConsents } from "./health-server";

/** What the phone knows, and what the server says of the consents. Without the server only the phone's part is there. */
export type HealthOverview = {
  /** The server has health, but this phone's pairing does not hold the right to it. */
  refused?: boolean;
  status: HealthStatus;
  asking: HealthQuestions;
  server?: { consents: HealthConsents; questions: HealthQuestion[] };
};

export type HealthSetupContext = {
  plugin: SidekickHealthPlugin;
  overview: HealthOverview;
  locale: AppLocale;
  t: HealthSetupLabels;
  /** The words of the health view: names, values and days. */
  words: HealthLabels;
  /** Reads the overview again, after something here changed it. */
  reload: () => Promise<HealthOverview | undefined>;
};

export type ClaudePurpose = Extract<
  HealthPurpose,
  "claude_measured" | "claude_own_answers"
>;

/** One step in from the first page. */
export type HealthStepAt =
  | { at: "choose" }
  | { at: "read"; categories: readonly HealthCategory[] }
  | {
      at: "store";
      categories: readonly HealthCategory[];
      refused: readonly HealthCategory[];
    }
  | { at: "claude"; purpose: ClaudePurpose }
  | { at: "category"; category: HealthCategory }
  | { at: "questions" };

export const contextLabels = (locale: AppLocale) => ({
  t: healthSetupLabelsFor(locale),
  words: healthLabelsFor(locale),
});

export function consentOf(
  { server }: HealthOverview,
  purpose: HealthPurpose,
): HealthConsent["state"] | undefined {
  return server?.consents.purposes.find((item) => item.purpose === purpose)
    ?.state;
}

/** "Sömn, Steg och Aktiv tid" as a list in a sentence, in lower case after the first letter's place in it. */
export function listed(names: readonly string[], locale: AppLocale): string {
  return new Intl.ListFormat(locale === "en" ? "en-GB" : "sv-SE", {
    type: "conjunction",
  }).format(names.map((name) => name.toLocaleLowerCase(locale)));
}

/** One step of the health screen: the Back row with its title, and what is asked or shown. */
export function HealthStep({
  title,
  back,
  onBack,
  locale,
  children,
}: {
  title: string;
  back: string;
  onBack: () => void;
  locale: AppLocale;
  children: ReactNode;
}) {
  return (
    <section
      className="mobile-settings mobile-health"
      aria-label={title}
      tabIndex={-1}
      // A new step takes the focus, so a screen reader reads on from its top.
      ref={focusOnce}
      lang={locale}
    >
      <BackHeader label={back} onBack={onBack} title={title} />
      {children}
    </section>
  );
}

const focusOnce = (section: HTMLElement | null) => section?.focus();

/** Runs one change at a time, and draws a calm line under it when it did not go through. */
export function useHealthAction(
  { locale, t }: Pick<HealthSetupContext, "locale" | "t">,
  reload?: () => Promise<unknown>,
): {
  busy: boolean;
  run: (action: () => Promise<unknown>) => void;
  notice: ReactNode;
} {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return {
    busy,
    run: (action) => {
      if (running.current) return;
      running.current = true;
      setBusy(true);
      setFailed(false);
      action()
        .catch(() => {
          setFailed(true);
          // A part of it may have gone through: the screen shows what is true.
          return reload?.();
        })
        .finally(() => {
          running.current = false;
          setBusy(false);
        });
    },
    notice: failed ? (
      <ErrorNotice locale={locale} message={t.actionFailed} placement="row" />
    ) : null,
  };
}
