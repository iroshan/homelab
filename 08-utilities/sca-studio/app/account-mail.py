"""Deliver one SCA Studio account link over authenticated SMTP."""
import json
import os
import smtplib
import ssl
import sys
from email.message import EmailMessage

request = json.load(sys.stdin)
if request['purpose'] == 'check':
    with smtplib.SMTP_SSL(os.environ['SMTP_HOST'], 465, timeout=15, context=ssl.create_default_context()) as smtp:
        smtp.login(os.environ['SMTP_USER'], os.environ['SMTP_PASSWORD'])
    sys.exit(0)

subject, action = {
    "invite": ("Your SCA Studio invitation", "Set up your account within 72 hours"),
    "reset": ("Reset your SCA Studio password", "Choose a new password within one hour"),
    "verify": ("Verify your SCA Studio email", "Verify your email within one hour"),
}[request["purpose"]]
message = EmailMessage()
message["From"] = os.environ["SMTP_FROM"]
message["To"] = request["email"]
message["Subject"] = subject
message.set_content(f"{action} using this private link.\n\n{request['link']}\n\nIf you did not expect this message, you can ignore it.")
host = os.environ["SMTP_HOST"]
port = int(os.environ.get("SMTP_PORT", "465"))
context = ssl.create_default_context()
connection = (smtplib.SMTP_SSL(host, port, timeout=15, context=context)
              if port == 465 else smtplib.SMTP(host, port, timeout=15))
with connection as smtp:
    if port != 465:
        smtp.starttls(context=context)
    smtp.login(os.environ["SMTP_USER"], os.environ["SMTP_PASSWORD"])
    smtp.send_message(message)
