'use strict';

// Hakukoneoptimoinnin (SEO), tekoälynäkyvyyden (GEO) ja vastauskoneiden (AEO) perustarkastus.
// Rajat ja perustelut pohjautuvat projektin SEO & GEO -muistiinpanoihin.

// Tekoälyjen hakurobotit: näiden estäminen pudottaa sivun tekoälyvastausten lähteistä.
const AI_SEARCH_BOTS = [
  { agent: 'OAI-SearchBot', service: 'ChatGPT-haku' },
  { agent: 'ChatGPT-User', service: 'ChatGPT (käyttäjän pyytämä haku)' },
  { agent: 'PerplexityBot', service: 'Perplexity' },
  { agent: 'Perplexity-User', service: 'Perplexity (käyttäjän pyytämä haku)' },
  { agent: 'Claude-SearchBot', service: 'Claude-haku' },
  { agent: 'Claude-User', service: 'Claude (käyttäjän pyytämä haku)' },
];
const SEARCH_ENGINE_BOTS = [
  { agent: 'Googlebot', service: 'Google, AI Overview ja Gemini' },
  { agent: 'Bingbot', service: 'Bing ja Copilot (ChatGPT käyttää myös Bingiä)' },
];
// Koulutusrobotit ovat sivuston oma valinta, eivätkä ne vaikuta hakuun.
const AI_TRAINING_BOTS = ['GPTBot', 'ClaudeBot', 'Google-Extended', 'CCBot'];

/** Jäsentää robots.txt-tiedoston ryhmiksi. */
function parseRobots(text) {
  const groups = [];
  const sitemaps = [];
  let current = null;
  let lastWasAgent = false;
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.replace(/#.*/, '').trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if (key === 'allow' || key === 'disallow') {
      if (current) current.rules.push({ allow: key === 'allow', path: value });
      lastWasAgent = false;
    } else if (key === 'sitemap') {
      if (value) sitemaps.push(value);
    } else {
      lastWasAgent = false;
    }
  }
  return { groups, sitemaps };
}

function ruleMatches(rulePath, path) {
  if (!rulePath) return false;
  const anchored = rulePath.endsWith('$');
  const pattern = (anchored ? rulePath.slice(0, -1) : rulePath)
    .split('*')
    .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp('^' + pattern + (anchored ? '$' : '')).test(path);
}

/** Saako robotti hakea polun? Noudattaa RFC 9309:ää: pisin osuma voittaa, Allow tasatilanteessa. */
function robotsAllows(parsed, agent, path = '/') {
  const a = agent.toLowerCase();
  let groups = parsed.groups.filter((g) => g.agents.includes(a));
  if (!groups.length) groups = parsed.groups.filter((g) => g.agents.includes('*'));
  const rules = groups.flatMap((g) => g.rules);
  let best = null;
  for (const r of rules) {
    if (!ruleMatches(r.path, path)) continue;
    const len = r.path.length;
    if (!best || len > best.len || (len === best.len && r.allow)) best = { len, allow: r.allow };
  }
  return best ? best.allow : true;
}

/** Laskee palvelimen lähettämän HTML:n näkyvän tekstin sanamäärän (ilman JavaScriptiä). */
function rawHtmlWordCount(html) {
  const text = String(html || '')
    .slice(0, 3_000_000)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg|head)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&[a-z]+;|&#\d+;/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text ? text.split(' ').filter((w) => /[\p{L}\p{N}]/u.test(w)).length : 0;
}

const esc = (s) => String(s == null ? '' : s);
const quote = (s, n = 90) => {
  const t = esc(s);
  return '”' + (t.length > n ? t.slice(0, n - 1) + '…' : t) + '”';
};

/**
 * Arvioi SEO- ja GEO-perusasiat.
 * @param {object} input
 * @param {object} input.dom collectSeoData-funktion tulos
 * @param {string} input.url tarkastettu (lopullinen) osoite
 * @param {string|null} input.rawHtml palvelimen lähettämä HTML
 * @param {object} [input.headers] pääsivun vastausotsakkeet (pienillä kirjaimilla)
 * @param {{status:number|null, text?:string}|null} input.robots robots.txt-haun tulos
 */
