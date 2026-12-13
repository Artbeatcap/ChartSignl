// Run against an analytics-enabled export. All HTTP requests are intercepted.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path');
const root=path.resolve(__dirname,'..',process.argv[2]||'dist');
const shots=process.argv[3] && path.resolve(process.argv[3]);
const base='https://www.chartsignl.com';
const nginx=fs.readFileSync(path.resolve(__dirname,'../../backend/deploy/nginx-web.conf'),'utf8');
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
if(shots) fs.mkdirSync(shots,{recursive:true});

async function check(browser, slug, width) {
  const ctx=await browser.newContext({viewport:{width,height:width===390?844:900},serviceWorkers:'block'});
  ctx.setDefaultTimeout(9500);
  const route='/stocks/'+slug, file='stock-'+slug+'.html', ticker=slug.toUpperCase();
  const events=[],errors=[],runs=[];
  assert(nginx.replaceAll('\r\n','\n').includes('location = '+route+' {\n        try_files /'+file+' =404;'));
  assert(read('landing.html').includes('href="'+route+'"'));
  assert(read('sitemap.xml').includes('<loc>'+base+route+'</loc>'));
  assert(!read(file).includes('noindex'));
  assert.equal(read(file).match(/cs-analytics-[0-9a-f]+\.js/g)?.length,1);
  const bars=Array.from({length:100},(_,i)=>({timestamp:Date.now()-(99-i)*86400000,
    open:100,high:102,low:98,close:100+i%2,volume:50000}));
  await ctx.route('**/*',async r=>{
    const q=r.request(),u=new URL(q.url()),k=u.pathname;
    if(u.origin===base && !k.startsWith('/api/')){
      const f=path.resolve(root,k===route?file:k==='/analyze'?'index.html':'.'+decodeURIComponent(k));
      if(f.startsWith(root+path.sep) && fs.existsSync(f) && fs.statSync(f).isFile())return r.fulfill({path:f});
      return r.abort();
    }
    const headers={'access-control-allow-origin':base,'access-control-allow-credentials':'true',
      'access-control-allow-methods':'GET,POST,OPTIONS','access-control-allow-headers':'*'};
    const send=json=>r.fulfill({json,headers});
    if(q.method()==='OPTIONS')return send({});
    if(u.hostname.endsWith('.i.posthog.com')){events.push(q.postDataJSON());return send({status:1});}
    if(k.startsWith('/api/market-data/'))return send({data:bars});
    if(k==='/api/analyze-guest' && q.method()==='GET')return send({remaining:1});
    if(q.method()==='POST' && k.includes('analyze'))runs.push(k);
    return r.abort();
  });
  const p=await ctx.newPage();
  p.on('pageerror',err=>errors.push(err.message));
  try{
    await p.goto(base+route);
    assert.equal(await p.locator('link[rel=canonical]').getAttribute('href'),base+route);
    assert.equal(JSON.parse(await p.locator('script[type="application/ld+json"]').textContent()).url,base+route);
    assert((await p.locator('h1').innerText()).includes(ticker));
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if(shots)await p.screenshot({path:path.join(shots,slug+'-'+width+'.png'),fullPage:true});
    await p.fill('#amount','280');
    assert.equal(await p.locator('output').textContent(),slug==='aapl'?'$70.00':'$28.00');
    if(slug==='aapl'){
      await p.selectOption('#factor','28');
      assert.equal(await p.locator('output').textContent(),'$10.00');
    }
    await p.fill('#amount','');
    assert.match(await p.locator('output').textContent(),/valid price/);
    assert.equal(events.length,0);
    const allow=width===1280;
    await p.getByText(allow?'Allow analytics':'No thanks',{exact:true}).click();
    if(allow)await p.waitForFunction(()=>performance.getEntriesByType('resource').some(e=>e.name.includes('.i.posthog.com')));
    assert.deepEqual(events.map(e=>[e.event,e.properties.cs_page]),allow?[['$pageview',slug+'_guide']]:[]);
    await p.locator('a.cta').click();
    assert.equal(new URL(p.url()).searchParams.get('symbol'),ticker);
    assert.equal(new URL(p.url()).searchParams.get('utm_content'),slug);
    await p.getByText('1 free try',{exact:true}).waitFor();
    await p.getByText(ticker,{exact:true}).first().waitFor();
    if(!allow)assert.equal(events.length,0);
    assert.deepEqual(errors,[]);assert.deepEqual(runs,[]);
    console.log('PASS',slug,width);
  } finally {await ctx.close();}
}
(async()=>{
 const b=await chromium.launch({headless:true});
 try {for(const w of [390,1280])for(const s of ['aapl','nvda'])await check(b,s,w);}
 finally{await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
