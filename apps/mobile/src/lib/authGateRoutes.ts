/**
 * Pure AuthGate route helpers — unit-tested without mounting the root layout.
 */

export function isAuthCallbackRoute(segments: readonly string[]): boolean {
  return segments[0] === 'auth' && segments[1] === 'callback';
}

export function isResetPasswordRoute(segments: readonly string[]): boolean {
  return segments[0] === 'auth' && segments[1] === 'reset-password';
}

/** Pending (no session) users may stay on these onboarding screens. */
export function isPendingOnboardingAllowed(segments: readonly string[]): boolean {
  return (
    segments[0] === '(onboarding)' &&
    (segments[1] === 'account' ||
      segments[1] === 'verify-email' ||
      segments[1] === 'forgot-password')
  );
}

export function shouldHoldAuthGateForCallback(segments: readonly string[]): boolean {
  return isAuthCallbackRoute(segments);
}
