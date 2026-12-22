from typing import Literal

from pydantic import BaseModel, Field

from app.models.user import Role
from app.schemas.common import UtcDatetime


class LoginRequest(BaseModel):
    username: str
    password: str
    remember_me: bool = False


class UserResponse(BaseModel):
    username: str
    display_name: str | None
    role: Literal["admin", "editor", "reader"]
    created_at: UtcDatetime
    last_login_at: UtcDatetime | None
    password_changed_at: UtcDatetime | None

    model_config = {"from_attributes": True}


class TokenResponse(BaseModel):
    user: UserResponse


class UserCreate(BaseModel):
    # The server generates the password: a body that brings one is refused, not
    # silently stripped, so no caller believes it chose the password.
    model_config = {"extra": "forbid"}

    username: str = Field(..., min_length=1, max_length=64)
    display_name: str | None = Field(None, max_length=128)
    role: Role


class UserCreated(UserResponse):
    """The new account, with the password the server generated for it. Shown once:
    only its hash is kept."""

    password: str


class UserUpdate(BaseModel):
    display_name: str | None = Field(None, max_length=128)
    role: Role | None = None


class PasswordIssued(BaseModel):
    """A password the server generated on reset. Shown once: only its hash is kept."""

    password: str


class ChangePassword(BaseModel):
    old_password: str
    new_password: str = Field(..., min_length=12)
