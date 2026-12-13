# Stage 2 — Conversion + guest quota measurement (API)

**Branch:** `feat/stage2-measurement-api` (from production API line `1ba7fbb` / `ceaa37d`)  
**Companion web branch:** `feat/stage2-otp-web`

Local preparation only. Do **not** push, deploy, send the weekly report for real, or change SMTP/DNS.

## What this branch changes

### PART B — Weekly conversion reporting

Eligible signup cohort (existing controlled-test exclusions preserved) now also reports:

- Signups / confirmed by auth method: Email, Google, Apple, Other
- Email verification latency buckets: under 5m, 5–20m, 20m–24h, over 24h, unconfirmed
- Auth method uses the **earliest identity `created_at`** when available (later-linked Google/Apple does not reclassify an email signup)

Failed cohort collection renders auth/timing rows as **unavailable**, never silent zeros.

### PART C — Guest quota aggregates

- Migration `supabase/migrations/20261213020000_guest_quota_events.sql` — aggregate events only (no IP, cookie, email, token).
- `POST /api/analyze-guest` records `blocked_analyze` + `quota_match` on real 429s.
- `POST /api/analyze-guest/locked-cta` classifies cookie / IP / both and records `locked_cta` (+ `quota_match` when locked) so IP-only visitors who never POST analyze are still measured.
- `GET /api/analyze-guest` status checks do **not** emit block events.
- Telemetry failures never turn a 429 into a 500 or block signup CTAs.
- Single `inspectGuestQuota` round-trip for remaining + match kind.
- Weekly report section **Guest quota**. Missing `guest_quota_events` table → unavailable (not zero).

### Unchanged

- Guest quota policy (1 / 7 days, cookie OR IP)
- 20-minute guest chart restoration window
- Email OTP enablement (web gate + Supabase template stay off until approved)

## Deployment requirements (when approved)

1. Apply migration `20261213020000_guest_quota_events.sql` to production Supabase (service_role insert/select only).
2. Deploy this API build.
3. Confirm `POST /api/analyze-guest/locked-cta` returns `{ success: true }`.
4. Dry-run weekly report:

```bash
POST /api/internal/usage-report/send
Header: x-cron-secret: <CRON_SECRET>
Body: { "dryRun": true }
```

Expect auth-method, timing, and Guest quota rows (zeros until traffic lands; unavailable if migration missing).

5. Deploy web Stage 2 after API is live (locked CTA ping + gated OTP UI).

## Rollback

1. Redeploy prior API SHA (`1ba7fbb` / production `ceaa37d` line).
2. Optional: leave `guest_quota_events` table in place (harmless) or drop it after traffic stops writing.
3. Report collectors mark a missing/broken table as unavailable guest metrics.

## Regression (local)

```bash
cd apps/backend
npx tsx src/lib/__tests__/guestUsage.test.ts
npx tsx src/lib/usageReport/__tests__/authTiming.test.ts
npx tsx src/lib/usageReport/__tests__/usageReport.test.ts
```
