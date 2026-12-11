import { useMemo, type ElementType, type ReactNode } from "react";

import type { TopicRef } from "./contract";
import { parseMarkdown, type Block } from "./markdown";
import { webAddress, wordsOf, type Inline } from "./markdown-inline";

/**
 * A saved source's or a wiki page's text, drawn from the tree markdown.ts reads: every part is a React element of a
 * fixed kind and every word is a text node, so nothing in the text can become markup, a script or a request. There is
 * no dangerouslySetInnerHTML here and no image element.
 *
 * An outside link goes to the host (`onOpenLink`, bridge openLink), because the frame must never navigate itself; where
 * the host has none it opens a new tab. `[[Title]]` is a button to the page when `wiki` names it, and plain words when
 * no such page exists.
 */
export function Markdown({
  text,
  title,
  breaks,
  wiki,
  onOpenLink,
  className,
}: {
  text: string;
  /** The title the view already shows: a text that starts with it as a heading of its own is drawn without that one. */
  title?: string;
  /** The text keeps its own line breaks (`MarkdownOptions.breaks`). */
  breaks?: boolean;
  /** A wiki page's links: the pages its `[[Title]]` lead to, and what opens one. */
  wiki?: { pages: readonly TopicRef[]; onOpen?: (page: TopicRef) => void };
  onOpenLink?: (url: string) => void;
  className?: string;
}) {
  const linked = wiki !== undefined;
  const blocks = useMemo(
    () => withoutTitle(parseMarkdown(text, { wiki: linked, breaks }), title),
    [text, linked, breaks, title],
  );
  const pages = useMemo(
    () => new Map((wiki?.pages ?? []).map((page) => [keyOf(page.title), page])),
    [wiki?.pages],
  );
  const draw: Draw = {
    onOpenLink,
    onWiki: wiki?.onOpen,
    pageOf: (title) => pages.get(keyOf(title)),
  };
  return (
    <div className={className ? `lib-md ${className}` : "lib-md"}>
      {drawBlocks(blocks, draw)}
    </div>
  );
}

/** Two titles are one page when they differ only in case or in how an accent is stored, as on the server. */
function keyOf(title: string): string {
  return title.normalize("NFC").trim().toLowerCase();
}

function withoutTitle(blocks: Block[], title: string | undefined): Block[] {
  const [first, ...rest] = blocks;
  return title !== undefined &&
    first?.kind === "heading" &&
    keyOf(wordsOf(first.children)) === keyOf(title)
    ? rest
    : blocks;
}

type Draw = {
  onOpenLink?: (url: string) => void;
  onWiki?: (page: TopicRef) => void;
  pageOf: (title: string) => TopicRef | undefined;
};

/** The view's title is the h2, so a text's own top heading is an h3. */
function headingTag(level: number): ElementType {
  return `h${Math.min(6, Math.max(3, level + 1))}` as ElementType;
}

function drawBlocks(blocks: readonly Block[], draw: Draw): ReactNode[] {
  return blocks.map((block, index) => {
    switch (block.kind) {
      case "heading": {
        const Heading = headingTag(block.level);
        return (
          <Heading key={index} data-level={Math.min(block.level, 3)}>
            {drawInline(block.children, draw)}
          </Heading>
        );
      }
      case "paragraph":
        return <p key={index}>{drawInline(block.children, draw)}</p>;
      case "code":
        return (
          // A keyboard scrolls a wide line only when the block can take the focus.
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          <pre key={index} tabIndex={0}>
            <code>{block.text}</code>
          </pre>
        );
      case "quote":
        return (
          <blockquote key={index}>{drawBlocks(block.blocks, draw)}</blockquote>
        );
      case "list": {
        const items = block.items.map((item, at) => (
          <li key={at}>{drawItem(item, draw)}</li>
        ));
        return block.ordered ? (
          <ol key={index} start={block.start === 1 ? undefined : block.start}>
            {items}
          </ol>
        ) : (
          <ul key={index}>{items}</ul>
        );
      }
      case "table":
        return (
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          <div key={index} className="lib-md__table" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  {block.head.map((cell, at) => (
                    <th key={at} scope="col">
                      {drawInline(cell, draw)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, at) => (
                  <tr key={at}>
                    {row.map((cell, column) => (
                      <td key={column}>{drawInline(cell, draw)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      case "rule":
        return <hr key={index} />;
    }
  });
}

/** An item's first paragraph stands on the marker's line without a paragraph's air. */
function drawItem(blocks: readonly Block[], draw: Draw): ReactNode {
  const [first, ...rest] = blocks;
  if (first?.kind !== "paragraph") return drawBlocks(blocks, draw);
  return (
    <>
      {drawInline(first.children, draw)}
      {drawBlocks(rest, draw)}
    </>
  );
}

function drawInline(parts: readonly Inline[], draw: Draw): ReactNode[] {
  return parts.map((part, index) => {
    switch (part.kind) {
      case "text":
        return part.text;
      case "break":
        return <br key={index} />;
      case "code":
        return <code key={index}>{part.text}</code>;
      case "em":
        return <em key={index}>{drawInline(part.children, draw)}</em>;
      case "strong":
        return <strong key={index}>{drawInline(part.children, draw)}</strong>;
      case "del":
        return <del key={index}>{drawInline(part.children, draw)}</del>;
      case "link":
        return (
          <WebLink key={index} href={part.href} onOpenLink={draw.onOpenLink}>
            {drawInline(part.children, draw)}
          </WebLink>
        );
      case "wiki": {
        const page = draw.pageOf(part.title);
        const open = draw.onWiki;
        return page && open ? (
          <button
            key={index}
            type="button"
            className="lib-link"
            onClick={() => open(page)}
          >
            {part.label}
          </button>
        ) : (
          part.label
        );
      }
    }
  });
}

/**
 * A link out of the app: the host opens it, and the frame stays where it is. It checks the address itself, whoever
 * gives it: anything but an absolute http(s) one leaves the words and no anchor.
 */
export function WebLink({
  href,
  onOpenLink,
  className = "lib-link",
  children,
}: {
  href: string;
  onOpenLink?: (url: string) => void;
  className?: string;
  children: ReactNode;
}) {
  const address = webAddress(href);
  if (address === undefined) return <>{children}</>;
  return (
    <a
      className={className}
      href={address}
      target="_blank"
      rel="noopener noreferrer nofollow"
      onClick={(event) => {
        if (!onOpenLink) return;
        event.preventDefault();
        onOpenLink(address);
      }}
    >
      {children}
    </a>
  );
}
