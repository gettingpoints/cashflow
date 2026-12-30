/**
 * 資料讀取、檢查與存檔規則（從原本的後端搬過來，規則相同）。
 * 這裡操作的是記憶體裡的試算表，實際讀寫在 sheets.js。
 */
(function () {
'use strict';
var COMPANIES = window.CASHFLOW_CONFIG.COMPANIES;

function company_(key) {
  for (var i = 0; i < COMPANIES.length; i++) if (COMPANIES[i].key === key) return COMPANIES[i];
  return COMPANIES[0];
}
function open_(key) {
  var c = company_(key);
  return GS.open(c.id);
}

var MEM_ = {}, WIDE_ = { '融資額度': 12 }; // MEM_：同一次執行內，同一個分頁只整理一次
function isDate_(v) { return Object.prototype.toString.call(v) === '[object Date]'; }
/**
 * 讀一個分頁第 2 列以後的 cols 欄（a1＝[列, 欄, 列數, 欄數] 有給時改讀那個範圍）。分頁不存在回傳 null。
 * 「融資額度」固定讀 12 欄，較窄的需求從同一份資料切出來。
 */
function sheetVals_(ss, name, cols, a1) {
  if (!a1 && WIDE_[name] && cols < WIDE_[name]) {
    var wide = sheetVals_(ss, name, WIDE_[name]);
    return wide && wide.map(function (r) { return r.slice(0, cols); });
  }
  var key = ss.getId() + '|' + name + '|' + (a1 ? 'r' + a1.join('_') : cols);
  if (key in MEM_) return MEM_[key];
  var sh = ss.getSheetByName(name);
  if (!sh) return (MEM_[key] = null);
  if (a1) return (MEM_[key] = sh.getRange(a1[0], a1[1], a1[2], a1[3]).getValues());
  var last = sh.getLastRow();
  return (MEM_[key] = last < 2 ? [] : sh.getRange(2, 1, last - 1, Math.min(cols, sh.getMaxColumns())).getValues());
}
var KIND_SHEETS = { other: ['其他收支'], recurring: ['經常性收支'], credit: ['融資額度'], bank: ['融資額度'], bankDel: ['融資額度'], term: ['中長期借款'],
  arEst: ['應收預估'], party: ['客戶收款設定', '廠商付款設定'], adj: ['收付調整'], settings: ['設定'] };
var IMPORT_SHEETS = ['應收明細', '應付明細', '客戶收款設定', '廠商付款設定', '收付調整', '收付紀錄', '設定'];
var ALL_SHEETS = ['設定', '國定假日', '每日餘額', '應收帳款', '應付帳款', '經常性收支', '其他收支', '融資額度', '差異備註', '中長期借款', '應收預估', '應收明細', '應付明細', '客戶收款設定', '廠商付款設定', '收付調整', '收付紀錄'];

// 各分頁名稱與欄位位置（欄號從 1 起算）；分頁欄位若調整，只需改這裡
var CONFIG = {
  settings: '設定',
  holidays: '國定假日',
  // 融資額度：A 銀行、B 額度（每列都可填，同一家銀行填一樣）、C 動用日、D 動用金額、E 到期日、F 列入預估、G 備註
  credit:   '融資額度',
  term:     '中長期借款', // A 名稱、B 基準日、C 剩餘本金、D 年利率%、E 還款方式、F 每月還款日、G 到期日、H 列入預估、I 備註
  notes:    '差異備註',   // A 日期、B 差異、C 備註、D 更新時間（由網頁寫入）
  ar:  { sheet: '應收帳款',   month: 2, name: 4, est: 7, actual: 8, date: 9, status: 10, mode: 12 }, // L 收款方式（空白＝一次收；每週一＝依銷貨日分攤到每週一）
  ap:  { sheet: '應付帳款',   date: 5, amount: 6, vendor: 7, status: 8 },
  rec: { sheet: '經常性收支', name: 1, type: 2, amount: 3, start: 4, end: 5, freq: 6, day: 7, cat: 8, lag: 9, shift: 10 }, // I 延後營業日、J 遇假日（順延／提前）
  oth: { sheet: '其他收支',   date: 1, name: 2, type: 3, amount: 4, cat: 5, expire: 6 }, // F 暫估失效日（選填）
  bal: { date: 1, amount: 2 } // 每日餘額 / 測試餘額：A 日期、B 餘額
};

/** 網頁呼叫：讀取所有分頁並正規化；from（yyyy-MM-dd）用於歷史回顧，會多讀取該日期以後的資料 */
/**
 * only：只重讀指定的區塊（儲存後的局部更新用），回傳的物件只含那些區塊的欄位。
 * 區塊：base（假日、餘額）、old（舊的應收應付分頁）、recurring、other、credit、notes、term、arEst、ledger（ERP 明細、客戶廠商設定、調整）、hist
 */
function getData(from, companyKey, only) {
  var comp = company_(companyKey);
  var ss = open_(comp.key);
  var tz = ss.getSpreadsheetTimeZone();
  var warnings = [], warnBy = {}, SEC = 'base';
  function want(k) { return !only || only.indexOf(k) >= 0; }
  function warn(m) { warnings.push(m); (warnBy[SEC] || (warnBy[SEC] = [])).push(m); }

  function iso(v) {
    if (v === '' || v == null) return null;
    if (Object.prototype.toString.call(v) === '[object Date]') {
      return isNaN(v) ? null : GS.formatDate(v, 'yyyy-MM-dd');
    }
    var m = String(v).trim().match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
    if (!m) return null;
    return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
  }
  function num(v) {
    if (typeof v === 'number') return v;
    if (v === '' || v == null) return 0;
    var s = String(v).replace(/[$,\s]/g, '');
    var neg = /^\(.*\)$/.test(s);
    var n = parseFloat(s.replace(/[()]/g, ''));
    return isNaN(n) ? 0 : (neg ? -n : n);
  }
  // 只讀取需要的欄數（cols），避免把整張大表讀進來
  function amt(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function at(i) { return '（試算表第 ' + (i + 2) + ' 列）'; }
  function mm(v) { return isDate_(v) ? GS.formatDate(v, 'yyyy/MM') : String(v); }
  function rows(name, cols) {
    var v = sheetVals_(ss, name, cols);
    if (!v) { warn('找不到分頁「' + name + '」'); return []; }
    return v;
  }
  // 90 天以前的收付款已反映在實際餘額，不必傳給網頁
  var todayIso = GS.formatDate(new Date(), 'yyyy-MM-dd');
  var cutoff = GS.formatDate(new Date(Date.now() - 90 * 864e5), 'yyyy-MM-dd');
  if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) {
    var f = new Date(from + 'T00:00:00'); f.setDate(f.getDate() - 90);
    var fc = GS.formatDate(f, 'yyyy-MM-dd');
    if (fc < cutoff) cutoff = fc;
  }

  // 設定
  var s = {};
  rows(CONFIG.settings, 2).forEach(function (r) { if (r[0]) s[String(r[0]).trim()] = r[1]; });
  var settings = {
    threshold: num(s['警示水位']) || 0,
    balanceSource: String(s['餘額來源'] || '每日餘額').trim(),
    arDelayDays: num(s['應收延遲天數']) || 0,
    roll: String(s['假日順延'] || '是').trim() !== '否',
    company: String(s['公司名稱'] || comp.name).trim(),
    weekStart: /日/.test(String(s['每週起始'] || '')) ? 0 : 1,
    usdRate: Math.round((num(s['美金匯率']) || 0) * 1e4) / 1e4
  };

  if (want('base')) { SEC = 'base';
  // 國定假日
  var holidays = rows(CONFIG.holidays, 2).map(function (r) {
    return { date: iso(r[0]), name: String(r[1] || '') };
  }).filter(function (h) { return h.date; });

  // 實際餘額
  // C 欄「美金餘額」（選填）：有填才會顯示美金部位的餘額
  var balances = rows(settings.balanceSource, 3).map(function (r) {
    var a = r[CONFIG.bal.amount - 1], b = { date: iso(r[CONFIG.bal.date - 1]), amount: typeof a === 'number' ? a : NaN };
    if (typeof r[2] === 'number') b.usd = r[2];
    return b;
  }).filter(function (b) { return b.date && isFinite(b.amount); });
  balances.sort(function (a, b) { return a.date < b.date ? -1 : 1; });

  }
  if (want('old')) { SEC = 'old';
  // 應收帳款
  var c = CONFIG.ar;
  var ar = [];
  // 第一次上傳 ERP 明細的截止日＝切換日：之後應收應付一律以 ERP 明細為準；
  // 試算表「應收帳款」「應付帳款」分頁只用來呈現切換日以前的歷史（切換滿 90 天後就不再讀取）
  var cut = { ar: iso(s['應收切換日']) || '', ap: iso(s['應付切換日']) || '' };
  function oldRows(kind, name, cols) {
    if (cut[kind] && (cut[kind] <= cutoff || !ss.getSheetByName(name))) return [];
    return rows(name, cols);
  }
  oldRows('ar', c.sheet, c.mode).forEach(function (r, i) {
    var status = String(r[c.status - 1]).trim();
    if (status !== '應收' && status !== '預估') return;
    var date = iso(r[c.date - 1]);
    if (!date) { warn('應收帳款：' + String(r[c.name - 1]) + ' ' + mm(r[c.month - 1]) + ' 的預計收款日無法辨識，這筆沒有列入預估' + at(i)); return; }
    if (date < cutoff) return;
    var amount = status === '應收' ? num(r[c.actual - 1]) : num(r[c.est - 1]);
    if (!amount) return;
    var mv = r[c.month - 1];
    var mode = String(r[c.mode - 1] || '').trim();
    if (mode && !/^每週[一二三四五六日]$/.test(mode)) warn('應收帳款：' + String(r[c.name - 1]) + ' ' + mm(mv) + ' 的收款方式「' + mode + '」不支援，請填「每週一」～「每週五」或留空' + at(i));
    ar.push({ date: date, amount: amount, status: status, name: String(r[c.name - 1]),
      month: isDate_(mv) ? GS.formatDate(mv, 'yyyy/MM') : String(mv), mode: mode });
  });

  // 應付帳款
  c = CONFIG.ap;
  var ap = [];
  oldRows('ap', c.sheet, c.status).forEach(function (r, i) {
    var status = String(r[c.status - 1]).trim();
    if (status !== '實際' && status !== '預估') return;
    var amount = num(r[c.amount - 1]);
    if (!amount) return;
    var date = iso(r[c.date - 1]);
    if (!date) { warn('應付帳款：' + String(r[c.vendor - 1]) + ' ' + amt(amount) + ' 的付款日期「' + r[c.date - 1] + '」無法辨識，這筆沒有列入預估' + at(i)); return; }
    if (date < cutoff) return;
    ap.push({ date: date, amount: amount, status: status, vendor: String(r[c.vendor - 1]) });
  });

  }
  if (want('recurring')) { SEC = 'recurring';
  // 經常性收支
  c = CONFIG.rec;
  var recurring = [];
  rows(c.sheet, c.shift).forEach(function (r, i) {
    var name = String(r[c.name - 1]).trim();
    var amount = num(r[c.amount - 1]);
    if (!name || !amount) return;
    var freq = String(r[c.freq - 1]).trim();
    var dayRaw = r[c.day - 1], day;
    if (freq === '每年') {
      if (isDate_(dayRaw)) day = GS.formatDate(dayRaw, 'MM-dd');
      else {
        var m = String(dayRaw).match(/(\d{1,2})\s*[\/\-]\s*(\d{1,2})/);
        day = m ? ('0' + m[1]).slice(-2) + '-' + ('0' + m[2]).slice(-2) : null;
      }
    } else {
      day = isDate_(dayRaw) ? dayRaw.getDate() : parseInt(dayRaw, 10);
    }
    if (!day) { warn('經常性收支：「' + name + '」的特定日無法辨識，這項沒有列入預估' + at(i)); return; }
    if (['每月', '單數月', '雙數月', '每季', '每年', '每週'].indexOf(freq) < 0) {
      warn('經常性收支：「' + name + '」的頻率「' + freq + '」不支援，這項沒有列入預估' + at(i)); return;
    }
    ['start', 'end'].forEach(function (k) {
      var v = r[c[k] - 1];
      if (v !== '' && v != null && !iso(v)) warn('經常性收支：「' + name + '」的' + (k === 'start' ? '起始日' : '截止日') + '「' + v + '」格式有誤，已視為未填' + at(i));
    });
    recurring.push({ name: name, type: String(r[c.type - 1]).trim(), amount: Math.abs(amount),
      start: iso(r[c.start - 1]), end: iso(r[c.end - 1]), freq: freq, day: day,
      cat: String(r[c.cat - 1] || '').trim(),
      lag: Math.max(0, Math.min(10, Math.round(num(r[c.lag - 1])) || 0)),
      shift: String(r[c.shift - 1] || '').trim() === '提前' ? '提前' : '順延' });
  });

  }
  if (want('other')) { SEC = 'other';
  // 其他收支
  c = CONFIG.oth;
  var other = [];
  rows(c.sheet, c.expire).forEach(function (r) {
    var date = iso(r[c.date - 1]);
    var amount = num(r[c.amount - 1]);
    if (!date || !amount || date < cutoff) return;
    other.push({ date: date, name: String(r[c.name - 1]), type: String(r[c.type - 1]).trim(),
      amount: Math.abs(amount), cat: String(r[c.cat - 1] || '').trim(), expire: iso(r[c.expire - 1]) || '' });
  });

  }
  if (want('credit')) { SEC = 'credit';
  // 融資額度
  // 融資額度與動用（同一分頁）：每一列都可以填額度與備註
  //  - 同一家銀行每列額度填一樣即可（只填第一列也可以）
  //  - 有動用金額的列 = 一筆借款；備註與銀行的第一個備註相同時不重複顯示
  var credit = [], byBank = {}, draws = [];
  // J–L 欄：額度列＝銀行目前利率、信保費率、信保成數；動用列的 J 欄＝這筆借款的利率
  function pv(v) { return v === '' || v == null ? '' : num(v); }
  rows(CONFIG.credit, 12).forEach(function (r, i) {
    var bank = String(r[0]).trim();
    if (!bank) return;
    var limit = num(r[1]), amount = num(r[3]), note = String(r[6] || '').trim();
    var c = byBank[bank];
    if (!c) { c = byBank[bank] = { bank: bank, limit: 0, note: note }; credit.push(c); }
    if (!c.note && note) c.note = note;
    if (!amount && !c.hasInfo) { c.hasInfo = true; c.rate = pv(r[9]); c.fee = pv(r[10]); c.cover = pv(r[11]); }
    if (limit) {
      if (c.limit && c.limit !== limit) warn('融資額度：' + bank + ' 有一列額度填 ' + amt(limit) + '，與其他列的 ' + amt(c.limit) + ' 不同，採用較大者' + at(i));
      c.limit = Math.max(c.limit, limit);
    }
    if (amount) {
      var d = { bank: bank, date: iso(r[2]), amount: Math.abs(amount), maturity: iso(r[4]),
        include: ['是', '續借'].indexOf(String(r[5]).trim()) >= 0, rollover: String(r[5]).trim() === '續借',
        note: note, rate: pv(r[9]) };
      if (!d.maturity) warn('融資額度：' + bank + (d.date ? ' ' + d.date.slice(5).replace('-', '/') + ' 動用的 ' : ' 動用的 ') + amt(d.amount) + ' 未填到期日，視為一直動用中、不會算還款' + at(i));
      draws.push(d);
    }
  });
  draws.forEach(function (d) { if (byBank[d.bank] && d.note === byBank[d.bank].note) d.note = ''; });
  credit = credit.filter(function (c) {
    if (c.limit) return true;
    if (draws.some(function (d) { return d.bank === c.bank; })) warn('融資額度：「' + c.bank + '」有動用但沒有填額度');
    return false;
  });

  }
  if (want('notes')) { SEC = 'notes';
  // 差異備註
  var notes = [];
  if (ss.getSheetByName(CONFIG.notes)) {
    rows(CONFIG.notes, 3).forEach(function (r) {
      var d = iso(r[0]), note = String(r[2] || '').trim();
      if (d && note) notes.push({ date: d, note: note });
    });
  }

  }
  if (want('term')) { SEC = 'term';
  // 中長期借款（分期攤還）
  var term = [];
  if (ss.getSheetByName(CONFIG.term)) rows(CONFIG.term, 9).forEach(function (r, i) {
    var name = String(r[0]).trim(); if (!name) return;
    var t = { name: name, base: iso(r[1]), balance: Math.abs(num(r[2])), rate: num(r[3]), method: String(r[4]).trim() === '本金平均' ? '本金平均' : '本息平均',
      day: Math.round(num(r[5])), maturity: iso(r[6]), include: String(r[7]).trim() !== '否', note: String(r[8] || '').trim() };
    if (!t.base || !t.maturity || !(t.day >= 1 && t.day <= 31) || !(t.balance > 0)) { warn('中長期融資：「' + name + '」的資料不完整（基準日、剩餘本金、還款日、到期日），沒有列入預估' + at(i)); return; }
    term.push(t);
  });

  }
  if (want('arEst')) { SEC = 'arEst';
  // 應收預估（每週收款的客戶）：A 客戶代號、B 客戶名稱、C 銷貨月份、D 預估發票金額、E 收款方式
  var arEst = [];
  if (ss.getSheetByName(EDIT.arEst.sheet)) rows(EDIT.arEst.sheet, 6).forEach(function (r) {
    var code = String(r[0]).trim(), amount = Math.abs(num(r[3])), month = mm(r[2]).replace('-', '/');
    if (!code || !amount || !/^\d{4}\/\d{2}$/.test(month)) return;
    arEst.push({ code: code, name: String(r[1]).trim(), month: month, amount: amount, mode: String(r[4]).trim(), date: iso(r[5]) || '' });
  });

  }
  if (want('ledger')) { SEC = 'ledger';
  // ERP 未結案應收／應付明細（網頁上傳）
  if (!cut) cut = { ar: iso(s['應收切換日']) || '', ap: iso(s['應付切換日']) || '' };
  var arL = ledger_(ss, 'ar', tz), apL = ledger_(ss, 'ap', tz);
  // 已經有 ERP 明細但「設定」裡沒有切換日（例如用舊版上傳的）：以明細截止日為準，避免舊分頁的預估和 ERP 重複計算
  if (arL && !cut.ar) cut.ar = arL.asOf;
  if (apL && !cut.ap) cut.ap = apL.asOf;
  var party = { ar: party_(ss, 'ar'), ap: party_(ss, 'ap') }, adj = adj_(ss, tz);
  [['ar', arL, '應收', '收'], ['ap', apL, '應付', '付']].forEach(function (x) {
    var L = x[1];
    if (!L) { warn('還沒有上傳 ERP 的未結案' + x[2] + '明細表，目前仍使用試算表「' + x[2] + '帳款」分頁的舊資料（資料維護 →「' + x[2] + '明細」上傳後改用 ERP）'); return; }
    var moved = {}; adj.forEach(function (a) { if (a.kind === x[0] && a.date && a.date >= L.asOf) moved[a.code + '|' + a.cur + '|' + a.due] = 1; });
    var n = 0, sum = 0;
    L.groups.forEach(function (g) {
      var p = party[x[0]][g.code];
      if (lagDate_(g.due, p && p.lag) >= L.asOf || (p && p.inc === false) || moved[g.code + '|' + g.cur + '|' + g.due]) return;
      n++; sum += g.local;
    });
    if (n) warn(x[2] + '明細：有 ' + n + ' 筆已過預計' + x[3] + '款日、合計 ' + amt(sum) + ' 沒有列入預估（資料維護 →「' + x[2] + '明細」可改期或排除）');
    var age = Math.round((new Date(todayIso) - new Date(L.asOf)) / 864e5);
    if (age > 10) warn(x[2] + '明細是 ' + L.asOf.replace(/-/g, '/') + ' 的資料，已經 ' + age + ' 天沒有更新');
  });

  }
  var hist = want('hist') ? hist_(ss, tz, cutoff) : undefined;
  if (only) {
    var P = { partial: true, warnBy: {} }, KEYS = { base: ['holidays', 'balances'], old: ['ar', 'ap'], recurring: ['recurring'], other: ['other'], credit: ['credit', 'draws'],
      notes: ['notes'], term: ['term'], arEst: ['arEst'], ledger: ['party', 'adj', 'cut'], hist: ['hist'] }; // 局部更新時明細本身不會變，不必重傳
    var ALL = { holidays: holidays, balances: balances, ar: ar, ap: ap, recurring: recurring, other: other, credit: credit, draws: draws, notes: notes, term: term, arEst: arEst,
      arL: arL, apL: apL, party: party, adj: adj, cut: cut, hist: hist };
    only.forEach(function (k) { (KEYS[k] || []).forEach(function (f) { P[f] = ALL[f] === undefined ? null : ALL[f]; }); P.warnBy[k] = warnBy[k] || []; });
    return P;
  }
  return {
    warnBy: warnBy,
    term: term, arEst: arEst, arL: arL, apL: apL, party: party, adj: adj, cut: cut, hist: hist,
    company: { key: comp.key, name: comp.name },
    today: todayIso, notes: notes,
    generatedAt: GS.formatDate(new Date(), 'yyyy/MM/dd HH:mm'),
    spreadsheetUrl: ss.getUrl(),
    settings: settings, holidays: holidays, balances: balances,
    ar: ar, ap: ap, recurring: recurring, other: other, credit: credit, draws: draws,
    warnings: warnings
  };
}

// ---------- ERP 未結案明細 ----------
var LEDGER = {
  ar: { sheet: '應收明細', party: '客戶收款設定', label: '應收', who: '客戶', head: ['客戶代號', '客戶名稱', '日期', '結帳單號', '幣別', '預計收款日', '原幣未收', '本幣未收'], phead: ['客戶代號', '客戶名稱', '收款成數(%)', '列入預估'] },
  ap: { sheet: '應付明細', party: '廠商付款設定', label: '應付', who: '廠商', head: ['廠商代號', '廠商名稱', '日期', '憑證', '幣別', '預計付款日', '原幣未付', '本幣未付'], phead: ['廠商代號', '廠商名稱', '付款成數(%)', '列入預估'] }
};
var ADJ_SHEET = '收付調整'; // A 類別、B 代號、C 幣別、D 原預計日、E 確定金額、F 新日期、G 更新時間

/** 讀取明細並整理：同一客戶（廠商）同幣別先正負相抵（負數＝已收付但未沖帳，從最早到期的開始沖），再依預計日彙總 */
function ledger_(ss, kind, tz) {
  var vals = sheetVals_(ss, LEDGER[kind].sheet, 8);
  if (!vals || !vals.length) return null;
  var hd = sheetVals_(ss, LEDGER[kind].sheet, 0, [1, 11, 2, 1]) || [[''], ['']];
  var asOf = isoOf_(hd[0][0], tz);
  if (!asOf) return null;
  var by = {}, order = [], invM = {}, lastInv = {}, asOfM = asOf.slice(0, 7);
  vals.forEach(function (r) {
    var code = String(r[0]).trim(); if (!code) return;
    var cur = String(r[4] || 'NTD').trim(), k = code + '|' + cur, due = isoOf_(r[5], tz), local = numOf_(r[7]), orig = r[6] === '' ? local : numOf_(r[6]);
    if (!due) return;
    var g = by[k]; if (!g) { g = by[k] = { code: code, name: String(r[1]).trim(), cur: cur, pos: {}, negL: 0, negO: 0 }; order.push(k); }
    if (local < 0) { g.negL -= local; g.negO -= orig; }
    else if (local > 0) { var p = g.pos[due] || (g.pos[due] = { local: 0, orig: 0 }); p.local += local; p.orig += orig; }
    var idt = isoOf_(r[2], tz) || '';
    if (local > 0 && idt) { var im = idt.slice(0, 7), ml = lastInv[code] || (lastInv[code] = []); if (ml.indexOf(im) < 0) ml.push(im); }
    if (kind === 'ar' && local > 0 && idt.slice(0, 7) === asOfM) invM[g.name] = (invM[g.name] || 0) + local;
  });
  var groups = [];
  order.forEach(function (k) {
    var g = by[k], negL = g.negL;
    Object.keys(g.pos).sort().forEach(function (due) {
      var p = g.pos[due], use = Math.min(negL, p.local), f = p.local ? (p.local - use) / p.local : 0;
      negL -= use;
      var local = Math.round(p.local - use), orig = Math.round(p.orig * f * 100) / 100;
      if (local > 0) groups.push({ code: g.code, name: g.name, cur: g.cur, due: due, local: local, orig: orig });
    });
  });
  groups.sort(function (a, b) { return a.due < b.due ? -1 : a.due > b.due ? 1 : b.local - a.local; });
  return { asOf: asOf, uploaded: String(hd[1][0] || ''), groups: groups, months: lastInv,
    inv: Object.keys(invM).map(function (n) { return { name: n, month: asOfM.replace('-', '/'), amount: Math.round(invM[n]) }; }) };
}
/**
 * 新出現、還沒確認過的客戶／廠商：記在設定分頁的 F 欄（匯入日期），在網頁上按儲存或「都確認了」就清掉。
 * 還沒有 F 欄的舊資料：從「異動紀錄」找最近一次有新增的上傳，當時新增的幾家就是設定分頁最下面那幾列。
 */
var NEW_COL = 6, NEW_HEAD = '待確認（匯入日）';
function newMarks_(ss, kind) {
  var cfg = LEDGER[kind], out = {}, rows = sheetVals_(ss, cfg.party, NEW_COL), tz = ss.getSpreadsheetTimeZone();
  if (!rows || !rows.length) return out;
  var sh = ss.getSheetByName(cfg.party);
  if (sh.getMaxColumns() >= NEW_COL && String(sheetVals_(ss, cfg.party, 0, [1, NEW_COL, 1, 1])[0][0]).trim() === NEW_HEAD) {
    rows.forEach(function (r, i) { var d = isoOf_(r[NEW_COL - 1], tz); if (d) out[i + 2] = d; });
    return out;
  }
  var log = sheetVals_(ss, LOG_SHEET, 5) || [];
  for (var i = log.length - 1; i >= 0; i--) {
    if (String(log[i][2]).trim() !== cfg.sheet || String(log[i][3]).trim() !== '上傳') continue;
    var m = /新增\S*?\s(\d+)\s家/.exec(String(log[i][4])), n = m ? +m[1] : 0;
    if (!n) continue;
    // 第一次上傳時每一家都是新的，不標
    if (n < rows.length) for (var k = 0; k < n; k++) out[rows.length + 1 - k] = isoOf_(log[i][0], tz) || GS.formatDate(new Date(), 'yyyy-MM-dd');
    break;
  }
  return out;
}
/** 確保設定分頁有 F 欄；第一次建立時把上面推算出來的結果寫進去 */
function ensureNewCol_(ss, kind) {
  var sh = ss.getSheetByName(LEDGER[kind].party), marks = newMarks_(ss, kind);
  if (sh.getMaxColumns() < NEW_COL) sh.insertColumnsAfter(sh.getMaxColumns(), NEW_COL - sh.getMaxColumns());
  if (String(sh.getRange(1, NEW_COL).getValue()).trim() === NEW_HEAD) return;
  sh.getRange(1, NEW_COL).setValue(NEW_HEAD).setFontWeight('bold');
  Object.keys(marks).forEach(function (row) { sh.getRange(+row, NEW_COL).setNumberFormat('@').setValue(marks[row]); });
}
function party_(ss, kind) {
  var out = {}, marks = newMarks_(ss, kind);
  (sheetVals_(ss, LEDGER[kind].party, 5) || []).forEach(function (r, i) {
    var code = String(r[0]).trim(); if (!code) return;
    var ratio = r[2] === '' ? 100 : numOf_(r[2]);
    // E 欄：收付款後再延後幾天才真正入帳／扣款（支票票期）
    out[code] = { name: String(r[1]).trim(), ratio: Math.max(0, Math.min(100, ratio)), inc: String(r[3]).trim() !== '否',
      lag: /^次二?月底$/.test(String(r[4]).trim()) ? String(r[4]).trim() : Math.max(0, Math.min(365, Math.round(numOf_(r[4])) || 0)), isNew: marks[i + 2] || '', row: i + 2 };
  });
  return out;
}
function adj_(ss, tz) {
  var out = [];
  (sheetVals_(ss, ADJ_SHEET, 6) || []).forEach(function (r, i) {
    var kind = String(r[0]).trim() === '應付' ? 'ap' : String(r[0]).trim() === '應收' ? 'ar' : '';
    var due = isoOf_(r[3], tz); if (!kind || !due) return;
    out.push({ kind: kind, code: String(r[1]).trim(), cur: String(r[2]).trim(), due: due, amount: r[4] === '' ? '' : numOf_(r[4]), date: isoOf_(r[5], tz) || '', row: i + 2 });
  });
  return out;
}

/** 目前明細在預估裡的樣子（套成數、確定金額、改期；排除不列入與逾期）。規則必須與 Engine 的 ledgerItems 一致 */
function ledgerEvents_(ss, kind, tz) {
  var L = ledger_(ss, kind, tz);
  if (!L) return null;
  var P = party_(ss, kind), A = {}, out = [];
  adj_(ss, tz).forEach(function (a) { if (a.kind === kind) A[a.code + '|' + a.cur + '|' + a.due] = a; });
  L.groups.forEach(function (g) {
    var p = P[g.code] || {}, a = A[g.code + '|' + g.cur + '|' + g.due];
    if (p.inc === false) return;
    var ratio = p.ratio == null ? 100 : p.ratio, usd = kind === 'ar' && g.cur === 'USD', base = usd ? g.orig : g.local;
    var fixed = !!a && a.amount !== '' && a.amount != null;
    var amount = fixed ? Number(a.amount) : (usd ? Math.round(base * ratio) / 100 : Math.round(base * ratio / 100));
    var date = (a && a.date) || lagDate_(g.due, p.lag);
    if (date < L.asOf || !amount) return;
    out.push({ date: date, code: g.code, name: g.name, cur: usd ? 'USD' : 'NTD', amount: amount, fixed: fixed });
  });
  return { asOf: L.asOf, items: out };
}
var HIST_SHEET = '收付紀錄'; // A 類別、B 預計日、C 代號、D 名稱、E 幣別、F 預估金額、G 性質、H 來源報表截止日、I 記錄時間
function hist_(ss, tz, cutoff) {
  var out = [];
  (sheetVals_(ss, HIST_SHEET, 7) || []).forEach(function (r) {
    var date = isoOf_(r[1], tz), kind = String(r[0]).trim() === '應付' ? 'ap' : 'ar';
    if (!date || date < cutoff || String(r[4]).trim() !== 'NTD') return;
    out.push({ kind: kind, date: date, name: String(r[3]).trim(), amount: numOf_(r[5]), fixed: String(r[6]).trim() === '確定' });
  });
  return out;
}

/** 網頁呼叫：上傳 ERP 明細（瀏覽器已解析成列）。整份覆蓋「應收明細／應付明細」，並把新的客戶／廠商補進設定 */
function importLedger(companyKey, payload) {
  var comp = company_(companyKey), ss = open_(comp.key), tz = ss.getSpreadsheetTimeZone();
  if (!canEdit_(ss)) throw new Error(NO_EDIT);
  var kind = payload && payload.kind, cfg = LEDGER[kind];
  if (!cfg) throw new Error('看不懂這份檔案的類別');
  if (String(payload.company || '').indexOf(comp.name) < 0) throw new Error('這份報表是「' + payload.company + '」的，但目前選的公司是「' + comp.name + '」，請確認後再上傳');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(payload.asOf))) throw new Error('報表的帳款截止日期無法辨識');
  var items = payload.items;
  if (!items || !items.length || items.length > 30000) throw new Error('明細筆數不正確');
  var sum = 0, rows = items.map(function (r) {
    if (!r || r.length !== 8 || !/^\d{4}-\d{2}-\d{2}$/.test(String(r[5])) || typeof r[7] !== 'number' || !isFinite(r[7])) throw new Error('明細內容格式不正確');
    sum += r[7];
    return [String(r[0]), String(r[1]), String(r[2] || ''), String(r[3] || ''), String(r[4] || 'NTD'), String(r[5]), r[6] === '' ? '' : Number(r[6]), r[7]];
  });
  if (payload.total == null || Math.abs(sum - payload.total) >= 1) throw new Error('明細加總 ' + Math.round(sum) + ' 與報表總計 ' + payload.total + ' 不符，沒有匯入');
  // 覆蓋之前，把「上一份報表截止日 ～ 這一份截止日」之間原本預估要收付的款項存進「收付紀錄」，
  // 歷史回顧才看得到當時預定的金額（這些帳收付完就會從 ERP 報表消失）
  var prev = ledgerEvents_(ss, kind, tz), kept = 0;
  if (prev && prev.asOf < payload.asOf) {
    var hrows = prev.items.filter(function (x) { return x.date < payload.asOf; }).map(function (x) {
      return [cfg.label, x.date, x.code, x.name, x.cur, x.amount, x.fixed ? '確定' : '預估', prev.asOf, GS.formatDate(new Date(), 'yyyy/MM/dd HH:mm')];
    });
    if (hrows.length) {
      var hs = ss.getSheetByName(HIST_SHEET);
      if (!hs) { hs = ss.insertSheet(HIST_SHEET); hs.getRange(1, 1, 1, 9).setValues([['類別', '預計日', '代號', '名稱', '幣別', '預估金額', '性質', '來源報表截止日', '記錄時間']]).setFontWeight('bold'); hs.setFrozenRows(1); }
      var h0 = hs.getLastRow() + 1;
      if (hs.getMaxRows() < h0 + hrows.length) hs.insertRowsAfter(hs.getMaxRows(), h0 + hrows.length - hs.getMaxRows());
      hs.getRange(h0, 2, hrows.length, 4).setNumberFormat('@'); hs.getRange(h0, 8, hrows.length, 2).setNumberFormat('@');
      hs.getRange(h0, 1, hrows.length, 9).setValues(hrows); kept = hrows.length;
    }
  }
  // 第一次上傳：記下切換日
  var st = ss.getSheetByName(CONFIG.settings), cutName = cfg.label + '切換日';
  if (st) {
    var sn = st.getLastRow() ? st.getRange(1, 1, st.getLastRow(), 1).getValues().map(function (r) { return String(r[0]).trim(); }) : [];
    if (sn.indexOf(cutName) < 0) st.appendRow([cutName, payload.asOf, '第一次上傳 ERP ' + cfg.label + '明細的截止日；這天以後不再使用試算表的「' + cfg.label + '帳款」分頁（自動寫入，請勿修改）']);
  }
  var sh = ss.getSheetByName(cfg.sheet) || ss.insertSheet(cfg.sheet);
  sh.clearContents();
  if (sh.getMaxRows() < rows.length + 1) sh.insertRowsAfter(sh.getMaxRows(), rows.length + 1 - sh.getMaxRows());
  sh.getRange(1, 1, 1, 8).setValues([cfg.head]).setFontWeight('bold');
  sh.getRange(2, 1, rows.length, 6).setNumberFormat('@');
  sh.getRange(2, 1, rows.length, 8).setValues(rows);
  sh.getRange(1, 10, 2, 2).setNumberFormat('@').setValues([['帳款截止日', payload.asOf], ['上傳', GS.formatDate(new Date(), 'yyyy/MM/dd HH:mm') + ' ' + user_().me]]);
  sh.setFrozenRows(1);
  // 補上新的客戶／廠商（預設成數 100%、列入預估；應付若與客戶同名＝通路費用，多半是從貨款扣抵，預設不列入）
  var ps = ss.getSheetByName(cfg.party);
  if (!ps) { ps = ss.insertSheet(cfg.party); ps.getRange(1, 1, 1, 4).setValues([cfg.phead]).setFontWeight('bold'); ps.setFrozenRows(1); }
  var have = party_(ss, kind), cust = kind === 'ap' ? party_(ss, 'ar') : {}, seen = {}, add = [];
  var custNames = Object.keys(cust).map(function (k) { return cust[k].name; });
  rows.forEach(function (r) {
    if (have[r[0]] || seen[r[0]]) return; seen[r[0]] = 1;
    add.push([r[0], r[1], 100, kind === 'ap' && custNames.indexOf(r[1]) >= 0 ? '否' : '是']);
  });
  // 這次才出現的標「新」；之前沒確認完的保留。第一次上傳每一家都是新的，不標
  var first = !Object.keys(have).length;
  ensureNewCol_(ss, kind);
  if (add.length) { var at = ps.getLastRow() + 1; ps.getRange(at, 1, add.length, 1).setNumberFormat('@'); ps.getRange(at, 1, add.length, 4).setValues(add); }
  if (add.length && !first) ps.getRange(at, NEW_COL, add.length, 1).setNumberFormat('@').setValues(add.map(function () { return [GS.formatDate(new Date(), 'yyyy-MM-dd')]; }));
  log_(ss, cfg.sheet, '上傳', '截止日 ' + payload.asOf + '｜' + rows.length + ' 筆｜合計 ' + Math.round(sum) + (add.length ? '｜新增' + cfg.who + ' ' + add.length + ' 家' : '') + (kept ? '｜存入收付紀錄 ' + kept + ' 筆' : ''));
  var res = result_(comp.key);
  res.imported = { kind: kind, count: rows.length, sum: Math.round(sum), added: add.length, names: add.map(function (x) { return x[1]; }), kept: kept };
  return res;
}

