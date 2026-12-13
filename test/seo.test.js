'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { parseRobots, robotsAllows, rawHtmlWordCount, evaluateSeo } = require('../lib/seo');
const { analyzeUrl, closeBrowser } = require('../lib/analyze');
const { compareReports } = require('../lib/compare');

test('robots.txt: pisin sääntö voittaa ja oma ryhmä ohittaa tähden', () => {
  const r = parseRobots(`
User-agent: *
Disallow: /admin
Allow: /admin/julkinen

User-agent: GPTBot
User-agent: OAI-SearchBot
Disallow: /

Sitemap: https://esimerkki.fi/sitemap.xml
`);
  assert.equal(robotsAllows(r, 'Googlebot', '/'), true);
  assert.equal(robotsAllows(r, 'Googlebot', '/admin/x'), false);
  assert.equal(robotsAllows(r, 'Googlebot', '/admin/julkinen/sivu'), true);
  assert.equal(robotsAllows(r, 'OAI-SearchBot', '/'), false);
  assert.equal(robotsAllows(r, 'gptbot', '/kauppa'), false);
  assert.equal(robotsAllows(r, 'PerplexityBot', '/'), true);
  assert.deepEqual(r.sitemaps, ['https://esimerkki.fi/sitemap.xml']);
  const w = parseRobots('User-agent: *\nDisallow: /*.pdf$\n');
  assert.equal(robotsAllows(w, 'Bingbot', '/opas.pdf'), false);
  assert.equal(robotsAllows(w, 'Bingbot', '/opas.pdf?x=1'), true);
});

test('raakan HTML:n sanamäärä ei laske skriptejä', () => {
  assert.equal(rawHtmlWordCount('<html><head><title>Otsikko tässä</title></head><body><script>var a = "yksi kaksi";</script><p>Kolme neljä &amp; viisi</p></body></html>'), 3);
  assert.equal(rawHtmlWordCount('<div id="root"></div><script src="app.js"></script>'), 0);
});

const baseDom = {
  title: 'Perhokalastusvälineet ja -kurssit Helsingissä | Esimerkki',
  description: 'Myymme perhokalastusvälineitä ja järjestämme kursseja aloittelijoille ja kokeneille kalastajille Helsingissä. Katso hinnat ja varaa paikkasi kurssille.',
  robots: null, googlebot: null, viewport: 'width=device-width, initial-scale=1',
  canonical: 'https://esimerkki.fi/kurssit', lang: 'fi',
  og: { title: 'x', description: 'y', image: 'z' },
  headings: [{ level: 1, text: 'Perhokalastuskurssit' }, { level: 2, text: 'Paljonko kurssi maksaa?' }, { level: 3, text: 'Hinnat' }],
  images: { total: 2, missingAlt: 0, decorative: 1, missingSamples: [] },
  links: { internal: 12, external: 2, generic: 0, emptyText: 0, genericSamples: [] },
  schemaTypes: ['LocalBusiness'], sameAs: 2, words: 600, hasTel: true, hasEmail: true, author: 'Matti', dated: true,
  invalidJsonLd: 0, intro: { words: 45, text: 'Järjestämme perhokalastuskursseja Helsingissä.' },
  questionAnswers: [{ q: 'Paljonko kurssi maksaa?', words: 30 }], lists: 2, tables: 1, nosnippetWords: 0,
};
const words = (n) => Array.from({ length: n }, (_, i) => 'sana' + i).join(' ');

test('hyvä sivu saa täydet pisteet', () => {
  const r = evaluateSeo({
    dom: baseDom, url: 'https://esimerkki.fi/kurssit', rawHtml: `<p>${words(600)}</p>`,
    robots: { status: 200, text: 'User-agent: *\nAllow: /\nSitemap: https://esimerkki.fi/sitemap.xml' },
  });
  assert.equal(r.counts.bad, 0, JSON.stringify(r.checks.filter((c) => c.status !== 'ok')));
  assert.equal(r.counts.warn, 0);
  assert.equal(r.score, 100);
  for (const c of r.checks) {
    assert.ok(c.label && c.result && c.found && c.why, c.id);
    assert.ok(['seo', 'geo', 'aeo'].includes(c.group));
  }
  assert.equal(r.aeoScore, 100);
  for (const id of ['snippet', 'answer-first', 'questions', 'structure']) assert.ok(r.checks.some((c) => c.id === id && c.group === 'aeo'), id);
});

