// Epic's own words in its 16 languages, run through the real src/content/epic.js on a made-up page
// with a made-up clock: no browser, done in a second. The clicks themselves are in tests/e2e.cjs.
// The words were read from Epic's product pages on 2027-01-01 (docs/research/epic-labels.md).
// Usage: node tests/epic-texts.cjs
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const file = process.env.FGC_EPIC_SCRIPT || path.join(__dirname, '..', 'src', 'content', 'epic.js');
const script = new vm.Script(fs.readFileSync(file, 'utf8'), { filename: file });

// get, in library, buy now, add to library, continue browsing, needs the base game, thanks, region, accept, free
const WORDS = {
  en: ['Get', 'In Library', 'Buy Now', 'Add to Library', 'Continue Browsing', 'Requires Base Game', 'Thanks for your order.', 'This content is currently unavailable in your platform or region.', 'Accept', 'Free'],
  ar: ['اقتناء', 'في المكتبة', 'اشترِ الآن', 'أضف إلى المكتبة', 'مواصلة التصفح', 'يتطلب اللعبة الأساسية', 'شكرًا لك على طلبك.', 'هذا المحتوى غير متوفر حاليًا لمنصتك أو في منطقتك.', 'قبول', 'مجانية'],
  de: ['Holen', 'In der Bibliothek', 'Jetzt kaufen', 'Zur Bibliothek hinzufügen', 'Weiterstöbern', 'Erfordert das Basisspiel', 'Vielen Dank für deine Bestellung.', 'Dieser Inhalt ist für deine Plattform oder in deiner Region derzeit nicht verfügbar.', 'Akzeptieren', 'Kostenlos'],
  'es-ES': ['Obtener', 'En la biblioteca', 'Comprar ahora', 'Añadir a la biblioteca', 'Seguir explorando', 'Se requiere el juego base', 'Gracias por tu pedido.', 'Este contenido no se encuentra actualmente disponible en tu plataforma o región.', 'Aceptar', 'Gratis'],
  'es-MX': ['Obtener', 'En la biblioteca', 'Cómpralo ya', 'Agregar a la biblioteca', 'Continuar explorando', 'Requiere el juego base', 'Gracias por tu pedido.', 'Este contenido no está disponible actualmente en tu plataforma o región.', 'Aceptar', 'Gratis'],
  fr: ['Obtenir', 'Dans la bibliothèque', 'Acheter', 'Ajouter à la bibliothèque', 'Rester dans la boutique', 'Requiert le jeu de base', 'Merci pour votre commande.', 'Ce contenu est actuellement indisponible sur votre plateforme ou dans votre région.', 'Accepter', 'Gratuit'],
  it: ['Ottieni', 'Nella libreria', 'Compra ora', 'Aggiungi alla libreria', 'Continua a esplorare', 'Richiede il gioco base', 'Ti ringraziamo per il tuo ordine.', 'Questo contenuto non è attualmente disponibile sulla tua piattaforma o nella tua regione.', 'Accetta', 'Gratis'],
  ja: ['入手', 'ライブラリに所有', '今すぐ購入', 'ライブラリに追加', '閲覧を続ける', 'ゲーム本編が必要です', 'ご注文いただきありがとうございます。', 'このコンテンツはお客様のプラットフォームまたは地域では現在ご利用になれません。', '承諾', '無料'],
  ko: ['받기', '라이브러리에 있음', '지금 구매', '라이브러리에 추가', '둘러보기', '기본 게임 필요', '주문해 주셔서 감사합니다.', '본 게임의 대한민국 출시 절차를 확인 또는 준비 중입니다.', '수락', '무료'],
  pl: ['Zdobądź', 'W bibliotece', 'Kup teraz', 'Dodaj do biblioteki', 'Kontynuuj przeglądanie', 'Wymagana podstawowa wersja gry', 'Dziękujemy za zamówienie.', 'Produkt jest obecnie niedostępny na Twojej platformie lub w Twoim regionie.', 'Zaakceptuj', 'Bezpłatne'],
  'pt-BR': ['Obter', 'Na Biblioteca', 'Compre agora', 'Adicionar à Biblioteca', 'Continuar navegando', 'É necessário ter o jogo base', 'Agradecemos seu pedido.', 'Este conteúdo está indisponível no momento em sua plataforma ou região.', 'Aceitar', 'Grátis'],
  ru: ['Получить', 'В библиотеке', 'Купить сейчас', 'Добавить в библиотеку', 'Посмотреть ещё', 'Необходима базовая версия игры', 'Спасибо за заказ.', 'Этот контент в настоящее время недоступен на вашей платформе или в вашем регионе.', 'Принять', 'Бесплатно'],
  th: ['ดาวน์โหลด', 'ในไลบรารี', 'ซื้อเลยตอนนี้', 'เพิ่มไปยังไลบรารี', 'เรียกดูต่อ', 'ต้องมีตัวเกมหลัก', 'ขอบคุณสำหรับคำสั่งซื้อ', 'ขณะนี้เนื้อหานี้ไม่พร้อมให้บริการบนแพลตฟอร์มหรือในภูมิภาคของคุณ', 'ตอบรับ', 'ฟรี'],
  tr: ['Al', 'Kütüphanede', 'Hemen Kap', 'Kütüphaneye Ekle', 'Göz atmaya devam et', 'Temel Oyun gerekir', 'Siparişin için teşekkürler.', 'Bu içerik şu anda platformunda veya bölgende mevcut değil.', 'Kabul Et', 'Ücretsiz'],
  'zh-CN': ['获取', '已在库中', '立即购买', '添加到库', '继续浏览', '需要基础游戏', '谢谢您的购买。', '内容品当前在您所在平台或地区不可用。', '接受', '免费'],
  'zh-Hant': ['獲取', '在收藏庫中', '立即購買', '新增至收藏庫', '繼續瀏覽', '需要主遊戲', '感謝訂購。', '此內容目前並未在你所使用的平台或你所在的地區中開放。', '接受', '免費'],
};