/**
 * 銀行額度：f = { bank, limit, note, isNew }。額度只記在「沒有動用金額」的那一列（額度列），
 * 同一家銀行動用列上的舊額度會清掉，額度才不會有兩個地方不一致
 */
function bankRows_(sh, bank) {
  var last = sh.getLastRow(), out = { limit: [], draw: [] };
  if (last < 2) return out;
  sh.getRange(2, 1, last - 1, 7).getValues().forEach(function (r, i) {
    if (String(r[0]).trim() !== bank) return;
    (numOf_(r[3]) ? out.draw : out.limit).push({ row: i + 2, v: r });
  });
  return out;
}
/** 舊資料的額度是記在動用列上：在修改或刪除動用列之前，先幫這家銀行補一列「額度列」，額度才不會跟著不見 */
function ensureBankLimit_(sh, bank) {
  if (!bank) return;
  var R = bankRows_(sh, bank), max = 0;
  if (R.limit.length) return;
  R.draw.forEach(function (x) { max = Math.max(max, numOf_(x.v[1])); });
  if (max > 0) sh.getRange(sh.getLastRow() + 1, 1, 1, 7).setValues([[bank, max, '', '', '', '', '']]);
}
function saveBank_(ss, f) {
  var sh = ss.getSheetByName(CONFIG.credit);
  if (!sh) throw new Error('找不到分頁「' + CONFIG.credit + '」');
  var bank = String(f.bank || '').trim().slice(0, 30), note = String(f.note || '').trim().slice(0, 100);
  if (!bank) throw new Error('請填寫銀行');
  var limit = Number(f.limit);
  if (f.limit === '' || f.limit == null || !isFinite(limit) || limit < 0) throw new Error('額度必須是不小於 0 的數字');
  limit = Math.round(limit);
  // 改名：把這家銀行所有的列（額度列與每一筆動用）一起改成新名稱
  var oldBank = String(f.oldBank || '').trim(), renamed = false;
  if (!f.isNew && oldBank && oldBank !== bank) {
    var N = bankRows_(sh, bank);
    if (N.limit.length || N.draw.length) throw new Error('已經有「' + bank + '」這家銀行，不能改成同樣的名稱');
    var O = bankRows_(sh, oldBank);
    if (!O.limit.length && !O.draw.length) throw new Error('找不到「' + oldBank + '」，請按「重新讀取」後再試');
    O.limit.concat(O.draw).forEach(function (x) { sh.getRange(x.row, 1).setValue(bank); });
    renamed = true;
  }
  var R = bankRows_(sh, bank);
  if (f.isNew && (R.limit.length || R.draw.length)) throw new Error('「' + bank + '」已經在清單裡，請直接編輯它的額度');
  // 合約條件（只記在額度列的 H–L 欄）：契約起日、契約迄日、目前利率%、信保費率%、信保成數%
  function d_(v, label) {
    v = String(v || '').trim(); if (!v) return '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(dateOf_(v))) throw new Error(label + '格式有誤');
    return dateOf_(v);
  }
  function p_(v, label, max) {
    if (v === '' || v == null) return '';
    var n = Number(v); if (!isFinite(n) || n < 0 || n > max) throw new Error(label + '請填 0–' + max + ' 的數字');
    return n;
  }
  var from = d_(f.from, '契約起日'), to = d_(f.to, '契約迄日');
  if (from && to && to < from) throw new Error('契約迄日不能早於起日');
  var extra = [from, to, p_(f.rate, '目前利率', 30), p_(f.fee, '信保費率', 30), p_(f.cover, '信保成數', 100)];
  if (sh.getMaxColumns() < 12) sh.insertColumnsAfter(sh.getMaxColumns(), 12 - sh.getMaxColumns());
  if (!String(sh.getRange(1, 8).getValue()).trim()) sh.getRange(1, 8, 1, 5).setValues([['契約起日', '契約迄日', '目前利率(%)', '信保費率(%)', '信保成數(%)']]);
  R.draw.forEach(function (x) { if (x.v[1] !== '') sh.getRange(x.row, 2).setValue(''); });
  var target;
  if (R.limit.length) { R.limit.forEach(function (x) { sh.getRange(x.row, 2).setValue(limit); }); target = R.limit[0].row; sh.getRange(target, 7).setValue(note); }
  else { target = sh.getLastRow() + 1; sh.getRange(target, 1, 1, 7).setValues([[bank, limit, '', '', '', '', note]]); }
  sh.getRange(target, 8, 1, 2).setNumberFormat('yyyy/mm/dd'); sh.getRange(target, 10, 1, 3).setNumberFormat('0.####');
  sh.getRange(target, 8, 1, 5).setValues([extra]);
  log_(ss, CONFIG.credit, f.isNew ? '新增' : '修改', (renamed ? oldBank + ' 改名為 ' : '') + bank + ' 額度 ' + limit + (note ? '｜' + note : ''));
}
function deleteBank_(ss, f) {
  var sh = ss.getSheetByName(CONFIG.credit), bank = String(f.bank || '').trim();
  if (!sh || !bank) throw new Error('找不到這家銀行，請按「重新讀取」後再試');
  var R = bankRows_(sh, bank);
  if (R.draw.length) throw new Error('「' + bank + '」還有 ' + R.draw.length + ' 筆借款動用，請先把下方的借款動用刪除');
  R.limit.sort(function (a, b) { return b.row - a.row; }).forEach(function (x) { sh.deleteRow(x.row); });
  log_(ss, CONFIG.credit, '刪除', bank + ' 額度');
}

