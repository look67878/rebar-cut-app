'use strict';
const $ = (id) => document.getElementById(id);
const C = RebarCore;
const KEY = 'rebar-cut-job';

let job = { text: '', stock: 'both', other: '', kerf: '', remnant: '',
  source: '', sourceText: '', sourceNote: '', zone: '' }; // 从哪个文件导入的、导入时的文字，打印时用
try {
  const old = JSON.parse(localStorage.getItem(KEY)) || {};
  // 旧版是一行一行的格子，转成文字
  if (Array.isArray(old.rows)) old.text = old.rows.filter((r) => r.len || r.qty).map((r) => [r.dia || '', r.len, r.qty].join(' ').trim()).join('\n');
  for (const k of Object.keys(job)) if (typeof old[k] === 'string') job[k] = old[k];
  job.other = C.stocksToMeters(job.other); // 旧版存的是毫米
} catch { /* 没有存过，或存储不可用 */ }

let previous = null; // 清空或粘贴之前的料单，可以撤销
let busy = false;
let text = '';

const status = (s, error = false) => { $('status').textContent = s; $('status').classList.toggle('error', error); };
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(job)); } catch { /* 无痕模式 */ } };
const activeStocks = () => ({ both: [9000, 12000], 9: [9000], 12: [12000] }[job.stock] || C.parseStocks(job.other) || []);
function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}

// ---------- 料单 ----------
const list = $('list');
function selectLine(n) {
  const lines = list.value.split('\n'), start = lines.slice(0, n - 1).join('\n').length + (n > 1 ? 1 : 0);
  list.focus();
  list.setSelectionRange(start, start + lines[n - 1].length);
  list.scrollTop = Math.max(0, (n - 3) * parseFloat(getComputedStyle(list).lineHeight));
}
/** all：连正在打字的那一行也检查 */
function check(all = false) {
  const read = C.readList(job.text, activeStocks());
  const typing = !all && document.activeElement === list ? list.value.slice(0, list.selectionStart).split('\n').length : 0;
  $('summary').textContent = read.groups.map((g) => `${C.diaName(g.dia, g.grade) || '未分直径'}：${g.pieces.length} 种 ${g.pieces.reduce((t, p) => t + p.qty, 0)} 根`).join('，');
  const show = [...read.errors.filter((e) => e.line !== typing).map((e) => ({ ...e, error: true })), ...read.notes];
  const rows = show.slice(0, 6).map((n) => el('li', {}, el('button', {
    type: 'button', className: n.error ? 'error' : n.warn ? 'warn' : '', textContent: `第 ${n.line} 行：${n.text}`, onclick: () => selectLine(n.line),
  })));
  if (show.length > 6) rows.push(el('li', {}, el('button', { type: 'button', disabled: true, textContent: `还有 ${show.length - 6} 条` })));
  $('problems').replaceChildren(...rows);
  return read;
}
function changed() {
  previous = null; $('clear').textContent = '清空';
  const read = check();
  status(read.count ? `要截 ${read.count} 根` : '');
  save();
}
/** 换掉整张料单，留一次撤销的机会 */
function replaceList(value, message, source = '', note = '') {
  const old = job.text, from = [job.source, job.sourceText, job.sourceNote];
  [job.source, job.sourceText, job.sourceNote] = [source, source && value, note];
  job.text = list.value = value;
  list.scrollTop = 0;
  changed();
  if (old.trim() && old !== value) { previous = { text: old, from }; $('clear').textContent = '撤销'; }
  const n = check(true).errors.length;
  status(n ? `有 ${n} 行要改，点一下提示可以跳过去` : message, n > 0);
}
list.value = job.text;
list.addEventListener('input', () => { job.text = list.value; changed(); });
list.addEventListener('blur', () => check());

// 拖右下角改高度，手指和鼠标都行；最高到拖动角还看得见为止，不然就拖不回来了
const grip = $('grip');
const setHeight = (h) => {
  const main = $('main'), top = list.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop;
  list.style.height = `${Math.round(Math.max(116, Math.min(h, Math.max(190, main.clientHeight - top - 12))))}px`;
};
let drag = null;
grip.addEventListener('pointerdown', (e) => {
  if (e.button) return;
  e.preventDefault(); // 不抢焦点，手机键盘不会跳
  grip.setPointerCapture(e.pointerId);
  grip.classList.add('on');
  drag = { y: e.clientY, h: list.offsetHeight };
});
grip.addEventListener('pointermove', (e) => { if (drag) setHeight(drag.h + e.clientY - drag.y); });
for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) grip.addEventListener(ev, () => { drag = null; grip.classList.remove('on'); });
grip.addEventListener('keydown', (e) => {
  const d = { ArrowDown: 30, ArrowUp: -30 }[e.key];
  if (d) { e.preventDefault(); setHeight(list.offsetHeight + d); }
});

