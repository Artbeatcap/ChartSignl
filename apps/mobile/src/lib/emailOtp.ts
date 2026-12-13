/**
 * Eight-digit email OTP helpers for Supabase verifyOtp.
 *
 * Production has OTP enabled (3600s expiry). The in-app code-entry UI stays
 * behind EXPO_PUBLIC_ENABLE_EMAIL_OTP until the matching Confirm Signup
 * template is approved and configured in the Supabase dashboard.
 */
export const EMAIL_OTP_LENGTH = 8;
export const EMAIL_OTP_EXPIRY_SECONDS = 3600;

/** Gate for code-entry UI. Default off until template approval. */
export function isEmailOtpUiEnabled(): boolean {
  return process.env.EXPO_PUBLIC_ENABLE_EMAIL_OTP === 'true';
}

/** Digits only, max length — never log or send this value to analytics. */
export function normalizeOtpInput(value: string): string {
  return value.replace(/\D/g, '').slice(0, EMAIL_OTP_LENGTH);
}

export function isCompleteOtp(value: string): boolean {
  return normalizeOtpInput(value).length === EMAIL_OTP_LENGTH;
}

/** Keep provider details out of the UI. Supabase can combine two failure causes. */
export function verificationErrorMessage(error: unknown, action: 'verify' | 'resend'): string {
  const info = error as { status?: number; message?: string; code?: string } | null;
  const detail = String(info?.message ?? '').toLowerCase();
  if (info?.status === 429 || /rate.?limit|too many|too frequently/.test(detail)) {
    return 'Too many attempts. Wait a moment before trying again.';
  }
  if (/network|failed to fetch|offline|connection|timeout/.test(detail)) {
    return 'Check your internet connection and try again.';
  }
  if (action === 'resend') return 'We could not resend the email. Please try again shortly.';
  if (/expired/.test(detail) && !/invalid|incorrect/.test(detail)) {
    return 'This code expired. Resend the email and enter the newest 8-digit code.';
  }
  if (/expired/.test(detail) || info?.code === 'otp_expired') {
    return 'This code may be incorrect or expired. Check the newest email or request a new code.';
  }
  if (/invalid|incorrect/.test(detail)) {
    return 'That code is incorrect. Check the newest email, or paste the full 8-digit code.';
  }
  return 'We could not verify the code. Try again or use the link in your email.';
}