/** 成數／是否列入：f = { kind, code, ratio, inc } */
function saveParty_(ss, f) {
  var kind = f.kind === 'ap' ? 'ap' : 'ar', cfg = LEDGER[kind], sh = ss.getSheetByName(cfg.party);
  if (!sh) throw new Error('請先上傳' + cfg.label + '明細');
  if (f.confirmAll) { // 把目前標「新」的全部標為已確認
    var cs = f.codes || [], P0 = party_(ss, kind), done = [];
    ensureNewCol_(ss, kind);
    cs.forEach(function (c) { var x = P0[String(c)]; if (x && x.isNew) { sh.getRange(x.row, NEW_COL).setValue(''); done.push(x.name); } });
    log_(ss, cfg.party, '確認', '新增' + cfg.who + ' ' + done.length + ' 家已確認：' + done.join('、').slice(0, 300));
    return;
  }
  var p = party_(ss, kind)[String(f.code)];
  if (!p) throw new Error('找不到這個' + cfg.who + '，請按「重新讀取」後再試');
  var ratio = Number(f.ratio);
  if (!isFinite(ratio) || ratio < 0 || ratio > 100) throw new Error('成數請填 0–100');
  var inc = String(f.inc) === '否' ? '否' : '是';
  var lag = /^次二?月底$/.test(String(f.lag)) ? String(f.lag) : (f.lag === '' || f.lag == null ? 0 : Number(f.lag));
  if (typeof lag === 'number' && (!isFinite(lag) || lag < 0 || lag > 365 || lag !== Math.round(lag))) throw new Error('延後天數請填 0–365 的整數');
  if (sh.getMaxColumns() < 5) sh.insertColumnsAfter(sh.getMaxColumns(), 5 - sh.getMaxColumns());
  if (!String(sh.getRange(1, 5).getValue()).trim()) sh.getRange(1, 5).setValue(kind === 'ar' ? '兌現延後天數' : '付款延後天數');
  sh.getRange(p.row, 3, 1, 3).setValues([[Math.round(ratio * 100) / 100, inc, lag || '']]);
  if (p.isNew) { ensureNewCol_(ss, kind); sh.getRange(p.row, NEW_COL).setValue(''); } // 儲存過就算確認過
  log_(ss, cfg.party, '修改', p.name + '：成數 ' + ratio + '%，列入預估 ' + inc + '，延後 ' + (typeof lag === 'number' ? lag + ' 天' : lag));
}
/** 確定金額／改期：f = { kind, code, cur, due, amount, date }；兩個都清空＝取消調整 */
function saveAdj_(ss, f, tz) {
  var kind = f.kind === 'ap' ? 'ap' : 'ar', code = String(f.code || ''), cur = String(f.cur || ''), due = String(f.due || '');
  if (!code || !/^\d{4}-\d{2}-\d{2}$/.test(due)) throw new Error('資料不完整，請按「重新讀取」後再試');
  var amount = f.amount === '' || f.amount == null ? '' : Number(f.amount);
  if (amount !== '' && (!isFinite(amount) || amount < 0)) throw new Error('確定金額必須是不小於 0 的數字');
  var date = String(f.date || '');
  if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(dateOf_(date)))) throw new Error('新的日期格式有誤');
  var sh = ss.getSheetByName(ADJ_SHEET);
  if (!sh) { sh = ss.insertSheet(ADJ_SHEET); sh.getRange(1, 1, 1, 7).setValues([['類別', '代號', '幣別', '原預計日', '確定金額', '新日期', '更新時間']]).setFontWeight('bold'); sh.setFrozenRows(1); }
  var cur0 = adj_(ss, tz).filter(function (a) { return a.kind === kind && a.code === code && a.cur === cur && a.due === due; })[0];
  var label = LEDGER[kind].label;
  if (amount === '' && !date) { if (cur0) sh.deleteRow(cur0.row); }
  else {
    var row = cur0 ? cur0.row : sh.getLastRow() + 1;
    sh.getRange(row, 2, 1, 5).setNumberFormat('@');
    sh.getRange(row, 1, 1, 7).setValues([[label, code, cur, due, amount === '' ? '' : String(amount), date, GS.formatDate(new Date(), 'yyyy/MM/dd HH:mm')]]);
  }
  log_(ss, ADJ_SHEET, '修改', label + ' ' + code + ' ' + cur + ' ' + due + '：確定金額 ' + (amount === '' ? '（無）' : amount) + '，新日期 ' + (date || '（無）'));
}

