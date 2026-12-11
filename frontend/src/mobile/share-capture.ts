/**
 * What the share sheet sends to the Library (`capture_to_library`, companion-library.ts) for a share and the title the
 * owner left: the link is the `url`, the title the owner's, and the shared text goes along only when it holds more than
 * the link and the title (a text that only repeats them adds nothing). A share with neither a link nor more text still
 * keeps something: the route needs a link or a text, so the title stands as the text.
 */
import { CAPTURE_TEXT_MAX } from "./companion-library";
import type { SharedText } from "./sidekick-native";

/** Whether `text` says anything once the link and the title are taken out of it. */
function holdsMore(text: string, link: string | undefined, title: string) {
  let rest = text;
  for (const known of [link, title])
    if (known) rest = rest.split(known).join(" ");
  // What is left of a "title – link" line: no word, only separators.
  return /[\p{L}\p{N}]/u.test(rest);
}

export function libraryCaptureArgs(
  share: SharedText,
  title: string,
): { url?: string; title: string; text?: string } {
  const text = share.text.trim();
  const keepText = text !== "" && holdsMore(text, share.link, title);
  const args: { url?: string; title: string; text?: string } = { title };
  if (share.link) args.url = share.link;
  if (keepText) args.text = text.slice(0, CAPTURE_TEXT_MAX);
  else if (!share.link) args.text = title;
  return args;
}
