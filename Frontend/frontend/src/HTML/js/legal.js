/*
 * legal.js — terms.html / privacy.html
 * 1. Highlights the contents entry for the section currently on screen.
 * 2. Clicking a heading's "#" copies a direct link to that section.
 */
const links = [...document.querySelectorAll('.toc a')];
const sections = links.map(a => document.querySelector(a.getAttribute('href'))).filter(Boolean);

function setActive(id) {
  links.forEach(a => a.classList.toggle('active', a.getAttribute('href') === '#' + id));
}

// The active section is the last one whose top has passed 30% of the viewport
function onScroll() {
  const line = window.innerHeight * 0.3;
  let current = sections[0];
  for (const s of sections) if (s.getBoundingClientRect().top <= line) current = s;
  // At the very bottom, the last section wins even if it is short
  if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) current = sections[sections.length - 1];
  if (current) setActive(current.id);
}
window.addEventListener('scroll', onScroll, { passive: true });
onScroll();

document.querySelectorAll('.anchor').forEach(a => {
  const tip = a.querySelector('.tip');
  a.addEventListener('click', async (e) => {
    e.preventDefault();
    const url = location.origin + location.pathname + a.getAttribute('href');
    history.replaceState(null, '', a.getAttribute('href'));
    try {
      await navigator.clipboard.writeText(url);
      tip.textContent = 'Link copied';
    } catch {
      tip.textContent = 'Link in address bar';   // clipboard blocked (e.g. plain http on another host)
    }
    setTimeout(() => { tip.textContent = 'Copy link to this section'; }, 1600);
  });
});
