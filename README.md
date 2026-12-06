# 音乐搜索器

多平台音乐聚合搜索、在线试听与逐字同步歌词。纯静态前端 + Cloudflare Pages Functions 同源代理（绕过上游 API 的 CORS 与混合内容限制）。

- 线上地址：<https://ms-dj4.pages.dev>
- 源码仓库：<https://github.com/cnqqsky/music-search-site>

## 功能

- **三种检索方式**：歌曲名（可带作者）、音乐 ID、详情页地址
- **13 个平台**：网易云、QQ、酷狗、酷我、千千、一听、咪咕、荔枝、蜻蜓、喜马拉雅、5sing 原创/翻唱、全民K歌
- **在线试听**：底部播放条，进度拖拽、音量、循环、播放列表
- **歌曲收藏**：结果卡片或播放器上点 ♡ 收藏，收藏夹固定展示在首页，点击即播，支持单首移除与一键清空（保存在 localStorage）
- **经典歌曲排行榜**：华语经典 20 首，点击自动以「歌名 + 歌手」检索并播放第一条结果
- **逐字同步歌词**：LRC 解析 + rAF 卡拉OK 扫色，支持 `[offset:]` 与手动微调，8 套配色可选
- **URL 带参直达**：`?name=关键词&type=netease`，搜索态可分享、可收藏

## 结构

```
public/                    部署目录：只有这里的内容会上传到 Pages
  index.html               页面 + SEO 元信息 + JSON-LD
  style.css / styles.css   样式（网易云风格毛玻璃播放条）
  app.js                   搜索/播放/歌词全部逻辑
  _headers                 Cloudflare 缓存策略
functions/                 Pages Functions（服务端路由，不随静态资源公开）
  api/search.js            搜索：网易云为主，酷狗补位
  api/url.js               单曲补链（播放失败时重试）
  api/lyric.js             歌词按需拉取
  api/dl.js                音频直链
  robots.txt.js            动态 robots.txt
  sitemap.xml.js           动态 sitemap.xml
scripts/                   调试/探测脚本（不部署）
dev.py                     本地预览服务
wrangler.toml              Pages 部署配置
```

## 部署

```bash
wrangler pages deploy public --project-name=ms --branch=main
```

两个易踩的坑：

1. **必须显式传 `--branch=main`**。不带该参数时 wrangler 会按本地 git 分支推断，
   容易部署到 `master` 预览分支上，而生产域名仍指向旧部署——表现为"改了线上没变"。
2. **部署目录必须是 `public`**。`.assetsignore` 对直传部署无效，
   只有目录隔离才能真正避免 `scripts/`、`README.md` 等开发文件被公网访问。

## 音源现状

- **网易云**：主音源，链路完整（搜索 / 取链 / 歌词 / 封面）。
  取链必须带 `Cookie: os=pc; appver=8.9.70`，否则返回 `code=-110`。
  服务节点在海外时，约三成曲目能直接取到 CDN 地址。
- **网易外链兜底（关键）**：`music.163.com/song/media/outer/url?id=<id>.mp3`
  无需 Cookie，会 302 到 `m*.music.126.net` CDN。
  **网易 CDN 本身不设地域限制**，被限制的只是"签发地址的 API"。
  因此服务端取不到地址时，把外链交给访客浏览器解析即可——中国境内访客可直接播放。
  实测可播率由 30% 提升到 **83%**（境外访客不受益，仍为 30%）。
- **酷狗**：第二音源，`sharefs.kugou.com` 的直链在海外可正常取流，与网易互补。
  缺点：按 IP 频控极严，超限后长期封禁（`errcode=1002`）。
  因此仅在网易可播结果不足时触发，命中即缓存 30 分钟，检测到封禁则熔断 10 分钟。
- **咪咕 / QQ / 酷我**：均已收紧，无法作为备选（详见 `scripts/` 下的探测记录）。

### 2026-12 音源稳定性复检（重要）
- 第三方聚合站 `shagua.name` / `music.lmb520.cn` **已失效**（POST 搜索返回 `code:404`），`/api/proxy-search` 因此不可用；前端默认搜索已改回自建 `/api/search`。
- **QQ 音乐** `fcg_music_express_mobile3.fcg` 取 vkey 恒返回 `104003 merror`（接口废弃）；**酷狗**取链在 CF 边缘全变体被封（`1002` / `20010`）；第三方聚合 API（vvhan / oioweb / pearktrue）全部不可达。
- 结论：**网易云自建链路是唯一稳定可用的音源**。CF 海外边缘直链率约 10%，但浏览器端（境内 IP）对 `outer` 外链实测可播率约 **85%**（`audio.readyState=4` 验证）——这是最终用户侧的真实可播率。
- 前端平台切换仅保留「网易云」；无版权曲目仍自动触发酷狗站外跳转补位。

