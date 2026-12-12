/* หน้าจอที่ 1: คิวงานส่งออก (Master-Detail Split View) */
(function () {
  'use strict';
  var $ = UI.$, $$ = UI.$$, esc = UI.esc;

  var st = { all: [], noPmr: false, range: { from: UI.todayStr(), to: UI.todayStr() }, tpl: 'PMR', structOpen: false, syncing: false, timer: null, status: 'ALL', visitType: 'ALL', group: '', right: '', q: '', mine: false, rows: [], summary: null, selected: null, checked: new Set() };

  App.register('queue', {
    render: function (root, arg) {
      var canExport = App.can('CLAIM,ADMIN');
      if (arg && arg.status) st.status = arg.status;
      root.innerHTML =
        '<div class="page-h"><h2>📋 คิวงานส่งออก</h2><span class="soft small">ดึงข้อมูลจาก HOSxP อัตโนมัติ → ตรวจสอบ → เติมเฉพาะจุดที่ขาด → ส่งออก</span></div>' +
        '<div class="toolbar">' +
          '<div class="row">' +
            '<label class="inl">ตั้งแต่ <input type="date" class="input input-sm" id="qFrom" value="' + st.range.from + '"></label>' +
            '<label class="inl">ถึง <input type="date" class="input input-sm" id="qTo" value="' + st.range.to + '"></label>' +
            '<select class="input input-sm" id="qType" style="width:auto"><option value="ALL">ทุกประเภท</option><option value="OPD">OPD</option><option value="IPD">IPD</option><option value="HOME_VISIT">เยี่ยมบ้าน/ชุมชน</option></select>' +
            '<span class="grow"></span>' +
            '<span id="syncState" class="small soft row" style="gap:6px"></span>' +
            (canExport ? '<button class="btn btn-primary btn-lg" id="btnExport">⬆ ส่งออก (<span id="nExport">0</span> เคส)</button>' : '') +
          '</div>' +
          '<div class="row">' +
            '<div class="pills" id="pills"></div><span class="grow"></span>' +
            '<input class="input input-sm" id="qSearch" placeholder="🔍 HN / AN / เลข 13 หลัก / ชื่อ-สกุล" style="width:240px" value="' + esc(st.q) + '">' +
            '<select class="input input-sm" id="qGroup" style="width:auto"><option value="">ทุกกลุ่มเป้าหมาย</option>' +
              (App.sys.sys.targetGroups || []).map(function (g) { return '<option value="' + esc(g.key) + '">' + esc(g.label) + '</option>'; }).join('') + '<option value="GENERAL">ทั่วไป</option></select>' +
            '<select class="input input-sm" id="qRight" style="width:auto"><option value="">ทุกสิทธิ</option><option>UCS</option><option>OFC</option><option>SSS</option><option>LGO</option><option>NHS</option></select>' +
            (App.user.doctorCode ? '<label class="inl"><input type="checkbox" id="qMine"> เคสของฉัน</label>' : '') +
          '</div>' +
        '</div>' +
        '<div class="card" id="struct" style="margin-bottom:12px"></div>' +
        '<div class="split' + (st.selected ? '' : ' nosel') + '" id="qSplit">' +
          '<div class="card list"><div class="tbl-wrap"><table class="tbl" id="qTbl"><thead><tr>' +
            '<th style="width:30px"><input type="checkbox" id="chkAll" title="เลือกทั้งหมดที่ส่งได้"></th><th></th><th>สถานะ</th>' +
          '</tr></thead><tbody></tbody></table></div><div class="list-foot" id="qFoot"></div></div>' +
          '<div class="card drawer" id="drawer"><div class="empty"><div class="ic">👈</div>เลือกเคสจากตารางเพื่อตรวจสอบและเติมข้อมูล<br><span class="small">ใช้ปุ่ม <kbd>↑</kbd> <kbd>↓</kbd> เลื่อนเคส</span></div></div>' +
        '</div>';

      $('#qType').value = st.visitType; $('#qGroup').value = st.group; $('#qRight').value = st.right;
      var reload = function () { load(); };
      $('#qFrom').addEventListener('change', function () { st.range.from = this.value; autoSync(); });
      $('#qTo').addEventListener('change', function () { st.range.to = this.value; autoSync(); });
      $('#qType').addEventListener('change', function () { st.visitType = this.value; reload(); });
      $('#qGroup').addEventListener('change', function () { st.group = this.value; reload(); });
      $('#qRight').addEventListener('change', function () { st.right = this.value; reload(); });
      if ($('#qMine')) $('#qMine').addEventListener('change', function () { st.mine = this.checked; reload(); });
      var t = null;
      $('#qSearch').addEventListener('input', function () { clearTimeout(t); var v = this.value; t = setTimeout(function () { st.q = v; load(); }, 300); });
      drawStruct();
      if (canExport) $('#btnExport').addEventListener('click', exportDialog);
      // แสดงข้อมูลที่บันทึกไว้ก่อน แล้วดึงจาก HOSxP อัตโนมัติ (และทุก 5 นาทีขณะเปิดหน้านี้)
      load(arg && arg.select).then(function () { autoSync(true); });
      clearInterval(st.timer);
      st.timer = setInterval(function () {
        if (App.current !== 'queue') return clearInterval(st.timer);
        if (!document.hidden) autoSync(true);
      }, 5 * 60 * 1000);
    }
  });

  /* ---------- โครงสร้างไฟล์ส่งออก (แสดงทุกคอลัมน์) ---------- */
  function drawStruct() {
    var info = App.sys.templateInfo || {};
    if (!info[st.tpl]) st.tpl = Object.keys(info)[0];
    var t = info[st.tpl] || { cols: [] };
    var box = $('#struct');
    var nNo = (st.all || []).filter(noPmr).length;
    box.innerHTML = '<div class="card-h" style="flex-wrap:wrap;gap:8px"><h3>📑 ' + esc(t.label || 'โครงสร้างส่งออก Rehab PMR') + '</h3><span class="badge b-green">' + t.cols.length + ' คอลัมน์</span>' +
      '<label class="inl small" style="margin-left:8px" title="กรองตารางให้เห็นเฉพาะเคสที่ยังไม่มีรหัส PMR เพื่อดูชื่อหัตถการไปผูกรหัส"><input type="checkbox" id="stNoPmr"' + (st.noPmr ? ' checked' : '') + '> แสดงเฉพาะที่ไม่มี PMR_CODE' +
      ' <span class="badge ' + (nNo ? 'b-err' : 'b-gray') + '">' + UI.num(nNo) + '</span></label>' +
      '<span class="grow"></span><span class="small muted">ชื่อไฟล์ ' + esc(App.sys.sys.hospCode || 'HCODE') + '_YYYYMMDD_NN</span>' +
      '<button class="btn btn-sm" id="stToggle">' + (st.structOpen ? '▲ ซ่อน' : '▼ แสดง') + '</button></div>' +
      (st.structOpen ? '<div class="card-b" style="padding:12px 18px"><div class="struct-cols">' + t.cols.map(function (c, i) {
        return '<div class="scol"><span class="no">' + (i + 1) + '</span><span class="nm">' + esc(c.name) + '</span><span class="ds">' + esc(c.desc || '') + '</span></div>';
      }).join('') + '</div></div>' : '');
    $('#stToggle').addEventListener('click', function () { st.structOpen = !st.structOpen; drawStruct(); });
    $('#stNoPmr').addEventListener('change', function () { st.noPmr = this.checked; applyView(); drawRows(); });
  }

  /** ตัวกรองบนหน้าจอ: แสดงเฉพาะเคสที่ยังไม่มี PMR_CODE */
  function noPmr(r) { return !String(r.pmr_code || '').trim(); }
  function applyView() { st.rows = st.noPmr ? st.all.filter(noPmr) : st.all; }

  function exportable(r) { return r.validation_status !== 'ERROR' && ['EXPORTED', 'ACCEPTED'].indexOf(r.claim_status) < 0; }
  function isSent(r) { return ['EXPORTED', 'ACCEPTED'].indexOf(r.claim_status) >= 0; }
  /** เคสที่ส่งแล้ว ติ๊กเลือกส่งซ้ำได้ (ค่าเริ่มต้นไม่ติ๊ก / ไม่รวมใน "เลือกทั้งหมด") */
  function resendable(r) { return isSent(r) && r.validation_status !== 'ERROR'; }

  async function load(selectId) {
    var tb = $('#qTbl tbody');
    if (!tb) return;
    tb.innerHTML = '<tr><td colspan="99" class="center muted" style="padding:30px"><span class="spin dark"></span> กำลังโหลด…</td></tr>';
    try {
      var r = await API.call('case.list', { from: st.range.from, to: st.range.to, status: st.status, visitType: st.visitType, group: st.group, right: st.right, q: st.q, mine: st.mine, tpl: st.tpl });
      st.all = r.rows; st.summary = r.summary; st.head = r.head || [];
      applyView(); drawStruct();
      // ติ๊กอัตโนมัติเฉพาะรายการ "พร้อมส่ง" (VALID) ที่ยังไม่เคยส่ง
      st.checked = new Set(st.all.filter(function (x) { return x.validation_status === 'VALID' && x.claim_status === 'READY'; }).map(function (x) { return x.id; }));
      drawPills(); drawRows();
      if (selectId) select(selectId);
      else if (st.selected && st.rows.some(function (x) { return x.id === st.selected; })) markSel();
    } catch (e) {
      tb.innerHTML = '<tr><td colspan="99"><div class="alert alert-err">' + esc(e.message) + '</div></td></tr>';
    }
  }

  function drawPills() {
    var s = st.summary || {};
    var list = [
      ['ALL', 'ทั้งหมด', s.all || 0, ''], ['READY', 'พร้อมส่ง', countBy('VALID'), 'p-ok'], ['WARNING', 'ควรตรวจสอบ', countBy('WARNING'), 'p-warn'],
      ['ERROR', 'ข้อมูลไม่ครบ', countBy('ERROR'), 'p-err'], ['EXPORTED', 'ส่งออกแล้ว', (s.exported || 0) + (s.accepted || 0), 'p-gray'], ['REJECTED', 'ถูกตีกลับ', s.rejected || 0, 'p-orange']
    ];
    function countBy(v) { return s[v] || 0; }
    $('#pills').innerHTML = list.map(function (p) {
      return '<button class="pill ' + p[3] + (st.status === p[0] ? ' active' : '') + '" data-st="' + p[0] + '">' + p[1] + ' <b>' + UI.num(p[2]) + '</b></button>';
    }).join('');
    $$('#pills .pill').forEach(function (b) { b.addEventListener('click', function () { st.status = b.dataset.st; load(); }); });
  }

  /** คอลัมน์บังคับ — ถ้าว่างจะไฮไลต์สีแดง */
  var REQUIRED = { HCODE: 1, HOSPCODE: 1, HN: 1, PID: 1, CID: 1, PDX: 1, DATE_SERV: 1, PMR_CODE: 1, REHABCODE: 1, LICENSE: 1, PROVIDER: 1 };

  function drawRows() {
    var tb = $('#qTbl tbody');
    var head = st.head || [];
    // หัวตาราง: ช่องเลือก + สถานะตรวจ + ทุกคอลัมน์ของโครงสร้าง + สถานะเคลม
    $('#qTbl thead tr').innerHTML = '<th style="width:30px"><input type="checkbox" id="chkAll" title="เลือกทั้งหมดที่ส่งได้"></th><th></th>' +
      head.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '<th>สถานะ</th>';
    $('#chkAll').addEventListener('change', function () {
      var on = this.checked;
      st.rows.forEach(function (r) { if (exportable(r)) { if (on) st.checked.add(r.id); else st.checked.delete(r.id); } });
      drawRows();
    });
    if (!st.rows.length) {
      tb.innerHTML = '<tr><td colspan="99"><div class="empty"><div class="ic">🌱</div>ไม่พบเคสในช่วงวันที่นี้<br><span class="small">ระบบดึงข้อมูลจาก HOSxP ให้อัตโนมัติเมื่อเปลี่ยนช่วงวันที่</span></div></td></tr>';
    } else {
      tb.innerHTML = st.rows.map(function (r) {
        var rc = ['EXPORTED', 'ACCEPTED'].indexOf(r.claim_status) >= 0 ? 'row-done' : (r.validation_status === 'ERROR' ? 'row-err' : r.validation_status === 'WARNING' ? 'row-warn' : 'row-ok');
        var cells = (r.x || []).map(function (v, i) {
          var h = head[i], empty = v === '' || v === null || v === undefined;
          var need = REQUIRED[h] || (h === 'BARTHEL_FIRST' && App.isImc(r.target_group)) || (h === 'DATE_DCH' && (App.isImc(r.target_group) || r.visit_type === 'IPD'));
          return '<td class="nowrap' + (empty && need ? ' cell-miss' : '') + '">' + (empty ? (need ? '—' : '') : esc(v)) + '</td>';
        }).join('');
        return '<tr class="clickable ' + rc + (st.selected === r.id ? ' sel' : '') + '" data-id="' + r.id + '">' +
          (resendable(r)
            ? '<td><label class="chk-re" title="ส่งออกแล้ว — ติ๊กเพื่อเลือกส่งซ้ำ"><input type="checkbox" data-chk="' + r.id + '"' + (st.checked.has(r.id) ? ' checked' : '') + '><span>ส่งซ้ำ</span></label></td>'
            : '<td><input type="checkbox" data-chk="' + r.id + '"' + (st.checked.has(r.id) ? ' checked' : '') + (exportable(r) ? '' : ' disabled') + '></td>') +
          '<td class="st-ic" title="' + esc(r.validation_status) + '">' + App.vIcon(r.validation_status) + '</td>' +
          cells + '<td class="nowrap">' + (isSent(r)
            ? '<span class="badge b-info">✔ ส่งแล้ว</span>' + (r.claim_status === 'ACCEPTED' ? ' <span class="badge b-ok">ผ่าน/จ่ายแล้ว</span>' : '') +
              (r.last_exported_at ? '<div class="small muted">' + esc(UI.thaiDateTime(r.last_exported_at)) + '</div>' : '')
            : App.cBadge(r.claim_status)) + '</td></tr>';
      }).join('');
    }
    $$('#qTbl tbody tr[data-id]').forEach(function (tr) {
      tr.addEventListener('click', function (e) { if (e.target.closest('input')) return; select(Number(tr.dataset.id)); });
    });
    $$('#qTbl [data-chk]').forEach(function (cb) {
      cb.addEventListener('change', function () { var id = Number(cb.dataset.chk); if (cb.checked) st.checked.add(id); else st.checked.delete(id); foot(); });
    });
    foot();
  }

  function foot() {
    var sel = st.all.filter(function (r) { return st.checked.has(r.id); });
    var amt = sel.reduce(function (a, r) { return a + Number(r.estimated_amount || 0); }, 0);
    if ($('#nExport')) $('#nExport').textContent = sel.length;
    $('#qFoot').innerHTML = 'แสดง ' + UI.num(st.rows.length) + ' เคส' + (st.noPmr ? ' (เฉพาะที่ไม่มี PMR_CODE จากทั้งหมด ' + UI.num(st.all.length) + ')' : '') + ' · เลือกส่งออก <b>' + sel.length + '</b> เคส · ยอดประมาณการ <b>' + UI.money(amt) + '</b> บาท' +
      '<span class="grow"></span><button class="btn btn-sm" id="btnNextErr">⏭ เคสที่ยังผิดพลาดถัดไป</button><button class="btn btn-sm" id="btnReval" title="ตรวจกฎใหม่ทั้งช่วง">↻ ตรวจซ้ำ</button>';
    $('#btnNextErr').addEventListener('click', function () { nextCase(true); });
    $('#btnReval').addEventListener('click', async function () {
      UI.busy(this, true, '…');
      try { var r = await API.call('case.revalidate', { from: st.range.from, to: st.range.to }); UI.toast('ตรวจสอบใหม่แล้ว', r.count + ' เคส', 'ok'); load(); }
      catch (e) { UI.toast('ผิดพลาด', e.message, 'err'); UI.busy(this, false); }
    });
  }

  function markSel() { $$('#qTbl tbody tr').forEach(function (tr) { tr.classList.toggle('sel', Number(tr.dataset.id) === st.selected); }); }

  function select(id) {
    st.selected = id;
    if ($('#qSplit')) $('#qSplit').classList.remove('nosel');
    markSel();
    var tr = $('#qTbl tbody tr[data-id="' + id + '"]');
    if (tr) tr.scrollIntoView({ block: 'nearest' });
    App.caseDrawer($('#drawer'), id, {
      onSaved: function () { load(); },   // โหลดใหม่ให้ค่าทุกคอลัมน์ตามโครงสร้างอัปเดต
      onNext: function () { nextCase(true); }
    });
  }

  async function refreshPills() {
    try {
      var r = await API.call('case.list', { from: st.range.from, to: st.range.to, status: 'ALL', visitType: st.visitType, group: st.group, right: st.right, q: st.q, mine: st.mine, tpl: st.tpl });
      st.summary = r.summary; drawPills();
    } catch (e) { /* ไม่เป็นไร */ }
  }

  /** ไปเคสถัดไป (onlyErr = ข้ามไปเคสที่ยัง Error) */
  function nextCase(onlyErr) {
    var i = st.rows.findIndex(function (x) { return x.id === st.selected; });
    for (var k = 1; k <= st.rows.length; k++) {
      var r = st.rows[(i + k) % st.rows.length];
      if (!onlyErr || (r.validation_status === 'ERROR' && ['EXPORTED', 'ACCEPTED'].indexOf(r.claim_status) < 0)) { select(r.id); return; }
    }
    if (onlyErr) UI.toast('ไม่มีเคสที่ข้อมูลไม่ครบแล้ว', 'เคสในรายการนี้ผ่านการตรวจสอบทั้งหมด 🎉', 'ok');
  }

  document.addEventListener('keydown', function (e) {
    if (App.current !== 'queue' || document.querySelector('.modal-bg')) return;
    if (/INPUT|SELECT|TEXTAREA/.test((e.target.tagName || ''))) return;
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    var i = st.rows.findIndex(function (x) { return x.id === st.selected; });
    var j = e.key === 'ArrowDown' ? Math.min(st.rows.length - 1, i + 1) : Math.max(0, i - 1);
    if (st.rows[j]) select(st.rows[j].id);
  });

  /** ดึงข้อมูลจาก HOSxP อัตโนมัติ แล้วโหลดรายการใหม่ (quiet = ไม่แสดง toast เมื่อสำเร็จ) */
  async function autoSync(quiet) {
    if (!$('#syncState') || st.syncing) return;
    st.syncing = true;
    $('#syncState').innerHTML = '<span class="spin dark"></span> กำลังดึงข้อมูลจาก HOSxP…';
    try {
      var r = await API.call('case.sync', { from: st.range.from, to: st.range.to });
      App.setSynced(r.syncedAt);
      if ($('#syncState')) $('#syncState').innerHTML = '<span class="dot ok"></span> ดึงข้อมูลล่าสุด ' + UI.thaiDateTime(r.syncedAt) + ' · ' + r.fetched + ' รายการ (ใหม่ ' + r.created + ')';
      if (r.warnings && r.warnings.length) UI.toast('บางแหล่งข้อมูลดึงไม่ได้', r.warnings.join('\n'), 'warn', 9000);
      else if (!quiet && r.created) UI.toast('พบเคสใหม่ ' + r.created + ' รายการ', '', 'ok', 2500);
    } catch (e) {
      if ($('#syncState')) {
        $('#syncState').innerHTML = '<span class="dot err"></span> ดึงจาก HOSxP ไม่สำเร็จ — แสดงข้อมูลที่บันทึกไว้ <button class="btn btn-sm" id="btnRetry">ลองใหม่</button>';
        $('#btnRetry').addEventListener('click', function () { autoSync(); });
      }
      UI.toast('ดึงข้อมูลจาก HOSxP ไม่สำเร็จ', e.message, 'err', 8000);
    }
    st.syncing = false;
    await load();
  }

  /* ---------------- ส่งออก ---------------- */
  async function exportDialog() {
    var ids = Array.from(st.checked);
    if (!ids.length) return UI.toast('ยังไม่ได้เลือกเคส', 'ติ๊กเลือกเคสที่ต้องการส่งออก', 'warn');
    var sys = App.sys.sys;
    // มีเคสที่ส่งแล้วถูกติ๊กเลือกส่งซ้ำ → เปิดโหมดส่งซ้ำให้อัตโนมัติ
    var nResend = st.all.filter(function (r) { return st.checked.has(r.id) && isSent(r); }).length;
    var html = (nResend ? '<div class="alert alert-warn" style="margin-bottom:10px">มีเคสที่<b>ส่งแล้ว</b> ถูกเลือกส่งซ้ำ ' + nResend + ' เคส — เปิดโหมดส่งซ้ำให้แล้ว</div>' : '') +
      '<div id="exPrev" class="alert alert-info"><span class="spin dark"></span> กำลังตรวจสอบรายการซ้ำ…</div>' +
      '<div class="grid2" style="margin-top:14px">' +
        '<label class="field"><span>ช่องทาง</span><select class="input" id="exCh">' +
          '<option value="FILE_XLSX">ไฟล์ Excel (.xlsx)</option><option value="FILE_CSV">ไฟล์ CSV</option><option value="FILE_TXT">ไฟล์ Text (คั่นด้วย |)</option>' +
          '<option value="FILE_ZIP">แพ็กไฟล์ ZIP (' + esc(sys.hospCode) + '_YYYYMMDD.zip)</option>' + (sys.apiEndpoint ? '<option value="API">ส่งตรงผ่าน API</option>' : '') + '</select></label>' +
      '</div>' +
      '<label class="row small"><input type="checkbox" id="exRe"' + (nResend ? ' checked' : '') + '> โหมดส่งซ้ำ (อนุญาตเคสที่เคยส่งออกแล้ว — ใช้เมื่อแก้ไขหลังถูกตีกลับ)</label>' +
      '<div id="exResult" style="margin-top:12px"></div>';
    var m = UI.modal('ส่งออกชุดข้อมูล (' + ids.length + ' เคสที่เลือก)', html, [
      { label: 'ปิด' },
      { label: '⬆ ยืนยันส่งออก', cls: 'btn-primary', onClick: async function (btn) {
        UI.busy(btn, true, 'กำลังส่งออก…');
        var out = $('#exResult', m.el);
        try {
          var r = await API.call('export.run', { ids: ids, channel: $('#exCh', m.el).value, template: 'PMR', resubmit: $('#exRe', m.el).checked });
          if (r.file) API.download(r.file);
          out.innerHTML = '<div class="alert alert-ok"><b>✅ ส่งออกสำเร็จ · รอบ ' + esc(r.batchCode) + '</b><br>' + r.sent + ' เคส · ยอดรวม ' + UI.money(r.amount) + ' บาท' +
            (r.file ? '<br>ไฟล์: <span class="mono">' + esc(r.file.name) + '</span> (บันทึกในโฟลเดอร์ส่งออกด้วย)' : '') +
            (r.api ? '<br>API ตอบกลับ HTTP ' + r.api.status + ' · ผ่าน ' + r.api.accepted + ' · ตีกลับ ' + r.api.rejected + '<pre class="small" style="white-space:pre-wrap;max-height:140px;overflow:auto;background:#fff;padding:8px;border-radius:8px">' + esc(r.api.body) + '</pre>' : '') +
            (r.blocked.length ? '<br>ข้าม ' + r.blocked.length + ' เคส (ซ้ำ/ไม่ผ่าน)' : '') + '</div>';
          btn.remove();
          load();
        } catch (e) { out.innerHTML = '<div class="alert alert-err">' + esc(e.message) + '</div>'; UI.busy(btn, false); }
        return false;
      } }
    ], { width: 640 });
    async function preview() {
      try {
        var p = await API.call('export.preview', { ids: ids, resubmit: $('#exRe', m.el).checked });
        $('#exPrev', m.el).className = 'alert ' + (p.blocked.length ? 'alert-warn' : 'alert-ok');
        $('#exPrev', m.el).innerHTML = '<b>ส่งออกได้ ' + p.exportable + ' เคส</b> · ยอดประมาณการ ' + UI.money(p.amount) + ' บาท' +
          (p.blocked.length ? '<br><b>ถูกกันไว้ ' + p.blocked.length + ' เคส (Duplicate Guard / ไม่ผ่านตรวจสอบ)</b><ul>' + p.blocked.slice(0, 12).map(function (b) { return '<li>HN ' + esc(b.hn) + ': ' + esc(b.reason) + '</li>'; }).join('') + (p.blocked.length > 12 ? '<li>…</li>' : '') + '</ul>' : '');
      } catch (e) { $('#exPrev', m.el).className = 'alert alert-err'; $('#exPrev', m.el).textContent = e.message; }
    }
    $('#exRe', m.el).addEventListener('change', preview);
    preview();
  }
})();
