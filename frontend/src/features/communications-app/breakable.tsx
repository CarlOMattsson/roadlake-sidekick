import type { ReactNode } from "react";

/**
 * Text whose addresses may break after their @ and before a dot inside them, so on a narrow phone and at large text each
 * word of one stays whole; one wider than the line by itself still wraps (overflow-wrap), and nothing is cut short.
 */
export function breakable(text: string): ReactNode[] {
  return text
    .split(/(?<=@)|(?=\.[\p{L}\d])/u)
    .flatMap((part, index) =>
      index > 0 ? [<wbr key={index} />, part] : [part],
    );
}
