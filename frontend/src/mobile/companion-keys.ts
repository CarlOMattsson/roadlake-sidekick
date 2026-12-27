/**
 * The idempotency keys the transport makes for writes whose room gives none, kept so that a retry of an unsettled
 * write sends the same one. A room's own key is sent as it is and does not come here.
 */
import { keyFor, type PendingKey } from "@/features/mcp-apps/idempotency";

/**
 * How long after its last try an unsettled key is still the same action. A retry follows the error within a minute or
 * two (a call gives up after 30 seconds); the same write asked for later is a new intent, and replaying the old key
 * would answer it with the earlier result without doing it.
 */
export const KEY_LIFETIME_MS = 5 * 60_000;

/** When a key was last tried, on both clocks. */
type Tried = PendingKey & { wall: number; awake: number };

export class TransportKeys {
  private readonly pending = new Map<string, Tried>();

  /** The key of the action with this signature: the pending one while it is fresh, else a new one. */
  of(signature: string): string {
    const wall = Date.now();
    const awake = performance.now();
    const last = this.pending.get(signature);
    // The longer of the two: the wall clock counts sleep but can be set back, the other never goes back but may pause.
    const fresh =
      last && Math.max(wall - last.wall, awake - last.awake) <= KEY_LIFETIME_MS;
    const { key } = keyFor(fresh ? last : undefined, signature);
    this.pending.set(signature, { signature, key, wall, awake });
    return key;
  }

  /** The action is settled (or the outbox owns it): the next one with this signature is new. */
  forget(signature: string | undefined): void {
    if (signature !== undefined) this.pending.delete(signature);
  }
}
