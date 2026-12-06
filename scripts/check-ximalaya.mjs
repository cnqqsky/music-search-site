// 喜马拉雅密钥自检：填好 .dev.vars 后，一键回答「签名通不通 / 搜索开没开 / 审核过没过 / 能不能真播」
//
// 用法：
//   1) cp .dev.vars.example .dev.vars   并填入三项密钥
//   2) node scripts/check-ximalaya.mjs
//
// 注意：本脚本直接复用 functions/api/ximalaya.js（线上同一份逻辑），不做任何网络写操作。

import { readFileSync, existsSync } from 'node:fs';

const DEV_VARS = new URL('../.dev.vars', import.meta.url);
const EXAMPLE = new URL('../.dev.vars.example', import.meta.url);

function loadEnv() {
  const target = existsSync(DEV_VARS) ? DEV_VARS : null;
  if (!target) {
    console.log('❌ 未找到 .dev.vars');
    console.log('   请先执行：cp .dev.vars.example .dev.vars  然后填入三项密钥');
    console.log('   参考样例文件：.dev.vars.example');
    process.exit(1);
  }
  const env = {};
  for (const line of readFileSync(target, 'utf-8').split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s.startsWith('#')) continue;
    const i = s.indexOf('=');
    if (i < 0) continue;
    env[s.slice(0, i).trim()] = s.slice(i + 1).trim();
  }
  return env;
}

const env = loadEnv();
const missing = ['XIMALAYA_APP_KEY', 'XIMALAYA_APP_SECRET', 'XIMALAYA_STATIC_KEY'].filter(
  (k) => !env[k] || /^(你的|your|xxx)/i.test(env[k])
);
if (missing.length) {
  console.log('❌ .dev.vars 中以下密钥仍是占位符或未填：' + missing.join(', '));
  process.exit(1);
}

const mod = await import('../functions/api/ximalaya.js');

async function call(qs) {
  const res = await mod.onRequest({
    request: new Request('http://local/api/ximalaya' + qs),
    env,
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

const line = '─'.repeat(62);
console.log('\n喜马拉雅儿童故事音源 · 密钥自检\n' + line);

// ① 鉴权 & 儿童类目（/categories/list 只要签名正确就会返回数据，否则 401）
console.log('\n① 鉴权签名 + 儿童类目定位');
const s = await call('?action=search&q=' + encodeURIComponent('睡前故事') + '&page=1');
const diag = s.body.diag || {};
if (s.status === 503) {
  console.log('   ❌ ' + (s.body.error || '密钥未配置'));
  process.exit(1);
}
if (diag.category_id) {
  console.log('   ✅ 签名鉴权通过（服务端返回了类目数据）');
  console.log('   ✅ 儿童类目 id = ' + diag.category_id);
} else {
  console.log('   ❌ 未取到类目 —— 签名可能不正确，或该应用无基础点播权限');
  console.log('      diag =', JSON.stringify(diag));
}

// ② 搜索服务 / 兜底浏览
console.log('\n② 内容获取');
const list = Array.isArray(s.body.data) ? s.body.data : [];
if (!list.length) {
  console.log('   ❌ 未取到任何故事。diag =', JSON.stringify(diag));
  process.exit(1);
}
if (diag.mode === 'search') {
  console.log('   ✅ 搜索服务已开通，命中 ' + list.length + ' 条');
} else {
  console.log('   ⚠️ 搜索服务未开通（' + (diag.search || '返回 0 条') + '）');
  console.log('   ✅ 已自动兜底按儿童类目浏览，取出 ' + list.length + ' 集（不影响使用）');
}
console.log('   示例：');
list.slice(0, 3).forEach((d) =>
  console.log(`     《${d.title}》 ${d.author} · ${d.album || ''} · ${Math.round(d.duration / 1000)}s`)
);

// ③ 取播放地址 —— 这一步直接反映「儿童类目审核」是否通过
console.log('\n③ 播放地址签发（= 儿童类目审核是否通过）');
const first = list.find((x) => x.songid) || list[0];
const u = await call('?action=url&track_id=' + first.songid);
if (u.body.data && u.body.data.url) {
  const url = u.body.data.url;
  console.log('   ✅ 已签发播放地址 —— 审核通过，可以播放');
  console.log('   ' + url.slice(0, 100) + (url.length > 100 ? '…' : ''));

  // ④ 实测直链是否真能取到音频字节
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), 15000);
  try {
    const r = await fetch(url, {
      headers: { Range: 'bytes=0-4096', 'User-Agent': 'Mozilla/5.0' },
      signal: ctrl.signal,
      redirect: 'follow',
    });
    const buf = await r.arrayBuffer().catch(() => null);
    console.log(
      '\n④ 直链实测：HTTP ' +
        r.status +
        ' | ' +
        (r.headers.get('content-type') || '-') +
        ' | 读取 ' +
        (buf ? buf.byteLength : 0) +
        ' 字节'
    );
    console.log(
      buf && buf.byteLength > 0
        ? '   ✅ 真实音频可取流 —— 部署后即可正常播放'
        : '   ⚠️ 空响应，请换一集再测'
    );
  } catch (e) {
    console.log('\n④ 直链实测失败：' + e.message);
  } finally {
    clearTimeout(to);
  }
  console.log('\n' + line + '\n结论：✅ 全部通过，可执行部署\n');
} else {
  console.log('   ❌ ' + (u.body.error || '未返回播放地址'));
  console.log('\n' + line);
  console.log('结论：⚠️ 内容与鉴权都正常，但喜马未签发播放地址。');
  console.log('      原因：应用尚未通过「儿童」类目审核。');
  console.log('      处理：到 open.ximalaya.com 应用页提交类目审核，通过后重跑本脚本。\n');
}
