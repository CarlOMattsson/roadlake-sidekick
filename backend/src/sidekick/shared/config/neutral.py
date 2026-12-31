"""The neutral copy: a restored instance that cannot reach anything outside itself.

A copy made from a backup holds the original's push subscriptions, tokens and keys. Started as it
is, it would send reminders to the owner's phone, spend on the owner's model account, write to the
owner's memory bank and overwrite backups. `SIDEKICK_NEUTRAL_COPY=true` switches those functions
off after the individual settings have been read, so no other variable can turn one back on.

Reading the copy stays possible: the MCP server, the companion adapter and the API keep running.
"""

import logging
from collections.abc import Mapping
from typing import Any, cast

from pydantic import Field, TypeAdapter, ValidationError, model_validator

from sidekick.shared.config.base import SettingsGroup

LOGGER = logging.getLogger("sidekick.shared.config")

# Setting name -> the value a neutral copy is given, whatever was configured.
NEUTRAL_FORCED_VALUES: dict[str, object] = {
    "push_enabled": False,
    "webhooks_enabled": False,
    # A copy holds the original's browser sessions.
    "web_enabled": False,
    "ai_runner_enabled": False,
    "ai_check_provider": "off",
    "memory_enabled": False,
    "memory_ingest_enabled": False,
    "memory_orphan_sweep_enabled": False,
    "backup_enabled": False,
    # The folder is the owner's own vault: a copy would write old files into it and take its clips.
    "library_vault_dir": None,
}

_AS_BOOL = TypeAdapter(bool)


class NeutralCopySettings(SettingsGroup):
    neutral_copy: bool = Field(
        default=False,
        description="Marks this instance as a restored copy that must stay quiet: it forces push "
        "delivery, the server AI runner and the AI check, the webhook entrance, the web workspace, "
        "derived memory "
        "(including sending and the bank sweep), the library folder and scheduled backups off, "
        "whatever their own variables say. Reading the copy through MCP and the companion adapter "
        "keeps working.",
    )

    @model_validator(mode="before")
    @classmethod
    def force_functions_off(cls, data: Any) -> Any:
        """Applied to the raw values, before any other check: an incoherent setting of a function
        that is forced off (a backup without a key, say) cannot stop the copy from starting."""

        if not isinstance(data, Mapping):
            return data
        values = cast("Mapping[str, Any]", data)
        if not _is_neutral(values.get("neutral_copy")):
            return values
        return {**values, **NEUTRAL_FORCED_VALUES}


def _is_neutral(value: object) -> bool:
    try:
        return _AS_BOOL.validate_python(value) if value is not None else False
    except ValidationError:
        return False  # the field's own check refuses the value and the process does not start


def log_neutral_copy(enabled: bool) -> None:
    """The one line that says, in every process, that this is not the real instance."""

    if enabled:
        LOGGER.warning(
            "NEUTRAL COPY: push, server AI, webhooks, memory sending, the library folder and "
            "scheduled backups are forced off; this is not the live instance"
        )
