/* หน้าจอที่ 2: ติดตามผลและแก้ไขเคสตีกลับ (+ Audit Trail) */
(function () {
  'use strict';
  var $ = UI.$, $$ = UI.$$, esc = UI.esc;
  var tab = 'batches';
  var CH = { FILE_XLSX: 'Excel', FILE_CSV: 'CSV', FILE_TXT: 'Text', FILE_ZIP: 'ZIP', API: 'API' };

  App.register('tracking', {
    render: function (root) {
      root.innerHTML = '<div class="page-h"><h2>🔁 ติดตามผลและแก้ไขเคสตีกลับ</h2></div>' +
        '<div class="tabs"><button data-t="batches">ประวัติรอบการส่งออก</button><button data-t="rejected">รายการถูกตีกลับที่ต้องแก้ไข</button><button data-t="audit">บันทึกการใช้งาน (Audit Trail)</button></div>' +
        '<div id="tBody"></div>';
      $$('.tabs button', root).forEach(function (b) { b.addEventListener('click', function () { tab = b.dataset.t; paint(); }); });
      paint();
    }
  });

  function paint() {
    $$('.tabs button').forEach(function (b) { b.classList.toggle('active', b.dataset.t === tab); });
    ({ batches: batches, rejected: rejected, audit: audit })[tab]($('#tBody'));
  }

  /* ---------- แท็บ 1: ประวัติรอบการส่งออก ---------- */
  async function batches(box) {
    box.innerHTML = '<div class="card"><div class="tbl-wrap" style="max-height:calc(100vh - 210px)"><table class="tbl"><thead><tr><th>รหัสรอบ (Batch)</th><th>วันเวลา</th><th>ช่องทาง</th><th>Template</th><th class="right">เคส</th><th class="right">ยอดรวม</th><th>ผู้ส่ง</th><th>ผลตอบกลับ</th><th></th></tr></thead><tbody><tr><td colspan="9" class="center muted"><span class="spin dark"></span></td></tr></tbody></table></div></div>';
    try {
      var list = (await API.call('track.batches', {})).batches;
      var tb = $('tbody', box);
      if (!list.length) { tb.innerHTML = '<tr><td colspan="9"><div class="empty"><div class="ic">📭</div>ยังไม่มีการส่งออก</div></td></tr>'; return; }
      tb.innerHTML = list.map(function (b) {
        return '<tr><td><b class="mono">' + esc(b.batch_code) + '</b>' + (b.is_resubmit ? ' <span class="badge b-info">ส่งซ้ำ</span>' : '') + '</td><td class="nowrap">' + UI.thaiDateTime(b.submitted_at) + '</td>' +
          '<td><span class="badge b-green">' + esc(CH[b.submission_channel] || b.submission_channel) + '</span></td><td class="small">' + esc(b.template || '') + '</td>' +
          '<td class="right">' + b.total_cases + '</td><td class="right">' + UI.money(b.total_amount) + '</td><td>' + esc(b.submitted_by) + '</td>' +
          '<td class="small">' + (b.api_response_code ? 'HTTP ' + esc(b.api_response_code) : '-') + '</td>' +
          '<td class="nowrap">' + (b.file_name ? '<button class="btn btn-sm" data-dl="' + b.id + '">⬇ ไฟล์</button> ' : '') +
          '<button class="btn btn-sm" data-items="' + b.id + '">รายการ</button> <button class="btn btn-sm" data-imp="' + b.id + '">⬆ นำเข้าผลตอบกลับ</button></td></tr>';
      }).join('');
      $$('[data-dl]', box).forEach(function (b) { b.addEventListener('click', async function () {
        try { API.download((await API.call('export.download', { id: Number(b.dataset.dl) })).file); } catch (e) { UI.toast('ดาวน์โหลดไม่สำเร็จ', e.message, 'err'); }
      }); });
      $$('[data-items]', box).forEach(function (b) { b.addEventListener('click', function () { itemsModal(Number(b.dataset.items)); }); });
      $$('[data-imp]', box).forEach(function (b) { b.addEventListener('click', function () { importResponse(Number(b.dataset.imp)); }); });
    } catch (e) { box.innerHTML = '<div class="alert alert-err">' + esc(e.message) + '</div>'; }
  }

  async function itemsModal(id) {
    var r = await API.call('track.items', { id: id });
    var m = UI.modal('รายการในรอบ ' + r.batch.batch_code, '<div id="itBox"></div>', [{ label: 'ปิด' }], { width: 980 });
    function draw(items) {
      $('#itBox', m.el).innerHTML = '<div class="small soft" style="margin-bottom:8px">บันทึกผลตอบกลับรายเคสจากระบบปลายทาง (ผ่าน / ตีกลับ พร้อมรหัสและเหตุผล)</div>' +
        '<div class="tbl-wrap" style="max-height:60vh"><table class="tbl"><thead><tr><th>HN</th><th>ชื่อ-สกุล</th><th>วันที่</th><th>PMR</th><th class="right">ยอด</th><th>ผล</th><th>รหัส/เหตุผลตีกลับ</th><th></th></tr></thead><tbody>' +
        items.map(function (it) {
          return '<tr><td>' + esc(it.hn) + '</td><td>' + esc(it.patient_name || '') + '</td><td>' + UI.thaiDate(it.service_date) + '</td><td class="mono">' + esc(it.pmr_code || '') + '</td><td class="right">' + UI.money(it.estimated_amount) + '</td>' +
            '<td>' + App.cBadge(it.item_status) + (it.resolved_at ? ' <span class="badge b-gray">แก้แล้ว</span>' : '') + '</td><td class="small">' + esc([it.reject_code, it.reject_reason].filter(Boolean).join(' · ')) + '</td>' +
            '<td class="nowrap"><button class="btn btn-sm" data-ok="' + it.case_id + '">✔ ผ่าน</button> <button class="btn btn-sm btn-danger" data-rj="' + it.case_id + '">✖ ตีกลับ</button></td></tr>';
        }).join('') + '</tbody></table></div>';
      $$('[data-ok]', m.el).forEach(function (b) { b.addEventListener('click', function () { setResult(Number(b.dataset.ok), 'ACCEPTED'); }); });
      $$('[data-rj]', m.el).forEach(function (b) { b.addEventListener('click', function () { rejectDialog(Number(b.dataset.rj)); }); });
    }
    async function setResult(caseId, status, code, reason) {
      try { draw((await API.call('track.result', { batchId: id, caseId: caseId, status: status, code: code, reason: reason })).items); }
      catch (e) { UI.toast('บันทึกไม่สำเร็จ', e.message, 'err'); }
    }
    function rejectDialog(caseId) {
      var d = UI.modal('บันทึกการตีกลับ', '<label class="field"><span>รหัสตีกลับ (Reject Code)</span><input class="input" id="rjCode"></label><label class="field"><span>สาเหตุ</span><textarea class="input" id="rjReason" rows="3"></textarea></label>', [
        { label: 'ยกเลิก' }, { label: 'บันทึก', cls: 'btn-danger', onClick: function () { setResult(caseId, 'REJECTED', $('#rjCode', d.el).value, $('#rjReason', d.el).value); } }
      ], { width: 460 });
    }
    draw(r.items);
  }

  async function importResponse(id) {
    var html = '<div class="alert alert-info small">นำเข้าไฟล์ผลตอบกลับ (.csv / .txt คั่นด้วย , หรือ | หรือ Tab) ต้องมีหัวคอลัมน์อย่างน้อย:<br>' +
      '<span class="mono">case_id</span> หรือ <span class="mono">hn</span> / <span class="mono">pid</span> (+ <span class="mono">service_date</span>), <span class="mono">status</span> (A/ผ่าน, R/ตีกลับ), <span class="mono">code</span>, <span class="mono">reason</span></div>' +
      '<div id="impRes" style="margin-top:10px"></div>';
    var m = UI.modal('นำเข้าไฟล์ผลตอบกลับ', html, [{ label: 'ปิด' }, { label: '📂 เลือกไฟล์…', cls: 'btn-primary', onClick: async function (btn) {
      var f = await UI.readFile('.csv,.txt');
      if (!f) return false;
      var rows = UI.parseCsv(f.text).map(function (r) {
        return { case_id: r.case_id || r.ref || '', hn: r.hn || '', pid: r.pid || r.cid || '', service_date: r.service_date || r.date_serv || '', status: r.status || r.result || '', code: r.code || r.reject_code || '', reason: r.reason || r.message || r.reject_reason || '' };
      });
      UI.busy(btn, true, 'กำลังนำเข้า…');
      try {
        var r = await API.call('track.import', { batchId: id, rows: rows });
        $('#impRes', m.el).innerHTML = '<div class="alert alert-ok">นำเข้า ' + esc(f.name) + ': ผ่าน ' + r.accepted + ' · ตีกลับ ' + r.rejected + ' · จับคู่ไม่ได้ ' + r.unmatched.length + '</div>';
      } catch (e) { $('#impRes', m.el).innerHTML = '<div class="alert alert-err">' + esc(e.message) + '</div>'; }
      UI.busy(btn, false);
      return false;
    } }], { width: 560 });
  }

  /* ---------- แท็บ 2: เคสถูกตีกลับ ---------- */
  async function rejected(box) {
    box.innerHTML = '<div class="split"><div class="card list"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>HN / ชื่อ</th><th>รอบ</th><th>รหัส / สาเหตุการตีกลับ</th><th>ตรวจสอบ</th><th></th></tr></thead><tbody><tr><td colspan="5" class="center"><span class="spin dark"></span></td></tr></tbody></table></div></div>' +
      '<div class="card drawer" id="rjDrawer"><div class="empty"><div class="ic">🛠</div>กด "แก้ไขและจัดเข้าคิวส่งซ้ำ" เพื่อแก้ข้อมูลเคส</div></div></div>';
    async function load() {
      var rows = (await API.call('track.rejected', {})).rows;
      var tb = $('tbody', box);
      if (!rows.length) { tb.innerHTML = '<tr><td colspan="5"><div class="empty"><div class="ic">🎉</div>ไม่มีเคสที่ถูกตีกลับค้างอยู่</div></td></tr>'; return; }
      tb.innerHTML = rows.map(function (r) {
        return '<tr class="row-err"><td><b>' + esc(r.hn) + '</b><div class="small">' + esc(r.patient_name || '') + '</div><div class="small muted">' + UI.thaiDate(r.service_date) + '</div></td>' +
          '<td class="small mono">' + esc(r.batch_code) + '</td><td><b>' + esc(r.reject_code || '-') + '</b><div class="small">' + esc(r.reject_reason || '') + '</div></td>' +
          '<td>' + App.vBadge(r.validation_status) + '</td><td><button class="btn btn-sm btn-primary" data-fix="' + r.case_id + '">🛠 แก้ไขและจัดเข้าคิวส่งซ้ำ</button></td></tr>';
      }).join('');
      $$('[data-fix]', box).forEach(function (b) { b.addEventListener('click', function () {
        var cid = Number(b.dataset.fix);
        App.caseDrawer($('#rjDrawer'), cid, { onSaved: function () { load(); }, afterRender: function (d) {
          var bar = document.createElement('div');
          bar.className = 'card-b rq';
          bar.innerHTML = '<button class="btn btn-blue btn-block">✅ แก้ไขเสร็จ — จัดเข้าคิวส่งซ้ำ</button><div class="small muted" style="margin-top:6px">เคสจะปรากฏในคิวงานสถานะ "ถูกตีกลับ" ให้เลือกส่งออกในโหมดส่งซ้ำ</div>';
          d.appendChild(bar);
          bar.querySelector('button').addEventListener('click', async function () {
            try {
              var r = await API.call('track.requeue', { caseId: cid });
              if (r.case.validation_status === 'ERROR') return UI.toast('ยังมีข้อมูลไม่ครบ', 'แก้ไขให้ผ่านการตรวจสอบก่อนจัดเข้าคิว', 'warn');
              UI.toast('จัดเข้าคิวส่งซ้ำแล้ว', 'HN ' + r.case.hn, 'ok');
              App.range.from = r.case.service_date < App.range.from ? r.case.service_date : App.range.from;
              App.go('queue', { status: 'REJECTED', select: cid });
            } catch (e) { UI.toast('ผิดพลาด', e.message, 'err'); }
          });
        } });
      }); });
    }
    try { await load(); } catch (e) { box.innerHTML = '<div class="alert alert-err">' + esc(e.message) + '</div>'; }
  }

  /* ---------- แท็บ 3: Audit Trail ---------- */
  var AUD = { LOGIN: 'เข้าสู่ระบบ', LOGOUT: 'ออกจากระบบ', SYNC_HIS: 'ดึงข้อมูล HOSxP', EDIT_CASE: 'แก้ไขเคส', VALIDATE: 'ตรวจสอบใหม่', EXPORT: 'ส่งออกไฟล์', SUBMIT_API: 'ส่ง API',
    SUBMIT_API_FAIL: 'ส่ง API ไม่สำเร็จ', RESUBMIT: 'ส่งซ้ำ', DOWNLOAD: 'ดาวน์โหลดไฟล์', CONFIG_CHANGE: 'แก้ไขการตั้งค่า', ASSESS: 'บันทึกแบบประเมิน', ASSESS_DELETE: 'ลบแบบประเมิน',
    MAPPING_SAVE: 'แก้ไข Mapping', MAPPING_DELETE: 'ลบ Mapping', MAPPING_IMPORT: 'นำเข้า Mapping', CLAIM_RESULT: 'บันทึกผลเคลม', IMPORT_RESPONSE: 'นำเข้าผลตอบกลับ',
    REQUEUE: 'จัดเข้าคิวส่งซ้ำ', ROLE_CHANGE: 'เปลี่ยนสิทธิ์', ROLE_DELETE: 'ลบสิทธิ์', REPORT: 'ออกรายงาน' };
  async function audit(box) {
    box.innerHTML = '<div class="toolbar"><div class="row"><label class="inl">ตั้งแต่ <input type="date" class="input input-sm" id="aFrom" value="' + UI.todayStr(-7) + '"></label>' +
      '<label class="inl">ถึง <input type="date" class="input input-sm" id="aTo" value="' + UI.todayStr() + '"></label>' +
      '<select class="input input-sm" id="aAct" style="width:auto"><option value="">ทุกการกระทำ</option>' + Object.keys(AUD).map(function (k) { return '<option value="' + k + '">' + AUD[k] + '</option>'; }).join('') + '</select>' +
      '<button class="btn btn-sm" id="aGo">แสดง</button></div></div><div class="card"><div class="tbl-wrap" style="max-height:calc(100vh - 290px)"><table class="tbl"><thead><tr><th>เวลา</th><th>ผู้ใช้</th><th>สิทธิ์</th><th>การกระทำ</th><th>เป้าหมาย</th><th>รายละเอียด</th></tr></thead><tbody></tbody></table></div></div>';
    async function load() {
      var tb = $('tbody', box);
      tb.innerHTML = '<tr><td colspan="6" class="center"><span class="spin dark"></span></td></tr>';
      try {
        var rows = (await API.call('audit.list', { from: $('#aFrom').value, to: $('#aTo').value, action: $('#aAct').value })).rows;
        tb.innerHTML = rows.map(function (r) {
          return '<tr><td class="nowrap small">' + esc(r.created_at) + '</td><td>' + esc(r.actor_username) + '</td><td class="small">' + esc(r.actor_role) + '</td><td><span class="badge b-green">' + esc(AUD[r.action_type] || r.action_type) + '</span></td>' +
            '<td class="small">' + esc([r.target_table, r.target_id].filter(Boolean).join(' #')) + '</td><td class="small mono" style="max-width:420px;word-break:break-all">' + esc(r.detail_json || '') + '</td></tr>';
        }).join('') || '<tr><td colspan="6"><div class="empty">ไม่มีบันทึก</div></td></tr>';
      } catch (e) { tb.innerHTML = '<tr><td colspan="6"><div class="alert alert-err">' + esc(e.message) + '</div></td></tr>'; }
    }
    $('#aGo').addEventListener('click', load);
    load();
  }
})();