/** 網頁呼叫：儲存某一天的差異備註（同一天覆寫；備註清空則刪除該列） */
function saveNote(date, note, diff, companyKey) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new Error('日期格式錯誤');
  note = String(note || '').trim().slice(0, 500);
  var ss = open_(companyKey), tz = ss.getSpreadsheetTimeZone();
  var sh = ss.getSheetByName(CONFIG.notes);
  if (!sh) {
    sh = ss.insertSheet(CONFIG.notes);
    sh.getRange(1, 1, 1, 4).setValues([['日期', '差異', '備註', '更新時間']]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  var last = sh.getLastRow(), rowIdx = -1;
  if (last >= 2) {
    var ds = sh.getRange(2, 1, last - 1, 1).getValues();
    for (var i = 0; i < ds.length; i++) {
      var v = ds[i][0];
      var d = isDate_(v) ? GS.formatDate(v, 'yyyy-MM-dd') : String(v).replace(/\//g, '-');
      if (d === date) { rowIdx = i + 2; break; }
    }
  }
  if (!note) { if (rowIdx > 0) sh.deleteRow(rowIdx); return { date: date, note: '' }; }
  var p = date.split('-');
  var values = [[new Date(+p[0], +p[1] - 1, +p[2]), typeof diff === 'number' ? Math.round(diff) : '', note, new Date()]];
  if (rowIdx > 0) sh.getRange(rowIdx, 1, 1, 4).setValues(values);
  else sh.getRange(sh.getLastRow() + 1, 1, 1, 4).setValues(values);
  sh.getRange(2, 1, Math.max(1, sh.getLastRow() - 1), 1).setNumberFormat('yyyy/mm/dd');
  sh.getRange(2, 2, Math.max(1, sh.getLastRow() - 1), 1).setNumberFormat('#,##0');
  sh.getRange(2, 4, Math.max(1, sh.getLastRow() - 1), 1).setNumberFormat('yyyy/mm/dd hh:mm');
  return { date: date, note: note };
}

// ====================================================================
// 網頁輸入：其他收支、融資、經常性收支、應收預估、客戶／廠商設定、設定
// 試算表仍是資料庫；網頁與試算表兩邊都可以改
// ====================================================================

var EDIT = {
  other:     { sheet: '其他收支',   cols: 6,  sig: [0, 1, 2, 3, 4, 5] },
  recurring: { sheet: '經常性收支', cols: 10, sig: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] },
  credit:    { sheet: '融資額度',   cols: 10, sig: [0, 1, 2, 3, 4, 5, 6, 9] }, // J 欄：這筆動用的利率 %（額度列的 J 欄是銀行目前利率）
  term:      { sheet: '中長期借款', cols: 9,  sig: [0, 1, 2, 3, 4, 5, 6, 7, 8] },
  arEst:     { sheet: '應收預估',   cols: 6,  sig: [0, 1, 2, 3, 4, 5] }
};
var AREST_HEAD = ['客戶代號', '客戶名稱', '銷貨月份', '預估發票金額', '收款方式', '預計收款日'];
var TERM_HEAD = ['名稱', '基準日', '剩餘本金', '年利率(%)', '還款方式', '每月還款日', '到期日', '列入預估', '備註'];
var LOG_SHEET = '異動紀錄';
var FREQS = ['每月', '單數月', '雙數月', '每季', '每年', '每週'];
var SETTING_KEYS = {
  threshold:   { name: '警示水位',     note: '可用餘額低於此金額標紅' },
  weekStart:   { name: '每週起始',     note: '週一 或 週日' },
  arDelayDays: { name: '應收延遲天數', note: '情境預設值：預估應收延後收款天數' },
  usdRate:     { name: '美金匯率',     note: '美金部位換算台幣用；可填數字或 =GOOGLEFINANCE("CURRENCY:USDTWD")' }
};

function isoOf_(v, tz) {
  if (v === '' || v == null) return null;
  if (Object.prototype.toString.call(v) === '[object Date]') return isNaN(v) ? null : GS.formatDate(v, 'yyyy-MM-dd');
  var m = String(v).trim().match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
  return m ? m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2) : null;
}
function numOf_(v) {
  if (typeof v === 'number') return v;
  if (v === '' || v == null) return 0;
  var s = String(v).replace(/[$,\s]/g, ''), neg = /^\(.*\)$/.test(s), n = parseFloat(s.replace(/[()]/g, ''));
  return isNaN(n) ? 0 : (neg ? -n : n);
}
/** 規則必須與 Engine 的 lagDate 一致 */
function lagDate_(iso, lag) {
  if (!lag) return iso;
  var k = lag === '次月底' ? 1 : lag === '次二月底' ? 2 : 0;
  if (k) { var y = +iso.slice(0, 4), m = +iso.slice(5, 7) + k; while (m > 12) { m -= 12; y++; } return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); }
  return +lag > 0 ? addDays_(iso, +lag) : iso;
}
function addDays_(iso, n) { var p = iso.split('-'), d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + n)); return d.toISOString().slice(0, 10); }
function dateOf_(iso) { var p = iso.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }

