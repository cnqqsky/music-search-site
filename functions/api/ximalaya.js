// Cloudflare Pages Function: /api/ximalaya
// 儿童故事音源（喜马拉雅开放平台）。
//
// 实测校正（2026-10-12，用官方公开测试应用验证）：
// 1. 鉴权签名 sig 必须服务端计算——app_secret / static_key 绝不能进前端。
// 2. 免费内容的播放地址通过 /tracks/get_batch?ids= 获取（官方《Step5 技术接入》指定）。
//    /tracks/get_batch_play_url 并不存在（404），那套属付费体系 /open_pay/*。
//    注意 play_url_* 只有在应用通过内容类目审核后才会签发，未过审返回空字符串。
// 3. 搜索（/search/tracks、/search/albums）是独立服务，需应用单独开通；
//    未开通时返回 0 条或 thirdparty_service_error，因此必须有「按类目浏览」兜底。
// 4. /albums/browse 返回的声音对象 id 字段是 id（不是 track_id）；duration 单位为秒。
// 5. 儿童类目 id 由 /categories/list 动态定位（实测为 6），不写死。
//
// 依赖 node:crypto（wrangler.toml 需 compatibility_flags=["nodejs_compat"]）。

import { createHmac, createHash } from 'node:crypto';

const API_BASE = 'https://api.ximalaya.com';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const SEARCH_PATH = '/search/tracks';
// 官方指定：免费内容用 /tracks/get_batch 取播放地址（参数名是 ids，不是 track_ids）
const PLAY_URL_PATH = '/tracks/get_batch';
const PAGE_SIZE = 20;
const BROWSE_ALBUM_TAKE = 4;   // 兜底时取前几张儿童专辑
const BROWSE_TRACK_TAKE = 7;   // 每张专辑取前几集

function randHex(n) {
  const b = new Uint8Array(n / 2);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

// ---------- 签名（喜马拉雅"服务端鉴权"，已对照官方示例逐字节验证）----------
function sign(params, appSecret, staticKey) {
  const keys = Object.keys(params)
    .filter((k) => k !== 'sig')
    .sort();
  const raw = keys.map((k) => `${k}=${params[k]}`).join('&'); // 原始值，不编码
  const b64 = Buffer.from(raw, 'utf-8').toString('base64');
  const sha1Key = appSecret + staticKey;
  const mac = createHmac('sha1', sha1Key).update(b64, 'utf-8').digest();
  return createHash('md5').update(mac).digest('hex');
}

function deviceId(env) {
  return env.XIMALAYA_DEVICE_ID || 'xmly-dev-9f1c-4a2b-8d33-000000000001';
}

function baseParams(env) {
  return {
    app_key: env.XIMALAYA_APP_KEY || '',
    device_id: deviceId(env),
    client_os_type: '4',
    server_api_version: '1.0.0',
    nonce: randHex(32),
    timestamp: String(Date.now()),
  };
}

async function xmlyGet(path, extra, env) {
  const all = { ...baseParams(env), ...extra };
  all.sig = sign(all, env.XIMALAYA_APP_SECRET || '', env.XIMALAYA_STATIC_KEY || '');
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(all)) {
    if (v === '' || v == null) continue;
    qs.set(k, String(v));
  }
  const url = API_BASE + path + '?' + qs.toString();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12000);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: ctl.signal });
    const t = await r.text();
    try {
      return JSON.parse(t);
    } catch (e) {
      return { _raw: t.slice(0, 160), _status: r.status };
    }
  } catch (e) {
    return { _error: e.message };
  } finally {
    clearTimeout(timer);
  }
}

function hasError(j) {
  return !!(j && (j.error_no || j.error_code));
}

