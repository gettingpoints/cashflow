/**
 * 現金流預估計算核心（瀏覽器與 Node 共用）
 * 輸入：伺服器端 getData() 正規化後的資料（日期一律 'yyyy-mm-dd' 字串，金額一律數字）
 * 輸出：每日餘額、週別彙總、事件明細
 */
var CF = (function () {
  'use strict';

  // ---------- 日期工具（全部用 UTC 運算，避免時區偏移） ----------
  function parse(iso) {
    var p = iso.split('-');
    return Date.UTC(+p[0], +p[1] - 1, +p[2]);
  }
  function fmt(t) {
    var d = new Date(t);
    var m = d.getUTCMonth() + 1, day = d.getUTCDate();
    return d.getUTCFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (day < 10 ? '0' : '') + day;
  }
  var DAY = 86400000;
  function addDays(iso, n) { return fmt(parse(iso) + n * DAY); }
  function dow(iso) { return new Date(parse(iso)).getUTCDay(); } // 0=日 6=六
  function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); } // m: 1-12
  function ymd(y, m, d) {
    var dim = daysInMonth(y, m);
    return fmt(Date.UTC(y, m - 1, Math.min(d, dim)));
  }
  // 該日所在週的第一天；ws：1＝週一開始（ISO 8601，預設）、0＝週日開始
  function weekStartOf(iso, ws) { return addDays(iso, -((dow(iso) - ws + 7) % 7)); }

  // ---------- 工作日 / 順延 ----------
  function makeCalendar(holidays, rollEnabled) {
    var set = {};
    (holidays || []).forEach(function (h) { set[h.date] = h.name || '國定假日'; });
    function isBiz(iso) { var w = dow(iso); return w !== 0 && w !== 6 && !set[iso]; }
    function roll(iso) {
      if (!rollEnabled) return iso;
      var d = iso, guard = 0;
      while (!isBiz(d) && guard++ < 30) d = addDays(d, 1);
      return d;
    }
    // 遇假日提前到前一個營業日
    function rollBack(iso) {
      if (!rollEnabled) return iso;
      var d = iso, guard = 0;
      while (!isBiz(d) && guard++ < 30) d = addDays(d, -1);
      return d;
    }
    // 往後 n 個營業日（銀行批次扣款隔一個營業日才入帳時使用）
    function addBiz(iso, n) {
      var d = iso;
      for (var i = 0; i < n; i++) { var g = 0; do { d = addDays(d, 1); } while (!isBiz(d) && g++ < 30); }
      return d;
    }
    return { isBiz: isBiz, roll: roll, rollBack: rollBack, addBiz: addBiz, holidayName: function (iso) { return set[iso]; } };
  }

  // ---------- 經常性收支展開 ----------
  // freq: 每月 / 單數月 / 雙數月 / 每季 / 每年 / 每週
  // day : 每月類 → 日（1-31，超過當月天數取月底）；每年 → 'MM-DD'；每週 → 1(一)~7(日)
  function expandRecurring(r, from, to) {
    var out = [];
    if (!r.amount || !r.freq) return out;
    var lo = r.start && r.start > from ? r.start : from;
    var hi = r.end && r.end < to ? r.end : to;
    if (lo > hi) return out;
    var y0 = +lo.slice(0, 4), y1 = +hi.slice(0, 4);
    function push(iso) { if (iso >= lo && iso <= hi) out.push(iso); }

    if (r.freq === '每週') {
      var target = (+r.day) % 7; // 7(日)→0
      for (var d = lo; d <= hi; d = addDays(d, 1)) if (dow(d) === target) out.push(d);
      return out;
    }
    if (r.freq === '每年') {
      var md = String(r.day).split('-');
      for (var y = y0; y <= y1; y++) push(ymd(y, +md[0], +md[1]));
      return out;
    }
    var dayNum = parseInt(r.day, 10);
    if (!dayNum) return out;
    for (var yy = y0; yy <= y1; yy++) {
      for (var m = 1; m <= 12; m++) {
        var ok = r.freq === '每月' ||
          (r.freq === '單數月' && m % 2 === 1) ||
          (r.freq === '雙數月' && m % 2 === 0) ||
          (r.freq === '每季' && (m - 1) % 3 === 0);
        if (ok) push(ymd(yy, m, dayNum));
      }
    }
    return out;
  }

  // ---------- 每週收款分攤 ----------
  // month：'2026/11' 或 '2026-11'；mode：'每週一'…'每週日'
  var WD_MAP = { '日': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6 };
  function weeklySchedule(month, mode, amount) {
    var m = String(month || '').match(/(\d{4})\D(\d{1,2})/), w = WD_MAP[String(mode).slice(-1)];
    if (!m || w == null || !amount) return null;
    var y = +m[1], mo = +m[2], n = daysInMonth(y, mo), per = amount / n, by = {}, order = [];
    for (var d = 1; d <= n; d++) {
      var iso = ymd(y, mo, d), gap = (w - dow(iso) + 7) % 7 || 7; // 下一個星期X（當天是星期X則為下週）
      var c = addDays(iso, gap);
      if (!(c in by)) { by[c] = 0; order.push(c); }
      by[c] += per;
    }
    var out = [], acc = 0;
    order.forEach(function (c, i) {
      var v = i === order.length - 1 ? Math.round(amount - acc) : Math.round(by[c]);
      acc += v; out.push({ date: c, amount: v });
    });
    return out;
  }

  // 支票票期：lag 可以是天數，或「次月底」「次二月底」（收付款日所在月份的下一個／下兩個月的最後一天）
  function lagDate(iso, lag) {
    if (!lag) return iso;
    var k = lag === '次月底' ? 1 : lag === '次二月底' ? 2 : 0;
    if (k) { var y = +iso.slice(0, 4), m = +iso.slice(5, 7) + k; while (m > 12) { m -= 12; y++; } return ymd(y, m, 31); }
    return +lag > 0 ? addDays(iso, +lag) : iso;
  }
  function lagText(lag) { return !lag ? '' : typeof lag === 'number' ? '＋' + lag + ' 天' : '→' + lag; }

  // ---------- ERP 未結案應收／應付明細 ----------
  // 把明細（已依 客戶／幣別／預計日 彙總並沖掉未沖帳的收款）套上成數、確定金額與改期
  function ledgerItems(data, kind) {
    var L = kind === 'ap' ? data.apL : data.arL;
    if (!L || !L.groups) return null;
    var party = (data.party && data.party[kind]) || {}, adj = {};
    (data.adj || []).forEach(function (a) { if (a.kind === kind) adj[a.code + '|' + a.cur + '|' + a.due] = a; });
    return L.groups.map(function (g) {
      var key = g.code + '|' + g.cur + '|' + g.due, p = party[g.code] || {}, a = adj[key] || null;
      var ratio = p.ratio == null ? 100 : p.ratio, usd = kind === 'ar' && g.cur === 'USD';
      var base = usd ? g.orig : g.local;
      var fixed = !!a && a.amount !== '' && a.amount != null;
      var amount = fixed ? +a.amount : (usd ? Math.round(base * ratio) / 100 : Math.round(base * ratio / 100));
      // 支票票期：收付款日再延後幾天才兌現（有手動改期時以你填的日期為準）
      var lag = p.lag || 0, date = (a && a.date) || lagDate(g.due, lag);
      return { key: key, code: g.code, name: g.name, cur: g.cur, due: g.due, base: base, local: g.local, ratio: ratio, inc: p.inc !== false,
        fixed: fixed, fixedAmount: fixed ? +a.amount : '', newDate: (a && a.date) || '', lag: (a && a.date) ? 0 : lag, amount: amount, date: date, usd: usd,
        overdue: date < L.asOf };
    });
  }

  // ---------- 中長期借款（分期攤還） ----------
  // 從「基準日的剩餘本金」開始，每月還款日一期，到到期日還清。利息以月利率（年利率 ÷ 12）計算。
  //   本息平均：每期本息合計固定；本金平均：每期本金固定、利息逐期遞減
  function termSchedule(t) {
    var out = [], bal = Math.round(t.balance || 0);
    if (!(bal > 0) || !t.base || !t.maturity || !(t.day >= 1) || t.maturity <= t.base) return out;
    var dates = [], y = +t.base.slice(0, 4), m = +t.base.slice(5, 7), guard = 0;
    while (guard++ < 600) {
      var d = ymd(y, m, t.day);
      if (d > t.maturity) break;
      if (d > t.base) dates.push(d);
      m++; if (m > 12) { m = 1; y++; }
    }
    // 到期日不是還款日（例如月底到期、每月 15 日還款）時，最後一期落在到期日
    if (!dates.length || dates[dates.length - 1] < t.maturity) dates.push(t.maturity);
    var n = dates.length, r = (t.rate || 0) / 100 / 12, equal = t.method !== '本金平均';
    var pmt = equal ? (r > 0 ? bal * r / (1 - Math.pow(1 + r, -n)) : bal / n) : 0, per = bal / n;
    dates.forEach(function (d, i) {
      var interest = Math.round(bal * r), principal = i === n - 1 ? bal : Math.min(bal, Math.round(equal ? pmt - interest : per));
      bal -= principal;
      out.push({ date: d, principal: principal, interest: interest, total: principal + interest, balance: bal });
    });
    return out;
  }

  // ---------- 應收預估（每週收款的客戶） ----------
  // 把當月預估的發票金額平均到每一天；只有「ERP 應收明細截止日之後」的銷貨日才用預估（之前的 ERP 已經有發票），
  // 每天的銷貨在下一個星期X收款，再乘上客戶收款成數。
  // 客戶設定為「不列入」：這個客戶的 ERP 明細不算，應收預估照算，而且整個月都用預估（不會被 ERP 取代）
  function arEstSchedule(data, x) {
    var m = String(x.month || '').match(/(\d{4})\D(\d{1,2})/), once = x.mode === '一次收', w = WD_MAP[String(x.mode || '').slice(-1)];
    if (!m || (!once && w == null) || !(x.amount > 0)) return { rows: [], days: 0, covered: 0 };
    var p = ((data.party && data.party.ar) || {})[x.code] || {}, noErp = p.inc === false;
    var ratio = p.ratio == null ? 100 : p.ratio, asOf = data.arL && !noErp ? data.arL.asOf : '', lag = p.lag || 0;
    if (once) {
      // 一次收：ERP 出現這個客戶「同一個月份」的發票（看 ERP 的日期欄）時，預估就由 ERP 取代
      var ym = m[1] + '-' + ('0' + m[2]).slice(-2), have = (data.arL && data.arL.months && data.arL.months[x.code]) || [];
      if (!x.date) return { rows: [], days: 0, covered: 0, once: true, noErp: noErp };
      if (!noErp && have.indexOf(ym) >= 0) return { rows: [], days: 0, covered: 0, once: true, replaced: true, ratio: ratio, lag: lag };
      return { rows: [{ date: lagDate(x.date, lag), gross: Math.round(x.amount), amount: Math.round(x.amount * ratio / 100) }], days: 0, covered: 0, once: true, ratio: ratio, lag: lag, noErp: noErp };
    }
    var y = +m[1], mo = +m[2], n = daysInMonth(y, mo), per = x.amount / n, by = {}, order = [], covered = 0;
    for (var d = 1; d <= n; d++) {
      var iso = ymd(y, mo, d);
      if (asOf && iso <= asOf) { covered++; continue; }
      var c = lagDate(addDays(iso, (w - dow(iso) + 7) % 7 || 7), lag);
      if (!(c in by)) { by[c] = 0; order.push(c); }
      by[c] += per;
    }
    return { days: n, covered: covered, ratio: ratio, lag: lag, noErp: noErp,
      rows: (function () { // 最後一筆吸收四捨五入的差額，合計才會等於預估金額
        var tg = Math.round(per * (n - covered)), ta = Math.round(per * (n - covered) * ratio / 100), ag = 0, aa = 0;
        return order.map(function (c, i) {
          var last = i === order.length - 1, g = last ? tg - ag : Math.round(by[c]), a = last ? ta - aa : Math.round(by[c] * ratio / 100);
          ag += g; aa += a; return { date: c, gross: g, amount: a };
        });
      })() };
  }

  function otherExpired(data, r) {
    if (!r.expire) return false;
    var L = r.type === '收入' ? data.arL : data.apL;
    return !!L && L.asOf >= r.expire;
  }

  // 讀 .xlsx（瀏覽器與 Node 18+）：回傳第一張工作表的二維陣列
  function readXlsx(buf) {
    var u8 = new Uint8Array(buf), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), td = new TextDecoder('utf-8');
    var e = u8.length - 22;
    while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) return Promise.reject(new Error('這不是 .xlsx 檔案（請從 ERP 匯出 Excel 格式）'));
    var n = dv.getUint16(e + 10, true), p = dv.getUint32(e + 16, true), files = {};
    for (var i = 0; i < n; i++) {
      var nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
      files[td.decode(u8.subarray(p + 46, p + 46 + nl))] = { method: dv.getUint16(p + 10, true), size: dv.getUint32(p + 20, true), off: dv.getUint32(p + 42, true) };
      p += 46 + nl + xl + cl;
    }
    function text(name) {
      var f = files[name];
      if (!f) return Promise.resolve('');
      var s = f.off + 30 + dv.getUint16(f.off + 26, true) + dv.getUint16(f.off + 28, true), raw = u8.subarray(s, s + f.size);
      if (f.method === 0) return Promise.resolve(td.decode(raw));
      if (typeof DecompressionStream === 'undefined') return Promise.reject(new Error('這個瀏覽器不支援讀取 Excel，請改用新版 Chrome 或 Edge'));
      return new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    }
    function unesc(s) { return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, function (m, c) { return String.fromCharCode(+c); }).replace(/&amp;/g, '&'); }
    function tOf(x) { var o = '', m, re = /<t[^>]*>([\s\S]*?)<\/t>/g; x = x.replace(/<rPh[\s\S]*?<\/rPh>/g, ''); while ((m = re.exec(x))) o += m[1]; return unesc(o); }
    var sheet = Object.keys(files).filter(function (k) { return /^xl\/worksheets\/sheet\d+\.xml$/.test(k); }).sort(function (a, b) { return parseInt(a.replace(/\D/g, ''), 10) - parseInt(b.replace(/\D/g, ''), 10); })[0];
    if (!sheet) return Promise.reject(new Error('Excel 檔案裡找不到工作表'));
    return Promise.all([text('xl/sharedStrings.xml'), text(sheet)]).then(function (r) {
      var ss = [], m, re = /<si>([\s\S]*?)<\/si>|<si\/>/g;
      while ((m = re.exec(r[0]))) ss.push(m[1] ? tOf(m[1]) : '');
      var rows = [], rr = /<row[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g, rm;
      while ((rm = rr.exec(r[1]))) {
        var row = [], cr = /<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, cm, rn = /\sr="(\d+)"/.exec(rm[0]);
        while ((cm = cr.exec(rm[1] || ''))) {
          var ref = /r="([A-Z]+)\d+"/.exec(cm[1]), t = /t="(\w+)"/.exec(cm[1]), v = /<v>([\s\S]*?)<\/v>/.exec(cm[2] || '');
          if (!ref) continue;
          var col = 0; for (var k = 0; k < ref[1].length; k++) col = col * 26 + ref[1].charCodeAt(k) - 64;
          var val = null;
          if (t && t[1] === 's') val = v ? ss[+v[1]] : null;
          else if (t && t[1] === 'inlineStr') val = tOf(cm[2] || '');
          else if (t && (t[1] === 'str' || t[1] === 'b' || t[1] === 'e')) val = v ? unesc(v[1]) : null;
          else if (v) val = Number(v[1]);
          row[col - 1] = val === '' ? null : val;
        }
        rows[(rn ? +rn[1] : rows.length + 1) - 1] = row;
      }
      for (var q = 0; q < rows.length; q++) if (!rows[q]) rows[q] = [];
      return rows;
    });
  }

  // 解析「未結案應收明細表／未結案應付明細表」
  function parseLedger(rows) {
    function iso(v) { var m = /(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/.exec(String(v == null ? '' : v)); return m ? m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2) : ''; }
    function num(v) { return typeof v === 'number' ? v : (parseFloat(String(v == null ? '' : v).replace(/,/g, '')) || 0); }
    var h = -1, kind = '';
    for (var i = 0; i < Math.min(rows.length, 15); i++) {
      var c0 = String((rows[i] || [])[0] || '').trim();
      if (c0 === '客戶代號') { h = i; kind = 'ar'; break; }
      if (c0 === '廠商代號') { h = i; kind = 'ap'; break; }
    }
    if (h < 0) throw new Error('看不懂這份檔案：找不到「客戶代號」或「廠商代號」的標題列，請確認是 ERP 的未結案應收／應付明細表');
    var H = rows[h].map(function (x) { return String(x == null ? '' : x).trim(); });
    function col(name) { var k = H.indexOf(name); if (k < 0) throw new Error('報表少了「' + name + '」欄位，格式可能改過'); return k; }
    var head = rows.slice(0, h).map(function (r) { return (r || []).filter(function (x) { return x != null; }).join(' '); });
    var asOf = '', company = '';
    head.forEach(function (t) { var m = /帳款截止日期[:：]\s*(\S+)/.exec(t); if (m) asOf = iso(m[1]); if (!company && /公司/.test(t)) company = t.trim(); });
    if (!asOf) throw new Error('報表上找不到「帳款截止日期」');
    var items = [], code = '', name = '', date = '', total = null, sum = 0;
    var cCur = col('幣別'), cDate = col('日期'), cUnp, cDue, cDoc, cOrig;
    if (kind === 'ar') { cUnp = col('本幣未收帳款'); cDue = col('預計收款日'); cDoc = col('結帳單號'); cOrig = col('原幣未收帳款'); }
    else { cUnp = col('本幣未付帳款'); cDue = col('預計付款日'); }
    for (var j = h + 1; j < rows.length; j++) {
      var r = rows[j] || [];
      if (String(r[0] || '').trim() === H[0]) continue; // 換頁重複的標題
      if (r[0] != null && r[0] !== '') { code = String(r[0]).trim(); name = String(r[1] == null ? '' : r[1]).trim(); date = ''; }
      var isItem = kind === 'ar' ? (r[cDoc] != null && r[cDoc] !== '') : (r[cCur] != null && r[cCur] !== '' && r[cDue] != null && r[cDue] !== '');
      if (!isItem) { if (typeof r[cUnp] === 'number' && (r[cDue] == null || r[cDue] === '')) total = r[cUnp]; continue; }
      if (r[cDate] != null && r[cDate] !== '') date = iso(r[cDate]);
      var due = iso(r[cDue]), unp = num(r[cUnp]);
      if (!due) throw new Error('第 ' + (j + 1) + ' 列（' + name + '）的預計' + (kind === 'ar' ? '收' : '付') + '款日無法辨識');
      sum += unp;
      items.push([code, name, date, kind === 'ar' ? String(r[cDoc]) : '', String(r[cCur] || 'NTD').trim(), due, kind === 'ar' ? num(r[cOrig]) : '', unp]);
    }
    if (!items.length) throw new Error('報表裡沒有任何明細');
    return { kind: kind, company: company, asOf: asOf, items: items, sum: Math.round(sum), total: total == null ? null : Math.round(total),
      ok: total != null && Math.abs(sum - total) < 1 };
  }

  // ---------- 收付款事件（預估與歷史回顧共用） ----------
  // keep(date)：依順延後的日期決定是否保留
  function collectEvents(data, cal, keep, recFrom, recTo, arDelay, arFactor) {
    var events = [];
    function add(rawDate, amount, ev, lag, back) {
      if (!rawDate || !amount) return;
      var date = back ? cal.rollBack(rawDate) : cal.roll(rawDate);
      if (lag > 0) date = cal.addBiz(date, lag);
      if (!keep(date)) return;
      ev.raw = rawDate; ev.date = date; ev.amount = amount;
      events.push(ev);
    }

    // 應收：以 ERP 未結案應收明細為準（× 客戶收款成數、確定金額、改期、支票兌現延後），再加上「應收預估」。
    // 試算表舊的「應收帳款」「應付帳款」分頁只用在切換日以前，供歷史回顧使用
    var arItems = ledgerItems(data, 'ar'), usd = [];
    var cutAr = (data.cut && data.cut.ar) || '', cutAp = (data.cut && data.cut.ap) || '';
    // 試算表舊分頁的資料只用在切換日以前（歷史回顧）
    function addOld(cutDate, rawDate, amount, ev) { var d = cal.roll(rawDate); if (cutDate && d >= cutDate) return; add(rawDate, amount, ev); }
    (arItems || []).forEach(function (it) {
      if (!it.inc || it.overdue || !it.amount) return;
      var tag = it.fixed ? '（確定金額）' : it.ratio !== 100 ? '（成數 ' + it.ratio + '%）' : '';
      var dt = !it.fixed && arDelay ? addDays(it.date, arDelay) : it.date;
      if (it.usd) { usd.push({ date: cal.roll(dt), amount: it.amount, label: it.name + tag }); return; }
      add(dt, it.amount, { group: 'ar', dir: 'in', cat: '應收帳款', label: it.name + tag, est: !it.fixed });
    });
    (data.arEst || []).forEach(function (x) {
      arEstSchedule(data, x).rows.forEach(function (r) {
        if (!r.amount) return;
        add(arDelay ? addDays(r.date, arDelay) : r.date, r.amount, { group: 'ar', dir: 'in', cat: '應收帳款', label: x.name + '（' + x.month + ' 預估・' + x.mode + '）', est: true });
      });
    });
    events.usd = usd;
    (data.ar || []).forEach(function (r) {
      var est = r.status !== '應收';
      var amount = est ? r.amount * arFactor : r.amount;
      var delay = est ? arDelay : 0;
      var label = r.name + (r.month ? '（' + r.month + ' 銷貨）' : '');
      var sched = r.mode ? weeklySchedule(r.month, r.mode, amount) : null;
      if (sched) {
        sched.forEach(function (x) {
          addOld(cutAr, delay ? addDays(x.date, delay) : x.date, x.amount, { group: 'ar', dir: 'in', cat: '應收帳款', label: label + '・' + r.mode, est: est });
        });
        return;
      }
      addOld(cutAr, delay ? addDays(r.date, delay) : r.date, amount, { group: 'ar', dir: 'in', cat: '應收帳款', label: label, est: est });
    });

    // 3. 應付帳款：以「付款月份」為單位，當月只要有任何一筆「實際」（例如月結總額），
    //    就以實際取代當月所有預估（實際付款日可能不是 5 號，例如遇假日改到 7 號）
    var apByMonth = {};
    (data.ap || []).forEach(function (r) {
      if (!r.date) return;
      var m = r.date.slice(0, 7);
      var g = apByMonth[m] || (apByMonth[m] = { act: [], est: [] });
      (r.status === '實際' ? g.act : g.est).push(r);
    });
    // 應付：以 ERP 未結案應付明細為準
    (ledgerItems(data, 'ap') || []).forEach(function (it) {
      if (!it.inc || !it.amount || it.overdue) return;
      add(it.date, -it.amount, { group: 'ap', dir: 'out', cat: '應付帳款', label: it.name + (it.fixed ? '（確定金額）' : it.ratio !== 100 ? '（' + it.ratio + '%）' : ''), est: false });
    });
    // 已經從 ERP 報表消失的帳：上傳時存下來的「當時預估」（收付紀錄），供歷史回顧使用
    (data.hist || []).forEach(function (h) {
      var ar = h.kind === 'ar';
      add(h.date, ar ? h.amount : -h.amount, { group: ar ? 'ar' : 'ap', dir: ar ? 'in' : 'out', cat: ar ? '應收帳款' : '應付帳款', label: h.name, est: ar && !h.fixed });
    });
    Object.keys(apByMonth).forEach(function (m) {
      var g = apByMonth[m];
      var isAct = g.act.length > 0, rows = isAct ? g.act : g.est;
      // 同一付款日依供應商合併，避免明細過長
      var byKey = {};
      rows.forEach(function (r) {
        var k = r.date + '|' + (r.vendor || '（未填）');
        byKey[k] = (byKey[k] || 0) + r.amount;
      });
      Object.keys(byKey).forEach(function (k) {
        var p = k.split('|');
        addOld(cutAp, p[0], -byKey[k], { group: 'ap', dir: 'out', cat: '應付帳款', label: p[1], est: !isAct });
      });
    });

    // 4. 經常性收支
    (data.recurring || []).forEach(function (r) {
      var sign = r.type === '收入' ? 1 : -1;
      expandRecurring(r, recFrom, recTo).forEach(function (d) {
        add(d, sign * r.amount, {
          group: 'rec', dir: sign > 0 ? 'in' : 'out', cat: r.cat || r.name, label: r.name, est: true
        }, r.lag || 0, r.shift === '提前');
      });
    });

    // 5. 其他收支
    //    暫估：有填「失效日」的項目，等 ERP 明細的截止日到了那天就不再計算（支出看應付明細、收入看應收明細）
    (data.other || []).forEach(function (r) {
      var sign = r.type === '收入' ? 1 : -1;
      if (otherExpired(data, r)) return;
      add(r.date, sign * r.amount, {
        group: 'oth', dir: sign > 0 ? 'in' : 'out', cat: r.cat || '其他', label: r.name, est: false
      });
    });

    // 6. 融資動用：「列入預估」為是 → 未來撥款列為流入、到期還款列為流出；
    //    為「續借」→ 未來撥款照列，到期視為展延，不列還款
    (data.draws || []).forEach(function (d) {
      if (!d.include || !(d.amount > 0)) return;
      var note = d.note ? '（' + d.note + '）' : '';
      if (d.date) add(d.date, d.amount, { group: 'loan', dir: 'in', cat: '銀行借款', label: d.bank + ' 撥款' + note, est: false });
      if (d.maturity && !d.rollover) add(d.maturity, -d.amount, { group: 'loan', dir: 'out', cat: '銀行還款', label: d.bank + ' 到期還款' + note, est: false });
    });
    // 7. 中長期借款：每期本金＋利息
    (data.term || []).forEach(function (t) {
      if (t.include === false) return;
      termSchedule(t).forEach(function (p) {
        add(p.date, -p.total, { group: 'loan', dir: 'out', cat: '中長期還款', label: t.name + '（本金 ' + p.principal + '＋利息 ' + p.interest + '）', est: false });
      });
    });
    var usdList = events.usd || [];
    // 外幣結售：其他收支裡分類含「結售」的收入，換算成美金從美金部位扣除
    var rate = (data.settings && data.settings.usdRate) || 0;
    (data.other || []).forEach(function (r) {
      if (r.type === '收入' && /結售/.test(r.cat || '') && rate > 0 && r.date && !otherExpired(data, r)) usdList.push({ date: cal.roll(r.date), amount: -Math.round(r.amount / rate * 100) / 100, label: r.name, sell: true });
    });
    events.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.amount - b.amount; });
    events.usd = usdList;
    return events;
  }

  // ---------- 實際餘額 ----------
  // 銀行餘額表會把整週先填上最近一次的餘額：今天的數字和前一天完全相同時，視為「今天尚未更新」
  function actualBalances(data) {
    var today = data.today;
    var bals = (data.balances || []).filter(function (b) { return b.date <= today && isFinite(b.amount); })
      .sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    var pending = null, n = bals.length;
    if (n >= 2 && bals[n - 1].date === today && bals[n - 1].amount === bals[n - 2].amount) pending = bals.pop();
    return { list: bals, pending: pending };
  }

  // ---------- 歷史回顧 ----------
  // 每個有實際餘額的日子：前次實際 ＋ 期間預定收付 = 推算餘額，與實際餘額比較差異
  function history(data, from, to) {
    var cal = makeCalendar(data.holidays, data.settings.roll !== false);
    var bals = actualBalances(data).list;
    var inRange = [], prevOf = {};
    for (var i = 0; i < bals.length; i++) {
      if (bals[i].date >= from && bals[i].date <= to) { inRange.push(bals[i]); prevOf[bals[i].date] = i > 0 ? bals[i - 1] : null; }
    }
    if (!inRange.length) return { from: from, to: to, rows: [] };
    var first = prevOf[inRange[0].date];
    var lo = first ? first.date : inRange[0].date;
    var events = collectEvents(data, cal, function (date) { return date > lo && date <= to; },
      addDays(lo, -45), to, 0, 1);
    var notes = {};
    (data.notes || []).forEach(function (n) { notes[n.date] = n; });
    var rows = inRange.map(function (b) {
      var prev = prevOf[b.date];
      var evs = prev ? events.filter(function (e) { return e.date > prev.date && e.date <= b.date; }) : [];
      var inflow = 0, outflow = 0;
      evs.forEach(function (e) { if (e.amount > 0) inflow += e.amount; else outflow -= e.amount; });
      var expected = prev ? prev.amount + inflow - outflow : null;
      return { date: b.date, prev: prev, inflow: inflow, outflow: outflow, expected: expected, actual: b.amount,
        diff: expected == null ? null : b.amount - expected, events: evs,
        note: notes[b.date] ? notes[b.date].note : '', biz: cal.isBiz(b.date), holiday: cal.holidayName(b.date) || '' };
    });
    return { from: from, to: to, rows: rows };
  }

  // ---------- 主計算 ----------
  /**
   * opts: { weeks, threshold, arDelayDays, arFactor (1 = 100%), today }
   */
  function build(data, opts) {
    opts = opts || {};
    var weeks = Math.max(1, Math.min(52, opts.weeks || data.settings.weeks || 13));
    var threshold = opts.threshold != null ? opts.threshold : data.settings.threshold;
    var arDelay = opts.arDelayDays || 0;
    var arFactor = opts.arFactor != null ? opts.arFactor : 1;
    var today = opts.today || data.today;
    var cal = makeCalendar(data.holidays, data.settings.roll !== false);

    // 1. 起點：今天（含）以前最新一筆實際餘額
    var ab = actualBalances({ today: today, balances: data.balances });
    var bals = ab.list;
    if (!bals.length) throw new Error('找不到今天以前的實際餘額，請確認「' + data.settings.balanceSource + '」分頁');
    var anchor = bals[bals.length - 1];
    // 餘額日期是今天 → 視為即時餘額：今天以「前一天實際餘額 ＋ 今天收付款」算出預估，
    // 再與即時餘額比較差異；明天起以即時餘額為起點往後推算
    var intraday = anchor.date === today;
    var prevBal = null;
    if (intraday) for (var pb = bals.length - 2; pb >= 0; pb--) if (bals[pb].date < anchor.date) { prevBal = bals[pb]; break; }
    var openBal = intraday && prevBal ? prevBal.amount : anchor.amount;
    var start = intraday ? anchor.date : addDays(anchor.date, 1);
    var wsDay = data.settings && data.settings.weekStart === 0 ? 0 : 1;
    var end = addDays(weekStartOf(start, wsDay), weeks * 7 - 1);

    var events = collectEvents(data, cal, function (date) {
      if (date > end) return false; // 超出預測期
      return intraday ? date >= anchor.date : date > anchor.date; // 之前的已反映在實際餘額
    }, addDays(anchor.date, -45), end, arDelay, arFactor);
    // 美金部位：目前美金餘額 ＋ 預計收到的美金應收 − 預計結售
    var usdOpen = typeof anchor.usd === 'number' && isFinite(anchor.usd) ? anchor.usd : null, usdRate = (data.settings && data.settings.usdRate) || 0;
    var usdFlows = (events.usd || []).filter(function (u) { return u.date > anchor.date && u.date <= end; })
      .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    var ub = usdOpen || 0;
    usdFlows = usdFlows.map(function (u) { ub = Math.round((ub + u.amount) * 100) / 100; return { date: u.date, amount: u.amount, label: u.label, sell: !!u.sell, bal: ub }; });
    var usdInfo = (usdOpen != null || usdFlows.length) ? { opening: usdOpen || 0, hasBalance: usdOpen != null, rate: usdRate, flows: usdFlows, closing: ub,
      inflow: usdFlows.reduce(function (s, u) { return u.amount > 0 ? s + u.amount : s; }, 0) } : null;
    var draws = (data.draws || []).filter(function (d) { return d.amount > 0; });
    var lines = (data.credit || []).filter(function (c) { return c.limit > 0; });
    function outstanding(bank, iso) { // 某日尚未到期的動用金額
      return draws.reduce(function (s, d) {
        return d.bank === bank && (!d.date || d.date <= iso) && (!d.maturity || d.rollover || d.maturity > iso) ? s + d.amount : s;
      }, 0);
    }
    function headroomOn(iso) {
      return lines.reduce(function (s, c) { return s + Math.max(0, c.limit - outstanding(c.bank, iso)); }, 0);
    }

    // 7. 每日餘額
    var byDay = {};
    events.forEach(function (e) {
      var x = byDay[e.date] || (byDay[e.date] = { inflow: 0, outflow: 0 });
      if (e.amount > 0) x.inflow += e.amount; else x.outflow -= e.amount;
    });
    var daily = [], bal = openBal;
    for (var d = start; d <= end; d = addDays(d, 1)) {
      var x = byDay[d] || { inflow: 0, outflow: 0 };
      var open = bal, est = bal + x.inflow - x.outflow, actual = null, diff = null;
      if (intraday && d === anchor.date) { actual = anchor.amount; diff = actual - est; bal = actual; }
      else bal = est;
      daily.push({ date: d, open: open, inflow: x.inflow, outflow: x.outflow, est: est, actual: actual, diff: diff, close: bal,
        avail: lines.length ? headroomOn(d) : 0,
        biz: cal.isBiz(d), holiday: cal.holidayName(d) || '' });
    }

    // 7. 週別彙總（固定的日曆週；第一週若已過幾天，只計算起點日之後的預估）
    var weeksOut = [];
    var ws = weekStartOf(start, wsDay);
    for (var i = 0; i < weeks; i++) {
      var we = addDays(ws, 6);
      var days = daily.filter(function (r) { return r.date >= ws && r.date <= we; });
      if (!days.length) { ws = addDays(ws, 7); continue; }
      var evs = events.filter(function (e) { return e.date >= ws && e.date <= we; });
      var cats = {};
      evs.forEach(function (e) {
        var key = e.dir + '|' + e.group + '|' + e.cat;
        cats[key] = (cats[key] || 0) + Math.abs(e.amount);
      });
      var low = days.reduce(function (m, r) { return r.close < m.close ? r : m; }, days[0]);
      weeksOut.push({
        index: i + 1, start: days[0].date, end: days[days.length - 1].date, calStart: ws, calEnd: we,
        open: days[0].open, close: days[days.length - 1].close,
        inflow: days.reduce(function (s, r) { return s + r.inflow; }, 0),
        outflow: days.reduce(function (s, r) { return s + r.outflow; }, 0),
        low: low.close, lowDate: low.date, breach: low.close < threshold,
        actual: days[0].actual, diff: days[0].diff,
        cats: cats, events: evs
      });
      ws = addDays(ws, 7);
    }

    // 8. 摘要
    var lowest = daily.reduce(function (m, r) { return r.close < m.close ? r : m; }, daily[0]);
    var firstBreach = null;
    for (var k = 0; k < daily.length; k++) if (daily[k].close < threshold) { firstBreach = daily[k]; break; }
    var credit = lines.map(function (c) {
      var used = outstanding(c.bank, today);
      return { bank: c.bank, limit: c.limit, used: used, avail: Math.max(0, c.limit - used), note: c.note,
        draws: draws.filter(function (d) { return d.bank === c.bank && (!d.maturity || d.rollover || d.maturity > today); })
          .sort(function (a, b) { return (a.maturity || '9999') < (b.maturity || '9999') ? -1 : 1; }) };
    });
    var headroom = credit.reduce(function (s, c) { return s + c.avail; }, 0);
    var lowLiq = daily.reduce(function (m, r) { return r.close + r.avail < m.close + m.avail ? r : m; }, daily[0]);

    return {
      anchor: anchor, prevBal: prevBal, openBal: openBal, start: start, end: end, threshold: threshold, intraday: intraday,
      pendingToday: ab.pending,
      daily: daily, weeks: weeksOut, events: events, credit: credit, usd: usdInfo,
      term: (data.term || []).map(function (t) {
        var sch = termSchedule(t), bal = Math.round(t.balance || 0), next = null, left = 0;
        sch.forEach(function (p) { if (p.date <= today) bal = p.balance; else { left++; if (!next) next = p; } });
        return { name: t.name, rate: t.rate, method: t.method, day: t.day, maturity: t.maturity, include: t.include !== false, note: t.note || '',
          balance: bal, next: next, left: left, schedule: sch };
      }),
      summary: {
        opening: anchor.amount,
        closing: daily[daily.length - 1].close,
        inflow: daily.reduce(function (s, r) { return s + r.inflow; }, 0),
        outflow: daily.reduce(function (s, r) { return s + r.outflow; }, 0),
        lowest: lowest, firstBreach: firstBreach,
        creditHeadroom: headroom, creditCount: credit.length, lowestLiquidity: lowLiq
      }
    };
  }

  return { build: build, history: history,
    ledgerItems: ledgerItems, otherExpired: otherExpired, lagDate: lagDate, lagText: lagText, termSchedule: termSchedule, arEstSchedule: arEstSchedule, readXlsx: readXlsx, parseLedger: parseLedger,
    addDays: addDays, dow: dow };
})();

if (typeof module !== 'undefined') module.exports = CF;
