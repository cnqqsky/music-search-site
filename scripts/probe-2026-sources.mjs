// 2026-12 音源可用性探测：本地 Node https 直连（不经系统代理），模拟 CF Worker fetch 环境
import https from 'node:https';
import http from 'node:http';

const KW = encodeURIComponent('晴天');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function req(url, { method = 'GET', headers = {}, body = null, timeout = 8000 } = {}) {
  return new Promise((resolve) => {
    let u;
    try { u = new URL(url); } catch (e) { return resolve({ error: 'bad url' }); }
    const mod = u.protocol === 'https:' ? https : http;
    const r = mod.request(url, {
      method,
      headers: { 'User-Agent': UA, ...headers },
      timeout,
    }, (res) => {
      let d = '';
      res.on('data', (c) => { d += c; if (d.length > 200000) d = d.slice(0, 200000); });
      res.on('end', () => resolve({ status: res.statusCode, ct: res.headers['content-type'], body: d }));
    });
    r.on('timeout', () => { r.destroy(); resolve({ error: 'timeout' }); });
    r.on('error', (e) => resolve({ error: e.message }));
    if (body) r.write(body);
    r.end();
  });
}

function brief(r) {
  if (!r) return 'null';
  if (r.error) return 'ERR ' + r.error;
  const b = (r.body || '').replace(/\s+/g, ' ').slice(0, 180);
  return `HTTP ${r.status} [${r.ct || '-'}] ${b}`;
}

const tests = [
  // ===== QQ 音乐 =====
  { name: 'QQ/client_search_cp', url: `https://c.y.qq.com/soso/fcgi-bin/client_search_cp?ct=24&qqmusic_ver=1298&new_json=1&remoteplace=txt.yqq.song&searchid=1&t=0&aggr=1&cr=1&catZhida=1&lossless=0&flag_qc=0&p=1&n=10&w=${KW}&g_tk=5381&loginUin=0&hostUin=0&format=json&inCharset=utf8&outCharset=utf-8&notice=0&platform=yqq.json&needNewCode=0`, headers: { Referer: 'https://y.qq.com/' } },
  { name: 'QQ/soso_new', url: `https://c.y.qq.com/soso/fcgi-bin/client_search_cp?p=1&n=10&w=${KW}&format=json`, headers: { Referer: 'https://y.qq.com/' } },
  { name: 'QQ/smartbox', url: `https://c.y.qq.com/smartbox/search_web?key=${KW}`, headers: { Referer: 'https://y.qq.com/' } },

  // ===== 网易云 =====
  { name: 'NETEASE/api_search_pc', url: `https://music.163.com/api/search/pc`, method: 'POST', body: `s=${KW}&limit=10&offset=0&type=1`, headers: { Referer: 'https://music.163.com/', 'Content-Type': 'application/x-www-form-urlencoded' } },
  { name: 'NETEASE/api_search_get', url: `https://music.163.com/api/search/get/web?s=${KW}&limit=10&offset=0&type=1`, headers: { Referer: 'https://music.163.com/' } },
  { name: 'NETEASE/cloudsearch', url: `https://music.163.com/weapi/cloudsearch/get/web`, method: 'POST', body: `params=x&encSecKey=y`, headers: { Referer: 'https://music.163.com/', 'Content-Type': 'application/x-www-form-urlencoded' } },

  // ===== 酷狗 =====
  { name: 'KUGOU/song_search_v2', url: `https://songsearch.kugou.com/song_search_v2?keyword=${KW}&page=1&pagesize=10&platform=WebFilter&filter=2&iscorrected=1`, headers: { Referer: 'https://www.kugou.com/' } },
  { name: 'KUGOU/search_single', url: `https://songsearch.kugou.com/song_search_v2?keyword=${KW}&page=1&pagesize=10&platform=WebFilter`, headers: { Referer: 'https://www.kugou.com/' } },

  // ===== 酷我 =====
  { name: 'KUWO/search_rs', url: `http://search.kuwo.cn/r.s?all=${KW}&ft=music&itemset=web_2013&client=kt&pn=0&rn=10&rformat=json&encoding=utf8`, headers: { Referer: 'http://www.kuwo.cn/' } },
  { name: 'KUWO/search_https', url: `https://search.kuwo.cn/r.s?all=${KW}&ft=music&itemset=web_2013&client=kt&pn=0&rn=10&rformat=json&encoding=utf8`, headers: { Referer: 'https://www.kuwo.cn/' } },

  // ===== 咪咕 =====
  { name: 'MIGU/search_v4', url: `https://c.migu.cn/music/search/v4?keyword=${KW}&type=all&pageSize=10`, headers: { Referer: 'https://m.music.migu.cn/' } },
  { name: 'MIGU/migu_search', url: `https://m.music.migu.cn/migu/search?type=2&keyword=${KW}&p=1&n=10`, headers: { Referer: 'https://m.music.migu.cn/' } },

  // ===== 聚合/第三方（免密钥） =====
  { name: 'AGG/vvhan', url: `https://api.vvhan.com/api/music?word=${KW}` },
  { name: 'AGG/oioweb', url: `https://api.oioweb.cn/api/common/music?word=${KW}` },
  { name: 'AGG/pearktrue', url: `https://api.pearktrue.cn/api/music/?word=${KW}` },
  { name: 'AGG/netease_cloudmusic_api', url: `https://netease-cloud-music-api-beta-lyart.vercel.app/search?keywords=${KW}` },
];

(async () => {
  console.log('=== 音源探测 ' + new Date().toISOString() + ' ===\n');
  const results = await Promise.all(tests.map(async (t) => {
    const r = await req(t.url, t);
    return { name: t.name, r };
  }));
  for (const { name, r } of results) {
    console.log(`--- ${name} ---`);
    console.log(brief(r));
    console.log('');
  }
})();
