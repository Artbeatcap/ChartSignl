/**
 * Classify auth callback failures so OAuth cancels and recovery errors are not
 * reported as expired verification links.
 */

export type CallbackType = 'oauth' | 'email_verification' | 'recovery' | 'unknown';

export type CallbackErrorKind =
  | 'oauth_cancelled'
  | 'oauth_error'
  | 'recovery_error'
  | 'verification_expired'
  | 'network'
  | 'unknown';

export type ClassifiedCallbackError = {
  kind: CallbackErrorKind;
  title: string;
  message: string;
  showVerificationRecovery: boolean;
};

function textOf(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object' && 'message' in error) {
    return String((error as { message: unknown }).message);
  }
  return '';
}

export function classifyCallbackError(
  error: unknown,
  callbackType: CallbackType,
  opts?: { hadVerificationIntent?: boolean }
): ClassifiedCallbackError {
  const raw = textOf(error);
  const msg = raw.toLowerCase();

  if (
    /access_denied|user.?denied|cancelled|canceled|request.?canceled|err_request_canceled|popup.?closed/i.test(
      msg
    )
  ) {
    return {
      kind: 'oauth_cancelled',
      title: 'Sign-in cancelled',
      message: 'Google or Apple sign-in was cancelled. You can try again anytime.',
      showVerificationRecovery: false,
    };
  }

  if (/network|fetch|timeout|offline|failed to fetch|networkerror/i.test(msg)) {
    return {
      kind: 'network',
      title: 'Connection problem',
      message: raw || 'A network error interrupted authentication. Check your connection and try again.',
      showVerificationRecovery: false,
    };
  }

  if (callbackType === 'oauth') {
    return {
      kind: 'oauth_error',
      title: 'Sign-in failed',
      message: raw || 'Social sign-in could not be completed. Please try again.',
      showVerificationRecovery: false,
    };
  }

  if (callbackType === 'recovery') {
    return {
      kind: 'recovery_error',
      title: 'Password reset link issue',
      message:
        raw ||
        'This password reset link may have expired or already been used. Request a new reset email from the sign-in screen.',
      showVerificationRecovery: false,
    };
  }

  if (callbackType === 'email_verification' || opts?.hadVerificationIntent) {
    return {
      kind: 'verification_expired',
      title: 'Link expired or invalid',
      message:
        raw ||
        'This verification link may have expired or already been used. Request a new email, then open the latest link.',
      showVerificationRecovery: true,
    };
  }

  return {
    kind: 'unknown',
    title: 'Something went wrong',
    message: raw || 'There was an issue processing your request.',
    showVerificationRecovery: false,
  };
}

/** No-session outcomes that should count as expired verification only. */
export function classifyMissingSession(
  callbackType: CallbackType
): ClassifiedCallbackError {
  if (callbackType === 'email_verification') {
    return classifyCallbackError('expired or invalid verification link', 'email_verification', {
      hadVerificationIntent: true,
    });
  }
  if (callbackType === 'recovery') {
    return classifyCallbackError('expired or invalid recovery link', 'recovery');
  }
  if (callbackType === 'oauth') {
    return classifyCallbackError('oauth session was not established', 'oauth');
  }
  return classifyCallbackError('Authentication could not be completed.', 'unknown');
}
