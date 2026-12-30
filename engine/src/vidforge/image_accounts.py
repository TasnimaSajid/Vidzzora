"""Web app users' own Cloudflare accounts.

A user who connected Cloudflare in the app makes their pictures on their own free allowance
instead of the shared account in .env. The app sends the account and a short-lived token
before each run and again while a run lasts. They are kept in memory only: never written to
project files, the database or a log.
"""

from __future__ import annotations

import threading
from dataclasses import dataclass

from pydantic import SecretStr

from vidforge.config import DEFAULT_IMAGE_PROVIDER, Settings
from vidforge.project import ImageUser
from vidforge.providers import CLOUDFLARE_PROVIDERS
from vidforge.providers.base import ProviderError


@dataclass(frozen=True)
class ImageAccount:
    account_id: str
    token: SecretStr


_accounts: dict[str, ImageAccount] = {}
_lock = threading.Lock()


def put(user_id: str, account_id: str, token: str) -> None:
    with _lock:
        _accounts[user_id] = ImageAccount(account_id, SecretStr(token))


def remove(user_id: str) -> None:
    with _lock:
        _accounts.pop(user_id, None)


class LiveToken:
    """Looks the token up at each request, so one renewed during a long render is used at once."""

    def __init__(self, user_id: str):
        self._user_id = user_id

    def get_secret_value(self) -> str:
        account = _accounts.get(self._user_id)
        if account is None:
            raise ProviderError(
                "your Cloudflare account is not connected any more. Connect it on the Images page, "
                "then start the render again"
            )
        return account.token.get_secret_value()


def settings_for(settings: Settings, user: ImageUser | None, brand_provider: str | None) -> Settings:
    """The settings to make this user's pictures with. Unchanged unless they use their own account."""
    if user is None or not user.own_account:
        return settings
    account = _accounts.get(user.id)
    name = settings.image_provider_override or brand_provider or settings.image_provider
    return settings.model_copy(
        update={
            "cloudflare_account_id": account.account_id if account else "disconnected",
            "cloudflare_api_token": LiveToken(user.id),
            "image_provider_override": name if name in CLOUDFLARE_PROVIDERS else DEFAULT_IMAGE_PROVIDER,
            # The ledger's owner is whoever's allowance is spent, so the shared account's
            # totals and limits leave these pictures out.
            "owner_id": f"user:{user.id}",
        }
    )
