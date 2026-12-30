/**
 * The yeses of the health screen, one purpose at a time (ADR-018 section 4): reading on the phone, storing on the server,
 * and letting Claude read. Each says what it is for before its button, and a no leaves it off.
 */
import { useState } from "react";

import { Button } from "@/features/mcp-apps/ui/button";
import { inLocale, type Localized } from "@/features/start-app/health/model";
import type { HealthCategory } from "./health-native";
import {
  HealthStep,
  listed,
  useHealthAction,
  type ClaudePurpose,
  type HealthSetupContext,
} from "./health-parts";

function Statements({ texts }: { texts: readonly string[] }) {
  return (
    <ul className="mobile-health__statements">
      {texts.map((text) => (
        <li key={text}>{text}</li>
      ))}
    </ul>
  );
}

type StepProps = {
  context: HealthSetupContext;
  back: string;
  onBack: () => void;
};

const nameList = (
  { words, locale }: HealthSetupContext,
  categories: readonly HealthCategory[],
) =>
  listed(
    categories.map((category) => words.category[category]),
    locale,
  );

/** Reading on the phone: the disclosure, then Android's own question, one for all of them. */
export function ReadStep({
  context,
  back,
  onBack,
  categories,
  onAllowed,
}: StepProps & {
  categories: readonly HealthCategory[];
  onAllowed: (allowed: HealthCategory[], refused: HealthCategory[]) => void;
}) {
  const { plugin, t, locale } = context;
  const { busy, run, notice } = useHealthAction(context);
  const [denied, setDenied] = useState<HealthCategory[]>([]);
  const ask = async () => {
    const status = await plugin.setReading({
      categories: [...categories],
      on: true,
    });
    const refused = categories.filter((category) => {
      const now = status.categories.find((item) => item.category === category);
      return !now?.reading || now.state === "not_allowed";
    });
    // What Android said no to does not stay turned on here.
    if (refused.length)
      await plugin.setReading({ categories: refused, on: false });
    if (refused.length === categories.length) setDenied(refused);
    else
      onAllowed(
        categories.filter((category) => !refused.includes(category)),
        refused,
      );
  };
  return (
    <HealthStep
      title={t.read.title}
      back={back}
      onBack={onBack}
      locale={locale}
    >
      <p className="mobile-settings__text">
        {t.read.what(nameList(context, categories))}
      </p>
      <Statements texts={t.read.facts} />
      {denied.length ? (
        <div role="status" className="mobile-health__notice">
          <p className="mobile-settings__text">
            {t.read.denied(nameList(context, denied))}
          </p>
          <Button
            variant="secondary"
            onClick={() => run(() => plugin.openSettings())}
          >
            {t.openHealthConnect}
          </Button>
        </div>
      ) : null}
      <div className="mobile-settings__actions">
        <Button
          variant="primary"
          aria-disabled={busy || undefined}
          onClick={() => run(ask)}
        >
          {t.read.go}
        </Button>
      </div>
      {notice}
    </HealthStep>
  );
}

/** Storing on the server, in the server's own words. A no turns the reading off again: it would lead to nothing. */
export function StoreStep({
  context,
  back,
  onBack,
  categories,
  refused = [],
  onDone,
}: StepProps & {
  categories: readonly HealthCategory[];
  /** What Android just said no to. */
  refused?: readonly HealthCategory[];
  onDone: (stored: boolean) => void;
}) {
  const { plugin, overview, t, locale } = context;
  const { busy, run, notice } = useHealthAction(context);
  const consents = overview.server?.consents;
  const stop = () =>
    plugin.setReading({ categories: [...categories], on: false });
  if (!consents) return null;
  const { texts, consent_version: version } = consents;
  return (
    <HealthStep
      title={t.store.title}
      back={back}
      onBack={() => run(() => stop().then(onBack))}
      locale={locale}
    >
      <p className="mobile-settings__text">
        {t.store.what(nameList(context, categories))}
      </p>
      {refused.length ? (
        <p role="status" className="mobile-settings__text">
          {t.read.denied(nameList(context, refused))}
        </p>
      ) : null}
      <Statements
        texts={texts.measured.map((text) => inLocale(text, locale))}
      />
      <div className="mobile-settings__actions">
        <Button
          variant="primary"
          aria-disabled={busy || undefined}
          onClick={() =>
            run(async () => {
              for (const purpose of categories)
                await plugin.allow({ purpose, version });
              await plugin.refresh().catch(() => undefined);
              onDone(true);
            })
          }
        >
          {t.store.yes}
        </Button>
        <Button
          variant="quiet"
          aria-disabled={busy || undefined}
          onClick={() => run(() => stop().then(() => onDone(false)))}
        >
          {t.noThanks}
        </Button>
      </div>
      {notice}
      <PurposeNote text={texts.intended_purpose} context={context} />
    </HealthStep>
  );
}

/** Letting Claude read what is measured, or the owner's own answers; the same step stops it. */
export function ClaudeStep({
  context,
  back,
  onBack,
  purpose,
  on,
  onDone,
}: StepProps & {
  purpose: ClaudePurpose;
  on: boolean;
  onDone: () => void;
}) {
  const { plugin, overview, t, locale } = context;
  const { busy, run, notice } = useHealthAction(context);
  const consents = overview.server?.consents;
  if (!consents) return null;
  return (
    <HealthStep
      title={purpose === "claude_measured" ? t.claude.measured : t.claude.own}
      back={back}
      onBack={onBack}
      locale={locale}
    >
      <p className="mobile-settings__text">
        {inLocale(consents.texts[purpose], locale)}
      </p>
      {on ? (
        <p className="mobile-settings__meta">{t.claude.stopMeans}</p>
      ) : null}
      <div className="mobile-settings__actions">
        {on ? (
          <Button
            variant="secondary"
            aria-disabled={busy || undefined}
            onClick={() => run(() => plugin.withdraw({ purpose }).then(onDone))}
          >
            {t.claude.stop}
          </Button>
        ) : (
          <>
            <Button
              variant="primary"
              aria-disabled={busy || undefined}
              onClick={() =>
                run(() =>
                  plugin
                    .allow({ purpose, version: consents.consent_version })
                    .then(onDone),
                )
              }
            >
              {t.claude.yes}
            </Button>
            <Button variant="quiet" onClick={onDone}>
              {t.noThanks}
            </Button>
          </>
        )}
      </div>
      {notice}
    </HealthStep>
  );
}

/** What these features are for, in the server's words, last where something is agreed to. */
export function PurposeNote({
  text,
  context: { locale },
}: {
  text: Localized;
  context: HealthSetupContext;
}) {
  return (
    <p className="mobile-settings__meta mobile-health__purpose">
      {inLocale(text, locale)}
    </p>
  );
}
