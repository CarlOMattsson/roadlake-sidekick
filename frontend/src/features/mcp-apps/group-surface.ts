/**
 * Whether many rows may be approved at once from here. The server gives a group to a computer only, and for a Claude host
 * it has nothing but this answer to go by: Claude's own phone app looks to it like any other client. So this one
 * function is the whole guard there, and every doubt is `other`, where each row is decided by itself.
 */
export type Surface = "desktop" | "other";

/** What the host says of itself (its context) and what the browser says of the device. Both are untrusted. */
export type SurfaceFacts = {
  /** The host's own word: "web", "desktop" or "mobile". */
  platform?: unknown;
  /** The host's `deviceCapabilities`, each absent when it did not say. */
  touch?: unknown;
  hover?: unknown;
  /** The primary pointer is a mouse or a trackpad: `(pointer: fine)`. */
  finePointer: boolean;
  /** The primary pointer can rest over something without pressing it: `(hover: hover)`. */
  canHover: boolean;
  /** How many fingers the screen can tell apart. */
  touchPoints: number;
  /** `navigator.userAgent` and `navigator.platform`. */
  userAgent: string;
  device: string;
};

const HAND_HELD = /android|iphone|ipad|ipod|mobile|tablet/i;
/** A Mac is named at the start ("MacIntel"); ARM stands after the system's name ("Linux armv81"). */
const MAC = /^mac/i;
const ARM = /arm|aarch/i;

/**
 * Whether the device is one held in the hand, whatever it calls itself. "Desktop site" gives a phone a computer's name
 * and a wide page, but not a computer's processor or screen: Android keeps its ARM name, and no Mac has a touch screen.
 */
const inTheHand = ({ userAgent, device, touchPoints }: SurfaceFacts) =>
  HAND_HELD.test(`${userAgent} ${device}`) ||
  (touchPoints > 1 && (MAC.test(device) || ARM.test(device)));

/**
 * `desktop` only when the host says it is Claude on the web or on a computer, and the device has a fine pointer that can
 * hover, and nothing speaks against it. A width is never asked for: a phone can claim any.
 */
export function surfaceOf(facts: SurfaceFacts): Surface {
  const { platform, touch, hover, finePointer, canHover } = facts;
  const saysComputer = platform === "desktop" || platform === "web";
  const saysFinger = hover === false || (touch === true && hover !== true);
  return saysComputer &&
    !saysFinger &&
    finePointer &&
    canHover &&
    !inTheHand(facts)
    ? "desktop"
    : "other";
}

/** The surface as it is now: a tablet may have lost its trackpad since the last time. */
export function readSurface(host: {
  platform?: unknown;
  deviceCapabilities?: { touch?: unknown; hover?: unknown } | null;
}): Surface {
  const matches = (query: string) =>
    window.matchMedia?.(query).matches === true;
  const { userAgent, platform, maxTouchPoints } = navigator;
  return surfaceOf({
    platform: host.platform,
    touch: host.deviceCapabilities?.touch,
    hover: host.deviceCapabilities?.hover,
    finePointer: matches("(pointer: fine)"),
    canHover: matches("(hover: hover)"),
    touchPoints: maxTouchPoints ?? 0,
    userAgent: userAgent ?? "",
    device: platform ?? "",
  });
}
