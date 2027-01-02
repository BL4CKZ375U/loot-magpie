// Fab (Unreal Engine assets) "Limited-Time Free" listings. Fab renders its pages on
// the server and embeds the data it used as JSON (#js-json-data-prefetched-data):
// the account state (/i/users/me) and, on /limited-time-free, the free listings.
// That JSON is read first; the visible page is the fallback.
FGC.run(async (task) => {
  const { waitFor, byText, click, text, sleep, isDisabled, visible } = FGC;

  /* --------------------------------------------------------- checkout */
  // "Buy now" on a -100% listing opens Epic's checkout (live, Dec 2026):
  //   "<title> — $0.00", "This is free. Add it to your library to get started.", [Add to library]
  //   → "It's all yours — Thanks for your purchase!"
  // It is only confirmed when the order is shown as free; a priced order is never placed.
  const DONE = /it[’']s all yours|thanks for your (purchase|order)|has been added to your library/i;
  // Fab's own message when an order didn't go through (live, Dec 2026: its security check couldn't run).
  const ORDER_FAILED = /an error occurred while (trying to )?process(ing)? your request/i;
  const orderFailed = { status: 'error', message: "Fab couldn't process the order. Try again later, or open the page and claim it there" };
  // A price with a currency marker before or after it ($, R$, US$, €, zł, kr, CHF, PLN, …).
  const priced = (cur, flags) => new RegExp(`${cur}\\s?\\d[\\d.,]*|\\d[\\d.,]*\\s?${cur}`, flags);
  const AMOUNT = priced('(?:(?:(?<![\\p{L}])\\p{L}{1,3})?\\p{Sc}|(?<![\\p{L}])(?:usd|eur|gbp|chf|zł|zl|kr|kč|ft|lei|tl|rs|rp|rm|s/)(?![\\p{L}]))', 'giu');
  // Codes only in capitals: "404 Try again" and a seller called Ron are no prices.
  const AMOUNT_CODE = priced(
    '(?<![\\p{L}])(?:PLN|SEK|NOK|DKK|CZK|HUF|RON|BGN|TRY(?!\\s+AGAIN)|BRL|CAD|AUD|NZD|JPY|CNY|KRW|INR|SAR|AED|ILS|THB|UAH|SGD|TWD|HKD|MXN|IDR|MYR|PHP|VND|ZAR|CLP|COP|PEN|KZT|QAR|KWD|EGP|RUB|ISK|ARS|IQD)(?![\\p{L}])', 'gu');
  const amountsIn = (shown) => [...(shown.match(AMOUNT) || []), ...(shown.match(AMOUNT_CODE) || [])];
  // Visible text of a container, struck-through prices left out.
  const shownText = (root) => {
    let out = '';
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const el = walker.currentNode.parentElement;
      if (el && !el.closest('s, del, [style*="line-through"]') && visible(el)) out += ` ${walker.currentNode.nodeValue}`;
    }
    return out.replace(/\s+/g, ' ');
  };
  const isZero = (amount) => !/[1-9]/.test(amount.replace(/[^\d]/g, ''));
  /** 'free', 'paid' (a non-zero amount is shown) or null (can't tell yet). */
  function orderIs(root) {
    const shown = shownText(root);
    // Epic's own words for a $0 order; a paid order never says this.
    if (/\bthis is free\b/i.test(shown)) return 'free';
    const amounts = amountsIn(shown);
    if (amounts.some((a) => !isZero(a))) return 'paid';
    return amounts.length ? 'free' : null;
  }
  // The EU's question after a free order: get it at once and give up the 14-day right of
  // withdrawal? [Cancel] [I accept] (as two users of another tool described it, 2026; not seen live
  // here). Found from its button: the smallest box around it that names that right. A box with a
  // checkbox or an order button is something else, and so is one that names no such right.
  const RIGHT = /right (of|to) (withdraw(al)?|cancel(l?ation)?)\b|(withdrawal|cancell?ation) right/i;
  const ORDER = /^(add to (my )?library|buy now|place order|pay|pay now|complete (order|purchase))$/i;
  function withdrawalAccept() {
    for (const b of byText('button', /^(i )?(accept|agree)$/i)) {
      if (isDisabled(b)) continue;
      const dialog = b.closest('[role="dialog"], [role="alertdialog"], dialog, [aria-modal="true"]');
      let box = b.parentElement;
      while (box && box !== dialog && !RIGHT.test(text(box))) box = box.parentElement;
      if (!box || !RIGHT.test(text(box))) continue;
      if (box.querySelector('input[type="checkbox"], [role="checkbox"]') || byText('button', ORDER, box).length) continue;
      return b;
    }
    return null;
  }

  async function checkout(root = document.body, until = Date.now() + 3 * 60_000) {
    let clickedAt = 0;
    let pressAgainAt = 0;
    let clicks = 0;
    let answers = 0;
    while (Date.now() < until + FGC.paused()) {
      // Solving the check sends the order on: pressing again right away would start it over.
      if ((await FGC.handleCaptcha()) && clickedAt) pressAgainAt = Date.now() + FGC.AFTER_CAPTCHA_MS;
      if (DONE.test(text(document.body))) return { status: 'claimed' };
      // Only in the checkout's own frame, and only for the free order we just confirmed.
      const accept = window !== window.top && clicks > 0 && answers < 2 && withdrawalAccept();
      if (accept) {
        if (amountsIn(shownText(document.body)).some((a) => !isZero(a))) {
          return { status: 'notFree', message: 'The Fab checkout shows a price' };
        }
        answers++;
        FGC.log("accepting the EU's right-of-withdrawal note for the free order");
        click(accept);
        // The order goes on from here: don't press its button again right away.
        pressAgainAt = Date.now() + 20_000;
        await sleep(3000);
        continue;
      }
      const confirm = byText('button', /^add to (my )?library$/i).find((b) => !isDisabled(b));
      const placeOrder = byText('button', /^(place order|pay|pay now|complete (order|purchase))$/i)[0];
      if (confirm || placeOrder) {
        const scope = (confirm || placeOrder).closest('[role="dialog"], form, main, section') || root;
        const kind = orderIs(scope) || orderIs(root);
        if (kind === 'paid') return { status: 'notFree', message: 'The Fab checkout shows a price' };
        // At most twice, 20 s apart: pressing again and again re-triggers Fab's
        // security check (hCaptcha) instead of helping.
        if (confirm && kind === 'free' && clicks < 2 && Date.now() > pressAgainAt) {
          clickedAt = Date.now();
          pressAgainAt = clickedAt + 20_000;
          clicks++;
          FGC.log(clicks === 1 ? 'confirming the free order' : 'confirming the free order again');
          click(confirm);
        }
      }
      if (clicks === 2 && Date.now() - clickedAt > 10_000 && ORDER_FAILED.test(text(document.body))) return orderFailed;
      const err = byText('[role="alert"], [class*="error" i]', /.{6,}/).find(visible);
      if (err && clickedAt && Date.now() - clickedAt > 8000) return { status: 'error', message: text(err).slice(0, 200) };
      await sleep(1000);
    }
    return null;
  }

  if (window !== window.top) {
    // Epic's checkout frame inside a Fab claim tab. Fab serves it from its own site:
    // Fab sets purchaseBaseUrl = "/payment/web", so the frame is
    // https://www.fab.com/payment/web/purchase?… (an epicgames.com frame is accepted too).
    // Any other frame stays silent.
    if (task.mode !== 'claim') return null;
    const fabPayment = location.hostname === 'www.fab.com' && /^\/payment\//.test(location.pathname);
    if (!fabPayment && !/(^|\.)epicgames\.com$/.test(location.hostname)) return null;
    return checkout();
  }
  if (location.hostname !== 'www.fab.com') {
    // The tab left Fab: Epic's sign-in page means the session has expired.
    if (/\/id\/login/.test(location.pathname)) return { status: 'notLoggedIn', message: 'Not signed in to Fab' };
    return null;
  }

  const NOT_LOGGED_IN = 'Not signed in to Fab';
  // Titles as written (innerText would apply CSS text-transform).
  const plain = (el) => (el?.textContent || '').replace(/\s+/g, ' ').trim();
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  // Parsed once; JSON.parse only, nothing from it is ever put into the page.
  let prefetched;
  const pageData = () => {
    if (prefetched === undefined) {
      try {
        prefetched = JSON.parse(document.getElementById('js-json-data-prefetched-data')?.textContent || 'null');
      } catch {
        prefetched = null;
      }
    }
    return prefetched;
  };
  const getJson = async (path) => {
    try {
      const r = await FGC.pageFetch(path, { headers: { Accept: 'application/json' } });
      return { status: r.status, body: r.ok ? await r.json().catch(() => null) : null };
    } catch {
      return { status: 0, body: null };
    }
  };

  /** true / false, or null when it can't be told. */
  async function signedIn() {
    const me = pageData()?.['/i/users/me'];
    if (me && typeof me.isAnonymous === 'boolean') return !me.isAnonymous;
    const r = await getJson('/i/users/me');
    if (r.status === 401 || r.status === 403) return false;
    if (r.body && typeof r.body.isAnonymous === 'boolean') return !r.body.isAnonymous;
    // The header's avatar button is labelled "Sign in" only for a signed-out visitor.
    if (document.querySelector('button[aria-label="Sign in" i]')) return false;
    if (byText('header a, header button, nav a, nav button', /^(sign in|log in)$/i).length) return false;
    return null;
  }

  await waitFor(() => document.querySelector('header, nav, h1, #js-json-data-prefetched-data'), { timeout: 30000 });
  if (await FGC.handleCaptcha()) await sleep(2000);

  /* ------------------------------------------------------------- scan */
  const largest = (thumbs) => {
    const images = (Array.isArray(thumbs) ? thumbs : []).flatMap((t) => (Array.isArray(t?.images) ? t.images : []));
    const best = images.filter((i) => typeof i?.url === 'string').sort((a, b) => (b.width || 0) - (a.width || 0))[0];
    return best?.url || (typeof thumbs?.[0]?.mediaUrl === 'string' ? thumbs[0].mediaUrl : '');
  };
  const endOf = (listing) =>
    (listing.licenses || []).map((l) => l?.priceTier?.discountEndDate).find((d) => typeof d === 'string') || null;
  // The normal price, for the minimum price in Settings, which is in US dollars. Fab shows the
  // visitor's currency: euros and pounds are close enough, others say nothing here.
  const worthOf = (listing) => {
    const prices = (listing.licenses || [])
      .map((l) => l?.priceTier)
      .filter((p) => ['USD', 'EUR', 'GBP'].includes(p?.currencyCode) && p.price > 0)
      .map((p) => p.price);
    return prices.length ? Math.min(...prices) : undefined;
  };
  function fromBlade(blade) {
    const tiles = Array.isArray(blade?.tiles) ? blade.tiles : null;
    if (!tiles) return null;
    const items = [];
    for (const tile of tiles) {
      const l = tile?.listing;
      const title = typeof l?.title === 'string' ? l.title.trim() : '';
      if (!l || !UUID.test(l.uid || '') || !title) continue;
      items.push({
        id: l.uid,
        title,
        url: `https://www.fab.com/listings/${l.uid}`,
        image: largest(l.thumbnails),
        endDate: endOf(l),
        worth: worthOf(l),
        rating: l.averageRating > 0 && l.reviewCount >= 5 ? Math.round(l.averageRating * 20) : undefined,
        adult: l.isMature === true,
        note: 'Limited-time free asset',
      });
    }
    return items;
  }
  function fromPage() {
    const seen = new Map();
    for (const a of document.querySelectorAll('a[href*="/listings/"]')) {
      const id = a.getAttribute('href').match(/\/listings\/([0-9a-f-]{36})(?:[/?#]|$)/i)?.[1];
      if (!id || !UUID.test(id)) continue;
      // The title link's own text is the title; its aria-label adds "by <seller>".
      const title = plain(a.querySelector('.fabkit-Typography-ellipsisWrapper')) || plain(a);
      // The card: the nearest ancestor holding an image and links to this listing only.
      let card = a.parentElement;
      while (card && card !== document.body) {
        const ids = new Set([...card.querySelectorAll('a[href*="/listings/"]')].map((x) => x.getAttribute('href').match(/[0-9a-f-]{36}/i)?.[0]));
        if (ids.size > 1) {
          card = null;
          break;
        }
        if (card.querySelector('img')) break;
        card = card.parentElement;
      }
      const image = card && card !== document.body ? card.querySelector('img')?.getAttribute('src') || '' : '';
      const prev = seen.get(id);
      if (prev) {
        if (!prev.image && image) prev.image = image;
        continue;
      }
      if (!title || title.length > 140) continue;
      seen.set(id, { id, title, url: `https://www.fab.com/listings/${id}`, image, note: 'Limited-time free asset' });
    }
    return [...seen.values()];
  }

  if (task.mode === 'scan') {
    let items = fromBlade(pageData()?.['/i/blades/free_content_blade']);
    if (!items?.length) {
      const r = await getJson('/i/blades/free_content_blade');
      items = fromBlade(r.body);
    }
    if (!items?.length) {
      await waitFor(() => document.querySelector('a[href*="/listings/"]'), { timeout: 20000 });
      await sleep(1000);
      items = fromPage();
    }
    if (!items.length) return { status: 'error', message: 'No limited-time free listings found on the page' };
    // Listing is public; whether claiming can work is decided per claim.
    return { status: 'ok', items };
  }

  /* ------------------------------------------------------------ claim */
  if (task.mode !== 'claim') return { status: 'error', message: 'Unsupported mode' };
  const listingId = location.pathname.match(/\/listings\/([0-9a-f-]{36})/i)?.[1] || '';
  if (/^page not found/i.test(document.title) || (!listingId && !document.querySelector('h1'))) {
    return { status: 'unavailable', message: 'The listing page is gone' };
  }
  const login = await signedIn();
  if (login === false) return { status: 'notLoggedIn', message: NOT_LOGGED_IN };

  await waitFor(() => document.querySelector('h1'), { timeout: 20000 });
  // Owned, as the page shows it (live, Dec 2026): a "Saved in My Library" line with
  // "View in Launcher" / "View in My Library" buttons instead of Buy now / Add to cart.
  const ownedRe = /^(saved in my library|in my library|view in (my )?library|view in launcher|open in launcher|download)$/i;
  const ownedShown = () =>
    byText('button, a', ownedRe).length > 0 ||
    [...document.querySelectorAll('aside *, main *')].some((el) => !el.children.length && /^saved in my library$/i.test(text(el)));
  // Owned, as Fab's own data says (same site, the page's own request): { acquired: true }.
  const acquired = async () => {
    if (!listingId) return null;
    const r = await getJson(`/i/users/me/listings-states/${listingId}`);
    return typeof r.body?.acquired === 'boolean' ? r.body.acquired : null;
  };
  if ((await acquired()) === true || ownedShown()) return { status: 'owned' };

  // Free right now? Fab's own price data for this listing (public, same site) decides,
  // so a struck-through original price next to "Free" can't be misread.
  let free = null;
  if (listingId) {
    const r = await getJson(`/i/listings/${listingId}/prices-infos`);
    const offers = Array.isArray(r.body?.offers) ? r.body.offers : null;
    if (offers?.length) free = offers.some((o) => o?.discountedPrice === 0 || o?.price === 0);
  }
  // Right after Fab's fortnightly rotation, new free assets can still show their full
  // price for a while: "not free yet" is checked again later rather than given up on.
  // (Nothing is bought here; the next try reads the price again first.)
  if (free === false) return { status: 'error', message: 'Fab shows no free licence for this listing right now (will check again later)' };

  // Which licence to take (a setting), when Fab offers more than one. Only a free one is ever taken:
  // the chosen one, or else the other. The listing is read again before the order, because Fab has
  // been seen going back to Personal after a choice (docs/RESEARCH-2.md).
  const want = task.data?.licence === 'professional' ? 'professional' : 'personal';
  const other = want === 'personal' ? 'professional' : 'personal';
  const called = (name) => (name === 'personal' ? 'Personal' : 'Professional');
  /** Which licence a button or option is about: the first of the two names in it. */
  const licenceOf = (el) => text(el).match(/\b(personal|professional)\b/i)?.[1].toLowerCase() || null;
  /** 'free', 'paid', or null when it shows no price. Fab's word "Free" stands next to the normal price. */
  const licencePrice = (el) => {
    if (/\bnot free\b/i.test(text(el))) return 'paid';
    if (/(?<![\w-])free\b/i.test(text(el))) return 'free';
    const amounts = amountsIn(shownText(el));
    return amounts.length ? (amounts.every(isZero) ? 'free' : 'paid') : null;
  };
  /** The elements about one licence, without a box around both. */
  const single = (els) => els.filter((e) => !els.some((x) => x !== e && e.contains(x) && licenceOf(x) !== licenceOf(e)));
  const freeIn = (options, name) => options.find((o) => licenceOf(o) === name && !isDisabled(o) && licencePrice(o) === 'free');
  // The licence picker (live markup: button#license-select, "Personal · Free*" preselected).
  const picker = () => /** @type {HTMLElement | null} */ (document.querySelector('#license-select, button[aria-haspopup][id*="license" i]'));
  const menuOptions = () => {
    const marked = single(byText('[role="option"], [role="menuitem"], [role="menuitemradio"], [role="radio"]', /\b(personal|professional)\b/i));
    return marked.length ? marked : single(byText('li', /^(personal|professional)\b/i));
  };
  async function openPicker() {
    for (let i = 0; i < 2; i++) {
      const button = picker();
      if (button && button.getAttribute('aria-expanded') !== 'true') click(button);
      if (await waitFor(() => menuOptions().length, { timeout: 3000, interval: 400 })) {
        await sleep(400); // the rest of the list
        return menuOptions();
      }
    }
    return [];
  }
  // Older layout: licences as labels / radios.
  const radios = () => single(byText('label, [role="radio"], [role="option"]', /^(personal|professional)\b/i));
  const isOn = (o) => o.control?.checked === true || ['aria-checked', 'aria-selected'].some((a) => o.getAttribute(a) === 'true');

  let picked = null; // what was clicked: { name, price }
  let why = ''; // why it isn't the chosen one
  const take = async (option) => {
    picked = { name: licenceOf(option), price: licencePrice(option) };
    click(option);
    await sleep(800);
  };
  const noFree = { status: 'error', message: "The licence selected on Fab isn't shown as free right now (will check again later)" };
  const button = picker();
  const preset = button && { name: licenceOf(button), price: licencePrice(button) };
  if (preset && !(preset.price === 'free' && (preset.name || 'personal') === want)) {
    const options = await openPicker();
    const option = freeIn(options, want) || freeIn(options, other);
    if (!freeIn(options, want)) {
      why = options.some((o) => licenceOf(o) === want) ? `the ${called(want)} licence can't be had for free here` : `no ${called(want)} licence found here`;
    }
    if (option) await take(option);
    else if (picker()?.getAttribute('aria-expanded') === 'true') click(picker()); // close it again
  } else if (!button) {
    const options = radios();
    // A Personal label without a price is fine: the order itself must still be free.
    const personal = options.find((o) => licenceOf(o) === 'personal' && licencePrice(o) !== 'paid');
    const option = freeIn(options, want) || (want === 'personal' && personal) || freeIn(options, other) || personal;
    if (!option && options.some((o) => licencePrice(o) === 'paid')) return noFree;
    if (option && licenceOf(option) !== want) why = `no free ${called(want)} licence found here`;
    if (option) await take(option);
  }
  /** The licence the page has selected now: { name, price }, or null when it shows none. */
  const selected = () => {
    const el = picker() || radios().find(isOn);
    const now = el ? { name: licenceOf(el), price: licencePrice(el) } : picked;
    // The button may leave out the price that its option showed.
    return now && picked && now.name === picked.name ? { name: now.name, price: now.price || picked.price } : now;
  };

  // Permanently free listings: "Add to My Library". Limited-time free (-100%) ones:
  // "Buy now" and a $0.00 checkout. Both buttons may render disabled for a moment.
  const claimRe = /^(add to my library|get|claim|free)$/i;
  const found = await waitFor(
    () =>
      (ownedShown() && 'owned') ||
      byText('button', claimRe).find((b) => !isDisabled(b)) ||
      (free === true && byText('button', /^buy now$/i).find((b) => !isDisabled(b))),
    { timeout: 20000 }
  );
  if (found === 'owned' || (!found && (await acquired()) === true)) return { status: 'owned' };
  const add = /** @type {HTMLElement | null} */ (found || null);
  if (!add) {
    if (login === null && (await signedIn()) === false) return { status: 'notLoggedIn', message: NOT_LOGGED_IN };
    // Labelled buttons only (icon buttons have no text); aria-labels count.
    const greyed = byText('button', /^(buy now|add to cart|add to my library)$/i).filter(isDisabled).map(text);
    if (greyed.length) {
      return { status: 'error', message: `Fab shows ${greyed.join(' / ')} greyed out (an earlier order may still be pending; will check again later)` };
    }
    // Buttons and links with a visible label, wherever the purchase panel is.
    const labels = [...new Set([...document.querySelectorAll('main button, main a, aside button, aside a, [role="button"]')]
      .filter(visible)
      .map((b) => (text(b) || b.getAttribute('aria-label') || '').trim())
      .filter((t) => t.length > 1 && t.length < 30))]
      .slice(0, 10)
      .join(', ');
    return { status: 'error', message: `No free claim button found on the page (buttons: ${labels || 'none'})` };
  }
  const viaCheckout = /^buy now$/i.test(text(add));
  // Without Fab's price data, never press a button whose own area shows a price.
  if (free === null && orderIs(add.closest('section, aside, form') || add.parentElement || add) === 'paid') {
    return { status: 'error', message: 'The listing shows a price right now (will check again later)' };
  }
  // Fab's one-time licence agreement dialog. Matched loosely: a dialog (role or <dialog>,
  // or a modal-looking container) that names the agreement and holds a checkbox.
  const BOXES = 'input[type="checkbox"], [role="checkbox"]';
  const EULA = /licen[cs]e agreement|\beula\b/i;
  const eulaDialog = () => {
    const candidates = document.querySelectorAll(
      '[role="dialog"], [role="alertdialog"], dialog[open], [aria-modal="true"], [class*="modal" i], [class*="dialog" i]'
    );
    for (const d of candidates) {
      if (!d.querySelector(BOXES) || !EULA.test(text(d))) continue;
      // The innermost container that still holds the boxes and the buttons.
      const inner = [...d.querySelectorAll('[role="dialog"], [role="alertdialog"], dialog, [aria-modal="true"]')].find(
        (x) => x.querySelector(BOXES) && x.querySelector('button')
      );
      const box = inner || d;
      if (visible(box) || [...box.querySelectorAll('button')].some(visible)) return box;
    }
    return null;
  };
  // The words that describe a checkbox: its <label>s, aria labels, or the nearest
  // ancestor (inside the dialog) that holds this checkbox and no other.
  const boxLabel = (c, dialog) => {
    const parts = [];
    if (c.labels) for (const l of c.labels) parts.push(text(l));
    const by = c.getAttribute('aria-labelledby');
    if (by) for (const id of by.split(/\s+/)) parts.push(text(document.getElementById(id)));
    parts.push(c.getAttribute('aria-label') || '');
    for (let n = c.parentElement; n && n !== dialog; n = n.parentElement) {
      if (n.querySelectorAll(BOXES).length > 1) break;
      const t = text(n);
      if (t) {
        parts.push(t);
        break;
      }
    }
    return parts.join(' ');
  };
  const isChecked = (c) => (c.matches('input') ? c.checked : c.getAttribute('aria-checked') === 'true');
  const eulaBox = (d) =>
    [...d.querySelectorAll(BOXES)].find((c) => {
      const words = boxLabel(c, d);
      return EULA.test(words) && !/news|offers|surveys|newsletter|marketing/i.test(words);
    });
  const eulaAccept = (d) =>
    [...d.querySelectorAll('button, [role="button"]')].find(
      (b) => /^(accept|i accept|agree|i agree|accept and continue|continue)$/i.test(text(b)) && !isDisabled(b) && b.getAttribute('aria-disabled') !== 'true'
    );
  // Ready once the user has ticked the agreement box.
  const eulaReady = () => {
    const d = eulaDialog();
    if (!d) return true;
    const c = eulaBox(d);
    return c ? isChecked(c) : !!eulaAccept(d);
  };
  // What the dialog looks like, for the log when ticking fails (structure only, no page text).
  const describeEula = (d) => {
    const boxes = [...d.querySelectorAll(BOXES)].map((c) => `${c.tagName.toLowerCase()}${isChecked(c) ? '(ticked)' : ''}`);
    const buttons = [...d.querySelectorAll('button')].map((b) => `${text(b).slice(0, 20)}${isDisabled(b) ? '(disabled)' : ''}`);
    return `dialog <${d.tagName.toLowerCase()} role=${d.getAttribute('role') || '-'}>, boxes: ${boxes.join(', ') || 'none'}, buttons: ${buttons.join(', ') || 'none'}`;
  };
  async function acceptEula(d) {
    const c = eulaBox(d);
    if (!c) return `no agreement checkbox recognised (${describeEula(d)})`;
    for (let i = 0; i < 3 && !isChecked(c); i++) {
      // The box itself, then its label (custom checkboxes often hide the real input).
      click(i === 1 && c.labels?.[0] ? c.labels[0] : c);
      await sleep(600);
    }
    if (!isChecked(c)) return `the agreement box did not stay ticked (${describeEula(d)})`;
    const accept = await waitFor(() => eulaAccept(d), { timeout: 5000, interval: 300 });
    if (!accept) return `no enabled Accept button (${describeEula(d)})`;
    click(accept);
    await sleep(1500);
    return eulaDialog() ? `the dialog stayed open after Accept (${describeEula(d)})` : '';
  }
  const licence = selected();
  // Professional is only taken when Fab shows it as free; Personal unless it shows a price.
  if (licence && (licence.price === 'paid' || (licence.name === 'professional' && licence.price !== 'free'))) return noFree;
  if (licence?.name === want) FGC.log(`taking the ${called(want)} licence`);
  else if (licence?.name) FGC.log(`${why || `Fab went back from the ${called(want)} licence`}: taking the ${called(licence.name)} one`);
  else if (picked || want !== 'personal') FGC.log("Fab doesn't show which licence is selected");
  FGC.log(viaCheckout ? 'clicking Buy now (free checkout)' : 'adding to library');
  click(add);

  const until = Date.now() + 4 * 60_000;
  const clickedAt = Date.now();
  let captchaAsked = false;
  let stallLogged = false;
  // Fab's checkout frame, or Epic's (not its sign-in frames, which come and go). Once it was there
  // and has been gone for 30 s, no order is coming.
  // It isn't known whether it also goes away for a moment in a claim that works, so a short gap is fine.
  const checkoutFrame = () =>
    [...document.querySelectorAll('iframe')].some((f) => /^https:\/\/(www\.fab\.com\/payment\/|([\w-]+\.)*epicgames\.com\/(payment|purchase)\b)/.test(f.src));
  let frameSeen = false;
  let frameGoneAt = 0;
  let eulaTried = false; // tick it at most once; if that fails, hand over to the user
  while (Date.now() < until + FGC.paused()) {
    await FGC.handleCaptcha();
    if (ownedShown() || DONE.test(text(document.body))) return { status: 'claimed' };
    // Shown around the checkout frame: by now that has pressed its button twice.
    if (Date.now() - clickedAt > 45_000 + FGC.paused() && ORDER_FAILED.test(text(document.body))) return orderFailed;
    // Fab's checkout can bring up an hCaptcha (seen live, Dec 2026). Its frame is on the
    // page even when small or hidden, so: frame present and no result 20 s after the
    // click means the order is waiting on it. Only you can answer it.
    if (!captchaAsked && Date.now() - clickedAt > 20_000 && document.querySelector('iframe[src*="hcaptcha.com"]')) {
      captchaAsked = true;
      FGC.log('Fab is showing a security check (hCaptcha): please solve it in the opened tab');
      FGC.attention('captcha'); // the time limit above waits meanwhile
    }
    // Fab's one-time licence agreement (live, Dec 2026): a required "I have read and agree to
    // the Fab End User License Agreement" checkbox, with Accept disabled until it is ticked.
    // Agreeing to terms is the user's decision: the box is never ticked for them.
    const eula = eulaDialog();
    if (eula && task.data?.acceptEula === true && !eulaTried) {
      // The user chose this in Settings. Only the required agreement box is ticked;
      // optional boxes (news, surveys, offers) are left alone.
      eulaTried = true;
      FGC.log("accepting Fab's licence agreement (your setting)");
      const problem = await acceptEula(eula);
      if (problem) FGC.log(`could not accept the licence agreement automatically: ${problem}`);
      continue;
    }
    if (eula) {
      FGC.log('Fab asks you to accept its licence agreement (once per account)');
      FGC.attention('fabEula');
      const answered = await waitFor(() => !eulaDialog() || eulaReady(), { timeout: 10 * 60_000, interval: 1500 });
      if (!answered) return { status: 'needsAttention', message: "Fab's licence agreement was not accepted" };
      FGC.attentionDone();
      const d = eulaDialog();
      const accept = d && eulaAccept(d);
      if (accept) click(accept);
      await sleep(1500);
      continue;
    }
    if (checkoutFrame()) {
      frameSeen = true;
      frameGoneAt = 0;
    } else if (frameSeen) {
      // Time spent waiting for the user doesn't count.
      frameGoneAt ||= Date.now() - FGC.paused();
      if (Date.now() - FGC.paused() - frameGoneAt > 30_000) {
        if ((await acquired()) === true) return { status: 'claimed' };
        return { status: 'error', message: 'Fab closed its checkout before it confirmed the order (will check again later)' };
      }
    }
    // Other dialogs: only a plain "Continue". Agreeing to anything is the EULA step above.
    for (const b of byText('[role="dialog"] button', /^continue$/i)) {
      if (!b.closest('[role="dialog"]').querySelector('input[type="checkbox"]')) click(b);
    }
    // A checkout drawn in the page itself; one in Epic's frame answers on its own.
    if (byText('button', /^add to (my )?library$/i).some((b) => b !== add && visible(b))) {
      const r = await checkout(document.body, until);
      if (r) return r;
    }
    if (!stallLogged && Date.now() > until - 3 * 60_000) {
      stallLogged = true;
      const hosts = [...document.querySelectorAll('iframe')].filter((f) => f.src)
        .map((f) => { try { const u = new URL(f.src, location.href); return `${u.hostname}${u.pathname.split('/').slice(0, 3).join('/')}`; } catch { return ''; } })
        .filter(Boolean);
      FGC.log(`still waiting for the checkout (frames: ${[...new Set(hosts)].join(', ') || 'none'})`);
    }
    await sleep(1500);
  }
  const frames = [...document.querySelectorAll('iframe')].filter((f) => f.src)
    .map((f) => { try { return new URL(f.src).hostname; } catch { return ''; } })
    .filter(Boolean);
  return {
    status: 'error',
    message: `Fab did not confirm the claim${viaCheckout ? ` (checkout frames: ${[...new Set(frames)].join(', ') || 'none'})` : ''}`,
  };
});
