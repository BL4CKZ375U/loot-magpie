// The list of free games: search, sorting, filters, times in the visitor's own time zone, and a mark
// for games they have. Nothing is loaded or sent; the marks stay in this browser. Without this
// script the page is the plain list.
const MARKS = 'games-i-have';
const form = document.querySelector('.tools');
const texts = form ? JSON.parse(form.dataset.texts) : {};
const put = (text, value) => text.replace('$1', value);
// Dates in the page's language, with the digits the rest of the page uses.
const lang = document.documentElement.lang;
const locale = lang === 'en' ? 'en-GB' : `${lang}-u-nu-latn`;
// Spaces, accents and signs don't matter: "payday3" finds PAYDAY 3.
const plain = (text) => text.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const cards = [...document.querySelectorAll('.game')].map((el) => ({
  el,
  home: el.parentElement,
  ...el.dataset,
  title: plain(el.querySelector('h3 a').firstChild.textContent),
  time: el.querySelector('time'),
  end: el.querySelector('time') ? Date.parse(el.querySelector('time').dateTime) : Infinity,
}));
// Storage can be switched off in the browser; the marks then last until the page is closed.
const load = () => {
  try {
    return new Set(JSON.parse(localStorage.getItem(MARKS)) || []);
  } catch {
    return new Set();
  }
};
const mine = load();
const save = () => {
  try {
    localStorage.setItem(MARKS, JSON.stringify([...mine].slice(-500)));
  } catch { /* see above */ }
};

const wait = new Intl.RelativeTimeFormat(locale);
const left = (ms) => (ms < 3_600_000 ? wait.format(Math.max(1, Math.round(ms / 60_000)), 'minute') : ms < 172_800_000 ? wait.format(Math.floor(ms / 3_600_000), 'hour') : wait.format(Math.floor(ms / 86_400_000), 'day'));
const clock = (ms) => new Date(ms).toLocaleString(locale, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const dollars = (n) => `$${n.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const ORDER = {
  end: (a, b) => (a.end === b.end ? 0 : a.end - b.end),
  worth: (a, b) => b.worth - a.worth,
  liked: (a, b) => b.liked - a.liked,
  since: (a, b) => Date.parse(b.since) - Date.parse(a.since),
};

const FIELDS = ['find', 'sort', 'store', 'genre'];
const TICKS = ['hide', 'noai'];
// Moving a card takes the keyboard's place away from it, so cards only move when the order changes.
const place = (parent, els) => {
  if (els.every((el, i) => parent.children[i] === el) && parent.children.length === els.length) return;
  parent.append(...els);
};
const show = () => {
  const [find, sort, store, genre] = FIELDS.map((n) => form.elements[n].value.trim());
  const [hide, noAi] = TICKS.map((n) => form.elements[n].checked);
  const now = Date.now();
  const words = find.split(/\s+/).map(plain).filter(Boolean);
  const fits = (c) => c.end > now && !(hide && mine.has(c.key)) && !(noAi && 'ai' in c) && (!store || c.store === store)
    && (!genre || (genre === '?' ? !c.genres : c.genres.split('|').includes(genre))) && words.every((w) => c.title.includes(w));
  const shown = new Set(cards.filter(fits));
  const focus = document.activeElement;
  const at = cards.findIndex((c) => c.el.contains(focus));
  for (const c of cards) c.el.hidden = !shown.has(c);

  // Searching, sorting and filtering give one list; otherwise each store has its own.
  const one = Boolean(words.length || sort || store || genre);
  const results = document.querySelector('#results');
  results.hidden = !one;
  const all = [...shown];
  if (one) place(results.querySelector('ul'), (ORDER[sort] ? all.sort(ORDER[sort]) : all).map((c) => c.el));
  for (const c of cards) if (!one || !shown.has(c)) if (c.el.parentElement !== c.home) c.home.append(c.el);
  if (!one) for (const home of new Set(cards.map((c) => c.home))) place(home, cards.filter((c) => c.home === home).map((c) => c.el));
  for (const part of document.querySelectorAll('.store')) part.hidden = one || !all.some((c) => c.store === part.id);
  for (const more of document.querySelectorAll('.store details')) more.hidden = !more.querySelector('.game:not([hidden])');
  document.querySelector('.toc')?.toggleAttribute('hidden', one);
  for (const link of document.querySelectorAll('.toc a')) {
    const n = all.filter((c) => `#${c.store}` === link.getAttribute('href')).length;
    link.querySelector('small').textContent = n;
    link.hidden = !n;
  }
  if (at >= 0) (shown.has(cards[at]) ? focus : [...cards.slice(at), ...cards].find((c) => shown.has(c))?.el.querySelector('.have'))?.focus({ preventScroll: true });

  const sum = all.reduce((n, c) => n + ('soon' in c ? 0 : Number(c.worth)), 0);
  const count = !all.length ? texts.none : [put(texts.count, all.length), sum && put(texts.sum, dollars(sum))].filter(Boolean).join(' ');
  const status = document.querySelector('.count');
  if (status.textContent !== count) status.textContent = count;
  const used = [sort, store, genre, hide, noAi].filter(Boolean).length;
  document.querySelector('.clear').hidden = !used && !find;
  const toggle = document.querySelector('.filter-toggle');
  toggle.textContent = `${toggle.textContent.replace(/ \(\d+\)$/, '')}${used ? ` (${used})` : ''}`;
};

