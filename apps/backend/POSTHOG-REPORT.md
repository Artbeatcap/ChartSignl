# Weekly reach with PostHog Cloud

Set POSTHOG_HOST to https://us.posthog.com or https://eu.posthog.com, POSTHOG_PROJECT_ID to the numeric project ID and POSTHOG_PERSONAL_API_KEY to a private key restricted to that project with Query Read. Use only the server's secret configuration. The existing API Compose service already passes these variables. Do not put this key in the Expo build, a git commit, ticket or chat.

Reference https://posthog.com/docs/api/queries and https://posthog.com/docs/api/personal-api-keys

Run the usageReport tests and backend build. No new tables or schedule changes. After shipping the API and setting the variables, use the existing authorized POST /api/internal/usage-report/send with JSON {"dryRun":true} only. Check failedMetrics, text and HTML. Missing configuration leaves PostHog disconnected. A failed or invalid query renders unavailable. A successful query for a week before launch can show zero observed events. Verify the connection separately with a controlled opted-in pageview in PostHog.

The report covers the prior completed New York week. It counts pageviews and distinct browser IDs reaching each event, not ordered conversion rates. Tracking starts at launch. Ignore comparisons until both weeks are fully covered. Shared devices, consent, ID expiry, test activity and other browsers affect counts. Campaign, current page, device and identity data are never downloaded in this aggregate query. Native app opens appear only when observed. Existing customer cohort exclusions apply to database counts and cannot be joined to these anonymous browser IDs.

Remove the report variables and recreate the API service to disconnect. Disable browser capture separately by removing the public token and rebuilding web.
