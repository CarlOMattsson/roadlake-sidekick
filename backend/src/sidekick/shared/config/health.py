"""The health features (ADR-018)."""

from pathlib import Path

from pydantic import Field

from sidekick.shared.config.base import SettingsGroup


class HealthSettings(SettingsGroup):
    health_enabled: bool = Field(
        default=True,
        description="Offers the health features (daily summaries from the phone and check-ins), "
        "each purpose still behind its own consent. Off: no tool, scope or route, and data "
        "already stored is held until the owner answers. The work installation turns it off.",
    )
    health_mcp_measured: bool = Field(
        default=True,
        description="Lets Claude read the measured daily summaries, when the owner has allowed "
        "it. The operator's brake: off, the MCP tools answer `not_shared` for them.",
    )
    state_directory: Path = Field(
        default=Path(".sidekick/state"),
        description="Directory outside the database for the health guard file, the record of "
        "deletions that stops a restore from bringing deleted health data back. Keep it on a "
        "volume of its own that survives an update.",
    )