$('paste').addEventListener('click', async () => {
  let clip;
  try { clip = await navigator.clipboard.readText(); } catch {
    list.focus();
    return status('浏览器不让读剪贴板，请长按文本框，选"粘贴"', true);
  }
  if (!clip.trim()) return status('剪贴板里没有文字', true);
  clip = clip.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  replaceList(clip, `已粘贴，要截 ${C.readList(clip, activeStocks()).count} 根`);
});
$('clear').addEventListener('click', () => {
  if (previous !== null) {
    job.text = list.value = previous.text;
    [job.source, job.sourceText, job.sourceNote] = previous.from;
    return changed();
  }
  if (job.text.trim()) replaceList('', '料单已清空，点"撤销"可以找回');
});

for (const k of ['stock', 'other', 'kerf', 'remnant']) {
  $(k).value = job[k];
  $(k).addEventListener('input', (e) => { job[k] = e.target.value; drawOther(); check(); save(); });
}
function drawOther() {
  const notes = C.stockNotes(job.other);
  $('otherBox').hidden = job.stock !== 'other';
  $('otherNote').hidden = job.stock !== 'other' || !notes.length;
  $('otherNote').textContent = `已按毫米理解：${notes.join('，')}`;
}
drawOther();

// ---------- 导入 Excel 配料表 ----------
const I = RebarImport;
const BEND_KEY = 'rebar-cut-bend';
let bendOpt = I.loadBend(null);
try { bendOpt = I.loadBend(JSON.parse(localStorage.getItem(BEND_KEY))); } catch { /* 没有存过 */ }
const saveBend = () => { try { localStorage.setItem(BEND_KEY, JSON.stringify(bendOpt)); } catch { /* 无痕模式 */ } };
let items = [], title = '';
// 导入记录：填进料单后留着，切换扣弯曲、画下料单简图都要用
const RECORD_KEY = 'rebar-cut-import';
let record = null;
try { record = JSON.parse(localStorage.getItem(RECORD_KEY)); } catch { /* 没有存过 */ }
const saveRecord = () => { try { localStorage.setItem(RECORD_KEY, JSON.stringify(record)); } catch { /* 存不下就只在这次有效 */ } };
/** 料单的来源文件。导入的行一行都不剩（整张换成手打的），就不算导入的 */
function source() {
  if (!job.source) return '';
  const rows = new Set(job.sourceText.split('\n').map((x) => x.trim()).filter(Boolean));
  return job.text.split('\n').some((x) => rows.has(x.trim())) ? job.source : '';
}
/** 现在的料单是不是从这份记录来的（可能之后手工改过） */
const hasRecord = () => !!record && !!source() && record.fileName === job.source && record.text === job.sourceText;
const edited = () => job.text.trim() !== job.sourceText.trim();
const NOTE = () => (bendOpt.asTable ? '按表上下料，没扣弯曲' : '下料已扣弯曲调整值');
/** 本次长度扣没扣弯曲，写在下料单和打印上 */
const bendNote = () => (source() && job.sourceNote ? `${job.sourceNote}${edited() ? '；导入后手工改过' : ''}` : '没扣弯曲，长度照料单原样');

