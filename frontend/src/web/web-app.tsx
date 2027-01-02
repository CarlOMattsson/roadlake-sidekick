/**
 * The browser workspace: signed out, signed in, or signed in and thrown out while the page is open. In the last case
 * the rooms stay as they are under the sign-in, with what was being written, and read again once the owner is back.
 */
import { useCallback, useEffect, useId, useRef, useState } from "react";

import { appLocale, type AppLocale } from "@/features/mcp-apps/app-locale";
import { declareOwnerTimeZone } from "@/features/mcp-apps/app-timezone";
import { declareEnabledRooms } from "@/features/mcp-apps/enabled-rooms";
import { Button } from "@/features/mcp-apps/ui/button";
import {
  chooseAppLanguage,
  followServerLanguage,
} from "@/standalone/app-language";
import { AskLeave } from "./ask-leave";
import { Modal } from "./modal";
import { SignIn } from "./sign-in";
import { webLabelsFor } from "./web-labels";
import {
  readSession,
  signOut,
  takeCodeFromAddress,
  type SignedIn,
} from "./web-session";
import { WebRoomTransport } from "./web-transport";
import { WEB_ROOMS, SignedInRooms } from "./workspace";

type Phase =
  | { at: "asking" }
  | { at: "unreachable"; retrying: boolean }
  | { at: "out" }
  /** `expired`: the session ended while the page was open. */
  | { at: "in"; expired: boolean };

export function WebApp({ given }: { given?: string }) {
  const [locale, setLocale] = useState<AppLocale>(() => appLocale());
  const [phase, setPhase] = useState<Phase>({ at: "asking" });
  const [lost, setLost] = useState(false);
  const [signIns, setSignIns] = useState(0);
  const [signOutFailed, setSignOutFailed] = useState(false);
  const [asksLeave, setAsksLeave] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  // The code of the sign-in link the page was opened with, or that was pasted in its address since; `n` tells one from
  // the next. While the owner is signed in it is only taken out of the address: it is still good for another browser.
  const [link, setLink] = useState({ code: given, n: 0 });
  const titleId = useId();
  const labels = webLabelsFor(locale);

  const wantsCode = phase.at !== "in" || phase.expired;
  useEffect(() => {
    const onHash = () => {
      const code = takeCodeFromAddress();
      if (!code) return;
      const signInWith = () => setLink(({ n }) => ({ code, n: n + 1 }));
      if (wantsCode) return signInWith();
      // The session may have ended without the page having met it: then the code signs in.
      void readSession().then((session) => {
        if (session.state !== "out") return;
        signInWith();
        setPhase({ at: "in", expired: true });
      });
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [wantsCode]);

  // The browser's own question before a reload or a closed tab, only while something would be lost.
  const left = useRef(false);
  useEffect(() => {
    if (!unsaved) return undefined;
    const onLeave = (event: BeforeUnloadEvent) => {
      if (!left.current) event.preventDefault();
    };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, [unsaved]);

  // One transport for the page's life, so a new sign-in or language keeps what the rooms hold.
  const [transport] = useState(
    () =>
      new WebRoomTransport({
        onSignedOut: () => setPhase({ at: "in", expired: true }),
        onContact: (contact) => setLost(!contact),
      }),
  );

  const choose = useCallback((next: AppLocale) => {
    chooseAppLanguage(next);
    setLocale(next);
  }, []);

  /** Declared before the rooms are drawn: they read their zone, language and neighbours from the document. */
  const enter = useCallback((owner: SignedIn) => {
    declareEnabledRooms([...WEB_ROOMS]);
    declareOwnerTimeZone(owner.timezone);
    if (owner.locale) setLocale(followServerLanguage(owner.locale));
    setPhase({ at: "in", expired: false });
    setLink((last) => ({ ...last, code: undefined }));
  }, []);

  const ask = useCallback(async () => {
    const session = await readSession();
    if (session.state === "in") enter(session.owner);
    else if (session.state === "out") setPhase({ at: "out" });
    else setPhase({ at: "unreachable", retrying: false });
  }, [enter]);
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    void ask();
  }, [ask]);

  const { app, signIn: signInText, expired } = labels;
  const signedIn = phase.at === "in";
  useEffect(() => {
    if (!signedIn) document.title = `${signInText.title} · ${app}`;
  }, [signedIn, signInText, app]);

  async function leave() {
    setAsksLeave(false);
    setSignOutFailed(false);
    if (!(await signOut())) {
      setSignOutFailed(true);
      return;
    }
    left.current = true;
    // A fresh page: nothing the rooms held stays in this one.
    try {
      sessionStorage.clear();
    } catch {
      // A browser without storage kept nothing there.
    }
    window.location.reload();
  }

  if (phase.at === "asking")
    return (
      <main className="web-page" aria-busy="true">
        <p className="web-page__wait" role="status">
          {labels.loading}
        </p>
      </main>
    );
  if (phase.at === "unreachable")
    return (
      <main className="web-page">
        <div className="web-sign-in" role="alert">
          <h1 className="web-sign-in__title">{labels.unreachable.title}</h1>
          <p className="web-sign-in__intro">{labels.unreachable.text}</p>
          <Button
            variant="primary"
            aria-disabled={phase.retrying || undefined}
            onClick={() => {
              if (phase.retrying) return;
              setPhase({ at: "unreachable", retrying: true });
              void ask();
            }}
          >
            {phase.retrying
              ? labels.unreachable.retrying
              : labels.unreachable.retry}
          </Button>
        </div>
      </main>
    );
  if (phase.at === "out")
    return (
      <main className="web-page">
        <SignIn
          locale={locale}
          onLocale={choose}
          title={signInText.title}
          intro={signInText.intro}
          key={link.n}
          given={link.code}
          onSignedIn={enter}
        />
      </main>
    );
  return (
    <>
      <SignedInRooms
        transport={transport}
        locale={locale}
        onLocale={choose}
        live={!phase.expired}
        lost={lost}
        refreshed={signIns}
        signOutFailed={signOutFailed}
        onSignOut={() => (unsaved ? setAsksLeave(true) : void leave())}
        onUnsaved={setUnsaved}
      />
      {asksLeave ? (
        <AskLeave
          locale={locale}
          onLeave={() => void leave()}
          onKeep={() => setAsksLeave(false)}
        />
      ) : null}
      {phase.expired ? (
        <Modal labelledBy={titleId} className="web-page web-page--over">
          <SignIn
            locale={locale}
            onLocale={choose}
            title={expired.title}
            intro={expired.intro}
            titleId={titleId}
            key={link.n}
            given={link.code}
            onSignedIn={(owner) => {
              transport.resume();
              setSignIns((n) => n + 1);
              enter(owner);
            }}
          />
        </Modal>
      ) : null}
    </>
  );
}
