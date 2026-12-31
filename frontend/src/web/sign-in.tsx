/**
 * Signing in with a one-time code. The code comes from the computer that runs Sidekick, so the page says what to run
 * there. A link from the terminal carries the code (`given`) and signs in by itself. The same form stands on a page of
 * its own and, when a session ends while the page is open, over the rooms.
 */
import { useEffect, useId, useRef, useState } from "react";

import type { AppLocale } from "@/features/mcp-apps/app-locale";
import { Button } from "@/features/mcp-apps/ui/button";
import { LanguageSwitch } from "@/standalone/language-switch";
import { CopyCommand } from "./copy-command";
import { CODE_COMMANDS, webLabelsFor, type WebLabels } from "./web-labels";
import {
  codeOf,
  signIn,
  type SignedIn,
  type SignInProblem,
} from "./web-session";

type Text = WebLabels["signIn"];

function waitText(seconds: number, t: Text): string {
  return seconds < 60
    ? t.seconds(Math.ceil(seconds))
    : t.minutes(Math.ceil(seconds / 60));
}

const problemText = (problem: SignInProblem, t: Text): string =>
  problem.kind === "limited"
    ? t.limited(waitText(problem.wait, t))
    : t[problem.kind];

export function SignIn({
  locale,
  onLocale,
  title,
  intro,
  titleId,
  given,
  onSignedIn,
}: {
  locale: AppLocale;
  onLocale: (locale: AppLocale) => void;
  title: string;
  intro: string;
  /** Names the heading for the dialog that holds the form. */
  titleId?: string;
  /** The code of a sign-in link: used at once. */
  given?: string;
  onSignedIn: (owner: SignedIn) => void;
}) {
  const t = webLabelsFor(locale).signIn;
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  // Said in the language of the moment, so the reason is kept and not its words.
  const [wrong, setWrong] = useState<
    "missing" | "malformed" | SignInProblem | undefined
  >();

  async function send(code: string) {
    setBusy(true);
    setWrong(undefined);
    const result = await signIn(code);
    if (result.ok) {
      onSignedIn(result.owner);
      return;
    }
    setBusy(false);
    setWrong(result.problem);
    field.current?.focus();
    field.current?.select();
  }

  function submit() {
    if (busy) return;
    const code = codeOf(typed);
    if (code) void send(code);
    else {
      setWrong(typed.trim() === "" ? "missing" : "malformed");
      field.current?.focus();
    }
  }

  const sendGiven = useRef(send);
  useEffect(() => {
    if (given === undefined) field.current?.focus();
    else void sendGiven.current(given);
  }, [given]);

  const error =
    wrong === undefined
      ? undefined
      : typeof wrong === "string"
        ? t[wrong]
        : problemText(wrong, t);
  const about = [error ? `${id}-error` : undefined, `${id}-hint`].filter(
    Boolean,
  );
  return (
    <div className="web-sign-in">
      <LanguageSwitch
        locale={locale}
        onChange={onLocale}
        label={webLabelsFor(locale).language}
        compact
      />
      <h1 id={titleId} className="web-sign-in__title">
        {title}
      </h1>
      <p className="web-sign-in__intro">{intro}</p>
      <form
        className="web-sign-in__form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label className="web-sign-in__label" htmlFor={`${id}-code`}>
          {t.code}
        </label>
        <input
          ref={field}
          id={`${id}-code`}
          className="web-sign-in__code"
          data-first-focus
          type="text"
          autoComplete="one-time-code"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          maxLength={40}
          placeholder="XXXX-XXXX-XXXX"
          aria-invalid={error ? true : undefined}
          aria-describedby={about.join(" ")}
          value={typed}
          readOnly={busy}
          onChange={(event) => {
            setTyped(event.target.value);
            setWrong(undefined);
          }}
        />
        {error ? (
          <p id={`${id}-error`} role="alert" className="web-sign-in__error">
            {error}
          </p>
        ) : null}
        <p id={`${id}-hint`} className="web-sign-in__hint">
          {t.codeHint}
        </p>
        <Button
          type="submit"
          variant="primary"
          aria-disabled={busy || undefined}
        >
          {busy ? t.busy : t.submit}
        </Button>
      </form>
      <section className="web-sign-in__help" aria-labelledby={`${id}-help`}>
        <h2 id={`${id}-help`}>{t.getCode}</h2>
        <p>{t.getCodeBody}</p>
        <CopyCommand command={CODE_COMMANDS.selfhost} labels={t} />
        <p>{t.codeLife}</p>
        <details className="web-sign-in__source">
          <summary>{t.fromSource}</summary>
          <p>{t.fromSourceBody}</p>
          <CopyCommand command={CODE_COMMANDS.source} labels={t} />
        </details>
      </section>
    </div>
  );
}
