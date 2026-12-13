const fs = require('fs');
const path = require('path');

const mobileDir = path.join(__dirname, '..');
require('@expo/env').load(mobileDir, { silent: true });
const analytics = require('./analytics-web.cjs')(
  process.env.EXPO_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim(),
  process.env.EXPO_PUBLIC_POSTHOG_REGION?.trim()
);
const distDir = path.join(mobileDir, process.argv[2] || 'dist');
const staticDir = path.join(mobileDir, 'static');
const indexPath = path.join(distDir, 'index.html');
const NOINDEX_TAG = '<meta name="robots" content="noindex" />';

if (!fs.existsSync(indexPath)) {
  console.error(`postbuild-web: ${indexPath} not found; run expo export first`);
  process.exit(1);
}

// Static marketing pages, robots.txt, sitemap.xml, llms.txt and logos are served
// straight from the web root by nginx-web.conf.
const copied = [];
for (const entry of fs.readdirSync(staticDir, { withFileTypes: true })) {
  if (!entry.isFile()) continue;
  fs.copyFileSync(path.join(staticDir, entry.name), path.join(distDir, entry.name));
  copied.push(entry.name);
}
console.log(`postbuild-web: copied ${copied.length} static files: ${copied.join(', ')}`);

// index.html is the SPA fallback for every unknown path, so it must not be indexed.
// The landing page at "/" is static/landing.html and stays indexable.
const html = fs.readFileSync(indexPath, 'utf8');
if (html.includes('name="robots"')) {
  console.log('postbuild-web: index.html already has a robots meta tag');
} else if (!html.includes('<head>')) {
  console.error('postbuild-web: no <head> in index.html; cannot add noindex');
  process.exit(1);
} else {
  fs.writeFileSync(indexPath, html.replace('<head>', `<head>\n    ${NOINDEX_TAG}`));
  console.log('postbuild-web: added noindex to index.html');
}

// The Expo shell and static marketing pages share one same-origin, versioned adapter.
// Skip password reset, deletion and other standalone utility documents.
if (analytics) fs.writeFileSync(path.join(distDir, analytics.filename), analytics.source);
const tag = analytics ? '<script src="/' + analytics.filename + '"></script>' : '';
const stockPages = require('./build-stock-guides.cjs')(distDir);
for (const file of [...stockPages, 'index.html', 'landing.html', 'home.html', 'privacy.html',
  'ai-support-resistance-levels.html', 'how-to-find-support-and-resistance.html']) {
  const target = path.join(distDir, file);
  const html = fs.readFileSync(target, 'utf8')
    .replace(/<script src="\/cs-analytics-[a-f0-9]+\.js"><\/script>/g, '');
  if (!html.includes('</head>')) throw new Error('Missing head in ' + file);
  fs.writeFileSync(target, html.replace('</head>', tag + '</head>'));
}
