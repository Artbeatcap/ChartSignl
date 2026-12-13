/**
 * Durable pending-email-verification snapshot for refresh / new-tab recovery.
 * Stores only email + user id + timestamp — never passwords, tokens, or OTP codes.
 * The original `at` is preserved so reopening the screen does not extend TTL.
 */
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { User } from '@supabase/supabase-js';

export const PENDING_VERIFICATION_KEY = 'cs:pending-verification:v1';
/** Keep pending state long enough to cover OTP / link expiry and retries. */
export const PENDING_VERIFICATION_TTL_MS = 7 * 24 * 60 * 60_000;

export type PendingVerification = {
  email: string;
  userId: string;
  at: number;
};

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

function webStorage() {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

async function readRaw(): Promise<PendingVerification | null> {
  try {
    let raw: string | null = null;
    if (Platform.OS === 'web') {
      raw = webStorage()?.getItem(PENDING_VERIFICATION_KEY) ?? null;
    } else {
      raw = await AsyncStorage.getItem(PENDING_VERIFICATION_KEY);
    }
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingVerification;
    if (
      typeof parsed?.email !== 'string' ||
      typeof parsed?.userId !== 'string' ||
      typeof parsed?.at !== 'number'
    ) {
      return null;
    }
    return {
      email: normalizeEmail(parsed.email),
      userId: parsed.userId,
      at: parsed.at,
    };
  } catch {
    return null;
  }
}

async function writeRaw(pending: PendingVerification): Promise<void> {
  const payload = JSON.stringify(pending);
  try {
    if (Platform.OS === 'web') {
      webStorage()?.setItem(PENDING_VERIFICATION_KEY, payload);
    } else {
      await AsyncStorage.setItem(PENDING_VERIFICATION_KEY, payload);
    }
  } catch {
    /* Storage is best-effort; signup must continue. */
  }
}

export async function savePendingVerification(
  email: string,
  userId: string,
  at = Date.now()
): Promise<PendingVerification | null> {
  const pending: PendingVerification = {
    email: normalizeEmail(email),
    userId,
    at,
  };
  if (!pending.email || !pending.userId) return null;
  await writeRaw(pending);
  return pending;
}

/**
 * Persist pending signup state without bumping `at` when the same user reopens
 * the verification screen (refresh must not extend the 7-day TTL).
 */
export async function ensurePendingVerification(
  email: string,
  userId: string,
  now = Date.now()
): Promise<PendingVerification | null> {
  const normalized = normalizeEmail(email);
  if (!normalized || !userId) return null;
  const existing = await readRaw();
  if (
    existing &&
    existing.email === normalized &&
    existing.userId === userId &&
    existing.at <= now &&
    now - existing.at <= PENDING_VERIFICATION_TTL_MS
  ) {
    return existing;
  }
  return savePendingVerification(normalized, userId, now);
}

export async function loadPendingVerification(
  now = Date.now()
): Promise<PendingVerification | null> {
  const parsed = await readRaw();
  if (!parsed) return null;
  if (parsed.at > now || now - parsed.at > PENDING_VERIFICATION_TTL_MS) {
    await clearPendingVerification();
    return null;
  }
  return parsed;
}

export async function clearPendingVerification(): Promise<void> {
  try {
    if (Platform.OS === 'web') {
      webStorage()?.removeItem(PENDING_VERIFICATION_KEY);
    } else {
      await AsyncStorage.removeItem(PENDING_VERIFICATION_KEY);
    }
  } catch {
    /* ignore */
  }
}

/** Minimal User-shaped object for authStore when session is still null. */
export function pendingUserStub(pending: PendingVerification): User {
  return {
    id: pending.userId,
    email: pending.email,
    email_confirmed_at: undefined,
    app_metadata: {},
    user_metadata: {},
    aud: 'authenticated',
    created_at: new Date(pending.at).toISOString(),
  } as User;
}
