/**
 * The texts drawn cut (clamped, or with an ellipsis) in a frame that has an approve button, or the one that makes cards
 * of facts. An approval may only stand beside text that can be read whole, so the answer must be empty. What no approval
 * covers is left out: a card without an approve button of its own, and a row that is not in its group (it may be cut
 * until the owner has read it, which is what takes it in). Runs in the page: `locator("html").evaluate(...)`.
 */
export function cutBesideApprove(): string[] {
  const approves = (within: ParentNode) =>
    [...within.querySelectorAll("button")].some((button) =>
      /^(Godkänn|Approve|Skapa \d+ kort|Create \d+ card)/.test(
        button.textContent ?? "",
      ),
    );
  if (!approves(document)) return [];
  /** Whether a text in it is drawn under its lower edge: a button in it may reach further, for its tap area. */
  const textBelow = (el: Element) => {
    const { bottom } = el.getBoundingClientRect();
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    while (walk.nextNode()) {
      range.selectNodeContents(walk.currentNode);
      if (range.getBoundingClientRect().bottom > bottom + 2) return true;
    }
    return false;
  };
  return [...document.body.querySelectorAll<HTMLElement>("*")]
    .filter((el) => {
      const style = getComputedStyle(el);
      const card = el.closest(".sk-decision");
      const row = el.closest(".sk-approve__item");
      if (
        (card && !approves(card)) ||
        row?.querySelector('.sk-approve__row[aria-pressed="false"]')
      )
        return false;
      // Text for assistive technology alone is a 1 px box.
      if (el.clientWidth <= 1 || style.overflow === "visible") return false;
      return (
        (el.scrollHeight > el.clientHeight + 1 &&
          (!el.querySelector("button") || textBelow(el))) ||
        (style.textOverflow === "ellipsis" &&
          el.scrollWidth > el.clientWidth + 1)
      );
    })
    .map((el) => (el.textContent ?? "").slice(0, 60));
}
