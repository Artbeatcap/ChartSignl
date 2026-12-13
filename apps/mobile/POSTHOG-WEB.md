# ChartSignl optional web analytics

## Configure the web build

Use the same PostHog Cloud project as the weekly report. Choose Product Analytics. Skip the automatic installation wizard and do not add a second snippet or enable autocapture. This build uses the capture endpoint directly. No native app change.

In the untracked web build environment, set EXPO_PUBLIC_POSTHOG_PROJECT_TOKEN to the public project token beginning with phc_ and EXPO_PUBLIC_POSTHOG_REGION to us or eu. Keep EXPO_PUBLIC_ENABLE_EMAIL_OTP=true and preserve existing production settings. Never use a personal or secret API key in the web build. Run npm run build:web from apps/mobile. Export alone skips the static pages and analytics adapter.

Review the privacy copy in static/privacy.html before publishing. The adapter loads on approved HTTPS ChartSignl hosts only. It uses no third-party script, replay or automatic form capture. A visitor must opt in before any event is sent. Allowing analytics stores a random browser ID for up to 30 days. /privacy#analytics changes the preference. DNT and GPC disable tracking. The browser connects to the regional endpoint directly, which receives network metadata. No attempt is made to identify a person across devices or domains.

## Verify locally

From apps/mobile run node --test scripts/test-activation-flow.cjs and node scripts/test-analytics-web.cjs. With Playwright Chromium installed, run node scripts/stage2-roundtrip.cjs dist --analytics against an enabled build. Its network is intercepted. Use a dummy phc_ token for local QA and never ship the fixture. Verify the production HTML includes exactly one versioned cs-analytics asset in index.html and landing.html. Leave the token unset and rebuild to disable.

## Check a live rollout

Before accepting, check zero requests to PostHog. Decline and reload to confirm. Enable from /privacy#analytics and return to the homepage. Check one $pageview event tagged cs_surface = web_v1 in the correct PostHog project. Verify request bodies and no Referer. Turn analytics off and verify the next page sends nothing. Live counts include opted-in internal browsers. Use a separate project for non-production testing.

## Suggested PostHog funnels

Set filters to cs_surface = web_v1 and use a 24-hour ordered funnel, allowing intervening events. Break down guest completions by campaign only when the tag is present.

1. Guest path. $pageview > cs_guest_complete > cs_account_click > cs_verification_pending > cs_verification_success > cs_chart_restored
2. Locked path. cs_guest_locked_cta > cs_verification_pending > cs_verification_success
3. Activation. cs_verification_success > cs_analysis_saved > cs_alert_created
4. Checkout. cs_checkout_started > cs_premium_confirmed

Email-specific paths miss OAuth. Verification on another browser cannot be joined to a visit. No past actions are replayed on opt-in. Chart restoration still has a 20-minute limit. Premium confirmation means the app observed an active plan after returning from checkout. Use the billing provider for actual revenue and the database for confirmed signup counts.
