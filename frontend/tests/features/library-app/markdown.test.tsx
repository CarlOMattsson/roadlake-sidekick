import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { parseMarkdown } from "@/features/library-app/markdown";
import { parseInline } from "@/features/library-app/markdown-inline";
import { Markdown } from "@/features/library-app/markdown-view";
import { WebLink } from "@/features/mcp-apps/ui/web-link";
import { webAddress } from "@/features/mcp-apps/web-address";

// The text of a saved page is written by other people: the renderer is an allowlist, and everything else stays text.

afterEach(cleanup);

/** What an attacker would want in the page: anything that runs, loads or submits. */
const ACTIVE =
  "script, img, iframe, object, embed, style, link, meta, form, input, svg, video, audio, base";

function draw(text: string) {
  return render(<Markdown text={text} />).container;
}

describe("hostile text", () => {
  it.each([
    "<script>alert(1)</script>",
    "<img src=x onerror=alert(1)>",
    '<iframe src="https://evil.example"></iframe>',
    "<svg onload=alert(1)>",
    "<a href='javascript:alert(1)'>tryck</a>",
    "<style>*{display:none}</style>",
    "<!-- dold --> synlig",
    "&lt;script&gt;alert(1)&lt;/script&gt;",
    "&#60;script&#62;alert(1)&#60;/script&#62;",
    "`<script>alert(1)</script>`",
    "```\n<script>alert(1)</script>\n```",
    "# <script>alert(1)</script>",
    "| <img src=x onerror=alert(1)> | b |\n| --- | --- |\n| <script>1</script> | c |",
  ])("draws %s as words", (text) => {
    const container = draw(text);
    expect(container.querySelector(ACTIVE)).toBeNull();
    // A bare https address inside the markup is an address like any other.
    for (const link of container.querySelectorAll("a"))
      expect(link.getAttribute("href")).toMatch(/^https:/);
    expect(container.textContent).toContain(
      text.includes("dold") ? "<!-- dold -->" : "<",
    );
  });

  it.each([
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    " javascript:alert(1)",
    "java\nscript:alert(1)",
    "java\tscript:alert(1)",
    "&#106;avascript:alert(1)",
    "\\javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "file:///etc/passwd",
    "blob:null/1",
    "mailto:a@example.com",
    "//evil.example",
    "/api/mcp",
    "#top",
    "",
  ])("has no link to %j, only its words", (address) => {
    const container = draw(`[tryck här](${address}) och <${address}>`);
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toContain("tryck här");
  });

  it("never draws an image: its words stand, and its address is not fetched", () => {
    const container = draw(
      "![en katt](https://evil.example/pixel.png) ![](https://evil.example/2.png)",
    );
    expect(container.querySelector(ACTIVE)).toBeNull();
    expect(container.innerHTML).not.toContain("evil.example");
    expect(container.textContent).toContain("en katt");
  });

  it("gives an attribute nothing it can break out of", () => {
    const container = draw(
      '[x](https://example.com/"onmouseover="alert(1)) [y](https://example.com/a "t\\" onclick=\\"1")',
    );
    for (const link of container.querySelectorAll("a"))
      expect(link.getAttributeNames().sort()).toEqual([
        "class",
        "href",
        "rel",
        "target",
      ]);
  });

  // 60 000 characters is more than the server sends in one part. Each text gets its own budget: a quadratic read of
  // one takes seconds, a linear one some tens of milliseconds. The budget sits well above the linear read, so a busy
  // machine does not fail it (it did at 250 ms), and below the quadratic one, so a blow-up still does.
  const SIZE = 60_000;
  const BUDGET_MS = 1500;
  const fill = (piece: string) =>
    piece.repeat(Math.ceil(SIZE / piece.length)).slice(0, SIZE);
  const wide = 3000;
  it.each<[string, string]>([
    ...[
      "*",
      "*a ",
      "**a *b ",
      "_a ",
      "`",
      "[",
      "[[",
      "![",
      "[a](",
      "[a](http://x.y) ",
      "> ",
      "- ",
      "|",
      "|a",
      "~~a ",
      "http://",
      "http://%",
      "h",
      "&",
      "\\",
      "a\n",
      "a  \n",
      "- a\n",
      "1. a\n- b\n",
      "|a|\n|-|\n",
      "<",
      "# #\n",
    ].map((piece): [string, string] => [JSON.stringify(piece), fill(piece)]),
    ["a code span that starts with a space", `\` ${"a".repeat(SIZE)}\``],
    ["a code span of spaces", `\`${" ".repeat(SIZE)}a\``],
    ["a heading of spaces", `# a${" ".repeat(SIZE)}x`],
    ["a heading of closing marks", `# a${fill(" #")}x`],
    ["an address of full stops", `http://a${".".repeat(SIZE)}x`],
    ["a link with a long gap", `[a](x${" ".repeat(2000)}y) `.repeat(30)],
    [
      "a wide table of empty rows",
      `|${"a|".repeat(wide)}\n|${"-|".repeat(wide)}\n${"|\n".repeat(20_000)}`,
    ],
    [
      "a staircase of lists",
      Array.from({ length: 1500 }, (_, n) => `${" ".repeat(n % 40)}- a`).join(
        "\n",
      ),
    ],
  ])("reads %s in time", (_, text) => {
    const from = performance.now();
    parseMarkdown(text, { wiki: true });
    expect(performance.now() - from).toBeLessThan(BUDGET_MS);
  });

  it("draws a bounded number of table cells, and the rows past them as text", () => {
    const cells = (text: string) =>
      parseMarkdown(text).reduce(
        (sum, block) =>
          block.kind === "table"
            ? sum + block.head.length * (block.rows.length + 1)
            : sum,
        0,
      );
    const table = (columns: number, rows: number) =>
      `|${"a|".repeat(columns)}\n|${"-|".repeat(columns)}\n${"|b|\n".repeat(rows)}`;
    expect(cells(table(3000, 1000))).toBeLessThanOrEqual(5000);
    // The bound is the whole text's, not each table's.
    expect(cells(`${table(50, 60)}\n`.repeat(10))).toBeLessThanOrEqual(5000);
    expect(cells(`> ${table(3000, 1)}\n\n`.repeat(20))).toBeLessThanOrEqual(
      5000,
    );
    // An ordinary table is whole, and its rows are as wide as its head.
    const [ordinary] = parseMarkdown("|a|b|\n|-|-|\n|1|\n|1|2|3|");
    expect(ordinary?.kind === "table" && ordinary.rows).toEqual([
      [[{ kind: "text", text: "1" }], []],
      [[{ kind: "text", text: "1" }], [{ kind: "text", text: "2" }]],
    ]);
    const cut = draw(`${table(1000, 8)}\nslutet`);
    expect(cut.querySelectorAll("tbody tr")).toHaveLength(4);
    expect(cut.querySelector("p")?.textContent).toContain("|b| |b|");
    expect(cut.textContent).toContain("slutet");
  });
});

