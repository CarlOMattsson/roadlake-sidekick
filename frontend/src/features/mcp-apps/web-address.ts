export const MAX_ADDRESS = 2048;

/** The address when it is an absolute http(s) one, as the browser reads it; anything else is undefined. */
export function webAddress(value: string): string | undefined {
  const trimmed = value.trim();
  if (trimmed.length > MAX_ADDRESS || !/^https?:\/\//i.test(trimmed))
    return undefined;
  try {
    const url = new URL(trimmed);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}
