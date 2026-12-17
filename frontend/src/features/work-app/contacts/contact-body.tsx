import { useContext, useState } from "react";
import { ContactWays } from "./contact-card";
import { contactsRoomLabelsFor } from "./contacts-room-labels";
import { PlusIcon } from "../../mcp-apps/ui/icons";
import { RoomMessageContext } from "../../mcp-apps/ui/room-context";
import { MessageBox } from "../../mcp-apps/ui/message-box";
import { EmptyState, ErrorNotice } from "../../mcp-apps/ui/states";
import { ContactEditor } from "./contact-edit";
import { ContactProjects } from "./contact-projects";
import { ContactStanding } from "./contact-standing";
import { ContactTasks } from "./contact-tasks";
import { hierarchyDetailLabelsFor } from "../hierarchy/hierarchy-detail-labels";
import { WriteNotice } from "../shared/manage-controls";
import { manageLabelsFor } from "../shared/manage-labels";
import type { WorkContactRecord } from "../transport/transport";
import { ContactJournalEntries } from "./contact-journal-entries";
import type { FrameProps } from "../view/parts/frame-types";
import type { ContactRecord } from "./use-contact-record";
import type { DetailFrame } from "../view/parts/use-detail-frame";
import { WriteStatus } from "../view/parts/write-status";
import { TagField } from "../../mcp-apps/ui/tags";
import { useKeptFor } from "../shared/use-kept-for";
import { useWorkTags } from "../shared/work-tags";
import { useToolSupport } from "../../mcp-apps/tool-support";

