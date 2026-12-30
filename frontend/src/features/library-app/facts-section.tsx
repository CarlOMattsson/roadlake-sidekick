import { useCallback, useRef, useState } from "react";

import { keyFor, type PendingKey } from "../mcp-apps/idempotency";
import type { ReceiptState } from "../mcp-apps/ui/receipt";
import { ErrorNotice, SkeletonRows } from "../mcp-apps/ui/states";
import { useRead } from "../mcp-apps/ui/use-read";
import type { LibraryRow } from "./contract";
import type { LibraryLabels } from "./labels";
import { AskClaude, Section, type Ways } from "./parts";
import type { LibraryTransport, SourceFact } from "./transport";

/**
 * The fact cards the owner keeps from a source: the question and its answer, as the review asks them. A card is taken
 * away in two presses, in place, because its schedule goes with it. New cards come from Claude's proposal, never from
 * here, so the section's one action asks for that.
 */
export function FactsSection({
  api,
  t,
  row,
  receipt,
  refreshKey,
  onChanged,
  sendMessage,
}: {
  api: LibraryTransport;
  t: LibraryLabels;
  row: LibraryRow;
  receipt: ReceiptState;
  refreshKey?: number;
  /** A card went: the source's own count and whether it is memorised are read again. */
  onChanged: () => void;
  sendMessage: Ways["sendMessage"];
}) {
  const list = api.facts;
  const read = useCallback(
    () => (list ? list(row.id) : Promise.resolve([])),
    [list, row.id],
  );
  const [state, retry, replace] = useRead(read, refreshKey);
  const ask = (
    <AskClaude
      label={t.askFacts}
      phrase={t.askFactsPhrase(row.id)}
      t={t}
      sendMessage={sendMessage}
    />
  );
  if (state.phase === "reading")
    return row.facts > 0 ? (
      <Section title={t.factsHeading(row.facts)}>
        <SkeletonRows rows={2} glyph={false} />
      </Section>
    ) : null;
  if (state.phase === "failed")
    return (
      <Section title={t.facts}>
        <ErrorNotice
          locale={t.dateLocale}
          placement="row"
          message={t.factsFailed}
          onRetry={retry}
        />
      </Section>
    );
  const facts = state.value;
  if (facts.length === 0)
    return (
      <Section title={t.facts}>
        <p className="lib-note">{t.noFacts}</p>
        {ask}
      </Section>
    );
  return (
    <Section title={t.factsHeading(facts.length)}>
      <ul className="lib-rows">
        {facts.map((fact) => (
          <FactRow
            key={fact.id}
            fact={fact}
            t={t}
            trash={api.trashFact}
            onGone={() => {
              replace(facts.filter((other) => other.id !== fact.id));
              receipt.show({ message: t.factRemoved });
              onChanged();
            }}
          />
        ))}
      </ul>
      {ask}
    </Section>
  );
}

function FactRow({
  fact,
  t,
  trash,
  onGone,
}: {
  fact: SourceFact;
  t: LibraryLabels;
  trash: LibraryTransport["trashFact"];
  onGone: () => void;
}) {
  const [state, setState] = useState<"idle" | "asking" | "busy" | "failed">(
    "idle",
  );
  const key = useRef<PendingKey | undefined>(undefined);
  const asking = state !== "idle";
  return (
    <li className="lib-fact">
      <div className="lib-fact__text">
        <p className="lib-fact__prompt">{fact.prompt}</p>
        <p className="lib-note">{fact.answer}</p>
      </div>
      {trash && !asking ? (
        <button
          type="button"
          className="sk-btn sk-btn--quiet sk-btn--compact"
          aria-label={t.removeFactLabel(fact.prompt)}
          onClick={() => setState("asking")}
        >
          {t.removeFact}
        </button>
      ) : null}
      {trash && asking ? (
        <div
          className="lib-fact__ask"
          data-key-layer=""
          role="group"
          aria-label={t.removeFactAsk}
        >
          <p>{t.removeFactAsk}</p>
          <button
            type="button"
            // The question took the pressed button's place: the focus follows it.
            ref={(node) => node?.focus()}
            className="sk-btn sk-btn--danger sk-btn--compact"
            aria-busy={state === "busy" || undefined}
            onClick={() => {
              if (state === "busy") return;
              key.current = keyFor(key.current, fact.id);
              setState("busy");
              trash(fact.id, key.current.key).then(onGone, () =>
                setState("failed"),
              );
            }}
          >
            {t.removeFact}
          </button>
          <button
            type="button"
            className="sk-btn sk-btn--quiet sk-btn--compact"
            onClick={() => setState("idle")}
          >
            {t.cancel}
          </button>
          {state === "failed" ? (
            <ErrorNotice
              locale={t.dateLocale}
              placement="row"
              message={t.removeFailed}
            />
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
