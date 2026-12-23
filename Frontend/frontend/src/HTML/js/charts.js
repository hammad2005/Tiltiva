/*
 * charts.js — chart screenshots on a trade (trade page and New trade form).
 * Add images by picking files, dropping them on the box, or pasting (Ctrl+V).
 * Each image is resized in the browser (max 1600px wide; PNG or JPEG, whichever is
 * smaller) before upload, so uploads stay well under the server's 2 MB cap.
 *
 *   const charts = Charts.mount(el, { tradeId })   // trade page: uploads straight away
 *   const charts = Charts.mount(el, {})            // New trade: holds images until…
 *   await charts.uploadAll(newTradeId)             // …the trade is saved
 *
 * Images are shown as data: URLs (the CSP allows data: images, not blob:).
 * Needs: ui.js (TN.api, TN.toast).
 */
window.Charts = (function () {
  const MAX_W = 1600, MAX = 6;
  const TYPES = ['image/png', 'image/jpeg', 'image/webp'];

  const readURL = (blob) => new Promise((ok, fail) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = fail; r.readAsDataURL(blob); });
  const loadImg = (src) => new Promise((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = fail; i.src = src; });

  // File → { mime, data (base64), preview (data URL) }, resized
  async function shrink(file) {
    const img = await loadImg(await readURL(file));
    const scale = Math.min(1, MAX_W / img.naturalWidth);
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const png = c.toDataURL('image/png'), jpg = c.toDataURL('image/jpeg', 0.86);
    const preview = png.length <= jpg.length ? png : jpg;   // flat chart colours often compress better as PNG
    return { mime: preview.slice(5, preview.indexOf(';')), data: preview.split(',')[1], preview };
  }

  async function fetchPreview(tradeId, id) {
    const res = await fetch(`/api/trades/${tradeId}/screenshots/${id}`, { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
    if (!res.ok) throw new Error('Could not load image');
    return readURL(await res.blob());
  }

  // One shared full-size viewer
  let box;
  function view(src) {
    if (!box) {
      box = document.createElement('div');
      box.className = 'lightbox';
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-label', 'Chart, full size. Click or press Escape to close');
      box.innerHTML = '<img alt="Chart screenshot, full size">';
      box.addEventListener('click', () => box.classList.remove('open'));
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape') box.classList.remove('open'); });
      document.body.appendChild(box);
    }
    box.querySelector('img').src = src;
    box.classList.add('open');
  }

  function mount(el, { tradeId } = {}) {
    let items = [];   // { id?, preview, mime?, data?, busy? }

    function render() {
      el.innerHTML = items.map((it, i) => `
        <figure class="shot${it.busy ? ' busy' : ''}" data-i="${i}">
          ${it.preview ? `<img src="${it.preview}" alt="Chart ${i + 1}">` : ''}
          <button type="button" class="shot-x" data-i="${i}" aria-label="Remove chart ${i + 1}">×</button>
        </figure>`).join('') +
        (items.length < MAX ? `<label class="shot-add"><input type="file" accept="${TYPES.join(',')}" multiple hidden><span>Add chart</span><small>or drop / paste an image</small></label>` : '');
      const input = el.querySelector('input[type=file]');
      if (input) input.addEventListener('change', () => { add([...input.files]); input.value = ''; });
    }

    async function add(files) {
      const imgs = files.filter((f) => f.type.startsWith('image/'));
      if (!imgs.length) return;
      const room = MAX - items.length;
      if (imgs.length > room) TN.toast(`Up to ${MAX} charts per trade`);
      for (const file of imgs.slice(0, Math.max(0, room))) {
        const it = { busy: true };
        items.push(it); render();
        try {
          Object.assign(it, await shrink(file));
          if (tradeId) {
            const { screenshot } = await TN.api(`/api/trades/${tradeId}/screenshots`, { method: 'POST', body: JSON.stringify({ mime: it.mime, data: it.data }) });
            it.id = screenshot._id; delete it.data;
          }
          it.busy = false;
        } catch (e) {
          items = items.filter((x) => x !== it);
          TN.toast(e.message || 'Could not add that image');
        }
        render();
      }
      if (tradeId) el.dispatchEvent(new CustomEvent('chartschange', { bubbles: true }));
    }

    async function remove(i) {
      const it = items[i];
      if (!it || it.busy) return;
      if (it.id && !confirm('Remove this chart? This cannot be undone.')) return;
      try {
        if (it.id) await TN.api(`/api/trades/${tradeId}/screenshots/${it.id}`, { method: 'DELETE' });
        items.splice(i, 1); render();
        if (tradeId) el.dispatchEvent(new CustomEvent('chartschange', { bubbles: true }));
      } catch (e) { TN.toast(e.message || 'Could not remove the chart'); }
    }

    el.addEventListener('click', (e) => {
      const x = e.target.closest('.shot-x');
      if (x) { e.preventDefault(); remove(+x.dataset.i); return; }
      const img = e.target.closest('.shot img');
      if (img) view(img.src);
    });
    el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('drag'); });
    el.addEventListener('dragleave', () => el.classList.remove('drag'));
    el.addEventListener('drop', (e) => { e.preventDefault(); el.classList.remove('drag'); add([...e.dataTransfer.files]); });
    // Paste anywhere on the page; text pastes are left alone
    document.addEventListener('paste', (e) => {
      const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
      if (!files.length) return;
      e.preventDefault();
      add(files);
    });

    async function load() {
      if (!tradeId) { render(); return; }
      try {
        const { screenshots } = await TN.api(`/api/trades/${tradeId}/screenshots`);
        items = screenshots.map((s) => ({ id: s._id, busy: true }));
        render();
        await Promise.all(items.map(async (it) => { try { it.preview = await fetchPreview(tradeId, it.id); } catch { /* shown as an empty tile */ } it.busy = false; }));
      } catch { items = []; }
      render();
    }
    load();

    return {
      count: () => items.length,
      // New trade: send the held images once the trade exists. Returns how many failed.
      async uploadAll(id) {
        let failed = 0;
        for (const it of items.filter((x) => x.data)) {
          try { await TN.api(`/api/trades/${id}/screenshots`, { method: 'POST', body: JSON.stringify({ mime: it.mime, data: it.data }) }); }
          catch { failed++; }
        }
        return failed;
      },
    };
  }

  return { mount };
})();