function drawBendBtn() {
  for (const b of document.querySelectorAll('.bendBtn')) {
    b.textContent = `扣弯曲：${bendOpt.asTable ? '关' : '开'}`;
    b.setAttribute('aria-pressed', !bendOpt.asTable);
    b.nextElementSibling.textContent = bendOpt.asTable ? '按表上下料，外皮尺寸直接相加' : '每个弯按调整值减，只对导入的配料表有效';
  }
  $('bendBox').hidden = bendOpt.asTable;
}
for (const b of document.querySelectorAll('.bendBtn')) b.addEventListener('click', () => {
  bendOpt.asTable = !bendOpt.asTable;
  saveBend(); drawBendBtn();
  if (!$('preview').hidden) { drawItems(); return drawCount(); }
  const now = `扣弯曲已${bendOpt.asTable ? '关' : '开'}`;
  if (!job.text.trim()) return status(`${now}，导入配料表时用`);
  if (!source() || !job.sourceNote) return status(`${now}。手打的料单没有形状，开关不起作用，长度不变`);
  if (!hasRecord()) return status(`${now}。这张单没有形状记录，长度没变，请重新导入一次`, true);
  if (edited()) return status(`${now}。料单导入后手工改过，长度没变；要重算请重新导入`, true);
  refill(`${now}，料单已重新算过`);
});
/** 按现在的弯曲设置，从导入记录重新算出料单 */
function refill(message) {
  const t = I.toList(record.items, bendOpt);
  record.text = t; record.opt = structuredClone(bendOpt); saveRecord();
  replaceList(t, message, job.source, NOTE());
  previous = null; $('clear').textContent = '清空'; // 再按一次开关就能换回来
}
/** 在预览页改了弯曲设置又取消：原来的料单也要跟上，免得开关和长度对不上 */
function syncBend() {
  if (!hasRecord() || JSON.stringify(record.opt) === JSON.stringify(bendOpt)) return;
  if (edited()) status('弯曲设置改了，但料单导入后手工改过，长度没变；要重算请重新导入', true);
  else refill('弯曲设置改了，料单已重新算过');
}

function loadXlsx() { // 约 1 MB，用到时才载入；离线缓存里已经有
  return window.XLSX ? Promise.resolve() : new Promise((done, fail) => {
    document.head.append(el('script', { src: 'vendor/xlsx.full.min.js', onload: done, onerror: (e) => { e.target.remove(); fail(new Error('xlsx')); } }));
  });
}
$('pick').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', async () => {
  const file = $('file').files[0];
  if (!file || busy) return;
  busy = true; document.body.classList.add('busy');
  status('正在读文件…');
  try {
    if (file.size > 20e6) throw new Error('size');
    const data = new Uint8Array(await file.arrayBuffer());
    await loadXlsx();
    const got = I.readFile(XLSX, data);
    if (got.items && got.items.length) {
      items = got.items; title = got.title;
      $('fileName').textContent = file.name;
      drawBends(); drawItems();
      show('preview');
      history.pushState({ view: 'preview' }, '');
      drawCount();
    } else if (got.text) replaceList(got.text, '已导入，请核对一遍', file.name);
    else status('没找到配料表：要有"级别直径""下料""根数"这几列的表头', true);
  } catch (e) {
    console.error(e);
    status(e.message === 'size' ? '文件超过 20 MB，太大了' : e.message === 'xlsx' ? '读表程序没有下载成功，请联网再试' : '这个文件打不开，请确认是 xls 或 xlsx', true);
  } finally {
    $('file').value = ''; // 同一个文件可以再选一次
    busy = false; document.body.classList.remove('busy');
  }
});

function drawBends() {
  drawBendBtn();
  $('bends').replaceChildren(...Object.keys(I.BEND).map((a) => {
    const f = el('input', { type: 'text', inputMode: 'decimal', autocomplete: 'off', value: bendOpt.bend[a], oninput: (e) => {
      const v = Number(e.target.value.replace(/[，,。]/g, '.'));
      const good = e.target.value.trim() !== '' && v >= 0 && v <= 10;
      e.target.style.borderColor = good ? '' : '#ff9d8a';
      if (!good) return status(`${a}° 请填 0 到 10 的数，现在仍按 ${bendOpt.bend[a]}d 算`, true);
      bendOpt.bend[a] = v; saveBend(); drawItems(); drawCount();
    } });
    return el('label', {}, el('span', { textContent: `${a}°` }), f, 'd');
  }));
}
$('bendReset').addEventListener('click', () => { bendOpt.bend = { ...I.BEND }; saveBend(); drawBends(); drawItems(); drawCount(); });

