// The guided tour after a fresh install: a small card above the status line that goes through the
// popup step by step and marks the real control of each step. The controls work as usual.
//
// The step is saved, because the popup closes whenever the browser asks something or a store's
// page opens: the next time it goes on from there. Nothing else about the tour is kept.

/** In this order. `tab` is opened for the step; `mark` finds what it's about. */
export const TOUR_STEPS = [
  { id: 'welcome' },
  { id: 'stores', tab: 'settings', mark: () => document.getElementById('storesBox') },
  { id: 'access', tab: 'settings', mark: () => document.querySelector('#banners .access') },
  { id: 'login', tab: 'settings' },
  { id: 'check', tab: 'games', mark: () => document.getElementById('runBtn') },
  { id: 'auto', tab: 'settings', mark: () => document.getElementById('autoRow') },
  { id: 'later', tab: 'history', mark: () => document.querySelector('.tabs [data-tab="history"]') },
];

/**
 * The step to show, or null for no tour. It starts by itself only for someone who hasn't
 * closed it and has no history: an update never starts it.
 * @param {{ tour: { step?: string } | null, welcomeDone: boolean, claimed: Record<string, any> }} o
 */
export function tourStep({ tour, welcomeDone, claimed }) {
  const at = TOUR_STEPS.find((s) => s.id === tour?.step);
  if (at) return at.id;
  return welcomeDone || Object.keys(claimed).length ? null : 'welcome';
}

/**
 * @param {object} o
 * @param {HTMLElement} o.box Where the card goes.
 * @param {(tag: string, props?: object, ...children: any[]) => HTMLElement} o.el
 * @param {(key: string, ...values: any[]) => string} o.t
 * @param {() => { step: string | null, missing: number, logins: { name: string, open: () => void }[] }} o.now
 * @param {(tab: string) => void} o.selectTab
 * @param {(step: string | null) => Promise<any>} o.go Saves the step; null ends the tour.
 * @param {() => HTMLElement} o.guideLink
 */
export function createTour({ box, el, t, now, selectTab, go, guideLink }) {
  let shown = ''; // what the card says now: it's only built anew when that changes, or the focus would be lost
  let step = null;

  const move = async (to) => {
    await go(to);
    render({ opening: true });
    if (to) /** @type {HTMLElement | null} */ (box.querySelector('h3'))?.focus();
  };

  function texts(id, missing) {
    switch (id) {
      case 'welcome': return [t('welcome'), t('tourWelcome')];
      case 'stores': return [t('tourStoresTitle'), t('tourStores')];
      case 'access': return [t('tourAccessTitle'), missing ? t('tourAccess') : t('tourAccessDone')];
      case 'login': return [t('logIn'), t('tourLogin')];
      case 'check': return [t('checkNow'), t('tourCheck')];
      case 'auto': return [t('claimAuto'), `${t('autoText')} ${t('tourAuto')}`];
      default: return [t('tourLaterTitle'), t('tourLater')];
    }
  }

  /** `opening`: the step is new here, so show its tab and bring its control into view. */
  function render({ opening = false } = {}) {
    const state = now();
    step = state.step;
    for (const n of document.querySelectorAll('.tour-here')) n.classList.remove('tour-here');
    if (!step) {
      shown = '';
      box.replaceChildren();
      return;
    }
    const index = TOUR_STEPS.findIndex((s) => s.id === step);
    const { tab, mark } = TOUR_STEPS[index];
    const logins = step === 'login' ? state.logins : [];
    const says = [step, !!state.missing, ...logins.map((l) => l.name)].join('|');
    if (says !== shown) {
      shown = says;
      const [title, text] = texts(step, state.missing);
      const last = TOUR_STEPS.length - 1;
      const button = (label, to, cls = '') => el('button', { class: cls, text: label, onclick: () => move(to) });
      box.replaceChildren(
        el('section', { class: 'tour', 'aria-labelledby': 'tourTitle', 'aria-describedby': 'tourText' },
          el('h3', { id: 'tourTitle', tabindex: '-1', text: title }),
          el('p', { id: 'tourText' }, text, step === 'later' ? ' ' : null, step === 'later' ? guideLink() : null),
          logins.length ? el('div', { class: 'tour-logins' }, ...logins.map((l) => el('button', { class: 'mini', text: l.name, onclick: l.open }))) : null,
          el('div', { class: 'tour-nav' },
            index ? el('small', { text: t('tourStep', index, last) }) : null,
            index < last ? button(t('tourSkip'), null, 'plain') : null,
            index > 0 ? button(t('tourBack'), TOUR_STEPS[index - 1].id, 'plain') : null,
            index < last ? button(index ? t('tourNext') : t('tourStart'), TOUR_STEPS[index + 1].id) : button(t('tourDone'), null)
          )
        )
      );
    }
    if (opening && tab) selectTab(tab);
    const control = mark?.();
    control?.classList.add('tour-here');
    if (opening) control?.scrollIntoView({ block: step === 'stores' ? 'start' : 'center' });
  }

  return { render };
}
