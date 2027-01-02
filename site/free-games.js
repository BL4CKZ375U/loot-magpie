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
const cards = [...document.querySelectorAll('.game')].map((el) => ({
  el,
  home: el.parentElement,
  ...el.dataset,
  title: el.querySelector('h3').textContent.toLowerCase(),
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

const show = () => {
  const [find, sort, store, genre] = ['find', 'sort', 'store', 'genre'].map((n) => form.elements[n].value.trim());
  const hide = form.elements.hide.checked;
  const noAi = form.elements.noai.checked;
  const now = Date.now();
  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const fits = (c) => c.end > now && !(hide && mine.has(c.key)) && !(noAi && 'ai' in c) && (!store || c.store === store) && (!genre || c.genres.split('|').includes(genre)) && words.every((w) => c.title.includes(w));
  const shown = cards.filter(fits);
  for (const c of cards) c.el.hidden = !shown.includes(c);

  // Searching, sorting and filtering give one list; otherwise each store has its own.
  const one = Boolean(words.length || sort || store || genre);
  const found = document.querySelector('#found');
  found.hidden = !one;
  if (one) found.append(...(ORDER[sort] ? [...shown].sort(ORDER[sort]) : shown).map((c) => c.el));
  else for (const c of cards) c.home.append(c.el);
  for (const part of document.querySelectorAll('.store')) part.hidden = one || !shown.some((c) => c.store === part.id);
  for (const more of document.querySelectorAll('.store details')) more.hidden = !more.querySelector('.game:not([hidden])');
  document.querySelector('.toc')?.toggleAttribute('hidden', one);
  for (const link of document.querySelectorAll('.toc a')) {
    const n = shown.filter((c) => `#${c.store}` === link.getAttribute('href')).length;
    link.querySelector('small').textContent = n;
    link.hidden = !n;
  }
  const priced = shown.filter((c) => Number(c.worth) && !('soon' in c));
  const sum = priced.reduce((n, c) => n + Number(c.worth), 0);
  document.querySelector('.count').textContent = !shown.length ? texts.none : [put(texts.count, shown.length), sum && put(texts.sum, dollars(sum))].filter(Boolean).join(' ');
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
    const draw = () => {
      el.classList.toggle('mine', mine.has(key));
      button.setAttribute('aria-pressed', String(mine.has(key)));
      button.textContent = `${mine.has(key) ? '✓ ' : ''}${texts.have}`;
    };
    button.addEventListener('click', () => {
      if (!mine.delete(key)) mine.add(key);
      save();
      draw();
      show();
    });
    draw();
    el.append(button);
  }
  form.addEventListener('submit', (e) => e.preventDefault());
  form.addEventListener('input', show);
  form.hidden = false;
  document.querySelector('#zone').textContent = texts.local;
  const made = document.querySelector('#made');
  made.textContent = clock(Date.parse(made.dateTime));
  tellTimes();
  show();
  setInterval(() => { tellTimes(); show(); }, 60_000);
}
