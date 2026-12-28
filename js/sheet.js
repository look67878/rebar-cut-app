// 「下料单」：按现场手写单的样子，每行写直径、长度、根数，右边画简图。不碰界面。
(function (root) {
'use strict';
const C = root.RebarCore || require('./core.js');
const I = root.RebarImport || require('./import.js');

const m = (mm) => C.num(mm / 1000, 4);
/** 9000 → 9米，6500 → 6.5 */
const lengthText = (mm) => (mm % 1000 ? m(mm) : `${m(mm)}米`);

// ---------- 形状 ----------
const RANK = { straight: 0, bent: 1, L: 2, unknown: 3, stirrup: 4, tie: 5 };
function kindOf(it) {
  const p = it.path;
  if (!p) return 'unknown';
  if (p.code === 'C') return 'stirrup';
  if (p.code === 'L') return 'tie';
  return !p.bends.length ? 'straight' : p.bends.length === 1 ? 'L' : 'bent';
}
/** 同一种形状的记号：翻个面、掉个头还是同一根料。 */
function shapeKey(p) {
  if (!p) return '?';
  const one = (lens, bends, flip) => lens.map((l, i) => `${l}${i < bends.length ? `,${bends[i].angle * bends[i].sign * flip}${bends[i].plus ? '+' : ''}` : ''}`).join(';');
  const lens = [...p.lens].reverse(), bends = [...p.bends].reverse();
  return p.code + [one(p.lens, p.bends, 1), one(p.lens, p.bends, -1), one(lens, bends, 1), one(lens, bends, -1)].sort()[0];
}

/** 简图。只示意形状，不按比例；每段旁边标长度（米）。even：两侧留一样的空，各行的主线上下对齐（打印用）。 */
function shapeSvg(p, even = false) {
  const n = p.lens.length, long = Math.max(...p.lens);
  const main = n > 3 ? (n - 1) >> 1 : p.lens.indexOf(long);
  const size = p.lens.map((l, i) => (n > 3 ? Math.max(30, l / long * 42) : i === main ? 130 : 26));
  // 正角顺时针拐；马镫脚的「90+」画成往外撇
  const turn = p.bends.map((b) => b.angle * b.sign * (b.plus ? -1 : 1));
  const head = [0];
  for (const t of turn) head.push(head[head.length - 1] + t);
  const base = head[main];
  let x = 0, y = 0;
  const pts = [[0, 0]];
  size.forEach((s, i) => {
    const a = (head[i] - base) * Math.PI / 180;
    x += s * Math.cos(a); y += s * Math.sin(a); pts.push([x, y]);
  });
  const span = (k, list) => [Math.min(...list.map((q) => q[k])), Math.max(...list.map((q) => q[k]))];
  const [x0, x1] = span(0, pts), [y0, y1] = span(1, pts), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const f = (v) => String(Math.round(v * 10) / 10);
  const labels = p.lens.map((l, i) => {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1], mx = (ax + bx) / 2, my = (ay + by) / 2;
    let nx = -(by - ay) / size[i], ny = (bx - ax) / size[i]; // 垂直于这一段
    const side = nx * (mx - cx) + ny * (my - cy);
    if (side < -0.5 || (Math.abs(side) <= 0.5 && ny > 0)) { nx = -nx; ny = -ny; } // 标在外侧，分不出就标上面
    const s = m(l), w = s.length * 8 - (s.includes('.') ? 4 : 0), lx = mx + nx * 9, ly = my + ny * 13;
    const left = nx > 0.3 ? lx : nx < -0.3 ? lx - w : lx - w / 2;
    return { s, x: lx, y: ly, anchor: nx > 0.3 ? 'start' : nx < -0.3 ? 'end' : 'middle', box: [[left, ly - 9], [left + w, ly + 9]] };
  });
  const mid = (pts[main][0] + pts[main + 1][0]) / 2;
  const all = [...pts, ...labels.flatMap((l) => l.box), ...(even ? [[mid - 102, cy], [mid + 102, cy]] : [])], [vx0, vx1] = span(0, all), [vy0, vy1] = span(1, all);
  const w = vx1 - vx0 + 6, h = vy1 - vy0 + 6;
  return `<svg viewBox="${f(vx0 - 3)} ${f(vy0 - 3)} ${f(w)} ${f(h)}" style="width:${f(w / 16)}em" role="img" aria-label="${p.lens.map(m).join('，')}">`
    + `<polyline points="${pts.map((q) => q.map(f).join(',')).join(' ')}" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>`
    + labels.map((l) => `<text x="${f(l.x)}" y="${f(l.y)}" text-anchor="${l.anchor}" dominant-baseline="central" font-size="14" fill="currentColor">${l.s}</text>`).join('') + '</svg>';
}

// ---------- 备注 ----------
/** 下料单上印的备注：去掉开头的「下」（只是标记这次要下的料）和「间距150」，别的字都留着。 */
function noteText(remark) {
  return String(remark || '').replace(/\s+/g, ' ').trim()
    .replace(/^下(?![料面边部排层口铁弯网筋方])\s*/, '')
    // 「间距150改200」「间距150以内」这类删了会变意思，不动
    .replace(/间距 ?[:：]? ?@?\d+(?:\.\d+)?(?:[/、~～-]\d+)*(?: ?(?:mm|cm|毫米|厘米|公分))?(?![\d.]| ?(?:mm|cm|毫米|厘米|公分|改|换|变|以|左右|的|到|至|[-~～—/、]))/gi, ' ')
    .replace(/\s+/g, ' ').replace(/^[\s，,、；;。.]+|[\s，,、；;]+$/g, '');
}
// 「12，14的都可以」
function otherDias(remark, dia) {
  if (!/(都可以|都行|均可|也可以|也行)/.test(remark || '')) return null;
  const list = [...remark.normalize('NFKC').matchAll(/\d+(?:\.\d+)?/g)]
    .filter((k) => !/^\s*(根|支|个|米|m|公分|厘米)/i.test(remark.normalize('NFKC').slice(k.index + k[0].length)))
    .map((k) => Number(k[0])).filter((d) => d >= 6 && d !== dia && C.DIAMETERS.includes(d));
  return [...new Set(list)];
}

/**
 * groups：料单（C.readList 的结果）。items：导入的配料表，没有就是 null。
 * 料单手工改过时，改过的那几种不知道形状，单独列出来。
 */
function buildSheet(groups, items, opt) {
  const want = new Map();
  const keyOf = (grade, dia, len) => `${grade}${dia} ${C.num(len)}`;
  for (const g of groups) for (const p of g.pieces) {
    const k = keyOf(g.grade, g.dia, p.length), e = want.get(k) || { grade: g.grade, dia: g.dia, len: p.length, qty: 0 };
    e.qty += p.qty; want.set(k, e);
  }
  const used = [], sum = new Map();
  for (const it of items || []) {
    if (!it.on || it.block.length) continue;
    const len = I.cutLength(it, opt), k = keyOf(it.grade, it.dia, len);
    used.push({ ...it, len, k }); sum.set(k, (sum.get(k) || 0) + it.qty);
  }
  const good = (k) => want.has(k) && want.get(k).qty === sum.get(k);
  const list = used.filter((it) => good(it.k));
  for (const [k, e] of want) {
    if (good(k)) continue;
    list.push({ ...e, bends: [], remark: '', path: items ? null : { lens: [e.len], bends: [], code: '' } });
  }

  const rows = new Map();
  for (const it of list) {
    const note = noteText(it.remark), kind = kindOf(it), other = kind === 'straight' ? null : otherDias(note, it.dia), alt = other || [];
    // 能换直径的（马镫）不和别的直径并在一起
    const key = [it.grade, C.num(it.len), kind, shapeKey(it.path), other ? `${it.dia}/${alt}` : ''].join('|');
    let r = rows.get(key);
    if (!r) rows.set(key, r = { kind, grade: it.grade, len: it.len, qty: 0, dias: [], alt, path: it.path, notes: new Map() });
    r.qty += it.qty;
    if (note) r.notes.set(note, (r.notes.get(note) || new Set()).add(it.dia));
    const d = r.dias.find((v) => v.dia === it.dia);
    if (d) d.qty += it.qty; else r.dias.push({ dia: it.dia, qty: it.qty });
  }
  // 直条、两头弯、L 形、马镫、拉钩；同类按配料表的顺序，直条把同直径的放在一起
  const out = [...rows.values()], name = (r) => r.grade + r.dias.map((d) => d.dia).join('/');
  const first = new Map();
  out.forEach((r) => { if (r.kind === 'straight' && !first.has(name(r))) first.set(name(r), first.size); });
  out.sort((a, b) => RANK[a.kind] - RANK[b.kind] || (a.kind === 'straight' ? first.get(name(a)) - first.get(name(b)) : 0));
  // 同一直径有两种级别时才写级别，免得看不出差别
  const grades = new Map();
  for (const r of out) for (const d of r.dias) grades.set(d.dia, (grades.get(d.dia) || new Set()).add(r.grade));
  for (const r of out) r.showGrade = r.dias.some((d) => grades.get(d.dia).size > 1);
  // 并在一行的几种直径，备注只属于其中几种时写明是哪种
  for (const r of out) r.notes = [...r.notes].map(([t, dias]) => (dias.size < r.dias.length ? `${[...dias].map((d) => diaText(r, d)).join('、')}：${t}` : t));
  return out;
}

const diaText = (r, d) => (d ? `${C.num(d)}#` : '未分直径') + (r.showGrade ? `（${r.grade || '没写'}级）` : '');
const word = (r) => ({ stirrup: '马镫', tie: '拉钩' }[r.kind] || '');
const unit = (r) => (word(r) ? '个' : '支');
/** 「12#或14#」，从小到大 */
const diaLabel = (r) => [r.dias[0].dia, ...r.alt].sort((a, b) => a - b).map((d) => diaText(r, d)).join('或');
const sizeText = (r) => `${lengthText(r.len)} × ${r.qty}${unit(r)}`;

function sheetText(rows, head) {
  return [...head, ...rows.map((r) => {
    const d = r.dias.length > 1 ? r.dias.map((v) => `${diaText(r, v.dia)}(${v.qty})`).join(' ') : diaLabel(r);
    const shape = r.path && r.path.bends.length ? `（${r.path.lens.map(m).join(' + ')}）` : r.path ? '' : '（形状不明）';
    return `${d} ${word(r)}${word(r) ? ' ' : ''}${sizeText(r)}${shape}${r.notes.length ? `　备注：${r.notes.join('；')}` : ''}`;
  })].join('\n');
}

const api = { buildSheet, shapeSvg, shapeKey, otherDias, noteText, diaText, diaLabel, sizeText, word, sheetText };
root.RebarSheet = api;
if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);
