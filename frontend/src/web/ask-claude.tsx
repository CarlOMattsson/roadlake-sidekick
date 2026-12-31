/**
 * The way to Claude from the page. There is no chat here: the owner copies a text, pastes it in the Claude app, and sees
 * what came of it back here.
 */
import { useId } from "react";

import type { AppLocale } from "@/features/mcp-apps/app-locale";
import { CopyInstruction } from "@/features/mcp-apps/ui/copy-instruction";
import { CloseIcon } from "@/features/mcp-apps/ui/icons";
import { Modal } from "./modal";
import { askTexts, webLabelsFor } from "./web-labels";

export function AskClaude({
  locale,
  onClose,
}: {
  locale: AppLocale;
  onClose: () => void;
}) {
  const t = webLabelsFor(locale).ask;
  const titleId = useId();
  return (
    <Modal labelledBy={titleId} className="web-ask" onClose={onClose}>
      <div className="web-ask__body">
        <div className="web-ask__head">
          <h2 id={titleId}>{t.title}</h2>
          <button
            type="button"
            className="sk-iconbtn"
            aria-label={t.close}
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        </div>
        <p className="web-ask__intro">{t.intro}</p>
        {askTexts(locale).map(({ what, text }) => (
          <section key={what} className="web-ask__one">
            <h3>{what}</h3>
            <CopyInstruction text={text} locale={locale} />
          </section>
        ))}
      </div>
    </Modal>
  );
}
