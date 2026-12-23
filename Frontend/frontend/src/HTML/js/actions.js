/*
 * actions.js — CSP-safe replacement for inline onclick= / onchange= attributes.
 * Helmet sends script-src-attr 'none', so the browser ignores on*= attributes.
 * Instead, markup says what to call and this file calls it:
 *
 *   data-click="logout"                         → logout()
 *   data-click="editGoal" data-arg="abc123"     → editGoal('abc123')
 *   data-click="showSection" data-args='["profile","$el"]'  → showSection('profile', element)
 *   data-change="handleCSVImport" data-args='["$event"]'    → handleCSVImport(event)
 *
 * "$el" is replaced by the element carrying the attribute, "$event" by the DOM event.
 * Named functions must be global (function declarations in the page's script are).
 * Load this before the page script.
 */
(function () {
  function run(el, fnName, event) {
    const fn = window[fnName];
    if (typeof fn !== 'function') { console.error('actions.js: no global function', fnName); return; }
    let args = [];
    if (el.dataset.args !== undefined) args = JSON.parse(el.dataset.args);
    else if (el.dataset.arg !== undefined) args = [el.dataset.arg];
    args = args.map((a) => (a === '$el' ? el : a === '$event' ? event : a));
    fn.apply(el, args);
  }

  document.addEventListener('click', (event) => {
    const el = event.target.closest('[data-click]');
    if (el) run(el, el.dataset.click, event);
  });
  document.addEventListener('change', (event) => {
    const el = event.target.closest('[data-change]');
    if (el) run(el, el.dataset.change, event);
  });
})();

// Escape a value for use inside an HTML attribute in template strings: data-arg="${attr(id)}"
function attr(value) {
  return String(value)
    .replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
