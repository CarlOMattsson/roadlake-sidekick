"""The rooms an instance shows (`SIDEKICK_ENABLED_ROOMS`) and the scopes a room stands for.

A room is one of the app's places: Work (`work`), Start (`start`), Journal (`journal`), Shopping
(`shopping`), Contacts (`contacts`), Communications (`communications`), Library (`library`) and
Control (`control`).
Communications and Library are opt-in: each is off unless `SIDEKICK_ENABLED_ROOMS` names it, and
the Library shows nothing until the owner also turns it on in the app. An instance can leave the
other rooms out, for example a work machine that shows Work only. A room that is left out
takes its MCP tools, its navigation and its companion routes with it; its data stays where it is.
Work and Start are always on: Start holds no records of its own and reads the other rooms,
leaving out the parts of a room that is off, so an instance that names no other room still has a
Start view.
"""

from collections.abc import Collection, Iterable
from typing import Final, Literal

type Room = Literal[
    "work", "start", "journal", "shopping", "contacts", "communications", "library", "control"
]

# In the order the app lists them. `work` is the room every instance has.
ROOMS: Final[tuple[Room, ...]] = (
    "work",
    "start",
    "journal",
    "shopping",
    "contacts",
    "communications",
    "library",
    "control",
)
REQUIRED_ROOM: Final[Room] = "work"
# The rooms no setting switches off. `work` must be named; `start` is added when it is not, so an
# instance configured before the room existed keeps working.
ALWAYS_ON: Final[frozenset[Room]] = frozenset({"work", "start"})
# The rooms that are off until an instance names them in `SIDEKICK_ENABLED_ROOMS`. A blank setting
# and the default value leave them out; every other room is on by default.
OPT_IN_ROOMS: Final[frozenset[Room]] = frozenset({"communications", "library"})
DEFAULT_ROOMS: Final[tuple[Room, ...]] = tuple(room for room in ROOMS if room not in OPT_IN_ROOMS)
DEFAULT_ENABLED_ROOMS: Final = ",".join(DEFAULT_ROOMS)

# The read and write scopes of the rooms that hold records of their own. A disabled room's scopes
# are taken off the actor of the MCP surface, so the tools that look across rooms (search, the
# day's brief, memory recall) leave that room out, as they do for a session that never held it.
# `work` and `control` own no scope that another room's data hangs on. The scopes of `start` are
# listed for the reference; the room is always on, so they are never taken off an actor.
ROOM_SCOPES: Final[dict[Room, frozenset[str]]] = {
    "start": frozenset({"start:read", "start:write", "review:read", "review:write"}),
    "journal": frozenset({"journal:read", "journal:write"}),
    "shopping": frozenset({"shopping:read", "shopping:write"}),
    "contacts": frozenset({"contacts:read", "contacts:write"}),
    "communications": frozenset(
        {"communications:read", "communications:write", "communications:deliver"}
    ),
    "library": frozenset({"library:read", "library:write"}),
}


def parse_enabled_rooms(value: str) -> frozenset[Room]:
    """Parse the comma list. Blank means the default rooms (every room but the opt-in ones);
    unknown names and a missing `work` fail.

    The rooms in `ALWAYS_ON` are part of the answer whether the list names them or not.
    """

    names = [name.strip().lower() for name in value.split(",") if name.strip()]
    if not names:
        return frozenset(DEFAULT_ROOMS)
    unknown = sorted({name for name in names if name not in ROOMS})
    if unknown:
        raise ValueError(
            f"SIDEKICK_ENABLED_ROOMS names an unknown room ({', '.join(unknown)}); "
            f"valid rooms are {', '.join(ROOMS)}"
        )
    if REQUIRED_ROOM not in names:
        raise ValueError(f"SIDEKICK_ENABLED_ROOMS must keep the {REQUIRED_ROOM} room switched on")
    return frozenset(room for room in ROOMS if room in names or room in ALWAYS_ON)


def disabled_scopes(enabled: Collection[str]) -> frozenset[str]:
    """The scopes of every room that is switched off. A room that is always on is never off."""

    return frozenset(
        scope
        for room, scopes in ROOM_SCOPES.items()
        if room not in enabled and room not in ALWAYS_ON
        for scope in scopes
    )


def ordered(rooms: Iterable[str]) -> tuple[str, ...]:
    """The rooms in the app's order, as the app document declares them."""

    present = set(rooms)
    return tuple(room for room in ROOMS if room in present)
