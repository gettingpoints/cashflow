(function () {
  'use strict';
  var DATA = null, state = {}, defaults = {}, selWeek = 0, view = 'week';
  var $ = function (id) { return document.getElementById(id); };

  // ---------- 格式 ----------
  var nf = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 0 });
  function signed(n) { return (n > 0 ? '+' : '') + money(n); }
  function money(n) { var v = Math.round(n); return (v < 0 ? '−' : '') + nf.format(Math.abs(v)); }
  function wan(n) { // 以「萬」顯示
    var a = Math.abs(n) / 10000, s;
    if (a >= 10000) s = (a / 10000).toFixed(a >= 100000 ? 0 : 2).replace(/\.?0+$/, '') + ' 億';
    else s = nf.format(Math.round(a)) + ' 萬';
    return (n < 0 ? '−' : '') + s;
  }
  var WD = ['日', '一', '二', '三', '四', '五', '六'];
  function md(iso) { var p = iso.split('-'); return +p[1] + '/' + +p[2]; }
  function mdw(iso) { return md(iso) + '（' + WD[CF.dow(iso)] + '）'; }
  function ymdS(iso) { return iso.replace(/-/g, '/'); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  // ---------- 載入 ----------
  // ---------- 公司切換 ----------
  var COMPS = window.CASHFLOW_CONFIG.COMPANIES;
  var CUR = new URLSearchParams(location.search).get('c'), CACHE = {};
  if (!COMPS.some(function (c) { return c.key === CUR; })) CUR = COMPS[0].key;
  function compName(k) { var c = COMPS.filter(function (x) { return x.key === k; })[0]; return c ? c.name : ''; }
  function renderCompSeg() {
    var seg = $('compSeg');
    seg.hidden = COMPS.length < 2;
    seg.innerHTML = COMPS.map(function (c) {
      return '<button data-c="' + c.key + '" aria-pressed="' + (c.key === CUR) + '">' + esc(c.name) + '</button>';
    }).join('');
  }
  $('compSeg').addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) switchCompany(b.dataset.c); });
  function switchCompany(key, force) {
    if (key === CUR && !force && DATA) return;
    if (qBlocked('切換公司')) return;
    CUR = key; renderCompSeg();
    try { history.replaceState(null, '', '?c=' + encodeURIComponent(key)); } catch (e) {}
    if (CACHE[key] && !force) { init(CACHE[key]); return; }
    fetchCompany(key);
  }
  function fetchCompany(key) {
    $('app').hidden = true; $('error').style.display = 'none';
    $('loading').style.display = ''; $('loading').textContent = '讀取「' + compName(key) + '」的資料中…';
    window.backend('getData', [null, key], function (d) { if (CUR === key) init(d); }, function (e) { if (CUR === key) fail(e); });
  }
  function load() {
    renderCompSeg();
    fetchCompany(CUR);
  }
  function fail(e) {
    $('loading').style.display = 'none';
    var el = $('error'); el.style.display = 'block';
    var others = '<div class="btns">' + COMPS.map(function (c) {
      return '<button class="btn" data-c="' + c.key + '">' + (c.key === CUR ? '重新讀取「' : '切換到「') + esc(c.name) + '」</button>';
    }).join('') + '<button class="btn" id="failSwitch">換帳號</button></div>';
    el.innerHTML = '<h2>無法讀取' + (compName(CUR) ? '「' + esc(compName(CUR)) + '」的' : '') + '資料</h2><p>' + esc(e && e.message || e) + '</p>' + others;
    $('failSwitch').addEventListener('click', window.switchAccount);
    [].forEach.call(el.querySelectorAll('button[data-c]'), function (b) {
      b.addEventListener('click', function () { switchCompany(b.dataset.c, true); });
    });
  }
  function init(data, keep) {
    DATA = data;
    if (data.company) { CUR = data.company.key; CACHE[CUR] = data; renderCompSeg(); }
    if (!keep) { H.from = null; H.res = null; H.open = {}; selWeek = 0; }
    $('loading').style.display = 'none'; $('error').style.display = 'none';
    $('app').hidden = false;
    var s = data.settings;
    defaults = { weeks: 13, delay: s.arDelayDays || 0, thr: s.threshold || 0 };
    if (!keep) state = Object.assign({}, defaults);
    document.title = (s.company ? s.company + ' ' : '') + '現金流預估';
    $('title').textContent = document.title;
    $('genAt').textContent = '資料讀取於 ' + data.generatedAt;
    $('sheetLink').href = data.spreadsheetUrl || '#';
    var test = s.balanceSource !== '每日餘額';
    $('srcBadge').innerHTML = '<span class="badge' + (test ? ' test' : '') + '">餘額來源：' + esc(s.balanceSource) + (test ? '（測試）' : '') + '</span>';
    $('warnCard').hidden = true; $('warnList').innerHTML = '';
    if (data.warnings && data.warnings.length) {
      $('warnCard').hidden = false;
      $('warnList').innerHTML = data.warnings.slice(0, 30).map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') +
        (data.warnings.length > 30 ? '<li>…另有 ' + (data.warnings.length - 30) + ' 筆</li>' : '');
    }
    syncControls();
    render();
    if (tab === 'h') openHistory();
    if (tab === 'e') openEdit();
  }

  // ---------- 控制項 ----------
  function syncControls() {
    $('delay').value = String(state.delay);
    $('thr').value = state.thr;
  }
  $('delay').addEventListener('change', function () { state.delay = +this.value; render(); });
  $('thr').addEventListener('change', function () { state.thr = +this.value || 0; render(); });
  $('resetBtn').addEventListener('click', function () { state = Object.assign({}, defaults); selWeek = 0; syncControls(); render(); });
  $('reload').addEventListener('click', function () { if (qBlocked('重新讀取')) return; delete CACHE[CUR]; delete EC[CUR]; fetchCompany(CUR); });

  var R = null;
  function render() {
    try {
      R = CF.build(DATA, { weeks: state.weeks, threshold: state.thr, arDelayDays: state.delay, arFactor: 1 });
    } catch (e) { fail(e); return; }
    if (!R.credit || !R.summary || !('lowestLiquidity' in R.summary) || !CF.ledgerItems) {
      fail({ message: 'engine.js 是舊版，請重新整理網頁；還是一樣的話，請確認檔案都上傳了。' }); return;
    }
    $('anchorInfo').textContent = R.intraday
      ? '今天 ' + md(R.anchor.date) + ' 即時餘額 ' + money(R.anchor.amount) + (R.prevBal ? '　·　前日（' + md(R.prevBal.date) + '）實際 ' + money(R.prevBal.amount) : '')
      : '起點：' + ymdS(R.anchor.date) + ' 實際餘額 ' + money(R.anchor.amount) +
        (R.pendingToday ? '　·　今天（' + md(R.pendingToday.date) + '）餘額尚未更新，今天的收付款列入預估' : '');
    if (selWeek >= periods().length) selWeek = 0;
    try {
      renderKpis(); renderBalance(); renderFlows(); renderTable(); renderDetail(); renderCredit(); renderTerm(); renderUsd();
    } catch (e) { fail({ message: '網頁繪製失敗：' + (e && e.message || e) }); }
  }

  // ---------- KPI ----------
  function renderKpis() {
    var S = R.summary, thr = R.threshold;
    var net = S.closing - S.opening;
    var tiles = [
      { k: '期末預估餘額', v: money(S.closing), d: ymdS(R.end) + '　淨' + (net >= 0 ? '流入 ' : '流出 ') + wan(Math.abs(net)) },
      { k: '期間最低餘額', v: money(S.lowest.close), d: mdw(S.lowest.date), cls: S.lowest.close < thr ? 'alert' : '' },
      { k: '首次低於警示水位', v: S.firstBreach ? mdw(S.firstBreach.date) : '未低於', d: S.firstBreach ? '當日餘額 ' + money(S.firstBreach.close) : '警示水位 ' + wan(thr), cls: S.firstBreach ? 'alert' : 'ok' },
      { k: '期間總流入 / 總流出', v: wan(S.inflow) + ' / ' + wan(S.outflow), d: state.weeks + ' 週合計' },
      S.creditCount
        ? { k: '未動用短期融資額度', v: money(S.creditHeadroom), d: '' }
        : { k: '未動用短期融資額度', v: '—', d: '在資料維護的「融資」填入後顯示' }
    ];
    $('kpis').innerHTML = tiles.map(function (t) {
      return '<div class="kpi ' + (t.cls || '') + '"><div class="k">' + t.k + '</div><div class="v num">' + t.v + '</div><div class="d num">' + t.d + '</div></div>';
    }).join('');
  }

  // ---------- 圖表共用 ----------
  function niceTicks(lo, hi, n) {
    var span = hi - lo || 1, step = Math.pow(10, Math.floor(Math.log10(span / n)));
    var err = span / n / step;
    step *= err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1;
    var t = [], s = Math.floor(lo / step) * step;
    for (var v = s; v <= hi + step * .001; v += step) t.push(Math.round(v));
    if (t[t.length - 1] < hi) t.push(t[t.length - 1] + step);
    return t;
  }
  function svgEl(w, h) { return '<svg viewBox="0 0 ' + w + ' ' + h + '" height="' + h + '" role="img">'; }
  function placeTip(tip, box, x, y) {
    var bw = box.clientWidth, tw = tip.offsetWidth, th = tip.offsetHeight;
    var left = x + 14; if (left + tw > bw) left = x - tw - 14; if (left < 0) left = 0;
    var top = y - th - 10; if (top < 0) top = y + 14;
    tip.style.left = left + 'px'; tip.style.top = top + 'px'; tip.style.opacity = 1;
  }

  // ---------- 餘額折線圖 ----------
  function renderBalance() {
    var pts = [{ date: R.intraday && R.prevBal ? R.prevBal.date : R.anchor.date, close: R.openBal, inflow: 0, outflow: 0, anchor: true }].concat(R.daily);
    // 短期融資的撥款與到期還款（中長期不標）：依日期彙總，畫在圖表下緣的標記列
    var loanBy = {}, loanDays = [];
    R.events.forEach(function (e) {
      if (e.group !== 'loan' || (e.cat !== '銀行借款' && e.cat !== '銀行還款')) return;
      var g = loanBy[e.date]; if (!g) { g = loanBy[e.date] = { date: e.date, draw: 0, repay: 0, items: [] }; loanDays.push(g); }
      if (e.amount > 0) g.draw += e.amount; else g.repay -= e.amount;
      g.items.push(e);
    });
    var LANE = loanDays.length ? 50 : 0;
    var box = $('balChart'), W = Math.max(320, box.clientWidth), H = 280 + LANE;
    var m = { l: 64, r: 16, t: 16, b: 28 + LANE }, iw = W - m.l - m.r, ih = H - m.t - m.b;
    var vals = pts.map(function (p) { return p.close; }).concat([R.threshold]);
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
    lo = Math.min(0, lo);
    var ticks = niceTicks(lo, hi, 5); lo = ticks[0]; hi = ticks[ticks.length - 1];
    var x = function (i) { return m.l + (pts.length < 2 ? 0 : i / (pts.length - 1) * iw); };
    var y = function (v) { return m.t + (1 - (v - lo) / (hi - lo)) * ih; };
    var s = svgEl(W, H);
    // 低於警示區
    s += '<rect x="' + m.l + '" y="' + y(R.threshold) + '" width="' + iw + '" height="' + Math.max(0, y(lo) - y(R.threshold)) + '" fill="var(--critical-bg)"/>';
    ticks.forEach(function (t) {
      s += '<line x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + y(t) + '" y2="' + y(t) + '" stroke="' + (t === 0 ? 'var(--text-3)' : 'var(--grid)') + '" stroke-width="1"/>';
      s += '<text x="' + (m.l - 8) + '" y="' + (y(t) + 4) + '" text-anchor="end" class="num">' + wan(t) + '</text>';
    });
    // x 軸：每週一
    var every = Math.max(1, Math.ceil(44 / (7 * iw / Math.max(1, pts.length - 1)))), mon = 0;
    pts.forEach(function (p, i) {
      if (!p.anchor && CF.dow(p.date) === 1) {
        if (mon++ % every === 0) s += '<text x="' + x(i) + '" y="' + (H - 8) + '" text-anchor="middle">' + md(p.date) + '</text>';
        s += '<line x1="' + x(i) + '" x2="' + x(i) + '" y1="' + (H - m.b) + '" y2="' + (H - m.b + 4) + '" stroke="var(--text-3)"/>';
      }
    });
    s += '<line x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + y(R.threshold) + '" y2="' + y(R.threshold) + '" stroke="var(--critical)" stroke-width="1.5" stroke-dasharray="5 4"/>';
    s += '<text x="' + (W - m.r) + '" y="' + (y(R.threshold) - 6) + '" text-anchor="end" style="fill:var(--critical)">警示 ' + wan(R.threshold) + '</text>';
    // 階梯線（餘額在每日收付後跳動）
    var d = 'M' + x(0) + ' ' + y(pts[0].close);
    for (var i = 1; i < pts.length; i++) d += 'H' + x(i) + 'V' + y(pts[i].close);
    s += '<path d="' + d + '" fill="none" stroke="var(--series-1)" stroke-width="2" stroke-linejoin="round"/>';
    // 最低點標示
    var li = 0; pts.forEach(function (p, i) { if (p.close < pts[li].close) li = i; });
    s += '<circle cx="' + x(li) + '" cy="' + y(pts[li].close) + '" r="4.5" fill="var(--series-1)" stroke="var(--surface)" stroke-width="2"/>';
    var lx = x(li), anchorEnd = lx > W - 140;
    s += '<text x="' + (lx + (anchorEnd ? -8 : 8)) + '" y="' + (y(pts[li].close) + 16) + '" text-anchor="' + (anchorEnd ? 'end' : 'start') + '" style="fill:var(--text-2)" class="num">最低 ' + wan(pts[li].close) + '（' + md(pts[li].date) + '）</text>';
    if (LANE) {
      var ly = H - m.b + 8, lh = 40, lastR = [-1e9, -1e9, -1e9]; // 三列各自記住上一個文字的右緣：上、下、置中
      s += '<rect x="' + m.l + '" y="' + ly + '" width="' + iw + '" height="' + lh + '" rx="4" fill="var(--surface-2)"/>';
      s += '<text x="' + (m.l - 8) + '" y="' + (ly + lh / 2 + 4) + '" text-anchor="end">短期融資</text>';
      var tri = function (cx, cy, up, fill) { // 借款＝向上實心，還款＝向下空心
        var d = up ? 'M' + (cx - 6) + ' ' + (cy + 5) + 'H' + (cx + 6) + 'L' + cx + ' ' + (cy - 5) + 'Z' : 'M' + (cx - 6) + ' ' + (cy - 5) + 'H' + (cx + 6) + 'L' + cx + ' ' + (cy + 5) + 'Z';
        return '<path d="' + d + '" fill="' + (fill ? 'var(--text)' : 'var(--surface-2)') + '" stroke="var(--text)" stroke-width="1.5" stroke-linejoin="round"/>';
      };
      var idxOf = {}; pts.forEach(function (p, i) { if (!p.anchor) idxOf[p.date] = i; });
      loanDays = loanDays.filter(function (g) { return idxOf[g.date] != null; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
      loanDays.forEach(function (g, gi) {
        var i = idxOf[g.date], nextX = gi + 1 < loanDays.length ? x(idxOf[loanDays[gi + 1].date]) - 9 : 1e9;
        var cx = x(i), top = Math.min(y(pts[i - 1].close), y(pts[i].close));
        s += '<line x1="' + cx + '" x2="' + cx + '" y1="' + top + '" y2="' + ly + '" stroke="var(--text-3)" stroke-width="1" stroke-dasharray="3 4"/>';
        var rows = g.draw && g.repay ? [[0, ly + 11, false, '還 ' + wan(g.repay)], [1, ly + 29, true, '借 ' + wan(g.draw)]]
          : [[2, ly + 20, !!g.draw, (g.draw ? '借 ' : '還 ') + wan(g.draw || g.repay)]];
        rows.forEach(function (r) {
          s += tri(cx, r[1], r[2], r[2]);
          // 文字放記號右邊；會超出右緣就放左邊；和前一個重疊就只留記號（滑鼠移上去看得到金額）
          var w = 2, clash = function (l) { return [0, 1, 2].some(function (k) { return (k === r[0] || k === 2 || r[0] === 2) && l < lastR[k] + 4; }); };
          r[3].split('').forEach(function (ch) { w += ch.charCodeAt(0) > 255 ? 11 : ch === ' ' ? 3.5 : 6.2; });
          var mark = function () { lastR[r[0]] = Math.max(lastR[r[0]], cx + 7); };
          if (clash(cx - 7)) return mark();            // 記號本身已經貼著前一個文字：只畫記號
          var right = cx + 11 + w <= Math.min(W - m.r, nextX);
          if (!right && (cx - 11 - w < m.l || clash(cx - 11 - w))) return mark(); // 兩邊都放不下：只留記號
          s += '<text x="' + (right ? cx + 11 : cx - 11) + '" y="' + (r[1] + 4) + '" text-anchor="' + (right ? 'start' : 'end') + '" class="num" style="fill:var(--text)">' + r[3] + '</text>';
          lastR[r[0]] = right ? cx + 11 + w : cx + 8;
        });
      });
    }
    s += '<line id="bx" y1="' + m.t + '" y2="' + (H - m.b) + '" stroke="var(--text-3)" stroke-width="1" opacity="0"/>';
    s += '<circle id="bdot" r="4" fill="var(--series-1)" stroke="var(--surface)" stroke-width="2" opacity="0"/>';
    s += '<rect x="' + m.l + '" y="' + m.t + '" width="' + iw + '" height="' + ih + '" fill="transparent" id="bhit"/>';
    s += '</svg><div class="tip" id="btip"></div>';
    box.innerHTML = s;
    var hit = $('bhit'), tip = $('btip'), bx = $('bx'), dot = $('bdot');
    function move(ev) {
      var r = box.getBoundingClientRect(), px = (ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left;
      var sx = px * (W / r.width);
      var i = Math.round((sx - m.l) / iw * (pts.length - 1)); i = Math.max(0, Math.min(pts.length - 1, i));
      var p = pts[i];
      bx.setAttribute('x1', x(i)); bx.setAttribute('x2', x(i)); bx.setAttribute('opacity', 1);
      dot.setAttribute('cx', x(i)); dot.setAttribute('cy', y(p.close)); dot.setAttribute('opacity', 1);
      tip.innerHTML = '<b>' + ymdS(p.date) + '（' + WD[CF.dow(p.date)] + '）' + (p.anchor ? (R.intraday ? '　前日實際' : '　實際') : p.actual != null ? '　今天' : '') + (p.holiday ? '　' + esc(p.holiday) : '') + '</b>' +
        (p.actual != null
          ? '<div class="r"><span>預估餘額</span><span>' + money(p.est) + '</span></div><div class="r"><span>實際餘額</span><span>' + money(p.actual) + '</span></div><div class="r"><span>差異</span><span>' + signed(p.diff) + '</span></div>'
          : '<div class="r"><span>餘額</span><span>' + money(p.close) + '</span></div>') +
        (p.anchor ? '' : '<div class="r"><span>流入</span><span>' + money(p.inflow) + '</span></div><div class="r"><span>流出</span><span>' + money(p.outflow) + '</span></div>') +
        (!p.anchor && loanBy[p.date] ? loanBy[p.date].items.map(function (e) { return '<div class="r"><span>' + esc(e.label) + '</span><span>' + signed(e.amount) + '</span></div>'; }).join('') : '') +
        (p.close < R.threshold ? '<div class="warn">▲ 低於警示水位</div>' : '');
      placeTip(tip, box, x(i) * r.width / W, y(p.close) * r.width / W);
    }
    function out() { tip.style.opacity = 0; bx.setAttribute('opacity', 0); dot.setAttribute('opacity', 0); }
    hit.addEventListener('mousemove', move); hit.addEventListener('touchmove', move, { passive: true });
    hit.addEventListener('mouseleave', out);
    hit.addEventListener('click', function (ev) {
      move(ev);
    });
  }

  // ---------- 週別流入流出長條圖 ----------
  function renderFlows() {
    var box = $('flowChart'), W = Math.max(320, box.clientWidth), H = 220;
    var m = { l: 64, r: 16, t: 12, b: 28 }, iw = W - m.l - m.r, ih = H - m.t - m.b;
    var wk = R.weeks, hi = Math.max.apply(null, wk.map(function (w) { return Math.max(w.inflow, w.outflow); }).concat([1]));
    var ticks = niceTicks(0, hi, 4); hi = ticks[ticks.length - 1];
    var y = function (v) { return m.t + (1 - v / hi) * ih; };
    var band = iw / wk.length, bw = Math.max(3, Math.min(22, (band - 10) / 2));
    var s = svgEl(W, H);
    ticks.forEach(function (t) {
      s += '<line x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + y(t) + '" y2="' + y(t) + '" stroke="' + (t === 0 ? 'var(--text-3)' : 'var(--grid)') + '"/>';
      s += '<text x="' + (m.l - 8) + '" y="' + (y(t) + 4) + '" text-anchor="end">' + wan(t) + '</text>';
    });
    function bar(cx, v, color) {
      if (v <= 0) return '';
      var top = y(v), h = y(0) - top, r = Math.min(4, h, bw / 2);
      return '<path d="M' + (cx) + ' ' + y(0) + 'V' + (top + r) + 'Q' + cx + ' ' + top + ' ' + (cx + r) + ' ' + top + 'H' + (cx + bw - r) + 'Q' + (cx + bw) + ' ' + top + ' ' + (cx + bw) + ' ' + (top + r) + 'V' + y(0) + 'Z" fill="' + color + '"/>';
    }
    wk.forEach(function (w, i) {
      var c = m.l + band * i + band / 2;
      if (i === flowSel()) s += '<rect x="' + (m.l + band * i) + '" y="' + m.t + '" width="' + band + '" height="' + ih + '" fill="var(--surface-2)"/>';
      s += bar(c - bw - 1, w.inflow, 'var(--series-1)');
      s += bar(c + 1, w.outflow, 'var(--series-2)');
      var step = Math.max(1, Math.ceil(40 / band));
      if (i % step === 0) s += '<text x="' + c + '" y="' + (H - 8) + '" text-anchor="middle">' + md(w.calStart || w.start) + '</text>';
    });
    wk.forEach(function (w, i) { s += '<rect class="fh" data-i="' + i + '" x="' + (m.l + band * i) + '" y="' + m.t + '" width="' + band + '" height="' + ih + '" fill="transparent" style="cursor:pointer"/>'; });
    s += '</svg><div class="tip" id="ftip"></div>';
    box.innerHTML = s;
    var tip = $('ftip');
    [].forEach.call(box.querySelectorAll('.fh'), function (el) {
      el.addEventListener('mousemove', function (ev) {
        var w = wk[+el.dataset.i], r = box.getBoundingClientRect();
        tip.innerHTML = '<b>第 ' + w.index + ' 週　' + md(w.calStart || w.start) + '–' + md(w.calEnd || w.end) + '</b>' +
          '<div class="r"><span>流入</span><span>' + money(w.inflow) + '</span></div>' +
          '<div class="r"><span>流出</span><span>' + money(w.outflow) + '</span></div>' +
          '<div class="r"><span>淨額</span><span>' + money(w.inflow - w.outflow) + '</span></div>' +
          '<div class="r"><span>期末餘額</span><span>' + money(w.close) + '</span></div>';
        placeTip(tip, box, ev.clientX - r.left, ev.clientY - r.top);
      });
      el.addEventListener('mouseleave', function () { tip.style.opacity = 0; });
      el.addEventListener('click', function () { selectFromWeek(+el.dataset.i); });
    });
  }

  // ---------- 週別 / 日別表 ----------
  var evByDate = null;
  function periods() {
    if (view === 'week') return R.weeks;
    if (!evByDate || evByDate.R !== R) {
      evByDate = { R: R, map: {} };
      R.events.forEach(function (e) { (evByDate.map[e.date] = evByDate.map[e.date] || []).push(e); });
    }
    if (evByDate.days) return evByDate.days;
    function catsOf(evs) {
      var cats = {};
      evs.forEach(function (e) { var k = e.dir + '|' + e.group + '|' + e.cat; cats[k] = (cats[k] || 0) + Math.abs(e.amount); });
      return cats;
    }
    // 第一週已經過去的日子：用實際餘額與當天預定收付款呈現（同歷史回顧）
    var past = [], ws = R.weeks[0] && R.weeks[0].calStart;
    if (ws && ws < R.start) {
      var hrows = CF.history(DATA, ws, CF.addDays(R.start, -1)).rows;
      past = hrows.filter(function (h) { return h.prev; }).map(function (h) {
        return { start: h.date, end: h.date, open: h.prev.amount, close: h.actual, inflow: h.inflow, outflow: h.outflow,
          low: h.actual, breach: h.actual < R.threshold, est: h.expected, actual: h.actual, diff: h.diff,
          cats: catsOf(h.events), events: h.events, off: !h.biz, holiday: h.holiday, past: true };
      });
    }
    var fut = R.daily.map(function (d) {
      var evs = evByDate.map[d.date] || [];
      return { start: d.date, end: d.date, open: d.open, close: d.close, inflow: d.inflow, outflow: d.outflow,
        low: d.close, breach: d.close < R.threshold, est: d.est, actual: d.actual, diff: d.diff, cats: catsOf(evs), events: evs, off: !d.biz, holiday: d.holiday };
    });
    evByDate.days = past.concat(fut).map(function (x, i) { x.index = i + 1; return x; });
    return evByDate.days;
  }
  function dayIndex(date) {
    var ds = view === 'day' ? periods() : null, list = ds || dayListFor();
    for (var i = 0; i < list.length; i++) if (list[i].start === date) return i;
    return 0;
  }
  function dayListFor() { var v = view; view = 'day'; var d = periods(); view = v; return d; }
  function weekOf(date) {
    for (var i = 0; i < R.weeks.length; i++) if (date >= R.weeks[i].start && date <= R.weeks[i].end) return i;
    return 0;
  }
  function flowSel() { if (view === 'week') return selWeek; var d = periods()[selWeek]; return weekOf(d && d.start >= R.start ? d.start : R.start); }
  function selectFromWeek(wi) {
    if (view === 'week') return selectWeek(wi, true);
    selectWeek(dayIndex(R.weeks[wi].start), false); scrollToSel();
  }
  function setView(v) {
    if (v === view) return;
    if (v === 'day') { var st = R.weeks[selWeek] ? R.weeks[selWeek].start : R.start; selWeek = dayListFor().map(function (d) { return d.start; }).indexOf(st); if (selWeek < 0) selWeek = 0; }
    else { var cur = dayListFor()[selWeek]; selWeek = weekOf(cur && cur.start >= R.start ? cur.start : R.start); }
    view = v; syncView(); renderFlows(); renderTable(); renderDetail(); scrollToSel();
  }
  function syncView() {
    [].forEach.call($('viewSeg').children, function (b) { b.setAttribute('aria-pressed', b.dataset.v === view); });
    $('tblTitle').textContent = view === 'week' ? '週別現金流量表' : '日別現金流量表';
    $('tblNote').textContent = view === 'week'
      ? '點選週別標題查看明細　·　紅底代表當週最低餘額低於警示水位'
      : '點選日期查看明細　·　紅底代表期末餘額低於警示水位　·　灰底為週末與國定假日';
  }
  $('viewSeg').addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) setView(b.dataset.v); });
  syncView();
  function scrollToSel() {
    var wrap = $('weekTable').parentNode, th = $('weekTable').querySelector('th.wk.sel');
    if (!th) return;
    var first = $('weekTable').querySelector('thead th').getBoundingClientRect();
    wrap.scrollLeft = Math.max(0, wrap.scrollLeft + th.getBoundingClientRect().left - first.right - 8);
  }

  function rowKeys(ps) {
    // 依實際出現的類別建立列，順序：應收 → 經常性收入 → 其他收入；應付 → 經常性支出 → 其他支出
    var seen = {};
    ps.forEach(function (w) { Object.keys(w.cats).forEach(function (k) { seen[k] = (seen[k] || 0) + w.cats[k]; }); });
    var order = { ar: 0, ap: 0, rec: 1, oth: 2, loan: 3 };
    function list(dir) {
      return Object.keys(seen).filter(function (k) { return k.indexOf(dir + '|') === 0; })
        .sort(function (a, b) {
          var ga = order[a.split('|')[1]], gb = order[b.split('|')[1]];
          return ga - gb || seen[b] - seen[a];
        });
    }
    return { inK: list('in'), outK: list('out') };
  }
  function label(k) {
    var p = k.split('|');
    if (p[1] === 'oth') return esc(p[2]) + '<span class="tag" style="margin-left:6px">其他收支</span>';
    if (p[1] === 'loan') return esc(p[2]) + '<span class="tag" style="margin-left:6px">短期融資</span>';
    return esc(p[2]);
  }
  function renderTable() {
    var wk = periods(), keys = rowKeys(wk), day = view === 'day';
    var h = '<thead><tr><th>項目</th>' + wk.map(function (w, i) {
      var cls = 'wk' + (i === selWeek ? ' sel' : '') + (day && w.off ? ' off' : '') + (day && w.start === DATA.today ? ' today' : '');
      var head = day
        ? '<span class="wn">週' + WD[CF.dow(w.start)] + (w.start === DATA.today ? '・今天' : w.past ? '・實際' : '') + '</span>' + md(w.start)
        : '<span class="wn">第 ' + w.index + ' 週' + (w.calStart && w.start > w.calStart ? '・' + md(w.start) + ' 起' : '') + '</span>' + md(w.calStart || w.start) + '–' + md(w.calEnd || w.end);
      return '<th class="' + cls + '" data-i="' + i + '" tabindex="0" scope="col"' + (w.holiday ? ' title="' + esc(w.holiday) + '"' : '') + '>' + head + '</th>';
    }).join('') + '</tr></thead><tbody>';
    function row(name, fn, cls, cellCls) {
      return '<tr class="' + (cls || '') + '"><td>' + name + '</td>' + wk.map(function (w, i) {
        var v = fn(w), c = (cellCls ? cellCls(w, v) : '') + (i === selWeek ? ' sel' : '') + (day && w.off ? ' off' : '');
        if (v == null) return '<td class="num' + (i === selWeek ? ' sel' : '') + (day && w.off ? ' off' : '') + '"></td>';
        if (v === 0) c += ' zero';
        return '<td class="num ' + c + '">' + (v === 0 ? '–' : money(v)) + '</td>';
      }).join('') + '</tr>';
    }
    function sec(t) { return '<tr class="sec"><td>' + t + '</td>' + wk.map(function () { return '<td></td>'; }).join('') + '</tr>'; }
    h += row('期初餘額', function (w) { return w.open; }, 'bal', function (w, v) { return v < 0 ? 'neg' : ''; });
    h += sec('現金流入');
    keys.inK.forEach(function (k) { h += row(label(k), function (w) { return w.cats[k] || 0; }, 'indent'); });
    h += row('總流入', function (w) { return w.inflow; }, 'tot');
    h += sec('現金流出');
    keys.outK.forEach(function (k) { h += row(label(k), function (w) { return w.cats[k] || 0; }, 'indent'); });
    h += row('總流出', function (w) { return w.outflow; }, 'tot');
    h += row('淨現金流', function (w) { return w.inflow - w.outflow; }, 'tot', function (w, v) { return v < 0 ? 'neg' : ''; });
    var diffCls = function (w, v) { return v < 0 ? 'neg' : ''; };
    if (day) {
      var anyAct = wk.some(function (w) { return w.actual != null; });
      h += row(anyAct ? '期末餘額（預估）' : '期末餘額', function (w) { return w.est; }, 'bal', function (w, v) { return w.actual == null && w.breach ? 'breach' : v < 0 ? 'neg' : ''; });
      if (anyAct) {
        h += row('實際餘額', function (w) { return w.actual; }, 'bal', function (w) { return w.breach ? 'breach' : ''; });
        h += row('預估差異（實際−預估）', function (w) { return w.diff; }, 'tot', diffCls);
        h += '<tr class="tot"><td>差異備註</td>' + wk.map(function (w, i) {
          var base = (i === selWeek ? ' sel' : '') + (w.off ? ' off' : '');
          if (w.actual == null) return '<td class="' + base + '"></td>';
          return '<td class="notef' + base + '"><input data-d="' + w.start + '" value="' + esc(noteOf(w.start)) + '" placeholder="輸入差異原因" aria-label="' + ymdS(w.start) + ' 差異備註"><span class="st"></span></td>';
        }).join('') + '</tr>';
      }
    } else {
      h += row('期末餘額', function (w) { return w.close; }, 'bal', function (w, v) { return v < 0 ? 'neg' : ''; });
      h += row('當週最低餘額', function (w) { return w.low; }, 'bal', function (w) { return w.breach ? 'breach' : ''; });
    }
    h += '</tbody>';
    var t = $('weekTable'); t.innerHTML = h;
    [].forEach.call(t.querySelectorAll('td.notef input'), function (inp) {
      var w = wk.filter(function (x) { return x.start === inp.dataset.d; })[0];
      bindNoteInput(inp, function () { return w ? w.diff : null; });
    });
    [].forEach.call(t.querySelectorAll('th.wk'), function (th) {
      th.addEventListener('click', function () { selectWeek(+th.dataset.i, true); });
      th.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectWeek(+th.dataset.i, true); } });
    });
  }
  function selectWeek(i, scroll) {
    var wrap = $('weekTable').parentNode, sl = wrap.scrollLeft;
    selWeek = i; renderFlows(); renderTable(); renderDetail();
    wrap.scrollLeft = sl;
    if (scroll) $('detailCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ---------- 明細 ----------
  var GROUP = { ar: '應收帳款', ap: '應付帳款', rec: '經常性', oth: '其他收支', loan: '融資' };
  function renderDetail() {
    var w = periods()[selWeek];
    if (!w) { $('detail').innerHTML = ''; return; }
    $('detailTitle').textContent = view === 'week'
      ? '第 ' + w.index + ' 週明細　' + ymdS(w.calStart || w.start) + ' – ' + ymdS(w.calEnd || w.end) + (w.calStart && w.start > w.calStart ? '（' + md(w.start) + ' 起為預估）' : '')
      : ymdS(w.start) + '（' + WD[CF.dow(w.start)] + '）明細' + (w.holiday ? '　' + w.holiday : '');
    $('detailNote').textContent = w.actual == null
      ? '期初 ' + money(w.open) + '　→　期末 ' + money(w.close)
      : view === 'day'
        ? '前日實際 ' + money(w.open) + '　→　預估 ' + money(w.est) + '　·　實際 ' + money(w.actual) + '　·　差異 ' + signed(w.diff)
        : '期初 ' + money(w.open) + '　→　期末 ' + money(w.close) + '　·　今天實際 ' + money(w.actual) + '（差異 ' + signed(w.diff) + '）';
    if (!w.events.length) { $('detail').innerHTML = '<div class="empty">' + (view === 'week' ? '本週' : '當天') + '沒有收付款項目</div>'; return; }
    var h = '<div class="tbl-wrap"><table class="detail-list"><thead><tr><th>付款日</th><th>來源</th><th>類別</th><th>項目</th><th>性質</th><th class="amt">金額</th></tr></thead><tbody>';
    w.events.forEach(function (e) {
      var todayTag = '';
      var moved = e.raw !== e.date ? '<span class="tag" title="原訂 ' + ymdS(e.raw) + '" style="margin-left:6px">' + (e.date < e.raw ? '提前自 ' : '順延自 ') + md(e.raw) + '</span>' : '';
      h += '<tr><td class="num">' + mdw(e.date) + moved + todayTag + '</td><td>' + GROUP[e.group] + '</td><td>' + esc(e.cat) + '</td><td>' + esc(e.label) + '</td>' +
        '<td><span class="tag' + (e.est ? '' : ' firm') + '">' + (e.est ? '預估' : '確定') + '</span></td>' +
        '<td class="amt num ' + (e.amount > 0 ? 'in-amt' : 'out-amt') + '">' + (e.amount > 0 ? '+' : '') + money(e.amount) + '</td></tr>';
    });
    h += '</tbody></table></div>';
    $('detail').innerHTML = h;
  }

  // ---------- 融資額度 ----------
  function renderCredit() {
    // 依銀行名稱排序（和資料維護的「融資」分頁一致），同一家銀行的不同額度才會排在一起
    var c = (R.credit || []).slice().sort(function (a, b) { return a.bank.localeCompare(b.bank, 'zh-Hant'); });
    $('creditCard').hidden = !c.length;
    if (!c.length) return;
    var today = DATA.today, end = R.end;
    function daysTo(iso) { return Math.round((Date.parse(iso) - Date.parse(today)) / 864e5); }
    var h = '<thead><tr><th>銀行</th><th>總額度</th><th>已動用</th><th>未動用</th><th>利率</th><th>借款到期日</th><th style="text-align:left">備註</th></tr></thead><tbody>';
    var tot = { limit: 0, used: 0, avail: 0 }, info = {};
    (DATA.credit || []).forEach(function (b) { info[b.bank] = b; });
    // 銀行列一律顯示額度的合計利率（目前利率 ＋ 信保費率 × 信保成數），續借時的參考；每一筆動用另外顯示該筆借款當時的利率
    function totalRate(b) { return !b || b.rate === '' || b.rate == null ? '' : b.rate + (b.fee === '' || b.fee == null ? 0 : b.fee * (b.cover === '' || b.cover == null ? 100 : b.cover) / 100); }
    c.forEach(function (x) {
      tot.limit += x.limit; tot.used += x.used; tot.avail += x.avail;
      h += '<tr class="tot"><td>' + esc(x.bank) + '</td><td class="num">' + money(x.limit) + '</td><td class="num' + (x.used ? '' : ' zero') + '">' + (x.used ? money(x.used) : '–') +
        '</td><td class="num">' + money(x.avail) + '</td><td class="num">' + pct(totalRate(info[x.bank])) + '</td><td></td><td style="text-align:left">' + esc(x.note) + '</td></tr>';
      x.draws.forEach(function (d) {
        var dd = d.maturity ? daysTo(d.maturity) : null;
        var soon = d.maturity && !d.rollover && d.maturity <= end;
        var future = d.date && d.date > today;
        h += '<tr class="indent"><td>' + (future ? '預計 ' + md(d.date) + ' 動用' : '動用') + '</td><td></td><td class="num">' + money(d.amount) + '</td><td></td><td class="num" style="font-weight:400">' + pct(d.rate) + '</td>' +
          '<td class="num' + (soon ? ' breach' : '') + '">' + (d.rollover ? '<span class="tag" style="margin-right:6px">續借</span>' : '') +
            (d.maturity ? ymdS(d.maturity) + (dd >= 0 ? '<span class="zero">（' + dd + ' 天）</span>' : '<span class="zero">（已展延）</span>') : '<span class="zero">未填</span>') + '</td>' +
          '<td style="text-align:left">' + esc(d.note) + '</td></tr>';
      });
    });
    h += '<tr class="bal"><td>合計</td><td class="num">' + money(tot.limit) + '</td><td class="num">' + money(tot.used) + '</td><td class="num">' + money(tot.avail) + '</td><td colspan="3"></td></tr>';
    $('creditTable').innerHTML = h + '</tbody>';
  }

  // ---------- 中長期融資 ----------
  function renderTerm() {
    var T = R.term || [];
    $('termCard').hidden = !T.length;
    if (!T.length) return;
    var h = '<thead><tr><th>借款</th><th>剩餘本金</th><th>年利率</th><th style="text-align:left">還款方式</th><th>下次還款</th><th>本金</th><th>利息</th><th>剩餘期數</th><th>到期日</th></tr></thead><tbody>', tot = 0, pay = 0;
    T.forEach(function (t) {
      tot += t.balance; if (t.next && t.include) pay += t.next.total;
      h += '<tr><td>' + esc(t.name) + (t.include ? '' : ' <span class="tag">不列入</span>') + '</td><td class="num">' + money(t.balance) + '</td><td class="num">' + t.rate + '%</td><td style="text-align:left">' + esc(t.method) + '攤還</td>' +
        (t.next ? '<td class="num">' + mdw(t.next.date) + '</td><td class="num">' + money(t.next.principal) + '</td><td class="num">' + money(t.next.interest) + '</td>' : '<td class="num zero" colspan="3">已還清</td>') +
        '<td class="num">' + t.left + '</td><td class="num">' + ymdS(t.maturity) + '</td></tr>';
    });
    h += '<tr class="bal"><td>合計</td><td class="num">' + money(tot) + '</td><td colspan="2"></td><td style="text-align:right">下一期合計</td><td class="num" colspan="2">' + money(pay) + '</td><td colspan="2"></td></tr>';
    $('termTable').innerHTML = h + '</tbody>';
  }

  // ---------- 美金部位 ----------
  var uf = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function usdS(n) { return (n < 0 ? '−' : '') + uf.format(Math.abs(n)); }
  function renderUsd() {
    var u = R.usd;
    $('usdCard').hidden = !u;
    if (!u) return;
    var twd = u.rate ? function (n) { return money(n * u.rate); } : function () { return '–'; };
    $('usdNote').textContent = (u.rate ? '匯率 ' + u.rate + '（設定的「美金匯率」）' : '尚未設定「美金匯率」，無法換算台幣') +
      (u.hasBalance ? '' : '　·　「每日餘額」C 欄還沒有美金餘額，以下只列預計收付') + '　·　不計入上方的台幣餘額；結售時在其他收支登記（分類含「結售」）會自動從這裡扣除';
    var h = '<thead><tr><th>日期</th><th style="text-align:left">項目</th><th>美金收付</th><th>美金餘額</th><th>約當台幣</th></tr></thead><tbody>';
    h += '<tr class="tot"><td>' + md(R.anchor.date) + '</td><td style="text-align:left">目前美金餘額</td><td></td><td class="num">' + usdS(u.opening) + '</td><td class="num">' + twd(u.opening) + '</td></tr>';
    u.flows.forEach(function (f) {
      h += '<tr class="indent"><td>' + mdw(f.date) + '</td><td style="text-align:left">' + esc(f.label) + ' <span class="tag">' + (f.sell ? '結售' : '應收') + '</span></td><td class="num' + (f.amount < 0 ? ' neg' : '') + '">' + (f.amount > 0 ? '+' : '') + usdS(f.amount) +
        '</td><td class="num' + (f.bal < 0 ? ' neg' : '') + '">' + usdS(f.bal) + '</td><td class="num">' + twd(f.bal) + '</td></tr>';
    });
    h += '<tr class="bal"><td>' + md(R.end) + '</td><td style="text-align:left">期末美金（尚未結售）</td><td></td><td class="num">' + usdS(u.closing) + '</td><td class="num">' + twd(u.closing) + '</td></tr>';
    $('usdTable').innerHTML = h + '</tbody>';
  }

  // ---------- 分頁切換 ----------
  var tab = 'f';
  function setTab(t) {
    tab = t;
    $('tabF').setAttribute('aria-selected', t === 'f'); $('tabH').setAttribute('aria-selected', t === 'h'); $('tabE').setAttribute('aria-selected', t === 'e'); $('tabR').setAttribute('aria-selected', t === 'r');
    $('forecastView').hidden = t !== 'f'; $('historyView').hidden = t !== 'h'; $('editView').hidden = t !== 'e'; $('rulesView').hidden = t !== 'r';
    if (t === 'h') openHistory(); else if (t === 'e') openEdit(); else if (t === 'f' && R) { renderBalance(); renderFlows(); }
  }
  $('tabF').addEventListener('click', function () { setTab('f'); });
  $('tabH').addEventListener('click', function () { setTab('h'); });
  $('tabE').addEventListener('click', function () { setTab('e'); });
  $('tabR').addEventListener('click', function () { setTab('r'); });
  // 目錄：捲到該段
  $('rulesView').addEventListener('click', function (e) { var bt = e.target.closest('button[data-t]'); if (bt) $(bt.dataset.t).scrollIntoView({ behavior: 'smooth', block: 'start' }); });

  // ---------- 歷史回顧 ----------
  var H = { from: null, to: null, thr: 500000, only: false, all: false, open: {}, loadedFrom: null, res: null };
  try { var svThr = localStorage.getItem('cf.hThr'); if (svThr) H.thr = +svThr; } catch (e) {}
  function isOver(r) { return r.diff != null && Math.abs(Math.round(r.diff)) > Math.max(H.thr, 0); }
  function openHistory() {
    if (!H.from) { H.to = DATA.today; H.from = CF.addDays(DATA.today, -30); H.loadedFrom = CF.addDays(DATA.today, -90); }
    $('hFrom').value = H.from; $('hTo').value = H.to; $('hThr').value = H.thr; $('hOnly').checked = H.only;
    $('hFrom').max = $('hTo').max = DATA.today;
    ensureData(renderHistory);
  }
  function ensureData(cb) {
    if (!H.loadedFrom || CF.addDays(H.from, -14) >= H.loadedFrom) return cb();
    $('hStatus').textContent = '讀取較早的資料中…';
    var seq = QSEQ;
    window.backend('getData', [H.from, CUR], function (d) {
      if (seq !== QSEQ) return ensureData(cb); // 讀取期間剛好有資料寫入完成：重讀一次，避免拿到舊的
      DATA = d; CACHE[CUR] = d;
      if (Q.length && QBASE) { QBASE.party = clone(d.party); QBASE.adj = clone(d.adj); qReplay(); } H.loadedFrom = CF.addDays(H.from, -90); $('hStatus').textContent = ''; render(); cb();
    }, function (e) { $('hStatus').textContent = '讀取失敗：' + e.message; });
  }
  function setRange(f, t) {
    if (f > t) { var x = f; f = t; t = x; }
    if (t > DATA.today) t = DATA.today;
    if (CF.addDays(f, 366) < t) f = CF.addDays(t, -366);
    H.from = f; H.to = t; H.open = {};
    $('hFrom').value = f; $('hTo').value = t;
    ensureData(renderHistory);
  }
  $('hFrom').addEventListener('change', function () { if (this.value) setRange(this.value, H.to); });
  $('hTo').addEventListener('change', function () { if (this.value) setRange(H.from, this.value); });
  $('hQuick').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    var t = DATA.today, q = b.dataset.q, m0 = t.slice(0, 8) + '01';
    if (q === '7') setRange(CF.addDays(t, -6), t);
    else if (q === '30') setRange(CF.addDays(t, -29), t);
    else if (q === 'm0') setRange(m0, t);
    else { var lastPrev = CF.addDays(m0, -1); setRange(lastPrev.slice(0, 8) + '01', lastPrev); }
  });
  $('hThr').addEventListener('change', function () {
    H.thr = Math.max(0, +this.value || 0);
    try { localStorage.setItem('cf.hThr', String(H.thr)); } catch (e) {}
    renderHistory();
  });
  $('hOnly').addEventListener('change', function () { H.only = this.checked; renderHistory(); });
  $('hAll').addEventListener('change', function () { H.all = this.checked; renderHTable(); });

  function renderHistory() {
    var res = CF.history(DATA, H.from, H.to); H.res = res;
    renderHKpis(); renderHChart(); renderHTable();
  }
  function renderHKpis() {
    var rows = H.res.rows.filter(function (r) { return r.diff != null; });
    var over = rows.filter(isOver), sum = rows.reduce(function (s, r) { return s + r.diff; }, 0);
    var pending = over.filter(function (r) { return !r.note; }).length;
    var maxR = rows.reduce(function (m, r) { return !m || Math.abs(r.diff) > Math.abs(m.diff) ? r : m; }, null);
    var tiles = [
      { k: '比對天數', v: rows.length + ' 天', d: ymdS(H.from) + ' – ' + ymdS(H.to) },
      { k: '差異超過門檻', v: over.length + ' 天', d: '門檻 ' + wan(H.thr), cls: over.length ? 'alert' : 'ok' },
      { k: '待補備註', v: pending + ' 天', d: pending ? '超過門檻但尚未說明原因' : '超過門檻的差異都已說明', cls: pending ? 'alert' : 'ok' },
      { k: '期間累計差異', v: signed(sum), d: '實際 − 推算，負數代表實際較少' },
      { k: '單日最大差異', v: maxR ? signed(maxR.diff) : '—', d: maxR ? mdw(maxR.date) : '' }
    ];
    $('hKpis').innerHTML = tiles.map(function (t) {
      return '<div class="kpi ' + (t.cls || '') + '"><div class="k">' + t.k + '</div><div class="v num">' + t.v + '</div><div class="d num">' + t.d + '</div></div>';
    }).join('');
  }
  function renderHChart() {
    var box = $('hChart'), rows = H.res.rows;
    if (rows.length < 2) { box.innerHTML = '<div class="empty">此期間的實際餘額資料不足（餘額來源：' + esc(DATA.settings.balanceSource) + '）</div>'; return; }
    var W = Math.max(320, box.clientWidth), Ht = 240, m = { l: 64, r: 16, t: 16, b: 28 }, iw = W - m.l - m.r, ih = Ht - m.t - m.b;
    var vals = rows.map(function (r) { return r.actual; });
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
    if (lo === hi) { lo -= 1e6; hi += 1e6; }
    var ticks = niceTicks(Math.min(0, lo), hi, 4); lo = ticks[0]; hi = ticks[ticks.length - 1];
    var x = function (i) { return m.l + i / (rows.length - 1) * iw; };
    var y = function (v) { return m.t + (1 - (v - lo) / (hi - lo)) * ih; };
    var s = svgEl(W, Ht);
    ticks.forEach(function (t) {
      s += '<line x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + y(t) + '" y2="' + y(t) + '" stroke="' + (t === 0 ? 'var(--text-3)' : 'var(--grid)') + '"/>';
      s += '<text x="' + (m.l - 8) + '" y="' + (y(t) + 4) + '" text-anchor="end">' + wan(t) + '</text>';
    });
    var every = Math.max(1, Math.ceil(rows.length / Math.max(2, Math.floor(iw / 56))));
    rows.forEach(function (r, i) { if (i % every === 0) s += '<text x="' + x(i) + '" y="' + (Ht - 8) + '" text-anchor="middle">' + md(r.date) + '</text>'; });
    s += '<path d="' + rows.map(function (r, i) { return (i ? 'L' : 'M') + x(i) + ' ' + y(r.actual); }).join('') + '" fill="none" stroke="var(--series-1)" stroke-width="2" stroke-linejoin="round"/>';
    rows.forEach(function (r, i) {
      if (isOver(r)) s += '<circle cx="' + x(i) + '" cy="' + y(r.actual) + '" r="4.5" fill="var(--critical)" stroke="var(--surface)" stroke-width="2"/>';
    });
    s += '<line id="hx" y1="' + m.t + '" y2="' + (Ht - m.b) + '" stroke="var(--text-3)" opacity="0"/>';
    s += '<rect x="' + m.l + '" y="' + m.t + '" width="' + iw + '" height="' + ih + '" fill="transparent" id="hhit"/></svg><div class="tip" id="htip"></div>';
    box.innerHTML = s;
    var hit = $('hhit'), tip = $('htip'), hx = $('hx');
    function move(ev) {
      var rc = box.getBoundingClientRect(), px = ((ev.touches ? ev.touches[0].clientX : ev.clientX) - rc.left) * (W / rc.width);
      var i = Math.max(0, Math.min(rows.length - 1, Math.round((px - m.l) / iw * (rows.length - 1)))), r = rows[i];
      hx.setAttribute('x1', x(i)); hx.setAttribute('x2', x(i)); hx.setAttribute('opacity', 1);
      tip.innerHTML = '<b>' + ymdS(r.date) + '（' + WD[CF.dow(r.date)] + '）</b>' +
        '<div class="r"><span>實際餘額</span><span>' + money(r.actual) + '</span></div>' +
        (r.expected != null ? '<div class="r"><span>推算餘額</span><span>' + money(r.expected) + '</span></div><div class="r"><span>差異</span><span>' + signed(r.diff) + '</span></div>' : '') +
        (r.note ? '<div class="r"><span>備註</span><span>' + esc(r.note) + '</span></div>' : '') +
        (isOver(r) && !r.note ? '<div class="warn">▲ 差異超過門檻，尚未備註</div>' : '');
      placeTip(tip, box, x(i) * rc.width / W, y(r.actual) * rc.width / W);
    }
    hit.addEventListener('mousemove', move); hit.addEventListener('touchmove', move, { passive: true });
    hit.addEventListener('mouseleave', function () { tip.style.opacity = 0; hx.setAttribute('opacity', 0); });
  }
  function renderHTable() {
    // 預設不列出週末與國定假日；假日當天餘額有變動時仍會顯示
    var rows = H.res.rows.filter(function (r) { return r.diff != null && (!H.only || isOver(r)) && (H.all || r.biz || r.note || Math.round(r.diff) !== 0); }).slice().reverse();
    var t = $('hTable');
    if (!rows.length) {
      t.innerHTML = '<tbody><tr><td class="empty" style="position:static;border:0">' +
        (H.res.rows.length ? '此期間沒有超過門檻的差異' : '此期間沒有實際餘額資料（餘額來源：' + esc(DATA.settings.balanceSource) + '）') + '</td></tr></tbody>';
      return;
    }
    var h = '<thead><tr><th>日期</th><th>前次實際</th><th>預定流入</th><th>預定流出</th><th>推算餘額</th><th>實際餘額</th><th>差異</th><th style="text-align:left">備註</th></tr></thead><tbody>';
    rows.forEach(function (r) {
      var over = isOver(r), open = !!H.open[r.date];
      var gap = r.prev && CF.addDays(r.prev.date, 1) !== r.date ? '<span class="zero">（自 ' + md(r.prev.date) + '）</span>' : '';
      var dc = over ? 'breach' : Math.round(r.diff) === 0 ? 'diff-ok' : (r.diff < 0 ? 'neg' : '');
      h += '<tr class="drow" data-d="' + r.date + '"><td><span class="caret">' + (open ? '▾' : '▸') + '</span>' + mdw(r.date) + (r.holiday ? ' <span class="tag">' + esc(r.holiday) + '</span>' : '') + '</td>' +
        '<td class="num">' + money(r.prev.amount) + gap + '</td>' +
        '<td class="num' + (r.inflow ? '' : ' zero') + '">' + (r.inflow ? money(r.inflow) : '–') + '</td>' +
        '<td class="num' + (r.outflow ? '' : ' zero') + '">' + (r.outflow ? money(r.outflow) : '–') + '</td>' +
        '<td class="num">' + money(r.expected) + '</td><td class="num">' + money(r.actual) + '</td>' +
        '<td class="num ' + dc + '">' + (Math.round(r.diff) === 0 ? '0' : signed(r.diff)) + '</td>' +
        '<td class="note-cell' + (over && !r.note ? ' need' : '') + '"><input data-d="' + r.date + '" value="' + esc(r.note || '') + '" placeholder="' + (over ? '請輸入差異原因' : '新增備註') + '" aria-label="' + ymdS(r.date) + ' 差異備註"><span class="st"></span></td></tr>';
      if (open) {
        h += '<tr class="xrow"><td colspan="8">' + (r.events.length
          ? '<div class="xl">' + r.events.map(function (e) {
              return '<span>' + mdw(e.date) + '</span><span>' + GROUP[e.group] + '・' + esc(e.cat) + '</span><span>' + esc(e.label) + (e.est ? '　<span class="tag">預估</span>' : '') + '</span><span class="a">' + signed(e.amount) + '</span>';
            }).join('') + '</div>'
          : '<span class="zero">期間沒有預定收付款，差異全部來自未記錄的交易</span>') + '</td></tr>';
      }
    });
    t.innerHTML = h + '</tbody>'; stickHeads();
    [].forEach.call(t.querySelectorAll('tr.drow'), function (tr) {
      tr.addEventListener('click', function (e) {
        if (e.target.closest('.note-cell')) return;
        var d = tr.dataset.d; H.open[d] = !H.open[d]; renderHTable();
      });
    });
    [].forEach.call(t.querySelectorAll('.note-cell input'), function (inp) {
      var row = H.res.rows.filter(function (r) { return r.date === inp.dataset.d; })[0];
      bindNoteInput(inp, function () { return row ? row.diff : null; }, function (v) {
        inp.parentNode.classList.toggle('need', isOver(row) && !v); renderHKpis();
      });
    });
  }
  function noteOf(date) {
    var n = (DATA.notes || []).filter(function (x) { return x.date === date; })[0];
    return n ? n.note : '';
  }
  // 寫入「差異備註」分頁，並同步網頁上的資料
  function persistNote(date, v, diff, onDone, onFail) {
    function done() {
      DATA.notes = (DATA.notes || []).filter(function (n) { return n.date !== date; });
      if (v) DATA.notes.push({ date: date, note: v });
      if (H.res) H.res.rows.forEach(function (r) { if (r.date === date) r.note = v; });
      onDone();
    }
    window.backend('saveNote', [date, v, diff, CUR], done, onFail);
  }
  function bindNoteInput(inp, diffFn, after) {
    inp.dataset.orig = inp.value;
    inp.addEventListener('click', function (e) { e.stopPropagation(); });
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); inp.blur(); }
      else if (e.key === 'Escape') { inp.value = inp.dataset.orig; inp.blur(); }
    });
    inp.addEventListener('blur', function () {
      var v = inp.value.trim(), st = inp.nextSibling;
      if (v === inp.dataset.orig) return;
      st.textContent = '儲存中…';
      persistNote(inp.dataset.d, v, diffFn(), function () {
        inp.dataset.orig = v; st.textContent = '已儲存'; setTimeout(function () { st.textContent = ''; }, 1500);
        if (after) after(v);
      }, function (e) { st.textContent = '儲存失敗'; inp.title = e && e.message || String(e); });
    });
  }


  // ---------- 資料維護（網頁輸入，寫回試算表） ----------
  var EC = {}, EK = 'other', FK = 'other', ECUR = null, EBUSY = false, SHOW_OLD = false; // EK＝目前的分頁；FK＝表單正在編輯的資料類別
  var FREQS = ['每月', '單數月', '雙數月', '每季', '每年', '每週'];
  function dOr(v) { return v ? ymdS(v) : '–'; }
  function mOr(v) { return v === '' || v == null || v === 0 ? '–' : money(v); }
  var SCHEMA = {
    other: { title: '其他收支', note: '非經常性的收付款，例如結匯、臨時付款（顯示近 120 天與未來的資料）', add: true, del: true,
      sort: function (a, b) { return (b.date || '') < (a.date || '') ? -1 : 1; },
      list: [['日期', function (r) { return dOr(r.date); }], ['項目', function (r) { return esc(r.name); }], ['收入/支出', function (r) { return esc(r.type); }],
        ['金額', function (r) { return money(r.amount); }, 'num'], ['收支分類', function (r) { return esc(r.cat); }],
        ['暫估', function (r) { return !r.expire ? '' : CF.otherExpired(DATA, r) ? '<span class="tag">已由 ERP 取代・不再計算</span>' : '<span class="tag firm">ERP 截止日到 ' + md(r.expire) + ' 後失效</span>'; }]],
      fields: [{ k: 'date', t: 'date', l: '日期' }, { k: 'type', t: 'select', l: '收入/支出', opts: ['支出', '收入'] }, { k: 'name', t: 'text', l: '項目', full: 1 },
        { k: 'amount', t: 'money', l: '金額' }, { k: 'cat', t: 'text', l: '收支分類', list: 1 },
        { k: 'expire', t: 'date', l: '暫估失效日（選填）', full: 1, hint: 'ERP 還抓不到的帳先在這裡估。填這些帳會進 ERP 的日期（例如 11/25）：上傳的 ERP 明細截止日到了這天，這筆就自動不再計算，避免重複。一般收支請留空' }],
      blank: function (d) { return { date: d.today, type: '支出', name: '', amount: '', cat: '', expire: '' }; } },
    bank: { title: '銀行額度', note: '每家銀行的短期融資額度。沒有動用的銀行也要列在這裡，未動用額度才會算進去', add: true, del: true, also: ['credit', 'term'], extra: function (d) { return interestHtml(d); },
      pageTitle: '融資', pageNote: '短期額度與動用、中長期融資、利息試算',
      top: function () {
        var st = 0, lt = 0;
        ((R && R.credit) || []).forEach(function (c) { st += c.used; });
        ((R && R.term) || []).forEach(function (t) { lt += t.balance; });
        var head = R && R.summary ? R.summary.creditHeadroom : 0;
        var tiles = [['短期已動用', st, ''], ['中長期剩餘本金', lt, ''], ['借款總餘額', st + lt, '短期 ＋ 中長期'], ['短期可動用額度', head, '']];
        return '<div class="kpis" style="grid-template-columns:repeat(4,minmax(0,1fr));margin-bottom:20px">' + tiles.map(function (t) {
          return '<div class="kpi" style="box-shadow:none;background:var(--surface-2)"><div class="k">' + t[0] + '</div><div class="v num">' + money(t[1]) + '</div><div class="d">' + t[2] + '</div></div>'; }).join('') + '</div>';
      },
      empty: '還沒有登記任何銀行額度，按右上角「＋ 新增」',
      derive: function () {
        var seen = {}, out = [], used = {};
        ((R && R.credit) || []).forEach(function (c) { used[c.bank] = c.used; });
        ((EC[CUR] && EC[CUR].credit) || []).forEach(function (r) {
          var b = seen[r.bank];
          if (!b) { b = seen[r.bank] = { bank: r.bank, limit: 0, note: '', draws: 0 }; out.push(b); }
          if (r.limit > b.limit) b.limit = r.limit;
          if (r.amount) b.draws++; else if (r.note && !b.note) b.note = r.note;
        });
        out.sort(function (a, b) { return a.bank.localeCompare(b.bank, 'zh-Hant'); });
        var info = (EC[CUR] && EC[CUR].bankInfo) || {};
        out.forEach(function (b, i) {
          b.row = i + 1; b.used = used[b.bank] || 0; b.avail = Math.max(0, b.limit - b.used);
          var x = info[b.bank] || {}; b.from = x.from || ''; b.to = x.to || ''; b.rate = x.rate == null ? '' : x.rate; b.fee = x.fee == null ? '' : x.fee; b.cover = x.cover == null ? '' : x.cover;
          // 合計利率 ＝ 目前利率 ＋ 信保費率 × 信保成數
          b.total = b.rate === '' ? '' : Math.round((b.rate + (b.fee === '' ? 0 : b.fee * (b.cover === '' ? 100 : b.cover) / 100)) * 1e4) / 1e4;
        });
        return out;
      },
      list: [['銀行', function (r) { return esc(r.bank); }], ['額度', function (r) { return r.limit ? money(r.limit) : '<span style="color:var(--critical)">未填</span>'; }, 'num'],
        ['目前已動用', function (r) { return mOr(r.used); }, 'num'], ['可動用額度', function (r) { return money(r.avail); }, 'num'],
        ['契約期間', function (r) {
          if (!r.from && !r.to) return '–';
          var left = r.to ? Math.round((Date.parse(r.to) - Date.parse(DATA.today)) / 864e5) : null;
          return (r.from ? ymdS(r.from) : '') + ' – ' + (r.to ? ymdS(r.to) : '') +
            (left == null ? '' : left < 0 ? ' <span class="tag" style="color:var(--critical);border-color:var(--critical)">已到期</span>' : left <= 60 ? ' <span class="tag" style="color:var(--critical);border-color:var(--critical)">剩 ' + left + ' 天</span>' : ''); }],
        ['合計利率', function (r) { return pct(r.total); }, 'num'], ['目前利率', function (r) { return pct(r.rate); }, 'num'],
        ['信保費率', function (r) { return pct(r.fee); }, 'num'], ['信保成數', function (r) { return pct(r.cover); }, 'num'],
        ['備註', function (r) { return esc(r.note); }]],
      totals: function (rows) {
        var L = 0, U = 0, A = 0, N = 0;
        rows.forEach(function (r) { L += r.limit; U += r.used; A += r.avail; N += r.draws; });
        return ['總計', money(L), mOr(U), money(A), '', '', '', '', '', ''];
      },
      get fields() {
        return [{ k: 'bank', t: 'text', l: '銀行', hint: ECUR ? '改名稱時，這家銀行的借款動用會一起改' : '' }, { k: 'limit', t: 'money', l: '額度', zero: 1 },
          { k: 'from', t: 'date', l: '契約起日' }, { k: 'to', t: 'date', l: '契約迄日', hint: '到期前 60 天會在清單上提醒' },
          { k: 'rate', t: 'text', l: '目前利率 %', hint: '例如 2.35' }, { k: 'fee', t: 'text', l: '信保費率 %', hint: '沒有信保就留空' },
          { k: 'cover', t: 'text', l: '信保成數 %', hint: '例如 80；合計利率＝目前利率＋信保費率×信保成數，自動計算' },
          { k: 'note', t: 'text', l: '備註', full: 1, hint: '例如：短借、信用狀' }];
      },
      blank: function () { return { bank: '', limit: '', from: '', to: '', rate: '', fee: '', cover: '', note: '' }; },
      save: function (rec, f) { return ['bank', { bank: f.bank, oldBank: rec ? rec.bank : '', limit: f.limit, note: f.note, from: f.from, to: f.to, rate: f.rate, fee: f.fee, cover: f.cover, isNew: !rec }]; },
      remove: function (rec) { return ['bankDel', { bank: rec.bank }]; } },
    credit: { title: '借款動用', note: '每一筆撥款一列：動用日算流入，到期日算還款。續借請再新增一筆', add: true, del: true,
      only: function (r) { return r.amount > 0; },
      empty: '目前沒有借款動用',
      // 最新的動用排最上面；已到期的預設收起來
      sort: function (a, b) { var x = a.date || '9999', y = b.date || '9999'; return x === y ? a.bank.localeCompare(b.bank, 'zh-Hant') : (x < y ? 1 : -1); },
      old: function (r) { return !!r.maturity && r.maturity <= DATA.today; }, oldLabel: '顯示已到期的借款',
      list: [['銀行', function (r) { return esc(r.bank); }], ['動用日', function (r) { return dOr(r.date); }],
        ['動用金額', function (r) { return mOr(r.amount); }, 'num'], ['到期日', function (r) { return dOr(r.maturity); }],
        ['利率', function (r) { return r.rate === '' || r.rate == null ? '<span style="color:var(--text-3)">未填</span>' : pct(r.rate); }, 'num'],
        ['每月利息', function (r) { var x = drawInt(r); return x ? money(x.month) : '–'; }, 'num'], ['總利息', function (r) { var x = drawInt(r); return x && x.total != null ? money(x.total) : '–'; }, 'num'],
        ['狀態', function (r) { return r.maturity && r.maturity <= DATA.today ? '<span class="tag">已到期</span>' : r.date && r.date > DATA.today ? '<span class="tag firm">預計動用</span>' : '<span class="tag firm">動用中</span>'; }],
        ['備註', function (r) { return esc(r.note) + (r.include === '續借' ? ' <span class="tag">舊設定：到期續借、不算還款</span>' : r.include === '否' ? ' <span class="tag">舊設定：不列入預估</span>' : ''); }]],
      // 額度改在「銀行額度」維護，動用列不再記額度；舊資料的「續借／不列入」設定在編輯時保留
      prep: function (f) { f.include = ECUR && ECUR.include ? ECUR.include : '是'; f.limit = ''; },
      totals: function (rows) {
        // 只加總「今天動用中」的借款：展期時舊的一筆和新的一筆會同時列在表上，全部相加會重複
        var A = 0, M = 0, t = DATA.today;
        rows.forEach(function (r) {
          if ((r.date && r.date > t) || (r.maturity && r.maturity <= t)) return;
          A += r.amount; var x = drawInt(r); if (x) M += x.month;
        });
        return ['動用中合計', '', money(A), '', '', money(M), '', '', ''];
      },
      get fields() {
        var seen = {}, banks = [];
        ((EC[CUR] && EC[CUR].credit) || []).forEach(function (r) { if (r.bank && !seen[r.bank]) { seen[r.bank] = 1; banks.push(r.bank); } });
        banks.sort(function (a, b) { return a.localeCompare(b, 'zh-Hant'); });
        return [{ k: 'bank', t: 'select', l: '銀行', opts: banks, hint: '名單來自上方的銀行額度；新的銀行請先在那裡新增' }, { k: 'amount', t: 'money', l: '動用金額' },
          { k: 'date', t: 'date', l: '動用日' }, { k: 'maturity', t: 'date', l: '到期日', hint: '到期日會算一筆還款' },
          { k: 'rate', t: 'text', l: '利率 %', full: 1, hint: '這一筆借款的年利率，例如 2.35。新增時會先帶入銀行額度裡的目前利率，可以改。只用來試算利息，不影響現金流預估' },
          { k: 'note', t: 'text', l: '備註', full: 1 }];
      },
      blank: function (d) { var b = ((EC[CUR] && EC[CUR].credit) || [])[0]; var bi = b && EC[CUR].bankInfo ? EC[CUR].bankInfo[b.bank] : null;
        return { bank: b ? b.bank : '', limit: '', date: d.today, amount: '', maturity: '', include: '是', note: '', rate: bi && bi.rate !== '' && bi.rate != null ? bi.rate : '' }; } },
    arEst: { title: '應收預估', note: 'ERP 還沒開發票、但想先放進預估的應收。填預估的發票金額，網站會套用客戶成數與支票兌現延後；ERP 有了發票就自動由 ERP 取代', add: true, del: true,
      sort: function (a, b) { return a.month === b.month ? (a.name < b.name ? -1 : 1) : (a.month < b.month ? 1 : -1); },
      list: [['客戶', function (r) { return esc(r.name); }], ['銷貨月份', function (r) { return esc(r.month); }], ['預估發票金額', function (r) { return money(r.amount); }, 'num'],
        ['成數', function (r) { var q = CF.arEstSchedule(DATA, r); return (q.ratio == null ? 100 : q.ratio) + '%'; }, 'num'],
        ['列入預估的收款', function (r) { return money(CF.arEstSchedule(DATA, r).rows.reduce(function (t, x) { return t + x.amount; }, 0)); }, 'num'],
        ['收款方式', function (r) { return esc(r.mode) + (r.mode === '一次收' && r.date ? '　' + ymdS(r.date) : ''); }],
        ['預估入帳日', function (r) { var q = CF.arEstSchedule(DATA, r).rows; return !q.length ? '–' : q.length === 1 ? ymdS(q[0].date) : md(q[0].date) + ' 起 ' + q.length + ' 次'; }],
        ['狀態', function (r) { var q = CF.arEstSchedule(DATA, r);
          if (q.once) return q.replaced ? '<span class="tag">ERP 已有 ' + esc(r.month) + ' 的發票・不再計算</span>' : '<span class="tag firm">使用預估' + (q.lag ? '・兌現' + CF.lagText(q.lag) : '') + '</span>';
          return !q.days ? '' : q.noErp ? '<span class="tag firm">全月使用預估（不看 ERP）</span>' : q.covered >= q.days ? '<span class="tag">整個月都已由 ERP 取代</span>' : q.covered ? '<span class="tag firm">' + q.covered + ' / ' + q.days + ' 天已由 ERP 取代</span>' : '<span class="tag firm">全月使用預估</span>'; }]],
      get fields() {
        var P = (DATA.party && DATA.party.ar) || {}, codes = Object.keys(P).sort(function (a, b) { return P[a].name.localeCompare(P[b].name, 'zh-Hant'); }), labels = {};
        codes.forEach(function (c) { labels[c] = P[c].name + '（成數 ' + P[c].ratio + '%）'; });
        return [{ k: 'code', t: 'select', l: '客戶', opts: codes, labels: labels, full: 1, hint: '名單來自 ERP 應收明細；成數在「客戶設定」設定' },
          { k: 'month', t: 'text', l: '銷貨月份', hint: '年/月，例如 2026/12' }, { k: 'amount', t: 'money', l: '預估發票金額', hint: '整個月、扣費用之前的金額；網站會再乘上成數' },
          { k: 'mode', t: 'select', l: '收款方式', opts: ['一次收', '每週一', '每週二', '每週三', '每週四', '每週五'], hint: '一次收＝一般月結客戶；每週X＝每天的銷貨在下一個星期X收款' },
          { k: 'date', t: 'date', l: '預計收款日', hint: '「一次收」才需要填：預計收到款項或支票的日子。收支票的客戶，兌現延後天數在「客戶設定」填，這裡不用自己加' }];
      },
      prep: function (f) { var P = (DATA.party && DATA.party.ar) || {}; f.name = P[f.code] ? P[f.code].name : ''; },
      blank: function (d) {
        var P = (DATA.party && DATA.party.ar) || {}, web = Object.keys(P).filter(function (c) { return /官網/.test(P[c].name); })[0] || Object.keys(P)[0] || '';
        return { code: web, month: d.today.slice(0, 7).replace('-', '/'), amount: '', mode: /官網/.test((P[web] || {}).name || '') ? '每週一' : '一次收', date: '' };
      } },
    term: { title: '中長期融資', note: '一次撥款、分期攤還的借款。填目前的剩餘本金，系統會自動算出每期的本金與利息', add: true, del: true,
      list: [['名稱', function (r) { return esc(r.name); }], ['基準日', function (r) { return dOr(r.base); }], ['基準日剩餘本金', function (r) { return money(r.balance); }, 'num'],
        ['年利率', function (r) { return r.rate + '%'; }, 'num'], ['還款方式', function (r) { return esc(r.method); }], ['每月還款日', function (r) { return r.day + ' 日'; }, 'num'],
        ['到期日', function (r) { return dOr(r.maturity); }],
        ['下次還款日', function (r) { var n = termNext(r); return n ? ymdS(n.date) : '已還清'; }],
        ['本金', function (r) { var n = termNext(r); return n ? money(n.principal) : '–'; }, 'num'], ['利息', function (r) { var n = termNext(r); return n ? money(n.interest) : '–'; }, 'num'],
        ['本期合計', function (r) { var n = termNext(r); return n ? money(n.total) : '–'; }, 'num'],
        ['列入預估', function (r) { return r.include === '否' ? '<span class="tag">不列入</span>' : '是'; }], ['備註', function (r) { return esc(r.note); }]],
      fields: [{ k: 'name', t: 'text', l: '名稱', hint: '例如：某銀行中期借款、廠房貸款' }, { k: 'method', t: 'select', l: '還款方式', opts: ['本息平均', '本金平均'], hint: '本息平均＝每期本息合計固定；本金平均＝每期本金固定、利息遞減' },
        { k: 'balance', t: 'money', l: '剩餘本金', hint: '基準日當天還沒還的本金' }, { k: 'base', t: 'date', l: '基準日', hint: '上面這個剩餘本金是哪一天的數字（通常填最近一次還款日）' },
        { k: 'rate', t: 'text', l: '年利率 %', hint: '例如 2.35。利率調整時，連同剩餘本金與基準日一起更新' }, { k: 'day', t: 'text', l: '每月還款日', hint: '1–31（31 代表月底）' },
        { k: 'maturity', t: 'date', l: '到期日（最後一期）' }, { k: 'include', t: 'select', l: '列入預估', opts: ['是', '否'] },
        { k: 'note', t: 'text', l: '備註', full: 1 }],
      blank: function (d) { return { name: '', method: '本息平均', balance: '', base: d.today, rate: '', day: '', maturity: '', include: '是', note: '' }; } },
    recurring: { title: '經常性收支', note: '每月、每年固定會發生的收付款', add: true, del: true,
      list: [['項目', function (r) { return esc(r.name); }], ['收入/支出', function (r) { return esc(r.type); }], ['金額', function (r) { return money(r.amount); }, 'num'],
        ['頻率', function (r) { return esc(r.freq); }], ['特定日', function (r) { return esc(r.day); }], ['遇假日', function (r) { return r.shift === '提前' ? '提前' : '順延'; }], ['延後營業日', function (r) { return r.lag ? r.lag + ' 天' : '–'; }],
        ['起始日', function (r) { return dOr(r.start); }], ['截止日', function (r) { return r.end && r.end < '2099' ? ymdS(r.end) : '–'; }], ['收支分類', function (r) { return esc(r.cat); }]],
      fields: [{ k: 'name', t: 'text', l: '項目' }, { k: 'type', t: 'select', l: '收入/支出', opts: ['支出', '收入'] },
        { k: 'amount', t: 'money', l: '金額' }, { k: 'cat', t: 'text', l: '收支分類', list: 1 },
        { k: 'freq', t: 'select', l: '頻率', opts: FREQS }, { k: 'day', t: 'text', l: '特定日', hint: '每月類填 1–31（31＝月底）；每年填 月/日，如 05/31；每週填 1–7' },
        { k: 'lag', t: 'select', l: '延後營業日', opts: ['0', '1', '2', '3'], hint: '扣款日順延後，再晚幾個營業日入帳（勞健保填 1）' }, { k: 'shift', t: 'select', l: '遇假日', opts: ['順延', '提前'], hint: '順延＝延到下一個營業日；提前＝提前到前一個營業日（薪資、年終）' },
        { k: 'start', t: 'date', l: '起始日' }, { k: 'end', t: 'date', l: '截止日', hint: '沒有截止日就留空' }],
      blank: function (d) { return { name: '', type: '支出', amount: '', cat: '', freq: '每月', day: '', lag: 0, shift: '順延', start: d.today, end: '' }; } },
    arL: ledgerSchema('ar'), apL: ledgerSchema('ap'), arP: partySchema('ar'), apP: partySchema('ap'),
    settings: { title: '設定', note: '儲存後會寫回「設定」分頁，下次開啟網頁就是新的預設值', add: false, del: false }
  };
  function ledgerSchema(kind) {
    var ar = kind === 'ar', T = ar ? '應收' : '應付', W = ar ? '客戶' : '廠商', V = ar ? '收' : '付';
    function amtOf(r, v) { return r.usd ? 'USD ' + usdS(v) : money(v); }
    return { title: T + '明細', add: false, del: false, upload: true, filter: 'ledger',
      note: function () { var L = ar ? DATA.arL : DATA.apL; return L ? 'ERP 截止日 ' + ymdS(L.asOf) + (L.uploaded ? '　·　上傳於 ' + L.uploaded : '') + '　·　已過預計' + V + '款日的不列入預估，可點進去改期' : '從 ERP 匯出「未結案' + T + '明細表」（Excel），按右上角上傳'; },
      empty: '還沒有上傳 ERP 的未結案' + T + '明細表',
      derive: function () {
        var items = CF.ledgerItems(DATA, kind) || [];
        items.forEach(function (x, i) { x.row = i + 1; x.baseText = amtOf(x, x.base); });
        return items.slice().sort(function (a, b) { return (b.overdue && b.inc ? 1 : 0) - (a.overdue && a.inc ? 1 : 0) || (a.date < b.date ? -1 : a.date > b.date ? 1 : a.name.localeCompare(b.name, 'zh-Hant') || b.local - a.local); });
      },
      list: [[W, function (r) { var p = ((DATA.party || {})[kind] || {})[r.code]; return esc(r.name) + newTag(p && p.isNew); }], ['預計' + V + '款日', function (r) { return dOr(r.date) + (r.newDate ? ' <span class="tag">原 ' + md(r.due) + '</span>' : r.lag ? ' <span class="tag">' + md(r.due) + ' ' + CF.lagText(r.lag) + '</span>' : ''); }],
        [ar ? '發票未收' : '帳列未付', function (r) { return amtOf(r, r.base); }, 'num'], ['成數', function (r) { return r.fixed ? '–' : r.ratio + '%'; }, 'num'],
        ['預估' + V + '款', function (r) { return r.inc ? amtOf(r, r.amount) : '–'; }, 'num'],
        ['狀態', function (r) { return !r.inc ? '<span class="tag">不列入</span>' : r.overdue ? '<span class="tag" style="color:var(--critical);border-color:var(--critical)">逾期・未列入預估</span>' : r.fixed ? '<span class="tag firm">確定金額</span>' : ''; }]],
      fields: [{ k: 'name', t: 'ro', l: W }, { k: 'due', t: 'ro', l: 'ERP 預計' + V + '款日', date: 1 }, { k: 'baseText', t: 'ro', l: ar ? '發票未收' : '帳列未付' }, { k: 'ratio', t: 'ro', l: '成數 %' },
        { k: 'fixedAmount', t: 'money', l: '確定' + V + '款金額', zero: 1, hint: '有填就直接用這個金額，不套成數；留空＝用成數計算' },
        { k: 'newDate', t: 'date', l: '改到哪一天' + V, hint: '留空＝照 ERP 的日期；逾期的填了新日期才會回到預估' }],
      save: function (rec, f) { return ['adj', { kind: kind, code: rec.code, cur: rec.cur, due: rec.due, amount: f.fixedAmount, date: f.newDate }]; } };
  }
  function newTag(d) { return d ? ' <span class="tag new" title="' + ymdS(d) + ' 匯入時新增，還沒確認">新・' + md(d) + ' 匯入</span>' : ''; }
  function partySchema(kind) {
    var ar = kind === 'ar', W = ar ? '客戶' : '廠商', V = ar ? '收' : '付';
    return { title: ar ? '客戶收款設定' : '廠商付款設定', add: false, del: false, filter: 'party',
      note: ar ? '預估收款 ＝ 發票未收 × 成數；設成「不列入」時 ERP 明細不計算，但你填的應收預估照算。標「新」的是匯入後才出現的，點進去按儲存就算確認' : '「不列入」＝不會真的付現（例如通路費用從貨款扣抵）；與客戶同名的廠商預設不列入。標「新」的是匯入後才出現的，點進去按儲存就算確認',
      empty: '上傳 ERP 明細後，這裡會自動列出所有' + W,
      derive: function () {
        var P = (DATA.party && DATA.party[kind]) || {}, L = ar ? DATA.arL : DATA.apL, tot = {};
        ((L && L.groups) || []).forEach(function (g) { tot[g.code] = (tot[g.code] || 0) + g.local; });
        return Object.keys(P).map(function (c) { return { row: P[c].row, code: c, name: P[c].name, ratio: P[c].ratio, inc: P[c].inc ? '是' : '否', lag: P[c].lag || 0,
          lagMode: typeof P[c].lag === 'string' ? P[c].lag : P[c].lag ? '天數' : '', lagDays: typeof P[c].lag === 'number' && P[c].lag ? P[c].lag : '', total: tot[c] || 0, isNew: P[c].isNew || '' }; })
          .sort(function (a, b) { return (b.isNew ? 1 : 0) - (a.isNew ? 1 : 0) || b.total - a.total; });
      },
      list: [['代號', function (r) { return esc(r.code); }], [W, function (r) { return esc(r.name) + newTag(r.isNew); }], ['目前未' + V + '（本幣）', function (r) { return mOr(r.total); }, 'num'],
        ['成數', function (r) { return r.ratio + '%'; }, 'num'], [ar ? '兌現延後' : '付款延後', function (r) { return !r.lag ? '–' : typeof r.lag === 'number' ? r.lag + ' 天' : r.lag; }], ['列入預估', function (r) { return r.inc === '否' ? '<span class="tag">不列入</span>' : '是'; }]],
      fields: [{ k: 'name', t: 'ro', l: W }, { k: 'total', t: 'ro', l: '目前未' + V, money: 1 },
        { k: 'ratio', t: 'text', l: V + '款成數 %', hint: ar ? '實際會收到發票金額的幾成，例如 70' : '通常是 100' }, { k: 'inc', t: 'select', l: '列入預估', opts: ['是', '否'] },
        { k: 'lagMode', t: 'select', l: ar ? '支票兌現' : '付款兌現', opts: ['', '次月底', '次二月底', '天數'], labels: { '': '不延後（現金、匯款）', '次月底': '次月底', '次二月底': '次二月底', '天數': '固定天數（右邊填）' },
          hint: ar ? 'ERP 的預計收款日是收到支票的日子。次月底＝收票那個月的下個月最後一天兌現，例如 12/31 收票 → 1/31、1/31 收票 → 2/28' : '開票付款、對方晚一點才兌現時使用' },
        { k: 'lagDays', t: 'text', l: '固定天數', hint: '選「固定天數」才需要填，例如 45' }],
      save: function (rec, f) { return ['party', { kind: kind, code: rec.code, ratio: f.ratio, inc: f.inc, lag: f.lagMode === '天數' ? f.lagDays : f.lagMode }]; } };
  }
  var LAST_MS = null;
  function server(fn, args, ok, bad) {
    var t0 = Date.now();
    window.backend(fn, args, function (res) { LAST_MS = Date.now() - t0; ok(res); }, function (e) { bad(e.message); });
  }
  function openEdit() {
    [].forEach.call($('eSeg').children, function (b) { b.setAttribute('aria-pressed', b.dataset.k === EK); });
    if (EC[CUR]) return renderEdit();
    var key = CUR;
    $('eStatus').textContent = '讀取中…'; $('eBody').innerHTML = ''; $('eAdd').hidden = true; $('eRO').hidden = true;
    $('eTitle').textContent = SCHEMA[EK].title; $('eNote').textContent = ''; $('eUp').hidden = true;
    server('getEditData', [key], function (d) {
      EC[key] = d;
      if (CUR === key && tab === 'e') { $('eStatus').textContent = ''; renderEdit(); }
    }, function (m) { $('eStatus').textContent = '讀取失敗：' + m; });
  }
  $('eSeg').addEventListener('click', function (e) { var b = e.target.closest('button'); if (!b) return; EK = b.dataset.k; EF = { q: '', st: '', mo: '', day: '' }; $('eStatus').textContent = ''; openEdit(); });
  function renderEdit() {
    var d = EC[CUR], sc = SCHEMA[EK];
    if (!d) return;
    $('eTitle').textContent = sc.title; $('eNote').textContent = typeof sc.note === 'function' ? sc.note() : sc.note;
    $('eTitle').textContent = sc.pageTitle || sc.title; $('eNote').textContent = sc.pageTitle ? (sc.pageNote || '') : $('eNote').textContent;
    $('eAdd').hidden = !(d.canEdit && sc.add) || !!sc.also; $('eUp').hidden = !(d.canEdit && sc.upload);
    $('eRO').hidden = d.canEdit;
    if (!d.canEdit) $('eRO').textContent = '目前是唯讀模式' + (d.user ? '（' + d.user + '）' : '') + '：你的帳號對這份試算表只有檢視權限。要在網頁上修改資料，請試算表的管理者把你改成「編輯者」，再按「重新讀取」。';
    $('eFilter').hidden = true;
    if (EK === 'settings') return renderSettings(d);
    var rows = (sc.derive ? sc.derive() : d[EK]).slice(), body;
    if (sc.only) rows = rows.filter(sc.only);
    if (sc.sort) rows.sort(sc.sort);
    if (!rows.length && sc.empty) body = '<div class="empty">' + sc.empty + '</div>';
    else {
      if (sc.filter && rows.length) rows = applyFilter(sc, rows);
      body = rows.length ? tableHtml(sc, rows, EK, d.canEdit)
        : '<div class="empty">' + (sc.filter ? '沒有符合條件的資料' : '目前沒有資料' + (d.canEdit && sc.add ? '，按右上角「＋ 新增」開始輸入' : '')) + '</div>';
    }
    // 一頁放好幾張表（融資：總覽、銀行額度、借款動用、中長期融資、利息試算），每張表有自己的新增按鈕
    if (sc.also) {
      var secHead = function (k, x, extra) {
        return '<div class="hd" style="margin-top:28px"><h2>' + x.title + '</h2><span class="note">' + (typeof x.note === 'function' ? x.note() : x.note) + '</span></div>' +
          '<div style="margin:0 0 10px;display:flex;align-items:center;flex-wrap:wrap;gap:6px">' + (d.canEdit && x.add ? '<button type="button" class="btn primary" data-add="' + k + '">＋ 新增' + x.title + '</button>' : '') + (extra || '') + '</div>';
      };
      body = (sc.top ? sc.top(d) : '') + secHead(EK, sc).replace('margin-top:28px', 'margin-top:4px') + body;
      sc.also.forEach(function (k2) {
        var s2 = SCHEMA[k2], r2 = (s2.derive ? s2.derive() : d[k2] || []).slice();
        if (s2.only) r2 = r2.filter(s2.only);
        if (s2.sort) r2.sort(s2.sort);
        var nOld = s2.old ? r2.filter(s2.old).length : 0;
        if (nOld && !SHOW_OLD) r2 = r2.filter(function (r) { return !s2.old(r); });
        var tog = nOld ? '<label class="ctl" style="margin-left:12px"><input type="checkbox" id="eOld"' + (SHOW_OLD ? ' checked' : '') + '> ' + s2.oldLabel + '（' + nOld + ' 筆）</label>' : '';
        body += secHead(k2, s2, tog) + (r2.length ? tableHtml(s2, r2, k2, d.canEdit) : '<div class="empty">' + (nOld ? '目前沒有動用中的借款' : (s2.empty || '目前沒有資料')) + '</div>');
      });
    }
    if (sc.extra) body += sc.extra(d);
    $('eBody').innerHTML = body; stickHeads();
    if ($('eIntY')) $('eIntY').addEventListener('change', function () { INT_Y = +this.value; renderEdit(); });
    [].forEach.call($('eBody').querySelectorAll('button[data-add]'), function (bt) { bt.addEventListener('click', function () { openForm(0, bt.dataset.add); }); });
    if ($('eOld')) $('eOld').addEventListener('change', function () { SHOW_OLD = this.checked; renderEdit(); });
    if (d.canEdit) [].forEach.call($('eBody').querySelectorAll('tbody tr'), function (tr) {
      if (tr.dataset.row) tr.addEventListener('click', function () { openForm(+tr.dataset.row, tr.dataset.kind); });
    });
  }
  function tableHtml(sc, rows, kind, canEdit) {
    // 欄位依內容寬度靠左排，多出來的空間都給最後一個資料欄
    var gi = sc.list.length - 1, cls = function (c, i) { var k = (c[2] || '') + (i === gi ? ' grow' : ''); return k.trim() ? ' class="' + k.trim() + '"' : ''; };
    var h = '<div class="tbl-wrap freeze"><table class="edit"><thead><tr>' + sc.list.map(function (c, i) { return '<th' + cls(c, i) + '>' + c[0] + '</th>'; }).join('') +
      (canEdit ? '<th class="act"><span class="sr">操作</span></th>' : '') + '</tr></thead><tbody>';
    rows.forEach(function (r) {
      var lk = canEdit && locked(kind, r);
      h += '<tr data-row="' + r.row + '" data-kind="' + kind + '"' + (lk ? ' class="pend"' : canEdit ? ' class="can"' : '') + '>' + sc.list.map(function (c, i) { return '<td' + cls(c, i) + '>' + c[1](r) + '</td>'; }).join('') +
        (canEdit ? '<td class="act">' + (lk ? '寫入中…' : '<button class="linkbtn" data-row="' + r.row + '">編輯</button>') + '</td>' : '') + '</tr>';
    });
    h += '</tbody>';
    if (sc.totals && rows.length > 1) {
      var t = sc.totals(rows);
      h += '<tfoot><tr class="bal">' + sc.list.map(function (c, i) { return '<td' + cls(c, i) + '>' + (t[i] == null ? '' : t[i]) + '</td>'; }).join('') + (canEdit ? '<td class="act"></td>' : '') + '</tr></tfoot>';
    }
    return h + '</table></div>';
  }
  // 搜尋與篩選（應收／應付明細、客戶成數、廠商設定）
  var EF = { q: '', st: '', mo: '', day: '' };
  var FOPT = {
    ledger: [['', '全部狀態'], ['in', '列入預估'], ['od', '逾期・未列入'], ['ex', '不列入'], ['adj', '有調整（確定金額或改期）']],
    party: [['', '全部'], ['nw', '新增、還沒確認'], ['in', '列入預估'], ['ex', '不列入'], ['r', '成數不是 100%']]
  };
  function setOptions(el, opts, val) {
    var h = opts.map(function (o) { return '<option value="' + o[0] + '">' + esc(o[1]) + '</option>'; }).join('');
    if (el.dataset.h !== h) { el.innerHTML = h; el.dataset.h = h; }
    el.value = val; if (el.value !== val) el.value = '';
    return el.value;
  }
  function applyFilter(sc, all) {
    var led = sc.filter === 'ledger';
    $('eFilter').hidden = false; $('eMo').hidden = !led; $('eDay').hidden = !led;
    if ($('eQ').value !== EF.q) $('eQ').value = EF.q;
    EF.st = setOptions($('eSt'), FOPT[sc.filter], EF.st);
    if (led) {
      var seen = {}, ms = [];
      all.forEach(function (r) { var m = r.date.slice(0, 7); if (!seen[m]) { seen[m] = 1; ms.push(m); } });
      ms.sort();
      EF.mo = setOptions($('eMo'), [['', '全部月份']].concat(ms.map(function (m) { return [m, m.replace('-', '/')]; })), EF.mo);
      // 日期：只列出有帳款的日子；先選了月份就只列那個月
      var sd = {}, ds = [];
      all.forEach(function (r) { if ((!EF.mo || r.date.slice(0, 7) === EF.mo) && !sd[r.date]) { sd[r.date] = 1; ds.push(r.date); } });
      ds.sort();
      EF.day = setOptions($('eDay'), [['', '全部日期']].concat(ds.map(function (x) { return [x, ymdS(x) + '（' + WD[CF.dow(x)] + '）']; })), EF.day);
    } else { EF.mo = ''; EF.day = ''; }
    var q = EF.q.trim().toLowerCase();
    var out = all.filter(function (r) {
      if (q && (r.name + ' ' + r.code).toLowerCase().indexOf(q) < 0) return false;
      if (EF.mo && r.date.slice(0, 7) !== EF.mo) return false;
      if (EF.day && r.date !== EF.day) return false;
      if (!EF.st) return true;
      if (led) return EF.st === 'in' ? r.inc && !r.overdue : EF.st === 'od' ? r.inc && r.overdue : EF.st === 'ex' ? !r.inc : (r.fixed || !!r.newDate);
      return EF.st === 'nw' ? !!r.isNew : EF.st === 'in' ? r.inc === '是' : EF.st === 'ex' ? r.inc === '否' : r.ratio !== 100;
    });
    var on = !!(q || EF.st || EF.mo || EF.day), txt = (on ? '顯示 ' + out.length + ' / ' + all.length + ' 筆' : '共 ' + all.length + ' 筆');
    if (led) {
      var twd = 0, usd = 0;
      out.forEach(function (r) { if (!r.inc || r.overdue) return; if (r.usd) usd += r.amount; else twd += r.amount; });
      txt += '　·　列入預估合計 ' + money(twd) + (usd ? '（另有 USD ' + usdS(usd) + '）' : '');
    }
    $('eCount').textContent = txt; $('eClr').hidden = !on;
    var nw = led ? 0 : all.filter(function (r) { return r.isNew && !locked(EK, r); }).length;
    $('eNewOk').hidden = !nw || !EC[CUR].canEdit; $('eNewOk').textContent = '新增的 ' + nw + ' 家都確認了';
    return out;
  }
  var qt;
  $('eQ').addEventListener('input', function () { var v = this.value; clearTimeout(qt); qt = setTimeout(function () { EF.q = v; renderEdit(); }, 120); });
  $('eSt').addEventListener('change', function () { EF.st = this.value; renderEdit(); });
  $('eMo').addEventListener('change', function () { EF.mo = this.value; EF.day = ''; renderEdit(); });
  $('eDay').addEventListener('change', function () { EF.day = this.value; renderEdit(); });
  $('eNewOk').addEventListener('click', function () {
    var kind = EK, pk = kind === 'arP' ? 'ar' : 'ap', codes = SCHEMA[kind].derive().filter(function (r) { return r.isNew && !locked(kind, r); }).map(function (r) { return r.code; });
    if (!codes.length || EBUSY) return;
    enqueue({ kind: kind, f: null, edit: true, ident: null, msg: '已標為確認', locks: codes.map(function (c) { return kind + '|p:' + c; }),
      patch: function (ec, data) { codes.forEach(function (c) { var p = ((data.party || {})[pk] || {})[c]; if (p) p.isNew = ''; }); },
      call: function () { return ['saveRow', [CUR, 'party', null, null, { kind: pk, confirmAll: true, codes: codes }]]; } });
  });
  $('eClr').addEventListener('click', function () { EF = { q: '', st: '', mo: '', day: '' }; renderEdit(); $('eQ').focus(); });
  // 短期借款利息試算：每月利息 ＝ 金額 × 年利率 ÷ 12；總利息 ＝ 金額 × 年利率 × 借款天數 ÷ 365
  function dayDiff(a, b) { return Math.round((Date.parse(b) - Date.parse(a)) / 864e5); }
  function drawInt(r) {
    if (!(r.amount > 0) || r.rate === '' || r.rate == null) return null;
    var y = r.amount * r.rate / 100, days = r.date && r.maturity ? Math.max(0, dayDiff(r.date, r.maturity)) : null;
    return { month: Math.round(y / 12), total: days == null ? null : Math.round(y * days / 365), days: days };
  }
  // 某一年的利息：短期依每筆動用落在該年的天數計算；中長期用攤還表上該年各期的利息
  var INT_Y = null;
  function interestHtml(d) {
    var today = DATA.today, cy = +today.slice(0, 4), years = {}, draws = (d.credit || []).filter(function (r) { return r.amount > 0 && r.date && r.maturity; });
    years[cy] = 1; draws.forEach(function (r) { years[+r.date.slice(0, 4)] = 1; years[+r.maturity.slice(0, 4)] = 1; });
    var ys = Object.keys(years).map(Number).sort(); if (INT_Y == null || !years[INT_Y]) INT_Y = cy;
    var y0 = INT_Y + '-01-01', y1 = (INT_Y + 1) + '-01-01', cut = today < y0 ? y0 : today >= y1 ? y1 : CF.addDays(today, 1);
    function span(a, b, lo, hi) { var f = a > lo ? a : lo, t = b < hi ? b : hi; return t > f ? dayDiff(f, t) : 0; }
    var by = {}, order = [], noRate = 0, S = { a: 0, b: 0 }, T = { a: 0, b: 0 };
    draws.forEach(function (r) {
      if (!span(r.date, r.maturity, y0, y1)) return;
      if (r.rate === '' || r.rate == null) { noRate++; return; }
      var per = r.amount * r.rate / 100 / 365, g = by[r.bank];
      if (!g) { g = by[r.bank] = { a: 0, b: 0 }; order.push(r.bank); }
      g.a += per * span(r.date, r.maturity, y0, cut); g.b += per * span(r.date, r.maturity, y0, y1);
    });
    var rowsH = '', line = function (n, a, b, cls, tag) { return '<tr' + (cls ? ' class="' + cls + '"' : '') + '><td>' + n + (tag || '') + '</td><td class="num">' + money(a) + '</td><td class="num">' + money(b) + '</td><td class="grow"></td></tr>'; };
    order.sort(function (a, b) { return a.localeCompare(b, 'zh-Hant'); }).forEach(function (bk) { S.a += by[bk].a; S.b += by[bk].b; rowsH += line('短期・' + esc(bk), by[bk].a, by[bk].b); });
    var termNote = '';
    (DATA.term || []).forEach(function (t) {
      var a = 0, b = 0;
      CF.termSchedule(t).forEach(function (p) { if (p.date >= y0 && p.date < y1) { b += p.interest; if (p.date < cut) a += p.interest; } });
      if (t.base > y0 && t.base < y1) termNote = '中長期融資只能從各筆的基準日起算，基準日之前今年已經付的利息沒有算進來。';
      if (a || b) { T.a += a; T.b += b; rowsH += line('中長期・' + esc(t.name), a, b); }
    });
    if (!rowsH) rowsH = '<tr><td colspan="4" class="empty" style="border:0">這一年沒有可以試算的利息' + (noRate ? '（有 ' + noRate + ' 筆借款沒有填利率）' : '') + '</td></tr>';
    else rowsH += '<tfoot>' + line('總計', S.a + T.a, S.b + T.b, 'bal') + '</tfoot>';
    var isCur = INT_Y === cy;
    return '<div class="hd" style="margin-top:28px"><h2>利息試算</h2><span class="note">短期 ＝ 金額 × 利率 × 天數 ÷ 365；中長期 ＝ 攤還表各期利息。是試算值，實際以銀行扣款為準' + '</span></div>' +
      '<div style="margin:0 0 10px;display:flex;align-items:center;flex-wrap:wrap;gap:10px"><label class="ctl">年度 <select id="eIntY">' + ys.map(function (y) { return '<option value="' + y + '"' + (y === INT_Y ? ' selected' : '') + '>' + y + '</option>'; }).join('') + '</select></label>' +
      (noRate ? '<span class="note" style="color:var(--critical)">有 ' + noRate + ' 筆借款沒有填利率，沒有算進來</span>' : '') + (termNote ? '<span class="note">' + termNote + '</span>' : '') + '</div>' +
      '<div class="tbl-wrap"><table class="edit"><thead><tr><th>項目</th><th class="num">' + (isCur ? '年初至今天' : INT_Y < cy ? '全年' : '至今天') + '</th><th class="num">' + (isCur ? '全年預估' : '全年') + '</th><th class="grow"></th></tr></thead><tbody>' + rowsH + '</table></div>';
  }
  function pct(v) { return v === '' || v == null ? '–' : (Math.round(v * 1e4) / 1e4) + '%'; }
  function termNext(r) {
    var sch = CF.termSchedule({ base: r.base, balance: r.balance, rate: r.rate, method: r.method, day: +r.day, maturity: r.maturity });
    for (var i = 0; i < sch.length; i++) if (sch[i].date > DATA.today) return sch[i];
    return null;
  }
  function fieldHtml(f, v, lists) {
    var id = 'ef_' + f.k, h = '<div class="fld' + (f.full ? ' full' : '') + '"><label for="' + id + '">' + f.l + '</label>';
    if (f.t === 'ro') h += '<div class="rov" id="' + id + '">' + (f.money ? money(v) : f.date ? dOr(v) : esc(v)) + '</div>';
    else if (f.t === 'select') h += '<select id="' + id + '">' + f.opts.map(function (o) {
      return '<option value="' + esc(o) + '"' + (String(v == null ? '' : v) === o ? ' selected' : '') + '>' + esc(f.labels && f.labels[o] || o) + '</option>'; }).join('') + '</select>';
    else if (f.t === 'date') h += '<input type="date" id="' + id + '" value="' + esc(v || '') + '">';
    else if (f.t === 'money') h += '<input type="text" inputmode="numeric" autocomplete="off" class="num" id="' + id + '" value="' + (v === '' || v == null || (!f.zero && v === 0) ? '' : nf.format(v)) + '">';
    else h += '<input type="text" autocomplete="off" id="' + id + '" value="' + esc(v == null ? '' : v) + '"' + (f.list ? ' list="' + id + '_l"' : '') + '>' +
      (f.list ? '<datalist id="' + id + '_l">' + (lists[f.k] || []).map(function (o) { return '<option value="' + esc(o) + '">'; }).join('') + '</datalist>' : '');
    return h + (f.hint ? '<div class="hint">' + f.hint + '</div>' : '') + '</div>';
  }
  // retry：儲存失敗的那一筆，重新打開表單並帶回剛才填的內容
  function openForm(row, kind, retry) {
    var k0 = kind || EK, d = EC[CUR], sc = SCHEMA[k0];
    if (!d || !d.canEdit || !sc.fields || EBUSY) return false;
    var src = sc.derive ? sc.derive() : d[k0], isEdit = retry ? retry.edit : !!row;
    var rec = retry ? (retry.edit ? src.filter(function (r) { return identOf(k0, r) === retry.ident; })[0] : sc.blank(d))
      : row ? src.filter(function (r) { return r.row === row; })[0] : sc.blank(d);
    if (!rec) return false;
    if (!retry && row && locked(k0, rec)) { flash('這一筆還在寫入試算表，寫完才能再修改'); return false; }
    FK = k0; row = isEdit ? rec.row : 0;
    ECUR = isEdit ? rec : null;
    var lists = {};
    sc.fields.forEach(function (f) {
      if (!f.list) return;
      var seen = {};
      lists[f.k] = src.map(function (r) { return r[f.k]; }).filter(function (x) { return x && !seen[x] && (seen[x] = 1); });
    });
    $('eDlgTitle').textContent = (row ? '編輯' : '新增') + sc.title;
    $('eFields').innerHTML = sc.fields.map(function (f) { return fieldHtml(f, rec[f.k], lists); }).join('');
    [].forEach.call($('eFields').querySelectorAll('input.num'), function (inp) {
      inp.addEventListener('blur', function () { var n = parseMoney(inp.value); inp.value = n === '' || isNaN(n) ? inp.value : nf.format(n); });
    });
    if (FK === 'credit' && !row && $('ef_bank') && $('ef_rate')) $('ef_bank').addEventListener('change', function () {
      var bi = (EC[CUR].bankInfo || {})[this.value]; $('ef_rate').value = bi && bi.rate !== '' && bi.rate != null ? bi.rate : '';
    });
    $('eErr').textContent = ''; $('eDel').hidden = !(row && sc.del); $('eDel').textContent = '刪除'; delete $('eDel').dataset.sure;
    var dlg = $('eDlg');
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
    if (retry && retry.f) sc.fields.forEach(function (fd) {
      var el = $('ef_' + fd.k), v = retry.f[fd.k]; if (!el || fd.t === 'ro' || !(fd.k in retry.f)) return;
      el.value = fd.t === 'money' && v !== '' && !isNaN(v) ? nf.format(v) : v;
    });
    var first = $('eFields').querySelector('input, select'); if (first) first.focus();
    return true;
  }
  function closeForm() { var dlg = $('eDlg'); if (dlg.close) dlg.close(); else dlg.removeAttribute('open'); setTimeout(afterClose, 0); }
  function parseMoney(s) { s = String(s).replace(/[,\s$]/g, ''); return s === '' ? '' : Number(s); }
  // ====================================================================
  // 儲存佇列：按下儲存後視窗馬上關、畫面馬上更新，可以接著填下一筆；
  // 網站在背景一筆一筆依序寫入試算表。
  //   QBASE＝伺服器已確認的資料；畫面＝QBASE ＋ 還沒寫完的每一筆（patch）。
  //   每寫完一筆就用伺服器回傳的結果更新 QBASE，再把剩下的重新套上去。
  //   失敗時：那一筆從畫面還原、後面的暫停，表單連同剛才填的內容重新打開。
  // ====================================================================
  var Q = [], QRUN = false, QPAUSE = false, QBASE = null, QFAIL = null, QSEQ = 0, NEG = 0;
  function clone(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }
  function identOf(kind, r) {
    if (kind === 'bank') return 'b:' + r.bank;
    if (kind === 'arP' || kind === 'apP') return 'p:' + r.code;
    if (kind === 'arL' || kind === 'apL') return 'l:' + r.code + '|' + r.cur + '|' + r.due;
    return r.row < 0 ? 'n:' + r.row : 's:' + r.sig;
  }
  // 還在佇列裡（或剛失敗、等使用者處理）的那一筆不能再開來改
  function locked(kind, r) {
    if (r.row < 0) return true;
    var id = kind + '|' + identOf(kind, r), all = QFAIL ? Q.concat([QFAIL.op]) : Q;
    return all.some(function (op) { return op.locks.indexOf(id) >= 0; });
  }
  // 同一列用內容指紋找（列號可能因為前面的刪除而改變）；列號也相同的優先
  function pickRow(list, sig, row) {
    var hit = null;
    (list || []).forEach(function (r) { if (r.sig === sig && r.row >= 0 && (!hit || r.row === row)) hit = r; });
    return hit;
  }
  function numish(k, v) { return (k === 'rate' || k === 'day' || k === 'lag') && v !== '' && v != null && !isNaN(v) ? Number(v) : v; }
  function opRow(kind, cur, f) {
    var sig = cur ? cur.sig : null, row0 = cur ? cur.row : 0, nid = cur ? 0 : -(++NEG);
    return { kind: kind, f: f, edit: !!cur, ident: cur ? identOf(kind, cur) : null, msg: '已儲存', locks: cur ? [kind + '|s:' + sig] : [],
      patch: function (ec) {
        var L = ec[kind] || (ec[kind] = []), k;
        if (cur) { var r = pickRow(L, sig, row0); if (r) for (k in f) r[k] = numish(k, f[k]); }
        else { var n = { row: nid }; for (k in f) n[k] = numish(k, f[k]); L.push(n); }
      },
      call: function (ec) {
        if (!cur) return ['saveRow', [CUR, kind, null, null, f]];
        var r = pickRow(ec[kind], sig, row0); return r ? ['saveRow', [CUR, kind, r.row, sig, f]] : null;
      } };
  }
  function opDel(kind, cur) {
    var sig = cur.sig, row0 = cur.row;
    return { kind: kind, f: null, edit: true, ident: identOf(kind, cur), msg: '已刪除', locks: [kind + '|s:' + sig],
      patch: function (ec) { var L = ec[kind] || [], r = pickRow(L, sig, row0), i = r ? L.indexOf(r) : -1; if (i >= 0) L.splice(i, 1); },
      call: function (ec) { var r = pickRow(ec[kind], sig, row0); return r ? ['deleteRow', [CUR, kind, r.row, sig]] : null; } };
  }
  // 銀行額度、客戶／廠商設定、確定金額與改期：不靠列號，用名稱或代號對應
  function opSend(kind, cur, a, f, msg) {
    var sk = a[0], p = a[1], locks = [], patch = function () {}, nid = -(++NEG);
    function drawLocks(bank) { ((EC[CUR] && EC[CUR].credit) || []).forEach(function (r) { if (r.bank === bank && r.amount && r.row >= 0) locks.push('credit|s:' + r.sig); }); }
    if (sk === 'party') {
      locks = [kind + '|p:' + p.code];
      patch = function (ec, data) {
        var P = data.party && data.party[p.kind] && data.party[p.kind][p.code]; if (!P) return;
        P.isNew = ''; P.ratio = Number(p.ratio); P.inc = p.inc !== '否'; P.lag = /^次二?月底$/.test(p.lag) ? p.lag : (Number(p.lag) || 0);
      };
    } else if (sk === 'adj') {
      locks = [kind + '|l:' + p.code + '|' + p.cur + '|' + p.due];
      patch = function (ec, data) {
        var A = data.adj || (data.adj = []), i = -1, noAmt = p.amount === '' || p.amount == null;
        A.forEach(function (x, j) { if (x.kind === p.kind && x.code === p.code && x.cur === p.cur && x.due === p.due) i = j; });
        if (noAmt && !p.date) { if (i >= 0) A.splice(i, 1); return; }
        var n = { kind: p.kind, code: p.code, cur: p.cur, due: p.due, amount: noAmt ? '' : Number(p.amount), date: p.date || '', row: 0 };
        if (i >= 0) A[i] = n; else A.push(n);
      };
    } else if (sk === 'bank') {
      var old = !p.isNew && p.oldBank && p.oldBank !== p.bank ? p.oldBank : '';
      locks = ['bank|b:' + p.bank]; drawLocks(p.bank);
      if (old) { locks.push('bank|b:' + old); drawLocks(old); }
      patch = function (ec) {
        var L = ec.credit || (ec.credit = []), info = ec.bankInfo || (ec.bankInfo = {}), has = false;
        var nv = function (v) { return v === '' || v == null ? '' : Number(v); };
        if (old) { L.forEach(function (r) { if (r.bank === old) r.bank = p.bank; }); delete info[old]; }
        L.forEach(function (r) {
          if (r.bank !== p.bank) return;
          if (r.amount) r.limit = 0; else { r.limit = Number(p.limit); if (!has) r.note = p.note; has = true; }
        });
        if (!has) L.push({ row: nid, bank: p.bank, limit: Number(p.limit), amount: 0, date: null, maturity: null, include: '', note: p.note, rate: '' });
        info[p.bank] = { from: p.from || '', to: p.to || '', rate: nv(p.rate), fee: nv(p.fee), cover: nv(p.cover) };
      };
    } else if (sk === 'bankDel') {
      locks = ['bank|b:' + p.bank];
      patch = function (ec) {
        ec.credit = (ec.credit || []).filter(function (r) { return !(r.bank === p.bank && !r.amount); });
        if (ec.bankInfo) delete ec.bankInfo[p.bank];
      };
    }
    return { kind: kind, f: f, edit: !!cur, ident: cur ? identOf(kind, cur) : null, msg: msg || '已儲存', locks: locks, patch: patch,
      call: function () { return ['saveRow', [CUR, sk, null, null, p]]; } };
  }
  function qSnap() { QBASE = { ec: clone(EC[CUR]), party: clone(DATA.party), adj: clone(DATA.adj) }; }
  function qReplay() {
    EC[CUR] = clone(QBASE.ec); DATA.party = clone(QBASE.party); DATA.adj = clone(QBASE.adj);
    Q.forEach(function (op) { op.patch(EC[CUR], DATA); });
  }
  function qStatus() {
    var n = Q.length, b = $('qBadge');
    b.hidden = !n && !QFAIL;
    b.textContent = QFAIL ? '有一筆儲存失敗，請處理' + (n ? '（另有 ' + n + ' 筆等待寫入）' : '') : n > 1 ? '寫入試算表中，還有 ' + n + ' 筆' : '寫入試算表中…';
    if (n || QFAIL) $('eStatus').textContent = b.textContent;
  }
  var flashT;
  function flash(m) {
    var b = $('qBadge'); b.hidden = false; b.textContent = m; $('eStatus').textContent = m;
    clearTimeout(flashT); flashT = setTimeout(function () { if ($('eStatus').textContent === m) $('eStatus').textContent = ''; qStatus(); }, 3000);
  }
  function qBlocked(what) {
    if (!Q.length && !QFAIL) return false;
    flash('還有資料正在寫入試算表，寫完才能' + what); return true;
  }
  function enqueue(op, front) {
    if (!Q.length || !QBASE) qSnap();
    if (front) { Q.unshift(op); qReplay(); } else { Q.push(op); op.patch(EC[CUR], DATA); }
    init(DATA, true); qStatus(); pump();
  }
  function pump() {
    if (QRUN || QPAUSE || !Q.length) return;
    var op = Q[0], c = op.call(QBASE.ec);
    if (!c) return qFail(op, '找不到這一列，可能已經在試算表裡被修改或刪除。請按「重新讀取」後再試');
    QRUN = true; qStatus();
    server(c[0], c[1], function (res) { QRUN = false; qDone(op, res); }, function (m) { QRUN = false; qFail(op, m); });
  }
  var WARN_ORDER = ['base', 'old', 'recurring', 'other', 'credit', 'notes', 'term', 'arEst', 'ledger', 'hist'];
  function mergeRes(res) {
    if (res.part && DATA && EC[CUR]) {
      // 局部更新：伺服器只回傳這次有變的區塊，套到現有資料上再重算
      var k;
      for (k in res.data) if (k !== 'partial' && k !== 'warnBy') DATA[k] = res.data[k];
      DATA.warnBy = DATA.warnBy || {};
      for (k in (res.data.warnBy || {})) DATA.warnBy[k] = res.data.warnBy[k];
      DATA.warnings = [];
      WARN_ORDER.forEach(function (sx) { (DATA.warnBy[sx] || []).forEach(function (m) { DATA.warnings.push(m); }); });
      for (k in res.edit) if (k !== 'partial') EC[CUR][k] = res.edit[k];
    } else { EC[CUR] = res.edit; DATA = res.data; }
  }
  function qDone(op, res) {
    Q.shift(); QSEQ++;
    EC[CUR] = QBASE.ec; DATA.party = QBASE.party; DATA.adj = QBASE.adj; // 回到伺服器已確認的狀態，再套上這次的結果
    mergeRes(res);
    if (H.from) H.loadedFrom = CF.addDays(DATA.today, -90);
    if (Q.length) { qSnap(); Q.forEach(function (o) { o.patch(EC[CUR], DATA); }); } else QBASE = null;
    init(DATA, true);
    qStatus();
    if (!Q.length) {
      var msg = op.msg;
      if (LAST_MS) msg += '（' + (LAST_MS / 1000).toFixed(1) + ' 秒）';
      $('eStatus').textContent = msg; setTimeout(function () { if ($('eStatus').textContent === msg) $('eStatus').textContent = ''; }, 8000);
    }
    pump();
  }
  function qFail(op, m) {
    Q.shift(); QPAUSE = true; QFAIL = { op: op, m: m, shown: false };
    if (QBASE) { qReplay(); if (!Q.length) QBASE = null; }
    init(DATA, true); qStatus();
    if (!$('eDlg').open) showFail();
  }
  function showFail() {
    var op = QFAIL.op, m = QFAIL.m;
    QFAIL.shown = true;
    if (!openForm(0, op.kind, op)) { QFAIL = null; QPAUSE = false; qStatus(); $('eStatus').textContent = '儲存失敗：' + m; pump(); return; }
    $('eErr').textContent = (op.f ? '儲存失敗：' : '刪除失敗：') + m + (Q.length ? '　後面還有 ' + Q.length + ' 筆，等這一筆處理完（重新儲存或按取消）才會繼續寫入。' : '');
  }
  // 表單關閉之後：有失敗的那一筆還沒處理就打開它；已經處理完（重存或取消）就繼續寫後面的
  function afterClose() {
    if ($('eDlg').open || !QFAIL) return;
    if (!QFAIL.shown) return showFail();
    QFAIL = null; QPAUSE = false; qStatus(); if (!Q.length && /儲存失敗/.test($('eStatus').textContent)) $('eStatus').textContent = ''; pump();
  }
  $('eDlg').addEventListener('close', function () { setTimeout(afterClose, 0); });
  window.addEventListener('beforeunload', function (e) { if (Q.length) { e.preventDefault(); e.returnValue = ''; } });
  // 送出前先在網頁上檢查（規則和伺服器一樣），填錯馬上知道，不用等寫入
  function validate(kind, f, cur) {
    var dOK = function (v) { return /^\d{4}-\d{2}-\d{2}$/.test(v || ''); };
    var pOK = function (v, max) { return v === '' || v == null || (isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= max); };
    if (kind === 'other') {
      if (!dOK(f.date)) return '請填寫日期'; if (!f.name) return '請填寫項目';
      if (!(f.amount > 0)) return '金額必須是大於 0 的數字';
    } else if (kind === 'recurring') {
      if (!f.name) return '請填寫項目'; if (f.amount === '' || !(f.amount >= 0)) return '請填寫金額';
      var dy = String(f.day), m;
      if (f.freq === '每年') { m = dy.match(/^(\d{1,2})\s*[\/\-]\s*(\d{1,2})$/); if (!m || +m[1] < 1 || +m[1] > 12 || +m[2] < 1 || +m[2] > 31) return '頻率為每年時，特定日請填「月/日」，例如 05/31'; }
      else if (!/^\d{1,2}$/.test(dy) || +dy < 1 || +dy > (f.freq === '每週' ? 7 : 31)) return f.freq === '每週' ? '頻率為每週時，特定日請填 1–7（1＝週一）' : '特定日請填 1–31（31 代表月底）';
      if (!dOK(f.start)) return '請填寫起始日'; if (f.end && f.end < f.start) return '截止日不能早於起始日';
    } else if (kind === 'credit') {
      if (!f.bank) return '請選擇銀行（新的銀行請先在銀行額度新增）'; if (!(f.amount > 0)) return '請填寫動用金額';
      if (!dOK(f.maturity)) return '有動用金額時，請填寫到期日'; if (f.date && f.maturity < f.date) return '到期日不能早於動用日';
      if (!pOK(f.rate, 30)) return '利率請填 0–30，例如 2.35';
    } else if (kind === 'term') {
      if (!f.name) return '請填寫名稱（例如：某銀行中期借款）'; if (!(f.balance > 0)) return '請填寫剩餘本金';
      if (!dOK(f.base)) return '請填寫基準日'; if (!dOK(f.maturity)) return '請填寫到期日'; if (f.maturity <= f.base) return '到期日必須晚於基準日';
      if (f.rate === '' || !pOK(f.rate, 30)) return '年利率請填 0–30，例如 2.35';
      if (!/^\d{1,2}$/.test(String(f.day)) || +f.day < 1 || +f.day > 31) return '每月還款日請填 1–31（31 代表月底）';
    } else if (kind === 'arEst') {
      if (!f.code) return '請選擇客戶'; var em = /^(\d{4})[\/\-](\d{1,2})$/.exec(f.month || '');
      if (!em || +em[2] < 1 || +em[2] > 12) return '銷貨月份請填 年/月，例如 2026/12';
      if (!(f.amount > 0)) return '請填寫預估發票金額'; if (f.mode === '一次收' && !dOK(f.date)) return '請填寫預計收款日';
    } else if (kind === 'bank') {
      if (!f.bank) return '請填寫銀行'; if (f.limit === '' || !(f.limit >= 0)) return '額度必須是不小於 0 的數字';
      if (f.from && f.to && f.to < f.from) return '契約迄日不能早於起日';
      if (!pOK(f.rate, 30)) return '目前利率請填 0–30 的數字'; if (!pOK(f.fee, 30)) return '信保費率請填 0–30 的數字'; if (!pOK(f.cover, 100)) return '信保成數請填 0–100 的數字';
      var dup = SCHEMA.bank.derive().some(function (b) { return b.bank === f.bank; });
      if (!cur && dup) return '「' + f.bank + '」已經在清單裡，請直接編輯它的額度';
      if (cur && cur.bank !== f.bank && dup) return '已經有「' + f.bank + '」這家銀行，不能改成同樣的名稱';
    } else if (kind === 'arP' || kind === 'apP') {
      if (f.ratio === '' || !pOK(f.ratio, 100)) return '成數請填 0–100';
      if (f.lagMode === '天數' && (!/^\d{1,3}$/.test(String(f.lagDays)) || +f.lagDays > 365)) return '延後天數請填 0–365 的整數';
    } else if (kind === 'arL' || kind === 'apL') {
      if (f.fixedAmount !== '' && !(f.fixedAmount >= 0)) return '確定金額必須是不小於 0 的數字';
    }
    return '';
  }
  $('eAdd').addEventListener('click', function () { openForm(0); });
  $('eUp').addEventListener('click', function () { if (!EBUSY && !qBlocked('上傳')) { $('eFile').value = ''; $('eFile').click(); } });
  $('eFile').addEventListener('change', function () {
    var file = this.files && this.files[0];
    if (!file || EBUSY) return;
    var key = CUR, st = $('eStatus');
    function bad(m) { EBUSY = false; $('eUp').disabled = false; st.textContent = '上傳失敗：' + m; }
    EBUSY = true; $('eUp').disabled = true; st.textContent = '讀取 ' + file.name + '…';
    file.arrayBuffer().then(function (buf) { return CF.readXlsx(buf); }).then(function (rows) {
      var p = CF.parseLedger(rows), T = p.kind === 'ar' ? '應收' : '應付';
      if (!p.ok) throw new Error('明細加總 ' + money(p.sum) + ' 與報表最後一列的總計 ' + (p.total == null ? '（找不到）' : money(p.total)) + ' 不符，檔案可能不完整');
      if (p.company.indexOf(compName(key)) < 0) throw new Error('這份是「' + p.company + '」的報表，但目前選的是「' + compName(key) + '」');
      st.textContent = '寫入' + T + '明細 ' + nf.format(p.items.length) + ' 筆…';
      server('importLedger', [key, { kind: p.kind, company: p.company, asOf: p.asOf, items: p.items, total: p.total }], function (res) {
        EBUSY = false; $('eUp').disabled = false;
        if (CUR !== key) { delete EC[key]; delete CACHE[key]; return; }
        EK = p.kind === 'ar' ? 'arL' : 'apL'; EC[key] = res.edit; init(res.data);
        var im = res.imported || {};
        $('eStatus').textContent = '已匯入' + T + '明細 ' + nf.format(im.count) + ' 筆，合計 ' + money(im.sum) + '，與報表總計相符' + (im.added ? '；新增 ' + im.added + ' 家' + (p.kind === 'ar' ? '客戶' : '廠商') + '：' + (im.names || []).slice(0, 5).join('、') + (im.added > 5 ? '…' : '') + '，請到「' + (p.kind === 'ar' ? '客戶設定' : '廠商設定') + '」確認' : '') + (im.kept ? '；上一份報表中 ' + im.kept + ' 筆已存入收付紀錄' : '');
      }, bad);
    }).catch(function (e) { bad(e && e.message || String(e)); });
  });
  $('eCancel').addEventListener('click', closeForm);
  $('eForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (EBUSY) return;
    var sc = SCHEMA[FK], f = {}, bad = '';
    sc.fields.forEach(function (fd) {
      if (fd.t === 'ro') return;
      var v = $('ef_' + fd.k).value;
      if (fd.t === 'money') { v = parseMoney(v); if (v !== '' && isNaN(v)) bad = fd.l + '必須是數字'; }
      else v = String(v).trim();
      f[fd.k] = v;
    });
    if (bad) { $('eErr').textContent = bad; return; }
    if (sc.prep) sc.prep(f);
    var cur = ECUR, kind = FK, er = validate(kind, f, cur);
    if (er) { $('eErr').textContent = er; return; }
    $('eErr').textContent = '';
    var op = sc.save ? opSend(kind, cur, sc.save(cur, f), f, '已儲存') : opRow(kind, cur, f);
    enqueue(op, !!(QFAIL && QFAIL.shown)); // 重存剛才失敗的那一筆：排回最前面，維持原本的順序
    closeForm();
  });
  $('eDel').addEventListener('click', function () {
    if (EBUSY || !ECUR) return;
    if (!this.dataset.sure) { this.dataset.sure = '1'; this.textContent = '確定刪除？再按一次'; return; }
    $('eErr').textContent = '';
    var del = ECUR, kind = FK, dsc = SCHEMA[kind];
    if (dsc.remove && kind === 'bank' && del.draws) { $('eErr').textContent = '「' + del.bank + '」還有 ' + del.draws + ' 筆借款動用，請先把下方的借款動用刪除'; return; }
    enqueue(dsc.remove ? opSend(kind, del, dsc.remove(del), null, '已刪除') : opDel(kind, del), !!(QFAIL && QFAIL.shown));
    closeForm();
  });
  function renderSettings(d) {
    var s = d.settings, dis = d.canEdit ? '' : ' disabled';
    function sel(id, opts, v, labels) { return '<select id="' + id + '"' + dis + '>' + opts.map(function (o) { return '<option value="' + o + '"' + (String(v) === String(o) ? ' selected' : '') + '>' + (labels ? labels[o] : o) + '</option>'; }).join('') + '</select>'; }
    $('eBody').innerHTML = '<form class="setform" id="sForm" novalidate><div class="fgrid">' +
      '<div class="fld"><label for="s_thr">警示水位</label><input type="text" inputmode="numeric" class="num" id="s_thr" value="' + nf.format(s.threshold) + '"' + dis + '><div class="hint">可用餘額低於此金額時標紅</div></div>' +
      '<div class="fld"><label for="s_ws">每週起始</label>' + sel('s_ws', ['週一', '週日'], s.weekStart) + '<div class="hint">週別表的一週從哪天開始</div></div>' +
      '<div class="fld"><label for="s_delay">應收延遲（預設情境）</label>' + sel('s_delay', [0, 15, 30, 60], s.arDelayDays, { 0: '不延遲', 15: '15 天', 30: '30 天', 60: '60 天' }) + '</div>' +
      '<div class="fld"><label for="s_usd">美金匯率</label><input type="number" id="s_usd" min="1" max="100" step="0.0001" value="' + (s.usdRate || '') + '"' + dis + '><div class="hint">美金部位換算台幣用；試算表該格若是公式（GOOGLEFINANCE）會自動更新，這裡改了不會覆蓋</div></div>' +
      '<div class="fld full"><label>誰可以輸入</label><div class="hint">由試算表的「共用」決定：編輯者可以在網頁上輸入，檢視者只能看。要增減人員請到試算表按「共用」</div></div>' +
      '</div><div class="ferr" id="sErr" role="alert"></div>' + (d.canEdit ? '<div class="fbtns"><button type="submit" class="btn primary" id="sSave">儲存設定</button></div>' : '') + '</form>';
    $('sForm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (EBUSY || !d.canEdit || qBlocked('儲存設定')) return;
      var thr = parseMoney($('s_thr').value);
      if (thr === '' || isNaN(thr)) { $('sErr').textContent = '警示水位必須是數字'; return; }
      EBUSY = true; $('sSave').disabled = true; $('sSave').textContent = '儲存中…'; $('sErr').textContent = '';
      server('saveRow', [CUR, 'settings', null, null, { threshold: thr, weekStart: $('s_ws').value, arDelayDays: +$('s_delay').value, usdRate: $('s_usd').value }],
        function (res) { EBUSY = false; EC[CUR] = res.edit; init(res.data); $('eStatus').textContent = '設定已儲存'; },
        function (m) { EBUSY = false; $('sSave').disabled = false; $('sSave').textContent = '儲存設定'; $('sErr').textContent = m; });
    });
  }

  // 表格不限高度，標題列在捲動整頁時固定在畫面上緣
  function stickHeads() {
    [].forEach.call(document.querySelectorAll('.tbl-wrap.freeze'), function (w) {
      var th = w.querySelector('thead'), off = 0;
      if (th && w.offsetParent) {
        var r = w.getBoundingClientRect();
        if (r.top < 0) off = Math.max(0, Math.min(-r.top, r.height - th.offsetHeight - 48));
      }
      w.style.setProperty('--hy', Math.round(off) + 'px');
    });
  }
  var sk = false;
  window.addEventListener('scroll', function () { if (sk) return; sk = true; requestAnimationFrame(function () { sk = false; stickHeads(); }); }, { passive: true });
  var rt; window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(function () { if (tab === 'h' && H.res) renderHChart(); else if (tab === 'f' && R) { renderBalance(); renderFlows(); } }, 150); });
  load();
})();
