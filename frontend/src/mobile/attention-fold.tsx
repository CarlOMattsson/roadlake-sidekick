import type { ReactNode } from "react";

import { ChevronDownIcon } from "@/features/mcp-apps/ui/icons";

/** A folded part of the interruptions screen: the browser's own details, drawn as the app's fold rows, with ⌄ last. */
export function AttentionFold({
  summary,
  open,
  children,
}: {
  summary: string;
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details className="mobile-attention__fold" open={open}>
      <summary>
        <span>{summary}</span>
        <ChevronDownIcon />
      </summary>
      <div className="mobile-attention__folded">{children}</div>
    </details>
  );
}
