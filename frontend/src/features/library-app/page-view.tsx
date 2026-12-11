import { useCallback } from "react";

import { EmptyState, ErrorNotice, SkeletonRows } from "../mcp-apps/ui/states";
import { useRead } from "../mcp-apps/ui/use-read";
import type { LibraryPageResult } from "./contract";
import type { LibraryLabels } from "./labels";
import { Markdown } from "./markdown-view";
import { dayText, pageTarget } from "./model";
import { AskClaude, LibraryOff, Section, SourceRows, type Ways } from "./parts";
import { isLibraryOff, type LibraryTransport } from "./transport";

/**
 * One wiki page to read (the room's `page` view; the detail beside the list in a wide frame): its title, who wrote it
 * and which version it is, its text with `[[Title]]` as links to the other pages, and the sources it stands on.
 */
export function PageView({
  api,
  t,
  id,
  initial,
  refreshKey,
  onOpenLink,
  onNavigate,
  sendMessage,
}: {
  api: LibraryTransport;
  t: LibraryLabels;
  id: string;
  initial?: LibraryPageResult;
  refreshKey?: number;
  onOpenLink?: (url: string) => void;
} & Ways) {
  const read = useCallback(() => api.page(id), [api, id]);
  const [state, retry] = useRead(read, refreshKey, initial);
  if (state.phase === "reading")
    return (
      <div className="lib-wait" aria-busy="true">
        <SkeletonRows rows={4} heading glyph={false} />
      </div>
    );
  if (state.phase === "failed")
    return isLibraryOff(state.cause) ? (
      <LibraryOff api={api} t={t} onTurnedOn={retry} />
    ) : (
      <ErrorNotice
        locale={t.dateLocale}
        subject="library:page"
        cause={state.cause}
        onRetry={retry}
      />
    );
  const { page, sources, links } = state.value;
  const written = page.body_markdown.trim() !== "";
  return (
    <article className="lib-item">
      <header className="lib-head">
        <h2 className="lib-title">{page.title}</h2>
        {written ? <p className="lib-note">{pageMeta(page, t)}</p> : null}
      </header>
      {written ? (
        <section className="lib-text" aria-label={t.text}>
          <Markdown
            text={page.body_markdown}
            title={page.title}
            onOpenLink={onOpenLink}
            wiki={{
              pages: links ?? [],
              onOpen: onNavigate && ((to) => onNavigate(pageTarget(to))),
            }}
          />
        </section>
      ) : (
        <EmptyState title={t.unwritten} hint={t.unwrittenText}>
          <AskClaude
            label={t.askWrite}
            phrase={t.askWritePhrase(page.title)}
            t={t}
            sendMessage={sendMessage}
          />
        </EmptyState>
      )}
      {sources.length > 0 ? (
        <Section title={t.sourcesHeading(sources.length)}>
          <SourceRows rows={sources} t={t} onNavigate={onNavigate} />
        </Section>
      ) : (
        <p className="lib-note">{t.noSources}</p>
      )}
    </article>
  );
}

/** "Skriven av Claude från dina källor · version 3 · 8 dec". */
export function pageMeta(
  page: LibraryPageResult["page"],
  t: LibraryLabels,
): string {
  return [
    t.pageBy[page.written_by],
    t.revision(page.revision),
    dayText(page.updated_at, t),
  ].join(" · ");
}
