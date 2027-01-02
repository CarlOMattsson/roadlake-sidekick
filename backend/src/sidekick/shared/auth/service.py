"""Local pre-provisioning, scoped personal tokens (MCP, companion devices) and browser sessions."""

import hashlib
import hmac
import secrets
from collections.abc import Callable, Sequence
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from uuid import UUID

from sqlalchemy import and_, delete, or_, select, update
from sqlalchemy.orm import Session, sessionmaker

from sidekick.shared.auth.verification_signal import mark_verified
from sidekick.shared.change_source import current_change_source
from sidekick.shared.errors.core import RefusedError
from sidekick.shared.persistence.models import (
    AuditEventRow,
    PersonalAccessTokenRow,
    UserRow,
    WebOpenViewRow,
)
from sidekick.shared.typed_code import new_code, shown_code, typed_letters
from sidekick.shared.types import Actor, new_uuid7, utc_now

#: Called inside the transaction that inserts a user, after the user row is flushed, with the open
#: session, the new user's id and the time of creation. The composition root passes the hooks of the
#: contexts that keep a row per owner, so auth itself knows none of them.
UserProvisionedHook = Callable[[Session, UUID, datetime], None]

# A personal token's `last_used_at` is rewritten at most this often.
LAST_USED_WRITE_INTERVAL = timedelta(minutes=1)

# The scopes the public MCP surface can ever carry, in their advertised order. This is
# the ceiling for every MCP credential: a personal token holds a subset the operator chose, and an
# OAuth session holds a subset the server policy chose. Neither can hold more than this.
MCP_SCOPES: tuple[str, ...] = (
    "projects:read",
    "projects:write",
    "tasks:read",
    "tasks:write",
    # Investigate Tasks and hold verdicts for the owner (ADR-007): it changes no Task.
    "tasks:propose",
    "contacts:read",
    "contacts:write",
    "journal:read",
    "journal:write",
    "shopping:read",
    "shopping:write",
    "license:write",
    "automation:read",
    "automation:write",
    "ai:run",
    "automation:run",
    "start:read",
    "start:write",
    "communications:read",
    "communications:write",
    "communications:deliver",
    "priorities:read",
    "priorities:write",
    "library:read",
    "library:write",
    "review:read",
    "review:write",
    # A scope is not the consent: without the owner's yes every health tool answers
    # `not_shared` (ADR-018, section 7).
    "health:read",
    "health:write",
)

ALL_SCOPES: frozenset[str] = frozenset(MCP_SCOPES)

# Opt-in scopes are never part of a default personal token. An operator must name each one
# explicitly (sidekick-admin create-token --scope automation:write).
# `communications:deliver` hands out a reply to send in the owner's name (ADR-015).
OPT_IN_SCOPES = frozenset(
    {
        "automation:read",
        "automation:write",
        "automation:run",
        "ai:run",
        "communications:deliver",
    }
)
TOKEN_SCOPES = ALL_SCOPES - OPT_IN_SCOPES
# The scopes of a routine's or a coding agent's own token. The owner's interactive OAuth connector
# does not hold them by default (`DEFAULT_MCP_OAUTH_SCOPES`).
RUNNER_SCOPES = frozenset({"ai:run", "automation:run"})

