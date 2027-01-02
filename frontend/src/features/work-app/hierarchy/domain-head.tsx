import { useEffect, useId, useRef, useState } from "react";
import { DetailMenu } from "../../mcp-apps/ui/detail-menu";
import { ErrorNotice } from "../../mcp-apps/ui/states";
import type { RoomTarget } from "../../mcp-apps/room-types";
import { useToolSupport } from "../../mcp-apps/tool-support";
import { useUnsavedGuard } from "../../mcp-apps/unsaved-guard";
import { titleProblem, type TitleProblem } from "../shared/fields";
import { hierarchyStatusLabel, type WorkLabels } from "../shared/labels";
import { usePriorityShortcut } from "../shared/use-priority-shortcut";
import type {
  WorkDomainRecord,
  WorkHierarchyNode,
  WorkTransport,
} from "../transport/transport";
import { DetailMoreButton } from "../view/parts/detail-more";
import { useDetailFrame } from "../view/parts/use-detail-frame";
import { WriteStatus } from "../view/parts/write-status";
import type { HierarchyDetailLabels } from "./hierarchy-detail-labels";
import { DomainAccent } from "./hierarchy-group-row";

/**
 * A Domain's heading in the Projects tab. A Domain has no page of its own, so its ⋯ stands here, with what a Project's
 * ⋯ holds: `edit` (the name, in place under the heading) and the shortcut into the priorities card. It is offered only
 * in a view that can lead on (`onNavigate`), never in a card, and only with what the host answers.
 */
export function DomainHead({
  domain,
  transport,
  onNavigate,
  onRead,
  onSaved,
  t,
  dl,
}: {
  domain: WorkHierarchyNode;
  transport?: WorkTransport;
  onNavigate?: (target: RoomTarget) => void;
  /** Takes the Domain as the server holds it now, for the list to show. */
  onRead: (domain: WorkDomainRecord) => void;
  /** Called when a new name is stored. */
  onSaved: () => void;
  t: WorkLabels;
  dl: HierarchyDetailLabels;
}) {
  const frame = useDetailFrame({ moves: 0 });
  const { editing, write, heading, banner, stopEdit } = frame;
  const offers = useToolSupport(transport);
  const { id, version } = domain;
  const editOffered =
    onNavigate !== undefined &&
    transport !== undefined &&
    version !== undefined &&
    offers("update_domain");
  // An archived Domain passes no priority on to its Tasks, so none is offered for it.
  const priority = usePriorityShortcut(
    transport,
    t.dateLocale,
    onNavigate,
    domain.status !== "archived",
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const menuId = useId();
  const moreButton = useRef<HTMLButtonElement>(null);
  const busy = write.kind === "busy";

  function save(name: string) {
    if (!transport || version === undefined || frame.flight.isRunning()) return;
    if (name === domain.title) {
      stopEdit();
      return;
    }
    frame.sendWrite(
      JSON.stringify([id, version, name]),
      "save",
      (key) => transport.updateDomain(id, version, { name }, key),
      (result) => {
        onRead(result.domain);
        onSaved();
        frame.setEditing(false);
        heading.current?.focus();
      },
    );
  }

  return (
    <>
      <div className="work-tree-head">
        <h3
          ref={heading}
          id={`work-tree-${id}`}
          className="work-agenda-group work-tree-heading"
          tabIndex={-1}
        >
          <DomainAccent node={domain} />
          {domain.title}
          {domain.status !== undefined && domain.status !== "active" ? (
            <span className="work-tree-heading-status">
              {hierarchyStatusLabel(t, "domain", domain.status)}
            </span>
          ) : null}
        </h3>
        {(editOffered || priority.offered) && (
          <DetailMoreButton
            buttonRef={moreButton}
            label={t.rowMenuButton(domain.title)}
            open={menuOpen}
            menuId={menuId}
            disabled={busy || editing}
            setOpen={setMenuOpen}
          />
        )}
      </div>
      {menuOpen && (
        <DetailMenu
          id={menuId}
          anchor={moreButton}
          busy={busy}
          edit={
            editOffered
              ? {
                  label: t.edit,
                  onChoose: () => {
                    setMenuOpen(false);
                    frame.setWrite({ kind: "idle" });
                    frame.setEditing(true);
                  },
                }
              : undefined
          }
          extra={priority.choice(
            { kind: "domain", id, label: domain.title },
            () => setMenuOpen(false),
          )}
          onClose={() => {
            setMenuOpen(false);
            moreButton.current?.focus();
          }}
        />
      )}
      <WriteStatus
        write={write}
        conflict={dl.domainConflict}
        onReload={() => {
          if (transport)
            frame.reload(
              () => transport.getDomain(id),
              (result) => onRead(result.domain),
            );
        }}
        banner={banner}
        labels={t}
        savedLine={false}
      />
      {editing && (
        <DomainNameEditor
          name={domain.title}
          busy={busy}
          saveFailed={write.kind === "failed" && write.action === "save"}
          onSave={save}
          onCancel={stopEdit}
          t={t}
        />
      )}
    </>
  );
}

function DomainNameEditor({
  name,
  busy,
  saveFailed,
  onSave,
  onCancel,
  t,
}: {
  name: string;
  busy: boolean;
  saveFailed: boolean;
  onSave: (name: string) => void;
  onCancel: () => void;
  t: WorkLabels;
}) {
  const [value, setValue] = useState(name);
  const [problem, setProblem] = useState<TitleProblem>();
  const input = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const errorId = useId();
  useUnsavedGuard(value.trim() !== name);
  useEffect(() => {
    input.current?.focus();
  }, []);
  // Save runs from the button's click: the App iframe has no allow-forms, so the form's submit never fires.
  function submit() {
    if (busy) return;
    const found = titleProblem(value);
    setProblem(found);
    if (found) input.current?.focus();
    else onSave(value.trim());
  }
  return (
    <form className="work-edit" aria-label={t.edit} noValidate>
      <label htmlFor={inputId}>{t.nameLabel}</label>
      <input
        id={inputId}
        ref={input}
        type="text"
        value={value}
        disabled={busy}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? errorId : undefined}
        onChange={(event) => {
          setProblem(undefined);
          setValue(event.target.value);
        }}
      />
      {problem && (
        <p id={errorId}>
          {problem === "required" ? t.nameRequired : t.nameTooLong}
        </p>
      )}
      {saveFailed && (
        <ErrorNotice
          placement="row"
          locale={t.dateLocale}
          message={t.saveFailed}
          retrying={busy}
          onRetry={submit}
        />
      )}
      <div className="sk-form-actions">
        <button
          type="submit"
          disabled={busy}
          onClick={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {t.save}
        </button>
        <button
          type="button"
          className="sk-btn--quiet"
          disabled={busy}
          onClick={onCancel}
        >
          {t.cancel}
        </button>
      </div>
    </form>
  );
}