function drawItems() {
  const out = [];
  let last = null;
  for (const it of items) {
    const group = [it.sheet, it.group].filter(Boolean).join(' / ');
    if (group !== last && group) {
      out.push(el('h2', { textContent: group }));
      if (it.groupNote) out.push(el('p', { textContent: it.groupNote }));
    }
    last = group;
    const bad = it.block.length > 0, len = I.cutLength(it, bendOpt), max = Math.max(0, ...activeStocks());
    const warn = bad ? [] : [...it.warn];
    if (!bad && max && len > max) warn.push(`超过 ${C.meters(max)}，不能直接截，需要搭接或焊接`);
    const card = el('label', { className: `item${bad ? ' blocked' : warn.length ? ' warned' : ''}${it.on ? '' : ' off'}` });
    const box = el('input', { type: 'checkbox', checked: it.on, disabled: bad, onchange: () => { it.on = box.checked; card.classList.toggle('off', !it.on); drawCount(); } });
    const size = el('p', { className: 'size' });
    if (bad) size.append(it.table ? `表上 ${C.num(it.table)}` : '没有长度', `，${it.qty} 根`);
    else {
      size.append(`${C.num(len)} × ${it.qty} 根`);
      size.append(el('small', { textContent: it.table === null ? '' : len === it.table ? '（和表上一样）' : `（表上 ${C.num(it.table)}${bendOpt.asTable || !it.bends.length ? '' : `，扣弯 ${C.num(it.outer - len)}`}）` }));
    }
    card.append(box, el('div', {},
      el('h3', { textContent: it.name }, el('span', { textContent: C.diaName(it.dia, it.grade) })),
      size, el('p', { textContent: `${it.shape}。第 ${it.row} 行` }),
      ...it.block.map((t) => el('p', { className: 'bad', textContent: `不能导入：${t}` })),
      ...warn.map((t) => el('p', { className: 'warn', textContent: t })),
      ...it.info.map((t) => el('p', { textContent: t })),
      ...(it.remark ? [el('p', { className: 'remark', textContent: `备注：${it.remark}` })] : [])));
    out.push(card);
  }
  $('items').replaceChildren(...out);
}
function drawCount() {
  const bad = items.filter((i) => i.block.length).length, on = items.filter((i) => i.on);
  $('found').textContent = `读到 ${items.length} 项${bad ? `，其中 ${bad} 项不能导入` : ''}。不要的去掉勾。`;
  $('nextBad').hidden = !document.querySelector('.blocked, .warned');
  $('accept').disabled = !on.length;
  status(`已选 ${on.length} 项，${on.reduce((t, i) => t + i.qty, 0)} 根`);
}
let badAt = -1;
$('nextBad').addEventListener('click', () => {
  const all = document.querySelectorAll('.blocked, .warned');
  badAt = (badAt + 1) % all.length;
  all[badAt].scrollIntoView({ block: 'center', behavior: 'smooth' });
});
$('cancel').addEventListener('click', () => history.back());
$('accept').addEventListener('click', () => {
  const t = I.toList(items, bendOpt);
  show('input');
  history.back();
  record = { items, title, fileName: $('fileName').textContent, text: t, opt: structuredClone(bendOpt) };
  saveRecord();
  job.zone = '';
  replaceList(t, `已填进料单，要截 ${C.readList(t, activeStocks()).count} 根`,
    $('fileName').textContent, NOTE());
});

// ---------- 计算 ----------
let worker = null;
function runSolver(data) {
  return new Promise((done, fail) => {
    const here = () => setTimeout(() => { try { done(RebarSolver.solve(data)); } catch (e) { fail(e); } }, 50);
    // 直接双击打开网页文件时，浏览器不让用后台线程，就在页面里算
    if (location.protocol === 'file:' || !window.Worker) return here();
    worker = worker || new Worker('js/worker.js');
    worker.onmessage = (e) => done(e.data);
    worker.onerror = () => { worker.terminate(); worker = null; here(); };
    worker.postMessage(data);
  });
}

$('solve').addEventListener('click', async () => {
  if (busy) return;
  document.activeElement?.blur();
  const stocks = activeStocks(), read = check(true);
  if (!stocks.length) return status('定尺请填 1 到 100 米，例如 9 12 或 6.5', true);
  if (read.errors.length) {
    $('problems').scrollIntoView({ block: 'nearest' });
    return status(`第 ${read.errors[0].line} 行：${read.errors[0].text}`, true);
  }
  if (!read.count) return status('请先填料单，每行写直径、长度、根数', true);
  const kerf = C.parseKerf(job.kerf);
  if (kerf === null) return status('锯缝请填 0 到 100 毫米', true);
  const minRemnant = job.remnant.trim() && job.remnant.trim() !== '0' ? C.parseLength(job.remnant) : 0;
  if (minRemnant === null) return status('余料长度看不懂，请填毫米', true);

  busy = true; document.body.classList.add('busy');
  const n = read.groups.length, results = [];
  try {
    for (const g of read.groups) {
      status(n > 1 ? `正在计算 ${results.length + 1}/${n}…` : '正在计算…');
      const result = await runSolver({ pieces: g.pieces, stocks, kerf, minRemnant, timeMs: Math.max(1200, Math.min(3000, 9000 / n)) });
      if (!result.ok) throw new Error(result.error);
      results.push({ dia: g.dia, grade: g.grade, result });
    }
    showPlan({ results, groups: read.groups, opt: { stocks, kerf, minRemnant }, time: Date.now(), tab: 'plan' });
    history.pushState({ view: 'output' }, '');
    status('');
  } catch (e) {
    console.error(e);
    status('没有算出来，请再试一次', true);
  } finally {
    busy = false; document.body.classList.remove('busy');
  }
});

