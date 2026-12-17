import { ErrorNotice } from "../mcp-apps/ui/states";

/**
 * What a read of the day or the week says while it is under way or after it failed: the loading line, the line for no
 * access, or the error with its retry. Nothing while the read is done.
 */
export function ReadNotices({
  phase,
  loading,
  forbidden,
  locale,
  cause,
  onRetry,
}: {
  phase: string;
  loading: string;
  forbidden: string;
  locale: string;
  cause: unknown;
  onRetry: () => void;
}) {
  return (
    <>
      {phase === "loading" && <p role="status">{loading}</p>}
      {phase === "forbidden" && <p>{forbidden}</p>}
      {phase === "error" && (
        <ErrorNotice locale={locale} cause={cause} onRetry={onRetry} />
      )}
    </>
  );
}