// ---------- 儿童类目动态定位（缓存）----------
let CHILD_CAT;
async function getChildCategoryId(env) {
  if (CHILD_CAT !== undefined) return CHILD_CAT;
  try {
    const j = await xmlyGet('/categories/list', {}, env);
    const list = Array.isArray(j) ? j : j && Array.isArray(j.categories) ? j.categories : [];
    const hit = list.find(
      (c) => /儿童/.test(c.category_name || '') || /child/i.test(c.category_name || '')
    );
    CHILD_CAT = hit ? Number(hit.id) : 0;
  } catch (e) {
    CHILD_CAT = 0;
  }
  return CHILD_CAT;
}

// ---------- 归一化 ----------
// 注意：/albums/browse 的声音 id 字段是 id；/search/tracks 是 track_id。两者都兼容。
function pickPlayUrl(t) {
  if (!t) return '';
  return (
    t.play_url_64 ||
    t.play_url_64_m4a ||
    t.play_url_32 ||
    t.play_url_24_m4a ||
    t.play_url_amr ||
    ''
  );
}

function normalizeTrack(t, albumTitle) {
  const id = t.track_id != null ? t.track_id : t.id;
  const dur = Number(t.duration) || 0;
  return {
    title: t.track_title || t.track_clean_title || '未知声音',
    author: (t.announcer && t.announcer.nickname) || t.announcer_name || '未知主播',
    songid: String(id == null ? '' : id),
    link: id ? 'https://www.ximalaya.com/sound/' + id : '',
    url: pickPlayUrl(t), // 过审应用会直接带回地址；未过审为空，播放时再取
    pic: t.cover_url_large || t.cover_url_middle || t.cover_url_small || '',
    lrc: '',
    type: 'ximalaya',
    br: 0,
    size: 0,
    album:
      albumTitle ||
      t.album_title ||
      (t.subordinated_album && t.subordinated_album.album_title) ||
      '',
    // browse/search 的 duration 单位是秒；>100000 视为毫秒
    duration: dur > 100000 ? dur : dur * 1000,
    restricted: false,
  };
}

// ---------- 批量补播放地址（/tracks/get_batch?ids=，单次 ≤50）----------
async function fillPlayUrls(env, items) {
  const ids = items.map((x) => x.songid).filter(Boolean).slice(0, 50);
  if (!ids.length) return items;
  const j = await xmlyGet(PLAY_URL_PATH, { ids: ids.join(',') }, env);
  const tracks = Array.isArray(j.tracks) ? j.tracks : [];
  const map = new Map();
  for (const t of tracks) {
    const id = t.track_id != null ? t.track_id : t.id;
    const u = pickPlayUrl(t);
    if (id && u) map.set(String(id), u);
  }
  for (const it of items) {
    if (!it.url && map.has(it.songid)) it.url = map.get(it.songid);
  }
  return items;
}

// ---------- 兜底：按儿童类目浏览专辑 → 取专辑内声音 ----------
async function browseChildren(env, page) {
  const cat = await getChildCategoryId(env);
  if (!cat) return { data: [], diag: { reason: '未找到儿童类目' } };
  const al = await xmlyGet(
    '/v2/albums/list',
    {
      category_id: String(cat),
      calc_dimension: '1',
      page: String(page || 1),
      count: String(BROWSE_ALBUM_TAKE),
    },
    env
  );
  const albums = Array.isArray(al.albums) ? al.albums : [];
  if (!albums.length) return { data: [], diag: { reason: '儿童类目无专辑' } };

  const items = [];
  for (const a of albums.slice(0, BROWSE_ALBUM_TAKE)) {
    const br = await xmlyGet(
      '/albums/browse',
      { album_id: String(a.id), page: '1', count: String(BROWSE_TRACK_TAKE) },
      env
    );
    const tracks = Array.isArray(br.tracks) ? br.tracks : [];
    for (const t of tracks) items.push(normalizeTrack(t, a.album_title));
    if (items.length >= PAGE_SIZE) break;
  }
  return {
    data: items.slice(0, PAGE_SIZE),
    diag: { mode: 'browse', category_id: cat, albums: albums.length },
  };
}