// ---------- 方案 ----------
let plan = null; // 正在看的方案，刷新换新版时要留着
function showPlan(p) {
  plan = p;
  text = C.planText(p.results, p.opt);
  drawPlan(p.results, p.opt);
  drawPaper(p.results, p.groups, p.opt, new Date(p.time));
  drawSheet();
  show('output');
  setTab(p.tab);
}
function setTab(tab) {
  plan.tab = tab === 'sheet' ? 'sheet' : 'plan';
  const sheet = plan.tab === 'sheet';
  $('planView').hidden = sheet; $('sheetView').hidden = !sheet;
  $('tabPlan').setAttribute('aria-selected', !sheet); $('tabSheet').setAttribute('aria-selected', sheet);
  document.body.classList.toggle('sheet-only', sheet); // 在下料单页打印，只印下料单
  $('print').textContent = sheet ? '打印下料单' : '打印';
  $('copy').textContent = sheet ? '复制下料单' : '复制方案';
  $('main').scrollTop = 0;
  status('');
}
$('tabPlan').addEventListener('click', () => setTab('plan'));
$('tabSheet').addEventListener('click', () => setTab('sheet'));

// ---------- 下料单 ----------
const S = RebarSheet;
let sheetCopy = '';
function drawSheet() {
  const rec = hasRecord() ? record : null, t = new Date(plan.time);
  const rows = S.buildSheet(plan.groups, rec && rec.items, rec && rec.opt);
  const day = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
  const about = [rec && rec.title && `构件：${rec.title}`, source() && `来源文件：${job.source}`, `日期：${day}　弯曲：${bendNote()}`, '长度单位：米，简图只示意形状'].filter(Boolean);
  if (!rec) about.push(source() && job.sourceNote ? '没有形状记录，只画直线；重新导入配料表就能画出形状' : '手打的料单没有形状，只画直线');
  const size = (r, paper, ...dias) => {
    const note = r.notes.length ? [el('p', { className: 'note', textContent: `备注：${r.notes.join('；')}` })] : [];
    const low = r.kind === 'straight'; // 直条矮，备注写在整行下面；弯的写在左边的空处，不占高度
    const out = [el('div', { className: 'text' }, ...dias, el('span', { className: 'size', textContent: `${S.word(r)}${S.word(r) ? ' ' : ''}${S.sizeText(r)}` }), ...(low ? [] : note))];
    if (r.path) { const t = el('template'); t.innerHTML = S.shapeSvg(r.path, paper); out.push(t.content); } // 里面只有算出来的数字
    else out.push(el('span', { className: 'none', textContent: rec && edited() ? '手工改过，形状不明' : '形状看配料表' }));
    return low ? [...out, ...note] : out;
  };
  const build = (paper) => {
    const lines = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i], dias = el('div', { className: 'dias' });
      if (r.dias.length > 1) dias.append(...r.dias.map((d) => el('div', {}, S.diaText(r, d.dia), el('span', { className: 'ring', textContent: d.qty }))));
      else dias.append(S.diaLabel(r));
      // 同直径的几种直条用一个框框起来；一框最多 8 种，多了另起一框，免得一页放不下
      const same = [r];
      while (same.length < 8 && r.kind === 'straight' && r.dias.length === 1 && rows[i + 1]?.kind === 'straight' && rows[i + 1].dias.length === 1
        && rows[i + 1].dias[0].dia === r.dias[0].dia && rows[i + 1].grade === r.grade) same.push(rows[++i]);
      lines.push(el('div', { className: 'line' }, ...(same.length > 1 ? [dias, el('div', { className: 'many' }, ...same.map((q) => el('div', {}, ...size(q, false))))] : size(r, paper, dias))));
    }
    return el('div', { className: 'sheet' }, ...(paper ? [el('h1', { textContent: `${job.zone.trim()}　下料单`.trim() })] : []),
      el('div', { className: 'abouts' }, ...about.map((t) => el('p', { className: 'about', textContent: t }))), el('div', { className: 'rows' }, ...lines));
  };
  $('zone').value = job.zone;
  $('sheet').replaceChildren(build(false));
  $('paperSheet').replaceChildren(build(true));
  sheetCopy = S.sheetText(rows, [`【${job.zone.trim()}下料单】`, `弯曲：${bendNote()}`]);
}
$('zone').addEventListener('input', (e) => { job.zone = e.target.value; save(); drawPaperZone(); });
function drawPaperZone() {
  $('paperSheet').querySelector('h1').textContent = `${job.zone.trim()}　下料单`.trim();
  sheetCopy = sheetCopy.replace(/^.*\n/, `【${job.zone.trim()}下料单】\n`);
}
function drawPlan(results, { kerf, minRemnant }) {
  $('total').textContent = results.reduce((t, r) => t + r.result.totalBars, 0);
  $('planView').replaceChildren(...results.map(({ dia, grade, result: r }) => {
    const facts = [['原材总长', C.metersSum(r.totalStock)], ['需要总长', C.metersSum(r.required)],
      ['总损耗', C.metersSum(r.waste)], ['利用率', C.percent(r.utilization)], ['理论下限', C.metersSum(r.lowerBound)]];
    if (kerf) facts.push(['其中锯缝', C.metersSum(r.kerfLoss)]);
    if (minRemnant) facts.push(['可用余料', C.metersSum(r.reusable)], ['废料', C.metersSum(r.scrap)]);
    const title = el('h2');
    if (results.length > 1 || dia) title.append(el('small', { textContent: `${C.diaName(dia, grade) || '未分直径'}，共 ${r.totalBars} 根` }));
    title.append(...r.bars.filter((b) => b.count).map((b) => el('div', { textContent: `${C.meters(b.stock)} × ${b.count} 根` })));
    return el('div', { className: 'plan' }, title,
      el('p', { className: `verdict${r.optimal ? '' : ' near'}`, textContent: C.verdict(r) }),
      el('dl', { className: 'facts' }, ...facts.map(([k, v]) => el('div', {}, el('dt', { textContent: k }), el('dd', { textContent: v })))),
      el('ol', {}, ...r.patterns.map((p) => {
        const bar = el('div', { className: 'bar' }, ...p.cuts.map((c) => { const i = el('i'); i.style.flex = `0 1 ${c / p.stock * 100}%`; return i; }));
        bar.setAttribute('aria-hidden', 'true');
        return el('li', {},
          el('h3', { textContent: `${C.meters(p.stock)} × ${p.count} 根` }, el('span', { textContent: `余 ${C.num(p.remnant)}${p.reusable ? '，可用' : ''}` })),
          el('p', { textContent: p.cuts.map((c) => C.num(c)).join(' + ') }), bar);
      })));
  }));
}
// ---------- 打印 ----------
const pad = (n) => String(n).padStart(2, '0');
let printTitle = () => '';
function drawPaper(results, groups, { stocks, kerf, minRemnant }, t) {
  const day = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
  const line = (s, cls = 'meta') => el('p', { className: cls, textContent: s });
  const table = (cls, head, rows) => el('table', { className: cls },
    el('thead', {}, el('tr', {}, ...head.map((h) => el('th', { textContent: h })))),
    el('tbody', {}, ...rows.map((r) => el('tr', {}, ...r.map((c) => el('td', { textContent: c }))))));
  const out = [el('h1', { textContent: '钢筋下料方案' }), line(`日期：${day} ${pad(t.getHours())}:${pad(t.getMinutes())}`)];
  if (source()) {
    out.push(line(`来源文件：${job.source}`));
  }
  out.push(line(`弯曲：${bendNote()}`));
  out.push(line(`原料：${stocks.map(C.meters).join('、')}　锯缝：${C.num(kerf)} mm${minRemnant ? `　余料 ${C.num(minRemnant)} mm 以上算可用` : ''}　长度单位：mm`));
  const heads = out.length;
  for (const { dia, grade, result: r } of results) {
    const sum = el('div', { className: 'sum' },
      el('p', {}, el('b', { textContent: r.bars.map((b) => `${C.meters(b.stock)} × ${b.count} 根`).join('，') })),
      el('p', { textContent: `原材总长 ${C.metersSum(r.totalStock)}，需要总长 ${C.metersSum(r.required)}，损耗 ${C.metersSum(r.waste)}，利用率 ${C.percent(r.utilization)}${r.reusable ? `，损耗里有可用余料 ${C.metersSum(r.reusable)}` : ''}` }),
      el('p', { textContent: C.verdict(r) }));
    const name = C.diaName(dia, grade) || '未分直径';
    // 短表整节放在一页；长表才跨页，表头里带直径，续页也看得出是哪种
    out.push(el('section', { className: r.patterns.length <= 12 ? 'keep' : '' }, el('h2', { textContent: `${name}　共 ${r.totalBars} 根` }), sum,
      table('cuts', ['序号', '原料', '根数', `${name} 每根怎么截`, '余料'],
        r.patterns.map((p, i) => [i + 1, C.meters(p.stock), p.count, C.cutsText(p.cuts), `${C.num(p.remnant)}${p.reusable ? ' 可用' : ''}`]))));
  }
  const listRows = groups.flatMap((g) => g.pieces.map((p) => [g.grade || '－', g.dia || '－', C.num(p.length), p.qty]));
  out.push(el('section', { className: listRows.length <= 20 ? 'keep' : '' }, el('h2', { textContent: '原始料单' }),
    line(`共 ${listRows.reduce((n, r) => n + r[3], 0)} 根`, 'sum'), table('list', ['级别', '直径', '长度 mm', '根数'], listRows)));
  $('paperPlan').replaceChildren(el('div', { className: 'head' }, ...out.splice(0, heads)), ...out);
  // 存成 PDF 时的默认文件名
  printTitle = () => [$('sheetView').hidden ? '钢筋下料方案' : `${job.zone.trim()}下料单`, source().replace(/\.[^.]*$/, ''), day].filter(Boolean).join(' ');
}
const appTitle = document.title;
addEventListener('beforeprint', () => { if (!$('output').hidden) document.title = printTitle(); });
addEventListener('afterprint', () => { document.title = appTitle; });
$('print').addEventListener('click', () => {
  status('');
  if (typeof window.print !== 'function') return status('这个浏览器不能打印，请用 Chrome 或 Safari 打开', true);
  document.title = printTitle(); // 有的手机不触发 beforeprint
  window.print();
});