describe("addresses", () => {
  it("keeps absolute http and https only, as the browser reads them", () => {
    expect(webAddress("https://example.com/a")).toBe("https://example.com/a");
    expect(webAddress(" HTTP://Example.com ")).toBe("http://example.com/");
    expect(webAddress("https://")).toBeUndefined();
    expect(webAddress(`https://example.com/${"a".repeat(3000)}`)).toBe(
      undefined,
    );
  });

  it("hands a press to the host and never moves the frame", () => {
    const onOpenLink = vi.fn();
    render(
      <Markdown
        text="Se [källan](https://example.com/a) och https://example.org/b."
        onOpenLink={onOpenLink}
      />,
    );
    const link = screen.getByRole("link", { name: "källan" });
    expect(fireEvent.click(link)).toBe(false);
    expect(onOpenLink).toHaveBeenCalledWith("https://example.com/a");
    expect(link).toHaveAttribute("target", "_blank");
    // The full stop after a bare address is the sentence's.
    expect(
      screen.getByRole("link", { name: "https://example.org/b" }),
    ).toHaveAttribute("href", "https://example.org/b");
  });
});

describe("WebLink", () => {
  it.each(["javascript:alert(1)", "data:text/html,x", "/api/mcp", ""])(
    "draws no anchor to %j, only its words",
    (href) => {
      const { container } = render(<WebLink href={href}>orden</WebLink>);
      expect(container.querySelector("a")).toBeNull();
      expect(container.textContent).toBe("orden");
    },
  );
});