## 儿童故事音源（喜马拉雅，需密钥，默认未启用）

该音源走**官方开放平台 API**，需自备开发者密钥。配置密钥后可重新在 `public/app.js` 的 `PLAT_NAME` 中加入 `ximalaya: '喜马拉雅'` 启用首页按钮。

### 1. 申请密钥
1. 注册并登录 <https://open.ximalaya.com/>（开发者认证）。
2. 进入「我的应用 → 创建应用」，勾选「点播数据」相关服务。
3. 记录三项凭证：`app_key`、`app_secret`、`serverAuthenticateStaticKey`（即签名所需的 static key）。
4. 应用需通过**内容类目审核**才能播放对应类目声音；儿童故事属于「儿童」类目，未审核会返回无免费播放地址。

### 2. 注入密钥（不入库）
- **本地调试**（用 `wrangler dev`）：复制 `.dev.vars.example` 为 `.dev.vars` 填入密钥。
- **生产部署**（Cloudflare Pages）：
  ```bash
  wrangler pages secret put XIMALAYA_APP_KEY
  wrangler pages secret put XIMALAYA_APP_SECRET
  wrangler pages secret put XIMALAYA_STATIC_KEY
  # 可选：wrangler pages secret put XIMALAYA_DEVICE_ID
  ```
  密钥全部在服务端（`functions/api/ximalaya.js`）使用，前端永不接触 `app_secret`。

### 3. 拿到密钥后先自检（不用部署就能确认能不能播）

```bash
cp .dev.vars.example .dev.vars   # 填入三项密钥
node scripts/check-ximalaya.mjs
```

脚本复用线上同一份 `functions/api/ximalaya.js`，逐项报告：

| 检查项 | 说明 |
|---|---|
| ① 鉴权签名 + 儿童类目 | 签名错会取不到类目；通过则显示儿童类目 id |
| ② 内容获取 | 搜索未开通会自动兜底浏览，属正常，不影响使用 |
| ③ 播放地址签发 | **这一步等价于「儿童类目审核是否通过」**——未过审 `play_url` 恒为空 |
| ④ 直链实测 | 过审时再取前 4KB 音频字节，确认真能播 |

③ 通过即代表审核已过，可直接部署；③ 报「需通过儿童类目审核」则去应用页提交审核后重跑即可。

### 4. 实现要点（均为实测结论，勿凭记忆改动）
- 服务端用 `app_secret + static_key` 计算 `sig`（参数按字典序拼原始值 → Base64 → HMAC-SHA1 → 字节再 MD5）。已用官方示例 `sig=2a61f17a02b9161080bb417fb1147c60` 逐字节验证一致。
- **取播放地址用 `/tracks/get_batch?ids=`**（官方《Step5 技术接入》指定的免费内容方式）。
  `/tracks/get_batch_play_url` **不存在**（实测 404），它属付费体系 `/open_pay/*`，不要再用。
- **搜索是独立服务**，需应用单独开通；未开通时返回 0 条或 `thirdparty_service_error`。
  因此内置**兜底**：搜索无结果时自动改为 `/v2/albums/list?category_id=儿童` → `/albums/browse` 浏览专辑内声音（该链路仅依赖基础点播权限，实测可用）。
- 声音 id 字段：`/albums/browse` 返回 **`id`**，`/search/tracks` 返回 `track_id`，代码两者兼容；`duration` 单位为**秒**。
- 儿童类目 `category_id` 不写死，由函数拉 `/categories/list` 动态定位（实测儿童=6、少儿素养=92）。
- 未配置密钥返回 `503` 并提示缺哪项。

### 4. 已知限制
- `play_url_*` **仅在应用通过内容类目审核后才会签发**；未过审时字段为空字符串，点击播放会提示「需通过儿童类目审核」。这是喜马侧授权限制，非代码问题。
- 免费声音播放地址默认 **1 天有效**，过期需重新获取（代码在列表和播放时都会实时取）。

## 本地预览

```bash
python dev.py
# 打开 http://127.0.0.1:8000
```

## 说明

`index.html` 中的 `__SITE_ORIGIN__` 占位符由 `app.js` 的 `normalizeSeoMeta()` 在运行时替换为当前域名，无需手工修改。
