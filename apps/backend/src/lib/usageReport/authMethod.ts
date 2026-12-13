/**
 * Classify signup auth method from Supabase Auth user identity metadata.
 * Aggregate reporting only — never log emails or tokens.
 *
 * Prefer the earliest authenticated identity (by created_at) so a later-linked
 * Google/Apple identity does not reclassify an original email signup.
 */

export type AuthMethod = 'email' | 'google' | 'apple' | 'other';

export interface AuthIdentity {
  provider?: string | null;
  /** ISO timestamp from auth.identities.created_at when available. */
  createdAt?: string | null;
}

export interface AuthMethodInput {
  /** Full identity rows — preferred when created_at is present. */
  identities?: AuthIdentity[] | null;
  /** Legacy provider name list (order not meaningful). */
  providers?: string[] | null;
  /** app_metadata.provider fallback (often the original signup method). */
  appProvider?: string | null;
}

function methodFromProvider(provider: string): AuthMethod {
  const p = provider.trim().toLowerCase();
  if (p === 'google') return 'google';
  if (p === 'apple') return 'apple';
  if (p === 'email' || p === '') return 'email';
  return 'other';
}

export function classifyAuthMethod(input: AuthMethodInput): AuthMethod {
  const identities = (input.identities ?? []).filter((row) =>
    String(row?.provider || '').trim()
  );

  if (identities.length > 0) {
    const dated = identities.filter((row) => {
      const at = Date.parse(String(row.createdAt || ''));
      return Number.isFinite(at);
    });
    // A later-linked provider may be the only one carrying a timestamp.
    // Fall back to the same provider rules as undated identities in that case.
    if (dated.length === identities.length) {
      dated.sort(
        (a, b) =>
          Date.parse(String(a.createdAt)) - Date.parse(String(b.createdAt))
      );
      return methodFromProvider(String(dated[0].provider));
    }
    // Incomplete timestamps cannot establish a reliable order.
    const providers = identities.map((row) =>
      String(row.provider || '').trim().toLowerCase()
    );
    if (providers.includes('email')) return 'email';
    if (providers.length === 1) return methodFromProvider(providers[0]);
    return 'other';
  }

  const app = String(input.appProvider || '').trim();
  if (app) return methodFromProvider(app);

  const providers = (input.providers ?? [])
    .map((p) => String(p || '').trim().toLowerCase())
    .filter(Boolean);
  if (providers.includes('email') || providers.length === 0) return 'email';
  if (providers.length === 1) return methodFromProvider(providers[0]);
  return 'other';
}
