
import { env } from '../config/env.js';

function createEmailUrl(path, token) {
  const url = new URL(path, env.WEB_ORIGIN);
  url.searchParams.set('token', token);
  return url.toString();
}

export async function sendVerificationEmail({ email, token }) {
  const verificationUrl = createEmailUrl('/verify-email', token);

  if (env.NODE_ENV === 'development') {
    console.log('\n========================================');
    console.log('BEBANTU EMAIL VERIFICATION');
    console.log(`Recipient: ${email}`);
    console.log(`Verification URL: ${verificationUrl}`);
    console.log('========================================\n');
    return;
  }

  throw new Error('Production email provider has not been configured.');
}

export async function sendPasswordResetEmail({ email, token }) {
  const resetUrl = createEmailUrl('/reset-password', token);

  if (env.NODE_ENV === 'development') {
    console.log('\n========================================');
    console.log('BEBANTU PASSWORD RESET');
    console.log(`Recipient: ${email}`);
    console.log(`Password reset URL: ${resetUrl}`);
    console.log('========================================\n');
    return;
  }

  throw new Error('Production email provider has not been configured.');
}