/** 目前登入者；能不能修改由「試算表的共用權限」決定，沒有編輯權的帳號 Google 會直接拒絕寫入 */
function user_() { return { me: GS.email() }; }
var NO_EDIT = '你的帳號對這份試算表只有檢視權限。要能輸入，請試算表的管理者把你改成「編輯者」';
function canEdit_(ss) { return GS.canEdit(ss.getId()); }

function readRows_(ss, kind) {
  var e = EDIT[kind], vals = sheetVals_(ss, e.sheet, e.cols);
  if (!vals) return [];
  return vals.map(function (r, i) {
    var v = r.slice(); while (v.length < e.cols) v.push('');
    return { row: i + 2, v: v };
  });
}
function sig_(kind, v, tz) {
  return EDIT[kind].sig.map(function (i) {
    var c = v[i];
    return Object.prototype.toString.call(c) === '[object Date]' ? isoOf_(c, tz) : String(c == null ? '' : c).trim();
  }).join('|');
}

/** 網頁呼叫：讀取可在網頁維護的資料（含列號，供修改／刪除時對照） */
function getEditData(companyKey, only) {
  var comp = company_(companyKey), ss = open_(comp.key), tz = ss.getSpreadsheetTimeZone();
  var today = GS.formatDate(new Date(), 'yyyy-MM-dd');
  var recent = GS.formatDate(new Date(Date.now() - 120 * 864e5), 'yyyy-MM-dd');
  function nonBlank(x) { return x.v.some(function (c) { return c !== '' && c != null; }); }
  function dayText(v) {
    if (Object.prototype.toString.call(v) === '[object Date]') return GS.formatDate(v, 'MM/dd');
    return String(v == null ? '' : v).trim();
  }
  var u = user_();
  var out = { company: { key: comp.key, name: comp.name }, canEdit: canEdit_(ss), user: u.me, today: today };

  function want(k) { return !only || only.indexOf(k) >= 0; }
  if (only) out = { partial: true };
  if (want('other')) out.other = readRows_(ss, 'other').filter(nonBlank).map(function (x) {
    return { row: x.row, sig: sig_('other', x.v, tz), date: isoOf_(x.v[0], tz), name: String(x.v[1]), type: String(x.v[2]).trim(),
      amount: Math.abs(numOf_(x.v[3])), cat: String(x.v[4] || '').trim(), expire: isoOf_(x.v[5], tz) || '' };
  }).filter(function (r) { return !r.date || r.date >= recent; });

  if (want('recurring')) out.recurring = readRows_(ss, 'recurring').filter(nonBlank).map(function (x) {
    return { row: x.row, sig: sig_('recurring', x.v, tz), name: String(x.v[0]).trim(), type: String(x.v[1]).trim(), amount: Math.abs(numOf_(x.v[2])),
      start: isoOf_(x.v[3], tz), end: isoOf_(x.v[4], tz), freq: String(x.v[5]).trim(), day: dayText(x.v[6]),
      cat: String(x.v[7] || '').trim(), lag: Math.round(numOf_(x.v[8])) || 0,
      shift: String(x.v[9] || '').trim() === '提前' ? '提前' : '順延' };
  });

  // 銀行額度列上的合約條件（H–L 欄）
  if (want('credit')) { out.bankInfo = {};
  (function () {
    (sheetVals_(ss, CONFIG.credit, 12) || []).forEach(function (r) {
      var bank = String(r[0]).trim();
      if (!bank || numOf_(r[3]) || out.bankInfo[bank]) return;
      function pv(v) { return v === '' || v == null ? '' : numOf_(v); }
      out.bankInfo[bank] = { from: isoOf_(r[7], tz) || '', to: isoOf_(r[8], tz) || '', rate: pv(r[9]), fee: pv(r[10]), cover: pv(r[11]) };
    });
  })();
  out.credit = readRows_(ss, 'credit').filter(nonBlank).map(function (x) {
    return { row: x.row, sig: sig_('credit', x.v, tz), bank: String(x.v[0]).trim(), limit: numOf_(x.v[1]), date: isoOf_(x.v[2], tz),
      amount: Math.abs(numOf_(x.v[3])), maturity: isoOf_(x.v[4], tz), include: String(x.v[5]).trim(), note: String(x.v[6] || '').trim(), rate: x.v[9] === '' || x.v[9] == null ? '' : numOf_(x.v[9]) };
  });

  }
  if (want('arEst')) out.arEst = readRows_(ss, 'arEst').filter(nonBlank).map(function (x) {
    var mv = x.v[2];
    return { row: x.row, sig: sig_('arEst', x.v, tz), code: String(x.v[0]).trim(), name: String(x.v[1]).trim(),
      month: (Object.prototype.toString.call(mv) === '[object Date]' ? GS.formatDate(mv, 'yyyy/MM') : String(mv).trim()).replace('-', '/'),
      amount: Math.abs(numOf_(x.v[3])), mode: String(x.v[4]).trim(), date: isoOf_(x.v[5], tz) || '' };
  });
  if (want('term')) out.term = readRows_(ss, 'term').filter(nonBlank).map(function (x) {
    return { row: x.row, sig: sig_('term', x.v, tz), name: String(x.v[0]).trim(), base: isoOf_(x.v[1], tz), balance: Math.abs(numOf_(x.v[2])), rate: numOf_(x.v[3]),
      method: String(x.v[4]).trim() === '本金平均' ? '本金平均' : '本息平均', day: Math.round(numOf_(x.v[5])) || '', maturity: isoOf_(x.v[6], tz),
      include: String(x.v[7]).trim() === '否' ? '否' : '是', note: String(x.v[8] || '').trim() };
  });

  if (only) return out;
  var s = {};
  (sheetVals_(ss, CONFIG.settings, 2) || []).forEach(function (r) { if (r[0]) s[String(r[0]).trim()] = r[1]; });
  out.settings = {
    threshold: numOf_(s['警示水位']) || 0,
    weekStart: /日/.test(String(s['每週起始'] || '')) ? '週日' : '週一',
    arDelayDays: numOf_(s['應收延遲天數']) || 0,
    usdRate: Math.round((numOf_(s['美金匯率']) || 0) * 1e4) / 1e4
  };
  return out;
}

