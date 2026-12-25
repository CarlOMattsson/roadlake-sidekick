/**
 * The texts drawn cut (clamped, or with an ellipsis) in a frame that has an approve button. An approval may only stand
 * beside text that can be read whole, so the answer must be empty. Runs in the page: `locator("html").evaluate(...)`.
 */
export function cutBesideApprove(): string[] {
  const approves = [...document.querySelectorAll("button")].some((button) =>
    /^(Godkänn|Approve)/.test(button.textContent ?? ""),
  );
  if (!approves) return [];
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
