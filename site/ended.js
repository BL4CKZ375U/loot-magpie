// The list of free games is made a few times a day. A game whose time is up in between leaves the
// page right away, in the visitor's browser; nothing is loaded or sent for it.
const dropEnded = () => {
  for (const time of document.querySelectorAll('.game time')) {
    if (Date.parse(time.dateTime) <= Date.now()) time.closest('.game').remove();
  }
  for (const link of document.querySelectorAll('.toc a')) {
    const heading = document.querySelector(link.getAttribute('href'));
    let count = 0;
    for (let n = heading?.nextElementSibling; n && n.tagName !== 'H2'; n = n.nextElementSibling) count += n.querySelectorAll('.game').length;
    link.querySelector('small').textContent = count;
    link.hidden = !count;
    if (heading) heading.hidden = !count;
  }
}
dropEnded();
setInterval(dropEnded, 60_000);
