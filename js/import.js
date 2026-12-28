// 读「钢筋配料表」（钢筋翻样软件导出的 xls/xlsx）。不碰界面；表格先由 vendor/xlsx 读成二维数组。
(function (root) {
'use strict';
const C = root.RebarCore || require('./core.js');

// 每个弯要减多少，单位是直径的倍数（施工手册常用表）
const BEND = { 30: 0.35, 45: 0.5, 60: 0.85, 90: 2, 135: 2.5, 180: 3.25 };
const BEND_V1 = { 30: 0.3, 60: 1 }; // 第一版的默认值

/** 手机上存的设置 → 现在用的。改过的值保留；第一版存下的旧默认值不算改过，换成新的。 */
function loadBend(old) {
  const bend = { ...BEND }, saved = (old && old.bend) || {};
  for (const a of Object.keys(BEND)) {
    const v = saved[a];
    if (typeof v !== 'number' || !(v >= 0 && v <= 10)) continue;
    if (!old.v && v === BEND_V1[a]) continue;
    bend[a] = v;
  }
  // 第三版起默认不扣；以前存的「扣」只是旧默认值
  return { v: 3, asTable: !old || !(old.v >= 3) || old.asTable !== false, bend };
}
const SITE_HOOK = 80; // 现场手写单上的勾长
const MIN_HOOK = 75; // 规范里弯钩平直段取 10d 和 75 mm 的较大值，翻样软件也这样算

// ---------- 文字 ----------
const CP1252 = '€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8dŽ\x8f\x90‘’“”•–—˜™š›œ\x9džŸ';
/** 中文有时是 GBK 字节被当成西文读出来的（¿ðµ×），认得出就还原。 */
function fixText(v) {
  const s = v === null || v === undefined ? '' : String(v);
  if (!/[\x80-\xff]/.test(s)) return s;
  const bytes = [];
  for (const ch of s) {
    const c = ch.codePointAt(0), k = CP1252.indexOf(ch);
    if (c <= 0xff) bytes.push(c); else if (k >= 0) bytes.push(0x80 + k); else return s;
  }
  try {
    const t = new TextDecoder('gbk', { fatal: true }).decode(new Uint8Array(bytes));
    return /[\u4e00-\u9fff]/.test(t) ? t : s;
  } catch { return s; }
}
const clean = (v) => fixText(v).replace(/\r/g, '').trim();
const tight = (v) => clean(v).normalize('NFKC').replace(/\s/g, '');

// ---------- 边角结构 ----------
/** 「150,90;4500,90;150,0」→ 各段长度和弯角。看不懂返回 { bad }，有 L1 这种占位返回 { placeholder }。 */
function parseEdges(text) {
  let s = tight(text).replace(/;+$/, '');
  if (!s) return { empty: true };
  let code = '';
  s = s.replace(/&([A-Za-z]+)$/, (_, c) => { code = c.toUpperCase(); return ''; });
  const segs = [];
  let placeholder = false;
  for (const part of s.split(';')) {
    const m = /^([^,]+),([^,]+)$/.exec(part);
    if (!m) return { bad: true };
    const seg = { len: 0, nd: 0, times: 1, angle: 0, plus: false, joint: '' };
    let k;
    if ((k = /^(\d+(?:\.\d+)?)(?:\*(\d+))?$/.exec(m[1]))) { seg.len = Number(k[1]); seg.times = Number(k[2] || 1); }
    else if ((k = /^(\d+(?:\.\d+)?)d$/i.exec(m[1]))) seg.nd = Number(k[1]);
    else if (/^[a-z]+\d*$/i.test(m[1])) placeholder = true;
    else return { bad: true };
    if ((k = /^-?(\d+(?:\.\d+)?)(\+?)$/.exec(m[2]))) {
      seg.angle = Number(k[1]); seg.sign = m[2][0] === '-' ? -1 : 1; seg.plus = !!k[2];
      if (seg.angle > 180) return { bad: true };
    } else if (/^(搭|焊|套|机)\D*\d*$/.test(m[2])) seg.joint = m[2];
    else return { bad: true };
    segs.push(seg);
  }
  return { segs, code, placeholder };
}

/** 一个弯减几倍直径。表里没有的角度按两边的数推算。 */
function bendFactor(angle, table) {
  if (table[angle] !== undefined) return table[angle];
  const pts = [[0, 0], ...Object.entries(table).map(([a, v]) => [Number(a), v])].sort((a, b) => a[0] - b[0]);
  const hi = pts.findIndex((p) => p[0] > angle);
  if (hi < 1) return pts[pts.length - 1][1];
  const [a0, v0] = pts[hi - 1], [a1, v1] = pts[hi];
  return v0 + (v1 - v0) * (angle - a0) / (a1 - a0);
}

function shapeText(piece, code, lens) {
  const sum = lens.map((l) => C.num(l)).join('+');
  if (!piece.bends.length) return `直条 ${sum}`;
  const count = new Map();
  for (const b of piece.bends) count.set(b.angle, (count.get(b.angle) || 0) + 1);
  const bends = [...count].map(([a, n]) => `${n} 个 ${a}° 弯`).join('、');
  const n = piece.bends.length;
  const name = code === 'C' ? '马镫' : code === 'L' ? '拉钩' : n === 1 ? 'L 形'
    : n === 2 ? (piece.bends[0].sign === piece.bends[1].sign ? '槽形' : 'Z 形') : '多弯';
  return `${name} ${sum}，${bends}`;
}

/** 一行 → 一种或几种料（搭接分段的行有几种）。 */
function readRow(cell) {
  const block = [], warn = [], info = [];
  const dia = C.parseDia(cell.dia.toUpperCase());
  if (!dia || !C.DIAMETERS.includes(dia.dia)) block.push(cell.dia ? `直径"${cell.dia}"看不懂` : '没写直径');
  const d = dia ? dia.dia : 0;

  // 根数
  const product = /^\d+(\*\d+)*$/.test(cell.each) ? cell.each.split('*').reduce((t, n) => t * n, 1) : null;
  let qty = /^\d+(\.0+)?$/.test(cell.total) ? Number(cell.total) : null;
  if (qty === null && cell.total) block.push(`总根数"${cell.total}"看不懂`);
  else if (qty === null && product) { qty = product; warn.push('总根数空着，按"根数*件数"算'); }
  else if (qty && product && qty !== product) warn.push(`总根数 ${qty} 和根数*件数 ${cell.each} 对不上，按总根数算`);
  if (!qty && !block.some((b) => b.startsWith('总根数'))) block.push('根数是 0 或空着');

  // 表上的下料，可能有几行，每行可能是 9000*4
  const lines = cell.cut.split('\n').map((s) => tight(s)).filter(Boolean).map((s) => {
    const m = /^(\d+(?:\.\d+)?)(?:\*(\d+))?$/.exec(s);
    return m && Number(m[1]) > 0 ? { len: Number(m[1]), times: Number(m[2] || 1) } : null;
  });
  const cutOk = lines.length > 0 && lines.every(Boolean);
  const edge = parseEdges(cell.edges);

  const fail = (reason) => [{ dia: d, grade: dia ? dia.grade : '', qty: qty || 0, table: cutOk ? lines[0].len : null, outer: null, bends: [], shape: cell.edges || '没有形状', block: [...block, reason], warn, info }];
  if (edge.placeholder) return fail('长度还是 L1、L2 这种占位，没有填');
  if (!edge.segs && !cutOk) return fail(cell.cut || cell.edges ? '下料长度看不懂' : '没有下料长度');

  let pieces;
  if (!edge.segs) {
    warn.push(`${edge.empty ? '没有边角结构' : `边角结构"${cell.edges}"看不懂`}，按表上下料，没扣弯曲`);
    pieces = lines.map((l) => ({ table: l.len, outer: l.len, times: l.times, bends: [], shape: '形状不明', path: null }));
  } else {
    const groups = [[]];
    for (const s of edge.segs) { groups[groups.length - 1].push(s); if (s.joint) groups.push([]); }
    if (!groups[groups.length - 1].length) groups.pop();
    const matched = cutOk && lines.length === groups.length;
    if (!matched) warn.push(cutOk ? '下料的行数和边角结构的段数对不上，按边角结构算' : '表上没写下料，按边角结构算');
    pieces = groups.map((g, i) => {
      const line = matched ? lines[i] : null;
      // 长度为 0 的段等于没有这个弯钩
      const segs = g.filter((s) => s.len || s.nd), bends = [];
      g.forEach((s, k) => { if (!s.joint && s.angle && (s.len || s.nd) && g[k + 1] && (g[k + 1].len || g[k + 1].nd)) bends.push({ angle: s.angle, sign: s.sign, plus: s.plus }); });
      const total = (min) => segs.map((s) => (s.nd ? Math.max(s.nd * d, min) : s.len));
      const add = (a) => a.reduce((t, n) => t + n, 0);
      let lens = total(0);
      const long = total(MIN_HOOK);
      if (line && add(lens) !== line.len && add(long) === line.len) {
        lens = long;
        info.push(`10d 是 ${C.num(10 * d)} mm，表上按最少 ${MIN_HOOK} mm 算，这里一样`);
      }
      const outer = add(lens), times = segs.length === 1 ? segs[0].times : line ? line.times : 1;
      if (line && Math.abs(outer - line.len) > 0.5) warn.push(`各段加起来是 ${C.num(outer)}，表上写 ${C.num(line.len)}`);
      if (line && line.times !== times) warn.push('下料和边角结构里的段数对不上，按边角结构算');
      if (segs.some((s, k) => s.nd && lens[k] < SITE_HOOK)) info.push(`勾长按表上 ${C.num(lens[segs.findIndex((s) => s.nd)])} mm 算，现场手写单是 ${SITE_HOOK} mm`);
      const p = { table: line ? line.len : null, outer, times, bends };
      p.shape = shapeText(p, edge.code, lens);
      p.path = bends.length === lens.length - 1 ? { lens, bends, code: edge.code } : null; // 画简图用
      return p;
    });
    if (pieces.some((p) => p.outer <= 0)) return fail('长度是 0');
    if (pieces.some((p) => p.bends.some((b) => b.plus))) info.push('有"90+"的弯，按 90° 算');
  }
  // 同一行里一样的段合在一起
  const out = [];
  const segments = pieces.reduce((t, p) => t + p.times, 0);
  for (const p of pieces) {
    const same = out.find((o) => o.outer === p.outer && o.table === p.table && o.shape === p.shape);
    if (same) { same.times += p.times; same.qty += p.times * (qty || 0); }
    else out.push({ ...p, dia: d, grade: dia ? dia.grade : '', qty: p.times * (qty || 0), block, warn, info });
  }
  if (segments > 1) for (const o of out) o.shape += `（搭接，共 ${segments} 段，这种 ${o.times} 段）`;
  return out;
}

// ---------- 整张表 ----------
const HEAD = [['name', /构件/], ['dia', /级别|直径|级直|规格/], ['edges', /边角/], ['cut', /下料/], ['total', /总根数/], ['each', /根件|根数|件数/], ['remark', /备注/]];
function findHead(row) {
  const col = {};
  (row || []).forEach((v, i) => {
    const t = tight(v);
    if (!t || t.length > 20) return;
    const hit = HEAD.find(([key, re]) => col[key] === undefined && re.test(t));
    if (hit) col[hit[0]] = i;
  });
  return col.dia !== undefined && col.cut !== undefined && (col.total !== undefined || col.each !== undefined) ? col : null;
}

/** rows：二维数组。没有配料表的表头时返回 null。first：第一行在 Excel 里的行号。 */
function readTable(rows, first = 1) {
  let col = null, top = '', group = '', groupNote = '', name = '';
  const items = [];
  const at = (r, key) => (r && col[key] !== undefined ? clean(r[col[key]]) : '');
  const isTitle = (r) => !!r && !findHead(r) && !!at(r, 'name') && !at(r, 'dia') && !at(r, 'cut') && !at(r, 'edges') && !at(r, 'total') && !at(r, 'each');
  rows.forEach((r, i) => {
    const head = findHead(r);
    if (head) { col = head; return; }
    if (!col || !r || !r.some((v) => clean(v))) return;
    const label = at(r, 'name');
    if (/^(合计|总计|小计|共计)/.test(tight(label))) return;
    if (isTitle(r)) {
      // 标题下面紧跟标题的是大标题，例如「甲区」下面的「底板」
      if (isTitle(rows[i + 1])) { top = label; group = ''; } else group = label;
      groupNote = at(r, 'remark');
      return;
    }
    if (!['dia', 'cut', 'edges'].some((k) => at(r, k))) return;
    if (label) name = label;
    const cell = { dia: tight(at(r, 'dia')), edges: tight(at(r, 'edges')), cut: at(r, 'cut'), total: tight(at(r, 'total')), each: tight(at(r, 'each')).replace(/[×xX]/g, '*') };
    for (const it of readRow(cell)) {
      items.push({ ...it, row: first + i, group: [top, group].filter(Boolean).join(' / '), groupNote, name: name || '没写名称', remark: at(r, 'remark'), on: !it.block.length });
    }
  });
  return col ? items : null;
}

/** 实际下料长度。opt: { asTable, bend } */
function cutLength(it, opt) {
  if (it.outer === null) return null;
  if (opt.asTable) return it.table === null ? Math.round(it.outer) : it.table;
  return Math.round(it.outer - it.bends.reduce((t, b) => t + bendFactor(b.angle, opt.bend) * it.dia, 0));
}

/** 勾选的料 → 料单文字，同级别同直径同长度合并。 */
function toList(items, opt) {
  const map = new Map();
  for (const it of items) {
    if (!it.on || it.block.length) continue;
    const len = cutLength(it, opt), key = `${it.grade}${it.dia} ${len}`;
    const e = map.get(key) || { grade: it.grade, dia: it.dia, len, qty: 0 };
    e.qty += it.qty; map.set(key, e);
  }
  return [...map.values()].sort((a, b) => b.dia - a.dia || (a.grade < b.grade ? -1 : a.grade > b.grade ? 1 : 0) || b.len - a.len)
    .map((e) => `${e.grade}${e.dia} ${C.num(e.len)} ${e.qty}`).join('\n');
}

/** 整个文件。返回 { items } 配料表，或 { text } 普通的「直径 长度 根数」表格，都不是返回 {}。 */
function readFile(XLSX, data) {
  const wb = XLSX.read(data, { type: 'array', cellFormula: false, cellHTML: false, sheetRows: 5000 });
  const items = [], plain = [];
  let title = '';
  let found = false;
  for (const n of wb.SheetNames) {
    const s = wb.Sheets[n];
    if (!s || !s['!ref']) continue;
    const rows = XLSX.utils.sheet_to_json(s, { header: 1, raw: true, defval: null, blankrows: true });
    for (const r of rows.slice(0, 10)) for (const v of r) title = title || (/^\s*构件\s*[:：]\s*(.+)$/.exec(clean(v)) || [])[1] || '';
    const got = readTable(rows, XLSX.utils.decode_range(s['!ref']).s.r + 1);
    if (got) { found = true; for (const it of got) items.push(wb.SheetNames.length > 1 ? { ...it, sheet: fixText(n) } : it); }
    else for (const r of rows) if (r.some((v) => clean(v))) plain.push(r.map((v) => clean(v).replace(/\s+/g, ' ')).join('\t'));
  }
  if (found) return { items, title };
  const text = plain.join('\n');
  return C.readList(text, []).count ? { text } : {};
}

const api = { BEND, loadBend, fixText, parseEdges, bendFactor, readTable, cutLength, toList, readFile };
root.RebarImport = api;
if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);
