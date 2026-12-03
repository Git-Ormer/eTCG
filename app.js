/* 卡牌工坊 —— 卡库 / 抽卡 / 套牌 / 2D·3D 查看 */
(function () {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  const RATIO = 1000 / 1540;

  const state = {
    cards: [], backs: [], decks: [], settings: {},
    tab: 'library', query: '', sort: 'added',
    drawPool: 'all', lastDraw: [],
  };

  const urls = new Map();          // blob -> objectURL
  function src(blob) {
    if (!blob) return '';
    if (typeof blob === 'string') return blob;
    if (!urls.has(blob)) urls.set(blob, URL.createObjectURL(blob));
    return urls.get(blob);
  }

  /* ---------------- 默认卡背 ---------------- */
  let defaultBack = null;
  function makeDefaultBack() {
    if (defaultBack) return defaultBack;
    const c = document.createElement('canvas');
    c.width = 600; c.height = 924;
    const g = c.getContext('2d');
    const grd = g.createLinearGradient(0, 0, 600, 924);
    grd.addColorStop(0, '#26456b');
    grd.addColorStop(1, '#12233b');
    g.fillStyle = grd; g.fillRect(0, 0, 600, 924);
    g.strokeStyle = 'rgba(255,255,255,.16)'; g.lineWidth = 3;
    for (let i = -924; i < 900; i += 42) {
      g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 924, 924); g.stroke();
      g.beginPath(); g.moveTo(i + 924, 0); g.lineTo(i, 924); g.stroke();
    }
    g.fillStyle = 'rgba(255,255,255,.92)';
    g.font = '600 46px -apple-system,"PingFang SC",sans-serif';
    g.textAlign = 'center';
    g.fillText('MALTESE', 300, 470);
    g.font = '500 26px -apple-system,"PingFang SC",sans-serif';
    g.fillStyle = 'rgba(255,255,255,.65)';
    g.fillText('TICKET', 300, 512);
    defaultBack = c.toDataURL('image/png');
    return defaultBack;
  }
  function backSrcFor(card) {
    if (card.back) return src(card.back);
    const ab = state.backs.find((b) => b.id === state.settings.activeBack);
    if (ab) return src(ab.blob);
    return makeDefaultBack();
  }

  /* ---------------- 缩略图 ---------------- */
  const THUMB_W = 360;          // 卡片列表用的宽度，够 2 倍图
  const THUMB_QUALITY = 0.82;

  function makeThumb(blob) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        try {
          const w = Math.min(THUMB_W, img.naturalWidth);
          const h = Math.round(img.naturalHeight * (w / img.naturalWidth));
          const canvas = document.createElement('canvas');
          canvas.width = w; canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, w, h);
          canvas.toBlob((out) => {
            URL.revokeObjectURL(url);
            resolve(out || null);
          }, 'image/webp', THUMB_QUALITY);
        } catch (e) {
          URL.revokeObjectURL(url);
          resolve(null);
        }
      };
      img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
      img.src = url;
    });
  }

  /** 列表里优先用缩略图，没有就退回原图 */
  function thumbSrc(card) {
    return src(card.thumb || card.front);
  }

  /** 老数据没有缩略图时，后台补生成，并就地更新网格 */
  let migrating = false;
  async function ensureThumbs() {
    if (migrating) return;
    const pending = state.cards.filter((c) => !c.thumb);
    if (!pending.length) return;
    migrating = true;
    for (const card of pending) {
      try {
        const thumb = await makeThumb(card.front);
        if (!thumb) continue;
        card.thumb = thumb;
        await DB.put('cards', card);
        $$(`[data-card="${card.id}"] img`).forEach((img) => { img.src = src(thumb); });
      } catch (e) { /* 单张失败不影响其它 */ }
      await new Promise((r) => setTimeout(r, 0));
    }
    migrating = false;
  }

  /* ---------------- 数据 ---------------- */
  async function loadAll() {
    const [cards, backs, decks, settings] = await Promise.all([
      DB.all('cards'), DB.all('backs'), DB.all('decks'), DB.settings(),
    ]);
    state.cards = cards.sort((a, b) => a.createdAt - b.createdAt);
    state.backs = backs;
    state.decks = decks;
    state.settings = settings || {};
    state.drawPool = state.settings.drawPool || 'all';
  }

  /* ---------------- 导入 ---------------- */
  function titleFromName(name) {
    let t = name.replace(/\.[^.]+$/, '');
    t = t.replace(/^[\d\s_\-\.]+/, '');
    return t || name;
  }

  async function importCards(fileList) {
    const files = [...fileList].filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;
    const base = Date.now();
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const card = {
        id: uid(),
        title: titleFromName(f.name),
        front: f,
        back: null,
        createdAt: base + i,
      };
      const thumb = await makeThumb(f);
      if (thumb) card.thumb = thumb;
      await DB.put('cards', card);
    }
    await loadAll();
    render();
  }

  async function importBacks(fileList) {
    const files = [...fileList].filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;
    let lastId = null;
    for (const f of files) {
      const id = uid();
      await DB.put('backs', { id, name: titleFromName(f.name), blob: f, createdAt: Date.now() });
      lastId = id;
    }
    if (lastId) await DB.setSetting('activeBack', lastId);
    await loadAll();
    render();
  }

  async function loadDemo() {
    const names = ['01_万能券', '05_陪伴券', '09_反悔券', '12_夜宵券', '14_反弹券', '18_真心话券'];
    let i = 0;
    for (const n of names) {
      try {
        const res = await fetch(`demo/${encodeURIComponent(n)}.png`);
        if (!res.ok) continue;
        const blob = await res.blob();
        await DB.put('cards', {
          id: uid(), title: n.replace(/^\d+_/, ''), front: blob, back: null,
          createdAt: Date.now() + i++,
        });
      } catch (e) { /* 忽略 */ }
    }
    try {
      const res = await fetch('demo/21_卡背.png');
      if (res.ok) {
        const blob = await res.blob();
        const id = uid();
        await DB.put('backs', { id, name: 'luckin 卡背', blob, createdAt: Date.now() });
        await DB.setSetting('activeBack', id);
      }
    } catch (e) { /* 忽略 */ }
    await loadAll();
    render();
  }

  /* ---------------- 渲染 ---------------- */
  function render() {
    $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === state.tab));
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + state.tab));
    if (state.tab === 'library') renderLibrary();
    if (state.tab === 'decks') renderDecks();
    if (state.tab === 'draw') renderDraw();
  }

  function visibleCards() {
    let list = state.cards.slice();
    if (state.query) {
      const q = state.query.toLowerCase();
      list = list.filter((c) => c.title.toLowerCase().includes(q));
    }
    if (state.sort === 'title') list.sort((a, b) => a.title.localeCompare(b.title, 'zh'));
    return list;
  }

  function bookHTML(card, opts = {}) {
    return `
      <button class="book" data-card="${card.id}">
        <div class="cover"><img src="${thumbSrc(card)}" alt="${escapeHTML(card.title)}" loading="lazy" decoding="async"><i class="spine"></i></div>
        <div class="book-title">${escapeHTML(card.title)}</div>
        ${opts.sub ? `<div class="book-sub">${opts.sub}</div>` : ''}
      </button>`;
  }

  /* ---------------- 虚拟滚动（卡库） ---------------- */
  const GAP_X = 18, GAP_Y = 26, TILE_MIN = 150, TITLE_H = 30;
  const vg = { cols: 1, rowH: 0, items: [], from: -1, to: -1 };
  let vRaf = null;

  function gridMetrics() {
    const el = $('#cardGrid');
    const w = el.clientWidth || 900;
    const cols = Math.max(1, Math.floor((w + GAP_X) / (TILE_MIN + GAP_X)));
    const tileW = (w - GAP_X * (cols - 1)) / cols;
    const tileH = tileW / RATIO;
    return { cols, rowH: Math.round(tileH + TITLE_H + GAP_Y) };
  }

  function scheduleVirtual() {
    if (vRaf) return;
    vRaf = requestAnimationFrame(() => { vRaf = null; paintVirtual(false); });
  }

  function paintVirtual(force) {
    const el = $('#cardGrid');
    const list = vg.items;
    if (!list.length) { el.innerHTML = ''; el.style.height = '0px'; return; }
    const { cols, rowH } = vg;
    const top = el.getBoundingClientRect().top + window.scrollY;
    const viewTop = window.scrollY - top;
    const overscan = Math.max(rowH * 3, 400);
    const rows = Math.ceil(list.length / cols);
    const first = Math.max(0, Math.floor((viewTop - overscan) / rowH));
    const last = Math.min(rows - 1, Math.ceil((viewTop + window.innerHeight + overscan) / rowH));
    if (!force && first === vg.from && last === vg.to) return;
    vg.from = first; vg.to = last;
    const parts = [];
    for (let r = first; r <= last; r++) {
      const slice = list.slice(r * cols, (r + 1) * cols);
      parts.push(`<div class="vrow" style="top:${r * rowH}px;grid-template-columns:repeat(${cols},1fr)">${
        slice.map((c) => bookHTML(c)).join('')}</div>`);
    }
    el.innerHTML = parts.join('');
  }

  function renderLibrary() {
    const grid = $('#cardGrid');
    const list = visibleCards();
    vg.items = list;
    const m = gridMetrics();
    vg.cols = m.cols; vg.rowH = m.rowH;
    grid.classList.add('vgrid');
    grid.style.height = (Math.ceil(list.length / m.cols) * m.rowH) + 'px';
    vg.from = -1; vg.to = -1;
    paintVirtual(true);
    $('#emptyLibrary').classList.toggle('show', state.cards.length === 0);
  }

  function renderDraw() {
    const sel = $('#drawPool');
    const opts = [`<option value="all">全部卡片（${state.cards.length} 张）</option>`];
    for (const d of state.decks) {
      const n = d.cardIds.filter((id) => state.cards.some((c) => c.id === id)).length;
      opts.push(`<option value="deck:${d.id}">${escapeHTML(d.name)}（${n} 张）</option>`);
    }
    sel.innerHTML = opts.join('');
    if (state.drawPool && state.drawPool !== 'all' &&
        !state.decks.some((d) => 'deck:' + d.id === state.drawPool)) {
      state.drawPool = 'all';
    }
    sel.value = state.drawPool || 'all';
    updateDrawHint();
  }

  function updateDrawHint() {
    const pool = poolCards();
    $('#drawHint').textContent = pool.length
      ? `从 ${pool.length} 张卡中随机抽取`
      : '这个范围里没有卡';
  }

  function poolCards() {
    if (state.drawPool && state.drawPool.startsWith('deck:')) {
      const deck = state.decks.find((d) => d.id === state.drawPool.slice(5));
      if (deck) return state.cards.filter((c) => deck.cardIds.includes(c.id));
    }
    return state.cards.slice();
  }

  function renderDecks() {
    const shelf = $('#deckShelf');
    shelf.innerHTML = state.decks.map((d) => {
      const first = state.cards.find((c) => d.cardIds.includes(c.id));
      return `
        <button class="deck-card" data-deck="${d.id}">
          <div class="deck-stack">
            <i></i><i></i>
            <i>${first ? `<img src="${thumbSrc(first)}" alt="">` : ''}</i>
          </div>
          <div class="deck-name">${escapeHTML(d.name)}</div>
          <div class="deck-count">${d.cardIds.length} 张</div>
        </button>`;
    }).join('');
    $('#emptyDecks').classList.toggle('show', state.decks.length === 0);
  }

  function escapeHTML(s) {
    return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  }

  /* ---------------- 详情面板 ---------------- */
  function openDetail(cardId) {
    const card = state.cards.find((c) => c.id === cardId);
    if (!card) return;
    const back = backSrcFor(card);
    const body = $('#sheetBody');
    body.innerHTML = `
      <div class="detail">
        <div class="cover"><img src="${src(card.front)}" alt=""><i class="spine"></i></div>
        <div>
          <h2>${escapeHTML(card.title)}</h2>
          <div class="meta">电子卡牌 · ${new Date(card.createdAt).toLocaleDateString('zh-CN')}</div>
          <div class="detail-actions">
            <button class="btn primary" data-view="${card.id}" data-mode="3d">3D 查看</button>
            <button class="btn" data-view="${card.id}" data-mode="2d">2D 查看</button>
            <button class="btn" data-back="${card.id}">换卡背</button>
            <button class="btn ghost" data-del="${card.id}">删除</button>
          </div>
          <div class="kv">
            <span>卡背</span><b>${card.back ? '单独设置' : (state.backs.find(b => b.id === state.settings.activeBack)?.name || '默认图案')}</b>
            <span>所属套牌</span><b>${state.decks.filter(d => d.cardIds.includes(card.id)).map(d => d.name).join('、') || '—'}</b>
          </div>
        </div>
      </div>`;
    showOverlay('#overlay');
  }

  /* ---------------- 查看器 ---------------- */
  let view3d = null;

  function openViewer(cardId, mode) {
    const card = state.cards.find((c) => c.id === cardId);
    if (!card) return;
    const body = $('#sheetBody');
    body.innerHTML = `
      <div class="viewer">
        <div class="stage" id="stage">
          <div class="card3d" id="card3d">
            <div class="face front"><img src="${src(card.front)}" alt=""></div>
            <div class="face back"><img src="${backSrcFor(card)}" alt=""></div>
          </div>
        </div>
        <div class="viewer-tools">
          <div class="seg" id="modeSeg">
            <button data-mode="2d">2D</button>
            <button data-mode="3d">3D</button>
          </div>
          <button class="btn" id="flipBtn">翻转</button>
        </div>
        <div class="viewer-tip">拖动旋转，松手吸附到正面 / 背面</div>
      </div>`;
    showOverlay('#overlay');
    setupViewer(mode || '3d');
  }

  function setupViewer(mode) {
    const stage = $('#stage');
    const el = $('#card3d');
    const seg = $('#modeSeg');
    if (!stage || !el) return;

    let rotY = 0, rotX = 0, dragging = false, startX = 0, startY = 0, baseY = 0, baseX = 0;
    let currentMode = mode;

    const apply = (anim = true) => {
      el.classList.toggle('no-anim', !anim);
      el.style.transform = `rotateX(${rotX}deg) rotateY(${rotY}deg)`;
    };
    const setMode = (m) => {
      currentMode = m;
      [...seg.children].forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
      stage.style.perspective = m === '3d' ? '1500px' : 'none';
      stage.style.cursor = m === '3d' ? '' : 'default';
      if (m === '2d') { rotX = 0; rotY = Math.round(rotY / 180) * 180; }
      apply();
    };

    seg.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-mode]');
      if (b) setMode(b.dataset.mode);
    });

    $('#flipBtn').addEventListener('click', () => {
      rotY -= 180;
      apply();
    });

    stage.addEventListener('pointerdown', (e) => {
      if (currentMode !== '3d') return;
      dragging = true;
      stage.setPointerCapture(e.pointerId);
      stage.classList.add('dragging');
      startX = e.clientX; startY = e.clientY;
      baseY = rotY; baseX = rotX;
      el.classList.add('no-anim');
    });

    stage.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      rotY = baseY + dx * 0.6;
      rotX = Math.max(-14, Math.min(14, baseX - dy * 0.12));
      apply(false);
    });

    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      stage.classList.remove('dragging');
      el.classList.remove('no-anim');
      rotY = Math.round(rotY / 180) * 180;
      rotX = 0;
      apply();
    };
    stage.addEventListener('pointerup', endDrag);
    stage.addEventListener('pointercancel', endDrag);

    setMode(mode);
  }

  /* ---------------- 抽卡 ---------------- */
  function draw(n) {
    const pool = poolCards();
    if (!pool.length) {
      toast('这个范围里没有卡');
      return;
    }
    const bag = pool.slice();
    const picks = [];
    for (let i = 0; i < n && bag.length; i++) {
      const k = Math.floor(Math.random() * bag.length);
      picks.push(bag.splice(k, 1)[0]);
    }
    state.lastDraw = picks.map((c) => c.id);
    const out = $('#drawResult');
    out.innerHTML = picks.map((c) => `
      <div class="draw-card">
        <button class="book" data-card="${c.id}">
          <div class="cover"><img src="${thumbSrc(c)}" alt=""><i class="spine"></i></div>
          <div class="book-title">${escapeHTML(c.title)}</div>
        </button>
      </div>`).join('');
    $('#drawSave').hidden = picks.length === 0;
  }

  function clearDraw() {
    state.lastDraw = [];
    $('#drawResult').innerHTML = '';
    $('#drawSave').hidden = true;
  }

  function openSaveDraw() {
    const ids = state.lastDraw || [];
    if (!ids.length) return;
    const body = $('#modalBody');
    body.innerHTML = `
      <h3 style="margin:0 0 4px">存入套牌</h3>
      <div class="meta">这次抽到 ${ids.length} 张</div>
      <div class="field">
        <label>目标</label>
        <select id="saveTarget">
          ${state.decks.map((d) => `<option value="${d.id}">${escapeHTML(d.name)}（${d.cardIds.length} 张）</option>`).join('')}
          <option value="__new">＋ 新建套牌</option>
        </select>
      </div>
      <div class="field" id="newDeckField" hidden>
        <label>新套牌名字</label>
        <input type="text" id="newDeckName" value="抽卡收藏">
      </div>
      <div class="row">
        <button class="btn ghost" data-close-modal>取消</button>
        <button class="btn primary" id="doSaveDraw">确定</button>
      </div>`;
    const sel = $('#saveTarget');
    const field = $('#newDeckField');
    const sync = () => { field.hidden = sel.value !== '__new'; };
    sel.addEventListener('change', sync);
    sync();

    $('#doSaveDraw').addEventListener('click', async () => {
      let deck;
      if (sel.value === '__new') {
        const name = ($('#newDeckName').value || '').trim() || '抽卡收藏';
        deck = { id: uid(), name, cardIds: [], createdAt: Date.now() };
      } else {
        deck = state.decks.find((d) => d.id === sel.value);
      }
      if (!deck) return;
      const before = deck.cardIds.length;
      for (const id of ids) if (!deck.cardIds.includes(id)) deck.cardIds.push(id);
      const addedN = deck.cardIds.length - before;
      await DB.put('decks', deck);
      hideModal();
      await loadAll();
      render();
      toast(addedN
        ? `已存入「${escapeHTML(deck.name)}」，新增 ${addedN} 张`
        : `这些卡都已经在「${escapeHTML(deck.name)}」里了`);
    });
    showModal();
  }

  /* ---------------- 套牌 ---------------- */
  function openDeckBuilder() {
    if (!state.cards.length) { toast('先导入卡牌'); return; }
    const body = $('#modalBody');
    body.innerHTML = `
      <h3 style="margin:0 0 4px">新建套牌</h3>
      <div class="field">
        <label>名字</label>
        <input type="text" id="deckName" placeholder="例如：日常券 / 全套收藏" value="我的套牌">
      </div>
      <div class="field">
        <label>选卡（点击，或按住拖出选框多选）</label>
        <div class="pick" id="pickList">
          ${state.cards.map((c) => `
            <button data-pick="${c.id}"><img src="${thumbSrc(c)}" alt="" loading="lazy"></button>`).join('')}
        </div>
      </div>
      <div class="row">
        <button class="btn ghost" data-close-modal>取消</button>
        <button class="btn primary" id="createDeck">创建</button>
      </div>`;
    const picked = new Set();
    const pickList = $('#pickList');
    const btnOf = (el) => el.closest('button[data-pick]');
    const paint = (b) => b.classList.toggle('on', picked.has(b.dataset.pick));
    let suppressUntil = 0;

    pickList.addEventListener('click', (e) => {
      if (performance.now() < suppressUntil) { e.stopPropagation(); e.preventDefault(); return; }
      const b = btnOf(e.target);
      if (!b) return;
      const id = b.dataset.pick;
      if (picked.has(id)) picked.delete(id); else picked.add(id);
      paint(b);
    }, true);

    /* ---- 拖拽框选 ---- */
    let start = null, box = null, base = null, moved = false;
    const stopDrag = () => {
      if (box) { box.remove(); box = null; }
      pickList.classList.remove('selecting');
      start = null; base = null; moved = false;
    };
    pickList.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      start = { x: e.clientX, y: e.clientY };
      base = new Set(picked);
      moved = false;
      pickList.setPointerCapture(e.pointerId);
    });
    pickList.addEventListener('pointermove', (e) => {
      if (!start) return;
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      if (!moved && Math.hypot(dx, dy) < 8) return;
      if (!moved) {
        moved = true;
        pickList.classList.add('selecting');
        box = document.createElement('div');
        document.body.appendChild(box);
      }
      const x0 = Math.min(start.x, e.clientX), y0 = Math.min(start.y, e.clientY);
      const w = Math.abs(dx), h = Math.abs(dy);
      box.style.cssText = `position:fixed;left:${x0}px;top:${y0}px;width:${w}px;height:${h}px;` +
        'border:1.5px solid rgba(10,132,255,.9);background:rgba(10,132,255,.12);' +
        'border-radius:6px;pointer-events:none;z-index:60';
      const sel = new Set(base);
      for (const b of pickList.querySelectorAll('button[data-pick]')) {
        const r = b.getBoundingClientRect();
        if (r.left < x0 + w && r.right > x0 && r.top < y0 + h && r.bottom > y0) sel.add(b.dataset.pick);
      }
      picked.clear();
      sel.forEach((id) => picked.add(id));
      pickList.querySelectorAll('button[data-pick]').forEach(paint);
    });
    const endDrag = () => {
      if (!start) return;
      if (moved) suppressUntil = performance.now() + 350;
      stopDrag();
    };
    pickList.addEventListener('pointerup', endDrag);
    pickList.addEventListener('pointercancel', endDrag);
    $('#createDeck').addEventListener('click', async () => {
      const name = ($('#deckName').value || '').trim() || '未命名套牌';
      if (!picked.size) { toast('至少选一张卡'); return; }
      await DB.put('decks', { id: uid(), name, cardIds: [...picked], createdAt: Date.now() });
      hideModal();
      await loadAll();
      state.tab = 'decks';
      render();
    });
    showModal();
  }

  function openDeck(deckId) {
    const deck = state.decks.find((d) => d.id === deckId);
    if (!deck) return;
    const cards = deck.cardIds.map((id) => state.cards.find((c) => c.id === id)).filter(Boolean);
    $('#sheetBody').innerHTML = `
      <h2 style="margin:0 0 4px">${escapeHTML(deck.name)}</h2>
      <div class="meta">${cards.length} 张卡 · 点击查看</div>
      <div class="grid">${cards.map((c) => bookHTML(c)).join('')}</div>
      <div class="detail-actions" style="margin-top:20px">
        <button class="btn" data-draw-deck="${deck.id}">从这套抽一张</button>
        <button class="btn" data-export-deck="${deck.id}">分享这套牌</button>
        <button class="btn ghost" data-del-deck="${deck.id}">删除套牌</button>
      </div>`;
    showOverlay('#overlay');
  }

  /* ---------------- 设置 ---------------- */
  function openSettings() {
    const body = $('#modalBody');
    body.innerHTML = `
      <h3 style="margin:0 0 10px">设置</h3>
      <div class="field">
        <label>默认卡背（可切换）</label>
        <div class="pick" id="backPick">
          <button data-backpick="default" class="${!state.settings.activeBack ? 'on' : ''}"
            style="display:grid;place-items:center;background:#1b2c45;color:#fff;font-size:12px">默认</button>
          ${state.backs.map((b) => `
            <button data-backpick="${b.id}" class="${state.settings.activeBack === b.id ? 'on' : ''}">
              <img src="${src(b.blob)}" alt="">
            </button>`).join('')}
        </div>
      </div>
      <div class="field">
        <label>数据</label>
        <div class="row" style="justify-content:flex-start;flex-wrap:wrap">
          <button class="btn" id="doExport">导出备份</button>
          <label class="btn">导入备份 / 分享包
            <input type="file" id="doImport" accept=".zip,application/zip" hidden>
          </label>
          <button class="btn ghost" id="clearAll">清空全部数据</button>
        </div>
        <small style="color:var(--sub);font-size:12px;margin-top:6px;display:block">
          备份是一个 zip（内含 manifest.json 和原图），可以换设备恢复，也可以发给别人导入。
        </small>
      </div>
      <div class="row"><button class="btn primary" data-close-modal>完成</button></div>`;

    $('#backPick').addEventListener('click', async (e) => {
      const b = e.target.closest('button[data-backpick]');
      if (!b) return;
      const id = b.dataset.backpick;
      await DB.setSetting('activeBack', id === 'default' ? null : id);
      await loadAll();
      $$('#backPick button').forEach((x) => x.classList.toggle('on', x === b));
    });

    $('#doExport').addEventListener('click', async () => {
      try {
        const r = await Backup.exportAll(DB);
        toast(`已导出 ${r.cards} 张卡 · ${r.decks} 套牌`);
      } catch (err) { toast('导出失败：' + err.message); }
    });

    $('#doImport').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const r = await Backup.importFile(DB, file);
        hideModal();
        await loadAll();
        render();
        toast(`导入完成：卡 ${r.cards} · 卡背 ${r.backs} · 套牌 ${r.decks} · 跳过 ${r.skipped}`);
      } catch (err) { toast('导入失败：' + err.message); }
    });

    $('#clearAll').addEventListener('click', async () => {
      if (!confirm('确定清空所有卡牌、卡背和套牌？')) return;
      await Promise.all([DB.clear('cards'), DB.clear('backs'), DB.clear('decks'), DB.clear('settings')]);
      hideModal();
      await loadAll();
      render();
      toast('已清空');
    });

    showModal();
  }

  /* ---------------- 覆盖层 / 弹窗 ---------------- */
  function showOverlay(sel) { $(sel).hidden = false; document.body.style.overflow = 'hidden'; }
  function hideOverlay() { $('#overlay').hidden = true; document.body.style.overflow = ''; }
  function showModal() { $('#modal').hidden = false; }
  function hideModal() { $('#modal').hidden = true; $('#modalBody').innerHTML = ''; }

  let toastTimer = null;
  function toast(msg) {
    let el = $('#toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      el.style.cssText = 'position:fixed;left:50%;bottom:34px;transform:translateX(-50%);background:rgba(0,0,0,.82);color:#fff;padding:10px 18px;border-radius:999px;font-size:13px;z-index:99;opacity:0;transition:.2s';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.style.opacity = '1';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.style.opacity = '0'; }, 1600);
  }

  /* ---------------- 事件绑定 ---------------- */
  function bind() {
    $('#tabs').addEventListener('click', (e) => {
      const b = e.target.closest('.tab');
      if (!b) return;
      state.tab = b.dataset.tab;
      render();
    });

    $('#addCards').addEventListener('change', (e) => { importCards(e.target.files); e.target.value = ''; });
    $('#addBack').addEventListener('change', (e) => { importBacks(e.target.files); e.target.value = ''; });
    $('#btnSettings').addEventListener('click', openSettings);
    $('#btnNewDeck').addEventListener('click', openDeckBuilder);

    $('#search').addEventListener('input', (e) => { state.query = e.target.value.trim(); renderLibrary(); });
    $('#sort').addEventListener('change', (e) => { state.sort = e.target.value; renderLibrary(); });

    $('#draw1').addEventListener('click', () => draw(1));
    $('#draw5').addEventListener('click', () => draw(5));
    $('#draw10').addEventListener('click', () => draw(10));
    $('#saveDraw').addEventListener('click', openSaveDraw);
    $('#clearDraw').addEventListener('click', clearDraw);
    $('#drawPool').addEventListener('change', (e) => {
      state.drawPool = e.target.value;
      DB.setSetting('drawPool', state.drawPool).catch(() => {});
      updateDrawHint();
    });

    document.body.addEventListener('click', (e) => {
      const demo = e.target.closest('[data-demo]');
      if (demo) { loadDemo(); return; }

      const card = e.target.closest('[data-card]');
      if (card) { openDetail(card.dataset.card); return; }

      const view = e.target.closest('[data-view]');
      if (view) { openViewer(view.dataset.view, view.dataset.mode); return; }

      const deck = e.target.closest('[data-deck]');
      if (deck) { openDeck(deck.dataset.deck); return; }

      const drawDeck = e.target.closest('[data-draw-deck]');
      if (drawDeck) {
        const d = state.decks.find((x) => x.id === drawDeck.dataset.drawDeck);
        if (d) {
          state.drawPool = 'deck:' + d.id;
          DB.setSetting('drawPool', state.drawPool).catch(() => {});
          state.tab = 'draw';
          hideOverlay();
          render();
          draw(1);
        }
        return;
      }

      const exportDeck = e.target.closest('[data-export-deck]');
      if (exportDeck) {
        const d = state.decks.find((x) => x.id === exportDeck.dataset.exportDeck);
        if (d) {
          Backup.exportDeck(DB, d)
            .then((r) => toast(`已导出套牌（${r.cards} 张）`))
            .catch((err) => toast('导出失败：' + err.message));
        }
        return;
      }

      const delDeck = e.target.closest('[data-del-deck]');
      if (delDeck) {
        DB.del('decks', delDeck.dataset.delDeck).then(async () => {
          hideOverlay(); await loadAll(); render();
        });
        return;
      }

      const del = e.target.closest('[data-del]');
      if (del) {
        const id = del.dataset.del;
        if (!confirm('删除这张卡？')) return;
        DB.del('cards', id).then(async () => {
          hideOverlay();
          await loadAll();
          // 从套牌里移除
          for (const d of state.decks) {
            if (d.cardIds.includes(id)) {
              d.cardIds = d.cardIds.filter((x) => x !== id);
              await DB.put('decks', d);
            }
          }
          await loadAll(); render();
        });
        return;
      }

      const backBtn = e.target.closest('[data-back]');
      if (backBtn) {
        cycleCardBack(backBtn.dataset.back);
        return;
      }

      if (e.target.closest('[data-close-modal]')) { hideModal(); return; }
    });

    $('#btnClose').addEventListener('click', hideOverlay);
    $('#overlay').addEventListener('click', (e) => { if (e.target.id === 'overlay') hideOverlay(); });
    $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') hideModal(); });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { hideOverlay(); hideModal(); }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const el = $('#card3d');
        if (!el) return;
        const cur = parseFloat((el.style.transform.match(/rotateY\((-?[\d.]+)deg\)/) || [0, 0])[1]) || 0;
        el.style.transform = `rotateX(0deg) rotateY(${cur + (e.key === 'ArrowRight' ? -180 : 180)}deg)`;
      }
    });

    // 拖拽导入
    ['dragover', 'drop'].forEach((t) => document.addEventListener(t, (e) => e.preventDefault()));

    // 虚拟滚动
    window.addEventListener('scroll', () => {
      if (state.tab === 'library') scheduleVirtual();
    }, { passive: true });
    window.addEventListener('resize', () => {
      if (state.tab === 'library') renderLibrary();
    });
    document.addEventListener('drop', (e) => {
      if (e.dataTransfer.files && e.dataTransfer.files.length) importCards(e.dataTransfer.files);
    });

    window.addEventListener('beforeunload', () => {
      for (const u of urls.values()) URL.revokeObjectURL(u);
    });
  }

  async function cycleCardBack(cardId) {
    const card = state.cards.find((c) => c.id === cardId);
    if (!card) return;
    const options = [null, ...state.backs.map((b) => b.id)];
    const cur = card.back || null;
    const idx = options.indexOf(cur);
    const next = options[(idx + 1) % options.length];
    card.back = next;
    await DB.put('cards', card);
    await loadAll();
    openDetail(cardId);
    toast(next ? '已切换卡背' : '已恢复默认卡背');
  }

  /* ---------------- URL 参数（开发/截图用） ---------------- */
  async function applyUrlState() {
    const q = new URLSearchParams(location.search);
    if (q.get('demo') === '1' && state.cards.length === 0) {
      await loadDemo();
    }
    const tab = q.get('tab');
    if (tab) state.tab = tab;
    render();
    const card = q.get('card');
    if (card) {
      const c = state.cards[Number(card) - 1];
      if (c) {
        const view = q.get('view');
        if (view) {
          openViewer(c.id, view);
          const rot = Number(q.get('rot') || 0);
          const el = document.querySelector('#card3d');
          if (el && view === '3d') el.style.transform = `rotateX(0deg) rotateY(${rot}deg)`;
        } else {
          openDetail(c.id);
        }
      }
    }
  }

  /* ---------------- PWA ---------------- */
  const canSW = 'serviceWorker' in navigator &&
    (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname));
  if (canSW) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* 离线缓存失败不影响使用 */ });
  }

  /* ---------------- 启动 ---------------- */
  bind();
  loadAll().then(applyUrlState).then(() => {
    // ?nomigrate=1 用于性能基准：跳过缩略图补生成
    if (!location.search.includes('nomigrate')) ensureThumbs();
  }).catch((err) => {
    console.error(err);
    toast('数据加载失败：' + err.message);
  });
})();
