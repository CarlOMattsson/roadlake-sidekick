# Sidekick MCP app design system

The rules every Sidekick MCP App view follows: the rooms (Start, Work, Journal, Shopping, Contacts, Communications, Library, Control)
and the inline cards. Source comments in `frontend/src/features/**` cite sections of this document as
"designsystem §N"; the numbering is stable. Tokens live in `frontend/src/features/mcp-apps/ui/tokens.css`,
the shared components in `ui/family.css`, `ui/row.css` and `ui/layout.css`. When a rule changes, change this
document and the token together.

Language: the rules are written in English, and the on-screen strings they quote ("Öppna Status", "Idag",
"Lägg till steg") are the Swedish default labels of the app; the English labels are the same keys (see
"Language" in §5).

Measurements are CSS px in a 412 px wide frame. "At 110 %" means the text scale used by the layout tests
(root font 17.6 px); rules for 150 % and 200 % describe large-text behavior. Layout tests run in a simulated
host. That is not a test in a real Claude or Android host, and nothing here claims it is.

## 0. The system at a glance

1. **Buttons: four levels, the same in every room.** Primary (ink, one per screen), secondary (outline),
   tertiary (text, 600) and destructive (red text). Compact is 40 drawn and 48 to tap. There is no tonal
   (grey-filled) level.
2. **One chosen state per level, never a frame on navigation.** The active room is a raised pill on the strip
   (`--sk-nav-active-bg` and `--sk-nav-active-shadow`) at 600; a chosen tab (level 2, `Tabs`) is 600 with a 3 px line
   under it; a chosen day is filled in `--sk-selected-bg` at 600. Chips and value segments keep the fill, 2 px outline
   and 16 px tick. The blue focus ring is the only ring on navigation (2026-11-20).
3. **One row template.** Every list row has 6 of air over its title and under its last text line, a 48 floor,
   a title of at most 3 lines (up to about 133 % text), exactly one meta line whose last part may end in an
   ellipsis, and at most one trailing control. No dividers between rows. The ring's column is 0 px wide.
4. **One section rhythm.** Section heading 18/24 600 (19.8 at 110 %), 24 above and 4 below its box.
5. **Headers.** A detail view is: back row, title directly under it, one meta line, controls. The journal's
   title row carries the day-step arrows and ⋯. Control's back row reads "‹ Arbete" and its title "Minne och kontroll"
   stands under it.
6. **States.** The frame is always real; only the content changes. The loading skeleton has no visible text and
   follows the row template. Every change is confirmed in the receipt bar (`useReceipt`/`ReceiptBar`, `ui/receipt.tsx`)
   at the view's foot, with Ångra when it can be undone; a row keeps its height and shows its new state. A failure is an
   icon, a heading, one sentence and "Försök igen"; a message about a shown view is `MessageBox` (info, warning, error).
   The component APIs are in `frontend/src/features/mcp-apps/ui/README.md`.
7. **Inline cards** end in a single link row ("Öppna Status · 10 fler ›").
8. **Fold row** (`Fold`, `ui/fold.tsx`): one component for every collapsible group: "Text (n) ⌄" in the section
   type, an optional meta line, the chevron on the content edge, 48 target, full width, no surface.
9. **Action row** (`.sk-action-row`): a 24 glyph in the ring's column, text in the row type on the title's x,
   48 high, no surface and no edge. Used for "+ Lägg till steg", "+ Koppla kontakt", "Flytta N försenade till
   imorgon" and "Pausa minnet".
10. **Locked:** compact 40/48, targets at least 48, no dividers between rows, no bottom navigation, no ×
    on an inline contact chip, contact ways folded, Control has three tabs.

## 1. Principles

1.1 **One rule per thing.** The same thing looks the same in every room: same measures, same words, same counter format.

1.2 **Content first.** Controls above content take at most one row per level. What is rarely used lives in ⋯.
There are no standing create fields: creating sits behind +, so between the room strip and the content there is
at most one row of controls.

1.3 **Ink means do, outline means here.** _Chosen_ (active room, chosen segment, chosen chip, chosen day) has
one form in both themes: surface fill, 2 px outline in `--sk-fg`, weight 600. _Inverse fill_ (ink) means only
the primary action, and a view has at most one. Inline cards have none. In dark mode the ink is dimmed
(`#c8c8cc`) so no surface is brighter than that. One mark per level: the outlined box says which room, an
underline says which view inside the room.

1.4 **Thumb and eye.** The target is 48 × 48 wherever the code gives it (`--sk-tap-lg`, 3rem); the base unit
`--sk-tap` is 44 (2.75rem), and inline cards, which must fit without scrolling, and the leading column of a list
row use 44. Everything pressable looks pressable. Colour never carries meaning alone.

1.5 **The host decides.** Colours, typeface and radii read the host's variables first and fall back to fixed
values in `light-dark()`. Every rule holds in light and dark mode.

1.6 **The same words everywhere.** "idag" and "imorgon" are one word, lower case inside a meta line and upper
case first in a heading or label. Headings and buttons do not end in a full stop; sentences do. A quantity
always has a unit ("8 st", "2 l").

1.7 **A row title has at most 3 lines in full-screen lists up to about 133 % text.** Above that it is not cut
and the detail view shows it whole. The meta line is exactly one line; only its last part may end in an
ellipsis, and no part is left out. Excerpts have at most 2 lines and inline titles at most 2.
`--sk-row-title-lines` is 3 in full screen and `none` when the frame is narrower than 19 rem (`ui/layout.css`).

## 2. Tokens (`mcp-apps/ui/tokens.css`)

**Type scale.** Six sizes (12, 14, 16, 18, 22, 28); no other sizes or weights are allowed. A view names a role, never a
size: `css-policy.test.ts` rejects a rem or px literal in `font`/`font-size` and any read of the host's `--font-text-*`
or the retired `--sk-text-*` outside `tokens.css`.

