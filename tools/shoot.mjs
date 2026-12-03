/* 用 Chrome DevTools Protocol 截图（仅开发验收用）
   1) chrome --headless=new --remote-debugging-port=9333 --user-data-dir=<profile>
   2) node tools/shoot.mjs
*/
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = 9333;
const BASE = 'http://127.0.0.1:8123/';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'shots');
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function newPage() {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' });
  if (!res.ok) throw new Error('无法创建页面: ' + res.status);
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
    ws.onerror = () => reject(new Error('WebSocket 连接失败'));
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result);
      }
    };
  });
}

async function main() {
  const page = await newPage();
  const cdp = await connect(page.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1380, height: 940, deviceScaleFactor: 1, mobile: false,
  });

  const js = async (expr) => {
    const r = await cdp.send('Runtime.evaluate', {
      expression: expr, awaitPromise: true, returnByValue: true,
    });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  };
  const waitFor = async (expr, timeout = 12000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      try { if (await js(expr)) return true; } catch (e) { /* keep polling */ }
      await sleep(200);
    }
    throw new Error('等待超时: ' + expr);
  };
  const shot = async (name) => {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(data, 'base64'));
    console.log('shot', name);
  };

  await cdp.send('Page.navigate', { url: BASE });
  await sleep(1000);
  await js(`(async()=>{await DB.clear('cards');await DB.clear('backs');await DB.clear('decks');await DB.clear('settings');location.reload();return 1})()`);
  await sleep(1200);

  await waitFor(`!!document.querySelector('[data-demo]')`);
  await js(`document.querySelector('[data-demo]').click()`);
  await waitFor(`document.querySelectorAll('#cardGrid .book').length >= 3`, 20000);
  await sleep(700);
  await shot('01-library.png');

  await js(`document.querySelectorAll('#cardGrid .book')[2].click()`);
  await waitFor(`!!document.querySelector('[data-view]')`);
  await sleep(400);
  await shot('02-detail.png');

  await js(`document.querySelector('[data-view][data-mode="3d"]').click()`);
  await waitFor(`!!document.querySelector('#card3d')`);
  await sleep(500);
  await js(`document.querySelector('#card3d').style.transform='rotateX(0deg) rotateY(-38deg)'`);
  await sleep(650);
  await shot('03-viewer3d.png');

  await js(`document.querySelector('#card3d').style.transform='rotateX(0deg) rotateY(180deg)'`);
  await sleep(650);
  await shot('04-viewer-back.png');

  await js(`document.querySelector('#btnClose').click();document.querySelector('.tab[data-tab="draw"]').click();`);
  await sleep(350);
  await js(`document.querySelector('#draw5').click()`);
  await waitFor(`document.querySelectorAll('#drawResult .book').length >= 3`);
  await sleep(900);
  await shot('05-draw.png');

  await js(`document.querySelector('#saveDraw').click()`);
  await waitFor(`!!document.querySelector('#saveTarget')`);
  await sleep(500);
  await shot('11-save-draw.png');
  await js(`document.querySelector('[data-close-modal]').click()`);

  await js(`document.querySelector('.tab[data-tab="decks"]').click()`);
  await sleep(300);
  await js(`document.querySelector('#btnNewDeck').click()`);
  await waitFor(`!!document.querySelector('#pickList')`);
  await sleep(400);

  // 拖拽框选（按住拖到一半时截图）
  const box = await js(`(()=>{
    const pl=document.querySelector('#pickList'), r=pl.getBoundingClientRect();
    return {x1:r.left+6,y1:r.top+6,x2:r.right-6,y2:r.top+Math.min(r.height-6,270)};
  })()`);
  const mouse = (type, x, y, buttons) => cdp.send('Input.dispatchMouseEvent', {
    type, x, y, button: 'left', buttons, clickCount: 1,
  });
  await mouse('mousePressed', box.x1, box.y1, 1);
  await sleep(60);
  for (let i = 1; i <= 6; i++) {
    await mouse('mouseMoved', box.x1 + (box.x2 - box.x1) * i / 6,
      box.y1 + (box.y2 - box.y1) * i / 6, 1);
    await sleep(45);
  }
  await shot('08-marquee.png');
  await mouse('mouseReleased', box.x2, box.y2, 0);
  await sleep(400);
  await shot('09-selected.png');

  await js(`document.querySelector('#createDeck').click()`);
  await waitFor(`!!document.querySelector('.deck-card')`, 8000);
  await sleep(600);
  await shot('06-decks.png');

  await js(`document.querySelector('.deck-card').click()`);
  await waitFor(`!!document.querySelector('[data-draw-deck]')`);
  await sleep(500);
  await shot('07-deck-open.png');

  // 设置（导出/导入/卡背）
  await js(`document.querySelector('#btnClose').click(); document.querySelector('#btnSettings').click();`);
  await waitFor(`!!document.querySelector('#doExport')`);
  await sleep(500);
  await shot('10-settings.png');

  cdp.close();
  console.log('done');
}

main().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
