import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { confirmationRedirect } from './atlasHandoff';
import { supabase } from './supabase';

// Match Supabase's 60-second minimum. Modal, banner, verify-email and sign-in
// share one cooldown per address. The deadline is persisted so refresh cannot
// bypass or restart the timer.
export const RESEND_COOLDOWN_MS = 60_000;
export const RESEND_COOLDOWN_STORAGE_KEY = 'cs:verification-resend:v1';

type Status = { isResending: boolean; resendCooldown: number; until: number };
const ready: Status = { isResending: false, resendCooldown: 0, until: 0 };
const usePending = create<{ entries: Map<string, Status> }>(() => ({ entries: new Map() }));
const normalize = (email: string) => email.trim().toLowerCase();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

function webStorage() {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

async function readDeadlines(): Promise<Record<string, number>> {
  try {
    let raw: string | null = null;
    if (Platform.OS === 'web') {
      raw = webStorage()?.getItem(RESEND_COOLDOWN_STORAGE_KEY) ?? null;
    } else {
      raw = await AsyncStorage.getItem(RESEND_COOLDOWN_STORAGE_KEY);
    }
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, number>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function pruneDeadlines(deadlines: Record<string, number>, now = Date.now()) {
  const next: Record<string, number> = {};
  for (const [email, until] of Object.entries(deadlines)) {
    if (typeof until === 'number' && until > now) next[email] = until;
  }
  return next;
}

function writeDeadlinesSync(deadlines: Record<string, number>): void {
  const payload = JSON.stringify(pruneDeadlines(deadlines));
  try {
    if (Platform.OS === 'web') {
      webStorage()?.setItem(RESEND_COOLDOWN_STORAGE_KEY, payload);
    }
  } catch {
    /* Storage is best-effort. */
  }
}

async function writeDeadlines(deadlines: Record<string, number>): Promise<void> {
  const payload = JSON.stringify(pruneDeadlines(deadlines));
  try {
    if (Platform.OS === 'web') {
      webStorage()?.setItem(RESEND_COOLDOWN_STORAGE_KEY, payload);
    } else {
      await AsyncStorage.setItem(RESEND_COOLDOWN_STORAGE_KEY, payload);
    }
  } catch {
    /* Storage is best-effort. */
  }
}

function persistUntilSync(email: string, until: number): void {
  // Web must write synchronously so a refresh cannot race past an in-flight await.
  try {
    const raw = webStorage()?.getItem(RESEND_COOLDOWN_STORAGE_KEY);
    const deadlines = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    deadlines[email] = until;
    writeDeadlinesSync(deadlines);
  } catch {
    /* ignore */
  }
  if (Platform.OS !== 'web') {
    void (async () => {
      const deadlines = await readDeadlines();
      deadlines[email] = until;
      await writeDeadlines(deadlines);
    })();
  }
}

async function clearPersistedUntil(email: string, expiredUntil: number): Promise<void> {
  // Another tab may have sent a newer code while this timer was suspended.
  // Read and prune web storage synchronously, without deleting a new deadline.
  if (Platform.OS === 'web') {
    try {
      const raw = webStorage()?.getItem(RESEND_COOLDOWN_STORAGE_KEY);
      if (!raw) return;
      const deadlines = JSON.parse(raw);
      if (deadlines[email] === expiredUntil) writeDeadlinesSync(deadlines);
    } catch { /* Cooldown persistence is best effort. */ }
    return;
  }
  const deadlines = await readDeadlines();
  if (deadlines[email] !== expiredUntil) return;
  delete deadlines[email];
  await writeDeadlines(deadlines);
}

function update(key: string, status?: Status) {
  const entries = new Map(usePending.getState().entries);
  if (status) entries.set(key, status);
  else entries.delete(key);
  usePending.setState({ entries });
}

function clearTimer(key: string) {
  const existing = timers.get(key);
  if (existing) clearTimeout(existing);
  timers.delete(key);
}

function scheduleTick(key: string, until: number) {
  clearTimer(key);
  const tick = () => {
    if (usePending.getState().entries.get(key)?.until !== until) return;
    const ms = until - Date.now();
    if (ms <= 0) {
      timers.delete(key);
      update(key);
      void clearPersistedUntil(key, until);
      return;
    }
    update(key, { isResending: false, resendCooldown: Math.ceil(ms / 1000), until });
    const handle = setTimeout(tick, Math.min(1000, ms));
    timers.set(key, handle);
  };
  const remaining = until - Date.now();
  if (remaining <= 0) {
    update(key);
    void clearPersistedUntil(key, until);
    return;
  }
  update(key, {
    isResending: false,
    resendCooldown: Math.ceil(remaining / 1000),
    until,
  });
  const handle = setTimeout(tick, Math.min(1000, remaining));
  timers.set(key, handle);
}

export function useVerificationResend(email = '') {
  return usePending(state => state.entries.get(normalize(email)) ?? ready);
}

/**
 * Record a successful send. Uses the real send time so refresh restores the
 * remaining cooldown instead of restarting at 60s.
 */
export function verificationSent(email: string, sentAt = Date.now()) {
  const key = normalize(email);
  if (!key) return;
  const until = sentAt + RESEND_COOLDOWN_MS;
  persistUntilSync(key, until);
  scheduleTick(key, until);
}

/**
 * Restore any remaining cooldown from durable storage without extending it.
 * Safe to call on every verify-email / banner mount.
 */
export async function hydrateResendCooldown(email: string): Promise<number> {
  const key = normalize(email);
  if (!key) return 0;
  const current = usePending.getState().entries.get(key);
  if (current && current.until > Date.now()) {
    scheduleTick(key, current.until);
    return current.resendCooldown;
  }
  const deadlines = await readDeadlines();
  const until = deadlines[key];
  if (typeof until !== 'number' || until <= Date.now()) {
    if (typeof until === 'number') await clearPersistedUntil(key, until);
    return 0;
  }
  scheduleTick(key, until);
  return Math.ceil((until - Date.now()) / 1000);
}

export async function resendVerification(email: string): Promise<boolean> {
  const key = normalize(email);
  const current = usePending.getState().entries.get(key);
  if (!key || current?.isResending || (current && current.until > Date.now())) return false;

  // Lock before any await so rapid taps and UI observers see isResending immediately.
  update(key, { ...ready, isResending: true });
  try {
    // Re-check durable deadline in case memory was cleared by a refresh.
    const deadlines = await readDeadlines();
    const persistedUntil = deadlines[key];
    if (typeof persistedUntil === 'number' && persistedUntil > Date.now()) {
      scheduleTick(key, persistedUntil);
      return false;
    }

    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: key,
      options: confirmationRedirect(),
    });
    if (error) throw error;
    verificationSent(key, Date.now());
    return true;
  } catch (error) {
    update(key);
    throw error;
  }
}
