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
