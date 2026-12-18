// 读取 dump/works_valid.json，按真实平台口径渲染 HTML 诊断报告到项目根目录
// 分析口径：全部使用「率」而不是绝对数；分档以账号自身中位为基准（不用拍脑袋阈值）；中位数抗离群
const fs = require('fs');
const path = require('path');
const cfg = require('./config'); // 输出文件名 / 报告标题 等参数都在 config.js 里

const DUMP = path.join(__dirname, 'dump', 'works_valid.json');
const OUT = path.join(__dirname, '..', cfg.outputHtml);

// ---------- 工具函数 ----------
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function num(s) { if (s == null) return null; const n = parseFloat(String(s).replace(/[^\d.]/g, '')); return isNaN(n) ? null : n; }
function dateOnly(s) { return s ? String(s).replace(/\s+\d+:\d+$/, '').replace(/年|月/g, '-').replace('日', '') : '-'; }
function parseDate(s) { const m = s && String(s).match(/(\d{4})年(\d+)月(\d+)日\s+(\d+):(\d+)/); return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : null; }
function durToSec(s) { const m = s && String(s).match(/^(\d+):(\d+)$/); return m ? +m[1] * 60 + +m[2] : null; }
function median(a) { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
function pct(a, b) { return b > 0 ? (a / b) * 100 : null; }
function fmt(v, unit = '', d = 1) { return (v == null || v === '' || isNaN(v)) ? '-' : v.toFixed(d) + unit; }
// 以账号自身中位为基准的相对分档；higherBetter=true 表示越大越好
function band(v, base, higherBetter) {
  if (v == null || isNaN(v) || !base) return 'n';
  const r = v / base;
  if (higherBetter) return r >= 1.25 ? 'g' : r >= 0.8 ? 'm' : 'b';
  return r <= 0.8 ? 'g' : r <= 1.25 ? 'm' : 'b';
}

if (!fs.existsSync(DUMP)) { console.error('未找到数据文件：' + DUMP + '\n请先运行 fetch.js 抓取数据。'); process.exit(1); }
const raw = JSON.parse(fs.readFileSync(DUMP, 'utf8'));

// ---------- 逐条计算「率」指标 ----------
const works = raw.map((w) => {
  const play = w.play || 0, like = w.like || 0, cmt = w.comment || 0, clt = w.collect || 0, shr = w.share || 0, fans = w.fans || 0;
  const d = parseDate(w.publishedAt);
  return {
    d: dateOnly(w.publishedAt),
    hoursAgo: d ? (Date.now() - d.getTime()) / 3600000 : null,
    dur: w.duration || '-', secs: durToSec(w.duration),
    play, like, cmt, clt, shr, fans,
    likeRate: pct(like, play), cmtRate: pct(cmt, play), cltRate: pct(clt, play), shrRate: pct(shr, play),
    fansRate: pct(fans, play),                                 // 涨粉率 = 关注转化率
    eng: play > 0 ? ((like + cmt + clt + shr) / play) * 100 : null, // 综合互动率
    fin: num(w.finishRate), bou: num(w.bounce2s),
    t: w.title || '(无描述)',
  };
});

const pickR = (k) => works.map((w) => w[k]).filter((v) => v != null);
const base = { // 账号自身基准 = 各项中位数
  fin: median(pickR('fin')), bou: median(pickR('bou')), eng: median(pickR('eng')),
  fansRate: median(pickR('fansRate')), likeRate: median(pickR('likeRate')),
  cmtRate: median(pickR('cmtRate')), shrRate: median(pickR('shrRate')), cltRate: median(pickR('cltRate')),
};

const sumL = works.reduce((a, w) => a + w.like, 0), sumC = works.reduce((a, w) => a + w.cmt, 0);
const sumS = works.reduce((a, w) => a + w.shr, 0), sumK = works.reduce((a, w) => a + w.clt, 0);
const cmtPerLike = sumL ? sumC / sumL : null;  // 评论/点赞
const shrPerLike = sumL ? sumS / sumL : null;  // 分享/点赞
const cltPerLike = sumL ? sumK / sumL : null;  // 收藏/点赞

// 短作品 vs 长作品完播（≤15 秒为短）
const shortFin = median(works.filter((w) => w.secs != null && w.secs <= 15).map((w) => w.fin).filter((v) => v != null));
const longFin = median(works.filter((w) => w.secs != null && w.secs > 15).map((w) => w.fin).filter((v) => v != null));

const plays = works.map((w) => w.play).sort((a, b) => a - b);
const kpi = {
  n: works.length,
  finMed: base.fin, engMed: base.eng, fansRateMed: base.fansRate,
  playMed: Math.round(median(plays)), bouMed: base.bou,
  lowFin: pickR('fin').filter((v) => v < 15).length,
  totalFans: works.reduce((a, w) => a + w.fans, 0),
  totalShr: works.reduce((a, w) => a + w.shr, 0),
};
const smallSample = kpi.n < 20;

const top = works.slice().sort((a, b) => b.play - a.play)[0] || { t: '-', play: 0, cmt: 0, like: 0, eng: null, shrRate: null, fansRate: null };
const worstFin = works.filter((w) => w.fin != null).sort((a, b) => a.fin - b.fin)[0] || { t: '-', fin: null };
const worstBou = works.filter((w) => w.bou != null).sort((a, b) => b.bou - a.bou)[0] || { t: '-', bou: null };
const ratio = Math.round(top.play / (kpi.playMed || 1));
const now = new Date().toLocaleString('zh-CN', { hour12: false });
const excludeDesc = (cfg.excludeFlags && cfg.excludeFlags.length ? cfg.excludeFlags.join(' / ') + ' 等非公开作品' : '非公开作品')
  + (cfg.minPlay > 0 ? `、播放量低于 ${cfg.minPlay} 的作品` : '');

// 爆款破圈信号：相对账号中位 ≥1.5 倍的「率」指标（比“评论>点赞”更可靠）
const signals = [
  ['分享率', top.shrRate, base.shrRate], ['涨粉率', top.fansRate, base.fansRate], ['综合互动率', top.eng, base.eng],
].filter(([, v, b]) => v != null && b > 0 && v >= b * 1.5).map(([k]) => k);

// 互动结构短板判定
const strShort = [];
if (cmtPerLike != null && cmtPerLike < 0.15) strShort.push('评论');
if (shrPerLike != null && shrPerLike < 0.06) strShort.push('分享');
if (cltPerLike != null && cltPerLike < 0.1) strShort.push('收藏');

// ---------- 渲染逐条表格 ----------
const maxPlay = Math.max(...works.map((w) => w.play), 1);
const rowsHtml = works.map((w) => {
  const pw = Math.max(4, Math.round((w.play / maxPlay) * 100));
  const unstable = w.hoursAgo != null && w.hoursAgo < 48 ? '<span class="dot" title="发布不足 48 小时，数据仍在爬坡，暂不宜下定论">⏳</span>' : '';
  return `<tr>
    <td>${esc(w.d)}${unstable}</td><td>${esc(w.dur)}</td>
    <td><div style="display:flex;align-items:center;gap:8px;justify-content:flex-end">
      <span class="bar" style="width:56px"><i style="width:${pw}%;background:#3370ff"></i></span><b>${w.play}</b></div></td>
    <td><span class="tag ${band(w.fin, base.fin, true)}">${fmt(w.fin, '%')}</span></td>
    <td><span class="tag ${band(w.bou, base.bou, false)}">${fmt(w.bou, '%')}</span></td>
    <td><span class="tag ${band(w.eng, base.eng, true)}">${fmt(w.eng, '%')}</span></td>
    <td><span class="tag ${band(w.fansRate, base.fansRate, true)}">${fmt(w.fansRate, '%')}</span></td>
    <td>${w.like}</td><td>${w.cmt}</td><td>${w.clt}</td><td>${w.shr}</td>
    <td class="title" title="${esc(w.t)}">${esc(w.t)}</td></tr>`;
}).join('');

// ---------- 数据中心（同类作者对标 / 聚合指标）----------
const insightsPath = path.join(__dirname, 'dump', 'insights.json');
let ins = null; // 数据中心聚合指标（供「平台对标」与「改进点」复用）
let insightsHtml = '';
if (fs.existsSync(insightsPath)) {
  try {
    ins = JSON.parse(fs.readFileSync(insightsPath, 'utf8'));
    const pctCls = (p) => (p == null ? 'n' : p >= 80 ? 'g' : p >= 50 ? 'm' : 'b');
    const pctColor = (p) => (p == null ? '#909399' : p >= 80 ? '#67c23a' : p >= 50 ? '#e6a23c' : '#f56c6c');
    const ovRows = (ins.overview || []).map((o) => `<tr>
      <td>${esc(o.label)}</td><td><b>${esc(o.value)}</b></td>
      <td><span class="tag ${pctCls(o.pct)}">${o.pct == null ? '-' : '超过 ' + o.pct + '% 同类作者'}</span></td>
      <td><span class="bar" style="display:inline-block;width:140px"><i style="width:${o.pct == null ? 0 : o.pct}%;background:${pctColor(o.pct)}"></i></span></td></tr>`).join('');
    const c = ins.content || {}, f = ins.fans || {};
    const chips = (arr) => arr.filter(([, v]) => v).map(([k, v]) => `<span class="chip">${esc(k)}<b>${esc(v)}</b></span>`).join('');
    const contentChips = chips([['总播放量', c['总播放量']], ['总点赞量', c['总点赞量']], ['总分享量', c['总分享量']], ['总评论量', c['总评论量']], ['5秒完播率', c['5秒完播率']], ['2秒跳出率', c['2秒跳出率']], ['封面点击率', c['封面点击率']], ['平均播放时长', c['平均播放时长']]]);
    const fansChips = chips([['总粉丝量', f['总粉丝量']], ['粉丝净增', f['粉丝净增']], ['吸粉量', f['吸粉量']], ['脱粉量', f['脱粉量']], ['回访粉丝量', f['回访粉丝量']]]);
    insightsHtml = `
  <h2>账号整体表现 vs 同类作者（平台口径）</h2>
  <p class="hint">统计周期：${esc(ins.period || '未知')}。本板块为平台「周期聚合」数据，与下方「逐条作品」口径不同，用于判断账号在同类创作者中的位置。</p>
  <table>
    <thead><tr><th>指标</th><th>本账号</th><th>同类作者对比</th><th>百分位</th></tr></thead>
    <tbody>${ovRows}</tbody>
  </table>
  ${contentChips ? `<p style="margin:12px 0 4px"><b>作品数据（周期内）</b></p><div class="chips">${contentChips}</div>` : ''}
  ${fansChips ? `<p style="margin:12px 0 4px"><b>粉丝数据（周期内）</b></p><div class="chips">${fansChips}</div>` : ''}
  ${ins.playAnalysis ? `<p class="hint">${esc(ins.playAnalysis)}</p>` : ''}`;
  } catch (e) { console.error('[提示] insights.json 解析失败，已跳过该板块：' + e.message); }
}

// ---------- 改进点：把结论转成「可执行 + 可量化」的动作，按与参考值的差距自动排序 ----------
// 参考值 = 平台常见经验线（非官方阈值）；目标统一收敛到「本账号自身绿区（中位 ×1.25）」
const REF = { fin: 25, bou: 30, cmtPerLike: 0.15, shrPerLike: 0.06, cltPerLike: 0.1 };
const gapUp = (v, ref) => (v == null ? 1 : Math.max(0, 1 - v / ref) * 100);      // 越大越差（越高越好型）
const gapDown = (v, ref) => (v == null ? 0 : Math.max(0, v / ref - 1) * 100);    // 越大越差（越低越好型）
const upGoal = (v, d = 1) => (v == null ? null : Math.round(v * 1.25 * 10 ** d) / 10 ** d);
const imps = [];

// 1) 留存层：完播率（卡二级流量池的核心）
{
  const target = Math.max(REF.fin, upGoal(base.fin) || REF.fin);
  imps.push({
    score: gapUp(base.fin, REF.fin),
    tag: '留存层',
    title: '完播率：决定能否进入下一级流量池',
    now: `完播率中位 <b class="b">${fmt(base.fin, '%')}</b>，${kpi.n} 条中 <b class="b">${kpi.lowFin} 条低于 15%</b>${worstFin.fin != null ? `，最低《${esc(worstFin.t.slice(0, 14))}》仅 ${fmt(worstFin.fin, '%')}` : ''}。`,
    goal: `完播率中位 → ≥ ${target}%`,
    todos: [
      '前 3 秒交代「这条能给你什么」，中段删掉与主信息无关的一切铺垫（中后段拖沓是完播流失的主因）。',
      '结尾用一句收束或反转收住，不要信息没给完就戛然而止。',
      '每条只测一个变量（时长 / 钩子 / 选题），用下一批作品验证中位是否被拉上去。',
    ],
  });
}

// 2) 时长：仅当短作品完播明显更好时才作为改进点
if (shortFin != null && longFin != null) {
  const gain = shortFin - longFin;
  imps.push({
    score: gain > 0 && shortFin > 0 ? Math.max(0, 1 - longFin / shortFin) * 100 : 0,
    tag: '时长',
    title: '压时长：短作品完播更稳',
    now: `短作品（≤15 秒）完播中位 <b class="${shortFin >= longFin ? 'g' : 'm'}">${fmt(shortFin, '%')}</b>，长作品（>15 秒）<b class="${shortFin >= longFin ? 'b' : 'g'}">${fmt(longFin, '%')}</b>，相差 ${fmt(Math.abs(gain), ' 个百分点')}。`,
    goal: gain > 0 ? '后续作品以 ≤15 秒为主（信息密度优先），只在确有纵深时做长' : '维持现有节奏，长作品完播不吃亏',
    todos: gain > 0
      ? ['超过 15 秒的内容拆成系列，或砍到只保留一个核心信息点。', '若某条长作品 2 秒跳出不高、完播却很低，问题在中段：逐段自问「这段删掉会怎样」。']
      : ['长作品完播不差，可继续做深度内容；同时保留一批 ≤15 秒作品用于快速测试钩子。'],
  });
}

// 3) 开头钩子：2 秒跳出率
{
  const target = Math.min(REF.bou, base.bou ? Math.round(base.bou * 0.8 * 10) / 10 : REF.bou);
  imps.push({
    score: gapDown(base.bou, REF.bou) + (worstBou.bou != null ? Math.max(0, worstBou.bou - 40) / 2 : 0),
    tag: '开头',
    title: '前 2 秒：别让人「还没看就划走」',
    now: `2 秒跳出中位 <b class="m">${fmt(base.bou, '%')}</b>${worstBou.bou != null ? `，最高《${esc(worstBou.t.slice(0, 14))}》<b class="b">${fmt(worstBou.bou, '%')}</b>` : ''}。`,
    goal: `2 秒跳出中位 → ≤ ${target}%`,
    todos: [
      '第 1 秒直接给结果 / 冲突 / 悬念 / 反常识，不要铺垫、不要片头 logo。',
      '用大字幕把「痛点或结论」压在画面中央，静音也能看懂。',
      '把最抓人的那一帧剪到开头，而不是按拍摄时间顺序铺陈。',
    ],
  });
}

// 4) 互动结构 · 评论
if (cmtPerLike != null) {
  const low = cmtPerLike < REF.cmtPerLike;
  imps.push({
    score: gapUp(cmtPerLike, REF.cmtPerLike),
    tag: '互动·评论',
    title: '选题往「能引发评论」走',
    now: `评论/点赞＝<b class="${low ? 'b' : 'g'}">${cmtPerLike.toFixed(2)}</b>（健康线 ${REF.cmtPerLike}）。`,
    goal: low ? `评论/点赞 → ≥ ${REF.cmtPerLike}` : '已达标，维持',
    todos: low
      ? ['结尾抛一个「有立场」的问题，而不是没门槛的「你觉得呢」。', '留一个可被纠正 / 可被共鸣的细节，让人有话可说。', '及时回复前几条评论，评论会二次滚动。']
      : ['评论结构健康：继续沿用「提问式 + 共鸣细节」的选题方式。'],
  });
}

// 5) 互动结构 · 分享
if (shrPerLike != null) {
  const low = shrPerLike < REF.shrPerLike;
  imps.push({
    score: gapUp(shrPerLike, REF.shrPerLike),
    tag: '互动·分享',
    title: '加「社交货币」：让作品值得被转发',
    now: `分享/点赞＝<b class="${low ? 'b' : 'g'}">${shrPerLike.toFixed(2)}</b>（健康线 ${REF.shrPerLike}）。`,
    goal: low ? `分享/点赞 → ≥ ${REF.shrPerLike}（分享是最强的破圈信号）` : '已达标，维持',
    todos: low
      ? ['让内容「有用 / 有趣 / 有情绪 / 有身份认同」至少占一样。', '给一个可被转发的「理由」：一句话总结、一张图、一个清单。', '把「值得被 @ 的人」放进文案，制造转发动机。']
      : ['分享结构健康：优先复制这类内容形态。'],
  });
}

// 6) 互动结构 · 收藏
if (cltPerLike != null) {
  const low = cltPerLike < REF.cltPerLike;
  imps.push({
    score: gapUp(cltPerLike, REF.cltPerLike),
    tag: '互动·收藏',
    title: '给出「值得收藏」的干货密度',
    now: `收藏/点赞＝<b class="${low ? 'b' : 'g'}">${cltPerLike.toFixed(2)}</b>（健康线 ${REF.cltPerLike}）。`,
    goal: low ? `收藏/点赞 → ≥ ${REF.cltPerLike}` : '已达标，维持',
    todos: low
      ? ['把可复用的信息（步骤、清单、参数）集中整理成一条，别散落在流水账里。', '结尾提示「先收藏再看」要落到具体价值，而不是干喊。']
      : ['收藏结构健康：继续做「可复用」的干货型内容。'],
  });
}

// 7) 转化层：涨粉（关注转化）
{
  const netFans = ins && ins.fans ? ins.fans['粉丝净增'] : null;
  const target = upGoal(base.fansRate, 2);
  imps.push({
    score: 12,
    tag: '转化',
    title: '给「关注」一个明确的理由',
    now: `涨粉率中位 <b>${fmt(base.fansRate, '%', 2)}</b>${netFans ? `；数据中心显示周期内粉丝净增 <b>${esc(netFans)}</b>` : ''}。`,
    goal: target != null ? `涨粉率 → ≥ ${fmt(target, '%', 2)}` : '建立稳定的关注转化',
    todos: [
      '固定人设与更新承诺（如「每天一支宝宝睡眠实录」），让人知道关注后能得到什么。',
      '同一主题做成系列，形成「追更」预期。',
      '结尾引导关注要落到「下一步能得到什么」，而不是干喊「求关注」。',
    ],
  });
}

// 8) 封面 / 标题（点击率，来自数据中心）
{
  const c = (ins && ins.content) || {};
  const cover = c['封面点击率'], avgd = c['平均播放时长'], f5 = c['5秒完播率'];
  if (cover || avgd || f5) {
    imps.push({
      score: 8,
      tag: '封面·标题',
      title: '封面与标题：决定「点不点」',
      now: `数据中心（周期内）：封面点击率 <b>${esc(cover || '-')}</b>，平均播放时长 <b>${esc(avgd || '-')}</b>${f5 ? `，5 秒完播率 <b>${esc(f5)}</b>` : ''}。`,
      goal: '让封面点击率环比上升（在数据中心对比上一周期即可）',
      todos: [
        '封面主体（人脸 / 宝宝表情）占比 > 50%，配一句大字标题，避免信息过载。',
        '标题前 10 字露出关键词与利益点，便于平台做文本匹配分发。',
        '同一支内容换封面 / 标题做 A/B，观察点击率变化。',
      ],
    });
  }
}

// 9) 节奏 / 样本
{
  const dts = works.map((w) => parseDate(w.publishedAt)).filter(Boolean).sort((a, b) => b - a);
  const gaps = [];
  for (let i = 1; i < dts.length; i++) gaps.push((dts[i - 1] - dts[i]) / 86400000);
  const gapMed = gaps.length ? median(gaps) : null;
  imps.push({
    score: smallSample ? 10 : 3,
    tag: '节奏·样本',
    title: '稳定发布，先解决「样本太小」',
    now: `本次可分析公开作品 <b>${kpi.n} 条</b>${gapMed != null ? `，相邻两条发布间隔中位约 <b>${gapMed.toFixed(1)} 天</b>` : ''}${smallSample ? '；样本不足 20 条，个别爆款会明显影响结论' : ''}。`,
    goal: '每周 ≥ 3 条、连续 4 周，让「自身中位基准」稳定可比',
    todos: [
      '固定发布时段，保持账号活跃度。',
      '长期私密的作品建议整理（清理或转公开），减少统计噪声。',
      '每条只改一个变量，便于把效果归因到具体动作。',
    ],
  });
}

imps.sort((a, b) => b.score - a.score);
const activeImps = imps.filter((x) => x.score >= 1);
const okImps = imps.filter((x) => x.score < 1);
const impHtml = activeImps.map((it, i) => `
    <div class="imp">
      <div class="imp-h"><span class="pill">优先级 ${i + 1}</span><span class="imp-tag">${esc(it.tag)}</span><h3>${esc(it.title)}</h3></div>
      <p class="imp-line"><b>现状：</b>${it.now}</p>
      <p class="imp-line"><b>目标：</b>${esc(it.goal)}</p>
      <ul class="imp-todo">${it.todos.map((t) => `<li>${t}</li>`).join('')}</ul>
    </div>`).join('');

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(cfg.reportTitle)}</title>
<style>
  :root{--good:#67c23a;--mid:#e6a23c;--bad:#f56c6c;--ink:#1f2329;--sub:#646a73;--line:#e5e6eb;--bg:#f5f6f7;}
  *{box-sizing:border-box;}
  body{margin:0;background:var(--bg);color:var(--ink);font-family:-apple-system,"PingFang SC","Microsoft YaHei",Helvetica,Arial,sans-serif;font-size:14px;line-height:1.6;padding:28px 20px 60px;}
  .wrap{max-width:1180px;margin:0 auto;}
  h1{font-size:22px;margin:0 0 6px;}
  h2{font-size:16px;margin:30px 0 12px;padding-left:10px;border-left:4px solid #3370ff;}
  .meta{color:var(--sub);font-size:13px;margin-bottom:16px;}
  .hint{color:var(--sub);font-size:12px;margin:6px 0 0;}
  .lead{background:#fff;border:1px solid var(--line);border-radius:10px;padding:18px 22px;margin:16px 0 8px;}
  .lead ol{margin:6px 0 0 18px;padding:0;} .lead li{margin:6px 0;}
  .kpis{display:grid;grid-template-columns:repeat(5,1fr);gap:12px;margin:16px 0;}
  .kpi{background:#fff;border:1px solid var(--line);border-radius:10px;padding:14px 16px;text-align:center;}
  .kpi .v{font-size:22px;font-weight:700;letter-spacing:.5px;} .kpi .l{font-size:12px;color:var(--sub);margin-top:2px;}
  table{width:100%;border-collapse:collapse;background:#fff;border:1px solid var(--line);border-radius:10px;overflow:hidden;font-size:12.5px;}
  th,td{padding:8px 7px;text-align:center;border-bottom:1px solid var(--line);white-space:nowrap;}
  th{background:#fafbfc;color:var(--sub);font-weight:500;font-size:12px;}
  td.title{text-align:left;max-width:220px;white-space:normal;color:#303133;}
  tr:last-child td{border-bottom:none;}
  .tag{display:inline-block;padding:1px 7px;border-radius:9px;font-size:12px;font-weight:600;}
  .tag.g{background:#eef7e6;color:var(--good);} .tag.m{background:#fdf3e3;color:var(--mid);} .tag.b{background:#fdeaea;color:var(--bad);} .tag.n{background:#f0f1f3;color:var(--sub);}
  .bar{position:relative;height:8px;background:#eef0f2;border-radius:4px;overflow:hidden;min-width:56px;}
  .bar>i{position:absolute;left:0;top:0;bottom:0;border-radius:4px;}
  .chips{display:flex;flex-wrap:wrap;gap:8px;margin:4px 0;}
  .chip{background:#fff;border:1px solid var(--line);border-radius:8px;padding:6px 10px;font-size:12.5px;color:var(--sub);}
  .chip b{color:var(--ink);margin-left:4px;}
  .dot{cursor:help;margin-left:3px;}
  .probs{display:grid;grid-template-columns:1fr 1fr;gap:14px;}
  .prob{background:#fff;border:1px solid var(--line);border-left:4px solid var(--bad);border-radius:8px;padding:14px 16px;}
  .prob h3{margin:0 0 6px;font-size:14px;} .prob p{margin:4px 0;color:#4b5058;font-size:13px;}
  .actions{background:#fff;border:1px solid var(--line);border-radius:10px;padding:8px 20px 16px;} .actions li{margin:10px 0;}
  .imps{display:grid;gap:12px;}
  .imp{background:#fff;border:1px solid var(--line);border-left:4px solid #3370ff;border-radius:8px;padding:12px 16px;}
  .imp-h{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
  .imp-h h3{margin:0;font-size:14px;}
  .pill{background:#3370ff;color:#fff;border-radius:9px;padding:1px 8px;font-size:11.5px;font-weight:600;}
  .imp-tag{background:#eef2ff;color:#3370ff;border-radius:9px;padding:1px 8px;font-size:11.5px;}
  .imp-line{margin:6px 0 0;font-size:13px;color:#4b5058;}
  .imp-todo{margin:6px 0 0 18px;padding:0;font-size:13px;color:#4b5058;}
  .imp-todo li{margin:3px 0;}
  .hl{font-weight:700;} .g{color:var(--good);} .m{color:var(--mid);} .b{color:var(--bad);}
  .foot{color:var(--sub);font-size:12px;margin-top:22px;text-align:center;}
  @media print{body{background:#fff;padding:0;} .card,.kpi,table,.prob,.actions,.lead,.imp{break-inside:avoid;}}
</style>
</head>
<body>
<div class="wrap">
  <h1>${esc(cfg.reportTitle)}</h1>
  <div class="meta">样本：内容管理最新作品中，<b>${kpi.n} 条有效作品</b>（已排除：${esc(excludeDesc)}）｜ 生成时间：${esc(now)}</div>
  <div class="hint">口径：所有结论均基于「率」（互动数 ÷ 播放量），分档以<b>本账号自身中位</b>为基准（绿=优于自身中位，橙=持平，红=明显偏低）；⏳ 表示发布不足 48 小时、数据仍在爬坡。</div>

  <div class="lead">
    <b>总结结论</b>
    <ol>
      <li>播放两极分化达 <span class="hl">约 ${ratio} 倍</span>：最高 ${top.play}，播放中位数仅 ${kpi.playMed}。不是没流量，而是大多数作品在二级流量池被掐断。</li>
      <li>完播率中位 <span class="b">${fmt(kpi.finMed, '%')}</span>，${kpi.n} 条中有 <span class="b">${kpi.lowFin} 条低于 15%</span>${shortFin && longFin && shortFin > longFin ? `；且短作品（≤15 秒）完播中位 ${fmt(shortFin, '%')} 明显高于长作品（>15 秒）${fmt(longFin, '%')}，<b>时长是完播的拖累</b>` : ''}。</li>
      <li>综合互动率中位 ${fmt(kpi.engMed, '%')}；结构上「评论/点赞＝${cmtPerLike == null ? '-' : cmtPerLike.toFixed(2)}、分享/点赞＝${shrPerLike == null ? '-' : shrPerLike.toFixed(2)}」${strShort.length ? `，<b class="b">${strShort.join('、')}偏弱</b>` : ''}。</li>
      <li>最高播放《${esc(top.t.slice(0, 14))}》${signals.length ? `：<b class="g">${signals.join('、')}</b>显著高于账号中位（≥1.5 倍）—— 这才是它破圈的真实驱动力` : '：各项率指标未明显高于账号中位，更像被推荐偶然放大，而非内容力驱动'}。</li>
      ${smallSample ? `<li class="b">样本仅 ${kpi.n} 条，个别爆款会显著影响结论，建议随作品积累持续观察。</li>` : ''}
    </ol>
  </div>

  <h2>改进点（按优先级 · 每条只改一个变量）</h2>
  <p class="hint">排序依据：各维度「距离参考值的差距」——越靠前差距越大、越该先改。参考值＝平台常见经验线（<b>非官方阈值</b>）与本账号自身绿区（中位 ×1.25）取严；每项都给了「现状 → 目标 → 做法」，可直接照做并回看效果。</p>
  <div class="imps">${impHtml}</div>
  ${okImps.length ? `<p class="hint">当前相对达标、暂不列为改进点：${okImps.map((x) => esc(x.tag)).join('、')}。</p>` : ''}

  <div class="kpis">
    <div class="kpi"><div class="v b">${fmt(kpi.finMed, '%')}</div><div class="l">完播率中位</div></div>
    <div class="kpi"><div class="v m">${fmt(kpi.engMed, '%')}</div><div class="l">综合互动率中位</div></div>
    <div class="kpi"><div class="v">${fmt(kpi.fansRateMed, '%')}</div><div class="l">涨粉率中位</div></div>
    <div class="kpi"><div class="v">${kpi.playMed}</div><div class="l">播放中位数</div></div>
    <div class="kpi"><div class="v m">${fmt(kpi.bouMed, '%')}</div><div class="l">2秒跳出中位</div></div>
  </div>
  <p class="hint">合计：${kpi.n} 条吸粉 ${kpi.totalFans}、分享 ${kpi.totalShr}（绝对量仅作参考，判断优劣请以上表「率」为准）。</p>
${insightsHtml}

  <h2>逐条作品诊断（最新在前）</h2>
  <table>
    <thead><tr><th>发布日期</th><th>时长</th><th>播放</th><th>完播率</th><th>2秒跳出</th><th>互动率</th><th>涨粉率</th><th>赞</th><th>评</th><th>藏</th><th>转</th><th>作品</th></tr></thead>
    <tbody>${rowsHtml}</tbody>
  </table>

  <h2>四大问题定位</h2>
  <div class="probs">
    <div class="prob"><h3>问题一 · 完播率（留存层）</h3>
      <p>完播率中位 <b class="b">${fmt(kpi.finMed, '%')}</b>，${kpi.n} 条中 <b class="b">${kpi.lowFin} 条 &lt; 15%</b>，最低《${esc(worstFin.t.slice(0, 14))}》仅 <b class="b">${fmt(worstFin.fin, '%')}</b>。</p>
      <p>完播率是二级流量池的核心门槛，低于同赛道均值即停止推荐 —— 这是「推不出去」的第一主因。</p></div>
    <div class="prob"><h3>问题二 · 时长拖累</h3>
      <p>${shortFin && longFin ? `短作品（≤15 秒）完播中位 <b class="${shortFin >= longFin ? 'g' : 'm'}">${fmt(shortFin, '%')}</b>，长作品（>15 秒）<b class="${shortFin >= longFin ? 'b' : 'g'}">${fmt(longFin, '%')}</b>。` : '本批数据不足以按时长分组对比。'}</p>
      <p>若某条长作品 2 秒跳出不高但完播极低，说明<b>问题出在中后段拖沓</b>，不是开头。</p></div>
    <div class="prob"><h3>问题三 · 开头钩子（2 秒跳出）</h3>
      <p>2 秒跳出中位 <b>${fmt(kpi.bouMed, '%')}</b>，最高的是《${esc(worstBou.t.slice(0, 14))}》<b class="b">${fmt(worstBou.bou, '%')}</b>，即一半以上的人没看够 2 秒就划走。</p>
      <p>这类作品在初始池就流失 —— 直接对应<b>「没人看」（曝光进不去）</b>。目标：压到 30% 以下。</p></div>
    <div class="prob"><h3>问题四 · 互动结构（扩散层）</h3>
      <p>评论/点赞＝<b>${cmtPerLike == null ? '-' : cmtPerLike.toFixed(2)}</b>，分享/点赞＝<b>${shrPerLike == null ? '-' : shrPerLike.toFixed(2)}</b>，收藏/点赞＝<b>${cltPerLike == null ? '-' : cltPerLike.toFixed(2)}</b>。</p>
      <p>${strShort.length ? `短板是 <b class="b">${strShort.join('、')}</b>：内容「看完即走」，算法拿不到扩散信号。` : '互动结构相对均衡。'}</p></div>
  </div>

  <h2>爆款拆解：它凭什么破圈</h2>
  <table>
    <thead><tr><th>指标</th><th>最高播放《${esc(top.t.slice(0, 12))}》</th><th>账号中位</th><th>倍数</th></tr></thead>
    <tbody>
      ${[['综合互动率', top.eng, base.eng], ['分享率', top.shrRate, base.shrRate], ['涨粉率', top.fansRate, base.fansRate], ['完播率', top.fin, base.fin]]
    .map(([name, v, b]) => `<tr><td>${name}</td><td><b>${fmt(v, '%')}</b></td><td>${fmt(b, '%')}</td><td>${(v != null && b > 0) ? (v / b).toFixed(2) + '×' : '-'}</td></tr>`).join('')}
    </tbody>
  </table>
  <p class="hint">${signals.length ? `该作品在 <b>${signals.join('、')}</b> 上显著高于自身中位，说明「能被转发/能带粉」是它破圈的关键 —— 复制这个要素。` : '该作品各率指标未显著高于中位，破圈更多来自推荐放大；下一支作品应主动补齐互动与转发要素。'}</p>

  <h2>行动清单（每条只改一个变量）</h2>
  <div class="actions"><ol>
    <li><b>把时长压到 8~15 秒。</b>超过 20 秒的内容拆分或砍掉中段废话；长作品完播撑不住等于「发废」。</li>
    <li><b>前 2 秒给钩子。</b>结果前置 / 冲突 / 悬念 / 反差，目标把 2 秒跳出率压到 30% 以下。</li>
    <li><b>选题往「能引发评论」走。</b>提问式、共鸣式、轻微争议式；目标是让评论率接近或超过自身中位。</li>
    <li><b>给内容加「社交货币」。</b>有用、有趣、有情绪至少占一样，把分享率拉起来（分享是最强的破圈信号）。</li>
    <li><b>给关注一个理由。</b>固定人设 / 持续价值，把涨粉率（关注转化）拉上去。</li>
  </ol></div>

  <div class="foot">数据来源：抖音创作者中心 · 内容管理列表｜指标为抓取快照，作品仍在上量时数值会变动；分档基准为账号自身，非平台官方阈值</div>
</div>
</body>
</html>`;

fs.writeFileSync(OUT, html, 'utf8');
console.log('报告已生成：' + OUT);
