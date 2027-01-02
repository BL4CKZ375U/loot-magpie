// Epic Games Store: product page -> "Get" -> checkout (iframe) -> "Add to Library".
// Safety: the checkout is only confirmed when the order is clearly free (see orderIsFree).
// An amount we can't explain means no click.
FGC.run(async (task) => {
  const { waitFor, byText, click, text, sleep, isDisabled, visible } = FGC;
  const inFrame = window !== window.top;
  // 'verify' (after a claim): only reads the product page's button, never clicks.
  if (task.mode !== 'claim' && task.mode !== 'verify') return inFrame ? null : { status: 'error', message: 'Unsupported mode' };
  if (task.mode === 'verify' && inFrame) return null;

  const set = (list) => new Set(list.map((s) => s.toLowerCase()));
  // Signed-in accounts get Epic's pages in the account's language, whatever the URL says,
  // so the labels cover the store's 16 languages (en, de, es, fr, it, pl, pt-BR, ru, tr,
  // zh-CN, zh-Hant, ja, ko, ar, th). A label missing here means no click, never a wrong one;
  // a paid-order or "Total" label added here only makes the price check stricter.
  // Epic's own words, read from its product pages: docs/research/epic-labels.md. The others were
  // guesses or older labels, and stay in case the checkout still uses them.
  const L = {
    get: set([
      'Get', 'Holen', 'Erhalten', 'Obtener', 'Obtenir', 'Ottieni', 'Zdobądź', 'Pobierz', 'Obter', 'Получить', 'Al', 'Ücretsiz Al',
      '获取', '獲取', '取得', '入手', '入手する', '받기', 'احصل عليه', 'اقتناء', 'รับ',
      'ดาวน์โหลด', // also Thai for "Download", so only ever looked for in the buy area (findGet)
    ]),
    owned: set([
      'In Library', 'Owned', 'In der Bibliothek', 'En la biblioteca', 'Dans la bibliothèque', 'Nella libreria',
      'W bibliotece', 'Na Biblioteca', 'В библиотеке', 'Kütüphanede', '已在库中', '库中', '在收藏庫中', 'ライブラリに所有',
      'ライブラリ内', '라이브러리에 있음', 'في المكتبة', 'อยู่ในคลัง', 'ในไลบรารี',
    ]),
    buyNow: set([
      'Buy Now', 'Jetzt kaufen', 'Comprar ahora', 'Acheter', 'Acheter maintenant', 'Compra ora', 'Acquista ora', 'Kup teraz',
      'Compre agora', 'Comprar agora', 'Купить сейчас', 'Şimdi Satın Al', '立即购买', '立即購買', '今すぐ購入', '지금 구매',
      'اشترِ الآن', 'ซื้อเลย', 'ซื้อเลยตอนนี้', 'Cómpralo ya', 'Hemen Kap',
    ]),
    // An add-on whose base game isn't in the library.
    needsBase: set([
      'Requires Base Game', 'Erfordert das Basisspiel', 'Se requiere el juego base', 'Requiere el juego base', 'Requiert le jeu de base',
      'Richiede il gioco base', 'Wymagana podstawowa wersja gry', 'É necessário ter o jogo base', 'Необходима базовая версия игры',
      'Temel Oyun gerekir', '需要基础游戏', '需要主遊戲', 'ゲーム本編が必要です', '기본 게임 필요', 'يتطلب اللعبة الأساسية', 'ต้องมีตัวเกมหลัก',
    ]),
    freeOrder: set([
      'Add to Library', 'Zur Bibliothek hinzufügen', 'Añadir a la biblioteca', 'Agregar a la biblioteca',
      'Ajouter à la bibliothèque', 'Aggiungi alla libreria', 'Dodaj do biblioteki', 'Adicionar à Biblioteca',
      'Добавить в библиотеку', 'Kütüphaneye Ekle', '添加到库', '新增至收藏庫', 'ライブラリに追加', '라이브러리에 추가',
      'إضافة إلى المكتبة', 'أضف إلى المكتبة', 'เพิ่มไปยังคลัง', 'เพิ่มไปยังไลบรารี',
      '加入資料庫', // not Epic's own: a browser's translation of the English page
    ]),
    paidOrder: set([
      'Place Order', 'Bestellung aufgeben', 'Realizar pedido', 'Passer la commande', 'Effettua ordine', 'Złóż zamówienie',
      'Fazer pedido', 'Разместить заказ', 'Оформить заказ', 'Sipariş Ver', '下订单', '下單', '下訂單', '注文する', '주문하기',
      'تقديم الطلب', 'สั่งซื้อ',
      // Seen in English while the price was still loading; the others are our own words.
      'Pay Now', 'Jetzt bezahlen', 'Jetzt zahlen', 'Pagar ahora', 'Payer maintenant', 'Paga ora', 'Zapłać teraz', 'Pagar agora', 'Оплатить сейчас', 'Оплатить', 'Şimdi Öde', '立即付款', '立即支付', '今すぐ支払う', '지금 결제', 'ادفع الآن', 'ชำระเงินตอนนี้', 'ชำระเงินเลย',
    ]),
    // Confirmations around the order: the EU's right of withdrawal, "Device not supported",
    // mature content. Most of the languages other than English are our own
    // translations, not confirmed on Epic's pages. "OK", "Confirm" and "Next" stay out: they could mean anything.
    accept: set([
      'I Accept', 'I Agree', 'Accept', 'Continue', 'Yes, continue', 'Got it',
      'Ich akzeptiere', 'Ich stimme zu', 'Akzeptieren', 'Zustimmen', 'Weiter', 'Fortfahren', 'Ja, fortfahren', 'Verstanden',
      'Acepto', 'Estoy de acuerdo', 'Aceptar', 'Continuar', 'Sí, continuar', 'Entendido',
      "J'accepte", 'J’accepte', 'Accepter', 'Continuer', 'Oui, continuer', "J'ai compris", 'J’ai compris',
      'Accetto', 'Accetta', 'Continua', 'Sì, continua', 'Ho capito',
      'Akceptuję', 'Zgadzam się', 'Akceptuj', 'Zaakceptuj', 'Kontynuuj', 'Tak, kontynuuj', 'Rozumiem',
      'Aceito', 'Eu aceito', 'Concordo', 'Aceitar', 'Sim, continuar', 'Entendi',
      'Я принимаю', 'Принимаю', 'Я согласен', 'Принять', 'Продолжить', 'Да, продолжить', 'Понятно',
      'Kabul Ediyorum', 'Kabul Et', 'Devam Et', 'Evet, devam et', 'Anladım',
      '我接受', '我同意', '接受', '同意', '继续', '是，继续', '知道了', '繼續', '是，繼續',
      '同意する', '同意します', '承諾', '続行', '続行する', '続ける', 'はい、続行する',
      '동의합니다', '동의함', '동의', '수락', '계속', '계속하기', '예, 계속',
      'أوافق', 'أقبل', 'قبول', 'متابعة', 'استمرار', 'نعم، متابعة',
      'ฉันยอมรับ', 'ยอมรับ', 'ตอบรับ', 'ดำเนินการต่อ', 'ใช่ ดำเนินการต่อ', 'เข้าใจแล้ว',
    ]),
    // The way out of a checkout that ended on a message (seen in English only; the others are the
    // product page's words for it). Never pressed.
    leave: set([
      'Continue browsing', 'Weiterstöbern', 'Seguir explorando', 'Continuar explorando', 'Rester dans la boutique',
      'Continua a esplorare', 'Kontynuuj przeglądanie', 'Continuar navegando', 'Посмотреть ещё', 'Göz atmaya devam et',
      '继续浏览', '繼續瀏覽', '閲覧を続ける', '둘러보기', 'مواصلة التصفح', 'เรียกดูต่อ',
    ]),
    retry: set(['Try again']),
  };
  // "Not available in your region" on the page's gate: both words in one sentence, in either order.
  // They match Epic's own sentence in its 16 languages (tests/epic-texts.cjs) and our guesses at
  // others. An unknown text asks the user.
  const REGION_GATE = [
    ['your (platform or )?region', "\\bunavailable|(not|n['’]t) (currently )?available"],
    ['region', 'nicht (verfügbar|erhältlich)'],
    ['regi[oó]n', 'no (está |se encuentra )?(actualmente )?disponible'],
    ['région', 'indisponible|pas (encore )?disponible'],
    ['regione|area geografica', 'non (è |sono )?(ancora |attualmente )?disponibil'],
    ['region', 'niedostępn|nie jest dostępn'],
    ['região', 'indisponível|não (está |se encontra )?disponível'],
    ['регион', 'недоступ|не доступ'],
    ['bölge', 'kullanılamıyor|kullanılabilir değil|mevcut değil|sunulmuyor'],
    ['地区|地區|区域|區域', '不可用|不提供|无法使用|無法使用|不支持|不支援|无法提供|無法提供'],
    ['地區中開放', '並未'],
    ['地域', '利用できません|利用いただけません|利用になれません|入手できません|提供されていません'],
    ['지역', '(이용|사용|구매)(할|하실) 수 없|제공되지 않'],
    ['대한민국', '출시 절차'], // Korean only: the game's release in Korea is still being prepared
    ['منطقت', 'غير (متوفر|متاح)'],
    ['ภูมิภาค', 'ไม่พร้อม|ไม่สามารถ|ไม่มีให้'],
  ].map(([region, no]) => new RegExp(`(${region})[^.!?。]{0,60}(${no})|(${no})[^.!?。]{0,60}(${region})`, 'i'));
  const label = (el) => text(el).toLowerCase();
  // The cookie banner is a dialog too, with the same words on its buttons. That choice is the user's.
  const answerable = (b) => L.accept.has(label(b)) && !isDisabled(b) && !b.closest('[id*="onetrust" i], [id*="cookie" i], [class*="cookie" i]');
  // When a claim is stuck, the log names the buttons nobody pressed, so a label missing above shows
  // up in Copy diagnostics. Only dialog and order buttons: any other could name the account or a
  // payment method.
  let stuckLogged = false;
  function logStuck(started, buttons) {
    if (stuckLogged || Date.now() - started - FGC.paused() < 45_000) return;
    stuckLogged = true;
    const labels = [...new Set(buttons
      .filter((b) => b.closest('[role="dialog"], [role="alertdialog"], [class*="modal" i], button[class*="payment-order" i], button[class*="confirm" i]'))
      .filter((b) => !b.closest('header, nav, [class*="header" i], [class*="account" i], [class*="user" i]') && !b.hasAttribute('aria-haspopup'))
      .map(text)
      .filter((l) => l && l.length <= 40 && !/[\d@]/.test(l)))].slice(0, 6);
    if (labels.length) FGC.log(`still waiting, buttons shown: ${labels.join(', ')}`);
  }
  // An add-on whose base game you don't own: Epic refuses the order. That won't change
  // by retrying, so it's "unavailable" (you can still use "Try anyway").
  const NEEDS_BASE =
    /(you )?(must|need to) own the base game|requires? (you to own )?the base game (to|in order to) (purchase|get|buy|claim)|base game (is )?required to (purchase|get|claim)/i;
  // Other languages: only the whole "Thanks for your order". Their "It's all yours" can be as short
  // as "Done", or be part of a game's description.
  const done = new RegExp([
    "thanks for your order|thank you for your order|it[’']s all yours|has been added to your library|order (is )?complete",
    'vielen dank für deine bestellung|gracias por tu pedido|merci pour votre commande|ti ringraziamo per il tuo ordine',
    'dziękujemy za zamówienie|agradecemos seu pedido|спасибо за заказ|siparişin için teşekkürler',
    '谢谢您的购买|感謝訂購|ご注文いただきありがとうございます|주문해 주셔서 감사합니다|شكرًا لك على طلبك|ขอบคุณสำหรับคำสั่งซื้อ',
  ].join('|'), 'i');
  const launcherPrompt =
    '#launcher-onboard-install-prompt-title, #launcher-onboard-rewards-intro-title, #launcher-onboard-install-retry-title';

  // Only with the setting on: Epic's sign-in page can still offer the account used before, as one
  // card to click. Once per claim, and never anything else on that page: no password, no check.
  const SIGN_IN_TRIED = 'fgcEpicSignIn';
  async function useRememberedAccount() {
    if (sessionStorage.getItem(SIGN_IN_TRIED) === task.id) return false;
    const cards = () => [...document.querySelectorAll('[id^="account-"]')].filter((c) => visible(c) && !c.parentElement?.closest('[id^="account-"]'));
    await waitFor(() => FGC.detectCaptcha() || cards().length, { timeout: 20_000 });
    await sleep(1000); // the rest of the list
    const found = cards();
    if (FGC.detectCaptcha() || found.length !== 1) {
      FGC.log(found.length > 1 ? 'Epic remembers several accounts, so none was picked' : 'Epic offers no account to pick');
      return false;
    }
    sessionStorage.setItem(SIGN_IN_TRIED, task.id);
    FGC.log('signed out: picking the account Epic remembers');
    click(found[0]);
    await sleep(30_000); // Epic goes back to the store, which ends this script
    return false;
  }

  // Login page: the session has expired.
  if (/^(\/[a-z]{2}(-[a-z]{2})?)?\/(id\/)?login(\/|$)/i.test(location.pathname)) {
    if (inFrame) return null;
    if (task.mode === 'claim' && task.data?.rememberedAccount === true) await useRememberedAccount();
    return { status: 'notLoggedIn' };
  }

  /* ---------------------------------------------------------- checkout */
  // Arabic, Persian, Thai and full-width digits read as 0-9, and Arabic separators as "." and ",",
  // so a price written with them still counts as a price. Invisible direction marks become `mark`.
  const digits = (s, mark = '') => s
    .replace(/[\u0660-\u0669\u06f0-\u06f9\u0e50-\u0e59\uff10-\uff19]/g, (d) => {
      const code = d.charCodeAt(0);
      return String(code - [0x660, 0x6f0, 0xe50, 0xff10].findLast((zero) => zero <= code));
    })
    .replace(/\u066b/g, '.')
    .replace(/\u066c/g, ',')
    .replace(/[\u200e\u200f\u061c]/g, mark);
  // The value next to a "Total" label: its own row first, then `levels` up.
  const totalRow = (el, levels = 2) => {
    for (let node = el.parentElement, i = 0; node && i < levels; node = node.parentElement, i++) {
      const rest = digits(text(node).replace(text(el), '').trim());
      if (rest) return rest.slice(0, 40);
    }
    return '';
  };
  const TOTAL = new RegExp(`^(${[
    'total|order total|grand total|total due|amount due', 'gesamt|gesamtsumme|gesamtbetrag|gesamtpreis|insgesamt|summe|zu zahlen',
    'total a pagar|total del pedido|importe total|monto total', 'total à payer|montant total|total de la commande|total général',
    'totale|totale ordine|totale da pagare|importo totale', 'razem|suma|łącznie|do zapłaty|kwota całkowita', 'total do pedido|valor total',
    'итого|всего|итоговая сумма|общая сумма|к оплате', 'toplam|genel toplam|toplam tutar|ödenecek tutar',
    '合計|合計金額|お支払い金額|ご請求額', '合计|总计|总额|订单总额|应付总额|應付總額|總計|總額|訂單總額', '총계|합계|총액|총 금액|결제 금액|총 결제 금액',
    'الإجمالي|المجموع|المبلغ الإجمالي|إجمالي الطلب', 'ยอดรวม|รวม|รวมทั้งหมด|ยอดรวมทั้งหมด|ยอดชำระ',
  ].join('|')})(\\s*\\([^)]{1,20}\\))?\\s*[:：]?$`, 'i');
  const FREE_WORD = /^(free|kostenlos|gratis|gratuit|gratuito|grátis|darmowe|bezpłatnie|bezpłatne|za darmo|бесплатно|ücretsiz|免费|免費|無料|무료|مجاني|مجانية|مجانًا|ฟรี)$/i;
  const totalLabels = () => [...document.querySelectorAll('body *')].filter((el) => !el.children.length && TOTAL.test(text(el)));
  const paidTotal = () => {
    for (const el of totalLabels()) {
      const rest = totalRow(el);
      if (FREE_WORD.test(rest)) continue;
      if (/[1-9]/.test(rest.replace(/[^\d]/g, ''))) return rest.match(/[^\s\d]*\s?\d[\d.,\s]*\S*/)?.[0].trim() || rest;
    }
    return false;
  };
  const freeTotal = () => totalLabels().some((el) => {
    const rest = totalRow(el, 4);
    return FREE_WORD.test(rest) || /^\D*0+([.,]0+)?\D*$/.test(rest);
  });

  // Every amount of money in the checkout, also in a folded-up order summary: with a currency
  // sign or a known currency code, or written with two decimals. Too much counted here only makes
  // the check stricter, but names must not count: "BL4CK" isn't 4 BL, and "Bloons TD 6" isn't 6 TD.
  const CODES = `(?:${Intl.supportedValuesOf('currency').join('|')}|TL|RM|R[ps]|SFr|Fr|SR|QR|DH|KD|BD|[Kk]r|K[Čč]|zł|Ft|[Ll]ei|руб|р\\.|บาท)`;
  const ARABIC_CODE = '[\\u0621-\\u064a]{1,2}\\.\\s?[\\u0621-\\u064a]{1,2}';
  const CODE = `(?:${CODES}|${ARABIC_CODE})`;
  // What makes the next number part of a name. Other scripts write an amount right after a word.
  const IN_NAME = '(?<![\\p{Script=Latin}\\p{Script=Cyrillic}\\p{N}_])';
  const NUMBER = "(\\d[\\d.,'\\s]*)";
  const AMOUNT = new RegExp(
    `([-−–]\\s*)?(?:\\p{Sc}\\s*([-−–]\\s*)?${NUMBER}` +
    `|(?:${IN_NAME}${CODES}|(?<![\\p{L}\\p{N}_])${ARABIC_CODE})\\.?\\s*([-−–]\\s*)?${NUMBER}(?![\\p{L}\\p{N}_])` +
    `|${NUMBER}\\s*\\p{Sc}` +
    `|${IN_NAME}${NUMBER}\\s*[A-Z]{1,3}\\p{Sc}(?!\\d)` + // "20 US$", but not the 10 of "WRC 10 US$0.00"
    `|${IN_NAME}${NUMBER}\\s*(?:${CODE}(?!\\p{L})|円|元|원)` +
    `|(\\d[\\d.,'\\s]*[.,]\\d{2})(?![\\d.,]))`, 'gu');
  // Epic's checkout also shows your IP address, which can look like an amount ("10.20.30.40"),
  // and the game's title, which can hold any number. A title without letters stays in: taking the
  // "9" of a game called "9" out of "$9.99" would hide its price.
  const IP = /(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d.])/g;
  const fullTitle = (task.item?.title || '').replace(/\s+/g, ' ').trim();
  const title = /\p{L}/u.test(fullTitle) ? fullTitle : '';
  const withoutTitle = (s) => (title ? s.replace(/\s+/g, ' ').split(title).join(' | ') : s);
  // Read twice: a direction mark can stand inside an amount, or be all there is between it and a word.
  const amountsIn = (s) => ['', ' '].flatMap((mark) => [...digits(withoutTitle(s || ''), mark).replace(IP, ' | ').matchAll(AMOUNT)])
    .map((m) => ({ off: !!(m[1] || m[2] || m[4]), value: Number((m[3] || m[5] || m[6] || m[7] || m[8] || m[9]).replace(/\D/g, '')) }));
  function amounts() {
    const found = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const el = walk.currentNode.parentElement;
      if (!el || /^(script|style|noscript|template)$/i.test(el.tagName)) continue;
      found.push(...amountsIn(walk.currentNode.textContent));
    }
    return found;
  }
  // The page's whole text too: a price can be split over elements, as in "€", "19", "99".
  const anyPrice = () => amounts().some((a) => a.value) || amountsIn(text(document.body)).some((a) => a.value);
  // Is it certain that this order costs nothing? A recognised total of zero; or, when the word for
  // "Total" isn't known, a discount as large as the highest price next to an amount of zero; or no
  // money anywhere, for long enough that the page isn't just still loading.
  let noMoneySince = 0;
  function orderIsFree() {
    if (paidTotal()) return false;
    if (freeTotal()) return true;
    const all = amounts();
    const highest = Math.max(0, ...all.filter((a) => !a.off).map((a) => a.value));
    if (!anyPrice()) {
      noMoneySince ||= Date.now();
      return Date.now() - noMoneySince > 5000;
    }
    noMoneySince = 0;
    return highest > 0 && all.some((a) => a.off && a.value === highest) && all.some((a) => !a.value);
  }

  // Epic's own block after many claims (seen in English only; elsewhere it stays an ordinary error).
  const LIMIT = /unable to (download|claim|get) any more free (games|items)/i;
  const limited = { status: 'limited', message: "Epic isn't giving this account more free games for now. Trying again tomorrow" };

  async function checkout() {
    const started = Date.now();
    const end = started + 4 * 60_000;
    let clickedAt = 0;
    let pressAgainAt = 0;
    let paidSeenAt = 0;
    let pricedSince = 0;
    let unclearSince = 0;
    let orderSeen = false;
    let endedSince = 0;
    while (Date.now() < end + FGC.paused()) {
      // Solving the check sends the order on: pressing again right away would start it over.
      if (await FGC.handleCaptcha()) {
        endedSince = 0;
        if (clickedAt) pressAgainAt = Date.now() + FGC.AFTER_CAPTCHA_MS;
      }
      if (LIMIT.test(text(document.body))) return limited;
      if (done.test(text(document.body))) return { status: 'claimed' };
      if (NEEDS_BASE.test(text(document.body))) {
        return { status: 'unavailable', message: 'Epic needs the base game first (this is an add-on)' };
      }

      const buttons = [...document.querySelectorAll('button')].filter(visible);
      const free = buttons.find(
        (b) => !isDisabled(b) && L.freeOrder.has(label(b)) && !b.querySelector('.payment-loading--loading')
      );
      const paid = buttons.find((b) => L.paidOrder.has(label(b)));
      const total = paidTotal();
      const isFree = orderIsFree();
      logStuck(started, buttons);

      // Confirmations are only answered while nothing suggests a price: an order button or an
      // amount without a clearly free order counts as one.
      const ordering = buttons.some((b) => L.freeOrder.has(label(b)) || L.paidOrder.has(label(b)));
      if (isFree || (!total && !ordering && !anyPrice())) for (const b of buttons) if (answerable(b)) click(b);
      // The normal price can show for a moment before the discount arrives. Nothing is pressed meanwhile.
      if (total && (free || paid)) {
        pricedSince ||= Date.now();
        if (Date.now() - pricedSince > 8000) return { status: 'notFree', message: `Not free for you (total ${total})` };
        await sleep(1000);
        continue;
      }
      pricedSince = 0;
      if (free) {
        if (isFree) {
          unclearSince = 0;
          if (Date.now() > pressAgainAt) {
            clickedAt = Date.now();
            pressAgainAt = clickedAt + 10_000;
            FGC.log('confirming the free order');
            FGC.ordering();
            click(free);
          }
        } else {
          unclearSince ||= Date.now();
          if (Date.now() - unclearSince > 20_000) {
            return { status: 'error', message: "The checkout doesn't clearly say the order is free, so nothing was ordered. Check it on Epic's page" };
          }
        }
      } else if (paid) {
        // Older checkout: "Place Order" only with an explicit free total.
        if (freeTotal() && !isDisabled(paid)) {
          if (Date.now() > pressAgainAt) {
            clickedAt = Date.now();
            pressAgainAt = clickedAt + 10_000;
            FGC.log('placing the free order');
            FGC.ordering();
            click(paid);
          }
        } else if (!paidSeenAt) {
          paidSeenAt = Date.now();
        } else if (Date.now() - paidSeenAt > 60_000) {
          return { status: 'notFree', message: 'The checkout asks for payment' };
        }
      }

      const err = document.querySelector('.payment-alert--ERROR, [class*="payment-alert"][class*="error" i]');
      if (err && visible(err) && clickedAt && Date.now() - clickedAt > 5000) {
        return { status: 'error', message: text(err).slice(0, 200) };
      }

      // Epic ended the checkout on a message: a way out, and never an order button. Once one was
      // there, this could be the page of a finished order, so then the time limit decides.
      orderSeen ||= ordering;
      if (orderSeen || !buttons.some((b) => L.leave.has(label(b)))) endedSince = 0;
      else {
        endedSince ||= Date.now();
        if (Date.now() - endedSince > 15_000) {
          // Only labels we know: the page's own text can hold the account name.
          FGC.log(`no order button, buttons shown: ${buttons.filter((b) => L.leave.has(label(b)) || L.retry.has(label(b))).map(text).join(', ')}`);
          const why = text(document.body);
          if (REGION_GATE.some((re) => re.test(why))) return { status: 'unavailable', message: 'Not available in your region' };
          return { status: 'error', message: "Epic ended the checkout without an order. Check it on Epic's page" };
        }
      }
      await sleep(1000);
    }
    return null;
  }

  if (inFrame) {
    if (!/epicgames\.com$/.test(location.hostname)) return null;
    return checkout();
  }
  if (/^(\/[a-z]{2}(-[a-z]{2})?)?\/(checkout|purchase)(\/|$)/i.test(location.pathname)) {
    return (await checkout()) || { status: 'timeout', message: 'The checkout did not finish' };
  }
  if (/^\/site\//.test(location.pathname)) {
    return { status: 'error', message: 'Epic sent the tab to a non-store page' };
  }

  /* ------------------------------------------------------ product page */
  const buyButtons = () =>
    [
      ...document.querySelectorAll(
        'button[class*="_sidebarBuyButton_"], [data-testid="purchase-cta-button"], aside button, section[class*="_sidebar_"] button'
      ),
    ].filter(visible);
  const findGet = () => buyButtons().find((b) => L.get.has(label(b)) && !isDisabled(b));
  const ownedCount = () => buyButtons().filter((b) => L.owned.has(label(b))).length;

  // Wait for the page to settle into a known state.
  let state = null;
  // Epic's login for the store lapses after some hours, and the store page renews it by itself,
  // which can take a while. So the header's "logged out" is believed only when it lasts, and
  // lasts again after loading the page once more (once per claim). Checking the library isn't
  // worth that wait: there it only means "can't tell".
  const RELOADED = 'fgcEpicReloaded';
  const reloaded = sessionStorage.getItem(RELOADED) === task.id;
  // Right after signing in, the store can take half a minute to notice.
  const justSignedIn = sessionStorage.getItem(SIGN_IN_TRIED) === task.id;
  const signedOutFor = task.mode === 'verify' ? 5000 : justSignedIn ? 40_000 : reloaded ? 10_000 : 20_000;
  let signedOutSince = 0;
  let signedInAt = 0;
  let needsBaseSince = 0;
  await waitFor(
    () => {
      if (FGC.detectCaptcha()) return (state = 'captcha');
      const nav = document.querySelector('egs-navigation');
      if (nav?.getAttribute('isloggedin') === 'false') {
        signedOutSince ||= Date.now();
        return Date.now() - signedOutSince > signedOutFor ? (state = 'signedOut') : null;
      }
      if (signedOutSince) {
        signedOutSince = 0;
        signedInAt = Date.now();
      }
      // Just signed in: the button can still be the one for visitors, "Get" for an owned game too.
      if (Date.now() - signedInAt < 3000) return null;
      const gate = document.querySelector('section[data-testid="content-gate"]');
      if (gate && visible(gate)) return (state = 'gate');
      if (document.querySelector('[data-testid="content-gate-loading"]')) return null;
      if (findGet()) return (state = 'get');
      if (ownedCount()) return (state = 'owned');
      // Believed after 5 s only: the page may not know your library yet.
      if (buyButtons().some((b) => L.needsBase.has(label(b)))) {
        needsBaseSince ||= Date.now();
        return Date.now() - needsBaseSince > 5000 ? (state = 'needsBase') : null;
      }
      needsBaseSince = 0;
      if (buyButtons().some((b) => L.buyNow.has(label(b)))) return (state = 'priced');
      return null;
    },
    { timeout: 45_000, interval: 700 }
  );

  // Time ran out while the header still said so: signed out, the page shows "Get" too.
  if (!state && signedOutSince) state = 'signedOut';

  if (task.mode === 'verify') {
    // Anything but a clear "Get" or "In Library" is "can't tell", which never undoes a claim.
    if (state === 'owned') return { status: 'owned' };
    if (state === 'get') return { status: 'notOwned' };
    return { status: 'error', message: `Could not check (${state || 'the page did not settle'})` };
  }
  if (state === 'captcha') {
    await FGC.handleCaptcha();
    location.reload(); // the reloaded page runs this script again
    return null;
  }
  if (state === 'signedOut') {
    if (reloaded) {
      // The header's own "Sign in" link leads back here afterwards.
      const signIn = document.querySelector('egs-navigation')?.getAttribute('signinlinkhref');
      if (task.data?.rememberedAccount !== true || !signIn || sessionStorage.getItem(SIGN_IN_TRIED) === task.id) return { status: 'notLoggedIn' };
      sessionStorage.setItem(SIGN_IN_TRIED, task.id);
      const to = new URL(signIn, location.href);
      if (to.origin !== location.origin) return { status: 'notLoggedIn' };
      location.assign(to.href);
      return null;
    }
    sessionStorage.setItem(RELOADED, task.id);
    FGC.log('the page says signed out; loading it once more');
    location.reload(); // the reloaded page runs this script again
    return null;
  }
  if (state === 'owned') return { status: 'owned' };
  if (state === 'needsBase') return { status: 'unavailable', message: 'Epic needs the base game first (this is an add-on)' };
  if (state === 'priced') return { status: 'notFree', message: 'No longer free (the store shows "Buy Now")' };
  if (state === 'gate') {
    const gate = document.querySelector('section[data-testid="content-gate"]');
    const gateText = `${gate.getAttribute('aria-label') || ''} ${text(gate)}`;
    if (REGION_GATE.some((re) => re.test(gateText))) {
      return { status: 'unavailable', message: 'Not available in your region' };
    }
    // Epic's error page shows in the same place, and is gone after loading again. A question has fields.
    const GATE_RELOADED = 'fgcEpicGate';
    if (!gate.querySelector('input, select, [role="combobox"]') && sessionStorage.getItem(GATE_RELOADED) !== task.id) {
      sessionStorage.setItem(GATE_RELOADED, task.id);
      FGC.log('a page in front of the game; loading it once more');
      await sleep(3000);
      location.reload(); // the reloaded page runs this script again
      return null;
    }
    // Age check or parental PIN: only the user can answer it. Not now while other games can still
    // be claimed: this one is opened again after them, and asks then.
    if (task.data?.askLater === true) return { status: 'needsAttention', message: 'Epic gate not passed' };
    FGC.attention('epicGate');
    const passed = await waitFor(() => !document.querySelector('section[data-testid="content-gate"]') && findGet(), {
      timeout: 10 * 60_000,
      interval: 1500,
    });
    if (!passed) return ownedCount() ? { status: 'owned' } : { status: 'needsAttention', message: 'Epic gate not passed' };
    FGC.attentionDone();
  }

  const getBtn = findGet();
  if (!getBtn) {
    const labels = buyButtons().map(label).filter(Boolean).slice(0, 3).join(', ');
    return { status: 'error', message: `No "Get" button (buttons: ${labels || 'none'})` };
  }

  const ownedAtGet = ownedCount();
  FGC.log('clicking Get');
  click(getBtn);

  const started = Date.now();
  const end = started + 4 * 60_000;
  let reclicked = false;
  while (Date.now() < end + FGC.paused()) {
    await FGC.handleCaptcha();
    if (done.test(text(document.body)) || document.querySelector(launcherPrompt)) return { status: 'claimed' };
    if (ownedCount() > ownedAtGet) return { status: 'claimed' };

    // Refused in a dialog on the page itself (not in the checkout frame).
    const dialogText = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], [class*="modal" i]')].filter(visible).map(text).join(' ');
    if (LIMIT.test(dialogText)) return limited;
    if (NEEDS_BASE.test(dialogText)) return { status: 'unavailable', message: 'Epic needs the base game first (this is an add-on)' };
    // "Device not supported", mature-content or EULA dialogs on the page itself.
    const dialogButtons = byText('[role="dialog"] button, [class*="modal" i] button', /.+/);
    for (const b of dialogButtons) if (answerable(b)) click(b);
    logStuck(started, dialogButtons);
    // No checkout appeared: click Get once more.
    if (!reclicked && Date.now() > end - 3.5 * 60_000 && !document.querySelector('#webPurchaseContainer iframe, iframe[src*="purchase"]')) {
      reclicked = true;
      const again = findGet();
      if (again) click(again);
    }
    await sleep(1500);
  }
  return { status: 'timeout', message: 'The checkout did not finish' };
});
