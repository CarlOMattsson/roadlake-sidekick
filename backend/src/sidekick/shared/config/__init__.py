"""Validated runtime configuration.

`Settings` is the one list of `SIDEKICK_*` environment variables; its groups live in the modules
of this package. Import from `sidekick.shared.config`, not from the group modules.
"""

from functools import lru_cache

from sidekick.shared.config.instance import DEFAULT_OWNER_TIMEZONE, parse_owner_timezone
from sidekick.shared.config.neutral import log_neutral_copy
from sidekick.shared.config.oauth import (
    DEFAULT_MCP_OAUTH_REDIRECT_URIS,
    parse_mcp_oauth_identities,
    parse_mcp_oauth_redirect_uris,
    parse_mcp_oauth_scopes,
)
from sidekick.shared.config.push import parse_push_allowed_hosts
from sidekick.shared.config.secret_files import is_secret_field, secret_file_variable_names
from sidekick.shared.config.settings import Settings
from sidekick.shared.config.sources import (
    ConfigurationSources,
    configuration_sources,
    declared_variable_names,
    describe_configuration_sources,
    dotenv_variables,
)
from sidekick.shared.config.validation import PLACEHOLDER_PREFIXES
from sidekick.shared.errors.core import RefusedError

__all__ = [
    "DEFAULT_MCP_OAUTH_REDIRECT_URIS",
    "DEFAULT_OWNER_TIMEZONE",
    "PLACEHOLDER_PREFIXES",
    "ConfigurationSources",
    "Settings",
    "configuration_sources",
    "declared_variable_names",
    "describe_configuration_sources",
    "dotenv_variables",
    "get_admin_settings",
    "get_settings",
    "is_secret_field",
    "parse_mcp_oauth_identities",
    "parse_mcp_oauth_redirect_uris",
    "parse_mcp_oauth_scopes",
    "parse_owner_timezone",
    "parse_push_allowed_hosts",
    "refuse_ai_key_outside_ai_worker",
    "secret_file_variable_names",
]


@lru_cache
def get_settings() -> Settings:
    settings = Settings()
    log_neutral_copy(settings.neutral_copy)  # once per process: the result is cached
    return settings


def get_admin_settings() -> Settings:
    """Settings for the operator CLIs (`sidekick-admin`), which never serve MCP.

    The public OAuth policy is validated only when the server would expose it, and it needs the
    owner's user UUID, which `sidekick-admin create-user` is what prints. Reading the settings in
    `pat` mode breaks that circle. Everything else is still validated, including the production
    secrets, and the OAuth variables are still read and typed; they are just not required to be
    complete. Not cached: a CLI process runs once.
    """

    return Settings(mcp_auth_mode="pat")


def refuse_ai_key_outside_ai_worker(settings: Settings) -> None:
    """Stop a process other than the AI worker from starting with a model key in its settings.

    The Anthropic key and the key of the check model belong to `sidekick-ai-worker` alone. The API
    reads the whole `selfhost.env`, so a key left there would reach a process that has no use for
    it and a bigger surface; production refuses it, and the operator moves it to the file only the
    AI worker gets.
    """

    if settings.environment != "production":
        return
    if settings.ai_anthropic_api_key is not None:
        raise RefusedError(
            "SIDEKICK_AI_ANTHROPIC_API_KEY is set where only the AI worker may hold it; "
            "give it as a file to the ai-worker service alone"
        )
    if settings.ai_check_api_key is not None:
        raise RefusedError(
            "SIDEKICK_AI_CHECK_API_KEY is set where only the AI worker may hold it; "
            "give it as a file to the ai-worker service alone"
        )
