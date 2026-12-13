# SEO brand variants — Chart Signal / ChartSignl

Don't add a meta keywords tag. Google ignores it. What works is telling search engines and AI assistants plainly that "Chart Signal" is how people say ChartSignl. That means structured data (alternateName), one natural mention on the page ("pronounced Chart Signal"), an FAQ entry for the misspelling, and your App Store keyword field.

## Expectations

The plain phrase "chart signal" is crowded by App Store apps with names like "Chart AI ... Signal", so ranking for it is unlikely. The realistic win is that someone who types the misspelling looking for you lands on your site. Today that does not happen. A live check of the landing page found no "Chart Signal" text and no JSON-LD in some checkers (script tags may be stripped). Timing estimate: 2–4 weeks after deploy and indexing before the misspelling resolves to you in Google and Bing.

Risk: "ChartSignal" is the name of a separate product on Product Hunt. Using it as a store keyword could draw a complaint. Calling it a pronunciation on your own site is the safer position. If you want zero risk, drop `chartsignal` from the App Store keywords and keep `chart signal`.

## Cursor task (paste-ready)

TASK: Teach Google, Bing and AI assistants that "Chart Signal", "ChartSignal", "Chart Signl" and "Chart Signals" refer to ChartSignl, without keyword stuffing.

FILES (inspect first):
- apps/mobile/static/landing.html
- apps/mobile/static/llms.txt

STEP 0 - REPORT BEFORE EDITING:
- Run: (curl.exe -s https://www.chartsignl.com/) | Select-String 'application/ld\+json'
- Report whether the live page has JSON-LD and whether landing.html in the repo has it. If the repo has it but live does not, STOP and report: the earlier SEO branch is not deployed.

CHANGES:
1. JSON-LD (Organization AND SoftwareApplication): add
   "alternateName": ["Chart Signal", "ChartSignal", "Chart Signl"]
   If no JSON-LD exists, add the @graph from the 12-04 SEO plan (Prompt 1, step 6c) with alternateName included.
2. "What is ChartSignl?" FAQ answer: make the first sentence start "ChartSignl (pronounced Chart Signal) is an AI stock chart analysis app ..." Rest unchanged. Update the FAQPage JSON-LD to match word for word.
3. New last FAQ entry + matching FAQPage JSON-LD:
   Q: Is it ChartSignl or Chart Signal?
   A: The app is spelled ChartSignl, without the second "a", and pronounced Chart Signal. If you searched for Chart Signal or ChartSignal, you are in the right place.
4. Footer, under the logo: "ChartSignl, pronounced Chart Signal."
5. llms.txt, under the title: "Also searched as: Chart Signal, ChartSignal, Chart Signl."
6. Do NOT add meta keywords. Do NOT change `<title>`, meta description or og tags. Do NOT repeat the variants anywhere else.

CONSTRAINTS: No contractions. No new product claims. No layout, color or link changes beyond the above.

ACCEPTANCE CRITERIA (live, after deploy; a clean deploy log is NOT proof):
- "pronounced Chart Signal" appears exactly 2 times in live HTML.
- "Is it ChartSignl or Chart Signal?" is in both the visible FAQ and JSON-LD.
- alternateName is on both Organization and SoftwareApplication.
- Rich Results Test and validator.schema.org: 0 errors.
- /llms.txt contains "Also searched as".
- `<title>` is unchanged.

VERIFICATION (PowerShell):
```
$h = curl.exe -s https://www.chartsignl.com/
([regex]::Matches($h,'pronounced Chart Signal')).Count   # expect 2
$h | Select-String 'alternateName','Is it ChartSignl or Chart Signal','<title>'
curl.exe -s https://www.chartsignl.com/llms.txt | Select-String 'Also searched as'
```

## Manual steps (not in repo)

- App Store Connect keyword field: add `chartsignal,chart signal,signl`. Users never see this field. It only takes effect when you submit a new version. For zero trademark risk, drop `chartsignal` and keep `chart signal`.
- Google Play: put "ChartSignl (Chart Signal)" once in the full description. Play has no keyword field.
- X and Instagram bios: add "pronounced Chart Signal".
- After deploy: in Search Console, request indexing of "/". In Bing Webmaster Tools, submit the URL. Bing is the channel ChatGPT and Copilot search through.

## Note on acceptance count

The CHANGES list three natural "pronounced Chart Signal" mentions (What is FAQ, spelling FAQ, footer), and FAQ answers are mirrored in FAQPage JSON-LD. Full-HTML regex count will therefore be higher than 2 after a correct implement. Prefer matching the CHANGES text; recheck acceptance after deploy if you want the count trimmed.