function show(view) {
  document.body.classList.toggle('plan-view', view === 'output');
  document.title = appTitle;
  $('input').hidden = $('navInput').hidden = view !== 'input';
  $('preview').hidden = $('navPreview').hidden = view !== 'preview';
  $('output').hidden = $('navOutput').hidden = $('totalBox').hidden = view !== 'output';
  $('main').scrollTop = 0;
  badAt = -1;
  if (view === 'input') changed();
}
$('back').addEventListener('click', () => history.back());
addEventListener('popstate', () => { if ($('input').hidden) { show('input'); syncBend(); } }); // 手机返回键也回到料单

$('copy').addEventListener('click', async () => {
  let ok = false;
  const copied = $('sheetView').hidden ? text : sheetCopy;
  try { await navigator.clipboard.writeText(copied); ok = true; } catch {
    const t = el('textarea', { value: copied, readOnly: true });
    t.style.cssText = 'position:fixed;top:0;opacity:0';
    document.body.append(t); t.select();
    try { ok = document.execCommand('copy'); } catch { /* 下面会提示 */ }
    t.remove();
  }
  status(ok ? '已复制，可以粘贴到微信' : '复制没有成功，请长按文字复制', !ok);
});

// ---------- 说明、更新、离线 ----------
$('infoBtn').addEventListener('click', () => {
  $('info').hidden = !$('info').hidden;
  $('infoBtn').setAttribute('aria-expanded', !$('info').hidden);
});
const VERSION = document.querySelector('meta[name=app-version]').content;
const VIEW_KEY = 'rebar-cut-view';
const sw = location.protocol !== 'file:' && isSecureContext ? navigator.serviceWorker : undefined;
$('version').textContent = `版本 ${VERSION}`;

