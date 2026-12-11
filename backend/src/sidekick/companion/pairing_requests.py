"""Pairing a device that asks first: the window, the request, and the owner's approval (ADR-005).

A watch cannot comfortably take a 50-character secret, so the order is turned round. The owner
opens a window on the server (`open`). The device makes a 256-bit secret and posts it (`request`),
and the server answers with a short code to show. The owner types that code in the operator command
and confirms (`preview`, `approve` or `reject`). Approval creates an ordinary pairing row with the
device's secret digest, and the device exchanges its secret at `POST /companion/v1/pair` like a
phone: `CompanionDeviceService.exchange` stays the only place a credential is issued.

What keeps an anonymous caller harmless:

- outside an open window a request is refused and nothing is written (`PairingClosed`);
- a request names no rights, and nothing here returns a credential. The network can make a request
  and ask for its status; only the operator command takes a code;
- the code is derived from the secret under the server's key, so a device cannot choose its code,
  and the same secret gets the same code again without the code being stored;
- at most `MAX_REQUESTS_PER_WINDOW` requests are stored, and each opening starts from none.

Every change locks the window row first and then the request, and reads the clock after the lock, so
an approval that waited for a lock is judged by the time it got it. Anonymous calls leave no audit
row; the owner's steps do, with closed reasons and ids. Nothing here logs a secret, code or label.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Literal
from uuid import UUID

from sidekick.companion import pairing_request_store as requests
from sidekick.companion.persistence import CompanionDeviceStore
from sidekick.companion.service import (
    DEFAULT_DEVICE_LIFETIME_DAYS,
    PAIRING_TTL,
    checked_rights,
    clean_label,
    system_now,
)
from sidekick.shared.auth import AuthService
from sidekick.shared.errors import ConflictError, InvalidInputError, NotFoundError
from sidekick.shared.errors.core import RateLimitedError, RefusedError, SidekickError
from sidekick.shared.types import TxSession, new_uuid7

WINDOW_TTL = timedelta(minutes=10)
REQUEST_TTL = timedelta(minutes=10)
MAX_REQUESTS_PER_WINDOW = 50
# How often a waiting device asks whether it has been approved.
POLL_INTERVAL_SECONDS = 5
# What a device may send: a secret of 32 random bytes in base64url, and a name in plain ASCII that
# neither starts nor ends with a space (it is printed in the owner's terminal).
REQUEST_SECRET_PATTERN = r"^rspair_[A-Za-z0-9_-]{43}$"  # noqa: S105  # a format, not a secret
REQUEST_LABEL_PATTERN = r"^[A-Za-z0-9._()+-](?:[A-Za-z0-9 ._()+-]{0,38}[A-Za-z0-9._()+-])?$"
# Twenty consonants: no vowels, so no words, and no characters that are easily confused
# (RFC 8628, section 6.1). Eight of them are 34.5 bits.
CODE_ALPHABET = "BCDFGHJKLMNPQRSTVWXZ"
CODE_LENGTH = 8


class PairingClosed(ConflictError):
    """No pairing window is open, so the request was not stored."""


class PairingRequestRefused(SidekickError):
    """The secret was already used, or its code is taken: the device makes a new secret."""


class PairingWindowFull(RateLimitedError):
    """`MAX_REQUESTS_PER_WINDOW` requests are stored; the owner opens the window again."""

    def __init__(self, retry_after_seconds: int) -> None:
        super().__init__("rate_limited")
        self.retry_after_seconds = retry_after_seconds


class PairingWindowTaken(RefusedError):
    """Another owner of this installation has the window open."""


class PairingRequestGone(NotFoundError):
    """No pending request has the code: never made, expired, rejected or already approved."""


@dataclass(frozen=True, slots=True)
class IssuedCode:
    """The answer to a device's request: the code to show, and how long it can be approved."""

    code: str
    expires_in_seconds: int


@dataclass(frozen=True, slots=True)
class RequestStatus:
    """What a waiting device may know. `approved` means its secret can be exchanged now."""

    request_id: UUID
    status: Literal["pending", "approved"]
    expires_in_seconds: int


@dataclass(frozen=True, slots=True)
class PendingRequest:
    """What the owner sees before deciding. `label` is the device's own claim."""

    request_id: UUID
    code: str
    label: str
    waited_seconds: int
    others_waiting: int