// The choices are in the address, so a list can be shared and found again with the Back button.
const remember = () => {
  const url = new URL(location.href);
  for (const n of FIELDS) {
    if (form.elements[n].value.trim()) url.searchParams.set(n, form.elements[n].value.trim());
    else url.searchParams.delete(n);
  }
  if (form.elements.noai.checked) url.searchParams.set('noai', '1');
  else url.searchParams.delete('noai');
  history.replaceState(null, '', url);
  // The links to the other languages keep them, too.
  for (const a of document.querySelectorAll('.langs a')) a.search = url.search;
};
const recall = () => {
  const asked = new URLSearchParams(location.search);
  for (const n of FIELDS) {
    const value = asked.get(n) || '';
    const field = form.elements[n];
    if (n === 'find' || [...field.options].some((o) => o.value === value)) field.value = value.slice(0, 80);
  }
  form.elements.noai.checked = asked.get('noai') === '1';
};

const tellTimes = () => {
  for (const { el, time, end } of cards) {
    if (!time) continue;
    const ms = end - Date.now();
    // Some stores only tell the day.
    if (!('day' in time.dataset)) time.textContent = clock(end);
    let note = el.querySelector('.left');
    if (!note) {
      note = document.createElement('span');
      note.className = 'left';
      time.parentElement.append(' · ', note); // after the whole phrase: in some languages "until" comes last
    }
    note.textContent = 'day' in time.dataset && ms < 172_800_000 ? texts.verySoon : left(ms);
    note.classList.toggle('soon', ms < 86_400_000);
  }
};

if (form) {
  for (const { el, key } of cards) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'have';
    button.textContent = texts.have;
    button.setAttribute('aria-label', `${texts.have}: ${el.querySelector('h3 a').firstChild.textContent}`);
    const draw = () => {
      el.classList.toggle('mine', mine.has(key));
      button.setAttribute('aria-pressed', String(mine.has(key)));
    };
    button.addEventListener('click', () => {
      if (!mine.delete(key)) mine.add(key);
      save();
      draw();
      show();
    });
    draw();
    el.querySelector('.act').append(button);
  }
  form.addEventListener('submit', (e) => e.preventDefault());
  form.addEventListener('input', () => { show(); remember(); });
  document.querySelector('.clear').addEventListener('click', () => {
    form.reset();
    show();
    remember();
    form.elements.find.focus();
  });
  document.querySelector('.filter-toggle').addEventListener('click', (e) => {
    e.currentTarget.setAttribute('aria-expanded', String(document.querySelector('.filters').classList.toggle('open')));
  });
  document.querySelector('#zone').textContent = texts.local;
  const made = document.querySelector('#made');
  made.textContent = clock(Date.parse(made.dateTime));
  recall();
  tellTimes();
  show();
  if (location.search) remember();
  setInterval(() => { tellTimes(); show(); }, 60_000);
}
