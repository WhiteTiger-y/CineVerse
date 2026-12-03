import html
import logging
import os
from urllib.parse import quote
import sib_api_v3_sdk
from sib_api_v3_sdk.rest import ApiException

# --- Brevo API Configuration ---
# This part sets up the connection to your Brevo account
configuration = sib_api_v3_sdk.Configuration()
configuration.api_key['api-key'] = os.getenv('BREVO_API_KEY')
api_instance = sib_api_v3_sdk.TransactionalEmailsApi(sib_api_v3_sdk.ApiClient(configuration))
# --------------------------------
log = logging.getLogger("cineverse.email")

def send_welcome_email(to_email: str, first_name: str, username: str, otp_code: str | None = None):
    """Sends a welcome email to a new user using Brevo. Optionally embeds an OTP code."""
    sender_email = os.getenv("SENDER_EMAIL")
    if not sender_email:
        log.error("SENDER_EMAIL is not set; cannot send email")
        return
    first_name = html.escape(first_name or "")
    username = html.escape(username or "")

    subject = "Welcome to CineVerse AI! Verify your account"
    html_content = f"""
    <div style="font-family: sans-serif; padding: 20px; color: #333;">
        <h2>Welcome to CineVerse AI, {first_name}!</h2>
        <p>Your account has been created successfully. Your username is: <strong>{username}</strong></p>
        {f'<p>To complete your signup, please verify your account using this 6-digit code:</p><div style="font-size: 24px; letter-spacing: 6px; font-weight: bold; color: #7c3aed;">{otp_code}</div><p>The code expires in 10 minutes.</p>' if otp_code else ''}
        <p><em>The CineVerse AI Team</em></p>
    </div>
    """
    
    sender = {"name": "CineVerse AI", "email": sender_email}
    to = [{"email": to_email, "name": html.unescape(first_name)}]
    
    send_smtp_email = sib_api_v3_sdk.SendSmtpEmail(
        to=to, 
        sender=sender, 
        subject=subject, 
        html_content=html_content
    )

    try:
        api_response = api_instance.send_transac_email(send_smtp_email)
        log.info("Welcome email sent via Brevo (message id %s)", getattr(api_response, "message_id", "?"))
    except ApiException as e:
        log.error("Brevo rejected welcome email (status %s): %s", e.status, e.body)
    except Exception as e:
        log.error("Could not send welcome email: %s", type(e).__name__)

def send_otp_email(to_email: str, first_name: str, otp_code: str):
    sender_email = os.getenv("SENDER_EMAIL")
    if not sender_email:
        log.error("SENDER_EMAIL is not set; cannot send email")
        return
    subject = "Your CineVerse AI verification code"
    html_content = f"""
    <div style="font-family: sans-serif; padding: 20px; color: #333;">
        <h2>Verify your CineVerse AI account</h2>
        <p>Use the code below to verify your account:</p>
        <div style="font-size: 24px; letter-spacing: 6px; font-weight: bold; color: #7c3aed;">{otp_code}</div>
        <p>This code expires in 10 minutes.</p>
    </div>
    """
    sender = {"name": "CineVerse AI", "email": sender_email}
    to = [{"email": to_email, "name": html.unescape(first_name)}]
    send_smtp_email = sib_api_v3_sdk.SendSmtpEmail(
        to=to, sender=sender, subject=subject, html_content=html_content
    )
    try:
        api_response = api_instance.send_transac_email(send_smtp_email)
        log.info("OTP email sent via Brevo (message id %s)", getattr(api_response, "message_id", "?"))
    except ApiException as e:
        log.error("Brevo rejected OTP email (status %s): %s", e.status, e.body)
    except Exception as e:
        log.error("Could not send OTP email: %s", type(e).__name__)

def send_password_reset_email(to_email: str, token: str):
    """Sends a password reset email to a user using Brevo."""
    sender_email = os.getenv("SENDER_EMAIL")
    if not sender_email:
        log.error("SENDER_EMAIL is not set; cannot send email")
        return
    frontend_url = os.getenv("FRONTEND_URL", "http://localhost:3000").rstrip("/")
    reset_url = html.escape(f"{frontend_url}/reset-password?token={quote(token)}")

    subject = "Your CineVerse AI Password Reset Request"
    html_content = f"""
    <div style="font-family: sans-serif; padding: 20px; color: #333;">
        <h2>Password Reset Request</h2>
        <p>We received a request to reset your password. Click the link below to set a new password:</p>
        <a href="{reset_url}" style="display: inline-block; padding: 10px 20px; background-color: #7c3aed; color: #ffffff; text-decoration: none; border-radius: 5px;">
            Reset Your Password
        </a>
        <p>This link will expire in 1 hour.</p>
        <p>If you did not request a password reset, please ignore this email.</p>
        <p><em>The CineVerse AI Team</em></p>
    </div>
    """

    sender = {"name": "CineVerse AI", "email": sender_email}
    to = [{"email": to_email}]
    
    send_smtp_email = sib_api_v3_sdk.SendSmtpEmail(
        to=to, 
        sender=sender, 
        subject=subject, 
        html_content=html_content
    )

    try:
        api_response = api_instance.send_transac_email(send_smtp_email)
        log.info("Password reset email sent via Brevo (message id %s)", getattr(api_response, "message_id", "?"))
    except ApiException as e:
        log.error("Brevo rejected password reset email (status %s): %s", e.status, e.body)
    except Exception as e:
        log.error("Could not send password reset email: %s", type(e).__name__)