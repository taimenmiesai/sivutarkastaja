'use strict';

// Kerää sivulta hakukone- ja tekoälynäkyvyyden (SEO/GEO) tarkastukseen tarvittavat tiedot.
// Ajetaan tarkastettavan sivun sisällä (page.evaluate), joten funktio ei saa viitata
// mihinkään tämän tiedoston ulkopuolella.
function collectSeoData() {
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const meta = (sel) => {
    const el = document.querySelector(sel);
    return el ? clean(el.getAttribute('content')) : null;
  };

  const headings = [];
  for (const h of document.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
    const text = clean(h.innerText || h.textContent);
    if (!text) continue;
    headings.push({ level: Number(h.tagName[1]), text: text.slice(0, 150) });
    if (headings.length >= 150) break;
  }

  // Kuvat: puuttuva alt-määre on virhe, tyhjä alt="" tarkoittaa koristekuvaa.
  let imgTotal = 0;
  let imgMissing = 0;
  let imgDecorative = 0;
  const missingSamples = [];
  for (const img of document.querySelectorAll('img')) {
    const r = img.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue; // seurantapikselit yms.
    imgTotal++;
    if (!img.hasAttribute('alt')) {
      imgMissing++;
      if (missingSamples.length < 5) {
        const src = img.currentSrc || img.getAttribute('src') || '';
        missingSamples.push(src.split('?')[0].split('/').pop().slice(0, 80) || '(nimetön kuva)');
      }
    } else if (!clean(img.getAttribute('alt'))) {
      imgDecorative++;
    }
  }

  // Linkit: sisäiset, ulkoiset ja epämääräiset linkkitekstit.
  const host = location.hostname.replace(/^www\./, '');
  const generic = /^(lue lisää|lue lisaa|lisää|lisätietoja|tästä|täältä|klikkaa tästä|klikkaa|paina tästä|tutustu|katso|linkki|read more|more|click here|here|learn more)[.!…›»→ ]*$/i;
  let internal = 0;
  let external = 0;
  let genericCount = 0;
  let emptyText = 0;
  const genericSamples = [];
  for (const a of document.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href') || '';
    if (/^(#|javascript:|mailto:|tel:)/i.test(href)) continue;
    let u;
    try { u = new URL(href, location.href); } catch { continue; }
    if (u.hostname.replace(/^www\./, '') === host) internal++;
    else external++;
    const text = clean(a.innerText || a.textContent) || clean(a.getAttribute('aria-label'));
    const imgAlt = [...a.querySelectorAll('img[alt]')].map((i) => clean(i.getAttribute('alt'))).join(' ');
    if (!text && !imgAlt && !clean(a.getAttribute('title'))) emptyText++;
    else if (text && generic.test(text) && !clean(a.getAttribute('aria-label'))) {
      genericCount++;
      if (genericSamples.length < 5 && !genericSamples.includes(text)) genericSamples.push(text.slice(0, 40));
    }
  }

  // Rakenteinen data (JSON-LD ja microdata).
  const schemaTypes = new Set();
  let sameAs = 0;
  let schemaAuthor = false;
  let schemaDate = false;
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    const t = node['@type'];
    if (t) (Array.isArray(t) ? t : [t]).forEach((x) => schemaTypes.add(String(x)));
    if (node.sameAs) sameAs += Array.isArray(node.sameAs) ? node.sameAs.length : 1;
    if (node.author) schemaAuthor = true;
    if (node.dateModified || node.datePublished) schemaDate = true;
    for (const k of Object.keys(node)) if (typeof node[k] === 'object') walk(node[k]);
  };
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    try { walk(JSON.parse(s.textContent)); } catch { /* virheellinen JSON-LD ohitetaan */ }
  }
  for (const el of document.querySelectorAll('[itemtype]')) {
    const t = (el.getAttribute('itemtype') || '').split('/').pop();
    if (t) schemaTypes.add(t);
  }

  const bodyText = clean(document.body ? document.body.innerText : '');
  const words = bodyText ? bodyText.split(' ').filter((w) => /[\p{L}\p{N}]/u.test(w)).length : 0;

  // Yhteystiedot tekstinä: puhelinnumero tai sähköposti näkyvässä tekstissä tai linkkinä.
  const hasTel = Boolean(document.querySelector('a[href^="tel:"]')) || /(\+358|\b0\d{1,3})[\s-]?\d{2,4}[\s-]?\d{2,4}[\s-]?\d{0,4}\b/.test(bodyText);
  const hasEmail = Boolean(document.querySelector('a[href^="mailto:"]')) || /[\w.+-]+@[\w-]+\.[\w.-]+/.test(bodyText);

  const author =
    meta('meta[name="author"]') ||
    (document.querySelector('[rel~="author"], [itemprop="author"], .author, .byline') ? 'merkintä' : null) ||
    (schemaAuthor ? 'schema' : null);
  const dated = Boolean(
    meta('meta[property="article:modified_time"]') ||
    meta('meta[property="article:published_time"]') ||
    document.querySelector('time[datetime]') ||
    schemaDate ||
    /\b(päivitetty|julkaistu|updated|published)\b/i.test(bodyText.slice(0, 5000))
  );

  const canonicalEl = document.querySelector('link[rel="canonical"]');
  return {
    title: clean(document.title),
    description: meta('meta[name="description"]'),
    robots: meta('meta[name="robots"]'),
    googlebot: meta('meta[name="googlebot"]'),
    viewport: meta('meta[name="viewport"]'),
    canonical: canonicalEl ? canonicalEl.href : null,
    lang: document.documentElement.getAttribute('lang') || '',
    og: {
      title: meta('meta[property="og:title"]'),
      description: meta('meta[property="og:description"]'),
      image: meta('meta[property="og:image"]'),
    },
    headings,
    images: { total: imgTotal, missingAlt: imgMissing, decorative: imgDecorative, missingSamples },
    links: { internal, external, generic: genericCount, emptyText, genericSamples },
    schemaTypes: [...schemaTypes].slice(0, 30),
    sameAs,
    words,
    hasTel,
    hasEmail,
    author: author ? String(author).slice(0, 80) : null,
    dated,
  };
}

module.exports = { collectSeoData };
