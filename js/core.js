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
const diaName = (d, grade = '') => (d ? `${grade || 'Φ'}${d}` : '');

// ---------- 读料单文字 ----------
const DIAMETERS = [4, 5, 6, 6.5, 7, 8, 9, 10, 12, 14, 15, 16, 18, 20, 22, 25, 28, 30, 32, 36, 40, 50];
const PHI = 'ΦφϕØø⌀∅фФ';
const UNIT = /^[([]?(mm|m|毫米|米|根|支)[)\]]?$/i;
const COLUMNS = [['dia', /直径|规格|型号/], ['len', /长度|下料长|尺寸|^长/], ['qty', /根数|数量|支数|件数/]];

/** 一行拆成几格。有 Tab 就是表格复制来的，空格子要留着。 */
function cells(line) {
  let t = line.normalize('NFKC').replace(/[\u200b\ufeff]/g, '');
  if (t.includes('\t')) {
    return { table: true, list: t.split('\t').map((c) => c.trim().replace(/(\d),(?=\d{3}(\D|$))/g, '$1')) };
  }
  t = t.replace(new RegExp(`([${PHI}]|直径)[\\s:]+(?=\\d)`, 'g'), '$1')
    .replace(/^\s*([A-Ha-h])\s+(?=\d)/, '$1')
    .replace(/(\d)\s+(mm|毫米|米|m|根|支)(?=[\s,、;|]|$)/gi, '$1$2')
    .replace(/(\d(?:mm|毫米|米|m)?)\s*[×xX*✕]\s*(?=\d)/g, '$1 ');
  const split = (x) => x.split(/[\s,、;|]+/).filter(Boolean);
  let list = split(t);
  // 「25 11,250 12」里的逗号是千位分隔
  if (list.length > 3 && /\s/.test(t.trim())) {
    const joined = split(t.replace(/(^|\s)(\d{1,3}(?:,\d{3})+)(?=\s|$)/g, (m) => m.replace(/,/g, '')));
    if (joined.length === 3) list = joined;
  }
  return { table: false, list };
}
const GRADES = { HPB300: 'A', HRB335: 'B', HRB400: 'C', HRB500: 'D' };
/** 「A16」「Φ25」「HRB400Φ25」→ { dia, grade }；没写级别时 grade 是空的。 */
function parseDia(text) {
  const m = new RegExp(`^(HRBF?\\d{3}E?|HPB\\d{3})?(?:直径|[${PHI}]|([A-H]))?:?(\\d+(?:\\.\\d+)?)(?:mm|毫米)?$`, 'i').exec(text);
  if (!m) return null;
  const name = (m[1] || '').toUpperCase().replace(/^HRBF/, 'HRB').replace(/E$/, '');
  return { dia: Number(m[3]), grade: (m[2] || '').toUpperCase() || GRADES[name] || '' };
}

/**
 * 读整张料单，每行「直径 长度 根数」。
 * errors 要改了才能算；notes 只是提醒。line 从 1 数起，空行也算一行。
 */
function readList(text, stocks) {
  const max = Math.max(0, ...stocks), errors = [], notes = [], items = [];
  let cols = null, inMeters = false, last = null;
  String(text ?? '').split(/\r\n|\r|\n/).forEach((raw, k) => {
    const line = k + 1, fail = (msg) => errors.push({ line, text: msg });
    if (!raw.trim()) return;
    let { table, list } = cells(raw);
    if (!list.some(Boolean)) return;
    // 表头：认出各列的顺序
    if (!list.some((c) => /^\d/.test(c)) && COLUMNS.some(([, re]) => re.test(raw))) {
      if (!table) list = list.filter((c) => !UNIT.test(c));
      const found = {};
      for (const [key, re] of COLUMNS) { const i = list.findIndex((c) => re.test(c)); if (i >= 0) found[key] = i; }
      if (found.len === undefined || found.qty === undefined) return fail('表头里要有"长度"和"根数"两列');
      cols = found;
      inMeters = /[(\[\s/](m|米)[)\]]?$/i.test(list[found.len]);
      return;
    }
    if (/^(合计|总计|小计|共计)/.test(list.find(Boolean))) { notes.push({ line, text: '是合计，没有算进去' }); return; }

    let dia, len, qty;
    const place = cols && (table || list.length === Object.keys(cols).length) ? cols : null;
    if (place) {
      dia = place.dia === undefined ? undefined : list[place.dia] || '';
      len = list[place.len] || ''; qty = list[place.qty] || '';
    } else {
      while (list.length && !list[list.length - 1]) list.pop();
      while (list.length > 3 && !/\d/.test(list[list.length - 1])) list.pop(); // 行尾的备注
      if (list.length > 3) return fail(`有 ${list.length} 项，应该只有直径、长度、根数 3 项`);
      if (list.length === 3) [dia, len, qty] = list;
      else if (list.length === 2) {
        // 只有两项：第一项像长度就当没写直径，像直径就是漏了根数
        const first = parseLength(list[0]);
        if (first !== null && first >= 100) [len, qty] = list;
        else return fail('只有 2 项，应该是直径、长度、根数');
      } else return fail('只有 1 项，应该是直径、长度、根数');
    }

    let d = 0, grade = '';
    if (dia === '') { // 表格里合并的单元格，复制出来下面几行是空的
      if (!last) return fail('没写直径');
      ({ dia: d, grade } = last);
      notes.push({ line, text: `没写直径，按上面的 ${diaName(d, grade)} 算` });
    } else if (dia !== undefined) {
      const got = parseDia(dia);
      if (!got) return fail(`直径"${dia}"看不懂`);
      ({ dia: d, grade } = got);
      if (!DIAMETERS.includes(d)) return fail(`没有 Φ${d} 这种直径，顺序应该是直径、长度、根数`);
      last = got;
    }
    if (!len) return fail('没写长度');
    const plain = /^\d+(\.\d+)?$/.test(len);
    const mm = parseLength(inMeters && plain ? `${len}m` : len);
    if (mm === null) return fail(`长度"${len}"看不懂`);
    if (!qty) return fail('没写根数');
    const n = parseQty(qty.replace(/^[×xX*]/, '').replace(/(根|支|件)$/, '').replace(/\.0+$/, ''));
    if (n === null) return fail(`根数"${qty}"不对，要填 1 到 99999 的整数`);
    if (max && mm > max) {
      return fail(`${num(mm)} mm 超过 ${meters(max)}，不能直接截，${max < 12000 && mm <= 12000 ? '请改用 12 米原料，或搭接、焊接' : '需要搭接或焊接'}`);
    }
    if (mm < 100) notes.push({ line, text: `长度只有 ${num(mm)} mm，按米填请写成 ${num(mm)}.0`, warn: true });
    else if (plain && mm !== Number(len)) notes.push({ line, text: `${len} 按米算，= ${num(mm)} mm` });
    items.push({ line, dia: d, grade, length: mm, qty: n });
  });
  // 有的行写了直径、有的没写，多半是漏了
  if (items.some((i) => i.dia)) for (const i of items) if (!i.dia) errors.push({ line: i.line, text: '没写直径' });
  errors.sort((a, b) => a.line - b.line);
  const groups = new Map();
  for (const i of items) {
    const key = i.grade + i.dia; // 级别不同的分开算
    if (!groups.has(key)) groups.set(key, { dia: i.dia, grade: i.grade, pieces: [] });
    groups.get(key).pieces.push({ length: i.length, qty: i.qty });
  }
  return {
    errors, notes, count: items.reduce((t, i) => t + i.qty, 0),
    groups: [...groups.values()].sort((a, b) => b.dia - a.dia || (a.grade < b.grade ? -1 : 1)),
  };
}

