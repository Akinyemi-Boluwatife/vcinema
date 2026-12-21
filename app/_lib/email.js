import { env } from "cloudflare:workers";

const RESEND_ENDPOINT = "https://api.resend.com/emails";
const FROM_ADDRESS = "VCinema <noreply@vcinema.site>";

async function sendEmail({ to, subject, html, text, devLink }) {
  const apiKey = env.RESEND_API_KEY || process.env.RESEND_API_KEY;
  if (!apiKey) {
    if (process.env.NODE_ENV !== "production") {
      console.log(`[dev email] ${subject} -> ${to}: ${devLink}`);
      return { ok: true, dev: true };
    }
    throw new Error("RESEND_API_KEY is not configured");
  }

  const res = await fetch(RESEND_ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: FROM_ADDRESS,
      to: [to],
      subject,
      html,
      text,
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Resend API error (${res.status}): ${body}`);
  }

  return res.json();
}

export async function sendVerificationEmail(to, verifyUrl) {
  const subject = "Confirm your VCinema account";
  const text = `Confirm your email address by visiting:\n\n${verifyUrl}\n\nThis link expires in 24 hours.`;
  const html = `<p>Confirm your email address to finish setting up your VCinema account.</p><p><a href="${verifyUrl}">Confirm email</a></p><p>This link expires in 24 hours.</p>`;
  return sendEmail({ to, subject, html, text, devLink: verifyUrl });
}

export async function sendPasswordResetEmail(to, resetUrl) {
  const subject = "Reset your VCinema password";
  const text = `Reset your password by visiting:\n\n${resetUrl}\n\nThis link expires in 1 hour. If you didn't request this, you can ignore this email.`;
  const html = `<p>Click the link below to set a new password for your VCinema account.</p><p><a href="${resetUrl}">Reset password</a></p><p>This link expires in 1 hour. If you didn't request this, you can ignore this email.</p>`;
  return sendEmail({ to, subject, html, text, devLink: resetUrl });
}
