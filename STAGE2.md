# Stage 2 — Email verification OTP (web) + measurement prep

**Branch:** `feat/stage2-otp-web` (from production web `269c8da` + SEO `27d9543` / `edbd411`)  
**Companion API branch:** `feat/stage2-measurement-api`

Local preparation only. Do **not** push, deploy, send mail, edit live Supabase templates, flip production OTP UI, or change DNS/SMTP.

## What this branch changes

1. **OTP-first verification UI** (gated) — `verify-email` shows an 8-digit code field when `EXPO_PUBLIC_ENABLE_EMAIL_OTP=true`. Paste, autofill (`one-time-code`), invalid/expired copy, resend, and link verification remain. Default: gate **off** (Stage 1 behavior).
2. **Branded Confirm signup draft** — `supabase/templates/confirm-signup-with-otp.md` + `apps/mobile/scripts/preview-confirm-email.html` (append `{{ .Token }}` under the existing link CTA).
3. **Static + Expo previews** — HTML mocks and real Expo export screenshots at 390 / 1280.
4. **Guest locked CTA** — distinguishes successful free-try signup (`account_click`) from quota-locked signup (`guest_locked_cta` + one `POST /api/analyze-guest/locked-cta` per mount). Requires API Stage 2 for counts.
5. **SEO retained** — cherry-picked `27d9543` (alternateName / pronunciation FAQ / `llms.txt`). Survives `postbuild-web` copy into `dist/`.
6. **Signup hierarchy unchanged** — email/password primary; Google/Apple secondary.
7. **Guest quota + 20-minute chart restoration unchanged.**

## Expo env note (rebuild required)

`EXPO_PUBLIC_*` values are **compiled into the web bundle**. Enabling or disabling OTP requires a **full rebuild and redeploy**, not a runtime config flip.

| Build | Command |
|---|---|
| OTP off (safe first deploy) | unset `EXPO_PUBLIC_ENABLE_EMAIL_OTP`, then `npm run build:web -w mobile` |
| OTP on | `EXPO_PUBLIC_ENABLE_EMAIL_OTP=true npm run build:web -w mobile` |

Verified locally: OTP-on bundle inlines `isEmailOtpUiEnabled → true`; OTP-off → `false`.

## Previews

| Artifact | Path |
|---|---|
| Verify screen (HTML) | `apps/mobile/scripts/preview-verify-email.html` |
| Confirm email (HTML) | `apps/mobile/scripts/preview-confirm-email.html` |
| Expo OTP on 1280 / 390 | `apps/mobile/scripts/screenshots/stage2-app/verify-email-otp-on-*.png` |
| Expo OTP off 1280 / 390 | `apps/mobile/scripts/screenshots/stage2-app/verify-email-otp-off-*.png` |

## Deployment requirements (when approved)

1. Deploy **API** Stage 2 first (`feat/stage2-measurement-api`) so `/locked-cta` + `guest_quota_events` exist.
2. Deploy **this web build with OTP disabled** (SEO included). Submit homepage for indexing after SEO is live.
3. Supabase Dashboard → Auth → Email Templates → Confirm signup: **append** the OTP block from `confirm-signup-with-otp.md` (keep subject, header, primary link CTA).
4. **Rebuild** web with `EXPO_PUBLIC_ENABLE_EMAIL_OTP=true` and redeploy.
5. Controlled live checks: code path + link path; Google/Apple; guest restore within 20 minutes.

## Rollback

1. Redeploy prior OTP-off web build (or rebuild with gate unset). Expo cannot toggle OTP without rebuild.
2. Optionally remove the OTP paragraph from the Confirm signup template (link-only remains).
3. Leave Hostinger SMTP and Auth redirect allowlists alone.
4. SEO-only rollback: revert to pre-`edbd411` if needed; Stage 2 OTP UI is independent.

## Regression (local)

```bash
cd apps/mobile
node --test scripts/test-activation-flow.cjs
# Expo screenshots (needs dist-otp-on / dist-otp-off from builds above)
node scripts/stage2-playwright-capture.mjs
```