# Device capabilities of a paired companion app (ADR-005). They are not application scopes: no
# session, personal token or MCP credential can hold them, and a companion credential holds nothing
# else. The companion adapter maps each one to a fixed set of operations
# (sidekick.companion.operations); the device is never handed `tasks:write` itself.
# The rooms Shopping and Journal have a read and a write capability each. The write capability is
# the manual writing of the owner's own data (D-076: the journal is written and changed by hand in
# the room, no AI). A write operation answers with the record it wrote, so it also needs the
# room's read capability (`CompanionOperation.also`).
COMPANION_ROOM_SCOPES = frozenset(
    {
        "companion:shopping:read",
        "companion:shopping:write",
        "companion:journal:read",
        "companion:journal:write",
        "companion:library:read",
        "companion:library:write",
        # The device tools (ADR-016): the board of priorities, read and changed through the gateway.
        "companion:priorities:read",
        "companion:priorities:write",
        # The ready conversations of Start: list, save, skip and start one.
        "companion:ready:read",
        "companion:ready:write",
        # Contacts (ADR-016): read, write, and take away an alias or a link.
        "companion:contacts:read",
        "companion:contacts:write",
        "companion:contacts:erase",
        "companion:control:read",
        "companion:memory:write",
        "companion:memory:erase",
        "companion:connections:admin",
        # Automations (ADR-016): read them and their report, draft and mark the report seen, and
        # approve one (the owner's decision, on the phone).
        "companion:automations:read",
        "companion:automations:write",
        "companion:automations:decide",
        # Approving the plan for AI steps of a Task (ADR-016): the owner's decision, on the phone.
        "companion:work:decide",
        # The shopping lists through the device tools (ADR-016). The watch holds
        # `companion:shopping:read|write`, which open its own routes, and not these.
        "companion:shoppinglist:read",
        "companion:shoppinglist:write",
        # Journal drafts (ADR-016): putting a draft aside or finishing it cannot be undone.
        "companion:journal:erase",
        # Repetition (ADR-016): the day's counts and the cards, and answering them.
        "companion:review:read",
        "companion:review:write",
        # Communications (ADR-016): read the queue and a matter, save matters and reply drafts.
        # Approving a reply is a decision of its own (`decide`): the owner's, with a ticket.
        "companion:communications:read",
        "companion:communications:write",
        "companion:communications:decide",
        # Search, memory recall and the overview, each narrowed to the rooms the device can read.
        "companion:search:read",
        # The reading library through the device tools (ADR-016): cleaning a capture throws its raw
        # text away for good, and deciding on proposed facts is the owner's decision.
        "companion:library:erase",
        "companion:library:decide",
    }
)
# `companion:start:read` reads the Start view and `companion:suggestions:read` the inbox of
# suggestions from automations. `companion:suggestions:decide` lets the device approve, dismiss,
# group-approve and undo them; it applies the card's effect.
# `companion:work:erase` is the one irreversible right: it removes a trashed Task for good, or
# empties the trash of Tasks. It needs `companion:work:write` as well.
# `companion:library:read` and `companion:library:write` are the reading library's (save a page,
# mark a source read; through the device tools also its wiki pages, settings and facts) and
# `companion:review` is the day's spaced repetition (read a card, answer it).
# `--preset app` holds all of these. Since 2026-12-16 a phone paired with it gets every capability,
# also one paired before a capability existed (`CompanionDeviceService.widen_phones`, at server
# start); a device paired with its own narrower `--scope` list keeps what it has until `grant`.
# `companion:today:read` reads today's and the overdue Tasks (`work.today`) and nothing else: it is
# what a watch gets in place of `companion:tasks:read`, which also opens contact names, projects
# and notes.
# `companion:push` registers the device's UnifiedPush endpoint (D-078) and `companion:license` lets
# the device read the instance's license state and enter a key (D-081: offline signed license
# keys); neither reaches a domain use case. Setting the key is further limited to the instance's
# only owner.
COMPANION_SCOPES = (
    frozenset(
        {
            "companion:tasks:read",
            "companion:today:read",
            "companion:tasks:complete",
            "companion:tasks:reschedule",
            "companion:work:write",
            "companion:work:erase",
            "companion:push",
            "companion:license",
            "companion:start:read",
            "companion:suggestions:read",
            "companion:suggestions:decide",
            "companion:review",
            # Health data (ADR-018): summaries, consents and check-ins; `erase` withdraws consent
            # and deletes, and answers what to do with restored data.
            "companion:health:read",
            "companion:health:write",
            "companion:health:erase",
        }
    )
    | COMPANION_ROOM_SCOPES
)

# What a credential row is for. A personal token (`mcp`) is accepted only by the MCP bearer
# verifier; a companion device credential only by `/companion/v1/`; a browser session (`web`) only
# from the cookie of the web workspace (ADR-019). `web_code` is a sign-in code that has not been
# used yet and is accepted only by the sign-in, once. The purpose is a column, not a prefix or a
# scope convention, so no verifier can accept another's rows by mistake.
TOKEN_PURPOSE_MCP = "mcp"  # noqa: S105  # a purpose label, not a credential
TOKEN_PURPOSE_COMPANION = "companion"  # noqa: S105  # a purpose label, not a credential
TOKEN_PURPOSE_WEB = "web"  # noqa: S105  # a purpose label, not a credential
TOKEN_PURPOSE_WEB_CODE = "web_code"  # noqa: S105  # a purpose label, not a credential

