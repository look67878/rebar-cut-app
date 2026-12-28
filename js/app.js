'use strict';
const $ = (id) => document.getElementById(id);
const C = RebarCore;
const DIAMETERS = [6, 8, 10, 12, 14, 16, 18, 20, 22, 25, 28, 32, 36, 40];
const KEY = 'rebar-cut-job';
const blank = (dia = 0) => ({ len: '', qty: '', dia });

let job = { rows: [blank()], stocks: [{ mm: 9000, on: true }, { mm: 12000, on: true }], kerf: '', remnant: '' };
try {
  const old = JSON.parse(localStorage.getItem(KEY));
  if (old && Array.isArray(old.rows) && old.rows.length && Array.isArray(old.stocks)) job = { ...job, ...old };
} catch { /* 没有存过，或存储不可用 */ }

let cleared = null; // 刚清空的料单，可以撤销
let busy = false;
let text = '';

const status = (s, error = false) => { $('status').textContent = s; $('status').classList.toggle('error', error); };
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(job)); } catch { /* 无痕模式 */ } };
const activeStocks = () => job.stocks.filter((s) => s.on).map((s) => s.mm);
function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}

// ---------- 料单 ----------
function drawStocks() {
  $('stocks').replaceChildren(...job.stocks.map((s) => {
    const box = el('div', { className: s.on ? 'on' : '' });
    const t = el('button', { type: 'button', textContent: C.meters(s.mm), onclick: () => { s.on = !s.on; drawStocks(); changed(); } });
    t.setAttribute('aria-pressed', s.on);
    box.append(t);
    if (s.mm !== 9000 && s.mm !== 12000) {
      const d = el('button', { type: 'button', className: 'del', textContent: '×', onclick: () => { job.stocks = job.stocks.filter((x) => x !== s); drawStocks(); changed(); } });
      d.setAttribute('aria-label', `删除定尺 ${C.meters(s.mm)}`);
      box.append(d);
    }
    return box;
  }), el('button', { type: 'button', textContent: '＋ 其他定尺', onclick: () => { $('stockForm').hidden = !$('stockForm').hidden; if (!$('stockForm').hidden) $('stockNew').focus(); } }));
}
$('stockForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const mm = C.parseLength($('stockNew').value);
  if (mm === null || mm < 1000 || mm > 100000) return status('定尺请填 1 到 100 米，例如 10000 或 10.0', true);
  const same = job.stocks.find((s) => s.mm === mm);
  if (same) same.on = true; else job.stocks.push({ mm, on: true });
  job.stocks.sort((a, b) => a.mm - b.mm);
  $('stockNew').value = ''; $('stockForm').hidden = true;
  drawStocks(); changed();
});

function drawRows() {
  $('rows').replaceChildren(...job.rows.map((r, i) => {
    const field = (key, label, mode) => {
      const f = el('input', { type: 'text', inputMode: mode, autocomplete: 'off', enterKeyHint: 'next', value: r[key], oninput: (e) => { r[key] = e.target.value; changed(); } });
      f.setAttribute('aria-label', `第 ${i + 1} 行${label}`);
      f.dataset.key = key;
      f.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.isComposing) return;
        e.preventDefault();
        if (key === 'len') focusRow(i, 'qty');
        else if (i + 1 < job.rows.length) focusRow(i + 1, 'len');
        else addRow();
      });
      return f;
    };
    const dia = el('select', { onchange: (e) => { r.dia = Number(e.target.value); changed(); } },
      new Option('不分', 0), ...DIAMETERS.map((d) => new Option(`Φ${d}`, d)));
    dia.value = r.dia; dia.setAttribute('aria-label', `第 ${i + 1} 行直径`);
    const del = el('button', { type: 'button', className: 'del', textContent: '×', onclick: () => {
      job.rows.splice(i, 1);
      if (!job.rows.length) job.rows.push(blank(r.dia));
      drawRows(); changed();
    } });
    del.setAttribute('aria-label', `删除第 ${i + 1} 行`);
    return el('div', {}, el('div', { className: 'row' }, field('len', '长度', 'decimal'), field('qty', '根数', 'numeric'), dia, del), el('p', { className: 'note' }));
  }));
}
function focusRow(i, key) { $('rows').children[i].querySelector(`[data-key=${key}]`).focus(); }
function addRow() {
  job.rows.push(blank(job.rows[job.rows.length - 1].dia));
  drawRows(); changed();
  focusRow(job.rows.length - 1, 'len');
}

function check() {
  const read = C.readRows(job.rows, activeStocks());
  read.notes.forEach((n, i) => {
    const box = $('rows').children[i], p = box.lastChild;
    p.textContent = n.text;
    p.className = `note${n.error ? ' error' : n.warn ? ' warn' : ''}`;
    // 正在填的那一行先不标红
    box.classList.toggle('bad', n.error && !box.contains(document.activeElement));
  });
  return read;
}
function changed() {
  cleared = null; $('clear').textContent = '清空';
  const read = check();
  status(read.count ? `要截 ${read.count} 根` : '');
  save();
}
$('rows').addEventListener('focusout', () => setTimeout(check));

