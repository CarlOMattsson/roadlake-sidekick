/**
 * What an entry is read as (design §6.1 with the owner's links of #62): the inline row's chip and the detail under the
 * row, with the assistant's reading and up to three links, each confirmed or an assumption to confirm.
 */
import { CloseIcon } from "../../mcp-apps/ui/icons";
import type { PrioritiesLabels } from "./labels";
import {
  interpretationOf,
  linkRef,
  linksOf,
  type PriorityEntry,
  type PriorityLink,
} from "./model";
import type { TierEnv } from "./tier-section";

/**
 * The inline row's chip, which opens what the entry is read as: the assumptions to confirm first ("Antagande",
 * drawn dashed), else the kind of its first confirmed link ("Projekt +1"), else that Claude has a reading of it. An
 * entry with neither stays text only, which is normal.
 */
export function detailChip(
  entry: PriorityEntry,
  t: PrioritiesLabels,
): { text: string; assumed: boolean } | undefined {
  const links = linksOf(entry);
  const assumed = links.filter((link) => link.status !== "verified").length;
  if (assumed > 0) return { text: t.assumed(assumed), assumed: true };
  const first = links[0];
  if (first) {
    const kind = t.linkKinds[first.kind];
    return {
      text: links.length > 1 ? t.moreLinks(kind, links.length - 1) : kind,
      assumed: false,
    };
  }
  if (interpretationOf(entry)) return { text: t.reading, assumed: false };
  return undefined;
}

/**
 * What an entry is read as, under its row: Claude's one-line reading (inline; the full view has it under the title),
 * then its links. A confirmed link stands plainly; an assumed one says so and offers "Stämmer", one tap that sends
 * `verify_link`. Every link can be removed (`remove_link`) when it is wrong. One change per tap.
 */
export function EntryDetail({
  id,
  entry,
  env,
  interpretation,
}: {
  id: string;
  entry: PriorityEntry;
  env: TierEnv;
  interpretation?: string;
}) {
  const { t, send } = env;
  const links = linksOf(entry);
  const locked = env.busy !== undefined;
  const change = (
    op: "verify_link" | "remove_link",
    link: PriorityLink,
    said: string,
  ) => {
    if (!send || locked) return;
    void send([{ op, id: entry.id, link: linkRef(link) }], entry.id).then(
      (done) => {
        if (done) env.onAnnounce(said);
      },
    );
  };
  return (
    <div className="prio-detail" id={id}>
      {interpretation ? (
        <p className="prio-detail__reading">{interpretation}</p>
      ) : null}
      {links.length > 0 ? (
        <ul className="prio-links" aria-label={t.showDetail(entry.title)}>
          {links.map((link) => {
            const kind = t.linkKinds[link.kind];
            const name = link.label ? t.linkNamed(kind, link.label) : kind;
            const assumed = link.status !== "verified";
            return (
              <li
                key={`${link.kind}:${link.id}`}
                className="prio-link"
                data-assumed={assumed ? "true" : undefined}
              >
                <span className="prio-link__text">
                  <span className="prio-link__kind">{kind}</span>
                  {link.label ? ` ${link.label}` : null}
                  {link.trashed ? (
                    <span className="prio-link__assumed">{` · ${t.trashed}`}</span>
                  ) : null}
                  {assumed ? (
                    <span className="prio-link__assumed">{` · ${t.assumption}`}</span>
                  ) : null}
                </span>
                {assumed && send ? (
                  <button
                    type="button"
                    className="sk-btn sk-btn--secondary sk-btn--compact prio-link__verify"
                    aria-label={t.verifyLink(name)}
                    disabled={locked}
                    onClick={() =>
                      change("verify_link", link, t.verified(name))
                    }
                  >
                    {t.verify}
                  </button>
                ) : null}
                {send ? (
                  <button
                    type="button"
                    className="sk-iconbtn sk-iconbtn--row prio-link__remove"
                    aria-label={t.removeLink(name)}
                    disabled={locked}
                    onClick={() =>
                      change("remove_link", link, t.linkRemoved(name))
                    }
                  >
                    <CloseIcon />
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