/** 把網頁送來的欄位檢查後轉成要寫入的一列；有問題就丟出錯誤訊息 */
function buildRow_(kind, f) {
  function text(v, max) { return String(v == null ? '' : v).trim().slice(0, max || 100); }
  function date(v, label, required) {
    var s = text(v);
    if (!s) { if (required) throw new Error('請填寫' + label); return ''; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error(label + '格式有誤');
    var d = dateOf_(s);
    if (isNaN(d) || d.getMonth() + 1 !== +s.slice(5, 7)) throw new Error(label + '不是有效的日期');
    return d;
  }
  function money(v, label, required, allowZero) {
    if (v === '' || v == null) { if (required) throw new Error('請填寫' + label); return ''; }
    var n = Number(v);
    if (!isFinite(n) || n < 0 || (!allowZero && n === 0)) throw new Error(label + '必須是' + (allowZero ? '不小於 0 的數字' : '大於 0 的數字'));
    return Math.round(n);
  }
  function pick(v, list, label) {
    var s = text(v);
    if (list.indexOf(s) < 0) throw new Error(label + '的內容不正確');
    return s;
  }
  if (kind === 'other') {
    var name = text(f.name); if (!name) throw new Error('請填寫項目');
    return [date(f.date, '日期', true), name, pick(f.type, ['收入', '支出'], '收入/支出'), money(f.amount, '金額', true), text(f.cat, 30), date(f.expire, '暫估失效日', false)];
  }
  if (kind === 'recurring') {
    var rn = text(f.name); if (!rn) throw new Error('請填寫項目');
    var freq = pick(f.freq, FREQS, '頻率'), day = text(f.day), m;
    if (freq === '每年') {
      m = day.match(/^(\d{1,2})\s*[\/\-]\s*(\d{1,2})$/);
      if (!m || +m[1] < 1 || +m[1] > 12 || +m[2] < 1 || +m[2] > 31) throw new Error('頻率為每年時，特定日請填「月/日」，例如 05/31');
      day = ('0' + m[1]).slice(-2) + '/' + ('0' + m[2]).slice(-2);
    } else {
      var n = Number(day), max = freq === '每週' ? 7 : 31;
      if (!/^\d{1,2}$/.test(day) || n < 1 || n > max) throw new Error(freq === '每週' ? '頻率為每週時，特定日請填 1–7（1＝週一）' : '特定日請填 1–31（31 代表月底）');
      day = n;
    }
    var start = date(f.start, '起始日', true), end = date(f.end, '截止日', false) || dateOf_('2099-12-31');
    if (end < start) throw new Error('截止日不能早於起始日');
    var lag = Number(f.lag) || 0;
    if (lag < 0 || lag > 5 || lag !== Math.round(lag)) throw new Error('延後營業日請填 0–5');
    return [rn, pick(f.type, ['收入', '支出'], '收入/支出'), money(f.amount, '金額', true, true), start, end, freq, day, text(f.cat, 30), lag || '',
      pick(f.shift || '順延', ['順延', '提前'], '遇假日') === '提前' ? '提前' : ''];
  }
  if (kind === 'arEst') {
    var ec = text(f.code, 30); if (!ec) throw new Error('請選擇客戶');
    var em = /^(\d{4})[\/\-](\d{1,2})$/.exec(text(f.month));
    if (!em || +em[2] < 1 || +em[2] > 12) throw new Error('銷貨月份請填 年/月，例如 2026/12');
    var emode = pick(f.mode, ['一次收', '每週一', '每週二', '每週三', '每週四', '每週五'], '收款方式');
    return [ec, text(f.name, 60), em[1] + '/' + ('0' + em[2]).slice(-2), money(f.amount, '預估發票金額', true), emode, emode === '一次收' ? date(f.date, '預計收款日', true) : ''];
  }
  if (kind === 'term') {
    var tn = text(f.name, 40); if (!tn) throw new Error('請填寫名稱（例如：某銀行中期借款）');
    var tb = date(f.base, '基準日', true), tm = date(f.maturity, '到期日', true);
    if (tm <= tb) throw new Error('到期日必須晚於基準日');
    var rate = Number(f.rate);
    if (f.rate === '' || f.rate == null || !isFinite(rate) || rate < 0 || rate > 30) throw new Error('年利率請填 0–30，例如 2.35');
    var td = Number(f.day);
    if (!/^\d{1,2}$/.test(String(f.day).trim()) || td < 1 || td > 31) throw new Error('每月還款日請填 1–31（31 代表月底）');
    return [tn, tb, money(f.balance, '剩餘本金', true), rate, pick(f.method, ['本息平均', '本金平均'], '還款方式'), td, tm, pick(f.include || '是', ['是', '否'], '列入預估'), text(f.note, 100)];
  }
  if (kind === 'credit') {
    var bank = text(f.bank, 30); if (!bank) throw new Error('請填寫銀行');
    var amount = money(f.amount, '動用金額', false), limit = money(f.limit, '額度', false, true);
    var d0 = date(f.date, '動用日', false), d1 = date(f.maturity, '到期日', false);
    if (!amount && (d0 || d1)) throw new Error('有填動用日或到期日時，請填寫動用金額');
    if (amount && !d1) throw new Error('有動用金額時，請填寫到期日');
    if (d0 && d1 && d1 < d0) throw new Error('到期日不能早於動用日');
    if (!amount && !limit) throw new Error('請填寫額度或動用金額');
    var crate = f.rate === '' || f.rate == null ? '' : Number(f.rate);
    if (crate !== '' && (!isFinite(crate) || crate < 0 || crate > 30)) throw new Error('利率請填 0–30，例如 2.35');
    return [bank, limit === '' ? '' : limit, d0, amount, d1, amount ? pick(f.include, ['是', '否', '續借'], '列入預估') : '', text(f.note, 100), '', '', crate];
  }
  throw new Error('不支援的資料類別');
}

function log_(ss, sheetName, action, textValue) {
  try {
    var sh = ss.getSheetByName(LOG_SHEET);
    if (!sh) {
      sh = ss.insertSheet(LOG_SHEET);
      sh.getRange(1, 1, 1, 5).setValues([['時間', '使用者', '分頁', '動作', '內容']]).setFontWeight('bold');
      sh.setFrozenRows(1);
    }
    sh.appendRow([new Date(), user_().me, sheetName, action, textValue]);
  } catch (e) {}
}
function show_(values, tz) {
  return values.map(function (c) {
    return Object.prototype.toString.call(c) === '[object Date]' ? GS.formatDate(c, 'yyyy/MM/dd') : String(c);
  }).join('｜');
}
/** 儲存後回傳給網頁的最新資料 */
// 各種儲存只需要重讀哪些區塊（d＝預估用的資料，e＝資料維護清單）；沒列在這裡的就整份重讀
var PART_ = { other: { d: ['other'], e: ['other'] }, recurring: { d: ['recurring'], e: ['recurring'] }, credit: { d: ['credit'], e: ['credit'] }, bank: { d: ['credit'], e: ['credit'] },
bankDel: { d: ['credit'], e: ['credit'] }, term: { d: ['term'], e: ['term'] }, arEst: { d: ['arEst'], e: ['arEst'] }, party: { d: ['ledger'], e: [] }, adj: { d: ['ledger'], e: [] } };
function result_(key, kind) {
  MEM_ = {};
  var secs = kind && PART_[kind];
  return secs ? { part: true, data: getData(null, key, secs.d), edit: secs.e.length ? getEditData(key, secs.e) : { partial: true } }
    : { data: getData(null, key), edit: getEditData(key) };
}
function done_(ss, kind, key) { return result_(key, kind); }

/**
 * 網頁呼叫：新增（row 為空）或修改一列。
 * sig 是讀取時那一列的內容指紋：若試算表同時被別人改過，會拒絕寫入並請使用者重新讀取。
 */
function saveRow(companyKey, kind, row, sig, f) {
  var comp = company_(companyKey), ss = open_(comp.key), tz = ss.getSpreadsheetTimeZone();
  if (!canEdit_(ss)) throw new Error(NO_EDIT);
  f = f || {};
  if (kind === 'settings') { saveSettings_(ss, f); return done_(ss, kind, comp.key); }
  if (kind === 'party') { saveParty_(ss, f); return done_(ss, kind, comp.key); }
  if (kind === 'bank') { saveBank_(ss, f); return done_(ss, kind, comp.key); }
  if (kind === 'bankDel') { deleteBank_(ss, f); return done_(ss, kind, comp.key); }
  if (kind === 'adj') { saveAdj_(ss, f, tz); return done_(ss, kind, comp.key); }
  var e = EDIT[kind];
  if (!e) throw new Error('不支援的資料類別');
  var sh = ss.getSheetByName(e.sheet);
  if (!sh && kind === 'arEst') { sh = ss.insertSheet(e.sheet); sh.getRange(1, 1, 1, 6).setValues([AREST_HEAD]).setFontWeight('bold'); sh.setFrozenRows(1); }
  if (!sh && kind === 'term') { sh = ss.insertSheet(e.sheet); sh.getRange(1, 1, 1, 9).setValues([TERM_HEAD]).setFontWeight('bold'); sh.setFrozenRows(1); }
  if (!sh) throw new Error('找不到分頁「' + e.sheet + '」');
  if (sh.getMaxColumns() < e.cols) sh.insertColumnsAfter(sh.getMaxColumns(), e.cols - sh.getMaxColumns());
  row = row ? Number(row) : 0;
  if (row) {
    if (row < 2 || row > sh.getLastRow()) throw new Error('找不到這一列，請按「重新讀取」後再試');
    var cur = sh.getRange(row, 1, 1, e.cols).getValues()[0];
    if (sig_(kind, cur, tz) !== sig) throw new Error('這一列在試算表裡已經被修改過，請按「重新讀取」後再試');
  }

  var values = buildRow_(kind, f);
  if (kind === 'credit') { if (row) ensureBankLimit_(sh, String(cur[0]).trim()); ensureBankLimit_(sh, values[0]); }
  // 先把要讀的讀完（標題列一次讀），再一口氣寫入：讀寫交錯會讓試算表每次都重新同步，很慢
  var head = sh.getRange(1, 1, 1, e.cols).getValues()[0].map(function (x) { return String(x).trim(); });
  var target = row, lastRow = sh.getLastRow(), maxRows = sh.getMaxRows();
  if (kind === 'other' && !head[5]) sh.getRange(1, 6).setValue('暫估失效日');
  if (kind === 'recurring') {
    if (!head[8]) sh.getRange(1, 9).setValue('延後營業日');
    if (!head[9]) sh.getRange(1, 10).setValue('遇假日');
  }
  if (kind === 'credit' && !head[9]) sh.getRange(1, 8, 1, 5).setValues([['契約起日', '契約迄日', '目前利率(%)', '信保費率(%)', '信保成數(%)']]);
  if (kind === 'arEst' && !head[5]) sh.getRange(1, 6).setValue('預計收款日');
  if (!target) {
    target = lastRow + 1;
    if (target > maxRows) sh.insertRowsAfter(maxRows, 1);
    if (target > 2) sh.getRange(target - 1, 1, 1, e.cols).copyFormatTo(sh.getRange(target, 1, 1, e.cols));
  }
  if (kind === 'recurring') sh.getRange(target, 7).setNumberFormat(typeof values[6] === 'string' ? '@' : '0');
  if (kind === 'credit') sh.getRange(target, 10).setNumberFormat('0.####');
  if (kind === 'arEst') { sh.getRange(target, 1, 1, 3).setNumberFormat('@'); sh.getRange(target, 4).setNumberFormat('#,##0'); sh.getRange(target, 6).setNumberFormat('yyyy/mm/dd'); }
  if (kind === 'term') { sh.getRange(target, 2).setNumberFormat('yyyy/mm/dd'); sh.getRange(target, 7).setNumberFormat('yyyy/mm/dd'); sh.getRange(target, 3).setNumberFormat('#,##0'); sh.getRange(target, 4).setNumberFormat('0.###'); }
  sh.getRange(target, 1, 1, e.cols).setValues([values]);
  log_(ss, e.sheet, row ? '修改' : '新增', '第 ' + target + ' 列：' + show_(values, tz));
  return done_(ss, kind, comp.key);
}

/** 網頁呼叫：刪除一列（其他收支、經常性收支、融資額度） */
function deleteRow(companyKey, kind, row, sig) {
  var comp = company_(companyKey), ss = open_(comp.key), tz = ss.getSpreadsheetTimeZone();
  if (!canEdit_(ss)) throw new Error(NO_EDIT);
  if (['other', 'recurring', 'credit', 'term', 'arEst'].indexOf(kind) < 0) throw new Error('這類資料不能在網頁刪除');
  var e = EDIT[kind], sh = ss.getSheetByName(e.sheet);
  row = Number(row);
  if (!sh || !(row >= 2) || row > sh.getLastRow()) throw new Error('找不到這一列，請按「重新讀取」後再試');
  var n = Math.min(e.cols, sh.getMaxColumns()), cur = sh.getRange(row, 1, 1, n).getValues()[0];
  while (cur.length < e.cols) cur.push('');
  if (sig_(kind, cur, tz) !== sig) throw new Error('這一列在試算表裡已經被修改過，請按「重新讀取」後再試');
  if (kind === 'credit') ensureBankLimit_(sh, String(cur[0]).trim());
  sh.deleteRow(row);
  log_(ss, e.sheet, '刪除', '原第 ' + row + ' 列：' + show_(cur, tz));
  return done_(ss, kind, comp.key);
}

function saveSettings_(ss, f) {
  var v = {};
  v.threshold = Number(f.threshold);
  if (!isFinite(v.threshold) || v.threshold < 0) throw new Error('警示水位必須是不小於 0 的數字');
  v.threshold = Math.round(v.threshold);
  v.weekStart = String(f.weekStart) === '週日' ? '週日' : '週一';
  v.arDelayDays = Number(f.arDelayDays);
  if ([0, 15, 30, 60].indexOf(v.arDelayDays) < 0) throw new Error('應收延遲天數請選 0、15、30 或 60');
  var sh = ss.getSheetByName(CONFIG.settings);
  if (!sh) throw new Error('找不到分頁「' + CONFIG.settings + '」');
  var last = sh.getLastRow(), names = last ? sh.getRange(1, 1, last, 1).getValues().map(function (r) { return String(r[0]).trim(); }) : [];
  // 美金匯率：有填才寫；儲存格是公式（例如 GOOGLEFINANCE）時不覆蓋
  var ur = Number(f.usdRate), writeUsd = false;
  if (f.usdRate !== '' && f.usdRate != null) {
    if (!isFinite(ur) || ur <= 0 || ur > 1000) throw new Error('美金匯率請填合理的數字，例如 32.5');
    var ui = names.indexOf(SETTING_KEYS.usdRate.name), hasFormula = false;
    try { hasFormula = ui >= 0 && !!sh.getRange(ui + 1, 2).getFormula(); } catch (e) {}
    writeUsd = !hasFormula; v.usdRate = ur;
  }
  Object.keys(SETTING_KEYS).forEach(function (k) {
    if (k === 'usdRate' && !writeUsd) return;
    var i = names.indexOf(SETTING_KEYS[k].name);
    if (i >= 0) sh.getRange(i + 1, 2).setValue(v[k]);
    else { sh.appendRow([SETTING_KEYS[k].name, v[k], SETTING_KEYS[k].note]); names.push(SETTING_KEYS[k].name); }
  });
  log_(ss, CONFIG.settings, '修改', '警示水位 ' + v.threshold + '｜每週起始 ' + v.weekStart + '｜應收延遲 ' + v.arDelayDays);
}

// ---------- 給 sheets.js 呼叫的入口 ----------
function entry_(fn) { return function () { MEM_ = {}; return fn.apply(null, arguments); }; }
window.SERVER = {
  company: company_, ALL_SHEETS: ALL_SHEETS, KIND_SHEETS: KIND_SHEETS, IMPORT_SHEETS: IMPORT_SHEETS,
  getData: entry_(getData), getEditData: entry_(getEditData), saveRow: entry_(saveRow), deleteRow: entry_(deleteRow), importLedger: entry_(importLedger), saveNote: entry_(saveNote)
};
})();
