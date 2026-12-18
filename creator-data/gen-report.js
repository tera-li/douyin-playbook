// 读取 dump/works_valid.json，按真实平台口径渲染 HTML 诊断报告到项目根目录
// 分析口径：全部使用「率」而不是绝对数；分档以账号自身中位为基准（不用拍脑袋阈值）；中位数抗离群
// 前端：Vue 3 + Element Plus（CDN 引入，运行时渲染）；数据由本脚本在 Node 端算好后注入页面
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
// 分档 → Element Plus el-tag 的 type
function tagType(b) { return b === 'g' ? 'success' : b === 'm' ? 'warning' : b === 'b' ? 'danger' : 'info'; }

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

// ---------- 逐条表格数据 ----------
const maxPlay = Math.max(...works.map((w) => w.play), 1);
const rows = works.map((w, i) => ({
  i,
  date: w.d,
  unstable: w.hoursAgo != null && w.hoursAgo < 48,
  dur: w.dur,
  play: w.play,
  playPct: Math.max(4, Math.round((w.play / maxPlay) * 100)),
  finTxt: fmt(w.fin, '%'), finBand: band(w.fin, base.fin, true),
  bouTxt: fmt(w.bou, '%'), bouBand: band(w.bou, base.bou, false),
  engTxt: fmt(w.eng, '%'), engBand: band(w.eng, base.eng, true),
  fansTxt: fmt(w.fansRate, '%'), fansBand: band(w.fansRate, base.fansRate, true),
  like: w.like, cmt: w.cmt, clt: w.clt, shr: w.shr,
  title: w.t,
}));