$('add').addEventListener('click', addRow);
$('clear').addEventListener('click', () => {
  if (cleared) {
    job.rows = cleared; drawRows(); changed();
    return;
  }
  if (!job.rows.some((r) => r.len || r.qty)) return;
  const old = job.rows;
  job.rows = [blank()]; drawRows(); changed();
  cleared = old; $('clear').textContent = '撤销';
  status('料单已清空，点"撤销"可以找回');
});
for (const k of ['kerf', 'remnant']) {
  $(k).value = job[k];
  $(k).addEventListener('input', (e) => { job[k] = e.target.value; save(); });
}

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
  const stocks = activeStocks(), read = check();
  if (!stocks.length) return status('请至少选一种定尺', true);
  if (read.bad) {
    const i = read.notes.findIndex((n) => n.error);
    $('rows').children[i].classList.add('bad');
    $('rows').children[i].scrollIntoView({ block: 'center' });
    return status(`第 ${i + 1} 行：${read.notes[i].text}`, true);
  }
  if (!read.count) { focusRow(0, 'len'); return status('请先填要截的长度和根数', true); }
  const kerf = C.parseKerf(job.kerf);
  if (kerf === null) return status('锯口请填 0 到 100 毫米', true);
  const minRemnant = job.remnant.trim() && job.remnant.trim() !== '0' ? C.parseLength(job.remnant) : 0;
  if (minRemnant === null) return status('余料长度看不懂，请填毫米', true);

  busy = true; document.body.classList.add('busy');
  const n = read.groups.length, results = [];
  try {
    for (const g of read.groups) {
      status(n > 1 ? `正在计算 ${results.length + 1}/${n}…` : '正在计算…');
      const result = await runSolver({ pieces: g.pieces, stocks, kerf, minRemnant, timeMs: Math.max(1200, Math.min(3000, 9000 / n)) });
      if (!result.ok) throw new Error(result.error);
      results.push({ dia: g.dia, result });
    }
    text = C.planText(results, { kerf });
    drawPlan(results, { kerf, minRemnant });
    show(true);
    history.pushState({ plan: true }, '');
    status('');
  } catch (e) {
    console.error(e);
    status('没有算出来，请再试一次', true);
  } finally {
    busy = false; document.body.classList.remove('busy');
  }
});

// ---------- 方案 ----------
function drawPlan(results, { kerf, minRemnant }) {
  $('total').textContent = results.reduce((t, r) => t + r.result.totalBars, 0);
  $('output').replaceChildren(...results.map(({ dia, result: r }) => {
    const facts = [['原材总长', C.metersSum(r.totalStock)], ['需要总长', C.metersSum(r.required)],
      ['总损耗', C.metersSum(r.waste)], ['利用率', C.percent(r.utilization)], ['理论下限', C.metersSum(r.lowerBound)]];
    if (kerf) facts.push(['其中锯口', C.metersSum(r.kerfLoss)]);
    if (minRemnant) facts.push(['可用余料', C.metersSum(r.reusable)], ['废料', C.metersSum(r.scrap)]);
    const title = el('h2');
    if (results.length > 1 || dia) title.append(el('small', { textContent: `${C.diaName(dia) || '未填直径'}，共 ${r.totalBars} 根` }));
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
function show(plan) {
  $('input').hidden = $('navInput').hidden = plan;
  $('output').hidden = $('navOutput').hidden = $('totalBox').hidden = !plan;
  $('main').scrollTop = 0;
  if (!plan) changed();
}
$('back').addEventListener('click', () => history.back());
addEventListener('popstate', () => { if (!$('output').hidden) show(false); }); // 手机返回键也回到料单

$('copy').addEventListener('click', async () => {
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch {
    const t = el('textarea', { value: text, readOnly: true });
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
$('update').addEventListener('click', async () => {
  const reg = await navigator.serviceWorker?.getRegistration();
  if (!reg) return location.reload();
  status('正在检查更新…');
  try {
    await reg.update();
    const next = reg.installing || reg.waiting;
    if (!next) return status('已经是最新版');
    status('正在下载新版，完成后会自动刷新…');
    next.addEventListener('statechange', () => {
      if (next.state === 'activated') location.reload();
      if (next.state === 'redundant') status('更新没有成功，请稍后再试', true);
    });
  } catch { status('现在连不上网，稍后再试', true); }
});
if ('serviceWorker' in navigator && isSecureContext && location.protocol !== 'file:') {
  // 新版接管后刷新；料单已存在手机里，不会丢。正在看方案或打字时不打断
  if (navigator.serviceWorker.controller) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!busy && $('output').hidden && !document.activeElement?.matches('input')) location.reload();
    });
  }
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('离线缓存不可用', e));
}

fitToScreen(document.body);
drawStocks(); drawRows(); changed();
if (history.state?.plan) history.replaceState(null, '');
