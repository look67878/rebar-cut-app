'use strict';
const $ = (id) => document.getElementById(id);
const C = RebarCore;
const KEY = 'rebar-cut-job';

let job = { text: '', stock: 'both', other: '', kerf: '', remnant: '' };
try {
  const old = JSON.parse(localStorage.getItem(KEY)) || {};
  // 旧版是一行一行的格子，转成文字
  if (Array.isArray(old.rows)) old.text = old.rows.filter((r) => r.len || r.qty).map((r) => [r.dia || '', r.len, r.qty].join(' ').trim()).join('\n');
  for (const k of Object.keys(job)) if (typeof old[k] === 'string') job[k] = old[k];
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
  $('summary').textContent = read.groups.map((g) => `${C.diaName(g.dia) || '未分直径'}：${g.pieces.length} 种 ${g.pieces.reduce((t, p) => t + p.qty, 0)} 根`).join('，');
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
function replaceList(value, message) {
  const old = job.text;
  job.text = list.value = value;
  list.scrollTop = 0;
  changed();
  if (old.trim() && old !== value) { previous = old; $('clear').textContent = '撤销'; }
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
    job.text = list.value = previous;
    return changed();
  }
  if (job.text.trim()) replaceList('', '料单已清空，点"撤销"可以找回');
});

for (const k of ['stock', 'other', 'kerf', 'remnant']) {
  $(k).value = job[k];
  $(k).addEventListener('input', (e) => { job[k] = e.target.value; $('otherBox').hidden = job.stock !== 'other'; check(); save(); });
}
$('otherBox').hidden = job.stock !== 'other';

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
  if (!stocks.length) return status('定尺请填 1 到 100 米，例如 9000 10000', true);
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
    if (kerf) facts.push(['其中锯缝', C.metersSum(r.kerfLoss)]);
    if (minRemnant) facts.push(['可用余料', C.metersSum(r.reusable)], ['废料', C.metersSum(r.scrap)]);
    const title = el('h2');
    if (results.length > 1 || dia) title.append(el('small', { textContent: `${C.diaName(dia) || '未分直径'}，共 ${r.totalBars} 根` }));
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
      if (!busy && $('output').hidden && !document.activeElement?.matches('input, textarea')) location.reload();
    });
  }
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('离线缓存不可用', e));
}

fitToScreen(document.body);
changed();
if (history.state?.plan) history.replaceState(null, '');
