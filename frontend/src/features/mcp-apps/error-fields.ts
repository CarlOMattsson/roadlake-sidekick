// What the host bridge reads out of the structured content of a refused tools/call: closed fields only, never text.

/** Sidekick error results carry a short closed code and reason; anything else is dropped. */
export function closedField(
  structured: unknown,
  field: "code" | "reason",
): string | undefined {
  const value = (structured as Record<string, unknown> | null | undefined)?.[
    field
  ];
  return typeof value === "string" && value.length <= 64 ? value : undefined;
}

/** The version a stale-version refusal names (`current_version`): a non-negative integer, anything else is dropped. */
export function currentVersionField(structured: unknown): number | undefined {
  const value = (structured as Record<string, unknown> | null | undefined)?.[
    "current_version"
  ];
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}

/** A row that kept a decision about many rows from being made: its id and why, as a closed code. */
export type StoppedRow = { itemId: string; why: string };

/** The most rows a refusal may name: a decision never covers more. */
const MAX_STOPPED = 25;

/** The rows a refusal names (`stopped_rows`); an entry that is not an id with a code is dropped. */
export function stoppedRowsField(structured: unknown): StoppedRow[] {
  const value = (structured as Record<string, unknown> | null | undefined)?.[
    "stopped_rows"
  ];
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_STOPPED).flatMap((entry: unknown) => {
    const { item_id: itemId, why } = (entry ?? {}) as Record<string, unknown>;
    return typeof itemId === "string" && typeof why === "string"
      ? [{ itemId, why }]
      : [];
  });
}
