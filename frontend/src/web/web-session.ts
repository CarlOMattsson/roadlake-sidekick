/**
 * Signing in to the browser workspace: a one-time code from the owner's own machine becomes a cookie that only the
 * server reads. The page holds no credential, only whether it is signed in.
 */
import { isPlainObject } from "@/lib/mcp/shape";
import { succeeded, webRequest, type WebAnswer } from "./web-request";

const SESSION = "/session";

/** The letters of a code (sidekick/shared/typed_code.py): consonants only, so no two are easily taken for each other. */
const CODE_LETTERS = 12;
const NOT_A_LETTER = /[^BCDFGHJKLMNPQRSTVWXZ]/;

/** What the server says of the owner, for the page to draw in; each absent when it did not say. */
export type SignedIn = { timezone?: string; locale?: "sv" | "en" };

export type SessionState =
  | { state: "in"; owner: SignedIn }
  | { state: "out" }
  | { state: "unreachable" };

/** Why a sign-in did not work. `wait` is in seconds. */
export type SignInProblem =
  | { kind: "refused" }
  | { kind: "limited"; wait: number }
  | { kind: "address" }
  | { kind: "unreachable" }
  | { kind: "server" };

export type SignInResult =
  { ok: true; owner: SignedIn } | { ok: false; problem: SignInProblem };

function ownerOf({ body }: WebAnswer): SignedIn {
  if (!isPlainObject(body)) return {};
  const { timezone, locale } = body;
  return {
    ...(typeof timezone === "string" ? { timezone } : {}),
    ...(locale === "sv" || locale === "en" ? { locale } : {}),
  };
}

/**
 * The code as the server wants it, from what was typed or pasted: case, spaces and hyphens do not matter. Undefined when
 * it cannot be a code, so a slip of the finger costs none of the few tries.
 */
export function codeOf(typed: string): string | undefined {
  const letters = typed.replace(/[\s-]/g, "").toUpperCase();
  return letters.length === CODE_LETTERS && !NOT_A_LETTER.test(letters)
    ? letters
    : undefined;
}

/** Whether this browser is signed in already. */
export async function readSession(): Promise<SessionState> {
  try {
    const answer = await webRequest("GET", SESSION);
    if (succeeded(answer)) return { state: "in", owner: ownerOf(answer) };
    return { state: answer.status === 401 ? "out" : "unreachable" };
  } catch {
    return { state: "unreachable" };
  }
}

export async function signIn(code: string): Promise<SignInResult> {
  let answer: WebAnswer;
  try {
    answer = await webRequest("POST", SESSION, { body: { code } });
  } catch {
    return { ok: false, problem: { kind: "unreachable" } };
  }
  if (succeeded(answer)) return { ok: true, owner: ownerOf(answer) };
  return { ok: false, problem: problemOf(answer) };
}

function problemOf({ status, retryAfter }: WebAnswer): SignInProblem {
  if (status === 401 || status === 422) return { kind: "refused" };
  if (status === 429) return { kind: "limited", wait: retryAfter ?? 60 };
  // The server answers only to the address it was given in its settings.
  if (status === 400 || status === 403) return { kind: "address" };
  return { kind: "server" };
}

/** Ends the session on the server. False when it could not be told: the page is then still signed in. */
export async function signOut(): Promise<boolean> {
  try {
    const answer = await webRequest("DELETE", SESSION);
    return succeeded(answer) || answer.status === 401;
  } catch {
    return false;
  }
}

/**
 * The code of a sign-in link (`/#code=…`), taken out of the address at once so it is not left in the history or read
 * aloud from the address bar. The part after # is never sent to a server. A link pasted in a tab that is open already
 * loads nothing: the page asks again when the part after # changes.
 */
export function takeCodeFromAddress(): string | undefined {
  const { hash, pathname, search } = window.location;
  const code = new URLSearchParams(hash.slice(1)).get("code");
  if (code === null) return undefined;
  window.history.replaceState(null, "", `${pathname}${search}`);
  return codeOf(code);
}
