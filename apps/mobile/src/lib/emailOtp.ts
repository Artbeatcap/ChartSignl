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
