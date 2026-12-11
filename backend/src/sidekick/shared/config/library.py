"""Where the reading library is mirrored as Markdown files."""

from pathlib import Path

from pydantic import Field, field_validator

from sidekick.shared.config.base import SettingsGroup


class LibrarySettings(SettingsGroup):
    library_vault_dir: Path | None = Field(
        default=None,
        description="Absolute path of the Obsidian vault that the library is mirrored to, in its "
        "Sidekick folder; unset means no mirror and no inbox.",
    )

    @field_validator("library_vault_dir", mode="before")
    @classmethod
    def empty_is_unset(cls, value: object) -> object:
        """Compose passes an empty value when the operator named no folder; `Path("")` is `.`."""

        return None if isinstance(value, str) and not value.strip() else value
