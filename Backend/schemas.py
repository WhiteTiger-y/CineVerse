# backend/schemas.py
from typing import Optional

from pydantic import BaseModel, EmailStr, Field

# Length limits on every input stop oversized payloads from reaching the
# database, bcrypt or the LLM.


class UserCreate(BaseModel):
    first_name: str = Field(min_length=1, max_length=50)
    last_name: Optional[str] = Field(default=None, max_length=50)
    mobile_no: str = Field(min_length=6, max_length=20, pattern=r"^\+?[0-9 \-]{6,20}$")
    email: EmailStr
    password: str = Field(min_length=8, max_length=64)


# Returned by the API (never includes the password hash or OTP)
class User(BaseModel):
    id: int
    first_name: str
    last_name: Optional[str] = None
    mobile_no: str
    username: str
    email: EmailStr
    profile_pic_url: Optional[str] = None
    is_verified: bool

    class Config:
        from_attributes = True


class UserLogin(BaseModel):
    identifier: str = Field(min_length=1, max_length=254)
    password: str = Field(min_length=1, max_length=128)


class EmailCheck(BaseModel):
    email: str = Field(max_length=254)


class ForgotPasswordRequest(BaseModel):
    email: str = Field(max_length=254)


class ResetPasswordRequest(BaseModel):
    token: str = Field(min_length=1, max_length=512)
    new_password: str = Field(min_length=8, max_length=64)


class MobileCheck(BaseModel):
    mobile_no: str = Field(max_length=20)


class UsernameUpdate(BaseModel):
    user_id: int
    new_username: str = Field(min_length=3, max_length=16)


class PasswordUpdate(BaseModel):
    user_id: int
    old_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=64)


class VerifyOtpRequest(BaseModel):
    identifier: str = Field(min_length=1, max_length=254)
    otp_code: str = Field(pattern=r"^\d{6}$")


class ResendOtpRequest(BaseModel):
    identifier: str = Field(min_length=1, max_length=254)


class DeleteAccountRequest(BaseModel):
    password: str = Field(min_length=1, max_length=128)
