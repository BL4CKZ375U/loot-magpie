// Builds the GitHub Pages site into _site/: the landing page (site/index.html), plus
// /privacy/ and /changelog/ rendered from PRIVACY.md and CHANGELOG.md, so each
// text has one source. Published by .github/workflows/pages.yml.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { marked } from 'marked';
import { STORES } from '../src/shared/constants.js';
import { isPhone } from './free-games.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, '_site');
const REPO = 'https://github.com/BL4CKZ375U/loot-magpie';
const SITE = 'https://bl4ckz375u.github.io/loot-magpie/';
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
// The site shows the latest final release, not a release candidate in progress.
const changelog = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
const released = changelog.match(/^## \[(\d+\.\d+\.\d+)\] — (\d{4}-\d{2}-\d{2})/m);
const version = released ? released[1] : pkg.version;

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'img'), { recursive: true });

const fill = (html, vars) => html.replace(/\{\{(\w+)\}\}/g, (_, k) => (k in vars ? vars[k] : ''));
const FOOTER = fs.readFileSync(path.join(ROOT, 'site', 'footer.html'), 'utf8').trim();
const layout = fs.readFileSync(path.join(ROOT, 'site', 'layout.html'), 'utf8');
// A link that leaves the site opens in a new tab, so our page stays open.
const newTabs = (html, text) => html.replace(/<a ([^>]*href="(https?:[^"]+)"[^>]*)>([\s\S]*?)<\/a>/g, (all, attrs, url, inside) => {
  if (url.startsWith(SITE) || /\starget=/.test(attrs)) return all;
  const rel = /\srel="([^"]*)"/.exec(attrs)?.[1].split(' ') || [];
  return `<a ${attrs.replace(/\srel="[^"]*"/, '')} target="_blank" rel="${[...new Set([...rel, 'noopener'])].join(' ')}">${inside}<span class="sr"> (${text})</span></a>`;
});
const TEXTS = JSON.parse(fs.readFileSync(path.join(ROOT, 'site', 'free-games.i18n.json'), 'utf8'));
const { en } = TEXTS;
const put = (text, ...values) => text.replace(/\$(\d)/g, (_, n) => values[n - 1]);
// dir: the page's folder on the site ('' = the landing page).
// about: more schema.org data for search engines.
const page = (title, description, body, dir, base = dir ? '../' : '', about = [], more = {}) => {
  const html = newTabs(fill(layout, { ...en, lang: 'en', dir: 'ltr', freePage: 'free-games/', footer: FOOTER.replace(/\{\{base\}\}/g, base).replace(/\{\{repo\}\}/g, REPO).replace('{{v}}', version), ...more, title, description, body, base, version, repo: REPO, url: SITE + dir, head: base.startsWith('/') ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${SITE + dir}">${dir ? jsonLd(breadcrumb(title, dir), ...about) : homeHead()}${more.head || ''}` }), more.newTab || en.newTab);
  // On a phone a wide table scrolls by itself instead of squeezing its words.
  return html
    .replace(/<table>([\s\S]*?)<\/table>/g, '<div class="table" role="region" tabindex="0" aria-label="Table"><table>$1</table></div>')
    .replace(/<nav aria-label="Main">[\s\S]*?<\/nav>/, (nav) => (dir ? nav.replace(`href="${base}${dir}"`, `href="${base}${dir}" aria-current="page"`) : nav));
};

// Relative links in the Markdown point into the repo: send them to GitHub.
function render(md) {
  const html = marked.parse(md, { gfm: true });
  return html.replace(/href="(?!https?:|#|mailto:)([^"]+)"/g, (_, p) => `href="${REPO}/blob/main/${p.replace(/^\.\//, '')}"`);
}

// Store links (site/links.json). chromeVersion is the version the Chrome Web Store has now:
// while it's older than the latest release, the page says so. Update it when an update is approved.
const links = JSON.parse(fs.readFileSync(path.join(ROOT, 'site', 'links.json'), 'utf8'));
const jsonLd = (...data) => data.map((d) => `\n  <script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', ...d })}</script>`).join('');
// Where a page is on the site; Google shows it above the result's title.
const breadcrumb = (title, dir) => ({
  '@type': 'BreadcrumbList',
  itemListElement: [['Loot Magpie', SITE], [title.replace(/: Loot Magpie$/, ''), SITE + dir]].map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })),
});
// For search engines, on the landing page only: what the app is (schema.org), and Google
// Search Console's proof of ownership (googleVerification: the code from its HTML tag).
function homeHead() {
  const app = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'Loot Magpie',
    description: 'A browser extension that finds free PC games and claims them into your own store accounts.',
    applicationCategory: 'BrowserApplication',
    operatingSystem: 'Windows, macOS, Linux, ChromeOS',
    browserRequirements: links.firefox ? 'Chrome 116+, Edge, Brave, Opera or Firefox 140+' : 'Chrome 116+, Edge, Brave or Opera',
    softwareVersion: links.chromeVersion,
    offers: { '@type': 'Offer', price: 0, priceCurrency: 'USD' },
    isAccessibleForFree: true,
    license: `${REPO}/blob/main/LICENSE`,
    url: SITE,
    installUrl: links.chrome,
    image: `${SITE}img/share.png`,
    screenshot: `${SITE}img/popup-games.png`,
    sameAs: [REPO, links.chrome, links.firefox].filter(Boolean),
  };
  const verify = links.googleVerification ? `\n  <meta name="google-site-verification" content="${links.googleVerification}">` : '';
  return `${verify}\n  <script type="application/ld+json">${JSON.stringify(app)}</script>`;
}
const button = (url, label, cls) => `<a class="button ${cls}" data-browser="${url.includes('chrome') ? 'chrome' : 'firefox'}" href="${url}">${label}</a>`;
const index = fs.readFileSync(path.join(ROOT, 'site', 'index.html'), 'utf8');