/**
 * Runs the script on a page and returns its result, what it clicked and what it asked the user.
 * `signedIn`: what the page's header says, or a function of the seconds passed and the page loads so far.
 * `data`: what the background sends along, such as `askLater`.
 * `buttons`: labels, or a function of the seconds passed. `total`: [label, value] of a "Total" line.
 */
async function run({ buttons = [], body = '', gate = null, total = null, frame = false, seconds = 300, signedIn = true, mode = 'claim', data }) {
  let now = 1_800_000_000_000;
  const start = now;
  const out = { clicked: [], asked: [], loads: 1 };
  const node = (words, more = {}) => ({
    innerText: words, tagName: 'DIV', children: [], parentElement: null,
    closest: () => null, querySelector: () => null, getAttribute: () => null, hasAttribute: () => false, ...more,
  });
  const shown = () => (typeof buttons === 'function' ? buttons((now - start) / 1000, out.loads) : buttons).map((l) => node(l));
  const row = total && node(total.join(' '));
  const cells = total ? total.map((w) => node(w, { parentElement: row })) : [];
  const pageText = () => [body, ...(total || []), ...shown().map((b) => b.innerText)];
  const document = {
    get body() { return node(pageText().join(' ')); },
    querySelector: (s) => (s === 'egs-navigation' ? node('', { getAttribute: () => String(typeof signedIn === 'function' ? signedIn((now - start) / 1000, out.loads) : signedIn) }) : gate && s === 'section[data-testid="content-gate"]' ? node(gate) : null),
    querySelectorAll: (s) => (s === 'body *' ? cells : s === 'button' || s.includes('_sidebarBuyButton_') ? shown() : []),
    createTreeWalker: () => {
      const list = pageText();
      const walker = { currentNode: null, nextNode: () => (list.length ? (walker.currentNode = { parentElement: node(''), textContent: list.shift() }) : null) };
      return walker;
    },
  };
  const stop = new Error('out of time');
  const sleep = async (ms) => {
    now += ms;
    if (now - start > seconds * 1000) throw stop;
  };
  const text = (el) => (el?.innerText || '').replace(/\s+/g, ' ').trim();
  let result;
  const FGC = {
    sleep, text, visible: () => true, isDisabled: () => false, byText: () => [], detectCaptcha: () => false, handleCaptcha: async () => false,
    paused: () => 0, log: () => {}, ordering: () => {}, attentionDone: () => {}, attention: (why) => out.asked.push(why), click: (el) => out.clicked.push(text(el)),
    AFTER_CAPTCHA_MS: 30_000,
    waitFor: async (fn, { timeout, interval }) => {
      for (const end = now + timeout; now < end; await sleep(interval)) { const v = fn(); if (v) return v; }
      return null;
    },
    run: (handler) => (result = handler({ id: 'task-1', mode, data, item: { title: 'Hollow Lantern' } })),
  };
  const window = {};
  window.top = frame ? {} : window;
  const location = { hostname: 'store.epicgames.com', pathname: frame ? '/checkout' : '/en-US/p/hollow-lantern', reload: () => { reload = true; } };
  // The tab's storage outlives a reload; a value from an earlier claim in it must not count.
  const stored = new Map([['fgcEpicReloaded', 'task-0']]);
  const sessionStorage = { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, String(v)), removeItem: (k) => stored.delete(k) };
  let reload;
  do {
    reload = false;
    script.runInNewContext({ FGC, window, document, location, sessionStorage, NodeFilter: { SHOW_TEXT: 4 }, Date: { now: () => now } });
    out.result = await result.catch((e) => { if (e !== stop) throw e; return null; });
    if (reload) { out.loads++; now += 2000; }
  } while (reload && out.loads < 6);
  out.seconds = (now - start) / 1000;
  return out;
}

