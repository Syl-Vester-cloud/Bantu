import { env } from '../config/env.js';

function createEmailUrl(path, token) {
  const url = new URL(path, env.WEB_ORIGIN);
  url.searchParams.set('token', token);
  return url.toString();
}

async function sendEmail({ email, subject, text, html }) {
  if (!env.BREVO_API_KEY) {
    if (env.NODE_ENV === 'development') {
      console.log('BREVO_API_KEY is not configured. Email not sent.');
      console.log(`Recipient: ${email}`);
      console.log(`Subject: ${subject}`);
      return;
    }

    throw new Error('Brevo API key has not been configured.');
  }

  const sender = {
  name: 'Bebantu',
  email: 'noreply@bebantu.com'
};

  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'api-key': env.BREVO_API_KEY,
      'content-type': 'application/json'
    },
    body: JSON.stringify({
      sender,
      to: [{ email }],
      subject,
      textContent: text,
      htmlContent: html
    }),
    signal: AbortSignal.timeout(15000)
  });

  const responseText = await response.text();

  if (!response.ok) {
    throw new Error(
      `Brevo API request failed (${response.status}): ${responseText.slice(0, 500)}`
    );
  }

  return responseText ? JSON.parse(responseText) : { accepted: true };
}

export async function sendVerificationEmail({ email, token }) {
  const verificationUrl = createEmailUrl('/verify-email', token);

  return sendEmail({
    email,
    subject: 'Verify your Bebantu account',
    text: `Welcome to Bebantu! Verify your email address using this link: ${verificationUrl}`,
    html: `
      <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto">
        <h2>Welcome to Bebantu!</h2>
        <p>Thank you for creating your account.</p>
        <p>Please verify your email address to activate your account.</p>
        <p>
          <a href="${verificationUrl}"
             style="display:inline-block;padding:12px 22px;background:#111;color:#fff;text-decoration:none;border-radius:6px">
            Verify my email
          </a>
        </p>
        <p>If you did not create this account, you can ignore this email.</p>
      </div>
    `
  });
}

export async function sendPasswordResetEmail({ email, token }) {
  const resetUrl = createEmailUrl('/reset-password', token);

  return sendEmail({
    email,
    subject: 'Reset your Bebantu password',
    text: `Use this link to reset your Bebantu password: ${resetUrl}`,
    html: `
      <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto">
        <h2>Password reset</h2>
        <p>We received a request to reset your Bebantu password.</p>
        <p>
          <a href="${resetUrl}"
             style="display:inline-block;padding:12px 22px;background:#111;color:#fff;text-decoration:none;border-radius:6px">
            Reset my password
          </a>
        </p>
        <p>If you did not request this, you can ignore this email.</p>
      </div>
    `
  });
}