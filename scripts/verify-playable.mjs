// 端到端验证生产站点的实际可播率（真实 Chromium + CDP）
// 重点：搜索是否返回结果、外链探测后有多少卡片可播、按钮状态分布
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const CHROME = process.env.CHROME
  || 'C:/Users/haila/AppData/Local/ms-playwright/chromium-1234/chrome-win64/chrome.exe';
const SITE = process.env.SITE || 'https://ms-dj4.pages.dev';
const KW = process.env.KW || '晴天';
const PORT = 9340;

const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--no-proxy-server',
  '--no-first-run', '--disable-extensions', `--remote-debugging-port=${PORT}`,
  '--user-data-dir=' + (process.env.TMP || 'C:/Users/haila/AppData/Local/Temp') + '/cdp-playable-' + Date.now(),
  'about:blank',
], { stdio: 'ignore' });

let wsUrl = null;
for (let i = 0; i < 40 && !wsUrl; i++) {
  await sleep(300);
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
    const list = await r.json();
    const page = list.find((t) => t.type === 'page');
    if (page && page.webSocketDebuggerUrl) wsUrl = page.webSocketDebuggerUrl;
  } catch (e) {}
}
if (!wsUrl) { console.log('!! 无法连接 CDP'); chrome.kill(); process.exit(1); }

const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let msgId = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const { res, rej } = pending.get(m.id);
    pending.delete(m.id);
    m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
  }
};
const send = (method, params) => new Promise((res, rej) => {
  const id = ++msgId;
  pending.set(id, { res, rej });
  ws.send(JSON.stringify({ id, method, params: params || {} }));
});

await send('Page.enable');
await send('Runtime.enable');
await send('Page.navigate', { url: SITE });

// 等导航完成：轮询 location.href，直到落在站点域名（避免 evaluate 跑在 about:blank）
for (let i = 0; i < 60; i++) {
  await sleep(300);
  try {
    const r = await send('Runtime.evaluate', { expression: 'location.href', returnByValue: true });
    const href = r.result && r.result.value;
    if (href && href.includes('ms-dj4.pages.dev')) break;
  } catch (e) {}
}

const EXPR = `(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  if (document.readyState !== 'complete') await new Promise(r => window.addEventListener('load', r, { once: true }));
  for (let i = 0; i < 60; i++) {
    const p = document.getElementById('platforms');
    if (p && p.children.length > 0) break;
    await sleep(200);
  }
  await sleep(600);

  const kw = document.getElementById('keyword');
  kw.value = ${JSON.stringify(KW)};
  document.getElementById('searchForm').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));

  let cards = [];
  for (let i = 0; i < 60; i++) {
    await sleep(400);
    cards = [...document.querySelectorAll('.result-card')];
    if (cards.length) break;
  }
  // 等外链探测跑完（最多 35 秒）
  for (let i = 0; i < 35; i++) {
    await sleep(1000);
    const statuses = [...document.querySelectorAll('.result-card')].map(c => (c.querySelector('.rc-status')?.textContent||'').trim());
    const settled = statuses.filter(s => /可播|播放|外链|付费|无源|酷狗|去酷狗|不可用|失效/.test(s)).length;
    if (settled >= cards.length * 0.6) break;
  }

  const rows = [...document.querySelectorAll('.result-card')].map(c => {
    const btn = c.querySelector('.rc-btn.play');
    return {
      title: (c.querySelector('.rc-title')?.textContent||'').trim().slice(0, 40),
      status: (c.querySelector('.rc-status')?.textContent||'').trim(),
      btn: btn ? btn.textContent.trim() : null,
      disabled: btn ? btn.disabled : null,
    };
  });
  const probe = (() => { try { return JSON.parse(localStorage.getItem('ms_outer_probe_v1')||'{}'); } catch(e){ return {}; } })();
  const pv = Object.values(probe);
  return JSON.stringify({
    kw: ${JSON.stringify(KW)},
    hint: (document.getElementById('hint')?.textContent||'').trim().slice(0,120),
    notice: (document.getElementById('resultsMsg')?.textContent||'').trim().slice(0,260),
    total: rows.length,
    probeCount: pv.length,
    probeOk: pv.filter(x=>x.s==='ok').length,
    probeDead: pv.filter(x=>x.s==='dead').length,
    btnPlay: rows.filter(r=>r.btn==='播放').length,
    btnDisabled: rows.filter(r=>r.disabled).length,
    rows: rows.slice(0, 12),
  }, null, 2);
})()`;

let out;
try {
  const r = await send('Runtime.evaluate', { expression: EXPR, awaitPromise: true, returnByValue: true });
  // 诊断：打印原始返回（截取）
  if (process.env.DEBUG) console.error('RAW:', JSON.stringify(r).slice(0, 500));
  out = r.result && r.result.value;
  if (!out && r.result && r.result.description) out = 'EXCEPTION: ' + r.result.description.slice(0, 300);
} catch (e) { out = '评估失败: ' + e.message; }
console.log(out || '(空结果)');
ws.close();
chrome.kill();
process.exit(0);
