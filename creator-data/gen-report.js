// 读取 dump/works_valid.json，按真实平台口径渲染 HTML 诊断报告到项目根目录
// 报告目标：提高「播放量」。所有总结、改进点、诊断都围绕「怎么让播放更高」组织
// 增长模型：播放量 = 算法给的曝光 × 留存/互动表现。要涨播放，按这个顺序修：
//          进池（账号健康）→ 留住（前 3 秒）→ 晋级（整体完播）→ 扩量信号（收藏）→ 增量口（搜索）→ 节奏
// 分析依据：项目内《2026 抖音流量规则手册》——前 3 秒跳出 >40% 进低流量池；整体完播 ≥40% 才进下一级池；
//          收藏率是最关键的扩量信号（≥5% 有扶持、≥10% 进精品池，驱动慢推流 / 长效加热）；搜索（看后搜）为增量口
// 分析口径：全部使用「率」而不是绝对数；判定一律对照固定标准线（来自《2026 流量规则手册》），不用账号自身中位；
//          点赞 / 评论 / 分享 / 涨粉等无固定标准的指标仅展示数值、不下结论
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
// 判定一律对照固定标准线（不使用账号自身中位）：g=达标、m=接近、b=明显未达、n=无标准
function bandHi(v, line) { // 越高越好（如完播率、收藏率）：≥标准线达标
  if (v == null || isNaN(v) || !line) return 'n';
  return v >= line ? 'g' : v >= line * 0.8 ? 'm' : 'b';
}
function bandLo(v, line) { // 越低越好（如 2 秒跳出率）：≤标准线达标
  if (v == null || isNaN(v) || !line) return 'n';
  return v <= line ? 'g' : v <= line * 1.25 ? 'm' : 'b';
}
// 分档 → Element Plus el-tag 的 type
function tagType(b) { return b === 'g' ? 'success' : b === 'm' ? 'warning' : b === 'b' ? 'danger' : 'info'; }
// 一行「指标 vs 固定标准线」的展示数据：有标准线才判定，无标准线只列数值
function stdRow(label, v, line, higher, d = 2) {
  const b = line == null ? 'n' : (higher ? bandHi(v, line) : bandLo(v, line));
  return {
    label, name: label,
    vTxt: fmt(v, '%', d),
    lineTxt: line == null ? '无标准（仅参考）' : (higher ? '≥ ' : '≤ ') + fmt(line, '%', d),
    band: b,
    bandTxt: b === 'g' ? '达标' : b === 'm' ? '接近' : b === 'b' ? '未达' : '参考',
  };
}

// ---------- 2026 抖音流量规则（依据项目内《2026 抖音流量规则手册》）----------
// 只保留与「提高播放量」直接相关、报告实际会用到的阈值
const RULE = {
  finPass: 40,      // 整体完播晋级线：≥40% 才有机会进下一级流量池
  openPass: 40,     // 前 3 秒跳出率 >40% 可能被打入低流量池（本报告以「2 秒跳出率」近似，口径更严）
  cltHealthy: 5,    // 收藏率 ≥5%：有明显流量扶持
  cltPremium: 10,   // 收藏率 ≥10%：有机会进精品池 / 长效加热
  slowDays: 7,      // 7 天慢推流：考核期内数据波动属正常，首日差≠凉
  // 流量池递进（按播放量分档诊断 + 动作）
  pools: [
    { min: 0, max: 200, name: '初始池以下', diag: '疑似账号/违规问题，或选题与赛道不匹配、钩子无效', act: '自查账号与违规；直接换下一个选题，别反复改同一条。' },
    { min: 200, max: 500, name: '初始 / 冷启动池', diag: '卡在初始流量池：大概率前 3 秒流失严重 + 结尾无互动引导', act: '保留视频（别删），复盘钩子 / 封面标题，下条优化同款结构。' },
    { min: 500, max: 2000, name: '次级流量池', diag: '数据正常但不够爆发', act: '追热点或优化选题。' },
    { min: 2000, max: 10000, name: '更大推荐池', diag: '账号被认可', act: '规模化复制同类内容。' },
    { min: 10000, max: 100000, name: '爆款池', diag: '进入更大范围推荐', act: '持续输出，等爆款。' },
    { min: 100000, max: Infinity, name: '爆款池+', diag: '爆款出现', act: '立刻复盘为什么爆，快速复制核心变量。' },
  ],
};
function poolOf(play) { return RULE.pools.find((p) => play >= p.min && play < p.max) || RULE.pools[RULE.pools.length - 1]; }
function poolRange(p) { return p.max === Infinity ? p.min + '+' : p.min + '–' + p.max; }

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

