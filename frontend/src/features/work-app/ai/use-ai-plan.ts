import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { keyFor, type PendingKey } from "../../mcp-apps/idempotency";
import { useToolSupport } from "../../mcp-apps/tool-support";
import { useMounted } from "../../mcp-apps/ui/use-mounted";
import type { TaskStepList } from "../tasks/use-task-changed";
import { useSingleFlight } from "../shared/use-single-flight";
import {
  writeFailure,
  type WorkAiPlan,
  type WorkAiPlanStep,
  type WorkTask,
  type WorkTransport,
  type WriteFailure,
} from "../transport/transport";
import {
  acknowledgeChange,
  comparisonFor,
  diffEmpty,
  keepPlanReview,
  planDiff,
  planReview,
  reviewAfter,
  type PlanDiff,
  type PlanReview,
} from "./plan-review";
import { needsApproval } from "./ai-labels";
import { useAiPlanWrite } from "./use-ai-plan-write";
import { serverRunActive, useAiServerRun } from "./use-ai-server-run";

export type AiPlanPhase = "loading" | "ready" | "error";
/**
 * The approval click: what it last did. A failure keeps its closed reason; `conflict` means the digest was stale, so
 * nothing was approved and the plan is read again at once; `moved` means the answer came back with other content than the version the owner approved (a change while the phone
 * asked for its screen lock).
 */
export type AiApproval = "idle" | "busy" | "approved" | "moved" | WriteFailure;

/**
 * What the plan on screen is compared with: `diff`, what changed since the owner read (`since: "read"`) or approved it
 * (`"approval"`), `unread` while the owner has yet to see it; without `diff`, the plan changed since its approval and
 * there is no approved version on this device to compare with.
 */
export type PlanComparison = {
  diff?: PlanDiff;
  unread: boolean;
  since: "read" | "approval";
};

/**
 * A Task's plan for AI steps, read while the Task is marked as possible with AI and the host answers get_ai_plan. The
 * plan is read again when the Task's version moves (an edit can change what the owner approves), when a Step in the
 * Task's list changes (`stepsListed`), when a run is reviewed, and on Try again; a re-read keeps the plan on screen
 * until the answer comes. `approve` sends exactly the digest and the task cap the view shows; a retry of the same click
 * keeps its key. While the server holds a run (queued or running) the plan is read again in the background, so its
 * result turns up to review without a new message to Claude; the reads stop when no run is under way or the view
 * closes. `write` is the owner writing the plan by hand, where there is no Claude to ask (use-ai-plan-write.ts);
 * `onTaskChanged` reads the Task again, because writing a plan marks it as possible with AI. A plan that waits for
 * approval and arrives with other content than the owner read (plan-review.ts) cannot be approved until the owner has
 * seen the change (`showChange`); the change then stays listed until the plan is approved. An approval whose answer
 * differs from the version approved (a change while the phone asked for its screen lock) is `moved`, never `approved`.
 */
