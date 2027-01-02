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
const layout = fs.readFileSync(path.join(ROOT, 'site', 'layout.html'), 'utf8');
// A link that leaves the site opens in a new tab, so our page stays open.
const newTabs = (html) => html.replace(/<a ([^>]*href="(https?:[^"]+)"[^>]*)>/g, (all, attrs, url) => {
  if (url.startsWith(SITE) || /\starget=/.test(attrs)) return all;
  const rel = /\srel="([^"]*)"/.exec(attrs)?.[1].split(' ') || [];
  return `<a ${attrs.replace(/\srel="[^"]*"/, '')} target="_blank" rel="${[...new Set([...rel, 'noopener'])].join(' ')}">`;
});
// dir: the page's folder on the site ('' = the landing page).
// about: more schema.org data for search engines.
const page = (title, description, body, dir, base = dir ? '../' : '', about = []) =>
  newTabs(fill(layout, { title, description, body, base, version, repo: REPO, url: SITE + dir, head: base.startsWith('/') ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${SITE + dir}">${dir ? jsonLd(breadcrumb(title, dir), ...about) : homeHead()}` }));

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
const button = (url, label, cls) => `<a class="button ${cls}" href="${url}">${label}</a>`;
const index = fs.readFileSync(path.join(ROOT, 'site', 'index.html'), 'utf8');

// The store list is written by hand: a store added to the extension must be added there too.
const listed = index.match(/<dl class="stores">[\s\S]*?<\/dl>/)?.[0] || '';
const missing = Object.values(STORES).map((s) => s.name.replace(/ \(.*/, '')).filter((n) => !listed.includes(`<dt>${n}</dt>`));
if (missing.length) throw new Error(`site/index.html doesn't list: ${missing.join(', ')}`);

const vars = {
  version,
  repo: REPO,
  chromeUrl: links.chrome,
  chromeButton: button(links.chrome, 'Add to Chrome', ''),
  firefoxButton: links.firefox ? button(links.firefox, 'Add to Firefox', 'secondary') : button('#firefox', 'Firefox: in review', 'secondary'),
  updateNote: links.chromeVersion === version ? '' :
    `        <p class="note"><strong>Version ${version} isn't in the Chrome Web Store yet.</strong> Until Chrome approves it, the store installs ${links.chromeVersion}. The update then arrives by itself. <a href="changelog/">What's new in ${version}</a></p>`,
  firefoxNote: links.firefox
    ? `      <p id="firefox"><strong>Firefox</strong> (140 or newer): add it from <a href="${links.firefox}">Firefox Add-ons</a>.</p>`
    : `      <p id="firefox"><strong>Firefox</strong> (140 or newer): Mozilla is still reviewing it, and the link will be here once it's approved. Until then you can <a href="${REPO}#install">try it temporarily</a>; Firefox removes it again when it restarts.</p>`,
};
fs.writeFileSync(
  path.join(OUT, 'index.html'),
  page('Loot Magpie: free game claimer for Chrome and Firefox', 'A free browser extension that finds free PC games on Epic, GOG, itch.io and more, and claims them into your own accounts. Open source, no tracking.', fill(index, vars), '')
);

// The guide: each step's text next to its clip. The clip loops silently; people who ask
// their system for less motion get it with a play button instead.
const clip = (id) => {
  const alt = `Step ${id}: the clip shows what the text says`;
  const video = (attrs) => `<video ${attrs} playsinline width="992" height="800" poster="../video/guide/${id}.jpg" aria-label="${alt}"><source src="../video/guide/${id}.mp4" type="video/mp4"></video>`;
  return video('class="clip motion" muted loop preload="none"') + video('class="clip still" controls preload="none"');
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
const when = (iso) => new Date(iso).toLocaleString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const HEADINGS = { epic: 'Epic Games Store', other: 'Other stores', phones: 'Epic on phones', addons: 'Free add-ons' };
const NOTES = { phones: 'Claim these in Epic\'s store app for Android or iOS, with the same account.', addons: 'Extras that normally cost money. You need the game they belong to.' };
function freeGames() {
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
  const day = (iso) => new Date(iso).toLocaleString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long' });
  // GamerPower gives a day, not a time.
  const end = (g) => (g.via ? `about ${day(g.until)}` : /T23:59:00/.test(g.until) ? day(g.until) : when(g.until));
  const picture = (g, name) => {
    if (!/^[0-9a-f]{16}\.\w+$/.test(g.picture || '') || !fs.existsSync(path.join(PICTURES, g.picture))) return `<span class="noart">${name}</span>`;
    fs.mkdirSync(path.join(OUT, 'free-games', 'img'), { recursive: true });
    fs.copyFileSync(path.join(PICTURES, g.picture), path.join(OUT, 'free-games', 'img', g.picture));
    return `<img src="img/${g.picture}" alt="" width="360" height="203" loading="lazy">`;
  };
  const card = (name, s) => (g) => `<li class="game" data-key="${esc(g.key)}" data-store="${s}" data-worth="${Number(g.worth) || 0}" data-liked="${Number(g.liked) || 0}" data-since="${esc(g.since)}" data-genres="${esc((g.genres || []).join('|'))}"${g.from ? ' data-soon' : ''}>
      <div class="art">${picture(g, name)}</div>
      <h3><a href="${esc(g.url)}" rel="nofollow noopener">${esc(g.title)}</a></h3>
      ${g.about ? `<p class="about">${esc(g.about)}</p>` : ''}
      <p class="price">${g.worth ? `<s aria-label="normally $${g.worth.toFixed(2)}">$${g.worth.toFixed(2)}</s> ` : ''}<strong>${g.from ? 'Free soon' : 'Free'}</strong>${g.kind && !['Free', 'Coming up'].includes(g.kind) ? ` <span class="kind">${esc(g.kind)}</span>` : ''}${[g.place || (g.where && esc(g.where))].filter(Boolean).map((x) => ` · ${x}`).join('')}</p>
      ${g.liked && g.votes ? `<p class="liked">${Number(g.liked)}% of ${Number(g.votes).toLocaleString('en')} Steam reviews are positive</p>` : ''}
      ${g.genres || g.needs ? `<p class="genres">${g.needs ? `Needs ${esc(g.needs)}` : g.genres.map(esc).join(' · ')}</p>` : ''}
      <p class="end">${g.from ? `From ${when(g.from)}` : g.until ? `Until <time datetime="${esc(g.until)}"${g.via || /T23:59:/.test(g.until) ? ' data-day' : ''}>${end(g)}</time>` : 'No end date known'}</p>
    </li>`;
  const jump = stores.length > 1 ? `  <nav class="toc" aria-label="Stores">${stores.map(({ s, name, games }) => `<a href="#${s}">${name} <small>${games.length}</small></a>`).join('')}</nav>\n` : '';
  // The tools need the script, which shows them.
  const genres = [...new Set(all.flatMap((g) => g.genres || []))].sort();
  const options = (pairs) => pairs.map(([value, text]) => `<option value="${esc(value)}">${esc(text)}</option>`).join('');
  const tools = stores.length ? `  <form class="tools" role="search" hidden>
    <label class="find">Search <input type="search" name="find" placeholder="Game title"></label>
    <label>Sort by <select name="sort">${options([['', 'Store'], ['end', 'Ending soon'], ['worth', 'Highest normal price'], ['liked', 'Best Steam reviews'], ['since', 'Newest']])}</select></label>
    <label>Store <select name="store"><option value="">All</option>${options(stores.map(({ s, name }) => [s, name]))}</select></label>
    <label>Genre <select name="genre"><option value="">All</option>${options(genres.map((g) => [g, g]))}</select></label>
    <label class="tick"><input type="checkbox" name="hide"> Hide games I have</label>
  </form>
  <p class="count small muted" role="status"></p>
  <ul class="games" id="found" hidden></ul>
` : '';
  const ended = (list.ended || []).filter((g) => STORES[g.store]);
  const over = ended.length ? `
  <details class="ended"><summary>Ended in the last seven days (${ended.length})</summary><ul>${ended.map((g) => `<li>${esc(g.title)} <span class="muted">${g.store === 'other' ? '' : `${STORES[g.store].name}, `}ended ${day(g.until)}</span></li>`).join('')}</ul></details>` : '';
  const body = (tools + jump + stores.map(({ s, name, games }) => {
    const ul = (part) => `<ul class="games">${part.map(card(name, s)).join('')}</ul>`;
    const rest = games.length > 12 ? `<details><summary>Show ${games.length - 9} more from ${name}</summary>${ul(games.slice(9))}</details>` : '';
    return `  <section class="store" id="${s}">\n  <h2>${name}</h2>\n${NOTES[s] ? `  <p class="intro">${NOTES[s]}</p>\n` : ''}  ${ul(rest ? games.slice(0, 9) : games)}${rest}\n  </section>`;
  }).join('\n') || '  <p>The list is being made. Please look again in a few minutes.</p>') + over;
  const now_ = stores.flatMap((x) => x.games.filter((g) => !g.from).map((g) => ({ ...g, store: x.name })));
  const feed = [...now_].sort((a, b) => Date.parse(b.since) - Date.parse(a.since)).slice(0, 60);
  fs.writeFileSync(path.join(OUT, 'free-games.json'), JSON.stringify(list));
  fs.writeFileSync(path.join(OUT, 'free-games.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
<title>Free PC games right now</title><link>${SITE}free-games/</link><description>Games that are free to keep for a while. Made by Loot Magpie.</description><language>en</language>
<atom:link href="${SITE}free-games.xml" rel="self" type="application/rss+xml"/><lastBuildDate>${new Date(list.updated).toUTCString()}</lastBuildDate>
${feed.map((g) => `<item><title>${esc(g.title)} (${esc(g.store)})</title><link>${esc(g.url)}</link><guid isPermaLink="false">${esc(`${g.key} ${g.until || ''}`)}</guid><pubDate>${new Date(g.since).toUTCString()}</pubDate><description>${g.until ? `Free until ${when(g.until)} UTC` : 'Free, no end date known'}</description></item>`).join('\n')}
</channel></rss>
`);
  const html = fill(fs.readFileSync(path.join(ROOT, 'site', 'free-games.html'), 'utf8'), { ...vars, list: body, updated: `Updated <time id="made" datetime="${esc(list.updated)}">${when(list.updated)}</time>.` });
  fs.mkdirSync(path.join(OUT, 'free-games'), { recursive: true });
  fs.writeFileSync(path.join(OUT, 'free-games', 'index.html'), page('Free PC games right now: Epic, Steam, GOG and more', 'PC games that are free to keep right now on Epic, Steam, GOG, itch.io and other stores, with the date each offer ends. Updated several times a day.', html, 'free-games/', '../', [{
    '@type': 'ItemList',
    name: 'Free PC games right now',
    itemListElement: now_.slice(0, 30).map((g, i) => ({ '@type': 'ListItem', position: i + 1, name: g.title.replace(/</g, ''), url: g.url.replace(/</g, '%3C') })),
  }]).replace('</body>', '  <script src="../free-games.js" defer></script>\n</body>'));
  fs.copyFileSync(path.join(ROOT, 'site', 'free-games.js'), path.join(OUT, 'free-games.js'));
  return list.updated.slice(0, 10);
}
const listDate = freeGames();

// The changelog page: final versions in full, each one's release candidates folded away,
// and nothing that isn't released yet.
function changelogHtml() {
  const [intro, ...sections] = changelog.split(/^(?=## \[)/m);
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
  return html + (finals > 3 ? '</details>' : '');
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
  .concat([[`${SITE}free-games/`, listDate], [`${SITE}free-game-claimer-alternative/`, changed('site/compare.html')]]);
fs.writeFileSync(
  path.join(OUT, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(([loc, date]) => `  <url><loc>${loc}</loc>${date ? `<lastmod>${date}</lastmod>` : ''}</url>`).join('\n')}\n</urlset>\n`
);

fs.copyFileSync(path.join(ROOT, 'site', 'style.css'), path.join(OUT, 'style.css'));
for (const f of ['popup-games.png', 'popup-claiming.png']) {
  fs.copyFileSync(path.join(ROOT, 'site', 'img', f), path.join(OUT, 'img', f));
}
fs.copyFileSync(path.join(ROOT, 'docs', 'store', 'promo-marquee.png'), path.join(OUT, 'img', 'share.png'));
for (const f of ['icon-32.png', 'icon-128.png']) fs.copyFileSync(path.join(ROOT, 'src', 'icons', f), path.join(OUT, 'img', f));
fs.cpSync(path.join(ROOT, 'site', 'video'), path.join(OUT, 'video'), { recursive: true });
fs.copyFileSync(path.join(ROOT, 'docs', 'brand', 'badge.webp'), path.join(OUT, 'img', 'badge.webp'));
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
console.log(`site ${version} → ${path.relative(ROOT, OUT)}/`);
