import { useContext, useId, useRef, useState } from "react";
import type { RoomTarget } from "../../mcp-apps/room-types";
import type { ToolSupport } from "../../mcp-apps/tool-support";
import { RoomSurfaceContext } from "../../mcp-apps/ui/room-context";
import { usePriorityShortcut } from "../shared/use-priority-shortcut";
import { initialsOf } from "../../mcp-apps/ui/initials";
import { ContactAliasSummary } from "./contact-aliases";
import { DetailMenu } from "../../mcp-apps/ui/detail-menu";
import type { WorkLabels } from "../shared/labels";
import { DetailMoreButton } from "../view/parts/detail-more";
import { ContactProfileLine } from "./contact-journal-entries";
import { DetailBar } from "../view/parts/detail-bar";
import { DetailTitle } from "../view/parts/detail-title";
import type { BackTarget } from "../view/parts/frame-types";
import type { DetailFrame } from "../view/parts/use-detail-frame";
import type { ContactRecord } from "./use-contact-record";

/**
 * The top of the Contact frame: the Back row with its ⋯, the name (a tap edits too), the profile line, the
 * nicknames, and the ⋯ panel (Edit, Archive). The panel is open or closed here; every action goes back to the
 * frame through `onEdit` and the record. Nicknames are added and removed in the editor.
 */
export function ContactHeader({
  frame,
  record,
  labels: t,
  back,
  onEdit,
  transport,
  onNavigate,
}: {
  frame: DetailFrame;
  record: ContactRecord;
  labels: WorkLabels;
  back?: BackTarget;
  /** Opens the editor. */
  onEdit: () => void;
  /** What the host answers: the shortcut into the priorities card needs set_priorities. */
  transport: ToolSupport;
  /** Goes to another room (the shortcut); absent: it is not offered. */
  onNavigate?: (target: RoomTarget) => void;
}) {
  const { phase, write, editing, heading } = frame;
  const { contact, unlinks } = record;
  // The ⋯ panel under the title.
  const [menuOpen, setMenuOpen] = useState(false);
  const menuId = useId();
  const moreButton = useRef<HTMLButtonElement>(null);
  const ready = phase === "ready" ? contact : undefined;
  const priority = usePriorityShortcut(transport, t.dateLocale, onNavigate);
  const busy = write.kind === "busy";
  function edit() {
    setMenuOpen(false);
    onEdit();
  }
  // Archive (Restore for an archived Contact) writes at once; the page shows the receipt with Undo.
  function archive() {
    if (!ready) return;
    setMenuOpen(false);
    record.setArchived(!ready.archived);
  }
  function closeMenu() {
    setMenuOpen(false);
    moreButton.current?.focus();
  }
  const beside = useContext(RoomSurfaceContext).pane === "detail";
  const identity = (
    <>
      <DetailTitle
        heading={heading}
        onEdit={
          ready && !ready.archived && !editing && !busy ? edit : undefined
        }
      >
        {ready ? ready.display_name : t.contact}
      </DetailTitle>
      {/* The profile line of the list row, 4 under the name as the Task's meta line; the nicknames under it.
          While the editor is open it is the page's content: the values it edits are not drawn twice above it. */}
      {ready && !editing && <ContactProfileLine contact={ready} />}
      {ready && !editing && (
        <ContactAliasSummary aliases={ready.aliases} labels={t} />
      )}
    </>
  );
  return (
    <>
      {/* The Back row carries only ⋯ (Redigera, Archive); a tap on the name edits too (§3). */}
      <DetailBar
        back={back}
        kicker={phase !== "gone" ? t.contact : undefined}
        actions={
          ready ? (
            <DetailMoreButton
              buttonRef={moreButton}
              label={t.moreActions}
              open={menuOpen}
              menuId={menuId}
              disabled={busy || editing}
              setOpen={setMenuOpen}
            />
          ) : undefined
        }
      />
      {beside ? (
        // Beside its list (a wide frame) the name has the avatar of the list row before it, at 56.
        <div className="work-contact-ident">
          {ready && (
            <span
              aria-hidden="true"
              className="work-contact-avatar work-contact-avatar--large"
            >
              {initialsOf(ready.display_name)}
            </span>
          )}
          <div className="work-contact-ident-text">{identity}</div>
        </div>
      ) : (
        identity
      )}
      {ready && menuOpen && (
        <DetailMenu
          id={menuId}
          anchor={moreButton}
          busy={busy || editing || unlinks.busy}
          edit={ready.archived ? undefined : { label: t.edit, onChoose: edit }}
          extra={
            ready.archived
              ? undefined
              : priority.choice(
                  {
                    kind: "contact",
                    id: ready.id,
                    label: ready.display_name,
                  },
                  () => setMenuOpen(false),
                )
          }
          archive={{
            label: ready.archived ? t.restoreContact : t.archiveContact,
            onChoose: archive,
          }}
          onClose={closeMenu}
        />
      )}
    </>
  );
}
