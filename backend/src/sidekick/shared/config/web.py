"""The optional browser workspace on its own local listener (ADR-019)."""

from __future__ import annotations

from dataclasses import dataclass
from ipaddress import ip_address, ip_network
from urllib.parse import urlsplit

from pydantic import Field, model_validator

from sidekick.shared.config.base import SettingsGroup

# A name of its own: cookies are not separated by port, so another local service on `localhost`
# would receive the session cookie.
DEFAULT_WEB_HOST = "sidekick.localhost"
DEFAULT_WEB_PORT = 8765
_DEFAULT_PORTS = {"http": 80, "https": 443}


@dataclass(frozen=True, slots=True)
class WebOrigin:
    """One address the workspace is opened at."""

    origin: str
    """As a browser sends it in `Origin`."""
    hosts: frozenset[str]
    """The `Host` header values that belong to it."""
    secure: bool


def is_loopback_host(host: str) -> bool:
    """Whether a host name or address can only mean this computer."""

    name = host.lower().rstrip(".")
    if name == "localhost" or name.endswith(".localhost"):
        return True
    try:
        return ip_address(name).is_loopback
    except ValueError:
        return False


def _binds_loopback(host: str) -> bool:
    """Whether listening on `host` reaches this computer only. A name other than `localhost` is
    not trusted to resolve to a loopback address."""

    if host.lower() == "localhost":
        return True
    try:
        return ip_address(host).is_loopback
    except ValueError:
        return False


def parse_web_origin(text: str) -> WebOrigin:
    """An `https` origin, or an `http` one that can only mean this computer. The message never
    repeats the value."""

    refusal = ValueError(
        "SIDEKICK_WEB_ORIGINS takes https origins such as https://sidekick.example:8765, and "
        "http only for this computer (http://sidekick.localhost:8765); no path or user name"
    )
    try:
        parts = urlsplit(text.strip())
        port = parts.port
    except ValueError:
        raise refusal from None
    host = (parts.hostname or "").lower()
    if (
        parts.scheme not in _DEFAULT_PORTS
        or not host
        or "*" in host
        or "@" in parts.netloc
        or parts.path not in ("", "/")
        or parts.query
        or parts.fragment
        or (parts.scheme == "http" and not is_loopback_host(host))
    ):
        raise refusal
    name = f"[{host}]" if ":" in host else host
    default = _DEFAULT_PORTS[parts.scheme]
    if port is None or port == default:
        netloc, hosts = name, frozenset({name, f"{name}:{default}"})
    else:
        netloc = f"{name}:{port}"
        hosts = frozenset({netloc})
    return WebOrigin(f"{parts.scheme}://{netloc}", hosts, parts.scheme == "https")


def parse_trusted_proxy(text: str) -> str:
    """An IP address or a network in CIDR form. A network of every address is refused: any sender
    could then name its own address. The message never repeats the value."""

    item = text.strip()
    refusal = ValueError(
        "SIDEKICK_WEB_TRUSTED_PROXIES takes IP addresses or networks such as 127.0.0.1 or "
        "172.18.0.0/16; no host name, no * and no network of every address"
    )
    try:
        network = ip_network(item)
    except ValueError:
        raise refusal from None
    if network.prefixlen == 0:
        raise refusal
    return item


class WebSettings(SettingsGroup):
    web_enabled: bool = Field(
        default=False,
        description="Allows the browser workspace process (`python -m sidekick.web`), which "
        "listens on its own port and never serves `/mcp` or `/companion/v1/`.",
    )
    web_origins: str = Field(
        default="",
        description="Comma-separated addresses the workspace is opened at. Blank: "
        "`http://sidekick.localhost` and the port. Another computer of yours needs an https proxy "
        "on a private network; http is refused for any address but this computer.",
    )
    web_trusted_proxies: str = Field(
        default="",
        description="Comma-separated IP addresses or networks of your own proxies in front of the "
        "workspace. Only a request from one of them has its client address read from "
        "X-Forwarded-For, for the limit on wrong sign-in codes. Blank: no forwarded header is "
        "read.",
    )
    web_port: int = Field(
        default=DEFAULT_WEB_PORT,
        ge=1,
        le=65535,
        description="Port of the browser workspace.",
    )
    web_bind_host: str = Field(
        default="127.0.0.1",
        description="Address the workspace listens on. Anything but this computer also needs "
        "SIDEKICK_WEB_ALLOW_WIDE_BIND.",
    )
    web_allow_wide_bind: bool = Field(
        default=False,
        description="Lets the workspace listen beyond this computer. Only for a container whose "
        "published port is bound to 127.0.0.1, or behind your own https proxy.",
    )

    @property
    def web_origin_list(self) -> tuple[WebOrigin, ...]:
        named = [item for item in self.web_origins.split(",") if item.strip()]
        return tuple(
            parse_web_origin(item)
            for item in named or [f"http://{DEFAULT_WEB_HOST}:{self.web_port}"]
        )

    @property
    def web_trusted_proxy_list(self) -> tuple[str, ...]:
        return tuple(
            parse_trusted_proxy(item)
            for item in self.web_trusted_proxies.split(",")
            if item.strip()
        )

    @model_validator(mode="after")
    def check_web(self) -> WebSettings:
        if not self.web_enabled:
            return self
        _ = self.web_origin_list
        _ = self.web_trusted_proxy_list
        if not self.web_allow_wide_bind and not _binds_loopback(self.web_bind_host.strip()):
            raise ValueError(
                "SIDEKICK_WEB_BIND_HOST reaches beyond this computer; set "
                "SIDEKICK_WEB_ALLOW_WIDE_BIND=true only behind an https proxy or a port "
                "published on 127.0.0.1"
            )
        return self
