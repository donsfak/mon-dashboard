import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import { extractArticle, fetchPage, isPublicAddress } from './article.js';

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

test('full article as Markdown: headings, absolute links and images, no decorative images', () => {
  const { markdown, truncated } = extractArticle(PAGE.replace('<p>By someone</p>',
    '<h2>Section <a href="#section">§</a></h2><p>See <a href="/docs">the docs</a>.</p><ul><li>One item</li></ul>'), 'https://example.com/news/post');
  assert.equal(truncated, false);
  assert.match(markdown, /^## Section$/m);   // permalink removed
  assert.match(markdown, /^- One item$/m);
  assert.match(markdown, /\[the docs\]\(https:\/\/example\.com\/docs\)/);
  assert.match(markdown, /!\[How \\\[it\\\] works\]\(https:\/\/example\.com\/media\/diagram\.png\)/);
  assert.doesNotMatch(markdown, /shields\.io|tiny\.png|camo\.example/);
  assert.match(markdown, /First paragraph of the article/);
  assert.match(markdown, /Third paragraph/);
});

test('very long articles are cut at a paragraph boundary', () => {
  const para = '<p>' + 'A sentence that keeps going on and on about the topic. '.repeat(20) + '</p>';
  const { markdown, truncated } = extractArticle(`<html><body><article>${para.repeat(60)}</article></body></html>`, 'https://example.com/');
  assert.equal(truncated, true);
  assert.ok(markdown.length <= 40_000);
  assert.match(markdown, /topic\.$/);
});
