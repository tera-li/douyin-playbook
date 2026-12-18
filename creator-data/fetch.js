// 正式抓取：抖音创作者中心「内容管理」列表 -> 整页文本按"时长"切块解析
const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');
const cfg = require('./config'); // 所有可调参数都在 config.js 里

const USER_DATA_DIR = path.join(__dirname, '.douyin-profile');
const OUT = path.join(__dirname, 'dump');
const TARGET = cfg.targetUrl;

const REGION_JS = `(() => { const t = document.body.innerText; const s = t.indexOf('作品 ('); return s >= 0 ? t.slice(s) : t; })()`;

function toNum(v) {
  if (v == null) return null;
  const s = String(v).trim();
  if (!s || /^-+$/.test(s)) return null; // 空值 / "--" 视为无数据
  // 兼容「1.3万」「2亿」「1.2w」「1.5k」等带单位的展示值
  const m = s.match(/^(\d+(?:\.\d+)?)\s*(万|亿|w|k)?/i);
  if (!m) return null;
  let n = Number(m[1]);
  if (isNaN(n)) return null;
  const u = m[2];
  if (u === '万' || u === 'w') n *= 1e4;
  else if (u === '亿') n *= 1e8;
  else if (u === 'k') n *= 1e3;
  return Math.round(n);
}

function parseBlock(L) {
  const pi = L.indexOf('播放');
  const seg = pi >= 0 ? L.slice(pi) : L;
  const get = (k) => { const i = seg.indexOf(k); return i >= 0 ? seg[i + 1] : null; };
  const opsIdx = L.indexOf('编辑作品');
  const title = (opsIdx > 0 ? L.slice(1, opsIdx) : L.slice(1)).join(' ').trim();
  const date = L.find((s) => /^\d{4}年\d+月\d+日/.test(s)) || null;
  // 命中 config.excludeFlags 中任意「非公开」标记即视为应排除的作品
  const flags = cfg.excludeFlags.filter((f) => L.some((ln) => ln.includes(f)));
  return {
    duration: L[0] || null,
    title,
    publishedAt: date,
    flags,               // 命中的排除标记（空数组 = 公开可见）
    excluded: flags.length > 0,
    play: toNum(get('播放')),
    like: toNum(get('点赞')),
    comment: toNum(get('评论')),
    share: toNum(get('分享')),
    collect: toNum(get('收藏')),
    finishRate: get('完播率'),
    bounce2s: get('2秒跳出率'),
    fans: toNum(get('吸粉量')),
    boost: L.find((s) => /流量激励/.test(s)) || null,
  };
}

function parseAll(region) {
  const lines = region.split('\n').map((s) => s.trim()).filter(Boolean);
  const blocks = [];
  let cur = null;
  for (const ln of lines) {
    if (/^\d{2}:\d{2}$/.test(ln)) { if (cur) blocks.push(cur); cur = [ln]; }
    else if (cur) cur.push(ln);
  }
  if (cur) blocks.push(cur);
  return blocks.map(parseBlock);
}

// 检测登录态：以「页面是否渲染出管理页内容」为准（比只看 cookie 可靠，避免会话过期时误判）
async function ensureLogin(page) {
  const appVisible = () => page.evaluate(() => {
    const t = document.body.innerText || '';
    // 只认「列表专有内容」：落地页/后台外壳都不会出现这两个词，避免瞬时误判
    if (t.includes('扫码登录') || t.includes('登录即代表同意')) return false;
    return t.includes('完播率') || /作品\s*\(/.test(t);
  }).catch(() => false);

  // 先给页面最多约 12 秒渲染时间，正常已登录会直接命中
  for (let i = 0; i < 8; i++) {
    if (await appVisible()) { console.log('[登录] 已登录'); return true; }
    await page.waitForTimeout(1500);
  }

  const mins = Math.round(cfg.loginTimeoutMs / 60000);
  console.log(`[登录] 未检测到登录态（或登录已过期），请在弹出的 Chrome 窗口中扫码登录（最多等待 ${mins} 分钟）...`);
  const deadline = Date.now() + cfg.loginTimeoutMs;
  while (Date.now() < deadline) {
    await page.waitForTimeout(3000);
    if (await appVisible()) {
      console.log('[登录] 登录成功，继续抓取');
      await page.goto(TARGET, { waitUntil: 'domcontentloaded' }).catch(() => {});
      await page.waitForTimeout(4000);
      return true;
    }
  }
  return false;
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const ctx = await chromium.launchPersistentContext(USER_DATA_DIR, {
    channel: 'chrome', headless: cfg.headless, viewport: cfg.viewport,
  });
  const page = ctx.pages()[0] || (await ctx.newPage());
  await page.goto(TARGET, { waitUntil: 'domcontentloaded' }).catch(() => {});
  const ok = await ensureLogin(page);
  if (!ok) { console.error('[登录] 超时未完成登录，已退出。请重跑 ./start.sh 并在窗口中扫码。'); await ctx.close(); process.exit(2); }
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(1500);
    if (await page.evaluate(() => document.body.innerText.includes('完播率')).catch(() => false)) break;
  }

  await page.mouse.move(720, 500);
  let prev = 0, stable = 0, items = [];
  for (let i = 0; i < cfg.maxScrolls; i++) {
    const region = await page.evaluate(REGION_JS).catch(() => '');
    items = parseAll(region);
    const n = items.length;
    // 停止条件：已够「最新 topN 条公开作品」，或列表已到底（连续多轮不再新增；懒加载每约 3 次滚动才追加一批）
    if (items.filter((x) => !x.excluded).length >= cfg.topN) break;
    if (n === prev) { if (++stable >= 4) break; } else stable = 0;
    prev = n;
    await page.mouse.wheel(0, cfg.scrollStep);
    await page.waitForTimeout(cfg.scrollWaitMs);
  }

  fs.writeFileSync(path.join(OUT, 'works_raw.json'), JSON.stringify(items, null, 2));

  // 过滤 + 截取：排除私密/非公开（命中 config.excludeFlags），再取「最新」前 topN 条公开作品
  const valid = items
    .filter((x) => !x.excluded)
    .filter((x) => cfg.minPlay <= 0 || (x.play != null && x.play >= cfg.minPlay))
    .slice(0, cfg.topN);
  fs.writeFileSync(path.join(OUT, 'works_valid.json'), JSON.stringify(valid, null, 2));

  console.log(`[total] ${items.length} 条，[排除非公开] ${items.filter((x) => x.excluded).length} 条，[有效] ${valid.length} 条（取最新前 ${cfg.topN} 条）`);
  for (const v of valid) {
    console.log(`${v.publishedAt} | 播放${v.play} 赞${v.like} 评${v.comment} 藏${v.collect} 转${v.share} | 完播${v.finishRate} 2秒${v.bounce2s} 粉${v.fans} | ${v.duration} | ${v.title.slice(0, 28)}`);
  }
  await page.waitForTimeout(500);
  await ctx.close();
})();