const failures = [];
let checks = 0;
const check = (name, ok, seen) => {
  checks++;
  if (!ok) failures.push(`${name}: ${JSON.stringify(seen)}`);
};

(async () => {
  for (const [lang, [get, owned, buy, add, leave, base, thanks, region, accept, free]] of Object.entries(WORDS)) {
    let r = await run({ buttons: [get], seconds: 20 });
    check(`${lang}: "${get}" is pressed`, r.clicked[0] === get, r);
    r = await run({ buttons: [owned] });
    check(`${lang}: "${owned}" is owned`, r.result?.status === 'owned' && !r.clicked.length, r);
    r = await run({ buttons: [buy] });
    check(`${lang}: "${buy}" isn't free`, r.result?.status === 'notFree' && !r.clicked.length, r);
    r = await run({ buttons: [base] });
    check(`${lang}: "${base}" needs the base game`, r.result?.status === 'unavailable' && /base game/.test(r.result.message) && !r.clicked.length, r);
    // The page may say so for a moment, before it knows the library.
    r = await run({ buttons: (s) => (s < 3 ? [base] : [get]), seconds: 20 });
    check(`${lang}: "${base}" for a moment, then "${get}"`, r.clicked[0] === get, r);
    r = await run({ gate: region });
    check(`${lang}: the region text`, r.result?.status === 'unavailable' && /region/.test(r.result.message) && !r.asked.length, r);

    // The checkout.
    r = await run({ frame: true, body: thanks });
    check(`${lang}: "${thanks}" is a finished order`, r.result?.status === 'claimed', r);
    r = await run({ frame: true, buttons: [leave] });
    check(`${lang}: "${leave}" ends the checkout`, r.result?.status === 'error' && /without an order/.test(r.result.message) && r.seconds < 30 && !r.clicked.length, r);
    r = await run({ frame: true, body: region, buttons: [leave] });
    check(`${lang}: the checkout ends on the region text`, r.result?.status === 'unavailable' && !r.clicked.length, r);
    r = await run({ frame: true, buttons: [add], total: ['Total', free], seconds: 5 });
    check(`${lang}: "${free}" is free`, r.clicked[0] === add, r);
    r = await run({ frame: true, buttons: [accept], seconds: 5 });
    check(`${lang}: "${accept}" is answered without a price`, r.clicked[0] === accept, r);
    // Words we don't know around a price: nothing is pressed, whatever else the page offers.
    r = await run({ frame: true, body: 'Blirp 20,00 €', buttons: [accept, 'Zorbl'] });
    check(`${lang}: "${accept}" next to a price`, !r.clicked.length, r);
  }

  // Every way a price is written in these languages (what Intl gives, and what Epic's pages show).
  // With no word for "Total" that we know, each must keep the order button from being pressed.
  const PRICES = [
    'US$13.99*', '$13,99*', '13,99 USD*', '13,99 $US*', 'USD 13.99*', 'US$ 13,99*', '13,99 $*', // seen on Epic's pages
    '20 US$', '20 $US', '20 CA$', '20 AU$', '20 SAR', '٢٠ US$', '١٩٫٩٩ US$', '\u200f١٬٩١٩٫٩٩\u00a0US$', '\u200f١٩٫٩٩\u00a0ر.س.\u200f', '\u200f٢٠\u00a0ج.م.\u200f',
    '\u200f١٫٥٠٠\u00a0د.ك.\u200f', '\u200f1.500\u00a0د.ك.\u200f', '\u200f20\u00a0د.ج.\u200f', '٢٠ ر.س', '\u200f\u06f2\u06f0\u00a0ر.س', '฿599.00', '599 บาท', '฿599', '๕๙๙ บาท', '฿๕๙๙.๐๐',
    '20 US$ 0 US$', '20 \u200fUS$', '20 US\u200f$', 'ر.\u200fس ٢٠',
  ];
  for (const price of PRICES) {
    for (const [lang, add] of [['en', 'Add to Library'], ['ar', 'أضف إلى المكتبة'], ['th', 'เพิ่มไปยังไลบรารี']]) {
      let r = await run({ frame: true, body: `Blirp ${price}`, buttons: [add] });
      check(`${lang}: "${price}" isn't free`, !r.clicked.length, r);
      r = await run({ frame: true, total: ['Total', price], buttons: [add] });
      check(`${lang}: "${price}" as the total isn't free`, !r.clicked.length, r);
    }
  }
  // An amount right after a word, with nothing or only a direction mark between them.
  for (const price of [
    'Blirp\u200f20 SAR', 'المبلغ\u200f٢٠ ر.س', 'السعر٢٠ ر.س', 'ราคา599 บาท', 'ราคา๕๙๙บาท', 'ราคา20 US$', 'ราคาUSD 20', '価格2000円', '价格128元', '가격20000원',
  ]) {
    const r = await run({ frame: true, body: price, buttons: ['Add to Library'] });
    check(`"${price}" isn't free`, !r.clicked.length, r);
  }
  for (const zero of ['$0.00', '0,00 €', '٠٫٠٠ US$', '\u200f٠٫٠٠\u00a0ر.س.\u200f', '฿0.00', 'US$0.00']) {
    const r = await run({ frame: true, total: ['Total', zero], buttons: ['Add to Library'], seconds: 10 });
    check(`"${zero}" as the total is free`, r.clicked[0] === 'Add to Library', r);
  }

  // A free order among names with numbers in them: still free.
  {
    const r = await run({ frame: true, total: ['Total', 'US$0.00'], body: 'WRC 10 US$0.00', buttons: ['Add to Library'], seconds: 10 });
    check('a number in a name before a zero price', r.clicked[0] === 'Add to Library', r);
    const n = await run({ frame: true, body: 'You may also like: WRC 10 US$0.00. IP 10.20.30.40', buttons: ['Add to Library'], seconds: 15 });
    check('a number in a name isn\'t a price', n.clicked[0] === 'Add to Library', n);
    for (const body of ['BL4CK 7', 'Player2 SAR', 'Игрок7 руб', 'أضف إلى المكتبة. في 20 لعبة']) {
      const m = await run({ frame: true, body, buttons: ['Add to Library'], seconds: 15 });
      check(`no price in "${body}"`, m.clicked[0] === 'Add to Library', m);
    }
  }

  // A gate about age, with the word for the region in it: the user is asked, nothing is decided.
  for (const gate of [
    'Due to local regulations, you need to verify your age to access this content', 'Enter your date of birth to continue',
    'Dieses Spiel ist in deiner Region ab 18 Jahren. Inhalte sind nicht für alle geeignet.',
    '依據你所在地區的規定，你需要驗證年齡', '대한민국 법률에 따라 연령 확인이 필요합니다.',
  ]) {
    const r = await run({ gate, seconds: 900 });
    check(`asks the user: ${gate}`, r.asked[0] === 'epicGate' && r.result?.status === 'needsAttention', r);
    // With other games still to claim: back at once, without asking.
    const later = await run({ gate, seconds: 900, data: { askLater: true } });
    check(`asks later: ${gate}`, !later.asked.length && !later.clicked.length && later.result?.status === 'needsAttention' && later.seconds < 30, later);
  }

  // The header says "signed out": only believed when it lasts, and after one more load of the page.
  {
    const get = ['Get'];
    let r = await run({ buttons: get, signedIn: false });
    check('signed out', r.result?.status === 'notLoggedIn' && r.loads === 2 && r.seconds > 25 && r.seconds < 60 && !r.clicked.length, r);
    r = await run({ buttons: get, signedIn: (s) => s > 12, seconds: 40 });
    check('signed in after 12 s', r.clicked[0] === 'Get' && r.loads === 1, r);
    r = await run({ buttons: get, signedIn: (s, loads) => loads > 1, seconds: 60 });
    check('signed in after loading the page again', r.clicked[0] === 'Get' && r.loads === 2, r);
    r = await run({ buttons: get, signedIn: (s, loads) => loads > 1 && s > 28, seconds: 60 });
    check('signed in a while after loading the page again', r.clicked[0] === 'Get' && r.loads === 2, r);
    // Signed out, the page shows "Get" for a game you own. Its button follows the header a little later.
    r = await run({ buttons: (s) => (s > 14 ? ['In Library'] : get), signedIn: (s) => s > 12 });
    check('an owned game, signed in after 12 s', r.result?.status === 'owned' && !r.clicked.length, r);
    // The header changes its mind late: never "Get" while it says signed out.
    r = await run({ buttons: (s) => (s < 30 ? [] : get), signedIn: (s, loads) => loads === 1 && s < 30 });
    check('signed out late', r.result?.status === 'notLoggedIn' && r.loads === 2 && !r.clicked.length, r);
    r = await run({ buttons: get, signedIn: false, mode: 'verify' });
    check("the library check can't tell, and doesn't load the page again", r.result?.status === 'error' && r.loads === 1 && r.seconds < 10 && !r.clicked.length, r);
  }

  for (const f of failures) console.log(`FAIL  ${f.slice(0, 300)}`);
  console.log(`${checks - failures.length}/${checks} passed`);
  process.exit(failures.length ? 1 : 0);
})();
