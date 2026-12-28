// 钢筋下料求解器：一维下料问题，多种定尺，目标是用掉的原材总长最短。
//
// 1. 列生成求线性规划 → 得到严格的理论下限
// 2. 线性规划取整 + 余下部分反复重解（多次随机），另有最佳填充法兜底
// 3. 还没碰到下限时，用对偶价格剪枝做穷举：要么找到更省的，要么证明没有
// 4. 总长不变的前提下，减少截法种类，其次减少根数
//
// 内部长度单位是 0.1 mm 的整数。锯口：n 段最少锯 n-1 刀，
// 所以「Σ(长+锯口) ≤ 定尺+锯口」就是放得下的条件。
(function (root) {
'use strict';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };
const EPS = 1e-7;

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- 背包：给定每种料的价值，求每种定尺里价值最高的截法 ----------
// 一次动态规划同时得到所有定尺的答案。stocks 按长度升序。
function knapsack(P, r, y) {
  const { w, caps } = P, C = caps[caps.length - 1];
  const f = new Float64Array(C + 1), chunks = [];
  for (let i = 0; i < w.length; i++) {
    if (y[i] <= EPS || !r[i]) continue;
    let n = Math.min(r[i], Math.floor(C / w[i]));
    for (let k = 1; n > 0; k *= 2) {
      const q = Math.min(k, n); n -= q;
      const W = q * w[i], V = q * y[i];
      if (W > C) continue;
      const took = new Uint8Array(C + 1);
      for (let c = C; c >= W; c--) {
        const v = f[c - W] + V;
        if (v > f[c] + 1e-12) { f[c] = v; took[c] = 1; }
      }
      chunks.push({ i, q, W, took });
    }
  }
  return caps.map((cap) => {
    const a = new Array(w.length).fill(0);
    let c = cap;
    for (let k = chunks.length - 1; k >= 0; k--) {
      if (chunks[k].took[c]) { a[chunks[k].i] += chunks[k].q; c -= chunks[k].W; }
    }
    return { a, value: f[cap] };
  });
}

// 限步数的分支搜索，很快，用来找能改进的截法；找不到时再用上面的精确背包确认
function quickKnapsack(P, r, y, steps) {
  const { w, caps } = P, ord = [];
  for (let i = 0; i < w.length; i++) if (r[i] && y[i] > EPS) ord.push(i);
  ord.sort((a, b) => y[b] / w[b] - y[a] / w[a]);
  const n = ord.length;
  return caps.map((cap) => {
    const a = new Array(w.length).fill(0);
    let best = 0, bestA = a.slice(), left = steps;
    const rec = (k, room, val) => {
      if (val > best + 1e-9) { best = val; bestA = a.slice(); }
      if (k === n || --left < 0) return;
      const i = ord[k];
      if (val + room * y[i] / w[i] <= best + 1e-9) return;
      for (let q = Math.min(r[i], Math.floor(room / w[i])); q >= 0; q--) {
        a[i] = q;
        rec(k + 1, room - q * w[i], val + q * y[i]);
        if (left < 0) break;
      }
      a[i] = 0;
    };
    rec(0, cap, 0);
    return { a: bestA, value: best };
  });
}

// ---------- 列生成 ----------
// 返回 lb（严格下限）、y（对任何子需求都有效的对偶价格）、cols/x（分数解）
function solveLP(P, r, pool, deadline) {
  const { w, caps, L } = P;
  const idx = [];
  r.forEach((d, i) => { if (d > 0) idx.push(i); });
  const m = idx.length;
  const pos = new Map(idx.map((i, k) => [i, k]));
  const cols = [], seen = new Set();
  const addCol = (a, s) => {
    const key = s + ':' + a.join();
    if (seen.has(key)) return -1;
    seen.add(key);
    cols.push({ a, s, cost: L[s], v: idx.map((i) => a[i]) });
    return cols.length - 1;
  };
  // 初始基：每种料单独截
  const basis = idx.map((i) => {
    let best = null;
    caps.forEach((cap, s) => {
      const n = Math.min(r[i], Math.floor(cap / w[i]));
      if (n > 0 && (!best || L[s] / n < L[best.s] / best.n)) best = { s, n };
    });
    const a = new Array(w.length).fill(0); a[i] = best.n;
    return addCol(a, best.s);
  });
  for (const c of pool.values()) {
    let ok = true, any = false;
    for (let i = 0; i < w.length; i++) if (c.a[i]) { any = true; if (c.a[i] > r[i]) { ok = false; break; } }
    if (ok && any) addCol(c.a, c.s);
  }
  // 基里负数 -(k+1) 表示第 k 种料的「多截」松弛列
  const colVec = (j) => {
    if (j >= 0) return cols[j].v;
    const v = new Array(m).fill(0); v[-j - 1] = -1; return v;
  };
  let Binv, xB;
  const refactor = () => {
    const M = [];
    for (let i = 0; i < m; i++) { M.push(new Float64Array(2 * m)); M[i][m + i] = 1; }
    basis.forEach((j, k) => { const v = colVec(j); for (let i = 0; i < m; i++) M[i][k] = v[i]; });
    for (let k = 0; k < m; k++) {
      let p = k;
      for (let i = k + 1; i < m; i++) if (Math.abs(M[i][k]) > Math.abs(M[p][k])) p = i;
      if (Math.abs(M[p][k]) < 1e-11) return false;
      [M[k], M[p]] = [M[p], M[k]];
      const d = M[k][k];
      for (let c = 0; c < 2 * m; c++) M[k][c] /= d;
      for (let i = 0; i < m; i++) {
        const f = M[i][k];
        if (i !== k && f) for (let c = 0; c < 2 * m; c++) M[i][c] -= f * M[k][c];
      }
    }
    Binv = M.map((row) => row.slice(m));
    xB = Binv.map((row) => { let t = 0; for (let i = 0; i < m; i++) t += row[i] * r[idx[i]]; return t; });
    return true;
  };
  refactor();
  let lb = 0, bestY = new Array(w.length).fill(0);
  const y = new Float64Array(m);
  for (let it = 0; it < 4000; it++) {
    if (it && it % 40 === 0 && !refactor()) break;
    y.fill(0);
    for (let k = 0; k < m; k++) {
      const c = basis[k] >= 0 ? cols[basis[k]].cost : 0;
      if (c) for (let i = 0; i < m; i++) y[i] += c * Binv[k][i];
    }
    // 先看现成的列，再快速找新截法，最后才用精确背包
    let enter = null, best = -1e-5;
    const price = (k, s) => {
      const rc = L[s] - k.value;
      if (rc >= -1e-5) return;
      const j = addCol(k.a, s);
      if (j < 0) return;
      pool.set(s + ':' + k.a.join(), { a: k.a, s });
      if (rc < best) { best = rc; enter = j; }
    };
    for (let k = 0; k < m; k++) if (y[k] < best) { best = y[k]; enter = -k - 1; }
    for (let j = 0; j < cols.length; j++) {
      const v = cols[j].v; let rc = cols[j].cost;
      for (let i = 0; i < m; i++) if (v[i]) rc -= v[i] * y[i];
      if (rc < best) { best = rc; enter = j; }
    }
    if (enter === null) {
      if (now() > deadline) break;
      const full = new Array(w.length).fill(0);
      idx.forEach((i, k) => { full[i] = Math.max(0, y[k]); });
      quickKnapsack(P, r, full, 1500).forEach(price);
      if (enter === null) {
        const ks = knapsack(P, r, full);
        let scale = 1, bound = 0;
        ks.forEach((k, s) => { if (k.value > 0) scale = Math.min(scale, L[s] / k.value); });
        idx.forEach((i) => { bound += full[i] * scale * r[i]; });
        if (bound > lb) { lb = bound; bestY = full.map((v) => v * scale); }
        ks.forEach(price);
        if (enter === null) break;
      }
    }
    const v = colVec(enter), dir = new Float64Array(m);
    for (let k = 0; k < m; k++) { let t = 0; for (let i = 0; i < m; i++) t += Binv[k][i] * v[i]; dir[k] = t; }
    let leave = -1, theta = Infinity;
    for (let k = 0; k < m; k++) {
      if (dir[k] <= 1e-9) continue;
      const t = Math.max(0, xB[k]) / dir[k];
      if (t < theta - 1e-10 || (t < theta + 1e-10 && dir[k] > dir[leave])) { theta = Math.min(t, theta); leave = k; }
    }
    if (leave < 0) break;
    const d = dir[leave];
    for (let i = 0; i < m; i++) Binv[leave][i] /= d;
    for (let k = 0; k < m; k++) {
      if (k === leave) continue;
      const f = dir[k]; if (!f) continue;
      for (let i = 0; i < m; i++) Binv[k][i] -= f * Binv[leave][i];
      xB[k] -= f * theta;
    }
    xB[leave] = theta; basis[leave] = enter;
  }
  const out = [];
  basis.forEach((j, k) => { if (j >= 0 && xB[k] > 1e-7) out.push({ a: cols[j].a, s: cols[j].s, x: xB[k] }); });
  return { lb, y: bestY, sol: out };
}

// ---------- 方案的整理与比较 ----------
const weightOf = (P, a) => a.reduce((t, n, i) => t + n * P.w[i], 0);

function normalize(P, plan) {
  const map = new Map();
  for (const p of plan) {
    if (!p.n) continue;
    const W = weightOf(P, p.a);
    if (!W) continue;
    const s = P.caps.findIndex((c) => c >= W); // 能用短的就不用长的
    const key = s + ':' + p.a.join();
    if (map.has(key)) map.get(key).n += p.n;
    else map.set(key, { a: p.a, s, n: p.n });
  }
  return [...map.values()];
}
function measure(P, plan) {
  let total = 0, bars = 0;
  for (const p of plan) { total += p.n * P.L[p.s]; bars += p.n; }
  return { total, kinds: plan.length, bars };
}
function better(P, a, b) {
  if (!b) return true;
  const x = measure(P, a), y = measure(P, b);
  return (x.total - y.total || x.kinds - y.kinds || x.bars - y.bars) < 0;
}
const maxTimes = (a, r) => {
  let t = Infinity;
  for (let i = 0; i < a.length; i++) if (a[i]) t = Math.min(t, Math.floor(r[i] / a[i]));
  return t === Infinity ? 0 : t;
};
const take = (r, a, n) => { for (let i = 0; i < r.length; i++) r[i] -= n * a[i]; };

// ---------- 兜底：每次把一根料填到最满，相同截法尽量重复 ----------
function bestFill(P, d) {
  const r = d.slice(), plan = [];
  while (r.some((v) => v > 0)) {
    const ks = quickKnapsack(P, r, P.w.map((v) => v * (1 + 1e-4 * v / P.w[0])), 3000);
    let best = 0, rate = -1;
    ks.forEach((k, s) => { const u = weightOf(P, k.a) / P.L[s]; if (u > rate + 1e-9) { rate = u; best = s; } });
    const n = maxTimes(ks[best].a, r);
    plan.push({ a: ks[best].a, s: best, n });
    take(r, ks[best].a, n);
  }
  return normalize(P, plan);
}
function firstFit(P, d) { // 从长到短，放进第一根放得下的 12 米
  const top = P.caps.length - 1, bars = [];
  d.forEach((q, i) => {
    let left = q;
    for (const b of bars) {
      if (!left) break;
      const k = Math.min(Math.floor(b.room / P.w[i]), Math.floor(left / b.n));
      if (k > 0) { b.a[i] += k; b.room -= k * P.w[i]; left -= k * b.n; }
    }
    const per = Math.floor(P.caps[top] / P.w[i]);
    for (const [k, n] of [[per, Math.floor(left / per)], [left % per, 1]]) {
      if (!k || !n) continue;
      const a = new Array(d.length).fill(0); a[i] = k;
      bars.push({ a, n, room: P.caps[top] - k * P.w[i] });
    }
  });
  return normalize(P, bars.map((b) => ({ a: b.a, s: top, n: b.n })));
}

// ---------- 线性规划取整，余下的再解 ----------
function dive(P, d, first, pool, rng, deadline, limit) {
  const r = d.slice(), plan = [];
  let lp = first, used = 0;
  while (true) {
    const sol = lp.sol.slice().sort((a, b) => b.x - a.x);
    let moved = false;
    for (const c of sol) {
      const n = Math.min(Math.floor(c.x + 1e-6), maxTimes(c.a, r));
      if (n > 0) { plan.push({ a: c.a, s: c.s, n }); take(r, c.a, n); used += n * P.L[c.s]; moved = true; }
    }
    if (r.every((v) => v <= 0)) break;
    if (!moved || rng) {
      let pick = null, score = -1;
      for (const c of sol) {
        if (maxTimes(c.a, r) < 1) continue;
        const v = (c.x - Math.floor(c.x + 1e-6)) * (rng ? 0.3 + rng() : 1);
        if (v > score) { score = v; pick = c; }
      }
      if (pick) { plan.push({ a: pick.a, s: pick.s, n: 1 }); take(r, pick.a, 1); used += P.L[pick.s]; }
      else if (!moved) return null;
    }
    if (r.every((v) => v <= 0)) break;
    // 时间到了：前面取整的部分已经很省，余下的直接填满，不要整个作废
    if (now() > deadline) return normalize(P, plan.concat(bestFill(P, r)));
    lp = solveLP(P, r, pool, deadline);
    if (used + lp.lb > limit + 1e-3) return null;
    if (!lp.sol.length) return null;
  }
  return normalize(P, plan);
}

// ---------- 列出「浪费代价」不超过 slack 的截法 ----------
// 代价 = 定尺 − Σ价格，恒 ≥ 0；一个方案所有代价之和 = 总长 − 价格下限
function enumerate(P, r, y, slack, opt) {
  const m = r.length, { w, caps, L } = P;
  const dens = new Float64Array(m + 1), minW = new Float64Array(m + 1).fill(Infinity);
  for (let i = m - 1; i >= 0; i--) {
    dens[i] = r[i] ? Math.max(dens[i + 1], y[i] / w[i]) : dens[i + 1];
    minW[i] = r[i] ? Math.min(minW[i + 1], w[i]) : minW[i + 1];
  }
  const out = [], a = new Array(m).fill(0);
  let steps = 0, complete = true;
  const topS = caps.length - 1;
  for (let s = 0; s <= topS; s++) {
    const need = L[s] - slack - 1e-3;
    const rec = (i, room, val) => {
      if (!complete) return;
      if (++steps > opt.steps || out.length >= opt.max || ((steps & 1023) === 0 && now() > opt.deadline)) { complete = false; return; }
      if (val + room * dens[i] < need) return;
      if (i === m || room < minW[i]) {
        const W = caps[s] - room;
        if (!W || (s > 0 && W <= caps[s - 1])) return; // 短一档就放得下
        if (opt.maximal) for (let k = 0; k < m; k++) if (r[k] > a[k] && w[k] <= room) return;
        if (val >= need) out.push({ a: a.slice(), s, rc: Math.max(0, L[s] - val) });
        return;
      }
      const lo = i === opt.must ? 1 : 0;
      for (let n = Math.min(r[i], Math.floor(room / w[i])); n >= lo; n--) {
        a[i] = n;
        rec(i + 1, room - n * w[i], val + n * y[i]);
      }
      a[i] = 0;
    };
    rec(0, caps[s], 0);
  }
  return { out, complete };
}

// ---------- 穷举：总长能不能做到 T？返回方案 / null（证明不能）/ undefined（没算完） ----------
function exact(P, d, y, T, deadline) {
  const value = (r) => r.reduce((t, n, i) => t + n * y[i], 0);
  const failed = new Map(), r = d.slice(), path = [];
  let sure = true, stop = false;
  const rec = (slack, depth) => {
    const must = r.findIndex((v) => v > 0);
    if (must < 0) return true;
    if (now() > deadline || depth > 3000) { stop = true; return false; }
    const key = r.join();
    if (failed.has(key) && failed.get(key) >= slack - 1e-3) return false;
    const { out, complete } = enumerate(P, r, y, slack, { must, maximal: true, max: 20000, steps: 400000, deadline });
    if (!complete) sure = false;
    out.sort((p, q) => p.rc - q.rc);
    for (const p of out) {
      take(r, p.a, 1); path.push(p);
      if (rec(slack - p.rc, depth + 1)) return true;
      path.pop(); take(r, p.a, -1);
      if (stop) return false;
    }
    if (failed.size < 300000) failed.set(key, slack);
    return false;
  };
  const slack = T - value(d);
  if (slack < -1e-3) return null;
  if (rec(slack, 0)) return normalize(P, path.map((p) => ({ a: p.a, s: p.s, n: 1 })));
  return stop || !sure ? undefined : null;
}

// ---------- 局部重排：抽出一部分料，看能不能用更短的总长截出来 ----------
// 大料单整体穷举太慢，抽出十来根再穷举就很快；浪费多的截法更容易被抽中
function repack(P, d, y, plan, step, rng, deadline) {
  const cost = (p) => P.L[p.s] - p.a.reduce((t, n, i) => t + n * y[i], 0);
  const left = plan.map((p) => ({ ...p, rc: cost(p) }));
  const sub = new Array(d.length).fill(0), size = 5 + Math.floor(rng() * 12);
  let T = -step, value = 0;
  for (let k = 0; k < size; k++) {
    let sum = 0;
    for (const p of left) if (p.n) sum += (p.rc + step / 20) * Math.sqrt(p.n);
    let pick = rng() * sum, c = null;
    for (const p of left) if (p.n) { c = p; pick -= (p.rc + step / 20) * Math.sqrt(p.n); if (pick <= 0) break; }
    if (!c) break;
    c.n--; take(sub, c.a, -1); T += P.L[c.s]; value += P.L[c.s] - c.rc;
  }
  if (T < value - 1e-3) return null; // 抽出来的浪费还不够省下一档
  const got = exact(P, sub, y, T, deadline);
  return got ? normalize(P, left.concat(got)) : null;
}

// ---------- 总长不超过 T，尽量用少的截法 ----------
function fewKinds(P, d, y, T, pats, rng, maxKinds) {
  const r = d.slice(), plan = [];
  let slack = T; d.forEach((n, i) => { slack -= n * y[i]; });
  while (r.some((v) => v > 0)) {
    if (plan.length >= maxKinds) return null;
    let pick = null, best = 0, times = 0;
    for (const p of pats) {
      let n = maxTimes(p.a, r);
      if (!n) continue;
      if (p.rc > 1e-6) n = Math.min(n, Math.floor((slack + 1e-3) / p.rc));
      if (n < 1) continue;
      const score = n * P.L[p.s] * (0.4 + rng()) / (1 + 2 * p.rc * n / (slack + 1));
      if (score > best) { best = score; pick = p; times = n; }
    }
    if (!pick) return null;
    plan.push({ a: pick.a, s: pick.s, n: times });
    take(r, pick.a, times);
    slack -= times * pick.rc;
  }
  return normalize(P, plan);
}

function simplify(P, d, y, plan, pool, rng, deadline) {
  let best = plan, idle = 0;
  const T = measure(P, best).total;
  // 整单重排
  let slack = T; d.forEach((n, i) => { slack -= n * y[i]; });
  const all = enumerate(P, d, y, slack, { max: 1500, steps: 200000, deadline }).out;
  for (const c of pool.values()) {
    if (maxTimes(c.a, d) < 1) continue;
    all.push({ a: c.a, s: c.s, rc: Math.max(0, P.L[c.s] - c.a.reduce((t, n, i) => t + n * y[i], 0)) });
  }
  const until = Math.min(deadline, now() + (deadline - now()) * 0.4);
  for (let k = 0; k < 400 && now() < until; k++) {
    const p = fewKinds(P, d, y, T, all, rng, best.length);
    if (p && better(P, p, best)) best = p;
  }
  // 每次挑几种截法合起来重排
  while (idle < 250 && best.length > 1 && now() < deadline) {
    idle++;
    const k = Math.min(best.length, 2 + Math.floor(rng() * 4));
    const mix = best.slice();
    for (let i = 0; i < k; i++) { const j = i + Math.floor(rng() * (mix.length - i)); [mix[i], mix[j]] = [mix[j], mix[i]]; }
    const part = mix.slice(0, k), rest = mix.slice(k);
    const sub = new Array(d.length).fill(0);
    for (const p of part) take(sub, p.a, -p.n);
    const Tsub = measure(P, part).total;
    let sl = Tsub; sub.forEach((n, i) => { sl -= n * y[i]; });
    const pats = enumerate(P, sub, y, sl, { max: 1200, steps: 60000, deadline }).out;
    for (let t = 0; t < 12; t++) {
      const p = fewKinds(P, sub, y, Tsub, pats, rng, k);
      if (!p) continue;
      const cand = normalize(P, rest.concat(p));
      if (better(P, cand, best)) { best = cand; idle = 0; break; }
    }
  }
  return best;
}

// 不小于 v 的、定尺能凑出来的最短总长（例如 9 米和 12 米只能凑出 3 米的倍数）
function roundUp(L, v) {
  const g = L.reduce(gcd), u = L.map((x) => x / g);
  const k = Math.max(0, Math.ceil((v - 0.01) / g)), N = k + u[0];
  if (N > 3e6) return k * g;
  const ok = new Uint8Array(N + 1); ok[0] = 1;
  for (const x of u) for (let i = x; i <= N; i++) if (ok[i - x]) ok[i] = 1;
  for (let i = k; i <= N; i++) if (ok[i]) return i * g;
  return k * g;
}

/**
 * @param {{pieces:{length:number,qty:number}[], stocks:number[], kerf?:number, minRemnant?:number, timeMs?:number}} job 长度单位 mm
 */
function solve(job) {
  const t0 = now(), budget = job.timeMs || 2500, U = 10;
  const kerf = Math.round((job.kerf || 0) * U);
  const L = [...new Set((job.stocks || []).map((s) => Math.round(s * U)))].filter((s) => s > 0).sort((a, b) => a - b);
  const byLen = new Map();
  for (const p of job.pieces || []) {
    const l = Math.round(p.length * U);
    if (l > 0 && p.qty > 0) byLen.set(l, (byLen.get(l) || 0) + p.qty);
  }
  if (!L.length) return { ok: false, error: 'no-stock' };
  if (!byLen.size) return { ok: false, error: 'no-pieces' };
  const len = [...byLen.keys()].sort((a, b) => b - a);
  const tooLong = len.filter((l) => l > L[L.length - 1]);
  if (tooLong.length) return { ok: false, error: 'too-long', lengths: tooLong.map((l) => l / U) };

  const d = len.map((l) => byLen.get(l));
  const g = len.map((l) => l + kerf).reduce(gcd);
  const P = { L, w: len.map((l) => (l + kerf) / g), caps: L.map((s) => Math.floor((s + kerf) / g)) };
  const rng = makeRng(20261228), pool = new Map();

  let best = firstFit(P, d);
  const fill = bestFill(P, d);
  if (better(P, fill, best)) best = fill;
  for (const p of best.concat(fill)) pool.set(p.s + ':' + p.a.join(), { a: p.a, s: p.s });
  const lp = solveLP(P, d, pool, t0 + budget * 0.4);
  const need = len.reduce((t, l, i) => t + l * d[i], 0);
  let lb = roundUp(L, Math.max(lp.lb, need));
  const total = () => measure(P, best).total;

  const tDive = t0 + budget * 0.55;
  for (let k = 0; k < 60 && total() > lb && now() < tDive; k++) {
    const p = dive(P, d, lp, pool, k ? rng : null, tDive, total());
    if (p && better(P, p, best)) best = p;
  }
  // 整体穷举：找到就是最优，证明没有就把下限抬高一档
  const prove = (until) => {
    while (total() > lb && now() < until) {
      const p = exact(P, d, lp.y, lb, until);
      if (p) best = p;
      else if (p === null) lb = roundUp(L, lb + 1);
      else break;
    }
  };
  const tExact = t0 + budget * 0.8, step = L.reduce(gcd);
  prove(Math.min(tExact, now() + budget * 0.08));
  const tRepack = now() + (tExact - now()) * 0.7;
  while (total() > lb && now() < tRepack) {
    const p = repack(P, d, lp.y, best, step, rng, Math.min(tRepack, now() + budget * 0.02));
    if (p && total() > measure(P, p).total) best = p;
  }
  prove(tExact);
  best = simplify(P, d, lp.y, best, pool, rng, t0 + budget);

  const minRemnant = Math.round((job.minRemnant || 0) * U);
  const patterns = best.map((p) => {
    const cuts = [];
    p.a.forEach((n, i) => { for (let k = 0; k < n; k++) cuts.push(len[i] / U); });
    const sum = p.a.reduce((t, n, i) => t + n * len[i], 0);
    const rest = Math.max(0, L[p.s] - sum - cuts.length * kerf);
    return { stock: L[p.s] / U, count: p.n, cuts, remnant: rest / U, reusable: minRemnant > 0 && rest >= minRemnant };
  }).sort((a, b) => b.count - a.count || b.stock - a.stock || a.remnant - b.remnant);
  const T = total();
  let offcut = 0, reusable = 0;
  for (const p of patterns) {
    const v = Math.round(p.remnant * U) * p.count;
    offcut += v; if (p.reusable) reusable += v;
  }
  return {
    ok: true, patterns,
    bars: L.map((s, i) => ({ stock: s / U, count: best.reduce((t, p) => t + (p.s === i ? p.n : 0), 0) })),
    totalBars: best.reduce((t, p) => t + p.n, 0),
    totalStock: T / U, required: need / U,
    waste: (T - need) / U,            // = 锯口 + 可用余料 + 废料
    kerfLoss: (T - need - offcut) / U, reusable: reusable / U, scrap: (offcut - reusable) / U,
    utilization: need / T, lowerBound: lb / U, optimal: T <= lb, ms: now() - t0,
  };
}

root.RebarSolver = { solve };
if (typeof module !== 'undefined' && module.exports) module.exports = { solve };
})(typeof globalThis !== 'undefined' ? globalThis : self);
