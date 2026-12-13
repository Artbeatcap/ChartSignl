# ChartSignl web release handoff for Cursor

Base web commit 8a98d087b3ea04c0ec041a47bedd3e651691adbc. These patches belong in the web checkout. Leave the API, native apps, Supabase, email, Stripe, PostHog project configuration, quotas and scheduled jobs unchanged.

## Prepare locally

1. Start a clean release branch from the base commit. If the deployed web version has changed, review and retest the combined changes first. Never reset unrelated work.
2. Apply ChartSignl-01-Recovery.patch, then ChartSignl-02-Guides.patch. For each file run `git apply --check <path>` followed by `git apply --index <path>`. Review the staged diff and commit each separately. Recovery can ship on its own without the nginx additions.
3. Leave ChartSignl-03-Pro-Review.patch out of this release. It is an optional follow-up on top of both patches. Review PREMIUM-CONVERSION-AUDIT.md before any payment rollout.
4. Use the existing production web build environment, including the public API and Supabase settings, OTP enabled and public PostHog settings. Keep all server credentials out of the Expo environment. Build the matching core package first. From apps/mobile, run the following with the installed project dependencies and Playwright Chromium.

```sh
npx --no-install tsc --noEmit
node --test scripts/test-activation-flow.cjs
npm run build:web
node scripts/test-analytics-web.cjs
node scripts/stage2-roundtrip.cjs dist --analytics
node scripts/test-stock-guides.cjs dist
```

The last command applies only to patch 02. Confirm that the postbuild step produced stock-aapl.html and stock-nvda.html and a single analytics script on each page. Distribute the full new export with its matching hashed assets.

## When authorized to publish

- Record the current entry filename, back up the live web directory and save the effective nginx site config. Compare the live config with apps/backend/deploy/nginx-web.conf. Merge only the two exact /stocks/aapl and /stocks/nvda locations into the HTTPS web server block. Keep the existing TLS, proxy and application settings. Do not replace the entire config. Run `nginx -t` before reload. Publish the web tree and activate the routes together.
- Request both https://www.chartsignl.com/stocks/aapl and https://www.chartsignl.com/stocks/nvda. Verify HTTP 200, matching titles, canonical URLs and H1s, no noindex response header, and the updated sitemap. Verify /analyze still uses the noindex app shell. A 200 alone can be the wrong page.
- Check the guide links to the correct ticker without requesting an analysis. Check on phone and desktop. Confirm email is still the first signup method and OTP is still present. Use intercepted tests for delayed verification and payments.
- If validation fails, restore the prior web tree and nginx config together. Require a successful nginx config test before reloading the restored config. No database rollback is needed.

## After release

Update the PostHog dashboard description if it still says 20 minutes. Submit the two URLs for indexing. Track search impressions and clicks separately from consented pageviews (cs_page aapl_guide or nvda_guide), chart opens and guest completions. Keep the two-page pilot until there is evidence that visitors use these charts. Rankings and conversion gains remain unproven.