# The most a browser session can ever carry: the Work room and the review of a triage run
# (ADR-019). No scope that sends a reply, runs AI work or an automation, or administers the
# instance is among them; each tool call holds only the ones its tool names.
WEB_SCOPES = frozenset(
    {
        "contacts:read",
        "contacts:write",
        # Read only: the priority board is changed in Start, which the workspace does not offer.
        "priorities:read",
        "projects:read",
        "projects:write",
        "tasks:read",
        "tasks:write",
    }
)
# A sign-in code lives ten minutes. A session lasts 30 days, or 7 days without use.
WEB_CODE_LIFETIME = timedelta(minutes=10)
WEB_CODE_LENGTH = 12
WEB_SESSION_LIFETIME = timedelta(days=30)
WEB_SESSION_IDLE_LIMIT = timedelta(days=7)
WEB_TOKEN_PREFIX = "rsw_"  # noqa: S105  # public format prefix, not a credential
_MAX_WEB_TOKEN_CHARS = 64


@dataclass(frozen=True, slots=True)
class PersonalTokenView:
    id: UUID
    label: str
    scopes: tuple[str, ...]
    expires_at: datetime | None
    revoked_at: datetime | None
    last_used_at: datetime | None
    created_at: datetime
    purpose: str = TOKEN_PURPOSE_MCP


@dataclass(frozen=True, slots=True)
class CompanionCredential:
    """A verified companion device credential: which device, whose, and what it may do."""

    device_id: UUID
    user_id: UUID
    scopes: frozenset[str]


@dataclass(frozen=True, slots=True)
class WebCredential:
    """A verified browser session: which one, whose, what it may do and when it ends."""

    session_id: UUID
    user_id: UUID
    scopes: frozenset[str]
    expires_at: datetime


@dataclass(frozen=True, slots=True)
class WebSignInCode:
    """A new sign-in code as the operator shows it, once."""

    code: str
    expires_at: datetime


@dataclass(frozen=True, slots=True)
class WebSignIn:
    """A redeemed code: the cookie value, returned exactly once, and what it stands for."""

    token: str
    credential: WebCredential


def web_session_end(expires_at: datetime, last_used_at: datetime) -> datetime:
    """When a session stops working if it is not used again."""

    return min(expires_at, last_used_at + WEB_SESSION_IDLE_LIMIT)


