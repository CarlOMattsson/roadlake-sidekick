/**
 * The review's results as the Start room reads them (get_review, get_review_card, answer_review, propose_review_facts).
 * They stand in for the generated types until the tools are in contracts/mcp-tools.generated.json. A card's text is
 * plain text and its photo a `data:` image; neither is ever drawn as markup.
 */

/** The card to show next: its id and what it asks about. */
export type NextCard = { card_id: string; kind: "contact" | "fact" };

/**
 * How far the day has come: cards left, cards answered today, those that come back within the day, and the next one
 * (null when none is up).
 */
export type ReviewCounts = {
  due: number;
  done_today: number;
  later_today?: number;
  next: NextCard | null;
};

/** The counts after an answer, and the latest answer of the day, which can still be changed. */
export type AnsweredCounts = ReviewCounts & {
  last_answer?: { answer_id: string; card_id: string } | null;
};

/** One card: a fact's question, or a contact's photo with its name on the back. */
export type ReviewCard = {
  card_id: string;
  front: { text?: string | null; photo?: string | null };
  back: { title: string; meta?: string | null };
};

export type Grade = "again" | "good";

/** A fact Claude proposes from a source: a question and its answer, plain text. */
export type ProposedFact = { id: string; prompt: string; answer: string };

/** propose_review_facts: the facts that wait for the owner, and the source they come from. */
export type FactProposal = {
  proposal_id: string;
  source: { id: string; title: string } | null;
  facts: ProposedFact[];
};

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function isReviewCounts(value: unknown): value is ReviewCounts {
  return (
    isObj(value) &&
    typeof value.due === "number" &&
    typeof value.done_today === "number" &&
    "next" in value
  );
}

export function isFactProposal(value: unknown): value is FactProposal {
  return (
    isObj(value) &&
    typeof value.proposal_id === "string" &&
    Array.isArray(value.facts) &&
    value.facts.every(
      (fact: unknown) =>
        isObj(fact) &&
        typeof fact.id === "string" &&
        typeof fact.prompt === "string" &&
        typeof fact.answer === "string",
    )
  );
}
