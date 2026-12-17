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
 * A next step that happens in Claude, where this view cannot ask Claude itself (the phone has no chat): the exact
 * instruction under a quiet label, and a compact secondary "Copy the instruction". Copying only puts the text on the
 * clipboard, at the owner's own press: it changes nothing in Sidekick, and the text names only what Claude needs to find
 * the work. Where the frame has no clipboard the text stands under "Tell Claude", to say or type. Drawn only in the
 * state the step belongs to, never as a standing button.
 */
export function CopyInstruction({
  text,
  locale,
}: {
  /** The instruction exactly as it is copied. */
  text: string;
  /** The room's locale ("sv-SE", "en-GB", "sv", "en"). */
  locale: string;
}) {
  const t = copyInstructionLabelsFor(locale);
  const write = clipboardWriter();
  const [result, setResult] = useState<"copied" | "failed">();
  return (
    <div className="sk-copy-instruction">
      <p className="sk-copy-instruction__label">{write ? t.copies : t.say}</p>
      <p className="sk-copy-instruction__text">{text}</p>
      {write ? (
        <button
          type="button"
          className={buttonClass("secondary", "sk-btn--compact")}
          onClick={() => {
            write(text).then(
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
