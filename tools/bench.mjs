/* 缩略图性能基准：80 个彼此独立的图片副本，比较「原图封面」与「缩略图封面」
   用法：node tools/bench.mjs [卡片数] */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = 9333;
const BASE = 'http://127.0.0.1:8123/';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const N = Number(process.argv[2] || 80);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function newPage() {
  return (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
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

async function main() {
  const cdp = await connect((await newPage()).webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1380, height: 940, deviceScaleFactor: 1, mobile: false });

  const js = async (expr) => {
    const r = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  };
  const waitFor = async (expr, timeout = 120000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      try { if (await js(expr)) return true; } catch (e) {}
      await sleep(150);
    }
    throw new Error('timeout: ' + expr);
  };

  await cdp.send('Page.navigate', { url: BASE });
  await sleep(1200);
  const seeded = await js(`(async()=>{
    await DB.clear('cards'); await DB.clear('backs'); await DB.clear('decks'); await DB.clear('settings');
    const names=['01_万能券','05_陪伴券','09_反悔券','12_夜宵券','14_反弹券','18_真心话券'];
    const bufs=[];
    for (const n of names) {
      const r=await fetch('demo/'+encodeURIComponent(n)+'.png');
      bufs.push(await (await r.blob()).arrayBuffer());
    }
    const now=Date.now();
    for (let i=0;i<${N};i++) {
      // 每个副本都是独立 Blob，浏览器必须各自解码
      const blob=new Blob([bufs[i%bufs.length]],{type:'image/png'});
      await DB.put('cards',{id:'bench'+i,title:'测试卡 '+(i+1),front:blob,back:null,createdAt:now+i});
    }
    return ${N};
  })()`);
  console.log('seeded', seeded);

  const measure = async (query) => {
    await cdp.send('Page.navigate', { url: BASE + query });
    await waitFor(`document.querySelectorAll('#cardGrid .book').length >= ${N}`, 30000);
    // 页面内测量：重渲染 + 首屏 12 张图解码完成
    return js(`(async()=>{
      const t0=performance.now();
      document.querySelector('#sort').dispatchEvent(new Event('change'));
      await new Promise(r=>requestAnimationFrame(r));
      const imgs=[...document.querySelectorAll('#cardGrid .cover img')].slice(0,12);
      await Promise.all(imgs.map(i=>i.decode().catch(()=>{})));
      return Math.round(performance.now()-t0);
    })()`);
  };

  const tFull = await measure('?nomigrate=1');
  console.log('原图封面', tFull, 'ms');

  await cdp.send('Page.navigate', { url: BASE });
  await waitFor(`document.querySelectorAll('#cardGrid .book').length >= ${N}`, 30000);
  const t0mig = Date.now();
  await waitFor(`(async()=>{const c=await DB.all('cards');return c.length>=${N} && c.every(x=>!!x.thumb)})()`, 300000);
  const migMs = Date.now() - t0mig;

  const tThumb = await measure('');
  console.log('缩略图封面', tThumb, 'ms');
  console.log('补生成耗时', migMs, 'ms');

  const delta = Math.round((1 - tThumb / tFull) * 100);
  console.log(`首屏渲染 + 解码耗时下降 ${delta}%`);

  const out = { n: N, fullMs: tFull, thumbMs: tThumb, migMs, delta };
  fs.writeFileSync(path.join(ROOT, 'shots', 'bench.json'), JSON.stringify(out, null, 1));
  cdp.close();
  process.exit(0);
}

main().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