function evaluateSeo({ dom, url, rawHtml, headers = {}, robots }) {
  const u = new URL(url);
  const checks = [];
  const add = (c) => checks.push({ weight: 1, ...c });

  // --- SEO: perusteet ---
  const title = dom.title || '';
  if (!title) {
    add({ id: 'title', group: 'seo', status: 'bad', weight: 3, label: 'Sivun otsikko (title)',
      result: 'Sivulta puuttuu title-otsikko.',
      found: 'Sivun HTML-koodista ei löytynyt title-elementtiä tai se on tyhjä.',
      why: 'Title on hakutuloksen sininen otsikko ja tärkein yksittäinen kertoja siitä, mistä sivu kertoo. Ilman sitä hakukone keksii otsikon itse.',
      fix: 'Kirjoita jokaiselle sivulle oma, noin 50–60 merkin otsikko, jonka alussa on tärkein hakusana.' });
  } else if (title.length < 30 || title.length > 60) {
    const short = title.length < 30;
    add({ id: 'title', group: 'seo', status: 'warn', weight: 3, label: 'Sivun otsikko (title)',
      result: `Otsikko on ${short ? 'lyhyt' : 'pitkä'} (${title.length} merkkiä).`,
      found: `Otsikko on ${quote(title)}, ${title.length} merkkiä. Suositus on noin 50–60 merkkiä.`,
      why: short
        ? 'Lyhyestä otsikosta jää usein pois hakusana tai tarkennus (esim. paikkakunta tai palvelu), jolla asiakas hakee.'
        : 'Hakukone katkaisee pitkän otsikon hakutuloksessa, jolloin loppuosa ei näy hakijalle.',
      fix: 'Muotoile otsikko noin 50–60 merkkiin ja aloita se tärkeimmällä hakusanalla.' });
  } else {
    add({ id: 'title', group: 'seo', status: 'ok', weight: 3, label: 'Sivun otsikko (title)',
      result: `Otsikko on sopivan mittainen (${title.length} merkkiä).`,
      found: `Otsikko on ${quote(title)}.`,
      why: 'Title on hakutuloksen otsikko. Tarkista vielä, että tärkein hakusana on otsikon alussa ja ettei samaa otsikkoa käytetä muilla sivuilla.' });
  }

  const desc = dom.description || '';
  if (!desc) {
    add({ id: 'description', group: 'seo', status: 'warn', weight: 2, label: 'Metakuvaus',
      result: 'Metakuvaus puuttuu.',
      found: 'Sivulla ei ole meta name="description" -kuvausta.',
      why: 'Metakuvaus ei vaikuta sijoitukseen, mutta se näkyy usein hakutuloksen tekstinä ja vaikuttaa siihen, klikkaako hakija sivulle.',
      fix: 'Kirjoita noin 150–160 merkin kuvaus, joka kertoo, mitä sivulta saa ja kenelle.' });
  } else if (desc.length < 70 || desc.length > 160) {
    add({ id: 'description', group: 'seo', status: 'warn', weight: 2, label: 'Metakuvaus',
      result: `Metakuvaus on ${desc.length < 70 ? 'lyhyt' : 'pitkä'} (${desc.length} merkkiä).`,
      found: `Kuvaus on ${quote(desc, 170)}. Suositus on noin 150–160 merkkiä.`,
      why: desc.length < 70
        ? 'Lyhyt kuvaus jättää hakutulokseen tyhjää tilaa, jonka hakukone voi täyttää sattumanvaraisella tekstillä sivulta.'
        : 'Hakukone katkaisee pitkän kuvauksen, joten loppuosa ei näy hakijalle.',
      fix: 'Muotoile kuvaus noin 150–160 merkkiin.' });
  } else {
    add({ id: 'description', group: 'seo', status: 'ok', weight: 2, label: 'Metakuvaus',
      result: `Metakuvaus on sopivan mittainen (${desc.length} merkkiä).`,
      found: `Kuvaus on ${quote(desc, 170)}.`,
      why: 'Metakuvaus vaikuttaa siihen, klikkaako hakija sivulle.' });
  }

  const h1s = dom.headings.filter((h) => h.level === 1);
  if (h1s.length === 0) {
    add({ id: 'h1', group: 'seo', status: 'bad', weight: 2, label: 'Pääotsikko (H1)',
      result: 'Sivulta puuttuu H1-pääotsikko.',
      found: 'Sivulla ei ole yhtään h1-elementtiä.',
      why: 'H1 kertoo hakukoneelle, tekoälylle ja ruudunlukijan käyttäjälle, mistä sivu kertoo.',
      fix: 'Lisää sivun alkuun yksi H1-otsikko, joka kuvaa sivun aiheen.' });
  } else if (h1s.length > 1) {
    add({ id: 'h1', group: 'seo', status: 'warn', weight: 2, label: 'Pääotsikko (H1)',
      result: `Sivulla on ${h1s.length} H1-otsikkoa.`,
      found: `H1-otsikot: ${h1s.slice(0, 4).map((h) => quote(h.text, 60)).join(', ')}.`,
      why: 'Useampi pääotsikko tekee epäselväksi, mikä on sivun varsinainen aihe.',
      fix: 'Jätä yksi H1 ja muuta muut H2- tai H3-väliotsikoiksi.' });
  } else {
    add({ id: 'h1', group: 'seo', status: 'ok', weight: 2, label: 'Pääotsikko (H1)',
      result: 'Sivulla on yksi H1-otsikko.',
      found: `H1 on ${quote(h1s[0].text)}.`,
      why: 'Selkeä pääotsikko kertoo sivun aiheen.' });
  }

  // Otsikkotasojen hyppäykset (esim. H2 -> H4).
  const skips = [];
  for (let i = 1; i < dom.headings.length; i++) {
    const prev = dom.headings[i - 1].level;
    const cur = dom.headings[i].level;
    if (cur > prev + 1) skips.push(`H${prev} → H${cur} (${quote(dom.headings[i].text, 50)})`);
  }
  const subheads = dom.headings.filter((h) => h.level === 2 || h.level === 3).length;
  if (dom.words > 400 && subheads === 0) {
    add({ id: 'headings', group: 'seo', status: 'warn', label: 'Väliotsikot',
      result: 'Pitkässä tekstissä ei ole väliotsikoita.',
      found: `Sivulla on noin ${dom.words} sanaa, mutta ei yhtään H2- tai H3-otsikkoa.`,
      why: 'Väliotsikot jäsentävät sisällön hakukoneelle ja tekoälylle, joka poimii vastauksiin yksittäisiä osioita.',
      fix: 'Jaa teksti osioihin H2- ja H3-väliotsikoilla.' });
  } else if (skips.length) {
    add({ id: 'headings', group: 'seo', status: 'warn', label: 'Väliotsikot',
      result: `Otsikkotasoja hypätään yli ${skips.length} kohdassa.`,
      found: `Hyppäykset: ${skips.slice(0, 4).join('; ')}${skips.length > 4 ? ' …' : ''}.`,
      why: 'Looginen H1–H3-rakenne kertoo, mitkä osiot kuuluvat yhteen. Hypyt sekoittavat rakennetta hakukoneille ja ruudunlukijoille.',
      fix: 'Käytä otsikkotasoja järjestyksessä: H1, sen alla H2 ja niiden alla H3.' });
  } else {
    add({ id: 'headings', group: 'seo', status: 'ok', label: 'Väliotsikot',
      result: `Otsikkorakenne on looginen (${dom.headings.length} otsikkoa).`,
      found: `Sivulla on ${subheads} H2- tai H3-väliotsikkoa, eikä otsikkotasoja hypätä yli.`,
      why: 'Looginen rakenne auttaa hakukoneita ja tekoälyä ymmärtämään sisällön.' });
  }

  const img = dom.images;
  if (img.total > 0) {
    const share = img.missingAlt / img.total;
    add({ id: 'alt', group: 'seo', status: img.missingAlt === 0 ? 'ok' : share > 0.3 ? 'bad' : 'warn', label: 'Kuvien alt-tekstit',
      result: img.missingAlt === 0
        ? `Kaikilla ${img.total} kuvalla on alt-määre.`
        : `${img.missingAlt} kuvalta ${img.total}:stä puuttuu alt-teksti.`,
      found: img.missingAlt === 0
        ? `Kuvia ${img.total}, joista ${img.decorative} on merkitty koristekuviksi (alt="").`
        : `Ilman alt-määrettä: ${img.missingSamples.join(', ')}${img.missingAlt > img.missingSamples.length ? ' …' : ''}.`,
      why: 'Alt-teksti kertoo hakukoneelle ja näkövammaiselle käyttäjälle, mitä kuvassa on. Kirjoita se ihmiselle, älä hakusanalistaksi.',
      fix: img.missingAlt ? 'Lisää jokaiseen sisältökuvaan kuvaava alt-teksti ja koristekuviin tyhjä alt="".' : undefined });
  }

  const robotsMeta = `${dom.robots || ''} ${dom.googlebot || ''} ${headers['x-robots-tag'] || ''}`.toLowerCase();
  if (/noindex|\bnone\b/.test(robotsMeta)) {
    add({ id: 'noindex', group: 'seo', status: 'bad', weight: 4, label: 'Indeksointi',
      result: 'Sivu on estetty hakukoneilta (noindex).',
      found: `Sivulla on indeksoinnin estävä merkintä: ${quote(robotsMeta.trim(), 120)}.`,
      why: 'Noindex-merkitty sivu ei näy Googlessa eikä tekoälyjen hakutuloksissa. Unohtunut testiympäristön esto on yleinen virhe sivustouudistuksessa.',
      fix: 'Poista noindex, jos sivun halutaan näkyvän hauissa.' });
  } else {
    add({ id: 'noindex', group: 'seo', status: 'ok', weight: 4, label: 'Indeksointi',
      result: 'Sivua ei ole estetty hakukoneilta.',
      found: 'Sivulla ei ole noindex-merkintää meta-tageissa eikä X-Robots-Tag-otsakkeessa.',
      why: 'Sivu voi näkyä hakutuloksissa.' });
  }

  if (!dom.canonical) {
    add({ id: 'canonical', group: 'seo', status: 'warn', label: 'Kanoninen osoite (canonical)',
      result: 'Canonical-merkintä puuttuu.',
      found: 'Sivulla ei ole link rel="canonical" -merkintää.',
      why: 'Sama sisältö voi löytyä monesta osoitteesta (www vai ilman, parametrit). Canonical kertoo, mikä niistä on pääversio, jottei sivu kilpaile itsensä kanssa.',
      fix: 'Lisää sivulle canonical, joka osoittaa sivun omaan pääosoitteeseen.' });
  } else {
    let same = false;
    try {
      const c = new URL(dom.canonical);
      const norm = (x) => x.hostname.replace(/^www\./, '') + x.pathname.replace(/\/+$/, '');
      same = norm(c) === norm(u);
    } catch { /* virheellinen osoite */ }
    add({ id: 'canonical', group: 'seo', status: same ? 'ok' : 'warn', label: 'Kanoninen osoite (canonical)',
      result: same ? 'Canonical osoittaa sivuun itseensä.' : 'Canonical osoittaa toiseen osoitteeseen.',
      found: `Canonical: ${dom.canonical}`,
      why: same
        ? 'Hakukone tietää, mikä osoite on sivun pääversio.'
        : 'Hakukone näyttää hakutuloksissa canonicalin osoitteen tämän sivun sijaan. Tämä on oikein vain, jos sivu on kopio toisesta.',
      fix: same ? undefined : 'Tarkista, onko ohjaus tarkoituksellinen.' });
  }

  add({ id: 'https', group: 'seo', status: u.protocol === 'https:' ? 'ok' : 'bad', weight: 2, label: 'Suojattu yhteys (HTTPS)',
    result: u.protocol === 'https:' ? 'Sivu käyttää HTTPS-yhteyttä.' : 'Sivu ei käytä HTTPS-yhteyttä.',
    found: `Tarkastettu osoite: ${u.href}`,
    why: 'HTTPS on hakukoneiden perusvaatimus, ja selaimet varoittavat suojaamattomista sivuista.',
    fix: u.protocol === 'https:' ? undefined : 'Ota HTTPS käyttöön ja ohjaa http-osoitteet pysyvästi (301) https-osoitteisiin.' });

  add({ id: 'viewport', group: 'seo', status: dom.viewport ? 'ok' : 'bad', weight: 2, label: 'Mobiilinäkymä',
    result: dom.viewport ? 'Sivulla on mobiilinäkymän viewport-asetus.' : 'Viewport-asetus puuttuu.',
    found: dom.viewport ? `Viewport: ${quote(dom.viewport)}.` : 'Sivulla ei ole meta name="viewport" -asetusta.',
    why: 'Google arvioi sivut ensisijaisesti mobiiliversion perusteella. Ilman viewport-asetusta sivu näkyy puhelimessa pienennettynä.',
    fix: dom.viewport ? undefined : 'Lisää head-osioon <meta name="viewport" content="width=device-width, initial-scale=1">.' });

  add({ id: 'lang', group: 'seo', status: dom.lang ? 'ok' : 'warn', label: 'Sivun kieli',
    result: dom.lang ? `Sivun kieleksi on merkitty ${dom.lang}.` : 'Sivun kieltä ei ole merkitty.',
    found: dom.lang ? `html-elementin lang-määre on "${dom.lang}".` : 'html-elementistä puuttuu lang-määre.',
    why: 'Kielimerkintä auttaa hakukoneita näyttämään sivun oikean kielisille hakijoille. Tekoälyjen hauista valtaosa tehdään suomeksi, joten suomenkielinen sisältö ratkaisee.',
    fix: dom.lang ? undefined : 'Lisää html-elementtiin esimerkiksi lang="fi".' });

  const L = dom.links;
  if (L.internal === 0) {
    add({ id: 'links', group: 'seo', status: 'warn', label: 'Sisäiset linkit',
      result: 'Sivulta ei löytynyt linkkejä sivuston muille sivuille.',
      found: `Sisäisiä linkkejä 0, ulkoisia ${L.external}.`,
      why: 'Sisäiset linkit auttavat hakukonetta löytämään sivuston muut sivut. Tärkeät sivut kannattaa pitää enintään kolmen klikkauksen päässä.',
      fix: 'Linkitä sivulta aiheeseen liittyviin muihin sivuihin kuvaavilla linkkiteksteillä.' });
  } else if (L.generic > 0 || L.emptyText > 0) {
    const parts = [];
    if (L.generic) parts.push(`${L.generic} epämääräistä linkkitekstiä (${L.genericSamples.map((s) => quote(s, 30)).join(', ')})`);
    if (L.emptyText) parts.push(`${L.emptyText} linkkiä ilman tekstiä`);
    add({ id: 'links', group: 'seo', status: 'warn', label: 'Sisäiset linkit',
      result: 'Osa linkkiteksteistä ei kerro, mihin linkki vie.',
      found: `Sisäisiä linkkejä ${L.internal}, ulkoisia ${L.external}. Löytyi ${parts.join(' ja ')}.`,
      why: 'Hakukone päättelee linkkitekstistä, mistä kohdesivu kertoo. Teksti ”Lue lisää” ei kerro mitään hakukoneelle eikä ruudunlukijan käyttäjälle.',
      fix: 'Kirjoita linkkiteksteiksi kohteen aihe, esimerkiksi ”Lue lisää perhokalastusvälineistä”.' });
  } else {
    add({ id: 'links', group: 'seo', status: 'ok', label: 'Sisäiset linkit',
      result: `Sivulla on ${L.internal} sisäistä linkkiä, ja linkkitekstit ovat kuvaavia.`,
      found: `Sisäisiä linkkejä ${L.internal}, ulkoisia ${L.external}.`,
      why: 'Kuvaavat sisäiset linkit auttavat hakukonetta ymmärtämään sivuston rakenteen.' });
  }

  add({ id: 'content', group: 'seo', status: dom.words >= 250 ? 'ok' : dom.words >= 100 ? 'warn' : 'bad', label: 'Sisällön määrä',
    result: `Sivulla on noin ${dom.words} sanaa tekstiä.`,
    found: `Näkyvää tekstiä on noin ${dom.words} sanaa (valikot mukaan lukien).`,
    why: dom.words >= 250
      ? 'Tekstiä on riittävästi aiheen käsittelyyn. Pituus ei itsessään ole sijoitustekijä: parempi, ei pidempi.'
      : 'Hyvin vähällä tekstillä sivu ei pysty vastaamaan hakijan kysymykseen, eikä hakukoneella tai tekoälyllä ole juuri mitään lainattavaa.',
    fix: dom.words >= 250 ? undefined : 'Vertaa sivua hakutulosten kolmeen kärkisivuun: mihin kysymyksiin ne vastaavat, joihin sinun sivusi ei vastaa?' });

  // --- robots.txt ja robotit ---
  const path = u.pathname + u.search;
  let parsedRobots = null;
  if (robots && robots.status && robots.status >= 200 && robots.status < 300 && typeof robots.text === 'string') {
    parsedRobots = parseRobots(robots.text);
  }
  const blockedEngines = parsedRobots ? SEARCH_ENGINE_BOTS.filter((b) => !robotsAllows(parsedRobots, b.agent, path)) : [];
  const robotsBlockedAll = robots && (robots.status === 401 || robots.status === 403);
  add({ id: 'robots', group: 'seo', status: blockedEngines.length ? 'bad' : 'ok', weight: 3, label: 'Hakukonerobotit (robots.txt)',
    result: blockedEngines.length
      ? `robots.txt estää ${blockedEngines.map((b) => b.agent).join(' ja ')} -robotin.`
      : parsedRobots ? 'robots.txt sallii Googlen ja Bingin robotit.' : 'robots.txt-tiedostoa ei ole, joten robotteja ei rajoiteta.',
    found: parsedRobots
      ? `Tiedostosta ${u.origin}/robots.txt tarkistettiin, saako robotti hakea polun ${path}.${blockedEngines.length ? ` Estetyt: ${blockedEngines.map((b) => `${b.agent} (${b.service})`).join(', ')}.` : ''}`
      : robots && robots.status
        ? `Osoite ${u.origin}/robots.txt vastasi koodilla ${robots.status}.`
        : 'robots.txt-tiedostoa ei saatu haettua.',
    why: 'Googlen ja Bingin hakemistoista hakevat myös Google AI Overview, Gemini, Copilot ja osin ChatGPT. Estetty sivu ei näy niissä.',
    fix: blockedEngines.length ? 'Poista Disallow-sääntö, jos sivun halutaan näkyvän hauissa.' : undefined });

  const sitemaps = parsedRobots ? parsedRobots.sitemaps : [];
  add({ id: 'sitemap', group: 'seo', status: sitemaps.length ? 'ok' : 'warn', weight: 0.5, label: 'Sivustokartta (sitemap)',
    result: sitemaps.length ? 'robots.txt kertoo sivustokartan osoitteen.' : 'robots.txt ei kerro sivustokartan osoitetta.',
    found: sitemaps.length ? `Sitemap: ${sitemaps.slice(0, 3).join(', ')}` : 'robots.txt-tiedostosta ei löytynyt Sitemap-riviä.',
    why: 'Sivustokartta auttaa hakukoneita löytämään kaikki sivut. Lähetä se myös Google Search Consoleen ja Bing Webmaster Toolsiin.',
    fix: sitemaps.length ? undefined : 'Lisää robots.txt-tiedostoon rivi Sitemap: https://oma-sivusto.fi/sitemap.xml ja lähetä kartta Search Consoleen.' });

  // --- GEO: tekoälynäkyvyys ---
  const rawWords = rawHtml == null ? null : rawHtmlWordCount(rawHtml);
  if (rawWords != null && dom.words >= 50) {
    const share = rawWords / dom.words;
    const status = share >= 0.6 ? 'ok' : share >= 0.25 ? 'warn' : 'bad';
    add({ id: 'ssr', group: 'geo', status, weight: 4, label: 'Sisältö näkyy ilman JavaScriptiä',
      result: status === 'ok'
        ? 'Sivun teksti löytyy suoraan HTML-koodista.'
        : status === 'warn'
          ? 'Osa tekstistä syntyy vasta selaimessa JavaScriptillä.'
          : 'Lähes kaikki teksti syntyy vasta selaimessa JavaScriptillä.',
      found: `Palvelimen lähettämässä HTML:ssä on noin ${rawWords} sanaa, valmiiksi piirretyllä sivulla noin ${dom.words} sanaa (${Math.min(100, Math.round(share * 100))} %).`,
      why: 'Testatut tekoälytyökalut eivät suorittaneet JavaScriptiä. Jos sisältö syntyy vasta selaimessa, tekoäly ei näe sitä, eikä voi lainata tai suositella sivua. Myös hakukoneilla sivun käsittely hidastuu.',
      fix: status === 'ok' ? undefined : 'Tarkista selaimen ”Näytä sivun lähdekoodi” -näkymästä, löytyykö leipäteksti. Suosi palvelinpuolen renderöintiä (SSR) tai staattista sivua (esim. Next.js, Astro).' });
  }

  if (parsedRobots) {
    const blockedAi = AI_SEARCH_BOTS.filter((b) => !robotsAllows(parsedRobots, b.agent, path));
    const blockedTraining = AI_TRAINING_BOTS.filter((b) => !robotsAllows(parsedRobots, b, path));
    add({ id: 'ai-bots', group: 'geo', status: blockedAi.length === 0 ? 'ok' : blockedAi.length >= 3 ? 'bad' : 'warn', weight: 3, label: 'Tekoälyjen hakurobotit',
      result: blockedAi.length === 0
        ? 'robots.txt sallii tekoälyjen hakurobotit.'
        : `robots.txt estää ${blockedAi.length} tekoälyn hakurobottia.`,
      found: (blockedAi.length
        ? `Estetyt hakurobotit: ${blockedAi.map((b) => `${b.agent} (${b.service})`).join(', ')}.`
        : `Sallitut: ${AI_SEARCH_BOTS.map((b) => b.agent).join(', ')}.`) +
        (blockedTraining.length ? ` Koulutusrobotit estetty: ${blockedTraining.join(', ')} (tämä on sivuston oma valinta eikä vaikuta hakuun).` : ''),
      why: 'ChatGPT, Perplexity ja Claude hakevat lähteensä omilla hakuroboteillaan kysymyshetkellä. Estetty sivu ei voi päätyä niiden vastauksiin. Huom. GPTBot ja ClaudeBot ovat koulutusrobotteja: niiden salliminen ei tuo näkyvyyttä hakuun.',
      fix: blockedAi.length ? 'Salli robots.txt-tiedostossa ainakin OAI-SearchBot, ChatGPT-User, PerplexityBot ja Claude-SearchBot.' : undefined });
  } else if (robotsBlockedAll) {
    add({ id: 'ai-bots', group: 'geo', status: 'warn', weight: 3, label: 'Tekoälyjen hakurobotit',
      result: 'robots.txt-tiedostoa ei päästy lukemaan.',
      found: `Osoite ${u.origin}/robots.txt vastasi koodilla ${robots.status}.`,
      why: 'Palomuuri tai CDN (esim. Cloudflare) voi estää robotit jo ennen robots.txt-tiedostoa. Cloudflare on estänyt tekoälyrobotit oletuksena heinäkuusta 2025 alkaen.',
      fix: 'Tarkista CDN:n ja palomuurin robottiasetukset.' });
  }

  const hasContact = dom.hasTel || dom.hasEmail;
  add({ id: 'facts', group: 'geo', status: hasContact ? 'ok' : 'warn', label: 'Yhteystiedot tekstinä',
    result: hasContact ? 'Sivulta löytyy yhteystietoja tekstinä.' : 'Sivulta ei löytynyt puhelinnumeroa tai sähköpostia tekstinä.',
    found: hasContact
      ? `Löytyi: ${[dom.hasTel && 'puhelinnumero', dom.hasEmail && 'sähköposti'].filter(Boolean).join(' ja ')}.`
      : 'Näkyvästä tekstistä tai tel:- ja mailto:-linkeistä ei löytynyt yhteystietoja.',
    why: 'Tekoäly lainaa vain sitä, minkä se lukee tekstinä. Hinnat, palvelut ja yhteystiedot kannattaa kirjoittaa sivulle tekstinä, ei kuvina tai PDF-tiedostoina.',
    fix: hasContact ? undefined : 'Lisää yhteystiedot sivun alaosaan tekstinä. Jos kyseessä on artikkeli, riittää, että ne löytyvät yhteystietosivulta.' });

  const eeat = Boolean(dom.author) + Boolean(dom.dated);
  add({ id: 'eeat', group: 'geo', status: eeat === 2 ? 'ok' : eeat === 1 ? 'warn' : 'warn', weight: 0.5, label: 'Kirjoittaja ja päivityspäivä',
    result: eeat === 2 ? 'Sivulla on kirjoittaja ja päiväys.' : eeat === 1 ? `Sivulta puuttuu ${dom.author ? 'päiväys' : 'kirjoittaja'}.` : 'Sivulta ei löytynyt kirjoittajaa eikä päiväystä.',
    found: `Kirjoittaja: ${dom.author ? 'löytyi' : 'ei löytynyt'}. Julkaisu- tai päivityspäivä: ${dom.dated ? 'löytyi' : 'ei löytynyt'}.`,
    why: 'Näkyvä kirjoittaja, oma kokemus ja päivityspäivä lisäävät luotettavuutta (E-E-A-T), jota sekä Google että tekoälyt painottavat. Tärkeimmät sivut kannattaa päivittää vähintään kerran vuodessa.',
    fix: eeat === 2 ? undefined : 'Lisää artikkeleihin ja oppaisiin kirjoittajan nimi ja päivityspäivä. Palvelusivuilla riittää usein Tietoa meistä -sivu, jossa asiantuntijat esitellään nimillä.' });

  const badJsonLd = dom.invalidJsonLd || 0;
  const entity = dom.schemaTypes.filter((t) => /Organization|LocalBusiness|Person|Store|Corporation|Restaurant|ProfessionalService/i.test(t));
  add({ id: 'schema', group: 'geo', status: dom.schemaTypes.length && !badJsonLd ? 'ok' : 'warn', weight: 0.5, label: 'Rakenteinen data (schema.org)',
    result: badJsonLd
      ? `Sivulla on ${badJsonLd} virheellinen JSON-LD-lohko, jota hakukoneet eivät pysty lukemaan.`
      : dom.schemaTypes.length ? `Sivulla on rakenteista dataa (${dom.schemaTypes.slice(0, 5).join(', ')}).` : 'Sivulla ei ole rakenteista dataa.',
    found: (badJsonLd ? `${badJsonLd} script type="application/ld+json" -lohkon sisältö ei ole kelvollista JSONia. ` : '') + (dom.schemaTypes.length
      ? `Tyypit: ${dom.schemaTypes.join(', ')}.${entity.length ? ` Yritys- tai henkilötiedot: ${entity.join(', ')}${dom.sameAs ? `, sameAs-linkkejä ${dom.sameAs}` : ''}.` : ''}`
      : 'Sivulta ei löytynyt toimivia JSON-LD- tai microdata-merkintöjä.'),
    why: 'Organization-, LocalBusiness- ja Person-merkinnät sekä sameAs-linkit tukevat yhtenäistä yrityskuvaa. Suoraa vaikutusta tekoälynäkyvyyteen ei ole osoitettu, joten tieto pitää aina olla myös tekstinä.',
    fix: badJsonLd
      ? 'Korjaa JSON-LD-lohkon syntaksivirhe (usein ylimääräinen pilkku tai lainausmerkki) ja testaa sivu Googlen Rich Results Test -työkalulla.'
      : dom.schemaTypes.length ? undefined : 'Lisää ainakin etusivulle Organization- tai LocalBusiness-merkintä, jossa on nimi, osoite, puhelin ja sameAs-linkit (LinkedIn, hakemistot).' });

  const ogOk = Boolean(dom.og.title && dom.og.image);
  add({ id: 'og', group: 'geo', status: ogOk ? 'ok' : 'warn', weight: 0.5, label: 'Jakokuva ja -otsikko (Open Graph)',
    result: ogOk ? 'Sivulla on Open Graph -otsikko ja -kuva.' : 'Open Graph -tiedot ovat puutteelliset.',
    found: `og:title ${dom.og.title ? 'löytyi' : 'puuttuu'}, og:description ${dom.og.description ? 'löytyi' : 'puuttuu'}, og:image ${dom.og.image ? 'löytyi' : 'puuttuu'}.`,
    why: 'Open Graph määrää, miltä linkki näyttää somessa ja viestisovelluksissa. Jaot tuovat mainintoja, joihin tekoäly luottaa.',
    fix: ogOk ? undefined : 'Lisää og:title-, og:description- ja og:image-merkinnät.' });


  // --- AEO: vastauskoneet (Google AI Overview, ChatGPT, Perplexity, Copilot) ---
  const snippetMeta = `${dom.robots || ''} ${dom.googlebot || ''} ${headers['x-robots-tag'] || ''}`.toLowerCase();
  const maxSnippetMatch = snippetMeta.match(/max-snippet\s*:\s*(-?\d+)/);
  const maxSnippet = maxSnippetMatch ? Number(maxSnippetMatch[1]) : null;
  const nosnippetShare = dom.words ? (dom.nosnippetWords || 0) / dom.words : 0;
  const noSnippet = /\bnosnippet\b/.test(snippetMeta) || maxSnippet === 0;
  const snippetStatus = noSnippet ? 'bad' : (maxSnippet != null && maxSnippet > 0 && maxSnippet < 50) || nosnippetShare > 0.5 ? 'warn' : 'ok';
  add({ id: 'snippet', group: 'aeo', status: snippetStatus, weight: 3, label: 'Lainattavuus (snippet-rajaukset)',
    result: noSnippet
      ? 'Sivu kieltää tekstinsä näyttämisen hakutuloksissa ja tekoälyvastauksissa.'
      : snippetStatus === 'warn'
        ? 'Sivu rajaa voimakkaasti, kuinka paljon tekstiä siitä saa lainata.'
        : 'Sivu ei rajoita tekstinsä lainaamista.',
    found: noSnippet
      ? `Löytyi rajaus: ${quote(snippetMeta.trim(), 120)}.`
      : maxSnippet != null && maxSnippet > 0 && maxSnippet < 50
        ? `max-snippet on ${maxSnippet} merkkiä.`
        : nosnippetShare > 0.5
          ? `Noin ${Math.round(nosnippetShare * 100)} % tekstistä on data-nosnippet-merkinnän sisällä.`
          : `Ei nosnippet- tai max-snippet-rajausta meta-tageissa eikä X-Robots-Tag-otsakkeessa${dom.nosnippetWords ? `. data-nosnippet rajaa noin ${dom.nosnippetWords} sanaa` : ''}.`,
    why: 'Google käyttää samoja katkelmasääntöjä AI Overview- ja AI Mode -vastauksissa: nosnippet tai max-snippet:0 pitää sivun poissa niiden lainauksista, vaikka sivu olisi indeksoitu. Rajaus on sivuston oma valinta, mutta usein se on jäänyt päälle vahingossa.',
    fix: snippetStatus === 'ok' ? undefined : 'Poista nosnippet ja max-snippet:0, jos haluat sivun näkyvän tekoälyvastausten lähteenä. data-nosnippet kannattaa rajata vain osiin, joita ei haluta lainattavan.' });

  if (dom.intro !== undefined) {
    const iw = dom.intro ? dom.intro.words : 0;
    const status = !dom.intro ? 'warn' : iw > 90 ? 'warn' : 'ok';
    add({ id: 'answer-first', group: 'aeo', status, weight: 2, label: 'Vastaus heti alussa',
      result: !dom.intro
        ? 'Pääotsikon alta ei löytynyt johdantokappaletta.'
        : iw > 90
          ? `Ensimmäinen kappale on pitkä (${iw} sanaa).`
          : `Pääotsikon alla on tiivis johdanto (${iw} sanaa).`,
      found: dom.intro
        ? `Ensimmäinen kappale H1-otsikon jälkeen: ${quote(dom.intro.text, 160)}`
        : h1s.length ? 'H1-otsikon ja seuraavan väliotsikon välissä ei ole tekstikappaletta.' : 'Sivulla ei ole H1-otsikkoa, jonka alta johdantoa voisi etsiä.',
      why: 'Vastauskoneet poimivat mieluiten lyhyen, itsenäisen vastauksen, joka on heti otsikon alla. Kun sivun ydinviesti (mitä, kenelle, missä, paljonko) on ensimmäisissä 1–2 virkkeessä, sen voi lainata sellaisenaan.',
      fix: status === 'ok' ? 'Tarkista, että kappale vastaa sivun pääkysymykseen jo ensimmäisessä virkkeessä.'
        : 'Kirjoita H1-otsikon alle 40–60 sanan kappale, joka vastaa suoraan sivun pääkysymykseen. Taustat ja perustelut voivat tulla sen jälkeen.' });
  }

  const questions = dom.headings.filter((h) => h.level >= 2 && /\?\s*$/.test(h.text));
  const qa = Array.isArray(dom.questionAnswers) ? dom.questionAnswers : null;
  const unanswered = qa ? qa.filter((a) => a.words < 6) : [];
  const longAnswers = qa ? qa.filter((a) => a.words > 120) : [];
  const qStatus = !questions.length ? 'warn' : qa && unanswered.length > qa.length / 2 ? 'warn' : 'ok';
  add({ id: 'questions', group: 'aeo', status: qStatus, weight: 1, label: 'Kysymykset ja suorat vastaukset',
    result: !questions.length
      ? 'Väliotsikot eivät ole asiakkaan kysymyksiä.'
      : qa && unanswered.length
        ? `${questions.length} kysymysotsikkoa, joista ${unanswered.length} ilman vastauskappaletta.`
        : `Sivulla on ${questions.length} kysymysmuotoista väliotsikkoa, ja niiden alla on vastaus.`,
    found: questions.length
      ? `Esimerkiksi ${questions.slice(0, 3).map((q) => quote(q.text, 60)).join(', ')}.` +
        (unanswered.length ? ` Ilman tekstikappaletta: ${unanswered.slice(0, 3).map((a) => quote(a.q, 50)).join(', ')}.` : '') +
        (longAnswers.length ? ` Yli 120 sanan ensimmäinen kappale: ${longAnswers.length} kpl.` : '')
      : 'Yksikään H2–H6-otsikko ei pääty kysymysmerkkiin.',
    why: 'Tekoäly pilkkoo käyttäjän kysymyksen useiksi hauiksi ja poimii vastauksiin osioita. Asiakkaan kysymyksinä muotoillut väliotsikot ja niiden alle heti kirjoitettu lyhyt vastaus ovat helppoja lainata. Vastauksen pitää näkyä sivulla tekstinä, ei vain avautuvan haitarin tai FAQ-schema-merkinnän sisällä.',
    fix: !questions.length
      ? 'Muotoile osa väliotsikoista asiakkaan kysymyksiksi (esim. ”Paljonko palvelu maksaa?”) ja aloita osio suoralla vastauksella.'
      : unanswered.length || longAnswers.length
        ? 'Aloita jokainen kysymysosio 1–3 virkkeen suoralla vastauksella ja kirjoita tarkennukset sen jälkeen.'
        : undefined });

  if (dom.lists !== undefined && dom.words >= 250) {
    const structured = (dom.lists || 0) + (dom.tables || 0);
    add({ id: 'structure', group: 'aeo', status: structured ? 'ok' : 'warn', weight: 0.5, label: 'Listat ja taulukot',
      result: structured
        ? `Sisällössä on ${dom.lists} listaa ja ${dom.tables} taulukkoa.`
        : 'Sisällössä ei ole listoja eikä taulukoita.',
      found: `Valikkojen ja alatunnisteen ulkopuolelta löytyi ${dom.lists} vähintään kolmen kohdan listaa ja ${dom.tables} taulukkoa.`,
      why: 'Vaiheet, vertailut, hinnastot ja ominaisuudet ovat listoina ja taulukoina helppoja poimia vastaukseen sellaisenaan. Pitkästä yhtenäisestä tekstistä tekoäly joutuu päättelemään rakenteen itse.',
      fix: structured ? undefined : 'Kirjoita vaiheet numeroiduksi listaksi ja vertailut tai hinnat taulukoksi.' });
  }

  // --- Pisteet ---
  const scoreOf = (list) => {
    const total = list.reduce((n, c) => n + c.weight, 0);
    if (!total) return null;
    const got = list.reduce((n, c) => n + c.weight * (c.status === 'ok' ? 1 : c.status === 'warn' ? 0.5 : 0), 0);
    return Math.round((100 * got) / total);
  };
  const seoChecks = checks.filter((c) => c.group === 'seo');
  const geoChecks = checks.filter((c) => c.group === 'geo');
  const aeoChecks = checks.filter((c) => c.group === 'aeo');
  const score = scoreOf(checks);
  const grade = score >= 90 ? 'Erinomainen' : score >= 75 ? 'Hyvä' : score >= 50 ? 'Tyydyttävä' : 'Heikko';
  const order = { bad: 0, warn: 1, ok: 2 };
  return {
    score,
    grade,
    seoScore: scoreOf(seoChecks),
    geoScore: scoreOf(geoChecks),
    aeoScore: scoreOf(aeoChecks),
    counts: {
      bad: checks.filter((c) => c.status === 'bad').length,
      warn: checks.filter((c) => c.status === 'warn').length,
      ok: checks.filter((c) => c.status === 'ok').length,
    },
    checks: checks.sort((a, b) => order[a.status] - order[b.status]),
    rawWords,
    renderedWords: dom.words,
    title: dom.title,
    description: dom.description,
  };
}

module.exports = { evaluateSeo, parseRobots, robotsAllows, rawHtmlWordCount, AI_SEARCH_BOTS };