// ---------- 业务：搜索（失败自动兜底浏览）----------
async function handleSearch(env, q, page) {
  const cat = await getChildCategoryId(env);
  const extra = { q, page: String(page || 1), count: String(PAGE_SIZE) };
  if (cat) extra.category_id = String(cat);

  let data = [];
  let diag = { category_id: cat || 0 };
  let searchOk = false;

  const j = await xmlyGet(SEARCH_PATH, extra, env);
  if (!hasError(j)) {
    const tracks = Array.isArray(j.tracks)
      ? j.tracks
      : j && j.data && Array.isArray(j.data.tracks)
        ? j.data.tracks
        : [];
    if (tracks.length) {
      data = tracks.map((t) => normalizeTrack(t));
      searchOk = true;
      diag.mode = 'search';
    } else {
      diag.search = '搜索返回 0 条';
    }
  } else {
    diag.search = `搜索不可用：${j.error_desc || j.error_code || j.error_no}`;
  }

  // 搜索不可用时兜底：按儿童类目浏览（该链路仅依赖基础点播权限）
  if (!searchOk) {
    const fb = await browseChildren(env, page);
    if (fb.data.length) {
      data = fb.data;
      diag = { ...diag, ...fb.diag, fallback: true };
    } else {
      diag = { ...diag, ...fb.diag, fallback: true };
    }
  }

  await fillPlayUrls(env, data);
  return { code: 200, data, source: 'ximalaya', visitorCN: false, diag };
}

// ---------- 业务：取播放地址 ----------
async function handleUrl(env, trackId) {
  if (!trackId) return { code: 400, error: 'track_id 不能为空' };
  const j = await xmlyGet(PLAY_URL_PATH, { ids: String(trackId) }, env);
  if (hasError(j)) {
    return { code: 404, error: `取播放地址失败（${j.error_desc || j.error_code || j.error_no}）` };
  }
  const tracks = Array.isArray(j.tracks) ? j.tracks : [];
  const t =
    tracks.find((x) => String(x.track_id != null ? x.track_id : x.id) === String(trackId)) ||
    tracks[0];
  const url = pickPlayUrl(t);
  if (url) return { code: 200, data: { url, br: 0, size: 0 } };
  // play_url 为空 = 应用未通过内容类目审核，喜马不签发地址
  return {
    code: 404,
    error: '喜马拉雅未签发播放地址：应用需通过「儿童」类目审核（未过审时 play_url 为空）',
  };
}

// ---------- 入口 ----------
function requireKeys(env) {
  return ['XIMALAYA_APP_KEY', 'XIMALAYA_APP_SECRET', 'XIMALAYA_STATIC_KEY'].filter((k) => !env[k]);
}

function toResponse(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
    },
  });
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const action = url.searchParams.get('action') || 'search';

  const missing = requireKeys(env);
  if (missing.length) {
    return toResponse(
      { code: 503, error: '喜马拉雅密钥未配置：' + missing.join(', ') + '（见 README「儿童故事配置」）' },
      503
    );
  }

  try {
    if (action === 'url') {
      const r = await handleUrl(env, url.searchParams.get('track_id'));
      return toResponse(r, r.code === 200 ? 200 : r.code);
    }
    let q = url.searchParams.get('q') || '';
    let page = parseInt(url.searchParams.get('page') || '1', 10) || 1;
    if (request.method === 'POST') {
      const ctype = request.headers.get('content-type') || '';
      let body = {};
      if (ctype.includes('application/json')) body = await request.json().catch(() => ({}));
      else {
        const form = await request.formData().catch(() => null);
        if (form) for (const [k, v] of form.entries()) body[k] = String(v);
      }
      q = body.q || q;
      page = parseInt(body.page || page, 10) || 1;
    }
    if (!q) return toResponse({ code: 400, error: 'q 不能为空' }, 400);
    const r = await handleSearch(env, q, page);
    return toResponse(r, r.code === 200 ? 200 : 502);
  } catch (e) {
    return toResponse({ code: 502, error: '喜马拉雅请求失败：' + e.message }, 502);
  }
}
