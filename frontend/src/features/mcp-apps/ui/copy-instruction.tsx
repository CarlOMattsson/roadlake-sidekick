import { useState } from "react";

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
};
const copySv: typeof copyEn = {
  copies: "Kopieras",
  copy: "Kopiera instruktionen",
  copied: "Kopierad. Klistra in i Claude.",
  failed: "Det gick inte att kopiera. Skriv instruktionen till Claude.",
  say: "Säg till Claude",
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
 */
export function CopyInstruction({
  text,
  reference,
  locale,
}: {
  /** The instruction as the owner reads it; copied first. */
  text: string;
  /** Copied after `text` and shown under it; `note` is the label that says what it is. */
  reference?: { code: string; note: string };
  /** The room's locale ("sv-SE", "en-GB", "sv", "en"). */
  locale: string;
}) {
  const t = copyInstructionLabelsFor(locale);
  const write = clipboardWriter();
  const [result, setResult] = useState<"copied" | "failed">();
  const clip = reference ? `${text} ${reference.code}` : text;
  return (
    <div className="sk-copy-instruction">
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
        <button
          type="button"
          className={buttonClass("secondary", "sk-btn--compact")}
          onClick={() => {
            write(clip).then(
              () => setResult("copied"),
              () => setResult("failed"),
            );
          }}
        >
          {t.copy}
        </button>
      ) : null}
      <p className="sk-copy-instruction__result" role="status">
        {result === "copied" ? t.copied : result === "failed" ? t.failed : ""}
      </p>
    </div>
  );
}
