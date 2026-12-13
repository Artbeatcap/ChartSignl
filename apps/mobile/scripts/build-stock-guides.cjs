// Static editorial pilot. The examples are invented teaching aids, never quotes.
const fs = require('node:fs');
const path = require('node:path');
const guides = [
  {
    symbol: 'AAPL', company: 'Apple', other: 'NVDA',
    title: 'AAPL support and resistance: comparing Apple charts across splits',
    intro: 'Why can two Apple charts show the same turning point at different prices? Check which splits the older chart includes before drawing a support zone.',
    label: 'Repeated lows', chart: 'M8 30 L38 60 60 120 96 69 119 91 145 45 179 126 201 80 230 106 250 122 280 75 309 90 347 27',
    y: 113, caption: 'Three pullbacks end near the same band. The lows differ slightly, so a zone describes the pattern better than one exact price.',
    lesson: 'How to compare an old AAPL support zone',
    steps: [
      ['Date the original chart', 'Apple split its shares 7 for 1 in June 2014 and 4 for 1 in August 2020. An unadjusted note from 2018 needs only the second adjustment. A note from 2013 needs both.'],
      ['Convert both edges', 'Imagine a 2018 note marking support from $196 to $204. On the post-2020 share basis, that same range is $49 to $51. If your provider already adjusted those prices, leave them alone.'],
      ['Look for fresh evidence', 'On a daily AAPL chart, compare the lows and closes on separate visits to the band. A close below it followed by trading below the band would weaken the old support interpretation.']
    ],
    calculator: 'Convert an old AAPL level', value: 200, result: '50.00',
    options: [[4, 'After the 2014 split, before the 2020 split'], [28, 'After the 2005 split, before the 2014 split']],
    hint: 'For unadjusted prices only. Divide by 4 or by 7 x 4 to express an old level in post-2020 shares. Dividend adjustments are separate.',
    source: 'https://investor.apple.com/faq/', sourceName: 'Apple Investor Relations - Stock split history'
  },
  {
    symbol: 'NVDA', company: 'NVIDIA', other: 'AAPL',
    title: 'NVDA support and resistance: reading a gap on an NVIDIA chart',
    intro: 'An NVIDIA chart can jump past a prior high without trading near it at the open. Is that gap real, or did a stock split change the scale?',
    label: 'Prior high', chart: 'M8 155 L35 133 63 105 89 142 112 111 135 128 M158 54 L180 38 211 66 234 104 256 75 276 86 315 31 345 48',
    y: 98, caption: 'The break in the line represents a gap. The pullback reaches the earlier high. A gap alone cannot tell you whether that level will hold.',
    lesson: 'How to read an NVDA gap and retest',
    steps: [
      ['Check the share basis', 'NVIDIA made a 10-for-1 split in June 2024. A $950 level on an unadjusted chart from May 2024 corresponds to $95 immediately after the split. A change in share units alone does not create a price gap.'],
      ['Mark two prices separately', 'Suppose the prior daily high was $95 and the next regular session opened at $101. Mark the prior high and the opening price separately. Check that both candles use the same session settings.'],
      ['Inspect the return to the high', 'If a later candle reaches $95 and closes back above it, the old resistance may be acting as support. A close below $95 tells a different story. If price never revisits $95, the retest is still missing.']
    ],
    calculator: 'Check a pre-split NVDA price', value: 950, result: '95.00',
    options: [[10, 'After the 2021 split, before the June 2024 split']],
    hint: 'Divide by 10 for the June 2024 split only. Skip this calculation for a chart that already includes the adjustment.',
    source: 'https://investor.nvidia.com/investor-resources/faqs/', sourceName: 'NVIDIA Investor Relations - Stock split FAQ'
  }
];