test('AEO: snippet-rajaukset, puuttuva johdanto ja vastaamattomat kysymykset', () => {
  const run = (dom, headers = {}) => Object.fromEntries(evaluateSeo({
    dom: { ...baseDom, ...dom }, url: 'https://esimerkki.fi/kurssit', rawHtml: `<p>${words(600)}</p>`, headers, robots: { status: 404 },
  }).checks.map((c) => [c.id, c]));
  assert.equal(run({ robots: 'index, nosnippet' }).snippet.status, 'bad');
  assert.equal(run({}, { 'x-robots-tag': 'max-snippet:0' }).snippet.status, 'bad');
  assert.equal(run({ googlebot: 'max-snippet:20' }).snippet.status, 'warn');
  assert.equal(run({ nosnippetWords: 400 }).snippet.status, 'warn');
  assert.equal(run({ robots: 'max-snippet:-1' }).snippet.status, 'ok');
  assert.equal(run({ intro: null })['answer-first'].status, 'warn');
  assert.equal(run({ intro: { words: 140, text: 'x' } })['answer-first'].status, 'warn');
  const q = run({ questionAnswers: [{ q: 'Paljonko kurssi maksaa?', words: 0 }] }).questions;
  assert.equal(q.status, 'warn');
  assert.match(q.found, /Ilman tekstikappaletta/);
  assert.equal(run({ lists: 0, tables: 0 }).structure.status, 'warn');
  const schema = run({ invalidJsonLd: 1 }).schema;
  assert.equal(schema.status, 'warn');
  assert.match(schema.result, /virheellinen JSON-LD/);
  // Vanhat raportit ilman uusia kenttiä eivät kaadu.
  const old = run({ intro: undefined, questionAnswers: undefined, lists: undefined });
  assert.equal(old['answer-first'], undefined);
  assert.equal(old.questions.status, 'ok');
});

test('heikko sivu: noindex, JS-sisältö ja estetyt tekoälyrobotit', () => {
  const dom = {
    ...baseDom, title: '', description: null, robots: 'noindex, follow', viewport: null, canonical: null, lang: '',
    headings: [{ level: 2, text: 'A' }, { level: 4, text: 'B' }],
    images: { total: 4, missingAlt: 3, decorative: 0, missingSamples: ['a.jpg'] },
    links: { internal: 3, external: 0, generic: 2, emptyText: 0, genericSamples: ['Lue lisää'] },
    schemaTypes: [], og: {}, hasTel: false, hasEmail: false, author: null, dated: false,
  };
  const r = evaluateSeo({
    dom, url: 'http://esimerkki.fi/', rawHtml: '<div id="app"></div>',
    robots: { status: 200, text: 'User-agent: OAI-SearchBot\nUser-agent: PerplexityBot\nUser-agent: Claude-SearchBot\nDisallow: /\n' },
  });
  const st = Object.fromEntries(r.checks.map((c) => [c.id, c.status]));
  assert.equal(st.title, 'bad');
  assert.equal(st.noindex, 'bad');
  assert.equal(st.h1, 'bad');
  assert.equal(st.headings, 'warn');
  assert.equal(st.alt, 'bad');
  assert.equal(st.https, 'bad');
  assert.equal(st.viewport, 'bad');
  assert.equal(st.ssr, 'bad');
  assert.equal(st['ai-bots'], 'bad');
  assert.equal(st.robots, 'ok', 'Google ja Bing sallittu');
  assert.equal(st.links, 'warn');
  assert.ok(r.score < 40, String(r.score));
  assert.equal(r.checks[0].status, 'bad', 'vakavimmat ensin');
});

test('vertailu kertoo muuttuneet SEO-tarkistukset', () => {
  const mk = (seo) => ({ contrast: { pairs: [], failingPairs: 0, failingElements: 0, totalElements: 1 }, colorBlindness: {}, links: [], readability: { empty: true }, seo });
  const a = evaluateSeo({ dom: baseDom, url: 'https://esimerkki.fi/kurssit', rawHtml: `<p>${words(600)}</p>`, robots: { status: 404 } });
  const b = evaluateSeo({ dom: { ...baseDom, description: null }, url: 'https://esimerkki.fi/kurssit', rawHtml: `<p>${words(600)}</p>`, robots: { status: 404 } });
  const cmp = compareReports(mk(a), mk(b), { id: 'x', checkedAt: new Date().toISOString() });
  assert.ok(cmp.seoScore > 0);
  assert.deepEqual(cmp.seoChanges.map((c) => [c.id, c.better]), [['description', true]]);
  const old = compareReports(mk(a), mk(undefined), { id: 'x', checkedAt: new Date().toISOString() });
  assert.equal(old.seoScore, null);
  assert.deepEqual(old.seoChanges, []);
});

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

