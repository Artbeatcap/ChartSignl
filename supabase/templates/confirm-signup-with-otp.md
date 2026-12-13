# Confirm Signup template (link + 8-digit OTP)

**Status:** Draft only — do not paste into Supabase until Stage 2 is approved.

**Production notes (already configured, do not change in this PR):**
- Custom Hostinger SMTP delivering verification mail
- Branded confirmation templates currently live in the Supabase Dashboard
- Web callback URLs and redirect allowlists configured
- OTP length: 8 digits, expiry: 3600 seconds (Supabase Auth)

## Compatibility

Supabase Confirm signup templates already expose:
- `{{ .ConfirmationURL }}` — magic link (keep as primary CTA)
- `{{ .Token }}` — OTP code when email OTP is enabled in Auth settings

The app uses `supabase.auth.verifyOtp({ email, token, type: 'signup' })`.
No Auth setting changes are required beyond appending `{{ .Token }}` to the template
and later setting `EXPO_PUBLIC_ENABLE_EMAIL_OTP=true` on web.

## How to apply (preserve existing branding)

Do **not** replace the live branded Confirm signup template wholesale.

1. Open **Supabase Dashboard → Authentication → Email Templates → Confirm signup**.
2. Keep the existing ChartSignl subject, logo/header, colors, and primary CTA link.
3. Append the OTP block below the existing confirmation button / `{{ .ConfirmationURL }}` CTA.
4. Leave marketing copy out of this transactional message.

## Subject (keep current production subject if already branded)

```
Confirm your ChartSignl email
```

## OTP block to append (HTML)

Insert after the existing confirmation link / button:

```html
<p style="margin-top:24px;color:#57534E;font-size:14px;line-height:1.5;">
  Or enter this 8-digit code in ChartSignl (expires in 60 minutes):
</p>
<p style="font-size:24px;letter-spacing:4px;font-weight:600;color:#0F766E;margin:12px 0;">
  {{ .Token }}
</p>
```

## OTP block to append (plain text)

```
Or enter this 8-digit code in ChartSignl (expires in 60 minutes):
{{ .Token }}
```

## App gate

Code-entry UI is controlled by `EXPO_PUBLIC_ENABLE_EMAIL_OTP=true`.
Leave it unset/false until this template addition is live in production.

See also: `apps/mobile/scripts/preview-confirm-email.html` and
`apps/mobile/scripts/preview-verify-email.html`.