export function useAiPlan(
  transport: WorkTransport,
  task: WorkTask | undefined,
  onTaskChanged?: () => void,
) {
  const offers = useToolSupport(transport);
  const shown = Boolean(task?.ai_possible) && offers("get_ai_plan");
  const taskId = task?.id;
  const [plan, setPlan] = useState<WorkAiPlan>();
  const [phase, setPhase] = useState<AiPlanPhase>("loading");
  const [readError, setReadError] = useState<unknown>();
  const [reads, setReads] = useState(0);
  const [approval, setApproval] = useState<AiApproval>("idle");
  // Bumped after a verdict on a run: the Step list is read again in place.
  const [stepsKey, setStepsKey] = useState(0);
  const mounted = useMounted();
  const flight = useSingleFlight();
  const pending = useRef<PendingKey | undefined>(undefined);
  const ticket = useRef(0);
  // The plan on screen, so a newer answer can be compared with it before it replaces it.
  const shownPlan = useRef<WorkAiPlan | undefined>(undefined);
  // The title of a watched run's Step once that run has something for the owner: read aloud.
  const [finished, setFinished] = useState<string>();
  // Bumped when a watched read settles, so the next one is scheduled; and when the watch began.
  const [beats, setBeats] = useState(0);
  const watchedSince = useRef<number | undefined>(undefined);
  // What the owner has read and approved of the plan, and the change they opened before approving. Kept per Task for
  // the session (plan-review.ts), so a plan changed while the owner was in another room or view, or the app was
  // reloaded, is still compared when they come back. The review is held together with the Task it belongs to: the
  // Task can be unknown when the view mounts, and the stored review is taken up when its id arrives, never replaced by
  // an empty one.
  const [held, setHeld] = useState<{ id?: string; review: PlanReview }>(() => ({
    id: taskId,
    review: planReview(taskId),
  }));
  if (held.id !== taskId) setHeld({ id: taskId, review: planReview(taskId) });
  const review = held.review;
  useEffect(() => {
    if (held.id) keepPlanReview(held.id, held.review);
  }, [held]);
  const see = useCallback((next: WorkAiPlan, own = false) => {
    setHeld((now) => ({
      id: now.id,
      review: reviewAfter(now.review, next, own),
    }));
  }, []);

  /**
   * Shows a plan that came from a run, a stop or a watched read. When an AI Step's state moved, the Step list is read
   * again so its marks follow; when a watched run ended with something to look at, that is read aloud.
   */
  const take = useCallback(
    (next: WorkAiPlan) => {
      const before = shownPlan.current;
      shownPlan.current = next;
      setPlan(next);
      see(next);
      if (!before) return;
      if (statusesOf(before) !== statusesOf(next)) setStepsKey((n) => n + 1);
      const ended = next.steps.find(
        (entry) =>
          entry.latest_run &&
          ["to_review", "needs_input", "failed"].includes(
            entry.latest_run.state,
          ) &&
          serverRunActive(
            before.steps.find((old) => old.step.id === entry.step.id)
              ?.latest_run,
          ),
      );
      if (ended) setFinished(ended.step.title);
    },
    [see],
  );

  /** A read in the background (a watched run, or after a stop): a failure keeps the plan on screen. */
  const refresh = useCallback(() => {
    if (!taskId) return;
    const taken = ++ticket.current;
    transport
      .getAiPlan(taskId)
      .then(
        (result) => {
          if (taken === ticket.current && mounted.current) take(result.plan);
        },
        () => undefined,
      )
      .finally(() => {
        if (mounted.current) setBeats((n) => n + 1);
      });
  }, [taskId, transport, take, mounted]);

  const watching =
    shown &&
    phase === "ready" &&
    Boolean(plan?.steps.some((entry) => serverRunActive(entry.latest_run)));
  useEffect(() => {
    if (!watching) {
      watchedSince.current = undefined;
      return;
    }
    watchedSince.current ??= Date.now();
    // Often while a run is young, then calmly: a run takes seconds to minutes.
    const delay =
      Date.now() - watchedSince.current < WATCH_FAST_FOR_MS
        ? WATCH_FAST_MS
        : WATCH_SLOW_MS;
    const timer = setTimeout(refresh, delay);
    return () => clearTimeout(timer);
  }, [watching, beats, refresh]);

  const write = useAiPlanWrite(
    transport,
    task,
    (written) => {
      shownPlan.current = written;
      setPlan(written);
      see(written, true);
      setPhase("ready");
      setApproval("idle");
      onTaskChanged?.();
    },
    () => onTaskChanged?.(),
  );
  // The form lists the Task's own Steps, so it reads the plan (every Step, with who does it) even on a Task not yet
  // marked; the server answers state "none" there. A draft the owner left is taken up on the plan as it is now.
  const writing = write.open || write.draft !== undefined;
  const read = (shown || writing) && offers("get_ai_plan");

  useEffect(() => {
    if (!read || !taskId) return;
    const taken = ++ticket.current;
    transport.getAiPlan(taskId).then(
      (result) => {
        if (taken !== ticket.current || !mounted.current) return;
        shownPlan.current = result.plan;
        setPlan(result.plan);
        see(result.plan);
        setPhase("ready");
      },
      (error: unknown) => {
        if (taken !== ticket.current || !mounted.current) return;
        setReadError(error);
        setPhase("error");
      },
    );
  }, [read, taskId, task?.version, reads, transport, mounted, see]);

  const reload = useCallback(() => setReads((n) => n + 1), []);

  // The Steps as the Task's own list last told them. Another one, or another version of one, is a change the plan on
  // screen does not show yet, whoever made it: a Step's writes leave the Task's version as it was.
  const listed = useRef<{ taskId?: string; steps: string }>(undefined);
  function stepsListed(list: TaskStepList | undefined) {
    if (!list || list.reading) return;
    const steps = JSON.stringify(
      list.steps.map((step) => [step.id, step.version]),
    );
    const before = listed.current;
    listed.current = { taskId, steps };
    if (!read || before?.taskId !== taskId || before?.steps === steps) return;
    // A read in the background keeps the plan on screen; before the first answer there is none to keep.
    if (phase === "ready") refresh();
    else reload();
  }
  const retry = useCallback(() => {
    setPhase("loading");
    setReads((n) => n + 1);
  }, []);

  function approve() {
    // A plan changed since the owner read it is approved only after the change has been opened.
    if (!plan || review.changedFrom || !flight.enter()) return;
    const claimed = keyFor(
      pending.current,
      JSON.stringify([plan.task_id, plan.digest, plan.task_cap_usd]),
    );
    pending.current = claimed;
    setApproval("busy");
    // The version the owner approved, compared with the answer: a change that came while the phone asked for its
    // screen lock is shown, never taken as approved in silence.
    const clicked = plan;
    transport
      .approveAiPlan(plan.task_id, plan.digest, plan.task_cap_usd, claimed.key)
      .then(
        (result) => {
          pending.current = undefined;
          if (!mounted.current) return;
          const next = result.plan;
          shownPlan.current = next;
          setPlan(next);
          if (diffEmpty(planDiff(clicked, next))) {
            see(next, true);
            setApproval("approved");
            return;
          }
          setHeld((now) => {
            const read = { ...now.review, seen: clicked };
            return {
              id: now.id,
              review: needsApproval(next)
                ? reviewAfter(read, next, false)
                : { ...reviewAfter(read, next, true), opened: clicked },
            };
          });
          setApproval("moved");
        },
        (error: unknown) => {
          if (!mounted.current) return;
          const failure = writeFailure(error);
          setApproval(failure);
          // The plan changed between the read and the approval: it is read again at once, so what changed is listed
          // under the plan's state before anything can be approved, and the next click starts over with a new key.
          if (failure === "conflict") {
            pending.current = undefined;
            reload();
          }
        },
      )
      .finally(() => flight.leave());
  }

  /**
   * After a verdict on a run the plan and the Steps are read again: an accepted result completed the Step, and every
   * verdict moved the Step's AI state.
   */
  const reviewed = useCallback(() => {
    setReads((n) => n + 1);
    setStepsKey((n) => n + 1);
  }, []);

  const byStep = useMemo(() => {
    const steps = new Map<string, WorkAiPlanStep>();
    for (const entry of plan?.steps ?? []) steps.set(entry.step.id, entry);
    return steps;
  }, [plan]);

  const server = useAiServerRun(transport, plan, take, refresh);

  // What the plan on screen is compared with (plan-review.ts), and what differs.
  const comparison = useMemo((): PlanComparison | undefined => {
    if (!plan || plan.state === "none") return undefined;
    const { from, unread, unknown } = comparisonFor(review, plan);
    const diff = from ? planDiff(from, plan) : undefined;
    if (diff && !diffEmpty(diff))
      return {
        diff,
        unread,
        since: from?.state === "approved" ? "approval" : "read",
      };
    return unknown ? { unread: false, since: "approval" } : undefined;
  }, [review, plan]);
  /** The owner has seen the change listed: the plan can be approved as it now is, and the change stays listed. */
  function showChange() {
    if (!plan || !review.changedFrom) return;
    setHeld({ id: held.id, review: acknowledgeChange(review, plan) });
  }

  return {
    shown,
    /** The plan card is drawn: the Task has a plan to show, or the owner is writing one or left a draft of one. */
    drawn: shown || writing,
    /** The host answers get_ai_plan: without it the form starts empty rather than waiting for a read. */
    readOffered: offers("get_ai_plan"),
    phase,
    plan: read ? plan : undefined,
    readError,
    retry,
    approval,
    approve,
    /** The plan changed since the owner read it: approving waits until the change is seen (`showChange`). */
    changed: Boolean(review.changedFrom),
    showChange,
    /** What changed since the owner read or approved the plan, while it differs; undefined when nothing is known to. */
    comparison,
    reviewed,
    /** Told what the Task's Step list holds, so that the plan follows a change made there. */
    stepsListed,
    byStep,
    stepsKey,
    server,
    finished,
    write,
  };
}
export type AiPlanState = ReturnType<typeof useAiPlan>;

const WATCH_FAST_MS = 4_000;
const WATCH_SLOW_MS = 15_000;
const WATCH_FAST_FOR_MS = 60_000;

/** Where each AI Step stands, as one string: equal strings mean the Step marks have nothing new to show. */
function statusesOf(plan: WorkAiPlan): string {
  return plan.steps
    .map((entry) => `${entry.ai_status}:${entry.latest_run?.state}`)
    .join(",");
}
