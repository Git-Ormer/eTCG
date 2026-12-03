/* 功能自测：拖拽框选 + 备份导出/导入回环 + PWA 注册（开发用） */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = 9333;
const BASE = 'http://127.0.0.1:8123/';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function newPage() {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' });
  return res.json();
}
function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const pending = new Map();
    let seq = 0;
    ws.onopen = () => resolve({
      send(method, params = {}) {
        return new Promise((res, rej) => {
          const id = ++seq;
          pending.set(id, { res, rej });
          ws.send(JSON.stringify({ id, method, params }));
        });
      },
      close() { try { ws.close(); } catch {} },
    });
    ws.onerror = () => reject(new Error('ws fail'));
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) {
        const { res, rej } = pending.get(m.id);
        pending.delete(m.id);
        m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
      }
    };
  });
}

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}${detail ? ' | ' + detail : ''}`);
};

async function main() {
  const page = await newPage();
  const cdp = await connect(page.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1380, height: 940, deviceScaleFactor: 1, mobile: false });

  const js = async (expr) => {
    const r = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  };
  const waitFor = async (expr, timeout = 15000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      try { if (await js(expr)) return true; } catch (e) {}
      await sleep(200);
    }
    throw new Error('waitFor timeout: ' + expr);
  };

  await cdp.send('Page.navigate', { url: BASE });
  await sleep(900);
  await js(`(async()=>{await DB.clear('cards');await DB.clear('backs');await DB.clear('decks');await DB.clear('settings');location.reload();return 1})()`);
  await sleep(1000);
  await waitFor(`!!document.querySelector('[data-demo]')`);
  await js(`document.querySelector('[data-demo]').click()`);
  await waitFor(`document.querySelectorAll('#cardGrid .book').length >= 5`, 20000);
  const seeded = await js(`document.querySelectorAll('#cardGrid .book').length`);
  check('seed demo cards', seeded >= 5, `${seeded} cards`);

  // ---------- marquee selection ----------
  await js(`document.querySelector('.tab[data-tab="decks"]').click();`);
  await sleep(200);
  await js(`document.querySelector('#btnNewDeck').click();`);
  await waitFor(`!!document.querySelector('#pickList')`);
  await sleep(300);

  const rect = await js(`(()=>{
    const pl=document.querySelector('#pickList'); const r=pl.getBoundingClientRect();
    return {x1:r.left+6,y1:r.top+6,x2:r.right-6,y2:r.top+Math.min(r.height-6,270)};
  })()`);
  const send = (type, x, y) => cdp.send('Input.dispatchMouseEvent', {
    type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1,
  });
  await send('mousePressed', rect.x1, rect.y1);
  await sleep(60);
  for (let i = 1; i <= 6; i++) {
    await send('mouseMoved', rect.x1 + (rect.x2 - rect.x1) * i / 6, rect.y1 + (rect.y2 - rect.y1) * i / 6);
    await sleep(40);
  }
  await send('mouseReleased', rect.x2, rect.y2);
  await sleep(400);
  const selected = await js(`document.querySelectorAll('#pickList button.on').length`);
  check('drag marquee selection', selected >= 3, `${selected} selected`);

  // ---------- backup round trip ----------
  const info = await js(`(async()=>{
    const cards=await DB.all('cards'), backs=await DB.all('backs'), decks=await DB.all('decks');
    const zip=await Backup._buildPackage({cards,backs,decks,activeBack:null});
    const files=await Backup._readZip(zip);
    const man=JSON.parse(new TextDecoder().decode(files['manifest.json']));
    window.__zip = zip;
    return {size:zip.size, files:Object.keys(files).length, cards:man.cards.length, decks:man.decks.length};
  })()`);
  check('build zip package', info.size > 1000 && info.cards >= 5,
    `${(info.size / 1024 / 1024).toFixed(2)} MB, ${info.files} files, ${info.cards} cards`);

  const imported = await js(`(async()=>{
    await DB.clear('cards'); await DB.clear('backs'); await DB.clear('decks');
    const r = await Backup.importFile(DB, window.__zip);
    const cards = await DB.all('cards');
    return {added:r, count:cards.length};
  })()`);
  check('import after wipe', imported.count === info.cards,
    `${imported.count} cards (added=${imported.added.cards}, skipped=${imported.added.skipped})`);

  const dup = await js(`(async()=>await Backup.importFile(DB, window.__zip))()`);
  check('duplicate import is skipped', dup.cards === 0 && dup.skipped > 0, `skipped=${dup.skipped}`);

  // ---------- PWA ----------
  const sw = await js(`(async()=>{ const r = await navigator.serviceWorker.getRegistration(); return !!r; })()`);
  check('service worker registered', sw);
  const manifestOk = await js(`(async()=>{ const r=await fetch('manifest.webmanifest'); const j=await r.json(); return !!j.icons; })()`);
  check('manifest reachable', manifestOk);

  // ---------- draw scope + save to deck ----------
  await js(`(async()=>{
    const cards = await DB.all('cards');
    await DB.put('decks', {id:'deckA', name:'测试套牌', cardIds: cards.slice(0,3).map(c=>c.id), createdAt: Date.now()});
    return 1;
  })()`);
  await cdp.send('Page.navigate', { url: BASE });
  await waitFor(`document.querySelectorAll('#cardGrid .book').length > 0`, 20000);

  const scope = await js(`(async()=>{
    document.querySelector('.tab[data-tab="draw"]').click();
    const sel=document.querySelector('#drawPool');
    sel.value='deck:deckA';
    sel.dispatchEvent(new Event('change'));
    document.querySelector('#draw10').click();
    await new Promise(r=>setTimeout(r,400));
    const ids=[...document.querySelectorAll('#drawResult .book')].map(b=>b.dataset.card);
    const deck=await DB.get('decks','deckA');
    return {ids, count: ids.length, allIn: ids.every(i=>deck.cardIds.includes(i)),
            hint: document.querySelector('#drawHint').textContent};
  })()`);
  check('draw pool = one deck', scope.count === 3 && scope.allIn, `${scope.count} drawn, hint="${scope.hint}"`);

  const saved = await js(`(async()=>{
    document.querySelector('#saveDraw').click();
    await new Promise(r=>setTimeout(r,250));
    const sel=document.querySelector('#saveTarget');
    sel.value='__new'; sel.dispatchEvent(new Event('change'));
    document.querySelector('#newDeckName').value='抽卡收藏';
    document.querySelector('#doSaveDraw').click();
    await new Promise(r=>setTimeout(r,700));
    const decks=await DB.all('decks');
    const nd=decks.find(d=>d.name==='抽卡收藏');
    return {decks:decks.length, size: nd ? nd.cardIds.length : -1};
  })()`);
  check('save draw into new deck', saved.size === 3, `deck size=${saved.size}, total decks=${saved.decks}`);

  const dedupe = await js(`(async()=>{
    document.querySelector('#draw10').click();
    await new Promise(r=>setTimeout(r,400));
    document.querySelector('#saveDraw').click();
    await new Promise(r=>setTimeout(r,250));
    const sel=document.querySelector('#saveTarget');
    const opt=[...sel.options].find(o=>o.textContent.includes('抽卡收藏'));
    sel.value=opt.value; sel.dispatchEvent(new Event('change'));
    document.querySelector('#doSaveDraw').click();
    await new Promise(r=>setTimeout(r,700));
    const decks=await DB.all('decks');
    const nd=decks.find(d=>d.name==='抽卡收藏');
    return nd ? nd.cardIds.length : -1;
  })()`);
  check('re-saving does not duplicate', dedupe === 3, `deck size=${dedupe}`);

  // ---------- virtual scrolling ----------
  await js(`(async()=>{
    await DB.clear('cards'); await DB.clear('backs'); await DB.clear('decks');
    const c=document.createElement('canvas'); c.width=360; c.height=554;
    const ctx=c.getContext('2d');
    const mk=(hue)=>new Promise(res=>{
      ctx.fillStyle='hsl('+hue+',70%,60%)'; ctx.fillRect(0,0,360,554);
      ctx.fillStyle='#fff'; ctx.font='600 90px sans-serif'; ctx.textAlign='center';
      ctx.fillText('CARD', 180, 300);
      c.toBlob(res,'image/webp',0.8);
    });
    const now=Date.now();
    for(let i=0;i<300;i++){
      const blob=await mk(i%360);
      await DB.put('cards',{id:'v'+i,title:'卡 '+(i+1),front:blob,thumb:blob,back:null,createdAt:now+i});
    }
    return 300;
  })()`);
  await cdp.send('Page.navigate', { url: BASE });
  await waitFor(`document.querySelectorAll('#cardGrid .book').length > 0`, 20000);
  const domCount = await js(`document.querySelectorAll('#cardGrid .book').length`);
  check('virtual scroll limits DOM nodes', domCount > 0 && domCount < 80, `${domCount} nodes for 300 cards`);
  const gridH = await js(`parseFloat(document.querySelector('#cardGrid').style.height)||0`);
  check('spacer height covers all rows', gridH > 2000, `${Math.round(gridH)}px`);

  const firstId = await js(`document.querySelector('#cardGrid .book').dataset.card`);
  await js(`window.scrollTo(0, document.body.scrollHeight * 0.5)`);
  await sleep(500);
  const midId = await js(`document.querySelector('#cardGrid .book').dataset.card`);
  check('scroll re-renders window', firstId !== midId, `${firstId} -> ${midId}`);

  await js(`window.scrollTo(0, document.body.scrollHeight)`);
  await sleep(500);
  const lastIds = await js(`[...document.querySelectorAll('#cardGrid .book')].map(b=>b.dataset.card).slice(-1)[0]`);
  check('can reach last card', lastIds === 'v299', String(lastIds));

  fs.mkdirSync(path.join(ROOT, 'shots'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'shots', 'test-report.json'), JSON.stringify(results, null, 1));
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  cdp.close();
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