@dataclass(frozen=True, slots=True)
class ApprovedRequest:
    pairing_id: UUID
    label: str
    scopes: tuple[str, ...]
    claim_expires_at: datetime
    device_lifetime_days: int


def shown_code(letters: str) -> str:
    return f"{letters[:4]}-{letters[4:]}"


def typed_code(text: str) -> str | None:
    """The code as it is shown ("BDFG-HJKL") from what the owner typed, or `None` if it is none.

    Case, spaces and hyphens do not matter.
    """

    letters = re.sub(r"[\s-]", "", text).upper()
    if len(letters) != CODE_LENGTH or not set(letters) <= set(CODE_ALPHABET):
        return None
    return shown_code(letters)


def _seconds_left(until: datetime, now: datetime) -> int:
    return max(1, int((until - now).total_seconds()))


class PairingRequestService:
    def __init__(
        self,
        store: CompanionDeviceStore,
        auth: AuthService,
        clock: Callable[[], datetime] = system_now,
    ) -> None:
        self._store = store
        self._auth = auth
        self._clock = clock

    def open(self, user_id: UUID) -> datetime:
        """Accept requests for this owner for `WINDOW_TTL`; returns when the window closes.

        Every earlier request is forgotten. Opening again starts a new period.
        """

        def open_window(session: TxSession) -> datetime:
            requests.lock_window(session)
            now = self._clock()
            if not self._store.user_is_active(session, user_id):
                raise RefusedError("active user not found")
            expires_at = now + WINDOW_TTL
            if not requests.open_window(session, user_id, now, expires_at):
                raise PairingWindowTaken("another owner has the pairing window open")
            requests.delete_requests(session)
            self._audit(session, user_id, "companion.pairing_opened", "success", None, now)
            return expires_at

        return self._store.transaction(open_window)

    def request(self, secret: str, label: str) -> IssuedCode:
        """Store a device's request in the open window and return the code for it to show."""

        if not re.fullmatch(REQUEST_SECRET_PATTERN, secret):
            raise InvalidInputError("malformed pairing secret")
        if not re.fullmatch(REQUEST_LABEL_PATTERN, label):
            raise InvalidInputError("malformed device label")
        secret_digest = self._auth.digest(secret)
        code = self._code_for(secret)
        code_digest = self._code_digest(code)

        def store_request(session: TxSession) -> IssuedCode:
            window = requests.lock_window(session)
            now = self._clock()
            if window is None or not window.is_live(now):
                raise PairingClosed("pairing_closed")
            if not self._store.user_is_active(session, window.user_id):
                raise PairingClosed("pairing_closed")
            known = requests.request_by_secret(session, secret_digest)
            if known is not None:
                # The answer to the first call may have been lost: the same code, the same row.
                if known.approved_at is None and known.expires_at > now:
                    return IssuedCode(code, _seconds_left(known.expires_at, now))
                raise PairingRequestRefused("pairing_invalid")
            if requests.digest_is_taken(session, secret_digest, code_digest):
                raise PairingRequestRefused("pairing_invalid")
            if requests.count_requests(session) >= MAX_REQUESTS_PER_WINDOW:
                raise PairingWindowFull(_seconds_left(window.expires_at, now))
            expires_at = now + REQUEST_TTL
            requests.add_request(
                session,
                request_id=new_uuid7(),
                user_id=window.user_id,
                label=label,
                secret_digest=secret_digest,
                code_digest=code_digest,
                now=now,
                expires_at=expires_at,
            )
            return IssuedCode(code, _seconds_left(expires_at, now))

        return self._store.transaction(store_request)

    def status(self, secret: str) -> RequestStatus | None:
        """Whether the request with this secret is pending or approved; `None` for every other
        case (unknown, expired, rejected, claimed, owner disabled), so they cannot be told apart.
        Reads once, locks and writes nothing."""

        now = self._clock()
        found = self._store.read(
            lambda session: requests.progress(session, self._auth.digest(secret))
        )
        if found is None or not found.owner_active:
            return None
        if found.approved_at is None:
            if found.expires_at <= now:
                return None
            return RequestStatus(found.id, "pending", _seconds_left(found.expires_at, now))
        if (
            found.pairing_expires_at is None
            or found.pairing_consumed_at is not None
            or found.pairing_expires_at <= now
        ):
            return None
        return RequestStatus(found.id, "approved", _seconds_left(found.pairing_expires_at, now))

    def preview(self, user_id: UUID, typed: str) -> PendingRequest | None:
        """This owner's pending request with the code the owner typed, for the confirmation."""

        code = typed_code(typed)
        if code is None:
            return None

        def read(session: TxSession) -> PendingRequest | None:
            now = self._clock()
            found = requests.request_by_code(session, user_id, self._code_digest(code))
            if found is None or found.approved_at is not None or found.expires_at <= now:
                return None
            return PendingRequest(
                request_id=found.id,
                code=code,
                label=found.label,
                waited_seconds=max(0, int((now - found.created_at).total_seconds())),
                others_waiting=requests.count_other_pending(session, user_id, found.id, now),
            )

        return self._store.read(read)

    def approve(
        self,
        user_id: UUID,
        pending: PendingRequest,
        *,
        scopes: Iterable[str],
        label: str | None = None,
        device_lifetime_days: int = DEFAULT_DEVICE_LIFETIME_DAYS,
    ) -> ApprovedRequest:
        """Create the pairing for exactly the request the owner was shown, and close the window.

        The device then has `PAIRING_TTL` to exchange its secret. Every other request is deleted.
        `PairingRequestGone`, and nothing written, if the request is no longer pending.
        """

        chosen = checked_rights(scopes, device_lifetime_days)
        device_label = clean_label(label if label is not None else pending.label)
        code_digest = self._code_digest(pending.code)
        pairing_id = new_uuid7()

        def approve_request(session: TxSession) -> ApprovedRequest:
            requests.lock_window(session)
            found = requests.request_by_code(session, user_id, code_digest, lock=True)
            now = self._clock()
            if found is None or found.id != pending.request_id or found.approved_at is not None:
                raise PairingRequestGone("pairing request not found")
            if not self._store.user_is_active(session, user_id):
                raise RefusedError("active user not found")
            claim_expires_at = now + PAIRING_TTL
            self._store.add_pairing(
                session,
                pairing_id=pairing_id,
                user_id=user_id,
                label=device_label,
                scopes=chosen,
                secret_digest=found.secret_digest,
                device_lifetime_days=device_lifetime_days,
                expires_at=claim_expires_at,
                now=now,
            )
            if not requests.mark_approved(session, found.id, code_digest, pairing_id, now):
                # Expired while the owner was reading: raising rolls the pairing back too.
                raise PairingRequestGone("pairing request not found")
            requests.delete_requests(session, keep=found.id)
            requests.close_window(session, user_id, now)
            self._audit(
                session,
                user_id,
                "companion.pairing_approved",
                "success",
                ("pairing", pairing_id),
                now,
            )
            return ApprovedRequest(
                pairing_id=pairing_id,
                label=device_label,
                scopes=tuple(sorted(chosen)),
                claim_expires_at=claim_expires_at,
                device_lifetime_days=device_lifetime_days,
            )

        return self._store.transaction(approve_request)

    def reject(self, user_id: UUID, pending: PendingRequest) -> bool:
        """Delete the request the owner said no to; `False` if it was no longer pending."""

        def reject_request(session: TxSession) -> bool:
            requests.lock_window(session)
            if not requests.delete_pending_request(session, user_id, pending.request_id):
                return False
            self._audit(
                session,
                user_id,
                "companion.pairing_rejected",
                "denied",
                ("pairing_request", pending.request_id),
                self._clock(),
            )
            return True

        return self._store.transaction(reject_request)

    def _code_for(self, secret: str) -> str:
        """The code of a secret: derived under the server's key, so a device cannot choose it."""

        number = int(self._auth.digest(f"pairing-code:v1:{secret}"), 16)
        letters = ""
        for _ in range(CODE_LENGTH):
            number, index = divmod(number, len(CODE_ALPHABET))
            letters = CODE_ALPHABET[index] + letters
        return shown_code(letters)

    def _code_digest(self, code: str) -> str:
        return self._auth.digest(f"pairing-code-lookup:v1:{code}")

    def _audit(
        self,
        session: TxSession,
        user_id: UUID,
        event: str,
        outcome: str,
        target: tuple[str, UUID] | None,
        occurred_at: datetime,
    ) -> None:
        self._store.append_audit(
            session,
            user_id,
            event,
            outcome,
            target,
            reason=None,
            correlation_id=None,
            occurred_at=occurred_at,
        )
