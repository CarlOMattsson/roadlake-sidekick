import { useCallback, useId, useMemo, useRef, useState } from "react";
import { DetailMenu } from "../../mcp-apps/ui/detail-menu";
import { ErrorNotice } from "../../mcp-apps/ui/states";
import { DetailMoreButton } from "../view/parts/detail-more";
import { usePriorityShortcut } from "../shared/use-priority-shortcut";
import { useMarkable } from "../../mcp-apps/task-marks";
import { useToolSupport } from "../../mcp-apps/tool-support";
import { hierarchyStatusLabel, knownLabel } from "../shared/labels";
import { CreateParentTask } from "./parent-task-create";
import type {
  WorkProcessRecord,
  WorkTaskSummary,
} from "../transport/transport";
import { DetailBar } from "../view/parts/detail-bar";
import { DetailTitle } from "../view/parts/detail-title";
import { FrameMeta } from "../view/parts/frame-meta";
import type { FrameProps } from "../view/parts/frame-types";
import { processFrameLabelsFor } from "./process-frame-labels";
import { GroupSharedTags, GroupTaskList } from "./group-task-list";
import { sharedTaskTags } from "./group-task-order";
import {
  useDetailFrame,
  useFrameRead,
  usePagedSection,
} from "../view/parts/use-detail-frame";
import { useDomainName } from "../view/parts/use-domain-name";

/**
 * A Process page, the sibling of ProjectFrame: kicker, name, a line (the Area and the cadence),
 * the status when it is not active, the description and the Tasks of the Process with `newTask`. The Process
 * itself is read only here; the Tasks section loads and fails on its own.
 */
export function ProcessFrame({
  id,
  transport,
  labels: t,
  moves,
  onOpen,
  onNavigate,
  refreshKey = 0,
  back,
}: FrameProps & { id: string }) {
  const pl = processFrameLabelsFor(t.dateLocale);
  const frame = useDetailFrame({ moves });
  const { phase, heading } = frame;
  const [process, setProcess] = useState<WorkProcessRecord>();
  // The phone's host answers Project task lists only: there the section is a calm line, and nothing is created.
  const offers = useToolSupport(transport);
  const tasksOffered = offers("list_tasks", { process_id: id });
  const createOffered = offers("create_task");
  const domainName = useDomainName(transport, process?.domain_id);
  // The Process is read only here: its ⋯ holds the shortcut into the priorities card and nothing else.
  const priority = usePriorityShortcut(transport, t.dateLocale, onNavigate);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuId = useId();
  const moreButton = useRef<HTMLButtonElement>(null);
  useFrameRead(
    frame,
    useCallback(() => transport.getProcess(id), [transport, id]),
    (result) => setProcess(result.process),
    refreshKey,
  );
  const tasks = usePagedSection<WorkTaskSummary>({
    list: useCallback(
      (...after: [] | [string]) => transport.listProcessTasks(id, ...after),
      [transport, id],
    ),
    enabled: tasksOffered,
    refreshKey,
  });
  useMarkable(
    id,
    tasks.phase === "ready" ? tasks.items : undefined,
    !tasks.nextCursor && !tasks.truncated,
  );

  // A tag every Task has is said once under the Process's meta, not on each row (only when all the Tasks are loaded).
  const sharedTags = useMemo(
    () =>
      tasks.phase === "ready" && !tasks.nextCursor && !tasks.truncated
        ? sharedTaskTags(tasks.items)
        : [],
    [tasks.phase, tasks.nextCursor, tasks.truncated, tasks.items],
  );
  /** A created Task goes to the top of the list; the list itself is not read again. */
  function taskCreated(task: WorkTaskSummary) {
    // A read that started before the Task was made would answer without it: it is dropped.
    tasks.invalidate();
    tasks.setItems((known) => [
      task,
      ...known.filter((item) => item.id !== task.id),
    ]);
  }
  return (
    <article className="work-process">
      <DetailBar
        back={back}
        kicker={phase !== "gone" ? pl.process : undefined}
        actions={
          phase === "ready" && process && priority.offered ? (
            <DetailMoreButton
              buttonRef={moreButton}
              label={t.moreActions}
              open={menuOpen}
              menuId={menuId}
              setOpen={setMenuOpen}
            />
          ) : undefined
        }
      />
      <DetailTitle heading={heading}>
        {phase === "ready" && process ? process.name : pl.process}
      </DetailTitle>
      {phase === "ready" && process && priority.offered && menuOpen && (
        <DetailMenu
          id={menuId}
          anchor={moreButton}
          busy={false}
          extra={priority.choice(
            { kind: "process", id: process.id, label: process.name },
            () => setMenuOpen(false),
          )}
          onClose={() => {
            setMenuOpen(false);
            moreButton.current?.focus();
          }}
        />
      )}
      {phase === "loading" && <p role="status">{t.loading}</p>}
      {phase === "error" && (
        <ErrorNotice
          locale={t.dateLocale}
          subject="work:process"
          cause={frame.readError}
          onRetry={frame.retry}
        />
      )}
      {phase === "gone" && <p role="status">{pl.gone}</p>}
      {phase === "ready" && process && (
        <>
          <FrameMeta
            area={domainName}
            detail={
              process.cadence
                ? knownLabel(pl.cadence, process.cadence)
                : undefined
            }
          />
          {process.status !== "active" && (
            <p className="work-chip">
              {t.status}: {hierarchyStatusLabel(t, "process", process.status)}
            </p>
          )}
          <GroupSharedTags tags={sharedTags} labels={t} />
          {process.description && (
            <p className="work-description">{process.description}</p>
          )}
          <h3>{t.tasks}</h3>
          {!tasksOffered && <p>{pl.tasksUnavailable}</p>}
          {tasksOffered && tasks.phase === "loading" && (
            <p role="status">{t.loading}</p>
          )}
          {tasksOffered && tasks.phase === "forbidden" && (
            <p>{pl.tasksForbidden}</p>
          )}
          {tasksOffered && tasks.phase === "error" && (
            <ErrorNotice
              placement="row"
              locale={t.dateLocale}
              onRetry={tasks.retry}
            />
          )}
          {tasksOffered && tasks.phase === "ready" && (
            <>
              {createOffered ? (
                <CreateParentTask
                  parent={{ process_id: process.id }}
                  transport={transport}
                  labels={t}
                  onCreated={taskCreated}
                />
              ) : null}
              <GroupTaskList
                tasks={tasks.items}
                labels={t}
                empty={pl.noTasks}
                onOpen={onOpen}
                transport={transport}
                hideTags={sharedTags}
              />
              {tasks.more === "busy" && <p role="status">{t.loading}</p>}
              {tasks.more === "failed" && <p role="alert">{t.failed}</p>}
              {tasks.truncated && !tasks.nextCursor && (
                <p role="note">{pl.tasksTruncated}</p>
              )}
              {tasks.nextCursor && (
                <button
                  type="button"
                  disabled={tasks.more === "busy"}
                  onClick={tasks.loadMore}
                >
                  {t.more}
                </button>
              )}
            </>
          )}
        </>
      )}
    </article>
  );
}