const plays = works.map((w) => w.play).sort((a, b) => a - b);
const kpi = {
  n: works.length,
  playMed: Math.round(median(plays)),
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

// 达标条数：按固定标准线统计（替代旧的「账号自身中位」口径）
const finPassN = pickR('fin').filter((v) => v >= RULE.finPass).length;       // 整体完播 ≥40%
const bouPassN = pickR('bou').filter((v) => v <= RULE.openPass).length;      // 2 秒跳出 ≤40%
const healthyN = pickR('cltRate').filter((v) => v >= RULE.cltHealthy).length; // 收藏率 ≥5%
const premiumN = pickR('cltRate').filter((v) => v >= RULE.cltPremium).length; // 收藏率 ≥10%

// 最高播放作品「达标」的标准项 —— 它凭什么能拿到更多播放
const topPass = [];
if (top.cltRate != null && top.cltRate >= RULE.cltHealthy) topPass.push('收藏率');
if (top.fin != null && top.fin >= RULE.finPass) topPass.push('整体完播');
if (top.bou != null && top.bou <= RULE.openPass) topPass.push('前 3 秒跳出');

// ---------- 逐条表格数据 ----------
const maxPlay = Math.max(...works.map((w) => w.play), 1);
const rows = works.map((w, i) => ({
  i,
  date: w.d,
  unstable: w.hoursAgo != null && w.hoursAgo < 48,
  dur: w.dur,
  play: w.play,
  playPct: Math.max(4, Math.round((w.play / maxPlay) * 100)),
  cltRateTxt: fmt(w.cltRate, '%', 2), cltRateBand: bandHi(w.cltRate, RULE.cltHealthy),
  finTxt: fmt(w.fin, '%'), finBand: bandHi(w.fin, RULE.finPass),
  bouTxt: fmt(w.bou, '%'), bouBand: bandLo(w.bou, RULE.openPass),
  engTxt: fmt(w.eng, '%'), engBand: 'n',      // 无固定标准，仅展示
  fansTxt: fmt(w.fansRate, '%'), fansBand: 'n',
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

// ---------- 改进点：全部围绕「提高播放量」，按对播放的影响排序 ----------
// 播放量 = 算法给的曝光 × 留存 / 互动表现。要涨播放，按这个顺序修：
// 进池（账号健康）→ 留住（前 3 秒）→ 晋级（整体完播）→ 扩量信号（收藏）→ 增量口（搜索）→ 节奏
// 判定与排序都对照固定标准线；点赞 / 评论 / 分享 / 涨粉等无固定标准的指标不作结论
const cntOf = (k) => pickR(k).length;
// 未达标准线的占比(%)：既作改进点的排序依据，也直观反映缺口大小
const unmetRate = (k, passN) => (cntOf(k) ? Math.round(((cntOf(k) - passN) / cntOf(k)) * 100) : 0);
const lowPoolN = works.filter((w) => w.play < 500).length;   // 卡在初始池（<500 播放）的条数
const deadPoolN = works.filter((w) => w.play < 200).length;  // 连初始池都没进（<200 播放）的条数
const withTagN = works.filter((w) => /#/.test(w.t)).length;  // 带话题标签（利于搜索）的条数
const imps = [];

// ⓪ 进池：账号健康（仅当存在 <200 播放的作品时）
if (deadPoolN > 0) imps.push({
  prio: 100, score: 95,
  tag: '进池 · 账号健康',
  title: `先解决「进不了池」的作品（${deadPoolN} 条 < 200 播放）`,
  now: `${kpi.n} 条中有 <b class="b">${deadPoolN} 条播放 &lt; 200</b>，连初始池都没进。这通常不是内容问题，而是账号 / 违规 / 选题与赛道不匹配。`,
  goal: '先把这些作品的原因查清，再谈提升播放',
  todos: [
    '自查账号状态与违规记录（内容管理页的标记、系统通知），确认没有被限流。',
    '检查敏感词 / 绝对化用语 / 未标注的 AI 生成内容；改完重发或直接换选题。',
    '这类作品别反复改同一条，直接换下一个选题更省时间。',
  ],
});

// ① 留住：前 3 秒决定播放能不能从初始池放大（标准线：2 秒跳出 ≤40%）
imps.push({
  prio: 95,
  score: unmetRate('bou', bouPassN) + (worstBou.bou != null ? Math.max(0, worstBou.bou - RULE.openPass) / 2 : 0),
  tag: '前 3 秒 · 进池留存',
  title: '前 3 秒：决定播放能不能从初始池放大',
  now: `${kpi.n} 条中仅 <b class="b">${bouPassN} 条</b>的 2 秒跳出达标（≤${RULE.openPass}%）${worstBou.bou != null ? `；最高《${esc(worstBou.t.slice(0, 14))}》<b class="b">${fmt(worstBou.bou, '%')}</b>` : ''}；另有 <b class="b">${lowPoolN} 条</b>播放 &lt; 500（卡在初始池）。规则：前 3 秒跳出 >${RULE.openPass}% 会被判低质量、不再加推 —— 播放就停在小几百。`,
  goal: `2 秒跳出 → ≤ ${RULE.openPass}%（越接近 0，初始池晋级越快，播放越容易翻倍）`,
  todos: [
    '第 1 秒直接给结果 / 冲突 / 悬念，砍掉片头与铺垫 —— 这是播放能不能放大的第一道闸。',
    '大字幕把痛点或结论压在画面中央，静音也能看懂。',
    '拿一条旧作品换开头做 A/B，对比 2 秒跳出与 24 小时播放的变化。',
  ],
});

// ② 晋级：整体完播是进下一级流量池的门槛（标准线：≥40%）
imps.push({
  prio: 90,
  score: unmetRate('fin', finPassN) + (worstFin.fin != null ? Math.max(0, RULE.finPass - worstFin.fin) / 2 : 0),
  tag: '整体完播 · 晋级门槛',
  title: `整体完播：不过 ${RULE.finPass}% 就到不了下一级流量池`,
  now: `${kpi.n} 条中仅 <b class="b">${finPassN} 条</b>整体完播达标（≥${RULE.finPass}%）${worstFin.fin != null ? `；最低《${esc(worstFin.t.slice(0, 14))}》仅 <b class="b">${fmt(worstFin.fin, '%')}</b>` : ''}。完播卡在门槛以下，播放就被锁在几百到几千，进不了下一级流量池。`,
  goal: `整体完播 → ≥ ${RULE.finPass}%（达标条数越多，播放越容易晋级）`,
  todos: [
    '中段删掉与主信息无关的铺垫；结尾用一句话收束，别信息没给完就断。',
    '超过 20 秒的内容拆成系列，或砍到只保留一个核心信息点。',
    '每条只改一个变量（时长 / 钩子），看下一批作品的达标条数有没有增加。',
  ],
});

// ③ 扩量信号：收藏率（驱动慢推流 → 长尾播放；标准线：≥5% 有扶持、≥10% 进精品池）
imps.push({
  prio: 85, score: 70,
  tag: '收藏率 · 扩量信号',
  title: '收藏率：拿扩量信号，让播放有长尾',
  now: `${kpi.n} 条中收藏率达健康线（≥${RULE.cltHealthy}%）的仅 <b class="b">${healthyN} 条</b>、达精品线（≥${RULE.cltPremium}%）的 <b class="b">${premiumN} 条</b>。收藏是最关键的扩量信号，收藏高的作品会被系统持续加热（慢推流），播放能一路涨上去。`,
  goal: `收藏率 → 普遍 ≥ ${RULE.cltHealthy}%（≥ ${RULE.cltPremium}% 有机会进精品池、吃长效加热）`,
  todos: [
    '把内容做成「可存档回看」的干货：清单 / 步骤 / 避坑 / 攻略汇总。',
    '结尾提示收藏要落到具体价值（「这几个参数先收藏，下次照着做」），而不是干喊。',
    '提高教程 / 知识型选题占比，这类内容收藏率高，播放长尾更长。',
  ],
});

// ⑥ 增量口：搜索布局，吃推荐之外的增量播放
{
  imps.push({
    prio: 60, score: 45,
    tag: '搜索布局 · 增量口',
    title: '搜索关键词布局：吃推荐之外的增量播放',
    now: `${kpi.n} 条中有 <b>${withTagN} 条</b>带话题标签。搜索（看后搜）是 2026 最大的增量入口 —— 这部分播放不靠推荐，靠用户主动搜，等于给同一条作品叠加第二条播放来源。`,
    goal: '每条至少覆盖 1 个「用户会主动搜」的关键词（疑问式 / 对比式 / 场景式）',
    todos: [
      '标题前 10 字放核心关键词与利益点；话题标签贴合搜索词而非泛词。',
      '画面文字 + 口播同步出现关键词，强化平台对内容的「文本匹配」。',
      '给出结论后留一个「为什么 / 怎么做」的钩子，引导用户去搜（看后搜）。',
    ],
  });
}

// ⑦ 封面 / 标题（数据中心有点击率类数据时才列为改进点）—— 决定「曝光 → 播放」
{
  const c = (ins && ins.content) || {};
  const cover = c['封面点击率'], avgd = c['平均播放时长'], f5 = c['5秒完播率'];
  if (cover || avgd || f5) {
    imps.push({
      prio: 55, score: 8,
      tag: '封面·标题 · 点击率',
      title: '封面与标题：决定曝光能不能变成播放',
      now: `数据中心（周期内）：封面点击率 <b>${esc(cover || '-')}</b>，平均播放时长 <b>${esc(avgd || '-')}</b>${f5 ? `，5 秒完播率 <b>${esc(f5)}</b>` : ''}。同样的曝光，点击率越高播放越多。`,
      goal: '让封面点击率环比上升（在数据中心对比上一周期即可）',
      todos: [
        '封面主体（人脸 / 宝宝表情）占比 > 50%，配一句大字标题，避免信息过载。',
        '标题前 10 字露出关键词与利益点。',
        '同一支内容换封面 / 标题做 A/B，观察点击率与播放变化。',
      ],
    });
  }
}

// ⑧ 节奏：隔天 1 条，让每条吃到更多推荐，总播放更高
{
  const dts = works.map((w) => parseDate(w.publishedAt)).filter(Boolean).sort((a, b) => b - a);
  const gaps = [];
  for (let i = 1; i < dts.length; i++) gaps.push((dts[i - 1] - dts[i]) / 86400000);
  const gapMed = gaps.length ? median(gaps) : null;
  imps.push({
    prio: 40,
    score: smallSample ? 10 : 3,
    tag: '发布节奏',
    title: '隔天 1 条：让每条吃到更多推荐，总播放更高',
    now: `本次可分析公开作品 <b>${kpi.n} 条</b>${gapMed != null ? `，相邻两条发布间隔中位约 <b>${gapMed.toFixed(1)} 天</b>` : ''}${smallSample ? '；样本不足 20 条，个别爆款会明显影响结论' : ''}。每天硬更会互相抢推荐，单条播放被摊薄。`,
    goal: '隔天 1 条（每周 3–4 条），每条有两天吃慢推流，总播放更高',
    todos: [
      '隔天 1 条：不被上一条抢流量，单条与总播放都更高。',
      '新号避开晚 8 点（与大号抢流量），选午 12 点或晚 10 点（追粘性 / 收藏）。',
      '每条只改一个变量，便于归因：是哪一点把播放拉起来了。',
    ],
  });
}

// 排序：按对播放的影响（prio），同级再看与参考值的差距（score）
imps.sort((a, b) => (b.prio || 0) - (a.prio || 0) || b.score - a.score);
const activeImps = imps.filter((x) => x.score >= 1).map((it, i) => ({ ...it, priority: i + 1 }));
const okTags = imps.filter((x) => x.score < 1).map((x) => x.tag);

// ---------- 逐条作品的针对性分析（点击表格行弹窗查看）----------
// 口径：一切围绕「本条播放为什么上不去」——先判它卡在哪一池，再按「进池 → 留住 → 晋级 → 扩量 → 曝光」的顺序找原因
// 判定一律对照固定标准线（《2026 流量规则手册》）；点赞 / 评论 / 分享 / 涨粉等无固定标准的指标仅列数值、不下结论
const details = works.map((w) => {
  const diag = [], tips = [], keep = [];
  const short = w.secs != null && w.secs <= 15;
  const pool = poolOf(w.play);
  const lowPlay = w.play < 500; // 卡在初始池（固定标准线）
  const hiClt = w.cltRate != null && w.cltRate >= RULE.cltHealthy;
  const premiumClt = w.cltRate != null && w.cltRate >= RULE.cltPremium;

  // ① 先判流量池（按播放量分档）——本条播放卡在哪一池，对应动作
  const poolLevel = w.play < 500 ? 'b' : w.play < 2000 ? 'm' : 'g';
  diag.push({ level: poolLevel, text: `本条播放 ${w.play}，落在「${pool.name}」（${poolRange(pool)}）—— ${pool.diag}。对应动作：${pool.act}` });

  // ② 扩量信号 · 收藏率（标准线：≥5% 健康 / ≥10% 精品）
  if (premiumClt) diag.push({ level: 'g', text: `收藏率 ${fmt(w.cltRate, '%', 2)}，已过精品线 ${RULE.cltPremium}% —— 扩量信号极强，系统会持续加热，这条播放有长尾。` });
  else if (hiClt) diag.push({ level: 'g', text: `收藏率 ${fmt(w.cltRate, '%', 2)}，已过健康线 ${RULE.cltHealthy}% —— 扩量信号到位，系统会为这条追加曝光。` });
  else if (w.cltRate != null) diag.push({ level: 'b', text: `收藏率 ${fmt(w.cltRate, '%', 2)}，未达健康线 ${RULE.cltHealthy}% —— 收藏低＝扩量信号弱，系统不会追加曝光，播放容易停在当前池。` });

  // ③ 留住（前 3 秒）+ 晋级（整体完播）：对照固定标准线
  if (w.bou != null) {
    if (w.bou > RULE.openPass) diag.push({ level: 'b', text: `前 3 秒跳出 ${fmt(w.bou, '%')}（以 2 秒跳出近似），超过安全线 ${RULE.openPass}% —— 开头没留住人，初始池就大量流失，播放放不大。` });
    else diag.push({ level: 'g', text: `2 秒跳出 ${fmt(w.bou, '%')}，在安全线 ${RULE.openPass}% 以内 —— 开头留得住人，利于播放从初始池放大。` });
  }
  if (w.fin != null) {
    if (w.fin < RULE.finPass) diag.push({ level: 'b', text: `整体完播 ${fmt(w.fin, '%')}，未过晋级线 ${RULE.finPass}% —— 跨不过这道门槛，播放进不了下一级流量池。` });
    else diag.push({ level: 'g', text: `整体完播 ${fmt(w.fin, '%')}，已过晋级线 ${RULE.finPass}% —— 这条能进下一级流量池。` });
  }

  // ④ 其余指标无固定标准线，仅列数值供参考，不下结论
  diag.push({ level: 'n', text: `其余指标（综合互动率 ${fmt(w.eng, '%')}、涨粉率 ${fmt(w.fansRate, '%', 2)}、点赞率 ${fmt(w.likeRate, '%', 2)}、评论率 ${fmt(w.cmtRate, '%', 2)}、分享率 ${fmt(w.shrRate, '%', 2)}）暂无固定标准线，仅作参考。` });

  // ---- 本条案例化：把标准线换算成这条作品要补的绝对数 ----
  const needCnt = (goalPct) => (w.play > 0 ? Math.ceil((w.play * goalPct) / 100) : null);
  const gapTxt = (goalPct, have, unit = '') => {
    const t = needCnt(goalPct);
    return t == null ? '—（播放为 0，暂无法换算）' : `≈${t}${unit}（现有 ${have}，还差 ${Math.max(0, t - have)}${unit}）`;
  };

  // 值得保留 / 复制（都绑定本条实测值，说明它为什么能撑播放）
  if (premiumClt) keep.push(`收藏率 ${fmt(w.cltRate, '%', 2)}（藏 ${w.clt} 次）已进精品线 ≥${RULE.cltPremium}% —— 扩量信号极强，这条会被持续加权，建议置顶主页吃长效加热，播放长尾更久。`);
  else if (hiClt) keep.push(`收藏率 ${fmt(w.cltRate, '%', 2)}（藏 ${w.clt} 次）已过健康线 ≥${RULE.cltHealthy}% —— 扩量信号到位，复制这类「可存档」选题。`);
  if (w.fin != null && w.fin >= RULE.finPass) keep.push(`整体完播 ${fmt(w.fin, '%')} 已过晋级线 ${RULE.finPass}% —— 这条的节奏 / 时长能跨过门槛，可当模板持续拿播放。`);
  if (w.bou != null && w.bou <= RULE.openPass) keep.push(`2 秒跳出 ${fmt(w.bou, '%')} 在安全线 ≤${RULE.openPass}% 内 —— 开头钩子写得好，能帮播放从初始池放大，值得复用。`);

  // 针对性改进点（按「对播放的影响」排；每条都绑定本条实测值 + 量化到「这条」要补多少）
  // ① 收藏率（扩量信号）
  if (!hiClt) {
    tips.push(`【收藏率 · 扩量信号】本条收藏率 ${fmt(w.cltRate, '%', 2)}（藏 ${w.clt} / 播 ${w.play}）未达健康线 ${RULE.cltHealthy}% → 收藏低，系统不会为这条追加曝光、播放容易停在当前池。按本条播放量，收藏要达到 ${gapTxt(RULE.cltHealthy, w.clt, ' 次')} 才算达标。做法：把本条里可复用的信息（步骤 / 清单 / 参数 / 避坑）讲透，结尾把「收藏」落到具体价值（如「这几个参数先收藏，下次照着做」）。`);
  }
  // ② 前 3 秒（留住）
  if (w.bou != null && w.bou > RULE.openPass) {
    const cut = Math.ceil(w.bou - RULE.openPass) + 1;
    tips.push(`【前 3 秒 · 留住】本条 2 秒跳出 ${fmt(w.bou, '%')}，高于安全线 ${RULE.openPass}% → 开头就在丢人，播放放不大；至少再压 ${cut} 个百分点。做法：把本条最抓人的一帧（结果 / 冲突 / 悬念）剪到第 1 秒，配大字幕让静音也能看懂，去掉片头铺垫。`);
  }
  // ③ 整体完播（晋级门槛）
  if (w.fin != null && w.fin < RULE.finPass) {
    const gapFin = (RULE.finPass - w.fin).toFixed(1);
    tips.push(short
      ? `【整体完播 · 晋级门槛】本条完播 ${fmt(w.fin, '%')}，距晋级线 ${RULE.finPass}% 差 ${gapFin} 点；时长已 ${w.dur}（≤15 秒）→ 短板在信息密度：删掉与主信息无关的铺垫，让每一秒都在推进，结尾用一句话收住。`
      : `【整体完播 · 晋级门槛】本条完播 ${fmt(w.fin, '%')}，距晋级线 ${RULE.finPass}% 差 ${gapFin} 点；时长 ${w.dur}（>15 秒）拖后腿 → 砍到 ≤15 秒，或把本条拆成系列，只保留一个核心信息点。`);
  }
  // ④ 曝光（卡在初始池，多半卡在封面 / 标题 / 搜索）
  if (lowPlay) {
    tips.push(`【封面 · 标题 · 搜索 · 曝光】本条播放 ${w.play}，卡在初始池（&lt;500，固定标准线）→ 大概率卡在「点不点」这一层：封面主体更聚焦（本条主题「${esc(w.t.slice(0, 16))}…」），标题前 10 字放核心关键词与利益点，兼顾「看后搜」这条增量口。`);
  }
  if (!tips.length) tips.push('【保持】本条的关键信号（前 3 秒 / 完播 / 收藏率）均已达标准线：保持这个形态，下一条只改一个变量做对照验证。');

  return {
    title: w.t,
    meta: `${w.d} · 时长 ${w.dur} · 流量池 ${pool.name}（${poolRange(pool)}）${w.hoursAgo != null ? ` · 发布约 ${Math.max(1, Math.round(w.hoursAgo))} 小时前` : ''}`,
    chips: [{ k: '播放', v: w.play }, { k: '赞', v: w.like }, { k: '评', v: w.cmt }, { k: '藏', v: w.clt }, { k: '转', v: w.shr }, { k: '吸粉', v: w.fans }],
    rows: [
      stdRow('收藏率', w.cltRate, RULE.cltHealthy, true),
      stdRow('整体完播', w.fin, RULE.finPass, true, 1),
      stdRow('2 秒跳出', w.bou, RULE.openPass, false),
      stdRow('综合互动率', w.eng, null, true, 2),
      stdRow('涨粉率', w.fansRate, null, true, 2),
      stdRow('点赞率', w.likeRate, null, true),
      stdRow('评论率', w.cmtRate, null, true),
      stdRow('分享率', w.shrRate, null, true),
    ],
    unstable: w.hoursAgo != null && w.hoursAgo < 48,
    focus: tips[0],
    diag, tips, keep,
  };
});

// ---------- 汇总数据（注入页面给 Vue 渲染）----------
// 口径：只回答一个问题 —— 播放量为什么上不去、怎么才能涨上去
const medPool = poolOf(kpi.playMed);

const summary = [
  `播放盘面：播放中位 <span class="hl">${kpi.playMed}</span>（最高 ${top.play}，约 ${ratio} 倍），落在 <span class="b">${medPool.name}（${poolRange(medPool)}）</span> —— ${medPool.diag}。提升播放的目标，就是把中位整体推进到更高的池。`,
  `第一步 · 能否进池：${kpi.n} 条中 <span class="b">${lowPoolN} 条播放 &lt; 500</span>（其中 ${deadPoolN} 条 &lt; 200），卡在初始池及以下。这一步不过，后面所有优化都白做 —— 先排查账号健康与选题匹配。`,
  `第二步 · 能否留住与晋级（对照固定标准线）：2 秒跳出达标（≤${RULE.openPass}%）的仅 <span class="b">${bouPassN} / ${kpi.n} 条</span>${worstBou.bou != null ? `（最高《${esc(worstBou.t.slice(0, 14))}》${fmt(worstBou.bou, '%')}）` : ''}；整体完播达标（≥${RULE.finPass}%）的仅 <span class="b">${finPassN} / ${kpi.n} 条</span>。前 3 秒留不住人，播放从初始池就断了；完播不过线，播放进不了下一级池。`,
  `第三步 · 扩量信号：收藏率达标（≥${RULE.cltHealthy}%）<span class="b">${healthyN} / ${kpi.n} 条</span>、达精品线（≥${RULE.cltPremium}%）${premiumN} 条。收藏是系统决定「要不要继续给这条加热」的信号，偏弱则播放涨不动。`,
  `最高播放《${esc(top.t.slice(0, 14))}》${topPass.length ? `：<b class="g">${topPass.join('、')}</b>已达标准线 —— 这就是它能拿到更多播放（拿到扩量 / 晋级信号）的原因，优先复制` : '：各项率指标均未达标准线，播放高更像被推荐偶然放大，而非内容力驱动'}。`,
  `发布 48 小时内的作品数据仍在爬坡（慢推流），<b>首日差 ≠ 凉</b>，别急着删。`,
  ...(smallSample ? [`<span class="b">样本仅 ${kpi.n} 条，个别爆款会显著影响结论，建议随作品积累持续观察。</span>`] : []),
];

const kpis = [
  { label: '播放中位数', value: String(kpi.playMed), cls: '' },
  { label: '播放最高', value: String(top.play), cls: '' },
  { label: '卡在初始池(条)', value: String(lowPoolN), cls: lowPoolN > 0 ? 'b' : 'g' },
  { label: `2秒跳出达标(≤${RULE.openPass}%)`, value: `${bouPassN}/${kpi.n}`, cls: bouPassN > 0 ? 'g' : 'b' },
  { label: `完播达标(≥${RULE.finPass}%)`, value: `${finPassN}/${kpi.n}`, cls: finPassN > 0 ? 'g' : 'b' },
];

const problems = [
  {
    title: '问题一 · 进不了池（连初始池都没进）',
    lines: [
      `${kpi.n} 条中有 <b class="b">${deadPoolN} 条播放 &lt; 200</b>、<b class="b">${lowPoolN} 条 &lt; 500</b>，卡在初始池及以下。`,
      '播放只有几百，通常不是内容问题，而是账号 / 违规 / 选题与赛道不匹配。先排查这一步再谈提升播放 —— 否则后面怎么优化都没用。',
    ],
  },
  {
    title: '问题二 · 留不住人（前 3 秒跳出）',
    lines: [
      `2 秒跳出达标（≤${RULE.openPass}%）仅 <b class="b">${bouPassN} / ${kpi.n} 条</b>${worstBou.bou != null ? `，最高《${esc(worstBou.t.slice(0, 14))}》<b class="b">${fmt(worstBou.bou, '%')}</b>` : ''}。`,
      '开头没钩住人，播放从初始池就被大量流失掐断 —— 这是播放量上不去的直接原因之一。',
    ],
  },
  {
    title: '问题三 · 晋不了级（整体完播不过线）',
    lines: [
      `整体完播达标（≥${RULE.finPass}%）仅 <b class="b">${finPassN} / ${kpi.n} 条</b>${worstFin.fin != null ? `，最低《${esc(worstFin.t.slice(0, 14))}》仅 <b class="b">${fmt(worstFin.fin, '%')}</b>` : ''}。`,
      `晋级线是 ${RULE.finPass}%：够不到，播放就进不了下一级流量池，只能停在当前池。`,
    ],
  },
  {
    title: '问题四 · 扩量信号弱（收藏率）',
    lines: [
      `收藏率达标（≥${RULE.cltHealthy}%）<b class="b">${healthyN} / ${kpi.n} 条</b>，达精品线（≥${RULE.cltPremium}%）${premiumN} 条。`,
      '收藏是系统决定「要不要持续给这条加热」的信号，弱了播放就涨不动 —— 这是播放缺少长尾的直接原因。',
    ],
  },
];

const topLabel = `最高播放《${top.t.slice(0, 12)}》`;
const topRows = [
  stdRow('收藏率', top.cltRate, RULE.cltHealthy, true),
  stdRow('整体完播', top.fin, RULE.finPass, true, 1),
  stdRow('2 秒跳出', top.bou, RULE.openPass, false),
  stdRow('综合互动率', top.eng, null, true, 2),
  stdRow('涨粉率', top.fansRate, null, true, 2),
];
const topHint = topPass.length
  ? `它拿到更多播放的原因：<b>${topPass.join('、')}</b> 已达标准线 —— 这些正是算法继续给量（扩量信号 / 晋级）的依据。把这些要素（尤其是收藏率带来的「可存档」结构）做成模板，下一批作品更容易再拿到高播放。`
  : '它各项率指标均未达标准线，播放高更像来自推荐放大；下一支作品应先把前 3 秒与收藏率补到标准线，让内容自己能撑起播放。';

const actions = [
  `<b>先查进池（账号健康）。</b>把 ${lowPoolN} 条播放 &lt; 500（其中 ${deadPoolN} 条 &lt; 200）的作品原因查清：账号状态、违规记录、敏感词 / 未标注的 AI 内容；这类别反复改同一条，直接换选题。`,
  `<b>把前 3 秒跳出压到 ${RULE.openPass}% 以下（留住）。</b>第 1 秒给结果 / 冲突 / 悬念，最抓人的一帧剪到开头，配大字幕让静音也能看懂 —— 这是播放能从初始池放大的第一道闸。`,
  `<b>整体完播冲过 ${RULE.finPass}%（晋级）。</b>超过 20 秒的内容拆系列或砍中段，只保留一个核心信息点，让播放能跨进下一级流量池。`,
  `<b>做收藏率（扩量信号）。</b>把可复用信息做成「清单 / 步骤 / 参数 / 避坑」，结尾引导收藏落到具体价值（「先收藏，下次照着做」）。目标收藏率 ≥ ${RULE.cltHealthy}%（≥ ${RULE.cltPremium}% 进精品池）。`,
  `<b>标题 / 话题布局搜索词 + 隔天 1 条（增量口 · 节奏）。</b>标题前 10 字放核心关键词与利益点，吃「看后搜」这条增量播放；隔天 1 条优于每天硬更，发布后 1 小时在线接评论。`,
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
    <p class="hint">本报告只围绕一件事：<b>怎么把播放量做上去</b>。增长模型＝算法给的曝光 × 留存 / 互动表现，修的顺序是「进池 → 留住 → 晋级 → 扩量 → 曝光」。口径：所有结论均基于「率」（互动数 ÷ 播放量），判定一律对照<b>固定标准线</b>（来自《2026 流量规则手册》：整体完播 ≥40%、2 秒跳出 ≤40%、收藏率 ≥5%）（绿=达标，橙=接近，红=未达；无标准线的指标仅展示数值、不下结论）；⏳ 表示发布不足 48 小时、数据仍在爬坡。</p>

    <el-card shadow="never" class="sec">
      <template #header><b>总结结论</b></template>
      <ol class="lead-list"><li v-for="(s, i) in report.summary" :key="i" v-html="s"></li></ol>
    </el-card>

    <h2>改进点（按对播放的影响排序 · 每条只改一个变量）</h2>
    <p class="hint">排序依据：<b>该问题对播放量的影响大小</b>（进池 &gt; 留住 &gt; 晋级 &gt; 扩量 &gt; 曝光 / 节奏）叠加「距离标准线的差距」——越影响播放、差距越大越靠前。判定基准＝《2026 流量规则手册》的固定标准线；每项都给了「现状 → 目标 → 做法」，可直接照做并回看播放变化。</p>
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
    <p class="hint">点击任意一行（或点末列「查看详情」），查看该条的分析：先判它<b>播放卡在哪一池</b>，再按「进池 → 留住 → 晋级 → 扩量 → 曝光」的顺序找出播放上不去的原因，并给出针对性改进点。</p>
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
      <el-table-column label="收藏率" width="88" align="center">
        <template #default="s"><el-tag :type="tagType(s.row.cltRateBand)" size="small">{{ s.row.cltRateTxt }}</el-tag></template>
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
        <h4>关键指标 vs 固定标准线</h4>
        <el-table :data="active.rows" size="small" border>
          <el-table-column prop="label" label="指标" width="110"></el-table-column>
          <el-table-column label="本条"><template #default="s"><b>{{ s.row.vTxt }}</b></template></el-table-column>
          <el-table-column prop="lineTxt" label="标准线"></el-table-column>
          <el-table-column label="判定" width="110">
            <template #default="s"><el-tag :type="tagType(s.row.band)" size="small">{{ s.row.bandTxt }}</el-tag></template>
          </el-table-column>
        </el-table>
        <el-alert v-if="active.unstable" class="mt" type="warning" :closable="false" show-icon title="⏳ 发布不足 48 小时，数据仍在爬坡，结论仅供参考。"></el-alert>
        <h4>针对性诊断</h4>
        <ul class="m-list"><li v-for="(d, i) in active.diag" :key="i" :class="d.level">{{ d.text }}</li></ul>
        <h4>这条怎么改（改进点 · 按对播放的影响排序）</h4>
        <el-alert v-if="active.focus" class="mt" type="error" :closable="false" show-icon title="本条最该改的一件事（最影响本条播放）">
          <template #default><span v-html="active.focus"></span></template>
        </el-alert>
        <template v-if="active.tips.length > 1">
          <h4>其余改进点（按对播放的影响）</h4>
          <ol class="m-list"><li v-for="(t, i) in active.tips.slice(1)" :key="i">{{ t }}</li></ol>
        </template>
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
      <el-table-column prop="lineTxt" label="标准线"></el-table-column>
      <el-table-column prop="bandTxt" label="判定" width="120"></el-table-column>
    </el-table>
    <p class="hint" v-html="report.topHint"></p>

    <h2>行动清单（每条只改一个变量）</h2>
    <el-card shadow="never"><ol class="actions"><li v-for="(a, i) in report.actions" :key="i" v-html="a"></li></ol></el-card>

    <div class="foot">数据来源：抖音创作者中心 · 内容管理列表｜指标为抓取快照，作品仍在上量时数值会变动；判定基准为《2026 流量规则手册》固定标准线（运营圈总结口径，非抖音官方公布数值）；点赞 / 评论 / 分享 / 涨粉等无固定标准的指标仅展示数值</div>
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
