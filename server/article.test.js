import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import { parseHTML } from 'linkedom';
import { extractArticle, fetchPage, isPublicAddress, removePromos } from './article.js';

test('only public addresses are reachable', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.18.0.2', '192.168.1.10', '100.70.128.90', '169.254.169.254',
    '0.0.0.0', '::1', '::', 'fd7a:115c:a1e0::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:172.18.0.2']) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
  for (const ip of ['1.1.1.1', '140.82.112.3', '2606:4700::1111', '::ffff:8.8.8.8']) {
    assert.equal(isPublicAddress(ip), true, ip);
  }
});

test('fetching a private host is refused before any request', async () => {
  let hits = 0;
  const server = http.createServer((_req, res) => { hits++; res.end('<p>secret</p>'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    for (const url of [`http://127.0.0.1:${port}/`, `http://localhost:${port}/`, `http://[::1]:${port}/`]) {
      await assert.rejects(fetchPage(url), /private address/, url);
    }
    await assert.rejects(fetchPage('file:///etc/passwd'), /unsupported protocol/);
    assert.equal(hits, 0);
  } finally {
    server.close();
  }
});

const PAGE = `<!doctype html><html><head>
  <meta property="og:image" content="/media/cover.jpg">
  <meta name="description" content="Short description of the article, used when nothing else is readable.">
</head><body>
  <nav><a href="/">Home</a> <img src="/logo.png"></nav>
  <article>
    <h1>Title</h1>
    <p>By someone</p>
    <p>${'First paragraph of the article, long enough to be kept in the summary. '.repeat(3)}</p>
    <img src="https://img.shields.io/badge/npm-v1-blue" alt="npm">
    <img src="/icons/tiny.png" width="16" height="16">
    <img src="https://camo.example.com/abc" alt="Build status">
    <figure><img src="/media/diagram.png" alt="How [it] works"></figure>
    <p>${'Second paragraph with more details on what happened and why it matters. '.repeat(3)}</p>
    <p>${'Third paragraph of the article that goes on for a while to fill the text. '.repeat(3)}</p>
  </article>
  <footer><p>Copyright notice of the website, repeated on every single page of it.</p></footer>
</body></html>`;

test('extracts lead paragraphs, cover and content images', () => {
  const { summary, images } = extractArticle(PAGE, 'https://example.com/news/post');
  assert.ok(summary.length >= 2);
  assert.match(summary[0], /^First paragraph/);
  assert.ok(!summary.some((p) => /By someone|Copyright/.test(p)));
  assert.deepEqual(images.map((i) => i.url), ['https://example.com/media/cover.jpg', 'https://example.com/media/diagram.png']);
  assert.equal(images[1].alt, 'How [it] works');
});

test('falls back to the meta description, throws on an empty page', () => {
  const html = '<html><head><meta name="description" content="Only a description here."></head><body><p>Hi</p></body></html>';
  assert.deepEqual(extractArticle(html, 'https://example.com/').summary, ['Only a description here.']);
  assert.throws(() => extractArticle('<html><body></body></html>', 'https://example.com/'), /no readable text/);
});


test('ads and sponsor callouts are left out of the text and images, the article is kept', () => {
  const para = (n) => `<p>${`Paragraph ${n} of the article about the Woolworths breach and what it cost the company. `.repeat(3)}</p>`;
  const html = `<!doctype html><html><head><title>T</title></head><body><div class="ad-free-layout"><article>
    <h1>Woolworths reports losses</h1>
    ${para(1)}
    <div class="fl_ad"><h2><a href="https://vendor.example/blog">Why Access Reviews Fail for AI Agents</a></h2>
      <p>See how Token Security uses agent intent to enforce least privilege.</p><a href="https://vendor.example/blog">Read More</a></div>
    ${para(2)}
    <p>The company worked with <a href="https://www.cyber.gov.au/?utm_source=bc">the ASD</a> on the response.</p>
    <div class="note"><p>Update: Woolworths answered our questions, see <a href="https://www.woolworths.com.au/news">its statement</a>.</p></div>
    ${para(3)}
    <div class="article-callout"><div class="article-media"><a href="https://www.tines.com/webinars/x?utm_source=BleepingComputer&utm_medium=ad">
      <img src="https://www.bleepstatic.com/c/w/tines-banner.jpg" width="970" height="250"></a></div>
      <div class="article-body"><h2><a href="https://www.tines.com/webinars/x?utm_source=BleepingComputer">3,000 AI builds later, ask us anything</a></h2>
      <p>On December 15th, join our CEO for an open conversation.</p>
      <a class="article-link" href="https://www.tines.com/webinars/x?utm_source=BleepingComputer">Register and ask your question</a></div></div>
  </article></div></body></html>`;
  const { text, images } = extractArticle(html, 'https://www.bleepingcomputer.com/news/security/woolworths/');
  for (const n of [1, 2, 3]) assert.match(text, new RegExp(`Paragraph ${n} of the article`));
  // A tracked link inside the article's own text, and a callout without tracking, stay
  assert.match(text, /worked with the ASD/);
  assert.match(text, /Woolworths answered our questions/);
  // The ad block (named so) and the webinar callout (every link tracked, to another site) go
  assert.doesNotMatch(text, /Access Reviews|Token Security|Read More|3,000 AI builds|Register and ask|open conversation/);
  assert.ok(!images.some((i) => /tines-banner/.test(i.url)));
});

test('tracked links between sites of one organization are navigation, not ads', () => {
  // removePromos alone: Readability has its own view of small blocks
  const { document } = parseHTML(`<!doctype html><html><body>
    <div id="plan"><p>Enterprise: $30 USD per seat per month.</p><a href="https://workspace.google.com/pricing?utm_source=gemini.google">Contact sales</a></div>
    <div id="sister"><a href="https://one.google.com/about?utm_source=gemini">Google One</a></div>
    <div id="advertiser"><p>Try a security platform.</p><a href="https://www.tines.com/?utm_source=gemini">Learn more</a></div>
  </body></html>`);
  removePromos(document, 'https://gemini.google/overview/agent/');
  assert.ok(document.getElementById('plan'));
  assert.ok(document.getElementById('sister'));
  assert.equal(document.getElementById('advertiser'), null);
});