describe("what a text is made of", () => {
  it("draws headings under the view's own title, lists, quotes, tables and code", () => {
    const container = draw(
      "# Ett\n\nText med *em*, **stark**, ~~struken~~ och `kod`.\n\n- a\n  - b\n- c\n\n3. tre\n4. fyra\n\n> citat\n\n---\n\n| A | B |\n|---|:-:|\n| 1 | 2 \\| 3 |\n\n```js\nlet a = 1;\n```",
    );
    expect(container.querySelector("h1, h2")).toBeNull();
    expect(container.querySelector("h3")?.textContent).toBe("Ett");
    expect(container.querySelector("em")?.textContent).toBe("em");
    expect(container.querySelector("strong")?.textContent).toBe("stark");
    expect(container.querySelector("del")?.textContent).toBe("struken");
    expect(container.querySelector("ul ul li")?.textContent).toBe("b");
    expect(container.querySelectorAll(".lib-md > ul > li")).toHaveLength(2);
    expect(container.querySelector("ol")).toHaveAttribute("start", "3");
    expect(container.querySelector("blockquote")?.textContent).toBe("citat");
    expect(container.querySelector("hr")).not.toBeNull();
    expect(
      Array.from(container.querySelectorAll("th, td"), (c) => c.textContent),
    ).toEqual(["A", "B", "1", "2 | 3"]);
    expect(container.querySelector("pre")?.textContent).toBe("let a = 1;");
  });

  it("reads escapes and the names of characters as the characters", () => {
    expect(
      parseInline("\\*inte\\* &amp; &quot;&#229;&quot; &okänd; 5 < 6"),
    ).toEqual([{ kind: "text", text: '*inte* & "å" &okänd; 5 < 6' }]);
  });

  it("shows what the server made inert as the characters it was", () => {
    const container = draw(
      "`&lt;b&gt;` `\\=1+1` \\$5 !\\[bild](https://example.com/a.png) \\[\\[Titel]]\n\n```text\n&lt;b> <b>\n```",
    );
    const codes = Array.from(
      container.querySelectorAll("p code"),
      (code) => code.textContent,
    );
    expect(codes).toEqual(["<b&gt;", "=1+1"]);
    expect(container.querySelector("p")?.textContent).toContain("$5 ![bild]");
    expect(container.querySelector("p")?.textContent).toContain("[[Titel]]");
    // A fenced block is stored as it came.
    expect(container.querySelector("pre")?.textContent).toBe("&lt;b> <b>");
    expect(container.querySelector("b, img")).toBeNull();
  });

  it("leaves the names of characters that turn or hide text as they were written", () => {
    for (const code of [0x202e, 0x200b, 0x2066, 0x2067, 0x2068, 0x2069])
      for (const name of [`&#${code};`, `&#x${code.toString(16)};`])
        expect(parseInline(name)).toEqual([{ kind: "text", text: name }]);
  });

  it("keeps the lines of a paragraph apart by one space, or by a break where two spaces ask for it", () => {
    expect(parseInline("ett \ntvå  \ntre\n*fyra*")).toEqual([
      { kind: "text", text: "ett två" },
      { kind: "break" },
      { kind: "text", text: "tre " },
      { kind: "em", children: [{ kind: "text", text: "fyra" }] },
    ]);
  });

  it("drops a heading's closing marks and keeps a # that belongs to it", () => {
    const heading = (text: string) => draw(text).querySelector("h3, h4")!;
    expect(heading("## Ett ##  ").textContent).toBe("Ett");
    expect(heading("# C#").textContent).toBe("C#");
  });

  it("reads a link with a title, brackets in its words and parentheses in its address", () => {
    const { container } = render(
      <Markdown
        text={
          '[a [b] c](https://example.com/x_(y) "Titel") [d](<https://example.com/z>) ![e](f) [ej (stängd'
        }
      />,
    );
    expect(
      Array.from(container.querySelectorAll("a"), (link) => [
        link.textContent,
        link.getAttribute("href"),
      ]),
    ).toEqual([
      ["a [b] c", "https://example.com/x_(y)"],
      ["d", "https://example.com/z"],
    ]);
    expect(container.textContent).toBe("a [b] c d e [ej (stängd");
  });

  it("leaves file_names_like_this and a lone * alone", () => {
    expect(parseInline("min_fil_här.md och 2 * 3")).toEqual([
      { kind: "text", text: "min_fil_här.md och 2 * 3" },
    ]);
  });
});

describe("[[links]] on a wiki page", () => {
  const pages = [{ id: "p1", title: "Utspridd repetition" }];

  it("opens the page it names, also by other case or other words", () => {
    const onOpen = vi.fn();
    render(
      <Markdown
        text="Se [[utspridd repetition]], [[Utspridd repetition#Tid|mellanrummen]] och [[Finns inte]]."
        wiki={{ pages, onOpen }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "mellanrummen" }));
    expect(onOpen).toHaveBeenCalledWith(pages[0]);
    expect(
      screen.getByRole("button", { name: "utspridd repetition" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Finns inte" })).toBeNull();
    expect(screen.getByText(/Finns inte/)).toBeInTheDocument();
  });

  it("keeps the line breaks of a text the owner pasted, and joins a page's wrapped lines", () => {
    const text = "Rad ett\nRad två\n\nNytt stycke";
    expect(draw(text).querySelector("br")).toBeNull();
    const { container } = render(<Markdown text={text} breaks />);
    expect(container.querySelectorAll("p")).toHaveLength(2);
    expect(container.querySelector("p")!.innerHTML).toBe("Rad ett<br>Rad två");
  });

  it("leaves out a first heading that says the title again, and no other heading", () => {
    const { container } = render(
      <Markdown
        title="Utspridd repetition"
        text={"# Utspridd *Repetition*\n\nText.\n\n## Utspridd repetition"}
        wiki={{ pages, onOpen: vi.fn() }}
      />,
    );
    expect(container.textContent).toBe("Text.Utspridd repetition");
    expect(container.querySelectorAll("h3")).toHaveLength(1);
  });

  it("are words inside a link, so one press has one address", () => {
    const { container } = render(
      <Markdown
        text="[läs *[[Utspridd repetition]]* här](https://example.com/a)"
        wiki={{ pages, onOpen: vi.fn() }}
      />,
    );
    expect(container.querySelector("button")).toBeNull();
    expect(container.querySelector("a")?.textContent).toBe(
      "läs [[Utspridd repetition]] här",
    );
  });

  it("are plain words in a source", () => {
    const container = draw("Se [[Utspridd repetition]].");
    expect(container.querySelector("button, a")).toBeNull();
    expect(container.textContent).toBe("Se [[Utspridd repetition]].");
  });
});
