import { Platform } from 'react-native';
import { create } from 'zustand';
import { confirmationRedirect } from './atlasHandoff';
import { supabase } from './supabase';

// Match Supabase's 60-second minimum. The modal, banner and sign-in screen
// share a single in-memory entry per address, including while a request runs.
type Status = { isResending: boolean; resendCooldown: number; until: number };
const ready: Status = { isResending: false, resendCooldown: 0, until: 0 };
const usePending = create<{ entries: Map<string, Status> }>(() => ({ entries: new Map() }));
const normalize = (email: string) => email.trim().toLowerCase();

function update(key: string, status?: Status) {
  const entries = new Map(usePending.getState().entries);
  if (status) entries.set(key, status);
  else entries.delete(key);
  usePending.setState({ entries });
}

export function useVerificationResend(email = '') {
  return usePending(state => state.entries.get(normalize(email)) ?? ready);
}

export function verificationSent(email: string) {
  const key = normalize(email);
  if (!key) return;
  const until = Date.now() + 60_000;
  const tick = () => {
    // Background tabs can throttle timers. Always derive the remaining time
    // from the deadline, and never let a stale tick reset a newer request.
    if (usePending.getState().entries.get(key)?.until !== until) return;
    const ms = until - Date.now();
    if (ms <= 0) return update(key);
    update(key, { isResending: false, resendCooldown: Math.ceil(ms / 1000), until });
    setTimeout(tick, Math.min(1000, ms));
  };
  update(key, { isResending: false, resendCooldown: 60, until });
  setTimeout(tick, 1000);
}

export async function resendVerification(email: string): Promise<boolean> {
  const key = normalize(email);
  const current = usePending.getState().entries.get(key);
  if (!key || current?.isResending || (current && current.until > Date.now())) return false;

  // Lock before awaiting the network so rapid taps cannot send twice.
  update(key, { ...ready, isResending: true });
  try {
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: key,
      options: Platform.OS === 'web' ? confirmationRedirect() : undefined,
    });
    if (error) throw error;
    verificationSent(key);
    return true;
  } catch (error) {
    update(key);
    throw error;
  }
}
