import { describe, expect, it } from "vitest";
import { CONFLICT_REASONS } from "@/mobile/companion-error-code";
import { readRepoFile } from "@tests/helpers/source-files";

type Problem = { code: string; reasons?: string[] };

/** The 409 reasons the published contract names, from its `x-sidekick-problems`. */
function contractConflictReasons(): string[] {
  const contract = JSON.parse(
    readRepoFile("contracts/companion-api.generated.json"),
  ) as { "x-sidekick-problems": Problem[] };
  const conflict = contract["x-sidekick-problems"].find(
    (problem) => problem.code === "conflict",
  );
  return conflict?.reasons ?? [];
}

// The reasons no tool of a room is answered with: the replay of a key, the three that only the pairing and the license
// answers carry, and the three of the health routes, which the health plugin and health-server.ts read themselves.
// Every other reason of a 409 is one the rooms may name.
const NOT_FOR_ROOMS = [
  "idempotency_key_reused",
  "no_subscription",
  "renewal_not_due",
  "pairing_closed",
  "consent_changed",
  "held",
  "not_shared",
];

describe("the 409 reasons the phone knows (companion-error-code.ts)", () => {
  it("are the reasons of a conflict in the published contract, apart from those no room sees", () => {
    const published = contractConflictReasons();
    expect(published.length).toBeGreaterThan(NOT_FOR_ROOMS.length);
    expect(
      NOT_FOR_ROOMS.filter((reason) => !published.includes(reason)),
    ).toEqual([]);
    expect([...CONFLICT_REASONS].sort()).toEqual(
      published.filter((reason) => !NOT_FOR_ROOMS.includes(reason)).sort(),
    );
  });
});
