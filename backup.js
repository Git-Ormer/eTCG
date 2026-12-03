/* 备份 / 分享：把卡牌、卡背、套牌打包成 zip（浏览器原生 CompressionStream，无第三方库） */
(function (global) {
  'use strict';

  /* ---------- 工具 ---------- */
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  function crc32(u8) {
    let c, crc = 0xFFFFFFFF;
    for (let i = 0; i < u8.length; i++) {
      c = (crc ^ u8[i]) & 0xFF;
      for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xEDB88320 : c >>> 1;
      crc = (crc >>> 8) ^ c;
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  async function blobToU8(blob) {
    return new Uint8Array(await blob.arrayBuffer());
  }

  async function deflateRaw(u8) {
    if (typeof CompressionStream === 'undefined') return null;
    const cs = new CompressionStream('deflate-raw');
    const stream = new Blob([u8]).stream().pipeThrough(cs);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function inflateRaw(u8) {
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([u8]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  const u16 = (n) => [n & 0xFF, (n >>> 8) & 0xFF];
  const u32 = (n) => [n & 0xFF, (n >>> 8) & 0xFF, (n >>> 16) & 0xFF, (n >>> 24) & 0xFF];

  /* ---------- 写 zip ---------- */
  async function makeZip(entries) {
    const chunks = [];
    const central = [];
    let offset = 0;

    for (const { name, data } of entries) {
      const nameBytes = enc.encode(name);
      const crc = crc32(data);
      let payload = data;
      let method = 0;
      if (data.length > 256) {
        const def = await deflateRaw(data).catch(() => null);
        if (def && def.length < data.length) { payload = def; method = 8; }
      }
      const local = new Uint8Array(30 + nameBytes.length);
      const dv = new DataView(local.buffer);
      dv.setUint32(0, 0x04034b50, true);
      dv.setUint16(4, 20, true);
      dv.setUint16(6, 0x0800, true);      // UTF-8 文件名
      dv.setUint16(8, method, true);
      dv.setUint16(10, 0, true);          // 时间
      dv.setUint16(12, 0, true);          // 日期
      dv.setUint32(14, crc, true);
      dv.setUint32(18, payload.length, true);
      dv.setUint32(22, data.length, true);
      dv.setUint16(26, nameBytes.length, true);
      dv.setUint16(28, 0, true);
      local.set(nameBytes, 30);

      chunks.push(local, payload);

      const cd = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(cd.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, method, true);
      cv.setUint16(12, 0, true);
      cv.setUint16(14, 0, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, payload.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      cd.set(nameBytes, 46);
      central.push(cd);

      offset += local.length + payload.length;
    }

    const cdStart = offset;
    let cdSize = 0;
    for (const c of central) { chunks.push(c); cdSize += c.length; }

    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, central.length, true);
    ev.setUint16(10, central.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, cdStart, true);
    chunks.push(eocd);

    return new Blob(chunks, { type: 'application/zip' });
  }

  /* ---------- 读 zip ---------- */
  async function readZip(blob) {
    const buf = new Uint8Array(await blob.arrayBuffer());
    const dv = new DataView(buf.buffer);
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('不是有效的 zip 文件');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const files = {};
    for (let i = 0; i < count; i++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('zip 中央目录损坏');
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const nameLen = dv.getUint16(p + 28, true);
      const extraLen = dv.getUint16(p + 30, true);
      const commentLen = dv.getUint16(p + 32, true);
      const localOff = dv.getUint32(p + 42, true);
      const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen));
      // 本地头
      const lNameLen = dv.getUint16(localOff + 26, true);
      const lExtraLen = dv.getUint16(localOff + 28, true);
      const start = localOff + 30 + lNameLen + lExtraLen;
      let data = buf.subarray(start, start + csize);
      if (method === 8) data = await inflateRaw(data);
      files[name] = data;
      p += 46 + nameLen + extraLen + commentLen;
    }
    return files;
  }

  /* ---------- 业务 ---------- */
  const IMG_EXT = (type) => {
    if (/jpeg|jpg/.test(type)) return 'jpg';
    if (/webp/.test(type)) return 'webp';
    if (/gif/.test(type)) return 'gif';
    return 'png';
  };

  async function buildPackage({ cards, backs, decks, activeBack }) {
    const entries = [];
    const manifest = { app: 'ecards', version: 1, exportedAt: new Date().toISOString(),
                       cards: [], backs: [], decks: [], activeBack: activeBack || null };

    for (const c of cards) {
      const file = `images/card-${c.id}.${IMG_EXT(c.front.type)}`;
      entries.push({ name: file, data: await blobToU8(c.front) });
      let backFile = null;
      if (c.back) {
        const bb = backs.find((b) => b.id === c.back);
        if (bb) {
          backFile = `images/back-${bb.id}.${IMG_EXT(bb.blob.type)}`;
          if (!entries.some((e) => e.name === backFile)) {
            entries.push({ name: backFile, data: await blobToU8(bb.blob) });
            manifest.backs.push({ id: bb.id, name: bb.name, createdAt: bb.createdAt, file: backFile });
          }
        }
      }
      manifest.cards.push({ id: c.id, title: c.title, createdAt: c.createdAt,
                            front: file, back: backFile });
    }

    for (const b of backs) {
      const file = `images/back-${b.id}.${IMG_EXT(b.blob.type)}`;
      if (!entries.some((e) => e.name === file)) {
        entries.push({ name: file, data: await blobToU8(b.blob) });
        manifest.backs.push({ id: b.id, name: b.name, createdAt: b.createdAt, file });
      }
    }

    manifest.decks = decks.map((d) => ({ id: d.id, name: d.name, cardIds: d.cardIds, createdAt: d.createdAt }));

    entries.unshift({ name: 'manifest.json', data: enc.encode(JSON.stringify(manifest, null, 1)) });
    return makeZip(entries);
  }

  function download(blob, filename) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  const stamp = () => {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
  };

  const api = {
    /* 内部工具（测试与二次开发用） */
    _buildPackage: buildPackage,
    _readZip: readZip,
    _makeZip: makeZip,

    /** 导出全部数据 */
    async exportAll(DB) {
      const [cards, backs, decks, settings] = await Promise.all([
        DB.all('cards'), DB.all('backs'), DB.all('decks'), DB.settings(),
      ]);
      if (!cards.length && !decks.length) throw new Error('没有可导出的内容');
      const zip = await buildPackage({ cards, backs, decks, activeBack: settings.activeBack });
      download(zip, `ecards-backup-${stamp()}.zip`);
      return { cards: cards.length, backs: backs.length, decks: decks.length };
    },

    /** 导出某一套牌（可分享给别人） */
    async exportDeck(DB, deck) {
      const [cards, backs, settings] = await Promise.all([
        DB.all('cards'), DB.all('backs'), DB.settings(),
      ]);
      const picked = cards.filter((c) => deck.cardIds.includes(c.id));
      if (!picked.length) throw new Error('这套牌是空的');
      const zip = await buildPackage({
        cards: picked, backs, decks: [deck], activeBack: settings.activeBack,
      });
      const safe = deck.name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 40);
      download(zip, `deck-${safe}-${stamp()}.zip`);
      return { cards: picked.length };
    },

    /** 读入备份 / 分享包，返回统计 */
    async importFile(DB, file) {
      const files = await readZip(file);
      const manifestRaw = files['manifest.json'];
      if (!manifestRaw) throw new Error('压缩包里没有 manifest.json');
      const manifest = JSON.parse(dec.decode(manifestRaw));
      const existingCards = new Set((await DB.all('cards')).map((c) => c.id));
      const existingBacks = new Set((await DB.all('backs')).map((b) => b.id));
      const existingDecks = new Set((await DB.all('decks')).map((d) => d.id));

      let added = { cards: 0, backs: 0, decks: 0, skipped: 0 };

      for (const b of manifest.backs || []) {
        if (existingBacks.has(b.id) || !files[b.file]) { added.skipped++; continue; }
        await DB.put('backs', {
          id: b.id, name: b.name, createdAt: b.createdAt || Date.now(),
          blob: new Blob([files[b.file]], { type: 'image/png' }),
        });
        added.backs++;
      }

      for (const c of manifest.cards || []) {
        if (existingCards.has(c.id) || !files[c.front]) { added.skipped++; continue; }
        await DB.put('cards', {
          id: c.id, title: c.title, createdAt: c.createdAt || Date.now(),
          front: new Blob([files[c.front]], { type: 'image/png' }),
          back: c.back || null,
        });
        added.cards++;
      }

      for (const d of manifest.decks || []) {
        if (existingDecks.has(d.id)) { added.skipped++; continue; }
        await DB.put('decks', {
          id: d.id, name: d.name, createdAt: d.createdAt || Date.now(),
          cardIds: (d.cardIds || []).filter((id) => existingCards.has(id) ||
                    (manifest.cards || []).some((c) => c.id === id)),
        });
        added.decks++;
      }

      return added;
    },
  };

  global.Backup = api;
})(window);