// The store list is written by hand: a store added to the extension must be added there too.
const listed = index.match(/<dl class="stores">[\s\S]*?<\/dl>/)?.[0] || '';
const missing = Object.values(STORES).map((s) => s.name.replace(/ \(.*/, '')).filter((n) => !listed.includes(`<dt>${n}</dt>`));
if (missing.length) throw new Error(`site/index.html doesn't list: ${missing.join(', ')}`);

// Something the newest version can't do yet must say so.
const atLeast = (v) => version.localeCompare(v, 'en', { numeric: true }) >= 0;
const vars = {
  version,
  repo: REPO,
  since280: atLeast('2.8.0') ? ' (New in 2.8.0.)' : ' (Coming in 2.8.0.)',
  languages: atLeast('2.8.0') ? 17 : 13,
  from280: atLeast('2.8.0') ? '' : ' (coming in version 2.8.0)',
  chromeUrl: links.chrome,
  chromeButton: button(links.chrome, 'Add to Chrome', ''),
  firefoxButton: links.firefox ? button(links.firefox, 'Add to Firefox', 'secondary') : button('#firefox', 'Firefox: in review', 'secondary'),
  updateNote: links.chromeVersion === version ? '' :
    `        <p class="note"><strong>Version ${version} isn't in the Chrome Web Store yet.</strong> Until Chrome approves it, the store installs ${links.chromeVersion}. The update then arrives by itself. <a href="changelog/">What's new in ${version}</a></p>`,
  firefoxNote: links.firefox
    ? `      <p id="firefox"><strong>Firefox</strong> (140 or newer): add it from <a href="${links.firefox}">Firefox Add-ons</a>.</p>`
    : `      <p id="firefox"><strong>Firefox</strong> (140 or newer): Mozilla is still reviewing it, and the link will be here once it's approved. Until then you can <a href="${REPO}#install">try it temporarily</a>; Firefox removes it again when it restarts.</p>`,
};

// The guide: each step's text next to its clip. The clip loops silently; people who ask
// their system for less motion get it with a play button instead.
const clip = (id) => {
  const alt = `Step ${id}: the clip shows what the text says`;
  const video = (attrs) => `<video ${attrs} playsinline width="992" height="800" ${attrs.includes('controls') ? 'poster' : 'data-poster'}="../video/guide/${id}.webp" aria-label="${alt}"><source src="../video/guide/${id}.mp4" type="video/mp4"></video>`;
  return `<div class="player screen">${video('class="clip motion" muted loop preload="none"')}${video('class="clip still" controls preload="none"')}</div>`;
};
const guide = fs.readFileSync(path.join(ROOT, 'site', 'guide.html'), 'utf8').replace(/\{\{clip:(\w+)\}\}/g, (_, id) => clip(id));
fs.mkdirSync(path.join(OUT, 'guide'), { recursive: true });
fs.writeFileSync(
  path.join(OUT, 'guide', 'index.html'),
  page('How to use Loot Magpie: a two-minute guide', 'Install it, switch on your stores, and let it claim free PC games: every feature and setting, step by step, with short clips.', fill(guide, {
    ...vars,
    firefoxButton: vars.firefoxButton.replace('"#firefox"', '"../#firefox"'),
    firefoxLine: links.firefox ? `For Firefox, add it from <a href="${links.firefox}">Firefox Add-ons</a>.` : 'Firefox: <a href="../#firefox">still in review</a>.',
  }), 'guide/', '../', [{
    '@type': 'VideoObject',
    name: 'How to use Loot Magpie',
    description: 'Installing the browser extension, switching on stores, and claiming free PC games automatically: every step and setting, with captions.',
    thumbnailUrl: [`${SITE}video/guide/guide.jpg`],
    contentUrl: `${SITE}video/guide/guide-web.mp4`,
    uploadDate: '2026-12-26T00:00:00Z',
    duration: 'PT2M6S',
  }]).replace('</body>', '  <script src="../clips.js" defer></script>\n</body>')
);
fs.copyFileSync(path.join(ROOT, 'site', 'clips.js'), path.join(OUT, 'clips.js'));

// Answers to what people search for before they install any claimer.
for (const [dir, file, title, description] of [
  ['is-it-safe', 'safety.html', 'Is it safe to auto-claim free games? Bans, passwords, money', 'Can Steam or Epic ban you for using a free game claimer? Can it see your passwords or spend money? Honest answers, and five checks before you install one.'],
  ['epic-free-games', 'epic.html', "Claim Epic's free games automatically, every week", "Never miss a free Epic Games Store game: when they change, how to claim them automatically with a free browser extension, and what to do when a claim fails."],
  ['prime-gaming-games', 'prime.html', "Claim Prime Gaming's free games automatically (Luna)", 'Amazon Prime includes free PC games, now on Luna. How to claim them automatically with a free browser extension, link Epic, and redeem the GOG codes.'],
  ['free-game-claimer-alternative', 'compare.html', 'Free Game Claimer alternative: an honest comparison', 'Loot Magpie and Free Game Claimer are two different extensions that claim free PC games. What each can do, and which to take.'],
]) {
  fs.mkdirSync(path.join(OUT, dir), { recursive: true });
  fs.writeFileSync(path.join(OUT, dir, 'index.html'), page(title, description, fill(fs.readFileSync(path.join(ROOT, 'site', file), 'utf8'), vars), `${dir}/`));
}

// "Free right now", from the list tools/free-games.mjs made. What others wrote (titles) is escaped.
const esc = (s) => String(s).replace(/[&<>"'{}]/g, (c) => `&#${c.charCodeAt(0)};`);
const NAMES = { en: 'English', ar: 'العربية', de: 'Deutsch', es: 'Español', fr: 'Français', it: 'Italiano', ja: '日本語', ko: '한국어', pl: 'Polski', pt_BR: 'Português (Brasil)', ru: 'Русский', tr: 'Türkçe', zh_CN: '简体中文', zh_TW: '繁體中文', uk: 'Українська', vi: 'Tiếng Việt', cs: 'Čeština' };
const LANGS = Object.keys(NAMES);
const missingTexts = fs.readdirSync(path.join(ROOT, 'src', '_locales')).filter((l) => !TEXTS[l] || !NAMES[l]);
if (missingTexts.length) console.log(`The free-games page isn't in: ${missingTexts.join(', ')}`);
const code = (l) => l.replace('_', '-');
const freeDir = (l) => `free-games/${l === 'en' ? '' : `${code(l).toLowerCase()}/`}`;
const GENRES = en.genres;
/** The page in one language. */
function freeGames(lang) {
  const t = TEXTS[lang];
  const base = lang === 'en' ? '../' : '../../';
  const locale = lang === 'en' ? 'en-GB' : `${code(lang)}-u-nu-latn`;
  const when = (iso) => new Date(iso).toLocaleString(locale, { timeZone: 'UTC', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  const genre = (g) => t.genres[GENRES.indexOf(g)] || g;
  const HEADINGS = { epic: 'Epic Games Store', other: t.other, phones: t.phones, addons: t.addons };
  const NOTES = { phones: t.phonesNote, addons: t.addonsNote };
  const file = path.join(ROOT, '.free-games.json');
  const list = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { updated: new Date().toISOString(), stores: {} };
  const now = Date.now();
  const parts = { ...Object.fromEntries(Object.entries(list.stores).map(([s, { games }]) => [s, { games: games.filter((g) => g.kind !== 'Add-on' && !(s === 'other' && isPhone(g))) }])) };
  const all = Object.entries(list.stores).flatMap(([s, { games }]) => games.map((g) => ({ ...g, place: HEADINGS[s] && s !== 'epic' ? '' : STORES[s].name })));
  parts.phones = { games: (list.stores.other?.games || []).filter(isPhone) };
  parts.addons = { games: all.filter((g) => g.kind === 'Add-on') };
  const stores = Object.entries(parts)
    .map(([s, { games }]) => ({ s, name: HEADINGS[s] || STORES[s].name, games: games.filter((g) => !g.until || Date.parse(g.until) > now).sort((a, b) => (Date.parse(a.until) || Infinity) - (Date.parse(b.until) || Infinity)) }))
    .filter((x) => x.games.length);
  const PICTURES = path.join(ROOT, '.free-games-img');
  const day = (iso) => new Date(iso).toLocaleString(locale, { timeZone: 'UTC', day: 'numeric', month: 'long' });
  // GamerPower gives a day, not a time.
  const end = (g) => (g.via || /T23:59:/.test(g.until) ? day(g.until) : when(g.until));
  let eager = 3; // the first pictures are on the screen at once
  const picture = (g, name) => {
    if (!/^[0-9a-f]{16}\.\w+$/.test(g.picture || '') || !fs.existsSync(path.join(PICTURES, g.picture))) return `<span class="noart">${name}</span>`;
    fs.mkdirSync(path.join(OUT, 'free-games', 'img'), { recursive: true });
    fs.copyFileSync(path.join(PICTURES, g.picture), path.join(OUT, 'free-games', 'img', g.picture));
    return `<img src="${base}free-games/img/${g.picture}" alt="" width="360" height="203"${eager-- > 0 ? '' : ' loading="lazy"'}>`;
  };
  const card = (name, s) => (g) => `<li class="game" data-key="${esc(g.key)}" data-store="${s}" data-worth="${Number(g.worth) || 0}" data-liked="${Number(g.liked) || 0}" data-since="${esc(g.since)}" data-genres="${esc((g.genres || []).join('|'))}"${g.ai ? ' data-ai' : ''}${g.from ? ' data-soon' : ''}>
      <div class="art">${picture(g, name)}</div>
      <div class="info">
        <p class="where">${{ other: esc(g.where || name), phones: `Epic · ${esc(g.where)}`, addons: g.place }[s] || name}</p>
        <h3 dir="auto"><a href="${esc(g.url)}" rel="nofollow noopener">${esc(g.title)}</a></h3>
        ${g.about ? `<p class="about" lang="en" dir="auto">${esc(g.about)}</p>` : ''}
        <p class="price">${g.worth ? `<s>$${g.worth.toFixed(2)}</s> ` : ''}<strong>${g.from ? t.soon : t.free}</strong>${g.kind && !['Free', 'Coming up'].includes(g.kind) ? ` <span class="kind">${{ 'Free this week': t.week, 'Add-on': t.addon, '100% off': '<bdi dir="ltr">−100%</bdi>' }[g.kind] || esc(g.kind)}</span>` : ''}</p>
        ${g.liked && g.votes ? `<p class="liked">${put(t.liked, Number(g.liked), Number(g.votes).toLocaleString(locale))}</p>` : ''}
        ${g.genres || g.needs || g.ai ? `<p class="genres">${[...(g.needs ? [put(t.needs, `<bdi>${esc(g.needs)}</bdi>`)] : (g.genres || []).map((x) => esc(genre(x)))), ...(g.ai ? [`<strong>${t.ai}</strong>`] : [])].join(' · ')}</p>` : ''}
        <p class="end">${g.from ? put(t.from, when(g.from)) : g.until ? put(t.until, `<time datetime="${esc(g.until)}"${g.via || /T23:59:/.test(g.until) ? ' data-day' : ''}>${end(g)}</time>`) : t.noEnd}</p>
        <div class="act"><span class="get" aria-hidden="true">${t.get} ↗</span></div>
      </div>
    </li>`;
  const jump = stores.length > 1 ? `  <nav class="toc" aria-label="${t.navStores}">${stores.map(({ s, name, games }) => `<a href="#${s}">${name} <small>${games.length}</small></a>`).join('')}</nav>\n` : '';
  const genres = [...new Set(all.flatMap((g) => g.genres || []))].sort();
  const options = (pairs) => pairs.map(([value, text]) => `<option dir="auto" value="${esc(value)}">${esc(text)}</option>`).join('');
  const texts = esc(JSON.stringify(Object.fromEntries(['count', 'sum', 'none', 'have', 'verySoon', 'local'].map((k) => [k, t[k]]))));
  const offers = stores.flatMap((x) => x.games);
  const sum = offers.reduce((n, g) => n + (g.from ? 0 : Number(g.worth) || 0), 0);
  const count = [put(t.count, offers.length), sum && put(t.sum, `$${sum.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)].filter(Boolean).join(' ');
  const tools = stores.length ? `  <noscript><style>.tools, .state { display: none; }</style></noscript>
  <form class="tools" role="search" data-texts="${texts}">
    <label class="find">${t.search} <input type="search" name="find" placeholder="${esc(t.searchHint)}" autocomplete="off" enterkeyhint="search"></label>
    <button class="quiet filter-toggle" type="button" aria-expanded="false" aria-controls="filters">${t.filters}</button>
    <div class="filters" id="filters">
      <label>${t.sort} <select name="sort">${options([['', t.store], ['end', t.byEnd], ['worth', t.byWorth], ['liked', t.byLiked], ['since', t.byNew]])}</select></label>
      <label>${t.store} <select name="store"><option value="">${t.all}</option>${options(stores.map(({ s, name }) => [s, name]))}</select></label>
      <label>${t.genre} <select name="genre"><option value="">${t.all}</option>${options([...genres.map((g) => [g, genre(g)]), ['?', t.noGenre]])}</select></label>
      <div class="ticks"><label class="tick"><input type="checkbox" name="hide"> ${t.hideMine}</label>
      <label class="tick"><input type="checkbox" name="noai"> ${t.hideAi}</label></div>
    </div>
  </form>
  <div class="state"><p class="count small muted" role="status">${count}</p><button class="quiet clear" type="button" hidden>${t.clear}</button></div>
  <section id="results" hidden><h2 class="sr">${t.results}</h2><ul class="games" id="found"></ul></section>\n` : '';
  const ended = (list.ended || []).filter((g) => STORES[g.store]);
  const over = ended.length ? `
  <details class="ended"><summary>${put(t.ended, ended.length)}</summary><ul>${ended.map((g) => `<li><bdi>${esc(g.title)}</bdi> <span class="muted">${g.store === 'other' ? '' : `${STORES[g.store].name}, `}${put(t.endedOn, day(g.until))}</span></li>`).join('')}</ul></details>` : '';
  const body = (tools + jump + stores.map(({ s, name, games }) => {
    const ul = (part) => `<ul class="games">${part.map(card(name, s)).join('')}</ul>`;
    const rest = games.length > 8 ? `<details><summary>${put(t.more, name, games.length - 6)}</summary>${ul(games.slice(6))}</details>` : '';
    return `  <section class="store" id="${s}">\n  <h2>${name}</h2>\n${NOTES[s] ? `  <p class="intro">${NOTES[s]}</p>\n` : ''}  ${ul(rest ? games.slice(0, 6) : games)}${rest}\n  </section>`;
  }).join('\n') || `  <p>${t.empty}</p>`) + over;
  const now_ = stores.flatMap((x) => x.games.filter((g) => !g.from).map((g) => ({ ...g, store: x.name })));
  if (lang === 'en') {
    // Proof on the home page: this week's game first, then what normally costs most.
    const soon = now + 12 * 60 * 60 * 1000;
    const best = stores.filter(({ s }) => !['addons', 'phones'].includes(s))
      .flatMap(({ s, name, games }) => games.filter((g) => !g.from && g.picture && g.until && Date.parse(g.until) > soon).map((g) => ({ s, name, g })))
      .sort((a, b) => Number(b.g.kind === 'Free this week') - Number(a.g.kind === 'Free this week') || (b.g.worth || 0) - (a.g.worth || 0))
      .slice(0, 4);
    if (best.length === 4) {
      todayGames = `    <section class="section today" aria-labelledby="today">
      <div class="head"><h2 id="today">Free right now</h2><a href="free-games/">See all ${offers.length}</a></div>
      <ul class="games">${best.map(({ s, name, g }) => card(name, s)(g)).join('').replaceAll('../free-games/img/', 'free-games/img/')}</ul>
      <p class="muted small zone">Times are in UTC.</p>
    </section>`;
    }
  const feed = [...now_].sort((a, b) => Date.parse(b.since) - Date.parse(a.since)).slice(0, 60);
  fs.writeFileSync(path.join(OUT, 'free-games.json'), JSON.stringify(list));
  fs.writeFileSync(path.join(OUT, 'free-games.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
<title>Free PC games right now</title><link>${SITE}free-games/</link><description>Games that are free to keep for a while. Made by Loot Magpie.</description><language>en</language>
<atom:link href="${SITE}free-games.xml" rel="self" type="application/rss+xml"/><lastBuildDate>${new Date(list.updated).toUTCString()}</lastBuildDate>
${feed.map((g) => `<item><title>${esc(g.title)} (${esc(g.store)})</title><link>${esc(g.url)}</link><guid isPermaLink="false">${esc(`${g.key} ${g.until || ''}`)}</guid><pubDate>${new Date(g.since).toUTCString()}</pubDate><description>${g.until ? `Free until ${when(g.until)} UTC` : 'Free, no end date known'}</description></item>`).join('\n')}
</channel></rss>
`);
  }
  const html = fill(fs.readFileSync(path.join(ROOT, 'site', 'free-games.html'), 'utf8'), {
    ...vars,
    ...t,
    base,
    list: body,
    updated: put(t.updated, `<time id="made" datetime="${esc(list.updated)}">${when(list.updated)}</time>`),
    chromeButton: button(links.chrome, t.addChrome, ''),
    firefoxButton: button(links.firefox || `${base}#firefox`, t.addFirefox, 'secondary'),
    how2: put(t.how2, `<a href="${base}">Loot Magpie</a>`),
    about3: put(t.about3, '<bdi><a href="https://egdata.app/">egdata.app</a></bdi>', '<bdi><a href="https://www.gamerpower.com/">GamerPower.com</a></bdi>'),
    langs: LANGS.map((l) => (l === lang ? `<strong lang="${code(l)}">${NAMES[l]}</strong>` : `<a href="${base}${freeDir(l)}" lang="${code(l)}" hreflang="${code(l)}">${NAMES[l]}</a>`)).join(' '),
    langName: NAMES[lang],
  });
  const dir = freeDir(lang);
  fs.mkdirSync(path.join(OUT, dir), { recursive: true });
  const more = {
    ...t,
    lang: code(lang),
    dir: lang === 'ar' ? 'rtl' : 'ltr',
    freePage: dir,
    ...(lang === 'en' ? {} : { footer: `<p>Loot Magpie ${version} · <a href="${REPO}">GitHub</a></p>\n    <p class="muted">${t.disclaimer}</p>` }),
    head: [...LANGS.map((l) => [code(l), freeDir(l)]), ['x-default', freeDir('en')]].map(([l, d]) => `\n  <link rel="alternate" hreflang="${l}" href="${SITE}${d}">`).join(''),
  };
  fs.writeFileSync(path.join(OUT, dir, 'index.html'), page(t.title, t.desc, html, dir, base, [{
    '@type': 'ItemList',
    name: t.h1,
    itemListElement: now_.slice(0, 30).map((g, i) => ({ '@type': 'ListItem', position: i + 1, name: g.title.replace(/</g, ''), url: g.url.replace(/</g, '%3C') })),
  }], more).replace('</body>', `  <script src="${base}free-games.js" defer></script>\n</body>`));
  fs.copyFileSync(path.join(ROOT, 'site', 'free-games.js'), path.join(OUT, 'free-games.js'));
  return list.updated.slice(0, 10);
}
let todayGames = ''; // for the home page
const listDate = LANGS.map(freeGames)[0];
fs.writeFileSync(
  path.join(OUT, 'index.html'),
  page('Loot Magpie: free game claimer for Chrome and Firefox', 'A free browser extension that finds free PC games on Epic, GOG, itch.io and more, and claims them into your own accounts. Open source, no tracking.', fill(index, { ...vars, todayGames }), '').replace('</body>', '  <script src="clips.js" defer></script>\n</body>')
);

// The changelog page: final versions in full, each one's release candidates folded away,
// and nothing that isn't released yet.
function changelogHtml() {
  const [intro, ...sections] = changelog.split(/^(?=## \[)/m);
  const plainTitle = (h) => h.replace(/<h2>\[([^\]]+)\]/g, '<h2>$1');
  let html = render(intro.split('\n').slice(0, 3).join('\n'));
  let candidates = '';
  const flush = () => {
    if (candidates) html += `<details><summary>Release candidates</summary>${candidates}</details>`;
    candidates = '';
  };
  let finals = 0;
  for (const s of sections) {
    if (/^## \[Unreleased/.test(s)) continue;
    if (/^## \[[^\]]+-rc\./.test(s)) { candidates += render(s); continue; }
    if (!finals) candidates = ''; // of a version that isn't out yet
    flush();
    if (++finals === 4) html += '<details><summary>Older versions</summary>';
    html += render(s);
  }
  flush();
  return plainTitle(html + (finals > 3 ? '</details>' : ''));
}

for (const [dir, title, description, body] of [
  ['privacy', 'Privacy policy: Loot Magpie', 'Loot Magpie collects nothing and sends nothing about you anywhere. How that is enforced.', render(fs.readFileSync(path.join(ROOT, 'PRIVACY.md'), 'utf8'))],
  ['changelog', 'Changelog: Loot Magpie', 'Every version of Loot Magpie and what changed.', changelogHtml()],
]) {
  fs.mkdirSync(path.join(OUT, dir), { recursive: true });
  fs.writeFileSync(path.join(OUT, dir, 'index.html'), page(title, description, `<article class="doc">${body}</article>`, `${dir}/`));
}
// Shown for any address that doesn't exist, at any depth: its links start at the site's root.
fs.writeFileSync(
  path.join(OUT, '404.html'),
  page('Page not found: Loot Magpie', 'This page does not exist.', '<article class="doc"><h1>This page doesn\'t exist</h1><p>The link may be old. <a href="/loot-magpie/">Go to the start page</a>.</p></article>', '', '/loot-magpie/')
);

// robots.txt can't be used here: it only counts at the root of the domain, which is another repo's site.
// lastmod is when the page's own text last changed; it needs the full git history (see pages.yml).
const changed = (file) => {
  try {
    return execFileSync('git', ['log', '-1', '--format=%cs', '--', file], { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
};
const urls = Object.entries({ '': 'site/index.html', 'epic-free-games/': 'site/epic.html', 'prime-gaming-games/': 'site/prime.html', 'guide/': 'site/guide.html', 'is-it-safe/': 'site/safety.html', 'privacy/': 'PRIVACY.md', 'changelog/': 'CHANGELOG.md' })
  .map(([dir, file]) => [SITE + dir, changed(file)])
  .concat([...LANGS.map((l) => [SITE + freeDir(l), listDate]), [`${SITE}free-game-claimer-alternative/`, changed('site/compare.html')]]);
fs.writeFileSync(
  path.join(OUT, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(([loc, date]) => `  <url><loc>${loc}</loc>${date ? `<lastmod>${date}</lastmod>` : ''}</url>`).join('\n')}\n</urlset>\n`
);

fs.copyFileSync(path.join(ROOT, 'site', 'style.css'), path.join(OUT, 'style.css'));
for (const f of ['popup-games.png', 'popup-games.webp', 'popup-claiming.webp', 'icon-68.webp']) {
  fs.copyFileSync(path.join(ROOT, 'site', 'img', f), path.join(OUT, 'img', f));
}
fs.copyFileSync(path.join(ROOT, 'docs', 'store', 'promo-marquee.png'), path.join(OUT, 'img', 'share.png'));
for (const f of ['icon-32.png', 'icon-128.png']) fs.copyFileSync(path.join(ROOT, 'src', 'icons', f), path.join(OUT, 'img', f));
fs.cpSync(path.join(ROOT, 'site', 'video'), path.join(OUT, 'video'), { recursive: true });
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
console.log(`site ${version} → ${path.relative(ROOT, OUT)}/`);