const stockWords = (text) => String(text ?? '').normalize('NFKC').replace(/(\d)\s+(?=(?:mm|毫米|m|米)(?:[\s,、;+]|$))/gi, '$1').split(/[\s,、;+]+/).filter(Boolean);
/** 没写单位又大于等于 100 的，一定是毫米：钢筋没有 100 米长的 */
const isMm = (s) => /^\d+(\.\d*)?$/.test(s) && Number(s) >= 100;
/** 自己填的定尺，单位是米，几种用空格、逗号、顿号隔开。返回毫米，看不懂返回 null。 */
function parseStocks(text) {
  const list = stockWords(text).map((s) => parseLength(isMm(s) || /[m米]$/i.test(s) ? s : `${s}m`));
  return list.length && list.every((v) => v !== null && v >= 1000 && v <= 100000) ? [...new Set(list)].sort((a, b) => a - b) : null;
}

/** 哪些数是按毫米理解的：「9000 → 9 米」 */
const stockNotes = (text) => stockWords(text).filter(isMm).map((s) => `${s} → ${meters(Number(s))}`);
/** 旧版存的是毫米，换成米来显示 */
const stocksToMeters = (text) => String(text ?? '').replace(/\d+(?:\.\d+)?(?![\d.]|\s*(?:mm|毫米|m|米))/gi, (s) => (isMm(s) ? num(Number(s) / 1000, 4) : s));

const barsText = (r) => r.bars.filter((b) => b.count).map((b) => `${meters(b.stock)} × ${b.count} 根`).join('，');
/** 只有证明过没有更省的，才说「最省」。 */
function verdict(r) {
  if (r.optimal) return '最省：已证明没有总长更短的截法';
  const gap = r.totalStock - r.lowerBound;
  return `接近最优：比理论下限多 ${metersSum(gap)}（${(gap / r.lowerBound * 100).toFixed(2)}%）`;
}

/** 打印用：相同的段写成「980 × 6」，免得工人数错。 */
function cutsText(cuts) {
  const out = [];
  for (const c of cuts) {
    const last = out[out.length - 1];
    if (last && last.c === c) last.n++; else out.push({ c, n: 1 });
  }
  return out.map(({ c, n }) => (n > 1 ? `${num(c)} × ${n}` : num(c))).join(' + ');
}

function planText(results, opt) {
  const out = ['【钢筋下料方案】'];
  for (const { dia, grade, result: r } of results) {
    if (results.length > 1 || dia) out.push('', `■ ${diaName(dia, grade) || '未分直径'}`);
    out.push(`共 ${r.totalBars} 根：${barsText(r)}`);
    r.patterns.forEach((p, i) => out.push(
      `${i + 1}. ${meters(p.stock)} × ${p.count} 根：${p.cuts.map((c) => num(c)).join(' + ')}，余 ${num(p.remnant)}${p.reusable ? '（可用）' : ''}`));
    out.push(`原材 ${metersSum(r.totalStock)}，需要 ${metersSum(r.required)}，损耗 ${metersSum(r.waste)}，利用率 ${percent(r.utilization)}`);
    if (r.reusable) out.push(`损耗里有 ${metersSum(r.reusable)} 是可用余料`);
    out.push(verdict(r));
  }
  out.push('', `单位 mm${opt.kerf ? `，锯缝 ${num(opt.kerf)}` : ''}`);
  return out.join('\n');
}

const api = { DIAMETERS, parseDia, parseLength, parseKerf, parseQty, readList, parseStocks, stockNotes, stocksToMeters, cutsText, planText, barsText, verdict, meters, metersSum, percent, num, diaName };
root.RebarCore = api;
if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);