/** 现在接管网页的是哪一版；问不到时返回空。 */
function swVersion() {
  const c = sw?.controller;
  if (!c) return Promise.resolve('');
  return new Promise((done) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = (e) => done(String(e.data));
    setTimeout(done, 1500, '');
    c.postMessage('version', [ch.port2]);
  });
}
const isOld = async () => { const v = await swVersion(); return !!v && v !== VERSION; };

/** 刷新换新版，正在看的方案或导入预览原样留着。 */
function refresh() {
  if (busy) return status('正在计算，算完再刷新');
  save();
  const view = !$('output').hidden ? { view: 'output', plan } : !$('preview').hidden ? { view: 'preview', items, title, fileName: $('fileName').textContent } : null;
  try {
    if (view) sessionStorage.setItem(VIEW_KEY, JSON.stringify({ ...view, top: $('main').scrollTop }));
    else sessionStorage.removeItem(VIEW_KEY);
  } catch { /* 存不下就回到料单，料单另外存着 */ }
  location.reload();
}
$('newVersion').addEventListener('click', refresh);

/** 页面比接管的版本旧：闲着就直接刷新，正在看方案、预览或打字就出提示条。 */
async function noticeNew() {
  if (!await isOld()) return false;
  const idle = !busy && !$('input').hidden && previous === null && !document.activeElement?.matches('input, textarea, select');
  let tried = true;
  try { const v = await swVersion(); tried = sessionStorage.getItem('rebar-cut-tried') === v; sessionStorage.setItem('rebar-cut-tried', v); } catch { /* 不自动刷新，只提示 */ }
  if (idle && !tried) refresh(); // 同一版只自动刷新一次，免得来回刷
  else $('newVersion').hidden = false;
  return true;
}

