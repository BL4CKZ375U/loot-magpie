// Small things on the pages around the list: moving pictures with a pause button, the button for
// the visitor's own browser first, and no game whose time is up. Nothing is loaded from elsewhere.
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const ICONS = { pause: 'M6 4h4v16H6zM14 4h4v16h-4z', play: 'M7 4l13 8-13 8z' };
const stopped = new WeakSet();

const seen = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) {
    if (isIntersecting && !stopped.has(target)) target.play().catch(() => {});
    else target.pause();
  }
}, { threshold: 0.3 });
// A clip's first picture is fetched shortly before it scrolls into view.
const near = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting) continue;
    target.poster = target.dataset.poster;
    near.unobserve(target);
  }
}, { rootMargin: '600px' });

for (const video of document.querySelectorAll('video[data-poster]')) near.observe(video);
if (!calm) {
  for (const video of document.querySelectorAll('video.motion')) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pause';
    const draw = (playing) => {
      button.setAttribute('aria-label', playing ? 'Pause the moving picture' : 'Play the moving picture');
      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      icon.setAttribute('viewBox', '0 0 24 24');
      icon.setAttribute('aria-hidden', 'true');
      const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      shape.setAttribute('d', playing ? ICONS.pause : ICONS.play);
      icon.append(shape);
      button.replaceChildren(icon);
    };
    button.addEventListener('click', () => {
      if (video.paused) {
        stopped.delete(video);
        video.play().catch(() => {});
      } else {
        stopped.add(video);
        video.pause();
      }
    });
    video.addEventListener('play', () => draw(true));
    video.addEventListener('pause', () => draw(false));
    draw(false);
    video.after(button);
    seen.observe(video);
  }
}

if (/firefox/i.test(navigator.userAgent)) {
  for (const box of document.querySelectorAll('.buttons')) {
    const [chrome, firefox] = ['chrome', 'firefox'].map((b) => box.querySelector(`[data-browser="${b}"]`));
    if (!chrome || !firefox) continue;
    chrome.classList.add('secondary');
    firefox.classList.remove('secondary');
    chrome.before(firefox);
  }
}
for (const time of document.querySelectorAll('.game time')) {
  const end = Date.parse(time.dateTime);
  if (end <= Date.now()) time.closest('.game').remove();
  else if (!('day' in time.dataset)) time.textContent = new Date(end).toLocaleString('en-GB', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
}
const zone = document.querySelector('.zone');
if (zone) zone.textContent = 'Times are in your time zone.';
