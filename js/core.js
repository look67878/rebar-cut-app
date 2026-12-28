// 不碰界面的部分：读懂输入、分直径、生成文字方案
(function (root) {
'use strict';

const half = (s) => String(s ?? '').replace(/[０-９．]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
  .replace(/[。，,]/g, '.').replace(/\s/g, '').toLowerCase();

/** 长度 → 毫米（精确到 0.1）。带小数点且小于 100 的当作米。读不懂返回 null。 */
function parseLength(text) {
  const m = /^(\d+(\.\d*)?|\.\d+)(mm|毫米|m|米)?$/.exec(half(text));
  if (!m) return null;
  const v = Number(m[1]), unit = m[3];
  const meters = unit ? unit === 'm' || unit === '米' : m[1].includes('.') && v < 100;
  const mm = Math.round(v * (meters ? 1000 : 1) * 10) / 10;
  return mm > 0 && mm <= 1e6 ? mm : null;
}
/** 锯口：始终是毫米，空着当 0。 */
function parseKerf(text) {
  const s = half(text).replace(/(mm|毫米)$/, '');
  if (!s) return 0;
  const v = Number(s);
  return v >= 0 && v <= 100 ? Math.round(v * 10) / 10 : null;
}
function parseQty(text) {
  const s = half(text);
  return /^\d{1,5}$/.test(s) && Number(s) > 0 ? Number(s) : null;
}

const num = (v, d = 1) => String(Number(v.toFixed(d)));
const meters = (mm) => `${num(mm / 1000, 4)} 米`;
/** 合计用，保留到厘米以下一位 */
const metersSum = (mm) => `${num(mm / 1000, 3)} 米`;
const percent = (v) => `${(Math.floor(v * 10000) / 100).toFixed(2)}%`;
const diaName = (d) => (d ? `Φ${d}` : '');

/**
 * 检查料单。rows: {len, qty, dia}（文字）。
 * 返回每行的提示，以及按直径分好的 groups。
 */
function readRows(rows, stocks) {
  const max = Math.max(0, ...stocks), groups = new Map(), notes = [];
  let bad = 0, count = 0;
  for (const r of rows) {
    const noLen = !half(r.len), noQty = !half(r.qty);
    const mm = parseLength(r.len), qty = parseQty(r.qty);
    let text = '', error = false, warn = false;
    if (!noLen && mm === null) { text = '长度看不懂，请填毫米（2350）或米（2.35）'; error = true; }
    else if (mm !== null && max && mm > max) {
      text = `${num(mm)} mm 超过最长的定尺 ${meters(max)}，不能直接截，需要搭接或焊接`; error = true;
    } else if (!noQty && qty === null) { text = '根数请填 1 到 99999 的整数'; error = true; }
    else if (noLen !== noQty) { text = noLen ? '还没填长度' : `= ${num(mm)} mm，还没填根数`; error = true; }
    else if (mm !== null) {
      text = `= ${num(mm)} mm（${meters(mm)}）`;
      if (mm < 100) { text += '，很短，按米填请写成 3.0'; warn = true; }
    }
    if (error) bad++;
    else if (mm !== null) {
      count += qty;
      if (!groups.has(r.dia)) groups.set(r.dia, []);
      groups.get(r.dia).push({ length: mm, qty });
    }
    notes.push({ text, error, warn });
  }
  const list = [...groups].map(([dia, pieces]) => ({ dia, pieces })).sort((a, b) => (a.dia || 0) - (b.dia || 0));
  return { notes, bad, count, groups: list };
}

const barsText = (r) => r.bars.filter((b) => b.count).map((b) => `${meters(b.stock)} × ${b.count} 根`).join('，');
/** 只有证明过没有更省的，才说「最省」。 */
function verdict(r) {
  if (r.optimal) return '最省：已证明没有总长更短的截法';
  const gap = r.totalStock - r.lowerBound;
  return `接近最优：比理论下限多 ${metersSum(gap)}（${(gap / r.lowerBound * 100).toFixed(2)}%）`;
}

function planText(results, opt) {
  const out = ['【钢筋下料方案】'];
  for (const { dia, result: r } of results) {
    if (results.length > 1 || dia) out.push('', `■ ${diaName(dia) || '未填直径'}`);
    out.push(`共 ${r.totalBars} 根：${barsText(r)}`);
    r.patterns.forEach((p, i) => out.push(
      `${i + 1}. ${meters(p.stock)} × ${p.count} 根：${p.cuts.map((c) => num(c)).join(' + ')}，余 ${num(p.remnant)}${p.reusable ? '（可用）' : ''}`));
    out.push(`原材 ${metersSum(r.totalStock)}，需要 ${metersSum(r.required)}，损耗 ${metersSum(r.waste)}，利用率 ${percent(r.utilization)}`);
    if (r.reusable) out.push(`损耗里有 ${metersSum(r.reusable)} 是可用余料`);
    out.push(verdict(r));
  }
  out.push('', `单位 mm${opt.kerf ? `，锯口 ${num(opt.kerf)}` : ''}`);
  return out.join('\n');
}

const api = { parseLength, parseKerf, parseQty, readRows, planText, barsText, verdict, meters, metersSum, percent, num, diaName };
root.RebarCore = api;
if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);