function page(g) {
  const slug = g.symbol.toLowerCase();
  const url = 'https://www.chartsignl.com/stocks/' + slug;
  const schema = { '@context': 'https://schema.org', '@type': 'WebPage',
    name: g.title, url, description: g.intro, inLanguage: 'en', citation: g.source };
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${g.title} | ChartSignl</title>
<meta name="description" content="${g.intro}">
<link rel="canonical" href="${url}">
<meta property="og:title" content="${g.title}"><meta property="og:url" content="${url}">
<meta property="og:description" content="${g.intro}">
<script type="application/ld+json">${JSON.stringify(schema)}</script>
<style>
*{box-sizing:border-box}body{margin:0;background:#f7faf9;color:#123132;font:16px/1.58 system-ui,sans-serif}
main,nav,footer{width:min(1040px,90%);margin:auto}
nav,footer,.brand{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
nav{padding:20px 0;border-bottom:1px solid #cbdeda;font-size:14px}
a{color:#096860;text-underline-offset:.22em}.brand{font-size:21px;letter-spacing:-.04em;color:#103b36;font-weight:750;text-decoration:none}
header,article{display:grid;gap:5%;grid-template-columns:1.2fr 1fr;align-items:center;padding:56px 0}
small{font-size:12px;letter-spacing:.13em;font-weight:750;text-transform:uppercase;color:#08766a}
h1,h2,h3{line-height:1.1;letter-spacing:-.04em;margin:12px 0}h1{font-size:clamp(36px,4.1vw,56px)}h2{font-size:30px}h3{font-size:20px;letter-spacing:-.02em}
p{color:#415b5c;margin:10px 0 18px}.cta{display:inline-block;text-decoration:none;color:white;background:#08685e;font-weight:680;padding:13px 21px;border-radius:10px}
figure{margin:0;background:#0d3034;border-radius:20px;color:#dcf4ef;padding:24px}
figure small{color:#8de2cf}svg{display:block;width:100%;margin:12px 0}figcaption,footer,aside p,.note{font-size:14px}.note{margin-top:8px}
article{align-items:start;border-top:1px solid #cbdeda}ol{padding-left:22px}li{padding-left:6px;margin:24px 0}li::marker{font-weight:bold;color:#08766a}
aside{background:white;border:1px solid #cee2dd;border-radius:20px;padding:24px}
label{font-weight:650;display:block;margin-top:18px}input,select{font:inherit;color:inherit;background:white;margin-top:6px;padding:10px;width:100%;border-radius:8px;border:1px solid #749894}
select{font-size:14px}output{display:block;font-weight:730;font-size:32px;color:#07675f}footer{border-top:1px solid #cbdeda;padding:24px 0 48px}
@media(max-width:780px){header,article{grid-template-columns:100%;gap:24px;padding:30px 0}figure,aside{padding:19px}h2{font-size:26px}}
</style></head><body>
<nav><a class="brand" href="/"><img src="/logo.svg" width="34" height="34" alt="">ChartSignl</a><a href="/how-to-find-support-and-resistance">Chart basics</a></nav>
<main>
<header><div><small>Chart guides &nbsp; / &nbsp; ${g.company}</small>
<h1>${g.symbol} support and resistance</h1><p>${g.intro}</p>
<a class="cta" href="/analyze?symbol=${g.symbol}&amp;utm_source=levels&amp;utm_medium=site&amp;utm_campaign=levels_pilot&amp;utm_content=${slug}">Open ${g.symbol} chart &rarr;</a>
<div class="note">Delayed data. Opening the chart keeps your Atlas quota intact.</div></div>
<figure><small>Illustration &nbsp; / &nbsp; ${g.label}</small>
<svg viewBox="0 0 356 174" role="img" aria-label="${g.caption}">
<path stroke="#275157" fill="none" d="M0 20H356 M0 63H356 M0 106H356 M0 149H356 M65 0V174 M135 0V174 M205 0V174 M275 0V174"/>
<rect x="0" y="${g.y}" width="356" height="18" fill="#ffc676" opacity=".18"/>
<path d="M0 ${g.y+9}H356" stroke="#ffca74" stroke-dasharray="5 4"/>
<path d="${g.chart}" fill="none" stroke="#83efce" stroke-width="3.4" stroke-linejoin="round" stroke-linecap="round"/>
</svg><figcaption>${g.caption}</figcaption></figure></header>
<article><div><small>Worked example</small><h2>${g.lesson}</h2>
<p>All example prices are hypothetical. Use the chart for market data.</p>
<ol>${g.steps.map(([title, body]) => '<li><h3>'+title+'</h3><p>'+body+'</p></li>').join('')}</ol>
<a href="${g.source}">${g.sourceName}</a></div>
<aside><small>Split calculator</small><h2>${g.calculator}</h2>
<label for="amount">Original price (USD)</label>
<input id="amount" type="number" step="any" min="0" inputmode="decimal" value="${g.value}">
${g.options.length === 1 ? '<p>'+g.options[0][1]+'</p>' :
  '<label for="factor">Original chart date</label><select id="factor">'+g.options.map(([f,t]) => '<option value="'+f+'">'+t+'</option>').join('')+'</select>'}
<p>${g.hint}</p><small>Split-adjusted price</small>
<output for="amount${g.options.length>1?' factor':''}">$${g.result}</output>
<noscript>Enable JavaScript to update this example.</noscript></aside>
</article>
<p class="note">For education only. A past reaction at a level does not predict the next move.</p>
</main>
<footer><a href="/stocks/${g.other.toLowerCase()}">Read the ${g.other} guide &rarr;</a><a href="/privacy">Privacy and analytics</a><a href="/terms">Terms</a></footer>
<div id="cs-analytics-slot"></div>
<script>
const amount=document.getElementById('amount'), factor=document.getElementById('factor');
function convert(){
  const n=amount.valueAsNumber, divisor=factor ? Number(factor.value) : ${g.options[0][0]};
  document.querySelector('output').textContent=Number.isFinite(n) && n>0 && n<=100000000
    ? (n/divisor).toLocaleString('en-US',{style:'currency',currency:'USD'}) : 'Enter a valid price';
}
amount.addEventListener('input',convert);
if(factor)factor.addEventListener('change',convert);
convert();
</script></body></html>`;
}

module.exports = function buildStockGuides(dir) {
  return guides.map(g => {
    const name = 'stock-' + g.symbol.toLowerCase() + '.html';
    fs.writeFileSync(path.join(dir,name),page(g));
    return name;
  });
};
