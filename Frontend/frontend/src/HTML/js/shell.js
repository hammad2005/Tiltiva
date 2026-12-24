/*
 * shell.js — the app's sidebar, shared by every logged-in page.
 * Put <aside class="sidebar" id="sidebar" data-page="dashboard"></aside> in the page;
 * this file fills it, marks the current page, loads the user's name, and:
 *   - sends anyone without a valid token to /login (a 401 from /api/auth/me clears it)
 *   - opens the sidebar as a drawer on small screens (menu button)
 *   - collapses it to an icon rail on desktop (toggle button or Ctrl+\), remembered per device
 *   - "N" anywhere (outside a text field) opens a new trade
 *   - the Dark mode item toggles the theme; window.setTheme(dark) does the same for
 *     Settings, saves it to the account and fires a 'themechange' event on document
 * Load after actions.js (the Log out item uses data-click="logout") and before the page script.
 */

// The sidebar's Log out item (data-click="logout"), shared by every app page
function logout() { localStorage.removeItem('token'); window.location.href = '/login'; }

(function () {
  const token = localStorage.getItem('token');
  if (!token) { window.location.replace('/login'); return; }

  const icon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const ICONS = {
    dashboard: icon('<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>'),
    trades:    icon('<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>'),
    analytics: icon('<path d="M3 3v18h18"/><path d="m7 15 4-4 3 3 6-6"/>'),
    calendar:  icon('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
    review:    icon('<path d="M4 4h16v16H4z"/><path d="M8 9h8M8 13h5"/><path d="m14 17 1.5 1.5L19 15"/>'),
    goals:     icon('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>'),
    prop:      icon('<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 13h18"/>'),
    simulator: icon('<path d="M3 20h18"/><path d="M4 16c3-1 4-7 7-7s3 4 5 4 3-6 4-8"/><circle cx="20" cy="5" r="1.2"/>'),
    reports:   icon('<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>'),
    settings:  icon('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9 7 7M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1 7 17M17 7l2.1-2.1"/>'),
    logout:    icon('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>'),
    plus:      icon('<path d="M12 5v14M5 12h14"/>'),
    theme:     icon('<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor"/>'),
    menu:      icon('<path d="M4 6h16M4 12h16M4 18h16"/>'),
    panel:     icon('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 10l-2 2 2 2"/>'),
  };

  const NAV = [
    ['dashboard', '/dashboard', 'Dashboard'],
    ['trades', '/trades', 'Journal'],
    ['analytics', '/analytics', 'Analytics'],
    ['calendar', '/calendar', 'Calendar'],
    ['review', '/review', 'Weekly review'],
    ['goals', '/goals', 'Goals'],
    ['prop', '/prop', 'Prop firms'],
    ['simulator', '/simulator', 'Simulator'],
    ['reports', '/reports', 'Reports'],
  ];

  const aside = document.getElementById('sidebar');
  const current = aside.dataset.page;
  const item = ([key, href, label]) =>
    `<a href="${href}" class="side-item${key === current ? ' active' : ''}" data-label="${label}"${key === current ? ' aria-current="page"' : ''}>${ICONS[key]}<span>${label}</span></a>`;

  aside.setAttribute('aria-label', 'App');
  aside.innerHTML = `
    <div class="side-user">
      <span class="avatar" id="sideAvatar" aria-hidden="true">·</span>
      <span class="side-name" id="sideName">Your journal</span>
      <button type="button" class="side-toggle" id="sideToggle">${ICONS.panel}</button>
    </div>
    <a href="/new-trade" class="side-new${current === 'new-trade' ? ' active' : ''}" data-label="New trade">${ICONS.plus}<span>New trade</span><kbd title="Press N anywhere">N</kbd></a>
    <nav class="side-nav">${NAV.map(item).join('')}</nav>
    <div class="side-foot">
      <button type="button" class="side-item" id="themeBtn" aria-pressed="false"></button>
      ${item(['settings', '/settings', 'Settings'])}
      <a href="#" class="side-item" data-click="logout" data-label="Log out">${ICONS.logout}<span>Log out</span></a>
    </div>`;

  // Small screens: a top bar with a menu button opens the sidebar as a drawer
  const bar = document.createElement('div');
  bar.className = 'mobile-bar';
  bar.innerHTML = `<button type="button" class="menu-btn" aria-controls="sidebar" aria-expanded="false" aria-label="Open menu">${ICONS.menu}</button><a href="/dashboard" class="logo">Tiltiva</a>`;
  document.body.prepend(bar);
  const scrim = document.createElement('div');
  scrim.className = 'scrim';
  document.body.appendChild(scrim);
  const btn = bar.querySelector('.menu-btn');
  const setOpen = (open) => {
    document.body.classList.toggle('drawer-open', open);
    btn.setAttribute('aria-expanded', String(open));
  };
  btn.addEventListener('click', () => setOpen(!document.body.classList.contains('drawer-open')));
  scrim.addEventListener('click', () => setOpen(false));
  // Desktop: collapse to an icon rail; theme-init.js applies the saved state before paint
  const toggle = document.getElementById('sideToggle');
  const paintToggle = () => {
    const collapsed = document.documentElement.classList.contains('side-collapsed');
    toggle.setAttribute('aria-label', collapsed ? 'Expand sidebar' : 'Collapse sidebar');
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.title = `${collapsed ? 'Expand' : 'Collapse'} sidebar (Ctrl+\\)`;
  };
  const toggleSide = () => {
    const collapsed = document.documentElement.classList.toggle('side-collapsed');
    localStorage.setItem('sidebar', collapsed ? 'collapsed' : 'open');
    paintToggle();
  };
  toggle.addEventListener('click', toggleSide);
  paintToggle();

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setOpen(false);
    if ((e.ctrlKey || e.metaKey) && e.key === '\\') { e.preventDefault(); toggleSide(); return; }
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
    if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'n' && current !== 'new-trade') {
      window.location.href = '/new-trade';
    }
  });

  // Dark mode: theme-init.js already applied the stored choice before paint
  const themeBtn = document.getElementById('themeBtn');
  const isDark = () => document.documentElement.dataset.theme === 'dark';
  const paintThemeBtn = () => {
    themeBtn.innerHTML = `${ICONS.theme}<span>${isDark() ? 'Light mode' : 'Dark mode'}</span>`;
    themeBtn.setAttribute('aria-pressed', String(isDark()));
    themeBtn.dataset.label = isDark() ? 'Light mode' : 'Dark mode';
  };
  const applyTheme = (dark) => {
    if (dark === isDark()) return;
    if (dark) document.documentElement.dataset.theme = 'dark'; else delete document.documentElement.dataset.theme;
    localStorage.setItem('theme', dark ? 'dark' : 'light');
    paintThemeBtn();
    document.dispatchEvent(new CustomEvent('themechange'));
  };
  window.setTheme = (dark) => {
    applyTheme(dark);
    fetch('/api/auth/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ darkMode: dark }),
    }).catch(() => {});   // the local choice still sticks on this device if the save fails
  };
  themeBtn.addEventListener('click', () => window.setTheme(!isDark()));
  paintThemeBtn();

  // Name + avatar; an expired or invalid token sends the user back to log in
  fetch('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } })
    .then((res) => {
      if (res.status === 401) { localStorage.removeItem('token'); window.location.replace('/login'); return null; }
      return res.ok ? res.json() : null;
    })
    .then((data) => {
      if (!data || !data.user) return;
      document.getElementById('sideName').textContent = data.user.name;
      document.getElementById('sideAvatar').textContent = (data.user.name || '?').trim().charAt(0).toUpperCase();
      // The demo account (for our own testing) is read-only: say so, and leave the viewer's theme alone
      if (data.user.isDemo) {
        const bar = document.createElement('div');
        bar.className = 'demo-bar';
        bar.innerHTML = '<span><b>You\'re looking at the demo.</b> Every number is made-up sample data, and changes are turned off.</span>';
        document.querySelector('.main')?.prepend(bar);
        return;
      }
      // The account's choice wins, so dark mode follows you to other devices
      if (data.user.preferences) applyTheme(!!data.user.preferences.darkMode);
    })
    .catch(() => {});
})();
