import { workDate } from "../../mcp-apps/ui/due";
import type { TriageLabels } from "./triage-labels";
import { signalsToTell } from "./triage-model";
import type { TriageProposal, TriageRow } from "./triage-transport";

/** Marks words Claude wrote: the name first, so its text is never taken for the owner's own, whatever the colours are. */
export function ByClaude({ labels: t }: { labels: TriageLabels }) {
  return <span className="triage-by">{t.claude}</span>;
}

/** The proposal in one phrase: "Merge with “…”", "Waiting for Robin, follow up 3 Aug". */
export function proposalPhrase(
  proposal: TriageProposal,
  t: TriageLabels,
  now: Date,
): string {
  const word = t.verdict[proposal.verdict];
  if (proposal.verdict === "merge" && proposal.merge_into?.title)
    return `${word} ${t.into(proposal.merge_into.title)}`;
  if (proposal.verdict !== "waiting") return word;
  const person = proposal.waiting_contact_name ?? proposal.person_label;
  const day = workDate(proposal.follow_up_on, now, t.dateLocale, {
    inline: true,
  });
  return [
    person ? `${word} ${t.waitingFor(person)}` : word,
    day ? t.until(day) : "",
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * What speaks against the proposal, in plain words: the risk signals, then Claude's own doubts. A newer server may send
 * a code this app has no words for; it is left out, and the row stands with the rest.
 */
export function cautionsOf(row: TriageRow, t: TriageLabels): string[] {
  const told: readonly (string | undefined)[] = [
    ...signalsToTell(row).map((flag) => t.flag[flag]),
    ...(row.proposal?.doubts ?? []).map((doubt) => t.doubt[doubt]),
  ];
  return told.filter((words) => words !== undefined);
}
