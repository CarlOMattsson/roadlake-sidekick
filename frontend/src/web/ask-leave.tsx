/** The question before a sign-out that would lose what is typed and not saved. The safe answer has the focus. */
import { useId } from "react";

import type { AppLocale } from "@/features/mcp-apps/app-locale";
import { Button } from "@/features/mcp-apps/ui/button";
import { Modal } from "./modal";
import { webLabelsFor } from "./web-labels";

export function AskLeave({
  locale,
  onLeave,
  onKeep,
}: {
  locale: AppLocale;
  onLeave: () => void;
  onKeep: () => void;
}) {
  const { leaving: t, bar } = webLabelsFor(locale);
  const titleId = useId();
  return (
    <Modal labelledBy={titleId} className="web-ask" onClose={onKeep}>
      <div className="web-ask__body">
        <h2 id={titleId}>{t.title}</h2>
        <p>{t.text}</p>
        <div className="web-ask__answers">
          <Button variant="danger" onClick={onLeave}>
            {bar.signOut}
          </Button>
          <Button data-first-focus onClick={onKeep}>
            {t.keep}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