| Token                    | px / line                                      | Weight                                          | Used for                                                                                     |
| ------------------------ | ---------------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `--sk-type-title`        | 22 / 28                                        | 600                                             | view title: task, contact, list, the journal's date, "Minne och kontroll"                    |
| `--sk-type-display`      | = title; 28 / 34 in a wide frame's detail pane | 600                                             | a record's title in the detail pane (set by the split layout)                                |
| `--sk-type-read`         | = body; 18 / 30 in a wide frame                | 400                                             | journal text read and written in one size, at most `--sk-read-measure` (66ch)                |
| `--sk-type-card`         | 18 / 24                                        | 600                                             | inline card title                                                                            |
| `--sk-type-row`          | 16 / 20.8                                      | 400                                             | row title in every list, and "add" rows                                                      |
| `--sk-type-body`         | 16 / 24                                        | 400                                             | running text: description, journal text, summary, empty text                                 |
| `--sk-type-label`        | 14 / 18                                        | unchosen 500 `--sk-muted`, chosen 600 `--sk-fg` | room strip, tabs, chips                                                                      |
| `--sk-type-button`       | 14 / 18                                        | 600                                             | compact button                                                                               |
| `--sk-type-label-strong` | 16 / 20                                        | 600                                             | full button, back link, "Öppna …"                                                            |
| `--sk-type-menu`         | 16 / 20                                        | 500                                             | menu rows                                                                                    |
| `--sk-type-section`      | 18 / 24 (19.8 / 26.4 at 110 %)                 | 600                                             | section heading in `--sk-fg`, never red; the counter "(n)" is `--sk-muted` 400 (`.sk-count`) |
| `--sk-type-meta`         | 14 / 17.5                                      | 400                                             | meta line, card kicker, status chips, help text                                              |
| `--sk-type-caption`      | 12 / 16                                        | 500                                             | day strip weekday and "Idag"                                                                 |

**Spacing** follows 4, 8, 12, 16, 24, 32 (`--sk-s1`–`--sk-s6`). The side margin is 16 (12 below 400 px or from 150 % text).

| Place                                | Spacing                                                                                                                                                                                                                          |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| frame top → room strip (full screen) | 8, on top of the host inset                                                                                                                                                                                                      |
| room strip → first row               | 4                                                                                                                                                                                                                                |
| row template                         | `--sk-row-pad` 6 over the title and under the last text line, `--sk-row-min` 48                                                                                                                                                  |
| section heading                      | 24 from the last row's box (`--sk-section-above`), 4 to the first row's box (`--sk-section-below`); beside lists of one-line 48 rows the row's extra air (`--sk-row-air-extra`) is taken off so the glyph distances are the same |
| between blocks in one view           | 16                                                                                                                                                                                                                               |
| between buttons                      | 8                                                                                                                                                                                                                                |
| create field → receipt line          | 4                                                                                                                                                                                                                                |

**Touch targets.** One rule: the base is 44 (`--sk-tap`) and the minimum is 48 (`--sk-tap-lg`) for primary buttons,
fields, + and icon buttons. The exceptions are the inline cards and the leading column of a list row, which stay at 44.
A control drawn lower than its target gets a transparent `::after`. Adjacent targets never overlap. Layout
tests ask the browser which control a tap at each pixel reaches and require zero conflicts.

**Colour roles.** The host variable is read first; the fallback is `light-dark(light, dark)`.
Red is only for overdue, errors and deletion; "Idag" is `--sk-muted`, never amber.

| Role                       | Token                                                           | Light / dark fallback                          | Rule                                                                                                                       |
| -------------------------- | --------------------------------------------------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| background                 | `--sk-bg`                                                       | #ffffff / #1c1c1e                              |                                                                                                                            |
| surface (card, strip)      | `--sk-surface`                                                  | #f4f4f5 / #2a2a2d                              |                                                                                                                            |
| text                       | `--sk-fg`                                                       | #1f1f1f / #ededed                              |                                                                                                                            |
| written text under a title | `--sk-fg-2`                                                     | `color-mix` of `--sk-fg` 55 % and `--sk-muted` | an excerpt, between the title and the meta line                                                                            |
| muted text                 | `--sk-muted`                                                    | #5f6368 / #a1a1aa                              | metadata, placeholders (at least 4.5:1)                                                                                    |
| divider                    | `--sk-line`                                                     | #e4e4e7 / #3a3a40                              | only under the room head and the tab row, never between rows                                                               |
| outline                    | `--sk-border`                                                   | #8a8a90 / #75757d                              | secondary buttons, fields, chips, panels (at least 3:1 against both page and surface)                                      |
| chosen                     | `--sk-selected-bg`, `--sk-selected-line`, `--sk-selected-width` | #e8e8e8 / #3a3a3a, `--sk-fg`, 2 px             | chosen chip and segment: fill, 2 px outline (the edge plus 1 px inset, so nothing moves), 16 px tick (`--sk-check`), 600   |
| active navigation          | `--sk-nav-active-bg/-fg/-line`                                  | = `--sk-bg` / `--sk-fg` / `--sk-fg`            | active room and chosen day: page colour on the strip's surface, 2 px outline, 600                                          |
| inverse (ink)              | `--sk-inverse-bg/-fg`                                           | #1f1f1f / #c8c8cc, text #fff / #1c1c1e         | only the primary action; the host's `--color-background-inverse` wins                                                      |
| overdue                    | `--sk-overdue-fg`                                               | #b42318 / #ff8a80                              | text only                                                                                                                  |
| error                      | `--sk-danger-*`                                                 | tokens.css                                     | error icon, destructive menu text                                                                                          |
| skeleton                   | `--sk-skeleton`                                                 | 11 % `--sk-fg` in `--sk-bg`                    | the page's own grey                                                                                                        |
| hover, held                | `--sk-hover`, `--sk-press`                                      | 5 % / 9 % `--sk-fg` over what lies under       | rows, tabs, chips, rooms, icon buttons; only in `@media (hover: hover)` and never with `data-host-pointer="coarse"`        |
| row open in the detail     | `--sk-row-selected`                                             | 8 % `--sk-fg`                                  | `aria-current="true"` on a `[data-sk-row]`: a fill, never a frame                                                          |
| hovered primary            | `--sk-inverse-hover`                                            | ink 85 % toward its text                       | the ink button and the round + under the pointer                                                                           |
| layer                      | `--sk-shadow-2`                                                 | soft drop + 1 px `--sk-line`                   | popover menu, the board's drawer                                                                                           |
| focus ring                 | `--sk-ring`                                                     | #2563eb / #7aa7ff                              | one ring everywhere: 2 px, 2 outside; inside the box where the box meets an edge (room tabs, icon buttons, ⋯ menu entries) |

An accent palette (`--sk-accent-<name>-line`, eight names) exists for domain colours; only the line is defined.