/** What the Contact frame shows once the Contact is read: its state, details, editor, Tasks, entries and Projects. */
export function ContactBody({
  contact,
  frame,
  record,
  labels: t,
  transport,
  onOpen,
  onOpenJournalEntry,
  onOpenLink,
}: Pick<FrameProps, "labels" | "transport" | "onOpen"> & {
  contact: WorkContactRecord;
  frame: DetailFrame;
  record: ContactRecord;
  onOpenJournalEntry?: (entry: { id: string; title: string }) => void;
  onOpenLink?: (url: string) => void;
}) {
  const { write, editing, banner } = frame;
  const { tasks, journal, nextCursor, more, unlinks } = record;
  const dl = hierarchyDetailLabelsFor(t.dateLocale);
  const about = (name: string) =>
    dl.aboutContact(name.split(/\s+/u)[0] ?? name);
  const sendMessage = useContext(RoomMessageContext);
  const offers = useToolSupport(transport);
  const vocabulary = useWorkTags(transport, "contact");
  // The field the editor opens on when one of a new Contact's first steps opened it.
  const [focusField, setFocusField] = useState<
    "phone" | "email" | "relationship"
  >();
  // A Contact with only its name (a new one, most often): its first steps stand where its details would,
  // so the page is never a lone heading.
  const bare =
    !contact.archived &&
    !editing &&
    ![
      contact.email,
      contact.phone,
      contact.slack,
      contact.address,
      contact.relationship,
      contact.role,
      contact.organization,
      contact.context_note,
    ].some((value) => value?.trim()) &&
    !contact.tags?.length &&
    tasks.length === 0 &&
    !nextCursor &&
    !(journal && journal.items.length > 0) &&
    record.projects.length === 0;
  const words = contactsRoomLabelsFor(t.dateLocale);
  const first = contact.display_name.split(/\s+/u)[0] ?? contact.display_name;
  const steps = [
    ["phone", words.addPhone, words.addPhoneLabel],
    ["email", words.addEmail, words.addEmailLabel],
    ["relationship", words.addRelationship, words.addRelationshipLabel],
  ] as const;
  // Taken when the Contact is first read, so adding her first tag does not move the field away from the focus.
  const tagsLast = useKeptFor(contact.id, !contact.tags?.length);
  const tagField = (
    <TagField
      tags={contact.tags ?? []}
      suggestions={vocabulary.suggestions}
      editable={!contact.archived && offers("update_contact")}
      busy={write.kind === "busy"}
      name={contact.display_name}
      onChange={(tags, done) =>
        record.setTags(tags, () => {
          vocabulary.refresh();
          done();
        })
      }
      locale={t.dateLocale}
    />
  );
  return (
    <>
      {/* An archived Contact is always the same calm fact, whether it was archived here or earlier; Undo is in the receipt bar. */}
      {contact.archived && (
        <MessageBox severity="info" title={t.archivedLabel}>
          {t.archivedReadOnly}
        </MessageBox>
      )}
      <WriteStatus
        // While the editor is open it shows a refusal next to the field, not at the top of the page.
        write={editing && write.kind === "invalid" ? { kind: "idle" } : write}
        conflict={t.contactEditConflict}
        onReload={record.reloadContact}
        banner={banner}
        labels={t}
      />
      {write.kind === "failed" && write.action === "write" && (
        <ErrorNotice
          placement="row"
          locale={t.dateLocale}
          message={t.contactSaveFailed}
          onRetry={record.retryLastWrite}
        />
      )}
      {/* While the editor is open it is the page's content: the values it edits are not drawn twice above it. */}
      {!editing && (
        <>
          {/* Where you stand with her first: the wait on her and the last time the journal saw her (the question before a meeting). */}
          {!contact.archived && (
            <ContactStanding
              name={contact.display_name}
              tasks={tasks}
              journal={journal}
              dateLocale={t.dateLocale}
              onOpen={onOpen}
            />
          )}
          {/* Her tags under the name and nicknames, so they are the Contact's own and not part of the ways to reach her.
              Without tags the quiet button that adds one stands last on the page: organising her is not what she is
              opened for. */}
          {tagsLast ? null : tagField}
          {/* `waysToReach` ⌄: a fold row of 48 with e-mail, phone, Slack and address closed in it. */}
          <ContactWays contact={contact} onOpenLink={onOpenLink} labels={dl} />
          {/* No labelled field rows (design system §3, Contact view): the note is a paragraph under `aboutContact`. */}
          {contact.context_note && (
            <>
              <h3>{about(contact.display_name)}</h3>
              <p className="work-description work-contact-about">
                {contact.context_note}
              </p>
            </>
          )}
        </>
      )}
      {bare && (
        <div className="work-contact-first">
          <EmptyState
            title={words.bareTitle(first)}
            ask={{
              locale: t.dateLocale,
              example: words.bareAsk(contact.display_name),
              onSend: sendMessage
                ? () => void sendMessage(words.bareAsk(contact.display_name))
                : undefined,
            }}
          >
            {steps.map(([field, text, label]) => (
              <button
                key={field}
                type="button"
                className="sk-btn--secondary sk-btn--compact work-contact-step"
                aria-label={label}
                onClick={() => {
                  setFocusField(field);
                  frame.setWrite({ kind: "idle" });
                  frame.setEditing(true);
                }}
              >
                <PlusIcon />
                {text}
              </button>
            ))}
          </EmptyState>
        </div>
      )}
      {!contact.archived && editing && (
        <ContactEditor
          focusField={focusField}
          contact={contact}
          busy={write.kind === "busy"}
          saveFailed={write.kind === "failed" && write.action === "save"}
          rejected={write.kind === "invalid"}
          onSave={record.saveContact}
          onCancel={frame.stopEdit}
          onAddAlias={record.addAlias}
          onRemoveAlias={record.removeAlias}
          labels={t}
        />
      )}
      {/* Tasks and notes: in two columns where the detail beside a list is wide (contacts.css), else one after the other
          as always (the wrappers draw no box). */}
      <div className="work-contact-cols">
        <div className="work-contact-col">
          {/* An empty Tasks section is left out (design system §3, Tomt); a new Task for her is offered where it would stand. */}
          <ContactTasks
            contactId={contact.id}
            firstName={first}
            tasks={tasks}
            labels={t}
            transport={transport}
            onOpen={onOpen}
            onReload={record.reloadContact}
            canCreate={!contact.archived && !editing && offers("create_task")}
            reloading={write.kind === "busy"}
          />
          {more === "busy" && <p role="status">{t.loading}</p>}
          {more === "failed" && (
            <MessageBox
              severity="error"
              title={words.moreFailed}
              action={{ label: t.retry, onClick: record.loadMore }}
            />
          )}
          {nextCursor && (
            <button
              type="button"
              className="sk-more"
              disabled={more === "busy"}
              onClick={record.loadMore}
            >
              {t.more}
            </button>
          )}
        </div>
        {onOpenJournalEntry && journal && (
          <div className="work-contact-col">
            <ContactJournalEntries
              journal={journal}
              labels={t}
              onOpen={onOpenJournalEntry}
            />
          </div>
        )}
      </div>
      <ContactProjects
        projects={record.projects.filter(
          (project) => unlinks.state[project.id] !== "hidden",
        )}
        gone={unlinks.state}
        busy={unlinks.busy}
        onRemove={(projectId) => unlinks.set(projectId, false)}
        onUndo={(projectId) => unlinks.set(projectId, true)}
        onExpire={unlinks.expire}
        onOpen={(projectId, title) =>
          onOpen({ kind: "project", id: projectId }, title)
        }
        labels={t}
      />
      {!editing && tagsLast ? tagField : null}
      <WriteNotice
        failure={unlinks.failure}
        labels={manageLabelsFor(t.dateLocale)}
        onReload={() => {
          unlinks.clear();
          record.reloadContact();
        }}
        onRetry={unlinks.retry}
      />
    </>
  );
}
