// 抓取「数据中心」的聚合指标：同类作者对标 + 封面点击率 / 平均播放时长 / 5秒完播率 等
// 输出 dump/insights.json（供 gen-report.js 生成「账号整体 vs 同类作者」板块）
const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');
const cfg = require('./config');

const USER_DATA_DIR = path.join(__dirname, '.douyin-profile');
const OUT = path.join(__dirname, 'dump');

async function ensureLogin(page) {
  const appVisible = () => page.evaluate(() => {
    const t = document.body.innerText || '';
    if (t.includes('扫码登录') || t.includes('登录即代表同意')) return false;
    return t.includes('完播率') || /作品\s*\(/.test(t) || t.includes('数据总览');
  }).catch(() => false);
  for (let i = 0; i < 8; i++) { if (await appVisible()) { console.log('[登录] 已登录'); return true; } await page.waitForTimeout(1500); }
  const mins = Math.round(cfg.loginTimeoutMs / 60000);
  console.log(`[登录] 未检测到登录态，请在弹出的 Chrome 窗口中扫码登录（最多等待 ${mins} 分钟）...`);
  await page.bringToFront().catch(() => {}); // 仅置顶一次
  const deadline = Date.now() + cfg.loginTimeoutMs;
  while (Date.now() < deadline) {
    await page.waitForTimeout(3000);
    if (await appVisible()) { console.log('[登录] 登录成功'); return true; }
  }
  return false;
}

// 取「标签」下一行的值
function after(lines, label) { const i = lines.indexOf(label); return i >= 0 ? (lines[i + 1] || null) : null; }

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const ctx = await chromium.launchPersistentContext(USER_DATA_DIR, {
    channel: 'chrome', headless: false, viewport: cfg.viewport,
  });
  const page = ctx.pages()[0] || (await ctx.newPage());
  await page.goto(cfg.dataCenterUrl, { waitUntil: 'domcontentloaded' }).catch(() => {});
  if (!(await ensureLogin(page))) { console.error('[登录] 超时。'); await ctx.close(); process.exit(2); }
  await page.goto(cfg.dataCenterUrl, { waitUntil: 'domcontentloaded' }).catch(() => {});
  for (let i = 0; i < 12; i++) { await page.waitForTimeout(1500); if (await page.evaluate(() => (document.body.innerText || '').includes('数据总览')).catch(() => false)) break; }

  // 切换统计周期（可选，默认近7天无需点击）
  if (cfg.insightsPeriod && cfg.insightsPeriod !== '近7天') {
    const tabs = await page.getByText(cfg.insightsPeriod, { exact: true }).all().catch(() => []);
    for (const t of tabs) { try { await t.click({ timeout: 2000 }); } catch (e) { /* 忽略 */ } }
    await page.waitForTimeout(4000);
  }

  const text = await page.evaluate(() => document.body.innerText);
  fs.writeFileSync(path.join(OUT, 'data_center.txt'), text, 'utf8');
  const lines = text.split('\n').map((s) => s.trim()).filter(Boolean);

  const period = (text.match(/统计周期：([^\n]+)/) || [])[1] || null;
  // 数据总览：标签与数值在同一行（如「播放量 1.49万」），其后若干行内出现「超过 X% 同类作者」
  const ovStart = lines.indexOf('数据总览');
  const ovEnd = lines.indexOf('播放量分析');
  const ovLines = ovStart >= 0 ? lines.slice(ovStart, ovEnd > ovStart ? ovEnd : ovStart + 40) : lines;
  const overview = [];
  for (const label of ['播放量', '互动率', '完播率', '作品数', '粉丝净增']) {
    const i = ovLines.findIndex((l) => l.startsWith(label));
    if (i < 0) continue;
    const value = ovLines[i].slice(label.length).trim() || null;
    let pct = null;
    for (let j = i + 1; j < Math.min(i + 4, ovLines.length); j++) {
      const m = ovLines[j].match(/超过\s*(\d+)%\s*同类作者/);
      if (m) { pct = Number(m[1]); break; }
    }
    overview.push({ label, value, pct });
  }

  // 作品数据 / 粉丝数据 分段解析
  const seg = (start, end) => { const i = lines.indexOf(start); if (i < 0) return lines; const j = end ? lines.indexOf(end, i) : -1; return j > i ? lines.slice(i, j) : lines.slice(i); };
  const contentLines = seg('作品数据', '粉丝数据');
  const fansLines = seg('粉丝数据', '数据指标说明');
  const content = {};
  for (const l of ['投稿量', '总播放量', '总点赞量', '总分享量', '总评论量', '5秒完播率', '2秒跳出率', '封面点击率', '平均播放时长']) content[l] = after(contentLines, l);
  const fans = {};
  for (const l of ['总粉丝量', '粉丝净增', '吸粉量', '脱粉量', '回访粉丝量']) fans[l] = after(fansLines, l);

  const playAnalysis = (text.match(/您的视频播放量为[^\n]+/) || [])[0] || null;

  const out = { period, overview, content, fans, playAnalysis, fetchedAt: new Date().toISOString() };
  fs.writeFileSync(path.join(OUT, 'insights.json'), JSON.stringify(out, null, 2));
  console.log('[数据中心] 周期:', period);
  console.log('[数据中心] 对标:', JSON.stringify(overview));
  console.log('[数据中心] 作品:', JSON.stringify(content));
  console.log('已写 dump/insights.json');

  await ctx.close();
})();