**One focus mark, pointer feedback.** Focus is the ring alone: `outline` is `none`, `var(--sk-ring)` or, under forced
colours, `Highlight` (`css-policy.test.ts`); a chosen or selected state is a fill or the 2 px contour shadow, never an
outline. j/k move real focus, so a row reached by keys and by Tab draws the same ring. Every row that opens carries
`data-sk-row` (the row kit sets it with `onOpen`); one rule in `row.css` draws its hover, held and selected tones as a
layer 8 past the row on each side with radius 8, so the text stands still, and turns its › from `--sk-muted` to
`--sk-fg`. A `:hover` rule stands only inside `@media (hover: hover)` (policy), so the phone draws what it drew.

**Motion.** `--sk-dur-fast` 100 ms (hover, menus), `--sk-dur-base` 160 ms (a pane, the drawer), `--sk-dur-slow` 240 ms
(a receipt) with `--sk-ease-out`; all three are 0 ms under `prefers-reduced-motion` in `tokens.css`.

**Desktop sizes** (used from a 64rem frame): `--sk-shell-max` 80rem, `--sk-list-w` 22.5rem, `--sk-detail-max` 45rem,
`--sk-drawer-w` 27.5rem, `--sk-menu-w` 15rem.

**Radii.** 8 for buttons, fields and tab markers; 12 for cards and panels; 999 only for chips and avatars.

## 3. Components

**Room strip (Rumsremsan).** A room stands where its use puts it, not where its subject would: the rooms used several
times a week are equal tabs (`flex: 1 1 0`, never narrower than their name), Start · Arbete · Dagbok · Inköp, the
start view first and then the most used, then the last cell **Mer ⌄** with the rooms used about once a week or less
(Kontakter, and the opt-in Kommunikation and Bibliotek). The row holds at most four rooms and Mer, the five cells a 360 frame has room for in both languages, and
a room that would be a fifth is a row of Mer. A daily habit that needs no room of its own (the day's review) is a
block of the start view, never a cell. The room of an opt-in feature is drawn only while the instance has it on
(`SIDEKICK_ENABLED_ROOMS`), in the row or in Mer by the same rule. The order is fixed at design time and never
follows use, so no cell moves under the thumb. Mer opens the one `Menu`: a popover under the
cell with the start edges aligned (with a mouse, or in a frame of at least 40 rem), on a phone a panel over the room
under the strip, which a press outside closes. Its rows are rooms only, with at most one meta line that asks for a
decision, and the room you are in is ticked. While a room of Mer is open the Mer cell shows its name and the raised
pill ("Kontakter ⌄"). Mer is not drawn when none of its rooms is on. `g 1`–`g 4` go to the tabs in order; `g 5` opens
Mer. Cells are `--sk-type-label`, 40 high: 32 drawn in a 4 px frame; each room button's own box is 44 high (the drawn
cell is its `::before`) with a 48 target. The active room is a raised pill without a frame; the others are
`--sk-muted` 500, so only the current place is bold and the weight change moves nothing sideways. When the labels do not fit on one
line (measured, no breakpoint) the strip becomes a room picker: the active room's name and ⌄ ("Arbete ⌄"),
opening the same menu with a tick on the chosen room. There is no 2 × 2 grid. The strip shows in every
full-screen room; detail views mark the parent room. In Control the strip has no chosen room (no
`aria-current`, labels all muted; the picker reads "Rum ⌄" / "Rooms ⌄", no item has `aria-checked`). It is
`position: sticky` on the page colour and the fixed chrome is bounded: 96.4 at 110 %, 99 at 150 %, 104 at 200 %.

