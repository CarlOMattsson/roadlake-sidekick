/**
 * What a room shows that the shell's stack does not say, for a host that tells the server (the browser workspace,
 * ADR-019): the Work view that is pressed, and the Task the owner stands on in a list or a review. Elsewhere there is no
 * context and nothing happens.
 */
import { createContext, useContext, useEffect } from "react";

/** `tab`: Work's view. `review` and `row`: the id of the Task stood on in the review and in the agenda. */
export type OpenViewPart = "tab" | "review" | "row";

export type OpenViewReport = (
  part: OpenViewPart,
  value: string | undefined,
) => void;

export const OpenViewContext = createContext<OpenViewReport | undefined>(
  undefined,
);

/** Says `value` while the caller has one; taken back when it changes, goes away or the caller leaves. */
export function useOpenViewPart(
  part: OpenViewPart,
  value: string | undefined,
): void {
  const report = useContext(OpenViewContext);
  useEffect(() => {
    if (!report || value === undefined) return undefined;
    report(part, value);
    return () => report(part, undefined);
  }, [report, part, value]);
}
