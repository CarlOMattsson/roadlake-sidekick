import { useState } from "react";

import { beginHandover, copiedAt, endHandover, useHandover } from "../handover";
import { buttonClass } from "./button";
import { clipboardWriter } from "./clipboard";
import "./copy-instruction.css";

const copyEn = {
  /** Over the exact text, so the owner sees what is copied. */
  copies: "Copies",
  copy: "Copy the instruction",
  copied: "Copied. Paste it in Claude.",
  failed: "Couldn’t copy. Write the instruction to Claude.",
  /** Where the frame has no clipboard: the same text, to say or type. */
  say: "Tell Claude",
  /** A handover copied earlier and with no result yet: what is known, and the two ways on. */
  open: "Handover started.",
  since: (time: string) => `Copied ${time}. No word from Claude yet.`,
  resume: "Continue in Claude",
  cancel: "Cancel the handover",
  cancelled:
    "Cancelled here. Anything already pasted in Claude is not stopped.",
};
const copySv: typeof copyEn = {
  copies: "Kopieras",
  copy: "Kopiera instruktionen",
  copied: "Kopierad. Klistra in i Claude.",
  failed: "Det gick inte att kopiera. Skriv instruktionen till Claude.",
  say: "Säg till Claude",
  open: "Påbörjad överlämning.",
  since: (time) => `Kopierad ${time}. Inget besked från Claude än.`,
  resume: "Fortsätt i Claude",
  cancel: "Avbryt överlämningen",
  cancelled: "Avbruten här. Det du redan klistrat in i Claude stoppas inte.",
};

/** The block's words, by app language. Exported for the locale parity test. */
export function copyInstructionLabelsFor(locale: string): typeof copyEn {
  return locale.startsWith("en") ? copyEn : copySv;
}

/**
 * A next step that happens in Claude, where this view cannot ask Claude itself (the phone has no chat): the instruction
 * under a quiet label, and a compact secondary "Copy the instruction". Copying only puts the text on the clipboard, at
 * the owner's own press: it changes nothing in Sidekick, and the text names only what Claude needs to find the work.
 *
 * `reference` pins the exact record where a title alone may not be unique: its code (ids and the like, for Claude) is
 * copied after the sentence and shown in full under it, in small monospace that may break anywhere, so the owner sees
 * every character that is copied; the label says what the code is, in place of "Copies". Where the frame has no
 * clipboard the sentence alone stands under "Tell Claude", to say or type. Drawn only in the state the step belongs to,
 * never as a standing button.
 *
 * With `handover` (the object the instruction is about), a copy is remembered as a handover to Claude (handover.ts):
 * until the room sees a result, or the owner cancels it, the block says when it was copied and that Sidekick has no word
 * from Claude yet, and offers "Continue in Claude" (the same copy again) and "Cancel the handover". It says so again
 * after a switch of room or, on the phone, after the app was closed. A copy never reads as the work being done.
 */
export function CopyInstruction({
  text,
  reference,
  locale,
  handover,
  held = false,
}: {
  /** The instruction as the owner reads it; copied first. */
  text: string;
  /** Copied after `text` and shown under it; `note` is the label that says what it is. */
  reference?: { code: string; note: string };
  /** The room's locale ("sv-SE", "en-GB", "sv", "en"). */
  locale: string;
  /** The object the instruction is about: a copy of it is kept as a handover until a result is known. */
  handover?: string;
  /** The latest of the object is being read: nothing is copied until it is known whether the step is still due. */
  held?: boolean;
}) {
  const t = copyInstructionLabelsFor(locale);
  const write = clipboardWriter();
  const [result, setResult] = useState<"copied" | "failed" | "cancelled">();
  const clip = reference ? `${text} ${reference.code}` : text;
  const open = useHandover(write ? handover : undefined, clip);
  // What was said of the last press is over once the object is read again.
  if (held && result) setResult(undefined);
  return (
    <div className="sk-copy-instruction">
      {open ? (
        <p className="sk-copy-instruction__open">
          <strong>{t.open}</strong> {t.since(copiedAt(open.at, locale))}
        </p>
      ) : null}
      <p className="sk-copy-instruction__label">
        {!write ? t.say : reference ? reference.note : t.copies}
      </p>
      <div className="sk-copy-instruction__text">
        <p>{text}</p>
        {write && reference ? (
          <p className="sk-copy-instruction__code">{reference.code}</p>
        ) : null}
      </div>
      {write ? (
        <div className="sk-copy-instruction__acts">
          <button
            type="button"
            className={buttonClass("secondary", "sk-btn--compact")}
            aria-disabled={held || undefined}
            onClick={() => {
              if (held) return;
              write(clip).then(
                () => {
                  if (handover) beginHandover(handover, clip);
                  setResult("copied");
                },
                () => setResult("failed"),
              );
            }}
          >
            {open ? t.resume : t.copy}
          </button>
          {open && handover ? (
            <button
              type="button"
              className={buttonClass("quiet", "sk-btn--compact")}
              onClick={() => {
                endHandover(handover);
                setResult("cancelled");
              }}
            >
              {t.cancel}
            </button>
          ) : null}
        </div>
      ) : null}
      <p className="sk-copy-instruction__result" role="status">
        {result ? t[result] : ""}
      </p>
    </div>
  );
}