// ---------- 数据中心（同类作者对标 / 聚合指标）----------
const insightsPath = path.join(__dirname, 'dump', 'insights.json');
let ins = null; // 数据中心聚合指标（供「平台对标」与「改进点」复用）
let insights = null;
if (fs.existsSync(insightsPath)) {
  try {
    ins = JSON.parse(fs.readFileSync(insightsPath, 'utf8'));
    const c = ins.content || {}, f = ins.fans || {};
    const pairs = (arr) => arr.filter(([, v]) => v).map(([k, v]) => ({ k, v }));
    insights = {
      period: ins.period || '未知',
      rows: (ins.overview || []).map((o) => ({
        label: o.label, value: o.value, pct: o.pct,
        band: o.pct == null ? 'n' : o.pct >= 80 ? 'g' : o.pct >= 50 ? 'm' : 'b',
      })),
      content: pairs([['总播放量', c['总播放量']], ['总点赞量', c['总点赞量']], ['总分享量', c['总分享量']], ['总评论量', c['总评论量']],
        ['5秒完播率', c['5秒完播率']], ['2秒跳出率', c['2秒跳出率']], ['封面点击率', c['封面点击率']], ['平均播放时长', c['平均播放时长']]]),
      fans: pairs([['总粉丝量', f['总粉丝量']], ['粉丝净增', f['粉丝净增']], ['吸粉量', f['吸粉量']], ['脱粉量', f['脱粉量']], ['回访粉丝量', f['回访粉丝量']]]),
      playAnalysis: ins.playAnalysis || '',
    };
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
const activeImps = imps.filter((x) => x.score >= 1).map((it, i) => ({ ...it, priority: i + 1 }));
const okTags = imps.filter((x) => x.score < 1).map((x) => x.tag);

// ---------- 逐条作品的针对性分析（点击表格行弹窗查看）----------
const playMedVal = median(plays) || 0;
const details = works.map((w) => {
  const diag = [], tips = [], keep = [];
  const short = w.secs != null && w.secs <= 15;
  const lowPlay = playMedVal > 0 && w.play < playMedVal * 0.8;
  const badOpen = w.bou != null && base.bou > 0 && w.bou > base.bou * 1.25;
  const badFin = w.fin != null && base.fin > 0 && w.fin < base.fin * 0.8;
  const badEng = w.eng != null && base.eng > 0 && w.eng < base.eng * 0.8;
  const badFans = w.fansRate != null && base.fansRate > 0 && w.fansRate < base.fansRate * 0.8;
  const lowCmt = w.cmtRate != null && base.cmtRate > 0 && w.cmtRate < base.cmtRate * 0.8;
  const lowShr = w.shrRate != null && base.shrRate > 0 && w.shrRate < base.shrRate * 0.8;
  const lowClt = w.cltRate != null && base.cltRate > 0 && w.cltRate < base.cltRate * 0.8;

  // 诊断结论（按「曝光 → 开头 → 留存 → 互动 → 转化」漏斗逐层判断）
  if (lowPlay) diag.push({ level: 'b', text: `曝光偏低：播放 ${w.play}，不足账号中位 ${Math.round(playMedVal)} 的 80%，初始推荐量没跑起来。` });
  if (badOpen) diag.push({ level: 'b', text: `开头流失严重：2 秒跳出 ${fmt(w.bou, '%')}，超过自身中位 ${fmt(base.bou, '%')} 的 1.25 倍 —— 多数人没看够 2 秒就划走。` });
  if (badFin) diag.push({ level: 'b', text: `留存不足：完播率 ${fmt(w.fin, '%')}，低于自身中位 ${fmt(base.fin, '%')} —— 二级流量池的门槛没跨过去。` });
  if (badEng) diag.push({ level: 'b', text: `互动偏弱：综合互动率 ${fmt(w.eng, '%')}，低于自身中位 ${fmt(base.eng, '%')} —— 内容「看完即走」，没留下互动信号。` });
  if (badFans) diag.push({ level: 'b', text: `转化不足：涨粉率 ${fmt(w.fansRate, '%', 2)}，低于自身中位 ${fmt(base.fansRate, '%', 2)} —— 有播放但没沉淀成粉丝。` });
  if (!diag.length && !lowPlay) diag.push({ level: 'g', text: '各项率指标均不低于自身中位，属于账号内的较好作品。' });

  if (w.shrRate != null && base.shrRate > 0 && w.shrRate >= base.shrRate * 1.25) keep.push('分享率显著高于自身中位 —— 这类选题 / 表达具备转发价值，值得复制。');
  if (w.cmtRate != null && base.cmtRate > 0 && w.cmtRate >= base.cmtRate * 1.25) keep.push('评论率显著高于自身中位 —— 内容能引发讨论，保留这种「可被回应」的选题。');
  if (w.fin != null && base.fin > 0 && w.fin >= base.fin * 1.25) keep.push('完播率显著高于自身中位 —— 这条的节奏 / 时长值得作为模板。');

  // 针对性改进点
  if (lowPlay && !badOpen && !badFin) tips.push('播放低但钩子 / 留存不差 → 大概率卡在「封面 + 标题 + 发布时机」：封面主体更聚焦、标题前 10 字放关键词，并挑活跃时段（如 12:00、18:00~21:00）发布。');
  if (badOpen) tips.push('前 2 秒直接给结果 / 冲突 / 悬念，把最抓人的一帧剪到开头，配大字幕让静音也能看懂。');
  if (badFin) tips.push(short
    ? `时长已 ${w.dur}（≤15 秒），问题多在信息密度与节奏：删掉与主信息无关的铺垫，让每一秒都在推进。`
    : `时长 ${w.dur} 偏长（>15 秒）拖累了完播：砍到 ≤15 秒，或拆成系列，只保留一个核心信息点。`);
  if (lowCmt) tips.push('结尾抛一个「有立场」的问题（而不是「你觉得呢」），并留一个可被纠正 / 共鸣的细节，把评论带起来。');
  if (lowShr) tips.push('给内容加「社交货币」：有用 / 有趣 / 有情绪 / 有身份认同至少占一样，让人有理由转发。');
  if (lowClt) tips.push('把可复用的信息（步骤 / 清单 / 参数）集中整理成一条，提升收藏价值。');
  if (badEng && !lowCmt && !lowShr && !lowClt) tips.push('综合互动率整体偏低：这条「看完即走」—— 结尾留一个有立场的提问，或给一句可直接引用的结论，让人有理由点赞、评论、转发。');
  if (badFans) tips.push('结尾给「关注」一个具体理由：固定人设与更新承诺，或把内容做成可追更的系列。');
  if (!tips.length) tips.push('本条已无明显短板：保持这个形态，下一条只改一个变量做对照，验证哪一点最关键。');

  const mRow = (label, v, b, higher, d = 1) => {
    const r = v != null && b > 0 ? v / b : null;
    return { label, vTxt: fmt(v, '%', d), bTxt: fmt(b, '%', d), ratioTxt: r == null ? '-' : r.toFixed(2) + '×', band: band(v, b, higher) };
  };

  return {
    title: w.t,
    meta: `${w.d} · 时长 ${w.dur}${w.hoursAgo != null ? ` · 发布约 ${Math.max(1, Math.round(w.hoursAgo))} 小时前` : ''}`,
    chips: [{ k: '播放', v: w.play }, { k: '赞', v: w.like }, { k: '评', v: w.cmt }, { k: '藏', v: w.clt }, { k: '转', v: w.shr }, { k: '吸粉', v: w.fans }],
    rows: [
      mRow('完播率', w.fin, base.fin, true),
      mRow('2 秒跳出', w.bou, base.bou, false),
      mRow('综合互动率', w.eng, base.eng, true),
      mRow('涨粉率', w.fansRate, base.fansRate, true, 2),
      mRow('点赞率', w.likeRate, base.likeRate, true),
      mRow('评论率', w.cmtRate, base.cmtRate, true),
      mRow('收藏率', w.cltRate, base.cltRate, true),
      mRow('分享率', w.shrRate, base.shrRate, true),
    ],
    unstable: w.hoursAgo != null && w.hoursAgo < 48,
    diag, tips, keep,
  };
});

// ---------- 汇总数据（注入页面给 Vue 渲染）----------
const summary = [
  `播放两极分化达 <span class="hl">约 ${ratio} 倍</span>：最高 ${top.play}，播放中位数仅 ${kpi.playMed}。不是没流量，而是大多数作品在二级流量池被掐断。`,
  `完播率中位 <span class="b">${fmt(kpi.finMed, '%')}</span>，${kpi.n} 条中有 <span class="b">${kpi.lowFin} 条低于 15%</span>${shortFin && longFin && shortFin > longFin ? `；且短作品（≤15 秒）完播中位 ${fmt(shortFin, '%')} 明显高于长作品（>15 秒）${fmt(longFin, '%')}，<b>时长是完播的拖累</b>` : ''}。`,
  `综合互动率中位 ${fmt(kpi.engMed, '%')}；结构上「评论/点赞＝${cmtPerLike == null ? '-' : cmtPerLike.toFixed(2)}、分享/点赞＝${shrPerLike == null ? '-' : shrPerLike.toFixed(2)}」${strShort.length ? `，<b class="b">${strShort.join('、')}偏弱</b>` : ''}。`,
  `最高播放《${esc(top.t.slice(0, 14))}》${signals.length ? `：<b class="g">${signals.join('、')}</b>显著高于账号中位（≥1.5 倍）—— 这才是它破圈的真实驱动力` : '：各项率指标未明显高于账号中位，更像被推荐偶然放大，而非内容力驱动'}。`,
  ...(smallSample ? [`<span class="b">样本仅 ${kpi.n} 条，个别爆款会显著影响结论，建议随作品积累持续观察。</span>`] : []),
];

const kpis = [
  { label: '完播率中位', value: fmt(kpi.finMed, '%'), cls: 'b' },
  { label: '综合互动率中位', value: fmt(kpi.engMed, '%'), cls: 'm' },
  { label: '涨粉率中位', value: fmt(kpi.fansRateMed, '%'), cls: '' },
  { label: '播放中位数', value: String(kpi.playMed), cls: '' },
  { label: '2秒跳出中位', value: fmt(kpi.bouMed, '%'), cls: 'm' },
];

const problems = [
  {
    title: '问题一 · 完播率（留存层）',
    lines: [
      `完播率中位 <b class="b">${fmt(kpi.finMed, '%')}</b>，${kpi.n} 条中 <b class="b">${kpi.lowFin} 条 &lt; 15%</b>，最低《${esc(worstFin.t.slice(0, 14))}》仅 <b class="b">${fmt(worstFin.fin, '%')}</b>。`,
      '完播率是二级流量池的核心门槛，低于同赛道均值即停止推荐 —— 这是「推不出去」的第一主因。',
    ],
  },
  {
    title: '问题二 · 时长拖累',
    lines: [
      shortFin && longFin
        ? `短作品（≤15 秒）完播中位 <b class="${shortFin >= longFin ? 'g' : 'm'}">${fmt(shortFin, '%')}</b>，长作品（>15 秒）<b class="${shortFin >= longFin ? 'b' : 'g'}">${fmt(longFin, '%')}</b>。`
        : '本批数据不足以按时长分组对比。',
      '若某条长作品 2 秒跳出不高但完播极低，说明<b>问题出在中后段拖沓</b>，不是开头。',
    ],
  },
  {
    title: '问题三 · 开头钩子（2 秒跳出）',
    lines: [
      `2 秒跳出中位 <b>${fmt(kpi.bouMed, '%')}</b>，最高的是《${esc(worstBou.t.slice(0, 14))}》<b class="b">${fmt(worstBou.bou, '%')}</b>，即一半以上的人没看够 2 秒就划走。`,
      '这类作品在初始池就流失 —— 直接对应<b>「没人看」（曝光进不去）</b>。目标：压到 30% 以下。',
    ],
  },
  {
    title: '问题四 · 互动结构（扩散层）',
    lines: [
      `评论/点赞＝<b>${cmtPerLike == null ? '-' : cmtPerLike.toFixed(2)}</b>，分享/点赞＝<b>${shrPerLike == null ? '-' : shrPerLike.toFixed(2)}</b>，收藏/点赞＝<b>${cltPerLike == null ? '-' : cltPerLike.toFixed(2)}</b>。`,
      strShort.length ? `短板是 <b class="b">${strShort.join('、')}</b>：内容「看完即走」，算法拿不到扩散信号。` : '互动结构相对均衡。',
    ],
  },
];

const topLabel = `最高播放《${top.t.slice(0, 12)}》`;
const topRows = [['综合互动率', top.eng, base.eng], ['分享率', top.shrRate, base.shrRate], ['涨粉率', top.fansRate, base.fansRate], ['完播率', top.fin, base.fin]]
  .map(([name, v, b]) => ({ name, vTxt: fmt(v, '%'), bTxt: fmt(b, '%'), ratioTxt: (v != null && b > 0) ? (v / b).toFixed(2) + '×' : '-' }));
const topHint = signals.length
  ? `该作品在 <b>${signals.join('、')}</b> 上显著高于自身中位，说明「能被转发/能带粉」是它破圈的关键 —— 复制这个要素。`
  : '该作品各率指标未显著高于中位，破圈更多来自推荐放大；下一支作品应主动补齐互动与转发要素。';

const actions = [
  '<b>把时长压到 8~15 秒。</b>超过 20 秒的内容拆分或砍掉中段废话；长作品完播撑不住等于「发废」。',
  '<b>前 2 秒给钩子。</b>结果前置 / 冲突 / 悬念 / 反差，目标把 2 秒跳出率压到 30% 以下。',
  '<b>选题往「能引发评论」走。</b>提问式、共鸣式、轻微争议式；目标是让评论率接近或超过自身中位。',
  '<b>给内容加「社交货币」。</b>有用、有趣、有情绪至少占一样，把分享率拉起来（分享是最强的破圈信号）。',
  '<b>给关注一个理由。</b>固定人设 / 持续价值，把涨粉率（关注转化）拉上去。',
];

const report = {
  title: cfg.reportTitle,
  generatedAt: now,
  n: kpi.n,
  excludeDesc,
  summary,
  imps: activeImps,
  okTags,
  kpis,
  totalNote: `合计：${kpi.n} 条吸粉 ${kpi.totalFans}、分享 ${kpi.totalShr}（绝对量仅作参考，判断优劣请以上表「率」为准）。`,
  insights,
  rows,
  details,
  problems,
  topLabel,
  topRows,
  topHint,
  actions,
};

// ---------- 渲染页面 ----------
const CDN = {
  vue: 'https://unpkg.com/vue@3.5.13/dist/vue.global.prod.js',
  elementCss: 'https://unpkg.com/element-plus@2.9.1/dist/index.css',
  elementJs: 'https://unpkg.com/element-plus@2.9.1/dist/index.full.min.js',
  elementZh: 'https://unpkg.com/element-plus@2.9.1/dist/locale/zh-cn.js',
};
const reportJson = JSON.stringify(report).replace(/</g, '\\u003c');

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(cfg.reportTitle)}</title>
<link rel="stylesheet" href="${CDN.elementCss}">
<style>
  :root{--el-color-primary:#3370ff;--good:#67c23a;--mid:#e6a23c;--bad:#f56c6c;--ink:#1f2329;--sub:#646a73;--line:#e5e6eb;--bg:#f5f6f7;}
  *{box-sizing:border-box;}
  [v-cloak]{display:none;}
  body{margin:0;background:var(--bg);color:var(--ink);font-family:-apple-system,"PingFang SC","Microsoft YaHei",Helvetica,Arial,sans-serif;font-size:14px;line-height:1.6;padding:28px 20px 60px;}
  .wrap{max-width:1280px;margin:0 auto;}
  h1{font-size:22px;margin:0 0 6px;}
  h2{font-size:16px;margin:28px 0 12px;padding-left:10px;border-left:4px solid #3370ff;}
  h3{font-size:14px;margin:0 0 6px;}
  h4{font-size:13px;color:var(--sub);margin:16px 0 6px;font-weight:600;}
  .meta{color:var(--sub);font-size:13px;margin-bottom:10px;}
  .hint{color:var(--sub);font-size:12px;margin:6px 0;}
  .mt{margin-top:12px;}
  .sec{margin:16px 0 8px;}
  .lead-list{margin:0 0 0 18px;padding:0;} .lead-list li{margin:6px 0;}
  .hl{font-weight:700;} .g{color:var(--good);} .m{color:var(--mid);} .b{color:var(--bad);}
  .kpis{display:grid;grid-template-columns:repeat(5,1fr);gap:12px;margin:16px 0;}
  .kpis .kpi{text-align:center;} .kpis .v{font-size:22px;font-weight:700;letter-spacing:.5px;} .kpis .l{font-size:12px;color:var(--sub);margin-top:2px;}
  .imp{margin-bottom:12px;border-left:4px solid #3370ff !important;}
  .imp-h{display:flex;align-items:center;gap:8px;flex-wrap:wrap;} .imp-h b{font-size:14px;}
  .imp-line{margin:8px 0 0;font-size:13px;color:#4b5058;}
  .imp-todo{margin:6px 0 0 18px;padding:0;font-size:13px;color:#4b5058;} .imp-todo li{margin:3px 0;}
  .chips{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0;}
  .chips-t{font-size:13px;font-weight:600;margin:12px 0 6px;}
  .play-cell{display:flex;align-items:center;gap:8px;justify-content:flex-end;}
  .play-bar{width:56px;flex:0 0 56px;}
  .dot{cursor:help;}
  .prob{margin-bottom:14px;border-left:4px solid var(--bad) !important;} .prob p{margin:4px 0;color:#4b5058;font-size:13px;}
  .dlg-title{display:block;font-size:16px;font-weight:600;line-height:1.45;padding-right:28px;white-space:normal;}
  .m-meta{color:var(--sub);font-size:12px;margin:0 0 6px;}
  .m-list{margin:6px 0 0 18px;padding:0;font-size:13px;} .m-list li{margin:4px 0;color:#4b5058;}
  .m-list li.g{color:var(--good);} .m-list li.b{color:var(--bad);}
  .actions{margin:0 0 0 18px;padding:0;} .actions li{margin:10px 0;}
  .foot{color:var(--sub);font-size:12px;margin-top:22px;text-align:center;}
  .works .el-table__row{cursor:pointer;}
  @media print{
    body{background:#fff;padding:0;}
    .el-overlay,.detail-dialog{display:none !important;}
    .el-card,.el-table,.prob,.imp,.sec{break-inside:avoid;}
  }
</style>
</head>
<body>
<div id="app" v-cloak>
  <div class="wrap">
    <h1>{{ report.title }}</h1>
    <div class="meta">样本：内容管理最新作品中，<b>{{ report.n }} 条有效作品</b>（已排除：{{ report.excludeDesc }}）｜ 生成时间：{{ report.generatedAt }}</div>
    <p class="hint">口径：所有结论均基于「率」（互动数 ÷ 播放量），分档以<b>本账号自身中位</b>为基准（绿=优于自身中位，橙=持平，红=明显偏低）；⏳ 表示发布不足 48 小时、数据仍在爬坡。</p>

    <el-card shadow="never" class="sec">
      <template #header><b>总结结论</b></template>
      <ol class="lead-list"><li v-for="(s, i) in report.summary" :key="i" v-html="s"></li></ol>
    </el-card>

    <h2>改进点（按优先级 · 每条只改一个变量）</h2>
    <p class="hint">排序依据：各维度「距离参考值的差距」——越靠前差距越大、越该先改。参考值＝平台常见经验线（<b>非官方阈值</b>）与本账号自身绿区（中位 ×1.25）取严；每项都给了「现状 → 目标 → 做法」，可直接照做并回看效果。</p>
    <el-card v-for="it in report.imps" :key="it.priority" shadow="never" class="imp">
      <div class="imp-h">
        <el-tag effect="dark" size="small">优先级 {{ it.priority }}</el-tag>
        <el-tag effect="plain" size="small">{{ it.tag }}</el-tag>
        <b>{{ it.title }}</b>
      </div>
      <p class="imp-line"><b>现状：</b><span v-html="it.now"></span></p>
      <p class="imp-line"><b>目标：</b>{{ it.goal }}</p>
      <ol class="imp-todo"><li v-for="(t, i) in it.todos" :key="i">{{ t }}</li></ol>
    </el-card>
    <p class="hint" v-if="report.okTags.length">当前相对达标、暂不列为改进点：{{ report.okTags.join('、') }}。</p>

    <div class="kpis">
      <el-card v-for="k in report.kpis" :key="k.label" shadow="never" class="kpi">
        <div class="v" :class="k.cls">{{ k.value }}</div>
        <div class="l">{{ k.label }}</div>
      </el-card>
    </div>
    <p class="hint">{{ report.totalNote }}</p>

    <template v-if="report.insights">
      <h2>账号整体表现 vs 同类作者（平台口径）</h2>
      <p class="hint">统计周期：{{ report.insights.period }}。本板块为平台「周期聚合」数据，与下方「逐条作品」口径不同，用于判断账号在同类创作者中的位置。</p>
      <el-table :data="report.insights.rows" size="small" border>
        <el-table-column prop="label" label="指标" width="120"></el-table-column>
        <el-table-column label="本账号"><template #default="s"><b>{{ s.row.value }}</b></template></el-table-column>
        <el-table-column label="同类作者对比">
          <template #default="s">
            <el-tag :type="tagType(s.row.band)" size="small">{{ s.row.pct == null ? '-' : '超过 ' + s.row.pct + '% 同类作者' }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="百分位" width="220">
          <template #default="s"><el-progress :percentage="s.row.pct || 0" :stroke-width="8" :show-text="false" :color="pctColor"></el-progress></template>
        </el-table-column>
      </el-table>
      <template v-if="report.insights.content.length">
        <p class="chips-t">作品数据（周期内）</p>
        <div class="chips"><el-tag v-for="c in report.insights.content" :key="c.k" effect="plain" size="small">{{ c.k }}：{{ c.v }}</el-tag></div>
      </template>
      <template v-if="report.insights.fans.length">
        <p class="chips-t">粉丝数据（周期内）</p>
        <div class="chips"><el-tag v-for="c in report.insights.fans" :key="c.k" effect="plain" size="small">{{ c.k }}：{{ c.v }}</el-tag></div>
      </template>
      <p class="hint" v-if="report.insights.playAnalysis">{{ report.insights.playAnalysis }}</p>
    </template>

    <h2>逐条作品诊断（最新在前）</h2>
    <p class="hint">点击任意一行（或点末列「查看详情」），查看该条的针对性诊断（按「曝光 → 开头 → 留存 → 互动 → 转化」漏斗逐层判断）与改进点。</p>
    <el-table :data="report.rows" size="small" border class="works" @row-click="openDetail">
      <el-table-column label="发布日期" width="116">
        <template #default="s">
          {{ s.row.date }}
          <el-tooltip v-if="s.row.unstable" content="发布不足 48 小时，数据仍在爬坡，暂不宜下定论" placement="top">
            <span class="dot">⏳</span>
          </el-tooltip>
        </template>
      </el-table-column>
      <el-table-column prop="dur" label="时长" width="66" align="center"></el-table-column>
      <el-table-column label="播放" width="148" align="right">
        <template #default="s">
          <div class="play-cell">
            <el-progress class="play-bar" :percentage="s.row.playPct" :show-text="false" :stroke-width="6" color="#3370ff"></el-progress>
            <b>{{ s.row.play }}</b>
          </div>
        </template>
      </el-table-column>
      <el-table-column label="完播率" width="84" align="center">
        <template #default="s"><el-tag :type="tagType(s.row.finBand)" size="small">{{ s.row.finTxt }}</el-tag></template>
      </el-table-column>
      <el-table-column label="2秒跳出" width="84" align="center">
        <template #default="s"><el-tag :type="tagType(s.row.bouBand)" size="small">{{ s.row.bouTxt }}</el-tag></template>
      </el-table-column>
      <el-table-column label="互动率" width="84" align="center">
        <template #default="s"><el-tag :type="tagType(s.row.engBand)" size="small">{{ s.row.engTxt }}</el-tag></template>
      </el-table-column>
      <el-table-column label="涨粉率" width="84" align="center">
        <template #default="s"><el-tag :type="tagType(s.row.fansBand)" size="small">{{ s.row.fansTxt }}</el-tag></template>
      </el-table-column>
      <el-table-column prop="like" label="赞" width="56" align="center"></el-table-column>
      <el-table-column prop="cmt" label="评" width="56" align="center"></el-table-column>
      <el-table-column prop="clt" label="藏" width="56" align="center"></el-table-column>
      <el-table-column prop="shr" label="转" width="56" align="center"></el-table-column>
      <el-table-column prop="title" label="作品" min-width="200" show-overflow-tooltip></el-table-column>
      <el-table-column label="操作" width="92" align="center" fixed="right">
        <template #default="s"><el-button link type="primary" size="small" @click.stop="openDetail(s.row)">查看详情</el-button></template>
      </el-table-column>
    </el-table>

    <el-dialog v-model="dialogVisible" width="800px" top="6vh" class="detail-dialog">
      <template #header><span class="dlg-title">{{ active ? active.title : '' }}</span></template>
      <template v-if="active">
        <div class="m-meta">{{ active.meta }}</div>
        <div class="chips"><el-tag v-for="c in active.chips" :key="c.k" effect="plain" size="small">{{ c.k }}：{{ c.v }}</el-tag></div>
        <h4>关键指标 vs 账号自身中位</h4>
        <el-table :data="active.rows" size="small" border>
          <el-table-column prop="label" label="指标" width="110"></el-table-column>
          <el-table-column label="本条"><template #default="s"><b>{{ s.row.vTxt }}</b></template></el-table-column>
          <el-table-column prop="bTxt" label="账号中位"></el-table-column>
          <el-table-column label="相对倍数" width="110">
            <template #default="s"><el-tag :type="tagType(s.row.band)" size="small">{{ s.row.ratioTxt }}</el-tag></template>
          </el-table-column>
        </el-table>
        <el-alert v-if="active.unstable" class="mt" type="warning" :closable="false" show-icon title="⏳ 发布不足 48 小时，数据仍在爬坡，结论仅供参考。"></el-alert>
        <h4>针对性诊断</h4>
        <ul class="m-list"><li v-for="(d, i) in active.diag" :key="i" :class="d.level">{{ d.text }}</li></ul>
        <h4>这条怎么改（改进点）</h4>
        <ol class="m-list"><li v-for="(t, i) in active.tips" :key="i">{{ t }}</li></ol>
        <template v-if="active.keep.length">
          <h4>值得保留 / 复制</h4>
          <ul class="m-list"><li v-for="(t, i) in active.keep" :key="i" class="g">{{ t }}</li></ul>
        </template>
      </template>
    </el-dialog>

    <h2>四大问题定位</h2>
    <el-row :gutter="14">
      <el-col :span="12" v-for="p in report.problems" :key="p.title">
        <el-card shadow="never" class="prob">
          <h3>{{ p.title }}</h3>
          <p v-for="(l, i) in p.lines" :key="i" v-html="l"></p>
        </el-card>
      </el-col>
    </el-row>

    <h2>爆款拆解：它凭什么破圈</h2>
    <el-table :data="report.topRows" size="small" border>
      <el-table-column prop="name" label="指标" width="140"></el-table-column>
      <el-table-column :label="report.topLabel"><template #default="s"><b>{{ s.row.vTxt }}</b></template></el-table-column>
      <el-table-column prop="bTxt" label="账号中位"></el-table-column>
      <el-table-column prop="ratioTxt" label="倍数" width="120"></el-table-column>
    </el-table>
    <p class="hint" v-html="report.topHint"></p>

    <h2>行动清单（每条只改一个变量）</h2>
    <el-card shadow="never"><ol class="actions"><li v-for="(a, i) in report.actions" :key="i" v-html="a"></li></ol></el-card>

    <div class="foot">数据来源：抖音创作者中心 · 内容管理列表｜指标为抓取快照，作品仍在上量时数值会变动；分档基准为账号自身，非平台官方阈值</div>
  </div>
</div>

<script src="${CDN.vue}"></script>
<script src="${CDN.elementJs}"></script>
<script src="${CDN.elementZh}"></script>
<script>
  var REPORT = ${reportJson};

  if (!window.Vue || !window.ElementPlus) {
    document.getElementById('app').removeAttribute('v-cloak');
    document.getElementById('app').innerHTML = '<div style="max-width:720px;margin:60px auto;padding:20px 24px;background:#fff;border:1px solid #e5e6eb;border-radius:10px;font-family:-apple-system,\\'PingFang SC\\',sans-serif">' +
      '<b>Vue / Element Plus 资源未加载成功</b><p style="color:#646a73;font-size:13px">本报告通过 CDN 引入 Vue 3 与 Element Plus，需要联网打开。请检查网络后刷新页面（数据已内嵌在页面里，无需重新抓取）。</p></div>';
  } else {
    var app = Vue.createApp({
      data: function () {
        return { report: REPORT, dialogVisible: false, active: null };
      },
      methods: {
        openDetail: function (row) {
          this.active = this.report.details[row.i] || null;
          this.dialogVisible = true;
        },
        tagType: function (b) {
          return b === 'g' ? 'success' : b === 'm' ? 'warning' : b === 'b' ? 'danger' : 'info';
        },
        pctColor: function (pct) {
          return pct >= 80 ? '#67c23a' : pct >= 50 ? '#e6a23c' : '#f56c6c';
        },
      },
    });
    app.use(ElementPlus, { locale: window.ElementPlusLocaleZhCn });
    app.mount('#app');
  }
</script>
</body>
</html>`;

fs.writeFileSync(OUT, html, 'utf8');
console.log('报告已生成：' + OUT);