test('selaimessa rakentuva sivu ja robots.txt tunnistetaan', async (t) => {
  const spa = `<!doctype html><html lang="fi"><head><title>Sovellus</title></head><body><div id="root"></div>
<script>document.getElementById('root').innerHTML = '<h1>Tervetuloa</h1><p>' + Array.from({length: 200}, (_, i) => 'sana' + i).join(' ') + '</p>';</script></body></html>`;
  const server = http.createServer((req, res) => {
    if (req.url === '/robots.txt') {
      res.writeHead(301, { Location: '/robots2.txt' });
      return res.end();
    }
    if (req.url === '/robots2.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end('User-agent: *\nDisallow:\n\nUser-agent: Claude-SearchBot\nDisallow: /\n\nSitemap: http://127.0.0.1/sitemap.xml\n');
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex' });
    res.end(spa);
  });
  const port = await listen(server);
  t.after(async () => { server.close(); await closeBrowser(); });
  const r = await analyzeUrl(`http://127.0.0.1:${port}/`, { allowPrivate: true });
  assert.ok(r.seo, 'SEO-tulos mukana');
  const st = Object.fromEntries(r.seo.checks.map((c) => [c.id, c]));
  assert.equal(st.ssr.status, 'bad');
  assert.ok(r.seo.renderedWords >= 200);
  assert.equal(st.noindex.status, 'bad', 'X-Robots-Tag luetaan');
  assert.equal(st['ai-bots'].status, 'warn');
  assert.match(st['ai-bots'].found, /Claude-SearchBot/);
  assert.equal(st.sitemap.status, 'ok');
  assert.equal(st.h1.status, 'ok');
});

test('AEO-tiedot kerätään selaimessa', async (t) => {
  const para = (n) => Array.from({ length: n }, (_, i) => 'sana' + i).join(' ');
  const html = `<!doctype html><html lang="fi"><head><title>Perhokalastuskurssit Helsingissä aloittelijoille</title>
<script type="application/ld+json">{"@type": "Organization",}</script></head><body>
<header><nav><ul><li><a href="/a">A</a></li><li><a href="/b">B</a></li><li><a href="/c">C</a></li></ul></nav></header>
<main><h1>Perhokalastuskurssit</h1><div class="hero"><p>Järjestämme perhokalastuskursseja Helsingissä aloittelijoille ja kokeneille koko kesän ajan.</p></div>
<h2>Paljonko kurssi maksaa?</h2><p>Kurssi maksaa 120 euroa ja sisältää välineet sekä opetuksen.</p>
<h2>Mitä mukaan?</h2><h2>Ohjelma</h2><ol><li>Heittotekniikka</li><li>Perhot</li><li>Kalastus</li></ol>
<table><tr><th>Kurssi</th><th>Hinta</th></tr><tr><td>Perus</td><td>120 €</td></tr></table>
<p data-nosnippet>${para(300)}</p></main></body></html>`;
  const server = http.createServer((req, res) => {
    res.writeHead(req.url === '/' ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(req.url === '/' ? html : '');
  });
  const port = await listen(server);
  t.after(async () => { server.close(); await closeBrowser(); });
  const r = await analyzeUrl(`http://127.0.0.1:${port}/`, { allowPrivate: true });
  const st = Object.fromEntries(r.seo.checks.map((c) => [c.id, c]));
  assert.equal(st['answer-first'].status, 'ok');
  assert.match(st['answer-first'].found, /Järjestämme perhokalastuskursseja/);
  assert.equal(st.questions.status, 'ok', st.questions.found);
  assert.match(st.questions.found, /Ilman tekstikappaletta: ”Mitä mukaan\?”/);
  assert.match(st.structure.found, /1 vähintään kolmen kohdan listaa ja 1 taulukkoa/);
  assert.equal(st.snippet.status, 'warn', st.snippet.found);
  assert.match(st.schema.result, /virheellinen JSON-LD/);
  assert.equal(typeof r.seo.aeoScore, 'number');
});