class AuthService:
    def __init__(
        self,
        session_factory: sessionmaker[Session],
        pepper: str,
        on_user_provisioned: Sequence[UserProvisionedHook] = (),
    ) -> None:
        self._session_factory = session_factory
        self._on_user_provisioned = tuple(on_user_provisioned)
        self._pepper = pepper.encode()

    def digest(self, token: str) -> str:
        return hmac.new(self._pepper, token.encode(), hashlib.sha256).hexdigest()

    def provision_user(self, username: str, display_name: str) -> UUID:
        with self._session_factory.begin() as session:
            return self._insert_user(session, username.strip(), display_name.strip())

    def ensure_user(self, username: str, display_name: str) -> tuple[UUID, bool]:
        """Provision the user if missing, leaving an existing user and its credentials untouched.

        Returns the user id and whether the row was created. A disabled user is an error, never
        re-enabled here.
        """

        normalized_username = username.strip()
        with self._session_factory.begin() as session:
            existing = session.scalar(
                select(UserRow).where(UserRow.username == normalized_username)
            )
            if existing is not None:
                if not existing.active:
                    raise RefusedError("user exists but is disabled")
                return existing.id, False
            return self._insert_user(session, normalized_username, display_name.strip()), True

    def _insert_user(self, session: Session, username: str, display_name: str) -> UUID:
        user_id = new_uuid7()
        now = utc_now()
        session.add(
            UserRow(
                id=user_id,
                username=username,
                display_name=display_name,
                active=True,
                created_at=now,
            )
        )
        # No relationship links the user to the rows other contexts keep per owner, so flush the
        # user before the hooks write theirs.
        session.flush()
        for hook in self._on_user_provisioned:
            hook(session, user_id, now)
        return user_id

    def create_personal_token(
        self,
        user_id: UUID,
        label: str,
        scopes: frozenset[str],
        expires_at: datetime | None = None,
    ) -> str:
        if not scopes or not scopes <= TOKEN_SCOPES | OPT_IN_SCOPES:
            raise RefusedError("unknown or empty token scopes")
        token = f"rsp_{secrets.token_urlsafe(40)}"
        with self._session_factory.begin() as session:
            user = session.get(UserRow, user_id)
            if user is None or not user.active:
                raise RefusedError("active user not found")
            session.add(
                PersonalAccessTokenRow(
                    id=new_uuid7(),
                    user_id=user_id,
                    label=label,
                    token_digest=self.digest(token),
                    scopes=sorted(scopes),
                    expires_at=expires_at,
                    revoked_at=None,
                    last_used_at=None,
                    created_at=utc_now(),
                    purpose=TOKEN_PURPOSE_MCP,
                )
            )
            self._audit(session, user_id, "auth.token_created", "success")
        return token

    def list_personal_tokens(self, user_id: UUID) -> list[PersonalTokenView]:
        with self._session_factory() as session:
            rows = session.scalars(
                select(PersonalAccessTokenRow)
                .where(PersonalAccessTokenRow.user_id == user_id)
                .order_by(PersonalAccessTokenRow.created_at.desc())
            )
            return [
                PersonalTokenView(
                    id=row.id,
                    label=row.label,
                    scopes=tuple(row.scopes),
                    expires_at=row.expires_at,
                    revoked_at=row.revoked_at,
                    last_used_at=row.last_used_at,
                    created_at=row.created_at,
                    purpose=row.purpose,
                )
                for row in rows
            ]

    def revoke_personal_token(self, token_id: UUID, *, correlation_id: str | None = None) -> bool:
        """Revoke one token row; `False` only for an unknown id. Revoking twice changes nothing."""

        with self._session_factory.begin() as session:
            row = session.get(PersonalAccessTokenRow, token_id)
            if row is None:
                return False
            if row.revoked_at is None:
                row.revoked_at = utc_now()
                # What a browser session had open is not kept after it ends.
                session.execute(delete(WebOpenViewRow).where(WebOpenViewRow.session_id == row.id))
                self._audit(
                    session,
                    row.user_id,
                    "auth.token_revoked",
                    "success",
                    target_id=row.id,
                    correlation_id=correlation_id,
                )
            return True

    def disable_user(self, user_id: UUID) -> bool:
        with self._session_factory.begin() as session:
            user = session.get(UserRow, user_id)
            if user is None:
                return False
            user.active = False
            now = utc_now()
            for token in session.scalars(
                select(PersonalAccessTokenRow).where(
                    PersonalAccessTokenRow.user_id == user_id,
                    PersonalAccessTokenRow.revoked_at.is_(None),
                )
            ):
                token.revoked_at = now
            session.execute(delete(WebOpenViewRow).where(WebOpenViewRow.owner_id == user_id))
            self._audit(session, user_id, "auth.user_disabled", "success")
            return True

    def is_user_active(self, user_id: UUID) -> bool:
        """Whether this user exists and has not been disabled. Unknown users are inactive."""

        with self._session_factory.begin() as session:
            return bool(session.scalar(select(UserRow.active).where(UserRow.id == user_id)))

    def verify_personal_token(self, token: str) -> Actor | None:
        """An MCP personal token's actor. A companion device credential is never one.

        The scopes are clipped to the ones a token can be issued with, so a name stored in the row
        that is unknown or no longer defined (a chat scope in an old row) is carried no further.
        """

        verified = self.verify_personal_token_with_id(token)
        return None if verified is None else verified[0]

    def verify_personal_token_with_id(self, token: str) -> tuple[Actor, UUID] | None:
        """The actor of `verify_personal_token` and the id of the token row that proved it, so a
        connection list can mark the credential the caller is using."""

        row = self._verify_token_row(token, TOKEN_PURPOSE_MCP)
        if row is None:
            return None
        mark_verified()
        actor = Actor(row.user_id, frozenset(row.scopes) & (TOKEN_SCOPES | OPT_IN_SCOPES))
        return actor, row.id

    def verify_companion_token(self, token: str) -> CompanionCredential | None:
        """A companion device credential (ADR-005). A personal MCP token is never one.

        The scopes are clipped to the companion capabilities, so a row can never carry an
        application scope onto `/companion/v1/` even if one were written to it by hand.
        """

        row = self._verify_token_row(token, TOKEN_PURPOSE_COMPANION)
        if row is None or row.expires_at is None:
            return None
        scopes = frozenset(row.scopes) & COMPANION_SCOPES
        if not scopes:
            return None
        mark_verified()
        return CompanionCredential(device_id=row.id, user_id=row.user_id, scopes=scopes)

    def create_web_sign_in_code(self, user_id: UUID, label: str) -> WebSignInCode:
        """A single-use code that signs one browser in. An earlier unused code stops working."""

        letters = new_code(WEB_CODE_LENGTH)
        now = utc_now()
        expires_at = now + WEB_CODE_LIFETIME
        with self._session_factory.begin() as session:
            user = session.get(UserRow, user_id)
            if user is None or not user.active:
                raise RefusedError("active user not found")
            session.execute(
                update(PersonalAccessTokenRow)
                .where(
                    PersonalAccessTokenRow.user_id == user_id,
                    PersonalAccessTokenRow.purpose == TOKEN_PURPOSE_WEB_CODE,
                    PersonalAccessTokenRow.revoked_at.is_(None),
                )
                .values(revoked_at=now)
                .execution_options(synchronize_session=False)
            )
            session.add(
                PersonalAccessTokenRow(
                    id=new_uuid7(),
                    user_id=user_id,
                    label=label,
                    token_digest=self.digest(letters),
                    scopes=sorted(WEB_SCOPES),
                    expires_at=expires_at,
                    revoked_at=None,
                    last_used_at=None,
                    created_at=now,
                    purpose=TOKEN_PURPOSE_WEB_CODE,
                )
            )
            self._audit(session, user_id, "auth.web_code_created", "success")
        return WebSignInCode(code=shown_code(letters), expires_at=expires_at)

    def redeem_web_sign_in_code(
        self, typed: str, *, correlation_id: str | None = None
    ) -> WebSignIn | None:
        """Turn one live, unused code into a session; `None` otherwise.

        Unknown, expired, used, replaced and malformed codes all answer `None`. One conditional
        UPDATE turns the code's row into the session's and replaces the digest, so two
        simultaneous attempts yield one session and the code is found by nothing afterwards.
        """

        letters = typed_letters(typed, WEB_CODE_LENGTH)
        if letters is None:
            return None
        token = f"{WEB_TOKEN_PREFIX}{secrets.token_urlsafe(32)}"
        now = utc_now()
        expires_at = now + WEB_SESSION_LIFETIME
        with self._session_factory.begin() as session:
            row = session.execute(
                update(PersonalAccessTokenRow)
                .where(
                    PersonalAccessTokenRow.token_digest == self.digest(letters),
                    PersonalAccessTokenRow.purpose == TOKEN_PURPOSE_WEB_CODE,
                    PersonalAccessTokenRow.revoked_at.is_(None),
                    PersonalAccessTokenRow.expires_at > now,
                    PersonalAccessTokenRow.user_id.in_(
                        select(UserRow.id).where(UserRow.active.is_(True))
                    ),
                )
                .values(
                    purpose=TOKEN_PURPOSE_WEB,
                    token_digest=self.digest(token),
                    expires_at=expires_at,
                    created_at=now,
                    last_used_at=now,
                )
                .returning(
                    PersonalAccessTokenRow.id,
                    PersonalAccessTokenRow.user_id,
                    PersonalAccessTokenRow.scopes,
                )
                .execution_options(synchronize_session=False)
            ).one_or_none()
            if row is None:
                return None
            session_id, user_id, scopes = row
            self._audit(
                session,
                user_id,
                "auth.web_signed_in",
                "success",
                target_id=session_id,
                correlation_id=correlation_id,
            )
        return WebSignIn(
            token=token,
            credential=WebCredential(
                session_id, user_id, frozenset(scopes) & WEB_SCOPES, expires_at
            ),
        )

    def verify_web_token(self, token: str) -> WebCredential | None:
        """A browser session (ADR-019). A personal token or a device credential is never one."""

        # A cookie that cannot be a session costs no database work.
        if not token.startswith(WEB_TOKEN_PREFIX) or len(token) > _MAX_WEB_TOKEN_CHARS:
            return None
        row = self._verify_token_row(token, TOKEN_PURPOSE_WEB)
        if row is None or row.expires_at is None:
            return None
        scopes = frozenset(row.scopes) & WEB_SCOPES
        if not scopes:
            return None
        mark_verified()
        return WebCredential(row.id, row.user_id, scopes, row.expires_at)

    def list_web_sessions(self, user_id: UUID) -> list[PersonalTokenView]:
        """The owner's browser sessions, newest first. `expires_at` is when each stops working if
        it stays unused."""

        return [
            replace(item, expires_at=web_session_end(item.expires_at, item.last_used_at))
            for item in self.list_personal_tokens(user_id)
            if item.purpose == TOKEN_PURPOSE_WEB
            and item.expires_at is not None
            and item.last_used_at is not None
        ]

    def _verify_token_row(self, token: str, purpose: str) -> PersonalAccessTokenRow | None:
        now = utc_now()
        with self._session_factory.begin() as session:
            digest = self.digest(token)
            lookup = PersonalAccessTokenRow.token_digest == digest
            if purpose == TOKEN_PURPOSE_COMPANION:
                # A renewed device credential's predecessor still works until its window ends.
                lookup = or_(
                    lookup,
                    and_(
                        PersonalAccessTokenRow.previous_token_digest == digest,
                        PersonalAccessTokenRow.previous_valid_until > now,
                    ),
                )
            row = session.scalar(
                select(PersonalAccessTokenRow)
                .join(UserRow, UserRow.id == PersonalAccessTokenRow.user_id)
                .where(
                    lookup,
                    PersonalAccessTokenRow.purpose == purpose,
                    PersonalAccessTokenRow.revoked_at.is_(None),
                    UserRow.active.is_(True),
                )
            )
            if row is None or (row.expires_at is not None and row.expires_at <= now):
                return None
            if purpose == TOKEN_PURPOSE_WEB and (
                row.last_used_at is None or row.last_used_at <= now - WEB_SESSION_IDLE_LIMIT
            ):
                return None
            if row.token_digest == digest and row.previous_token_digest is not None:
                # The first use of the renewed credential ends its predecessor's window.
                session.execute(
                    update(PersonalAccessTokenRow)
                    .where(
                        PersonalAccessTokenRow.id == row.id,
                        # Only the grace that was read is ended: a renewal that committed
                        # meanwhile has set a different previous digest, which must survive.
                        PersonalAccessTokenRow.previous_token_digest == row.previous_token_digest,
                    )
                    .values(previous_token_digest=None, previous_valid_until=None)
                    .execution_options(synchronize_session=False)
                )
            # Revocation, expiry and the active-user check above run on every call. Only the
            # bookkeeping write is thinned out: at most one `last_used_at` update a minute. The
            # condition is in the UPDATE itself, so two concurrent calls cannot both write.
            session.execute(
                update(PersonalAccessTokenRow)
                .where(
                    PersonalAccessTokenRow.id == row.id,
                    or_(
                        PersonalAccessTokenRow.last_used_at.is_(None),
                        PersonalAccessTokenRow.last_used_at <= now - LAST_USED_WRITE_INTERVAL,
                    ),
                )
                .values(last_used_at=now)
                .execution_options(synchronize_session=False)
            )
            session.expunge(row)
            return row

    @staticmethod
    def _audit(
        session: Session,
        actor_id: UUID | None,
        event: str,
        outcome: str,
        *,
        reason: str | None = None,
        target_id: UUID | None = None,
        correlation_id: str | None = None,
    ) -> None:
        session.add(
            AuditEventRow(
                id=new_uuid7(),
                actor_id=actor_id,
                event=event,
                outcome=outcome,
                reason=reason,
                correlation_id=correlation_id,
                target_type="personal_token" if target_id is not None else None,
                target_id=target_id,
                source=current_change_source(),
                occurred_at=utc_now(),
            )
        )
