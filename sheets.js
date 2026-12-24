/**
 * 登入 ＋ 試算表讀寫。
 *  - 用「目前登入者自己的 Google 帳號」直接讀寫試算表，沒有中間的伺服器。
 *  - server.js 裡的存檔規則照原本的寫法操作「記憶體裡的試算表」，全部通過後，
 *    這裡再把所有變更合成一次送出：要嘛全部寫入，要嘛全部不寫，不會只寫一半。
 */
(function () {
  'use strict';
  var CFG = window.CASHFLOW_CONFIG || {};
  var API = 'https://sheets.googleapis.com/v4/spreadsheets/';
  var SCOPES = 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/userinfo.email';
  var $ = function (id) { return document.getElementById(id); };

  // ==================================================================
  // 登入
  // ==================================================================
  var tok = null, waiting = null, KEY = 'cf.auth';
  try { tok = JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch (e) {}
  function alive() { return !!(tok && tok.t && tok.exp > Date.now() + 60000); }
  function keep() { try { sessionStorage.setItem(KEY, JSON.stringify(tok)); } catch (e) {} }
  function configured() { return /^[\w-]+\.apps\.googleusercontent\.com$/.test(CFG.CLIENT_ID || ''); }

  function gate(show, msg) {
    if (show && msg && alive()) show = false; // 換帳號時取消：原本的登入還有效，回到網頁
    var d = $('login');
    if (!show) { if (d.open) d.close(); return; }
    if (!d.open) d.showModal(); // 用對話框，才能蓋在正在填的表單上面
    $('loginTitle').textContent = tok && tok.email ? '登入時間到了，請再按一次' : '現金流預估';
    $('loginMsg').textContent = msg || (tok && tok.email ? '還沒存完的資料會在登入後自動繼續。' : '請用公司的 Google 帳號登入。');
    $('loginBtn').hidden = !configured();
    if (!configured()) $('loginMsg').textContent = '還沒設定登入：請把 Google Cloud 的「用戶端 ID」貼到 config.js 的 CLIENT_ID。';
    else $('loginBtn').focus();
  }
  /** 取得可用的登入憑證；沒有或過期時顯示登入畫面，等使用者按完才繼續 */
  function token() {
    if (alive()) return Promise.resolve(tok.t);
    if (!waiting) {
      waiting = {};
      waiting.p = new Promise(function (ok) { waiting.ok = ok; });
      gate(true);
    }
    return waiting.p;
  }
  function signIn(pick) {
    if (!(window.google && google.accounts && google.accounts.oauth2)) { gate(true, 'Google 登入元件還沒載入，請確認網路後重新整理網頁。'); return; }
    var opt = {
      client_id: CFG.CLIENT_ID, scope: SCOPES,
      prompt: pick || !(tok && tok.email) ? 'select_account' : '',
      callback: function (r) {
        if (r.error || !r.access_token) { gate(true, r.error === 'access_denied' ? '你按了取消，或這個帳號不允許登入。請改用公司的 Google 帳號。' : '登入沒有完成（' + (r.error || '沒有取得憑證') + '），請再試一次。'); return; }
        if (!google.accounts.oauth2.hasGrantedAllScopes(r, 'https://www.googleapis.com/auth/spreadsheets')) { gate(true, '登入時需要勾選「查看、編輯試算表」，否則讀不到資料。請再按一次並勾選。'); return; }
        var was = tok && tok.email;
        tok = { t: r.access_token, exp: Date.now() + (+r.expires_in || 3600) * 1000, email: was || '' };
        call('https://www.googleapis.com/oauth2/v3/userinfo').then(function (u) { tok.email = u.email || ''; }, function () {}).then(function () {
          keep(); who();
          if (was && was !== tok.email) { location.reload(); return; } // 換了帳號：權限可能不同，整頁重來
          gate(false);
          var w = waiting; waiting = null; if (w) w.ok(tok.t);
        });
      },
      error_callback: function (e) {
        gate(true, e && e.type === 'popup_failed_to_open' ? '瀏覽器擋掉了登入視窗，請允許這個網站開啟彈出式視窗後再按一次。' : '登入視窗被關掉了，請再按一次。');
      }
    };
    if (CFG.DOMAIN) opt.hd = CFG.DOMAIN;
    if (!pick && tok && tok.email) opt.login_hint = tok.email;
    google.accounts.oauth2.initTokenClient(opt).requestAccessToken();
  }
  function who() { var b = $('who'); if (b) { b.textContent = tok && tok.email ? tok.email : ''; } }

  // ==================================================================
  // 呼叫 Google
  // ==================================================================
  function Fail(msg, info) { var e = new Error(msg); for (var k in info || {}) e[k] = info[k]; return e; }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function call(url, body, n) {
    n = n || 0;
    return token().then(function (t) {
      return fetch(url, { method: body ? 'POST' : 'GET', headers: body ? { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' } : { Authorization: 'Bearer ' + t }, body: body ? JSON.stringify(body) : undefined })
        .catch(function () { throw Fail(body ? '連線中斷，不確定這筆有沒有寫進去。請先按「取消」，再按右上角「重新讀取」看有沒有出現，沒有才重存' : '網路連線有問題，請確認網路後再試一次', { net: true }); });
    }).then(function (r) {
      if (r.ok) return r.json();
      return r.json().catch(function () { return {}; }).then(function (j) {
        var er = j.error || {}, m = String(er.message || ''), reason = JSON.stringify(er.details || '');
        if (r.status === 401 && n < 2) { if (tok) tok.exp = 0; return call(url, body, n + 1); }
        // 太頻繁：Google 沒有處理這次請求，等一下再送是安全的
        if (r.status === 429 && n < 5) return wait(1000 * Math.pow(2, n)).then(function () { return call(url, body, n + 1); });
        if (r.status >= 500 && !body && n < 3) return wait(800 * (n + 1)).then(function () { return call(url, body, n + 1); });
        if (r.status === 403 && /SERVICE_DISABLED|has not been used|is disabled/.test(m + reason)) throw Fail('Google Cloud 專案還沒有啟用「Google Sheets API」，請先到 Google Cloud 啟用', { code: 403, setup: true });
        if (r.status === 403 && /SCOPE_INSUFFICIENT|insufficient authentication scopes/i.test(m + reason)) { if (tok) tok.exp = 0; throw Fail('登入時沒有勾選試算表的權限，請重新登入並勾選', { code: 403, setup: true }); }
        if (r.status >= 500) throw Fail(body ? 'Google 暫時沒有回應，不確定這筆有沒有寫進去。請先按「取消」，再按右上角「重新讀取」看有沒有出現，沒有才重存' : 'Google 暫時沒有回應，請稍後再試', { code: r.status });
        throw Fail(r.status === 429 ? 'Google 說讀寫太頻繁，請等一分鐘再試' : m || ('Google 回應錯誤 ' + r.status), { code: r.status });
      });
    });
  }

  // ==================================================================
  // 記憶體裡的試算表（讀寫的寫法和原本的後端相同）
  // ==================================================================
  var EPOCH = Date.UTC(1899, 11, 30), COLS = 12;
  function isDate(v) { return Object.prototype.toString.call(v) === '[object Date]'; }
  function toDate(serial) { var u = new Date(EPOCH + Math.round(serial * 86400) * 1000); return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate(), u.getUTCHours(), u.getUTCMinutes(), u.getUTCSeconds()); }
  function toSerial(d) { return (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()) - EPOCH) / 864e5; }
  function colName(n) { var s = ''; while (n > 0) { s = String.fromCharCode(65 + (n - 1) % 26) + s; n = Math.floor((n - 1) / 26); } return s; }
  function blank(v) { return v === '' || v == null; }
  function cell(v) {
    if (blank(v)) return {};
    if (isDate(v)) return { userEnteredValue: { numberValue: toSerial(v) } };
    if (typeof v === 'number') return { userEnteredValue: { numberValue: v } };
    if (typeof v === 'boolean') return { userEnteredValue: { boolValue: v } };
    return { userEnteredValue: { stringValue: String(v) } };
  }
  function dateFormat(v) { var t = v.getHours() || v.getMinutes() || v.getSeconds(); return { type: t ? 'DATE_TIME' : 'DATE', pattern: t ? 'yyyy/mm/dd hh:mm' : 'yyyy/mm/dd' }; }
  function numFormat(p) { return p === '@' ? { type: 'TEXT', pattern: '@' } : { type: /[yd]/.test(p) ? (/h/.test(p) ? 'DATE_TIME' : 'DATE') : 'NUMBER', pattern: p }; }

  function NeedSheet(name) { this.needSheet = name; this.message = '需要讀取「' + name + '」'; }

  function Sheet(book, p) {
    this.book = book; this.id = p.sheetId; this.name = p.title;
    this.maxR = p.gridProperties.rowCount; this.maxC = p.gridProperties.columnCount;
    this.rows = null; this.formulas = null; // rows＝null 代表內容還沒讀
  }
  Sheet.prototype = {
    data: function () { if (!this.rows) throw new NeedSheet(this.name); return this.rows; },
    log: function (req) { this.book.journal.push(req); this.book.dirty[this.name] = 1; },
    grid: function (r, c, nr, nc) { return { sheetId: this.id, startRowIndex: r - 1, endRowIndex: r - 1 + nr, startColumnIndex: c - 1, endColumnIndex: c - 1 + nc }; },
    getLastRow: function () { var d = this.data(); for (var i = d.length; i > 0; i--) if (d[i - 1] && d[i - 1].some(function (v) { return !blank(v); })) return i; return 0; },
    getMaxRows: function () { return this.maxR; },
    getMaxColumns: function () { return this.maxC; },
    getRange: function (r, c, nr, nc) { return new Range(this, r, c, nr || 1, nc || 1); },
    appendRow: function (v) {
      this.log({ appendCells: { sheetId: this.id, rows: [{ values: v.map(function (x) { var o = cell(x); if (isDate(x)) o.userEnteredFormat = { numberFormat: dateFormat(x) }; return o; }) }], fields: 'userEnteredValue,userEnteredFormat.numberFormat' } });
      if (this.rows) { var at = this.getLastRow(); this.rows[at] = v.slice(); }
      return this;
    },
    deleteRow: function (r) {
      this.data().splice(r - 1, 1); this.maxR--;
      this.log({ deleteDimension: { range: { sheetId: this.id, dimension: 'ROWS', startIndex: r - 1, endIndex: r } } });
    },
    insertRowsAfter: function (after, n) { this.grow('ROWS', after, n); },
    insertColumnsAfter: function (after, n) { this.grow('COLUMNS', after, n); },
    grow: function (dim, after, n) {
      var max = dim === 'ROWS' ? 'maxR' : 'maxC';
      if (after !== this[max]) throw new Error('只支援在最後面增加列或欄');
      this[max] += n; this.log({ appendDimension: { sheetId: this.id, dimension: dim, length: n } });
    },
    clearContents: function () { this.rows = []; this.log({ updateCells: { range: { sheetId: this.id }, fields: 'userEnteredValue' } }); return this; },
    setFrozenRows: function (n) { this.log({ updateSheetProperties: { properties: { sheetId: this.id, gridProperties: { frozenRowCount: n } }, fields: 'gridProperties.frozenRowCount' } }); }
  };
  function Range(sh, r, c, nr, nc) { this.sh = sh; this.r = r; this.c = c; this.nr = nr; this.nc = nc; }
  Range.prototype = {
    getValues: function () {
      var d = this.sh.data(), out = [];
      for (var i = 0; i < this.nr; i++) { var row = d[this.r - 1 + i] || [], o = []; for (var j = 0; j < this.nc; j++) { var v = row[this.c - 1 + j]; o.push(v == null ? '' : v); } out.push(o); }
      return out;
    },
    getValue: function () { return this.getValues()[0][0]; },
    getFormula: function () { var f = this.sh.formulas; if (!f) return ''; var v = (f[this.r - 1] || [])[this.c - 1]; return typeof v === 'string' && v.charAt(0) === '=' ? v : ''; },
    setValue: function (v) { return this.setValues([[v]]); },
    setValues: function (vals) {
      var sh = this.sh, d = sh.data(), me = this;
      vals.forEach(function (row, i) { var t = d[me.r - 1 + i] || (d[me.r - 1 + i] = []); row.forEach(function (v, j) { t[me.c - 1 + j] = v == null ? '' : v; }); });
      for (var k = 0; k < d.length; k++) if (!d[k]) d[k] = [];
      sh.log({ updateCells: { range: sh.grid(me.r, me.c, me.nr, me.nc), rows: vals.map(function (row) { return { values: row.map(cell) }; }), fields: 'userEnteredValue' } });
      vals.forEach(function (row, i) { row.forEach(function (v, j) { if (isDate(v)) sh.log({ repeatCell: { range: sh.grid(me.r + i, me.c + j, 1, 1), cell: { userEnteredFormat: { numberFormat: dateFormat(v) } }, fields: 'userEnteredFormat.numberFormat' } }); }); });
      return this;
    },
    setNumberFormat: function (p) { this.sh.log({ repeatCell: { range: this.sh.grid(this.r, this.c, this.nr, this.nc), cell: { userEnteredFormat: { numberFormat: numFormat(p) } }, fields: 'userEnteredFormat.numberFormat' } }); return this; },
    setFontWeight: function (w) { this.sh.log({ repeatCell: { range: this.sh.grid(this.r, this.c, this.nr, this.nc), cell: { userEnteredFormat: { textFormat: { bold: w === 'bold' } } }, fields: 'userEnteredFormat.textFormat.bold' } }); return this; },
    copyFormatTo: function (to) { this.sh.log({ copyPaste: { source: this.sh.grid(this.r, this.c, this.nr, this.nc), destination: to.sh.grid(to.r, to.c, to.nr, to.nc), pasteType: 'PASTE_FORMAT', pasteOrientation: 'NORMAL' } }); }
  };

  function Book(id) { this.id = id; this.sheets = null; this.order = []; this.tz = 'Asia/Taipei'; this.journal = []; this.dirty = {}; this.canEdit = null; }
  Book.prototype = {
    getId: function () { return this.id; },
    getUrl: function () { return 'https://docs.google.com/spreadsheets/d/' + this.id + '/edit'; },
    getSpreadsheetTimeZone: function () { return this.tz; },
    getSheetByName: function (n) { return this.sheets[n] || null; },
    insertSheet: function (n) {
      var id; do { id = 1 + Math.floor(Math.random() * 2e9); } while (this.order.some(function (x) { return x.id === id; }));
      var sh = new Sheet(this, { sheetId: id, title: n, gridProperties: { rowCount: 1000, columnCount: 26 } });
      sh.rows = []; this.sheets[n] = sh; this.order.push(sh);
      sh.log({ addSheet: { properties: { sheetId: id, title: n, gridProperties: { rowCount: 1000, columnCount: 26 } } } });
      return sh;
    },
    /** 分頁清單與大小；已經讀過內容的分頁保留 */
    readMeta: function () {
      var me = this;
      return call(API + me.id + '?fields=' + encodeURIComponent('properties.timeZone,sheets.properties(sheetId,title,gridProperties(rowCount,columnCount))')).then(function (j) {
        var old = me.sheets || {}; me.sheets = {}; me.order = []; me.tz = (j.properties || {}).timeZone || me.tz;
        (j.sheets || []).forEach(function (s) {
          var p = s.properties; if (!p.gridProperties) return;
          var sh = new Sheet(me, p), o = old[p.title];
          if (o && o.id === sh.id) { sh.rows = o.rows; sh.formulas = o.formulas; }
          me.sheets[p.title] = sh; me.order.push(sh);
        });
      });
    },
    /** 讀分頁內容。同一個範圍讀兩種格式：兩邊不同的就是日期（Google 沒有直接告訴我們哪些格子是日期） */
    readValues: function (names, formulas) {
      var me = this, list = names.map(function (n) { return me.sheets[n]; }).filter(Boolean);
      if (!list.length) return Promise.resolve();
      var q = list.map(function (s) { return 'ranges=' + encodeURIComponent("'" + s.name.replace(/'/g, "''") + "'!A1:" + colName(Math.min(COLS, s.maxC)) + s.maxR); }).join('&');
      var base = API + me.id + '/values:batchGet?majorDimension=ROWS&fields=valueRanges.values&' + q + '&valueRenderOption=';
      var jobs = [call(base + 'UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER'), call(base + 'UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING')];
      if (formulas) jobs.push(call(base + 'FORMULA'));
      return Promise.all(jobs).then(function (r) {
        list.forEach(function (s0, i) {
          var s = me.sheets[s0.name] || s0; // 讀取期間分頁清單可能已經更新，要寫進最新的那一份
          var a = ((r[0].valueRanges || [])[i] || {}).values || [], b = ((r[1].valueRanges || [])[i] || {}).values || [];
          s.rows = a.map(function (row, y) { return row.map(function (v, x) { return typeof v === 'number' && typeof (b[y] || [])[x] === 'string' ? toDate(v) : v; }); });
          s.formulas = formulas ? ((r[2].valueRanges || [])[i] || {}).values || [] : null;
        });
      });
    },
    load: function (names, formulas) {
      var me = this;
      if (!me.sheets) return me.readMeta().then(function () { return me.readValues(names, formulas); });
      // 已知分頁清單時，清單和內容同時讀比較快；如果清單剛好變了（分頁被改名），就照新的清單重讀
      return Promise.all([me.readValues(names, formulas), me.readMeta()].map(function (p) { return p.catch(function (e) { return e; }); })).then(function (r) {
        if (r[1] instanceof Error) throw r[1];
        var need = names.filter(function (n) { return me.sheets[n] && !me.sheets[n].rows; });
        if (r[0] instanceof Error) { if (r[0].code !== 400) throw r[0]; need = names; }
        if (need.length) return me.readValues(need, formulas);
      });
    },
    /** 放棄還沒送出的變更：動過的分頁下次重新讀 */
    rollback: function () {
      var me = this; me.journal = [];
      if (Object.keys(me.dirty).length) { me.sheets = null; me.order = []; }
      me.dirty = {};
    },
    flush: function () {
      var me = this, req = me.journal;
      if (!req.length) return Promise.resolve();
      return call(API + me.id + ':batchUpdate?fields=spreadsheetId', { requests: req }).then(function () { me.journal = []; me.dirty = {}; }, function (e) {
        me.rollback();
        if (e.code === 403 && !e.setup) { me.canEdit = false; e.message = '你的帳號（' + (tok && tok.email || '') + '）對這份試算表只有檢視權限，沒有寫入。要能輸入，請試算表的管理者把你改成「編輯者」'; }
        throw e;
      });
    },
    /** 這個帳號能不能寫入：送一個「找不到就不會改任何東西」的取代指令，看 Google 准不准 */
    probe: function () {
      var me = this, sh = me.order[0];
      if (me.canEdit != null || !sh) return Promise.resolve();
      var nope = 'cf-probe-' + Math.random().toString(36).slice(2) + Date.now();
      return call(API + me.id + ':batchUpdate?fields=spreadsheetId', { requests: [{ findReplace: { find: nope, replacement: nope, matchCase: true, matchEntireCell: true, range: sh.grid(1, 1, 1, 1) } }] })
        .then(function () { me.canEdit = true; }, function (e) { if (e.code === 403 && !e.setup) me.canEdit = false; else if (e.code === 400) me.canEdit = true; else throw e; });
    }
  };

  // ==================================================================
  // 對外：server.js 用的小工具，與網頁用的 backend()
  // ==================================================================
  var books = {};
  function book(id) { return books[id] || (books[id] = new Book(id)); }
  function pad(n) { return ('0' + n).slice(-2); }
  window.GS = {
    open: function (id) { return book(id); },
    email: function () { return tok && tok.email || ''; },
    canEdit: function (id) { return book(id).canEdit !== false; },
    formatDate: function (d, p) {
      return p.replace(/yyyy|MM|dd|HH|mm/g, function (k) { return k === 'yyyy' ? d.getFullYear() : k === 'MM' ? pad(d.getMonth() + 1) : k === 'dd' ? pad(d.getDate()) : k === 'HH' ? pad(d.getHours()) : pad(d.getMinutes()); });
    }
  };

  // 每個功能的「公司」參數在第幾個
  var KEYAT = { getData: 1, getEditData: 0, saveRow: 0, deleteRow: 0, importLedger: 0, saveNote: 3 };
  function touches(fn, a) { return fn === 'saveNote' ? ['差異備註'] : fn === 'importLedger' ? window.SERVER.IMPORT_SHEETS : fn === 'saveRow' || fn === 'deleteRow' ? window.SERVER.KIND_SHEETS[a[1]] || [] : null; }
  function exec(fn, a) {
    var S = window.SERVER, comp = S.company(a[KEYAT[fn]]), b = book(comp.id), w = touches(fn, a), t0 = Date.now(), tries = 0, settings = fn === 'saveRow' && a[1] === 'settings';
    function first() {
      if (fn === 'getData' && !a[0]) { b.canEdit = null; return b.load(S.ALL_SHEETS); } // 開網頁、重新讀取：全部重讀，權限也重新確認
      if (!b.sheets) return b.load(S.ALL_SHEETS, false).then(function () { if (settings) return b.load(w, true); });
      if (w) return b.load(w, settings);                                   // 存檔前：先讀這次會動到的分頁，確認沒被別人改過
      return Promise.resolve();
    }
    function run() {
      b.journal = [];
      try { return JSON.parse(JSON.stringify(S[fn].apply(null, a))); }
      catch (e) {
        if (e instanceof NeedSheet && tries++ < 6) { var n = e.needSheet; b.rollback(); return (b.sheets ? b.load([n]) : b.load(S.ALL_SHEETS.concat(w || [], n), settings)).then(run); }
        b.rollback(); throw e;
      }
    }
    return first().then(function () { if (fn === 'getEditData') return b.probe(); }).then(run)
      .then(function (out) { return b.flush().then(function () { if (w && out && typeof out === 'object') out.ms = Date.now() - t0; return out; }); })
      .catch(function (e) {
        if (e.code === 403 && !e.setup && !w) e.message = '你的帳號（' + (tok && tok.email || '') + '）沒有「' + comp.name + '」試算表的權限。請試算表的管理者把檔案共用給你，或換成有權限的帳號登入';
        else if (e.code === 404) e.message = '找不到「' + comp.name + '」的試算表，請確認 config.js 裡的試算表 ID';
        throw e;
      });
  }
  // 一次只做一件事，避免前一筆還沒寫完就讀到舊資料
  var chain = Promise.resolve();
  window.backend = function (fn, args, ok, bad) {
    var p = chain.then(function () { return exec(fn, args); });
    chain = p.catch(function () {});
    p.then(ok, function (e) { bad({ message: String(e && e.message || e) }); });
  };

  window.switchAccount = function () { signIn(true); };
  document.addEventListener('DOMContentLoaded', function () {
    $('login').addEventListener('cancel', function (e) { e.preventDefault(); });
    $('loginBtn').addEventListener('click', function () { signIn(false); });
    $('switchAcct').addEventListener('click', window.switchAccount);
    who();
  });
})();