_What a cell draws_ follows the frame by default (`auto`): the names alone where the frame is wider than 32 rem, as
above, and in a phone's frame each room's 20 glyph, with the name 6 after it in the room that is open only. The
other cells, Mer among them, are their glyph alone (Mer's with its ⌄), so a row of five holds where five names do not,
and the glyphs are learnt by moving between the rooms: each shows its name when it is opened. Every cell is named
for assistive technology (`aria-label`), a cell that does not draw its name also in `title` (the tooltip), and none is
narrower than 44. The open room's cell takes the width its name needs from the others; the strip keeps its 40, its
place and its width whichever room is open. At large text (a frame of 17.25 rem or less, 412 px at 150 %) the names
stand alone again: they are large enough there, and the chrome keeps its bound. The placeholder before the first
result draws the same strip (`awaiting.css`), so nothing moves when the room arrives. The instance may choose one
face for every width instead (`SIDEKICK_MCP_APP_NAV_ICONS`, written into the app document as `sidekick-nav-icons`),
and on the phone app the owner chooses (Inställningar → Rumsraden: Auto · Text · Båda · Ikoner, Auto the default, so
the phone app draws what Claude draws on a phone): `off` is the names alone at
every width; `label` is a glyph 6 before each name, and in a frame of 32 rem or less what `auto` draws there; `only`
draws the glyph alone, each cell named in `aria-label` and `title`. The strip is 40 and every target 48 in all of
them. In the wide head `only` makes every cell 48 wide. The glyphs are one family in
`ui/icons.tsx` (2 px outline on the 24 box): house (Start), ticked ring (Arbete), notebook (Dagbok), basket (Inköp),
two people (Kontakter), open book (Bibliotek), bolt (Automationer) and four tiles for Mer, which never borrows the ⋯
of a room's tools. Mer's menu rows are names in every mode.

**Menu (Meny).** One `Menu` for ⋯, a row's quick actions and Mer: with a fine pointer or in a frame of at least 40 rem
a popover (240 wide, 13.75–20 rem, radius 12, 4 of air inside, `--sk-shadow-2`, in the top layer so it moves nothing),
on a phone the panel in the flow (`.sk-menu-panel`, the surface, radius 12, a hairline between entries). An entry is
a 44 row in `--sk-type-menu` (16/20 500). _Meta line:_ an entry may carry one second line under its name in
`--sk-type-meta` `--sk-muted` ("4 att läsa", "1 misslyckades idag"); the row is then 6 + name + meta + 6, at least 48.
It holds one number that asks for a decision and is left out when there is nothing to say ("Kontakter" alone); a
count of 0 is never shown. _Tick:_ a mark the record carries (`aria-pressed`) or the place you are (`aria-current`, the
room of Mer you stand in) is the chip's tick at the entry's end, centred on both lines; never a bold or filled entry.
A deletion is last, in `--sk-overdue-fg`, after a divider in the popover. Mer holds rooms only; tools stay in ⋯. The
button's ↓ opens on the first entry and ↑ on the last; Escape closes and puts the focus back on the button.

**Insight line (Insiktsrad).** `InsightLine`: one sentence the server wrote about what Sidekick noticed ("Du sov
dåligt, så den tunga uppgiften flyttades till imorgon."), in `--sk-type-body` `--sk-fg`, without a heading, surface or
edge, as the first block of a view (Start, Automationer). No sentence, no block. In a full-screen list it stands in at
most 2 lines (`--sk-insight-lines`), cut after a whole word with "…" (never inside a word; the whole sentence is read
by screen readers); like a row title it is not cut in a full-screen frame narrower than 19 rem (large text). Under it
either "Visa mer ›" (a compact tertiary with ›, 12 at its sides, 8 up into the sentence's last line box, its text on the start edge, 48
target) that opens the view that says more, where the sentence stands whole (`density="detail"`) with its graphs, or,
where there is no such view, "Visa mer" in place without › (`aria-expanded`, then "Visa mindre"), only when the
sentence is cut. In an inline card it keeps its 2 lines and has no button: the card's link row leads on.

**Room head (Rumshuvud)** is the row under the strip, 44 high. On the left are the room's tools: tabs (Work),
a search field (Contacts) or the date title (Journal). The room's name is never repeated as a title. On the
right are icon buttons in a fixed order counted from the right: ⋯ outermost, then +, then search; their centres
are 28, 76 and 124 from the right edge (384, 336, 288 at 412), 48 apart, so targets of 48 × 48 meet in the gap.
The head stays one row at every width and text size. When the tabs do not fit beside the icons they are replaced by a view
picker with the chosen view's name and ⌄ ("Status ⌄"), opening the same menu as ⋯. The search field in Contacts
has no frame but a field surface (`--sk-surface`, radius 8, 40 drawn, 44 target, 8 under the strip); focus is a
2 px inset ring (a system `Highlight` outline under forced colors). Search is a standing field where search is
the room's main action (Contacts) and an icon where tabs take the row (Work). Every room's ⋯ menu ends with "Minne och kontroll"
("Memory and control").

**Back row (Tillbakarad)** on detail levels is 44 high with a 48 target, 4 under the strip, on the same y as the
room head. On the left is "‹ Parent" as a text button (`--sk-type-label` 600, no frame) that always names the
destination. On the right is only ⋯: no pencil and no +. "Redigera" is the first item in ⋯, and a tap on the title edits too.
An area has no page, so its ⋯ stands on its heading under Projekt: muted, 44, on the name's first line, and only in fullscreen.
The title (`--sk-type-title`) follows directly under the back row, without a kicker. Actions never sit on the
title row. Links are removed in ⋯ as "Ta bort koppling till {name}", one item per link, with Undo.

**Icon button (Ikonknapp).** No frame; a 44 × 44 box with a 24 glyph, 48 target (`::after`). Glyphs come from
`ui/icons.tsx`, so there is one ⋯ and one ›. Everything trailing ends on the content edge (a 24 glyph is centred
28 from the right). Row chevrons use `--sk-chevron` = clamp(24 px, 1rem, 32 px). `aria-label` is required. An
open ⋯ or search has no fill of its own (its box reaches 10 into the side margin, past the panel under it); the
panel or field it opened shows the state. In the ⋯ panel each entry reaches 12 into the panel's padding, so its
ring lies inside the entry, 8 clear of the text and under the hairline above.

**Buttons (Knappar).** All radius 8.

- _Primary_ `.sk-btn--primary`: the inverse pair, 600. At most one per screen, none inline. Full: 48 high,
  16/20. Compact `.sk-btn--compact`: 40 drawn, 48 tap, 14/18. Round `.sk-iconbtn--primary`: the + of list heads, an
  ink circle; while disabled it is a plain tertiary glyph and while its create field is open it is drawn held.
- _Secondary_ `.sk-btn--secondary`: no fill, 1 px `--sk-border`, `--sk-fg` 600. At most two per screen.
- _Tertiary_ `.sk-btn--quiet`, `.sk-btn--open`: no surface, `--sk-fg` 600, `--sk-surface` while held. Any number,
  at most one per row.
- _Destructive_ `.sk-btn--danger`: `--sk-overdue-fg` 600, no fill, no edge. Only in ⋯ and the row menu, followed by Undo.
- Disabled is opacity 0.5. A "+" prefix is used only when the button creates something directly in the app; what goes through Claude
  gets none ("Berätta mer om dagen").

**Tabs versus chips (Flikar).** _Tabs_ switch between views of the same content (Agenda/Status/Projects;
Control's Deleted/History/Sidekick's memory). They are left-packed with width by content, `--sk-tabs-h` high
(min(48 at 110 %, 56)), no fill; chosen is 600 `--sk-fg` with a 3 px line, unchosen 500 `--sk-muted`; a
hairline runs the full width under the row. If they do not fit they become the view picker (Control's, which has no icons,
may wrap at 200 %). _Chips_ never filter. The only chip is the _property chip_ in detail views ("fre 30 okt ⌄", "Att göra ⌄"):
40 high, 48 target, 1 px `--sk-border`, radius 8, 14/18 500, a ⌄ at the end; it shows a value, so it has no chosen state; a tap opens
the date picker or a menu with a tick on the current value. In menus, chips do have the chosen state. The
segmented control (Control, draft review) has a 1 px outline, radius 8 and equal segments; its chosen segment uses the
chosen state.

**Chosen states (Valda lägen).** One form: the chosen fill, a 2 px outline in `--sk-fg`, 600, plus a 16 px tick on
chips and segments. Rooms and days use the active-navigation pair. Tabs use the 3 px line.

**Row (Listrad).** Every room draws the same row (see §0.3 and §1.7). Order of the meta line: time/overdue ·
status · project/link, one line, the last part may end in an ellipsis; each part is unbreakable and " · " hangs in the column gap. Overdue is
red text on the time only ("5 dagar försenad"). A meta line never repeats its group.

- _Leading column:_ a ring (task, item; 22 drawn, 24 glyph, 32 from 133 % text; `--sk-ring-glyph`), a 32 avatar
  (contact), or none (notes start at 16). The ring's button is `--sk-lead-w` wide and hangs into the margin so the ring starts
  on the content edge and the title follows 12 later; the ring's column costs 0 px. Its target is the whole column in
  the row's height; a held ring shows a 40 disc in `--sk-surface` behind it. "Mark done" is the same circle in Work and
  Shopping. A done row at rest is an outlined tick in `--sk-muted`; steps are not struck through.
- _Trailing slot:_ every row that opens a view ends with › (24 wide box, glyph 24, 16 below 400 px or from
  150 %; hidden in full-screen at 150 % text or more, where the whole row still opens). The whole row opens
  (`::after` of the title button covers it); the ring, Undo and quick actions sit above that cover. A row that opens
  nothing has neither › nor ⋯. Quantities are right-aligned with `tabular-nums` at the content edge.
  There is no ⋯ in list rows.
- _Quick actions (Snabbval):_ a long press (`contextmenu`), Shift+F10 or the menu key opens the row menu
  (`aria-keyshortcuts`); the same choices exist in the detail view. A visually hidden button "Fler val för {title}" opens
  it for screen readers. The menu has two labelled groups, Status (To do · In progress · Blocked · Done) and Date (Today ·
  Tomorrow · Next week · Pick a date …), as chips in the chosen state; the open row is the panel's first row with × (48 × 48, "Stäng")
  in the chevron's column; the panel has `--sk-surface`, 1 px `--sk-border`, radius 12, and keeps 8 from the content edge.
  "Pick a date …" is itself the date control: a transparent native date input fills the chip's target. At 150 % text or more
  Status and Date become fold rows. After opening, the menu scrolls into view above the host's reply field
  (`scroll-margin-block-end`).
- _Tips:_ the long-press tip ("Håll inne en uppgift för fler val.") sits last in the list in muted meta type until the first
  use; with a fine pointer it reads "Högerklicka … eller tryck Shift+F10 …" and is the row's `aria-description`. It takes no frame and pushes nothing down.
- _Right-aligned actions_ (Undo, Restore) are compact tertiary buttons in the trailing slot, centred on the title line; a long
  title keeps its width and the button moves to the meta line's middle, and the row grows to fit it.
- _Add rows:_ "+ Lägg till steg", "+ Koppla kontakt", "+ Lägg till vara" are action rows (48, the + in the ring's column).
- Titles and meta lines use `overflow-wrap: break-word` and `hyphens: manual`, never `anywhere`.

**Note row (Anteckningsrad).** One row for Journal and Contact: the title, the meta line ("12:30 · Anna Andersson · 1 uppgift"),
then an excerpt of at most 2 lines in `--sk-fg-2`. In Journal, a title over 50 characters says the gist itself: its summary is
folded under the row ("Sammanfattning ⌄"), whole when open, and a summary that only repeats its title is not shown. › aligns with the title line. No icon, no frame, no surface.

**Chevron rule (Chevronregeln).** › means "opens a view". ⌄ right after a label means "unfolds" and turns when open; › is
never used to unfold. ⋯ lives only in heads (room head and back row), never in a list row. An undone row that has collapsed shows no ›.

**Section heading.** 18/24 600 in `--sk-fg`, see §0.4. A section without content shows no heading. Counters read "Name (n)" and appear
only where the number carries a decision: "Försenade (2)", the status groups in Status, "Köpta (1)". Time groups and stores have none. In running
text counts are words: "1 av 7 köpta". _Which number:_ a heading counter counts open rows, the same list as the section's action ("Flytta 4 …");
a row that still shows Undo is a receipt and counts in the group it now belongs to. Headings inside inline cards have no counter.

**Create (Skapa).** Two levels, one rule. + in a room head creates an object at the room's top level (task, contact); a "+ Lägg till …" row creates a
part inside the open object (step, link, item). Nothing is open at rest; + unfolds `.sk-createfield` 8 under the row, with focus.
The field is 48 high with a placeholder example, followed by a 48 square: × ("Stäng") when empty, the primary + ("Lägg till")
when it has text. Return creates and keeps the field open; Esc and × close it and return focus to +. If the new object lands out of view the field shows a
receipt "Tillagd: {name} · {group}" (`aria-live="polite"`), 4 under the field. In a grouped list the add row stands before the groups (Shopping);
in an ungrouped sublist it stands last. A standing text field exists only in Contacts, and always means search.

**Inline card.** A card is `--sk-surface`, radius 12, padding 16, no scrolling, no ink. Parts in fixed order: the _kicker_
(`--sk-type-meta`, muted: "Arbete · ons 4 nov"), the _title_ (`--sk-type-card`), the _body_ of at most 3 rows with no
sub-headings and no status glyphs (a row is title + metadata), at most one muted meta line, and a single link row. The
link ("Öppna Status · 10 till ›", `OpenLink`) is tertiary, 40/48, and the card has 8 under it. The count is the same
function in every card (`hiddenRows`: the target view's rows minus the card's visible rows). A name that opens something is a link: `--sk-fg`, underlined 1 px.
Work's inline row (`InlineRow`) is one title line with ellipsis in full width and its meta on its own line; the whole row opens
and it ends with ›. Heights at 412 (110 % text): agenda card ≤ 340, receipt cards ≤ 250, none above 450 including the host's title row.
The board card's bar uses mid-grey for To do, ink for In progress, and a diagonal hatch in ink inside a 1 px ink edge for Blocked; it never uses red. Receipts say the outcome:
"Tillagd: …", "Uppdaterad: Mjölk, nu 2 l", "Fanns redan: Mjölk".

**States (Tillstånd).** The frame (strip, head, back row) is always drawn for real; only the content changes.

- _Loading:_ no visible text (a sentence is read by screen readers through `aria-live`). The skeleton is built from
  the same components as the loaded view, with the row template: a ring outline in `--sk-skeleton`, one title bar per
  title line, one meta bar. Rows show after 300 ms. It does not guess group structure: one heading placeholder and five rows with
  different widths, and the first row stands on the loaded view's y (±2). The pulse stops under `prefers-reduced-motion`.
- _Load failure:_ no box. In the row system: a 24 icon in `--sk-danger-line` in the ring's column, a heading in row type 600
  without a full stop ("Uppgifterna kunde inte hämtas"), one muted sentence, and "Försök igen" (primary). The sentence is "Sidekick svarade inte." alone; "Kontrollera
  anslutningen." is added only when the cause is a network failure. While retrying the button reads "Försöker igen…" with `aria-busy` and the create + stays disabled.
- _Refresh failure:_ when a list was already shown it stays; one row on top reads "Kunde inte uppdatera" with a tertiary "Försök igen".
- _Write failure:_ a line under the control in `--sk-danger-fg`: "Det gick inte att spara. Försök igen." and a retry text button.
- _Undo (Ångra):_ the row stays in place for 15 s (`UNDO_MS`): filled ink ring with a knocked-out tick, muted title,
  no ›, the meta line "Klar", and "Ångra" as a compact secondary button with a 2 px timeline along its foot that shrinks to 0 in 15 s; the timer holds
  while the pointer or focus is on the row, and the timeline is not drawn under `prefers-reduced-motion`. The row's height is unchanged.
  Counters already count the open rows. When the time runs out a done row leaves its group (200 ms collapse, none under reduced motion); focus moves to the next row's ring, otherwise the previous, otherwise the
  heading. A moved row stays with "Flyttad till …" until the next read. "Klara här (n) ⌄", last in the agenda, lists rows done since it was opened.
- _Empty (Tomt):_ one full sentence with a full stop in body type, muted, followed by the write action when there is one ("Inga steg än.",
  "Inget skrivet den här dagen.", "Papperskorgen är tom."). A search without a hit adds "Rensa sökningen". An empty detail section without a write path is not shown.

**Day strip (Dagremsan).** The journal's title row is the date ("Tisdag 3 november") with the add + (`.journal-day-add`, ink, 40/48) and ⋯ on the same row.
The row below is "‹ 29 okt–4 nov ›": ‹ and › are 48 × 48 icon buttons with 24 glyphs next to the interval (gap 0), plus "Idag"
after › when the week lacks today. They step one week to the same weekday; the strip chooses a day, a swipe steps a week and the arrow keys a day. › is
`aria-disabled` (`--sk-border`) in the week containing today and never hidden. The strip shows seven days ending today (or the week of the chosen day), no future days;
cells are equal width, 56 high, with weekday (caption, muted), date (18/22 500) and a marker row where a 6 px `--sk-muted` dot means "has notes". The chosen day is
filled in `--sk-selected-bg` at 600, without a frame. Since 2026-11-20 the strip is the calendar week, Monday to Sunday (days after today disabled), the same week as the
week view; in fullscreen the head's first row is the `Tabs` "Dag | Vecka" with "Idag", + and ⋯ at its end, the second row is "‹ Vecka 47 · 16–22 nov ›" in both views,
and the day's title stands under the strip.

**Day summary (Dagens sammanfattning).** The label "Dagen i korthet" is meta-sized, 15.4/600 `--sk-muted`, 4 above the summary, which is an ingress
in body type. "Anteckningar" follows 16 under the summary. A day with a summary or notes has no button in the content: the add action is the + in the title row.
An empty day shows one muted sentence 12 under the strip and the full button "Berätta om dagen" with a hint ("Claude frågar om dagen och
sparar det i dagboken."). A day shows "Gjort" (done that day, read-only) as a fold row under the summary: "Gjort ⌄" with a count line that lists only non-zero parts ("6 uppgifter · 3 steg · 12 varor köpta"),
collapsed by default; unfolded, one muted label per kind and rows without buttons.

**Task view.** Title → meta line ("5 dagar försenad · Projekt", overdue in `--sk-overdue-fg`) → one control row: date chip, status chip, "Markera klar" (compact primary) →
description ("Visa mer ›" is a meta-sized link). A task without steps shows only "+ Lägg till steg"; the "Steg" heading is for screen readers until a first step exists. Steps are rows with a square in
the ring's column and a long press for their menu.

**Contact view.** Title, then the profile line "relation · roll · organisation" (the same function as the list row, one line with an ellipsis, address never shown), nicknames under it. "Om {first name}"
holds the note. "Kontaktvägar ⌄" is a fold row with the meta "E-post och telefon", collapsed by default and absent when both are missing; unfolded it lists the values as rows that open through the
bridge's `openLink`. Then Tasks, Notes and Projects with the usual section rhythm.

**Control.** Back row "‹ Arbete" (or the source room), title "Minne och kontroll", then three tabs: "Borttaget · Historik · Sidekicks minne" ("Deleted · History · Sidekick's memory"). Deleted rows end in a tertiary "Återställ"; History
lists changes and Claude's activity, newest first, with Undo/Restore in the same style; Sidekick's memory starts with "Minnet är på" at section level with its meta line, then
"Pausa minnet" as an action row, then the "Källor" group with a switch per source. The switch is a ruled track: on = `--sk-fg` track with a `--sk-bg` knob, off = 2 px `--sk-border` edge with a `--sk-muted` knob, no text beside it;
the state is the first part of the row's meta ("På · 214 anteckningar i minnet"). Tabs stick under the strip; the title scrolls away.

**Shopping.** A list with a progress row ("1 av 8 köpta" with a bar), "+ Lägg till vara" before the store groups, one ring per item (a tap on the ring buys, the rest of the row opens the item's edit form
like a long press), and "Köpta (n) ⌄" as a fold row. The tip "Tryck på ringen när du köpt något." shows until the first use and then never again.

**Decision card (Beslutskort).** One card for everything Sidekick or Claude proposes and the owner answers (a
suggestion, a ready conversation, a suspicious suggestion), `DecisionCard`. Parts in fixed order: the trust note when
the check found something, the kicker with the source ("Förslag · från Morgonmejl · 07:02", then "· ändrad av dig"
when the owner edited it), the title (what changes, written by the server), the changes ("Roll: Projektledare", label
muted), "Varför" and its sentence (meta, muted), and the answer row. **Avböj is on the left and Godkänn on the right,
always.** Inline Godkänn is a compact secondary and Avböj a compact tertiary; in the full-screen detail Godkänn is the
compact primary, Avböj a secondary and Ändra stands apart at the start; below 30 rem the two answers share the width,
48 high. Inline shows at most two changes ("+n" for the rest) and "Varför" in two lines; under a trust note one change, no
"Varför", and the note's first reason. The card of one suggestion in the chat shows every change with
every text whole, and where that does not fit it offers Granska instead of Godkänn: no approve button stands beside a
cut text. In the inbox the same holds for a card up to 340 high; a higher one is short and leads to its detail. The detail shows every change ("före → efter", the old value struck through),
every reason and the check line ("Kontrollerad · säker 94 %", "Inte kontrollerad"). A failed answer puts its line under
the buttons and the card stays; a decided card becomes its receipt ("Tillagd: Lena Holm · Öppna ›") and keeps its height
while Ångra is offered. Inline the four states (ok, unsure, suspicious, a group of three with one taken out) are under
250 at 320–412 (110 % text), sv and en.

**Trust levels (Varningsläget).** Two levels, both amber (`--sk-warning-*`) and both with ⚠ and words, so colour never
carries them alone; red is never used, because red means failure, overdue or delete. _Unsure_ ("Kontrollen var
osäker: …") is the tinted band; the card keeps both answers but is never in a group. _Suspicious_ ("Misstänkt förslag:
…") adds the warning line as an edge and a 3 px start bar, and the card has **no Godkänn**: inline it offers Avböj
(framed, the suggested answer) and Granska, and shows no change; the detail has Avböj as the primary and "Godkänn ändå"
as a tertiary that asks once ("Godkänna ett misstänkt förslag?", focus on Avbryt, Escape takes it back). The reasons are
the app's own sentences for the server's closed codes (flags from the screen, reason codes from the checker), never
text from a mail or a model. Suspicious: a suspicious verdict, or a flag for money, an imitated address or text aimed at
an AI; unsure: an uncertain verdict or any other flag. Untrusted text (a line of the mail) is shown only in the detail,
as `QuoteBlock` under "Ur mejlet, inte skrivet av Sidekick": plain text, no links, an address reduced to its domain.

**Approve group (Godkänn alla).** The suggestions the server marked safe together (`ApproveGroup`; the app decides
nothing): a heading ("3 säkra förslag"), one 44-high row per suggestion with a square box that is **ticked while the
row is in the group** (a round tick means done, and nothing here is done yet), and one secondary button that counts
("Godkänn alla 3", "Godkänn 2 valda"). A tap on a row takes it out or back; there is no "select all". Where Claude's
voice mode answers, one confirmation covers at most three, and the rest are counted over the button ("Visar 3 av 5,
högst 3 åt gången"). A suspicious or unsure suggestion is never in it. Under each name a muted line says what else
approving sets ("Förfaller: fre 27 nov · Projekt: Köket"). **The button covers only what the owner can read.** Where
the group fits its card (measured) every row stands whole. Where it does not, a name is cut after two lines and the
muted line after one, and a row with a cut text is out of the group, its box empty, with "Läs allt för att ta med" under
it; opening it takes it in, and it stays in when it is closed ("Visa mindre"; then "Läst · Visa igen" stands under it).
Inline one row is open at a time and the card stays under 560: a row that would not fit has "Granska ›" to its detail
instead, as has one whose content the list does not say whole (over 1 000 characters, a project that is gone, a field
the app does not know). At large text the height budget grows with the text size, up to about one phone screen: the card
grows past 560 rather than cutting what the button covers, and past that screen the long rows are cut.

**Automation card.** Inline an automation is a summary: its purpose, when it runs and what it reads, and while it waits
for approval how it handles its suggestions (the one emphasised line) and its limits. It has no Godkänn: an approval
covers the whole instruction and every condition, which do not fit 560, so its link row is "Läs allt och godkänn ›" and
the approval stands last in the full view, under all it covers. There the instruction is never folded while it waits.

**Choosing fact cards.** The facts Claude proposes from a source (`FactProposalCard` in `start-app/review`) use the
same group: the question on the row, its answer as the muted text under it, all in until one is tapped away, then
"Skapa 2 kort" and the text button "Inga av dem". Question and answer stand whole, or the fact is out until "Läs allt för
att ta med" has shown it. Three at a time ("1–3 av 7"), which is what a phone's card has room for and what one
confirmation may cover; a fact of more than 250 characters stands alone ("4 av 7"), so that the card stays under 560.
A fact taken out is dropped with the press; one that was never read is not decided and comes with the next. Nothing is a
card before the press.

**Library (Biblioteket).** One list with tabs Att läsa, Ämnen and Alla. Att läsa reads downwards as the next decision:
"Läs härnäst" (what the owner marked), "Olästa (n)", and last "Att bearbeta (n)", what Claude has not tidied. A row is
the row template: the title, then "example.com · 6 min · Skummad"; the step "Tillagd" is never said, since every row
has it. The topics are the tag filter's chips, one at a time. + opens one field that takes a link or a text.

- **A source** is read as a text, at the reading measure, under its controls: "Öppna källan", the three reading steps as a
  value segment (one tap, in both directions) and the switch "Läs härnäst". "Markera som läst" stands at the text's
  end, where the reader is when it has been read. **"Memorerad" is a line and never a control**: the review sets it.
- **Text from other people** is drawn by the allowlist renderer (`library-app/markdown-view.tsx`): React elements of
  fixed kinds and text nodes, never markup. No image is fetched, a link is http(s) only and goes through the host, and
  a `[[title]]` is a link only when the server names its page.
- **An untidied source** shows no text: it says that Claude has not gone through it and offers "Be Claude bearbeta".
- **Empty** names the three ways in (the phone, Claude, Obsidian) and has no picture.

**The source of a matter (Kommunikation).** What another service holds is shown as theirs, and what does not stay is
drawn so.

- **The source row** stands between the note and the draft: the service and account, then "Kontrollerad idag 08:12" or
  "inte kontrollerad". "Sparas bara som länk" says that no text is kept. The row opens the source through the host
  (https only) with ↗ (`LeaveIcon`), since › is for what opens inside Sidekick. "Annan källa" names the link's host.
- **Temporary source text** has a **dashed edge and no surface**, the only dashed edge in the system: "Tillfällig
  källtext (2)" and, folded or not, "Rensas idag 14:30", which wraps and is never cut off. It starts folded in one
  column. The text is a `QuoteBlock`, not the library's Markdown: no markup and no link. It is held in memory only and
  goes at its time while the view is open ("Källtexten är rensad."); no text here now and a resolved matter have their
  own sentences. It never reaches the model context, a message, a tool call or storage.
- **The coverage line** stands over the open queue: "Gmail kontrollerad idag 08:12", "1 av 2 källor kontrollerad det
  senaste dygnet", "Ingen källa kontrollerad än", with ", delvis" when something could not be reached. It names what is
  missing and **never says that all is clear**. It unfolds to each source, what was looked at and what was not.

**Review (Repetition).** Start has one row, "Repetition" with "12 kort idag", only while a card is left: a count and
never a card's text. The view has one card (`FlipCard`), "3 kvar" with a thin bar, and "Visa svaret", then "Igen" and
"Kunde" in the same place. The answered card stays until the next one has come. The end says what was done ("12 kort,
10 kunde du.") and leads back to Start; there is no streak, no score and no praise.

## 4. Decisions

| Question                                      | Decision                                                                                                                                                                                                                                        | Reason                                                                              |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Chip height                                   | 40 drawn, 48 target                                                                                                                                                                                                                             | It reads as pressable yet lower than buttons, so the hierarchy holds.               |
| Filters in Agenda                             | Behind the search icon in the tab row                                                                                                                                                                                                           | A text field would push the first task about 70 px down.                            |
| "Board" or "Status"                           | **Status**, back row "‹ Status"                                                                                                                                                                                                                 | The name says how the view groups, as a list (412) and as columns (≥ 768).          |
| Kontrolls navigering                          | Control is a sub-view of the room the user came from; the back row reads "‹ Arbete" (or that room). Opened directly by Claude, the parent is Work (`CONTROL_PARENT`). The entry is "Minne och kontroll" last in a room's ⋯ menu. The strip marks no room. | Control belongs to no room, and the back row carries the orientation.               |
| Skelettets orientering                        | A real frame with the active room marked; the skeleton only replaces rows                                                                                                                                                                       | Nothing jumps when the content arrives.                                             |
| Restore: framed or text                       | Tertiary text in muted colour, 48 × 48, centred in the row's end                                                                                                                                                                                | Three framed buttons are a wall; unframed text read as a heading.                   |
| › on rows                                     | The chevron rule in §3                                                                                                                                                                                                                          | The row's actions decide, not taste.                                                |
| Counter under Undo                            | Counts open rows, the same number as the button                                                                                                                                                                                                 | A heading and a button that disagree look wrong.                                    |
| Create: top or bottom                         | At the top, but behind +                                                                                                                                                                                                                        | The host's reply field is at the bottom, and two fields stacked there get confused. |
| "Move to tomorrow"                            | A text row last in "Försenade", always with the count ("Flytta 4 försenade till imorgon")                                                                                                                                                       | The count is the decision.                                                          |
| "Refresh"                                     | In ⋯ in both Agenda and Status                                                                                                                                                                                                                  | It exists in one view only and takes room.                                          |
| Status filter in Work (Statusfilter i Arbete) | Groups instead of chips: Status shows To do/In progress/Blocked sections and a collapsed "Klar (n) ⌄"                                                                                                                                           | A chip row clips, costs 52 px before the list and looks like a status picker.       |
| Status in the task                            | A property chip with a menu next to the date                                                                                                                                                                                                    | Segment + date field + ink button read as three heavy blocks.                       |
| ⋯ in list rows                                | None; quick actions by long press and Shift+F10, the same choices in the detail view                                                                                                                                                            | A ⋯ per row takes about 60 of 360 px at 200 %.                                      |
| Chosen colour in dark mode                    | The same model as light: `#3a3a3a` fill, outline `#ededed`, 600                                                                                                                                                                                 | One model in both themes; the ink stays dimmed.                                     |
| Contact e-mail and phone                      | In the folded "Kontaktvägar", no labels                                                                                                                                                                                                         | Phone and e-mail fields in the main view crowd the contact.                         |
| Bottom navigation                             | No                                                                                                                                                                                                                                              | The host's reply field is at the bottom and two bottom rows stack.                  |
| × on an inline contact chip                   | None; "Kopplad till Bo Berg" is text, unlinking is in full screen                                                                                                                                                                               | It is easy to hit by accident.                                                      |

## 5. Conventions and verification

- **Headings for assistive technology.** A view named by its active tab (for example "Borttaget") has an `h2` for screen readers only
  (`.control-sr-only`); the visible title would repeat the tab. A section whose heading is redundant keeps it hidden until it has content.
- **Refresh** is a ⋯ item ("Uppdatera"). A view that re-reads through its `refreshKey` shows no refresh control of its own.
- **Language.** Swedish is the default and English the alternative; both locales carry the same label keys (locale parity is a test). Labels
  in this document are given in Swedish with English only where the pair differs structurally.
- **Large text.** The frame is a size container (`sk-frame`); width and text scale decide density, not media queries. At 360 px and 200 % nothing is
  removed: titles run on, the room strip becomes a picker, and every target stays at least 48. The › stays a 24 glyph in inline cards
  and in lists that are not full screen; in full-screen rows at 150 % text or more it is hidden (§3 Trailing slot) and the
  whole row still opens the record.
- **Host theme and size.** Colours and radii come from the host's CSS variables with the `light-dark()` fallbacks in §2; safe-area insets come from
  `--host-safe-*`. The frame keeps a foot reserve of 6 rem or the host's bottom inset, whichever is larger.
- **Motion.** The skeleton pulse, the Undo timeline and the collapse of a finished row stop or become instant under `prefers-reduced-motion: reduce`.
- **Keyboard and touch.** Every action has a keyboard path (Enter/Space, arrow keys on the day strip, Shift+F10 for row menus, Esc to close and return focus). A long press never moves focus.
- **Lists that are worked through.** In the triage review J/K and ↑/↓ move between rows, Space opens one, and `[`/`]` go to the group before
  and after as they go to the day in the Journal. ←/→ do the same, since a bracket takes AltGr on a Nordic keyboard. X and the digits act on a Task in the Agenda, so here
  X is not bound (R rejects) and a digit acts only while the choices it names are shown (E, "Ändra", shows them). A held key sends one
  decision, and a press while one is being saved is refused aloud. The focus moves on a decision, a key or an App Tool, never on a re-read.
- **A press is about what has been seen.** What decides something acts only when the text it is about has stood unchanged for a
  moment (`useSettled`: 600 ms, 350 ms in a list that is worked through). An earlier press is the second half of a double press, or was
  aimed at what stood there before: it is dropped without a word and not kept for later.
- **Many at once.** Approving many rows takes two pages. The first has the counts by outcome, three examples in full and every row by name,
  and its way on stands last; the second asks one question and repeats the counts. An outcome that takes something away without its being
  done (let go, merge) stands on a tinted line with its consequence. What the owner sees is what was read when the page opened: a later
  change stops the approval instead of changing the page. No key of the room leads through, a held Enter presses once (`useOnePress`), and
  the focus lands on the heading, never on an answer. It is offered only where `surfaceOf` (`group-surface.ts`) says that this is a
  computer; every doubt means row by row.
- **Layers and keys.** While a menu, a sheet, a form or a question is open over a room, the room's shortcuts rest, wherever
  the focus is. `KeyScope` with `onEscape` marks itself as such a layer; another element says `data-key-layer`.
- **Verification.** Build with `npm run build:mcp-app`, run the Vitest view tests and the layout tests on the sandboxed host
  (`frontend/playwright.mcp-app.config.ts`), and measure with `getBoundingClientRect` in light and dark mode at 320 and 412 px and at 100, 150 and 200 % text.
  A simulated host is not a test in a real Claude or Android host.