const settled = (w) => new Promise((done) => {
  const look = () => { if (w.state === 'activated' || w.state === 'redundant') done(w.state); };
  w.addEventListener('statechange', look); look();
});
$('update').addEventListener('click', async () => {
  const reg = await sw?.getRegistration();
  if (!reg) return refresh();
  const go = () => { status('新版已下载，正在刷新…'); refresh(); };
  if (await isOld()) return go();
  status('正在检查更新…');
  try {
    await reg.update();
    const next = reg.installing || reg.waiting;
    if (next) {
      status('正在下载新版，完成后会自动刷新…');
      return await settled(next) === 'activated' ? go() : status('更新没有成功，过几分钟再试', true);
    }
    if (await isOld()) return go();
    // 刚发布时，浏览器可能还拿到旧的 sw.js；直接问网站现在是哪一版
    const res = await fetch(`sw.js?t=${Date.now()}`, { cache: 'no-store' });
    const online = /VERSION = '([^']+)'/.exec(res.ok ? await res.text() : '');
    if (!online) return status('没查到网站上的版本，稍后再试', true);
    status(online[1] === VERSION ? '已经是最新版' : '网站刚发布新版，还没传到，过几分钟再点一次');
  } catch { status('现在连不上网，稍后再试', true); }
});

if (sw) {
  sw.addEventListener('controllerchange', noticeNew);
  sw.register('sw.js').then((reg) => {
    let last = Date.now();
    // 装成 App 后常常只是切回来，不会重新打开，所以切回来时也查一下
    document.addEventListener('visibilitychange', async () => {
      if (document.visibilityState !== 'visible' || await noticeNew()) return;
      if (Date.now() - last > 10 * 60e3) { last = Date.now(); reg.update().catch(() => {}); }
    });
  }).catch((e) => console.warn('离线缓存不可用', e));
  noticeNew();
}

fitToScreen(document.body);
drawBendBtn();
changed();
// 换新版刷新后，回到刚才看的地方
let keep = null;
try { keep = JSON.parse(sessionStorage.getItem(VIEW_KEY)); sessionStorage.removeItem(VIEW_KEY); } catch { /* 没有 */ }
try {
  if (keep?.view === 'output') showPlan(keep.plan);
  else if (keep?.view === 'preview') {
    items = keep.items; title = keep.title || '';
    $('fileName').textContent = keep.fileName;
    drawBends(); drawItems(); show('preview'); drawCount();
  }
  if (keep) {
    $('main').scrollTop = keep.top;
    if (!history.state?.view) history.pushState({ view: keep.view }, '');
    if (keep.view === 'output') status('已更新到新版');
  }
} catch (e) { // 新版认不出旧数据：方案就重算一遍
  console.warn(e);
  show('input');
  if (history.state?.view) history.replaceState(null, '');
  if (keep.view === 'output') $('solve').click();
}
if (!keep && history.state?.view) history.replaceState(null, '');
