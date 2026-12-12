/* โครงหลักของแอป: เมนู, top bar, สถานะการเชื่อมต่อ และส่วนประกอบที่ใช้ร่วมกัน (แผงแก้ไขเคส / แบบประเมิน) */
(function (global) {
  'use strict';
  var $ = UI.$, $$ = UI.$$, esc = UI.esc;

  var App = global.App = {
    sys: null, user: null, views: {}, current: null,
    range: { from: UI.todayStr(-30), to: UI.todayStr() },
    lastSync: localStorage.getItem('rpmr.lastSync') || ''
  };

  if (!API.session()) { location.href = '/'; return; }

  var ROLE_LABEL = { THERAPIST: 'นักกายภาพบำบัด', CLAIM: 'เจ้าหน้าที่เคลม / หัวหน้างาน', ADMIN: 'ผู้ดูแลระบบ' };
  App.ROLE_LABEL = ROLE_LABEL;
  App.can = function (roles) { return roles.split(',').indexOf(App.user.role) >= 0; };

  App.groupLabel = function (k) {
    if (k === 'GENERAL') return 'ทั่วไป';
    var g = (App.sys.sys.targetGroups || []).find(function (x) { return x.key === k; });
    return g ? g.label : k;
  };
  App.isImc = function (k) { var g = (App.sys.sys.targetGroups || []).find(function (x) { return x.key === k; }); return !!(g && g.imc); };

  App.vBadge = function (s) {
    return { VALID: '<span class="badge b-ok">✔ พร้อมส่ง</span>', WARNING: '<span class="badge b-warn">⚠ ควรตรวจสอบ</span>',
      ERROR: '<span class="badge b-err">✖ ข้อมูลไม่ครบ</span>', PENDING: '<span class="badge b-gray">รอตรวจ</span>' }[s] || esc(s);
  };
  App.vIcon = function (s) { return { VALID: '🟢', WARNING: '🟡', ERROR: '🔴' }[s] || '⚪'; };
  App.cBadge = function (s) {
    return { DRAFT: '<span class="badge b-gray">ร่าง</span>', READY: '<span class="badge b-green">พร้อม</span>', EXPORTED: '<span class="badge b-info">ส่งออกแล้ว</span>',
      REJECTED: '<span class="badge b-err">ถูกตีกลับ</span>', ACCEPTED: '<span class="badge b-ok">ผ่าน/จ่ายแล้ว</span>', RESUBMITTED: '<span class="badge b-info">ส่งซ้ำ</span>' }[s] || esc(s);
  };
  App.imcBadge = function (c) {
    if (!App.isImc(c.target_group)) return '';
    if (c.imc_days_left === undefined || c.imc_days_left === null) return '<span class="badge b-gray">ไม่มีวัน D/C</span>';
    if (c.imc_days_left < 0) return '<span class="badge b-gray">พ้นกรอบ ' + Math.abs(c.imc_days_left) + ' วัน</span>';
    var cls = c.imc_days_left < (App.sys.sys.alertDays || 30) ? 'b-orange' : 'b-green';
    return '<span class="badge ' + cls + '">เหลือ ' + c.imc_days_left + ' วัน</span>';
  };
  App.barthel = function (c) {
    if (c.barthel_initial === null || c.barthel_initial === undefined) {
      return App.isImc(c.target_group) ? '<span class="badge b-err">ขาดคะแนน</span>' : '<span class="muted">-</span>';
    }
    if (c.barthel_current === null || c.barthel_current === undefined) return '<span class="bscore">' + c.barthel_initial + ' → ?</span>';
    var g = c.barthel_current - c.barthel_initial;
    return '<span class="bscore">' + c.barthel_initial + ' → ' + c.barthel_current + ' <span class="' + (g >= 0 ? 'gain' : 'loss') + '">(' + (g >= 0 ? '+' : '') + g + ')</span></span>';
  };

  /* ---------------- Router ---------------- */
  App.register = function (name, view) { App.views[name] = view; };
  /** แจ้งเตือนเมื่อไม่มีสิทธิ์ผู้ดูแลระบบ (ตรวจจากสิทธิ์งาน officer_task_id 77 ใน HOSxP) */
  App.denyAdmin = function () {
    UI.modal('⛔ ไม่มีสิทธิ์เข้าใช้งานส่วนนี้',
      '<div style="text-align:center;padding:6px 4px">' +
        '<div style="font-size:44px;line-height:1.2">🔒</div>' +
        '<p style="font-size:15.5px;margin:10px 0 6px"><b>เมนูตั้งค่าระบบสำหรับผู้ดูแลระบบเท่านั้น</b></p>' +
        '<p class="muted" style="margin:0 0 12px">บัญชี <b>' + esc(App.user.username) + '</b> ไม่มีสิทธิ์งาน "ผู้ดูแล : ตั้งค่าระบบ" ใน HOSxP</p>' +
        '<div class="alert alert-warn" style="text-align:left">กรุณา<b>ติดต่อ Admin ผู้ดูแลระบบ</b> เพื่อขอสิทธิ์ เมื่อได้รับสิทธิ์แล้วให้ออกจากระบบและเข้าใหม่</div>' +
      '</div>',
      [{ label: 'รับทราบ', cls: 'btn-primary' }], { width: 460 });
  };

  App.go = function (name, arg) {
    var link = $('#nav a[data-view="' + name + '"]');
    if (link && link.dataset.gate && !App.can(link.dataset.gate)) {
      App.denyAdmin();
      if (App.current) return;     // อยู่หน้าเดิมต่อ
      name = 'queue';
    }
    if (!link || link.classList.contains('hidden')) name = 'queue';
    $$('#nav a').forEach(function (a) { a.classList.toggle('active', a.dataset.view === name); });
    App.current = name;
    location.hash = name;
    var v = $('#view');
    v.innerHTML = '';
    v.className = 'view fade';
    App.views[name].render(v, arg);
  };
  $$('#nav a').forEach(function (a) { a.addEventListener('click', function () { App.go(a.dataset.view); }); });
  $('#btnSide').addEventListener('click', function () {
    $('#shell').classList.toggle('collapsed');
    localStorage.setItem('rpmr.side', $('#shell').classList.contains('collapsed') ? '1' : '');
  });
  if (localStorage.getItem('rpmr.side')) $('#shell').classList.add('collapsed');

  $('#btnLogout').addEventListener('click', async function () {
    try { await API.call('auth.logout', {}); } catch (e) {}
    API.setSession('');
    location.href = '/';
  });

  /* ---------------- สถานะการเชื่อมต่อ HOSxP ---------------- */
  App.setSynced = function (iso) { App.lastSync = iso; localStorage.setItem('rpmr.lastSync', iso); App.ping(); };
  App.ping = async function () {
    try {
      var r = await API.call('sys.ping', {});
      $('#tDot').className = 'dot ' + (r.online ? 'ok' : 'err');
      $('#tConnText').textContent = (r.online ? 'HOSxP ออนไลน์ · ' + r.latency + ' ms' : 'HOSxP ไม่ตอบสนอง') +
        (App.lastSync ? ' · Sync ล่าสุด ' + UI.thaiDateTime(App.lastSync) : '');
      $('#tConn').title = r.online ? 'เชื่อมต่อปกติ' : (r.error || '');
    } catch (e) { $('#tDot').className = 'dot err'; $('#tConnText').textContent = 'ตรวจสอบไม่ได้'; }
  };
  $('#tConn').addEventListener('click', App.ping);

  /* ---------------- เริ่มต้น ---------------- */
  App.reloadSys = async function () { App.sys = await API.call('sys.get', {}); return App.sys; };

  (async function init() {
    try {
      await App.reloadSys();
      App.user = App.sys.user;
      $('#tHosp').textContent = App.sys.sys.hospCode || '-';
      $('#tHospName').textContent = App.sys.sys.hospName || '';
      $('#tUser').textContent = App.user.name || App.user.username;
      $('#tRole').textContent = (ROLE_LABEL[App.user.role] || App.user.role);
      $$('#nav a[data-roles]').forEach(function (a) { a.classList.toggle('hidden', !App.can(a.dataset.roles)); });
      App.ping();
      setInterval(App.ping, 60000);
      App.go((location.hash || '#queue').slice(1));
    } catch (e) {
      UI.toast('โหลดระบบไม่สำเร็จ', e.message, 'err');
    }
  })();

  /* =================================================================
   *  แผงตรวจสอบและเติมข้อมูลด่วน (ใช้ทั้งหน้าคิวงานและหน้าเคสตีกลับ)
   *  opts: { onSaved(case), onNext() , requeue:bool }
   * ================================================================= */
  App.caseDrawer = async function (box, id, opts) {
    opts = opts || {};
    box.innerHTML = '<div class="card-b center muted" style="padding:40px"><span class="spin dark"></span> กำลังโหลด…</div>';
    var r;
    try { r = await API.call('case.get', { id: id }); } catch (e) { box.innerHTML = '<div class="card-b"><div class="alert alert-err">' + esc(e.message) + '</div></div>'; return; }
    var c = r.case, msgs = c.validation_messages || [];
    var locked = c.claim_status === 'ACCEPTED';
    var exported = c.claim_status === 'EXPORTED';
    var errs = msgs.filter(function (m) { return m.level === 'error'; }), warns = msgs.filter(function (m) { return m.level === 'warning'; });
    var bad = {}; msgs.forEach(function (m) { bad[m.field] = m.level; });
    var groups = [{ key: 'AUTO', label: 'อัตโนมัติจาก ICD-10' }].concat((App.sys.sys.targetGroups || []).map(function (g) { return { key: g.key, label: g.label }; }), [{ key: 'GENERAL', label: 'ทั่วไป' }]);
    var maps = r.mapping.filter(function (m) { return m.service_setting === c.service_setting || true; });
    var pmrOpts = {}; maps.forEach(function (m) { pmrOpts[m.pmr_code] = pmrOpts[m.pmr_code] || (m.pmr_code + ' · ' + (m.pmr_name || '') + ' (' + m.service_setting + ' ' + UI.money(m.tariff_amount) + ')'); });
    var cls = function (f) { return bad[f] === 'error' ? ' bad' : ''; };
    var dis = locked ? ' disabled' : '';

    var alertHtml = '';
    if (errs.length) alertHtml += '<div class="alert alert-err"><b>ต้องแก้ไขก่อนส่งออก (' + errs.length + ')</b><ul>' + errs.map(function (m) { return '<li>' + esc(m.msg) + '</li>'; }).join('') + '</ul></div>';
    if (warns.length) alertHtml += '<div class="alert alert-warn" style="margin-top:8px"><b>ข้อควรระวัง (' + warns.length + ')</b><ul>' + warns.map(function (m) { return '<li>' + esc(m.msg) + '</li>'; }).join('') + '</ul></div>';
    if (!msgs.length) alertHtml = '<div class="alert alert-ok">✅ ข้อมูลครบถ้วน พร้อมส่งออก</div>';
    if (exported) alertHtml += '<div class="alert alert-info" style="margin-top:8px">เคสนี้ส่งออกแล้ว — การบันทึกแก้ไขจะเปลี่ยนสถานะเป็น "ถูกตีกลับ/รอส่งซ้ำ"</div>';
    if (locked) alertHtml += '<div class="alert alert-info" style="margin-top:8px">เคสนี้ได้รับการยืนยันผ่าน/จ่ายแล้ว — แก้ไขไม่ได้</div>';

    var barthels = r.assessments.filter(function (a) { return a.form === 'BARTHEL'; });
    var others = r.assessments.filter(function (a) { return a.form !== 'BARTHEL'; });

    box.innerHTML =
      '<div class="card-h"><span class="st-ic">' + App.vIcon(c.validation_status) + '</span><h3 class="grow">' + esc(c.patient_name || '-') + '</h3>' + App.cBadge(c.claim_status) + '</div>' +
      '<div class="card-b" style="padding-bottom:6px">' + alertHtml +
      '<div class="sec">ข้อมูลจาก HOSxP</div><dl class="kv">' +
        '<dt>HN / ประเภท</dt><dd>' + esc(c.hn) + ' · ' + esc(c.visit_type) + (c.an ? ' · AN ' + esc(c.an) : '') + (c.vn ? ' <span class="muted small">VN ' + esc(c.vn) + '</span>' : '') + '</dd>' +
        '<dt>สิทธิ</dt><dd>' + esc(c.right_code || '-') + ' <span class="muted small">(' + esc(c.pttype || '') + ')</span></dd>' +
        '<dt>วันที่รับบริการ</dt><dd>' + UI.thaiDate(c.service_date) + '</dd>' +
        '<dt>Admit → D/C</dt><dd>' + UI.thaiDate(c.admit_date) + ' → ' + UI.thaiDate(c.discharge_date) + '</dd>' +
        '<dt>กรอบ IMC</dt><dd>' + (c.imc_deadline_date ? UI.thaiDate(c.imc_deadline_date) + ' ' + App.imcBadge(c) : '-') + '</dd>' +
        '<dt>Dx ทั้งหมด</dt><dd class="pdx">' + esc(c.all_diag_codes || '-') + '</dd>' +
        '<dt>บริการ HOSxP</dt><dd>' + esc(c.his_proc_code || '-') + ' ' + esc(c.his_proc_name || '') + (c.rehab_code ? ' <span class="badge b-gray">REHAB ' + esc(c.rehab_code) + '</span>' : '') + '</dd>' +
        '<dt>ยอดประมาณการ</dt><dd>' + UI.money(c.estimated_amount) + ' บาท</dd>' +
      '</dl>' +
      '<div class="sec">เติม/แก้ไขข้อมูล</div>' +
      '<div class="grid2">' +
        '<label class="field"><span>เลขประจำตัวประชาชน</span><input class="input input-sm' + cls('cid') + '" name="cid" maxlength="13" value="' + esc(c.cid || '') + '"' + dis + '></label>' +
        '<label class="field"><span>PDx (ICD-10)</span><input class="input input-sm' + cls('pdx_code') + '" name="pdx_code" value="' + esc(c.pdx_code || '') + '"' + dis + '></label>' +
        '<label class="field"><span>วันที่รับไว้ (Admit)</span><input type="date" class="input input-sm" name="admit_date" value="' + esc(c.admit_date || '') + '"' + dis + '></label>' +
        '<label class="field"><span>วันจำหน่าย (D/C Date)</span><input type="date" class="input input-sm' + cls('discharge_date') + '" name="discharge_date" value="' + esc(c.discharge_date || '') + '"' + dis + '></label>' +
      '</div>' +
      '<label class="field" style="position:relative"><span>ผู้ให้บริการ (ค้นหาจาก HOSxP)</span><input class="input input-sm' + cls('provider') + '" name="provider_name" autocomplete="off" value="' + esc(c.provider_name || '') + '"' + dis + '><input type="hidden" name="provider_code" value="' + esc(c.provider_code || '') + '"><div class="ac-list hidden"></div></label>' +
      '<div class="grid2">' +
        '<label class="field"><span>เลขใบประกอบวิชาชีพ</span><input class="input input-sm' + cls('provider_license') + '" name="provider_license" value="' + esc(c.provider_license || '') + '"' + dis + '></label>' +
        '<label class="field"><span>จำนวน (ครั้ง/หน่วย)</span><input type="number" min="1" step="1" class="input input-sm" name="qty" value="' + esc(c.qty || 1) + '"' + dis + '></label>' +
        '<label class="field"><span>กลุ่มเป้าหมาย</span><select class="input input-sm" name="target_group"' + dis + '>' + groups.map(function (g) {
          var sel = c.target_group_manual ? g.key === c.target_group : g.key === 'AUTO';
          return '<option value="' + g.key + '"' + (sel ? ' selected' : '') + '>' + esc(g.label) + (g.key === 'AUTO' ? ' → ' + esc(App.groupLabel(c.target_group)) : '') + '</option>';
        }).join('') + '</select></label>' +
        '<label class="field"><span>สถานที่/ประเภทบริการ</span><select class="input input-sm" name="service_setting"' + dis + '>' + Object.keys(App.sys.settings).map(function (k) {
          return '<option value="' + k + '"' + (k === c.service_setting ? ' selected' : '') + '>' + esc(App.sys.settings[k]) + '</option>';
        }).join('') + '</select></label>' +
      '</div>' +
      '<label class="field"><span>รหัสหัตถการ PMR</span><select class="input input-sm' + cls('pmr_code') + '" name="pmr_code"' + dis + '><option value="AUTO">อัตโนมัติจากตาราง Mapping' + (!c.pmr_code_manual && c.pmr_code ? ' → ' + esc(c.pmr_code) : '') + '</option>' +
        Object.keys(pmrOpts).map(function (k) { return '<option value="' + esc(k) + '"' + (c.pmr_code_manual && c.pmr_code === k ? ' selected' : '') + '>' + esc(pmrOpts[k]) + '</option>'; }).join('') + '</select></label>' +

      '<div class="sec">แบบประเมิน</div>' +
      '<div class="grid2">' +
        '<label class="field"><span>Barthel แรกรับ (0–20)</span><input type="number" min="0" max="20" class="input input-sm' + cls('barthel_initial') + '" name="barthel_initial" value="' + (c.barthel_initial === null ? '' : c.barthel_initial) + '"' + dis + '></label>' +
        '<label class="field"><span>Barthel ล่าสุด/จำหน่าย</span><input type="number" min="0" max="20" class="input input-sm' + cls('barthel_current') + '" name="barthel_current" value="' + (c.barthel_current === null ? '' : c.barthel_current) + '"' + dis + '></label>' +
      '</div>' +
      '<div class="row" style="margin-bottom:8px">' +
        '<button class="btn btn-sm" data-assess="BARTHEL"' + dis + '>📝 ประเมิน Barthel</button>' +
        '<button class="btn btn-sm" data-assess="BERG"' + dis + '>⚖️ Berg Balance</button>' +
        '<button class="btn btn-sm" data-assess="MOTOR"' + dis + '>💪 Motor Power</button>' +
        (c.barthel_gain !== null && c.barthel_gain !== undefined ? '<span class="badge b-green">ADL Gain ' + (c.barthel_gain >= 0 ? '+' : '') + c.barthel_gain + '</span>' : '') +
      '</div>' +
      (r.assessments.length ? '<table class="tbl" style="margin-bottom:6px"><thead><tr><th>วันที่</th><th>แบบ</th><th>ช่วง</th><th class="right">คะแนน</th><th>ผู้ประเมิน</th><th></th></tr></thead><tbody>' +
        barthels.concat(others).map(function (a) {
          return '<tr><td>' + UI.thaiDate(a.assess_date) + '</td><td>' + esc(a.form) + '</td><td>' + esc(App.sys.phases[a.phase] || a.phase) + '</td><td class="right"><b>' + a.total + '</b>/' + App.sys.forms[a.form].max + '</td><td class="small">' + esc(a.assessor) + '</td>' +
            '<td>' + (locked ? '' : '<button class="btn btn-ghost btn-sm" data-del-assess="' + a.id + '" title="ลบ">🗑</button>') + '</td></tr>';
        }).join('') + '</tbody></table>' : '<div class="small muted">ยังไม่มีแบบประเมินที่บันทึกในแอป (ผู้ป่วย HN ' + esc(c.hn) + ')</div>') +

      '<div class="sec">หมายเหตุ / เอกสารประกอบ</div>' +
      '<label class="field"><textarea class="input input-sm" name="clinical_note" rows="2" placeholder="บันทึกทางคลินิก / การติดตามผล / แจ้งเวชระเบียน"' + dis + '>' + esc(c.clinical_note || '') + '</textarea></label>' +
      '<label class="row small" style="margin-bottom:6px"><input type="checkbox" name="doc_ready"' + (c.doc_ready ? ' checked' : '') + dis + '> เอกสารประกอบการเบิกจ่ายครบถ้วน</label>' +
      (r.history.length ? '<div class="sec">ประวัติการส่ง</div><table class="tbl"><tbody>' + r.history.map(function (h) {
        return '<tr><td>' + esc(h.batch_code) + '</td><td class="small">' + UI.thaiDateTime(h.submitted_at) + '</td><td>' + App.cBadge(h.item_status) + '</td><td class="small">' + esc([h.reject_code, h.reject_reason].filter(Boolean).join(' · ')) + '</td></tr>';
      }).join('') + '</tbody></table>' : '') +
      '</div>' +
      (locked ? '' : '<div class="drawer-foot"><button class="btn btn-primary" data-save>💾 บันทึก</button>' +
        (opts.onNext ? '<button class="btn btn-primary" data-save-next title="Ctrl+Enter">บันทึกและไปเคสถัดไป ⏭</button>' : '') +
        '<span class="grow"></span><span class="small muted"><kbd>Ctrl</kbd>+<kbd>S</kbd> บันทึก' + (opts.onNext ? ' · <kbd>Ctrl</kbd>+<kbd>Enter</kbd> ถัดไป' : '') + '</span></div>');

    /* ---- ค้นหาผู้ให้บริการ ---- */
    var pIn = box.querySelector('[name=provider_name]'), pList = box.querySelector('.ac-list'), pTimer = null;
    if (pIn && !locked) {
      pIn.addEventListener('input', function () {
        clearTimeout(pTimer);
        box.querySelector('[name=provider_code]').value = '';
        var q = pIn.value.trim();
        if (q.length < 2) { pList.classList.add('hidden'); return; }
        pTimer = setTimeout(async function () {
          try {
            var d = (await API.call('his.doctors', { q: q })).doctors;
            pList.innerHTML = d.map(function (x, i) { return '<div data-i="' + i + '"><b>' + esc(x.name) + '</b> <span class="muted">' + esc(x.code) + ' · ใบประกอบฯ ' + esc(x.license || '-') + '</span></div>'; }).join('') || '<div class="muted">ไม่พบ</div>';
            pList.classList.remove('hidden');
            $$('[data-i]', pList).forEach(function (el) {
              el.addEventListener('mousedown', function () {
                var x = d[Number(el.dataset.i)];
                pIn.value = x.name; box.querySelector('[name=provider_code]').value = x.code;
                if (x.license) box.querySelector('[name=provider_license]').value = x.license;
                pList.classList.add('hidden');
              });
            });
          } catch (e) { pList.classList.add('hidden'); }
        }, 300);
      });
      pIn.addEventListener('blur', function () { setTimeout(function () { pList.classList.add('hidden'); }, 150); });
    }

    function collect() {
      var f = {};
      ['cid', 'pdx_code', 'admit_date', 'discharge_date', 'provider_name', 'provider_code', 'provider_license', 'qty', 'target_group', 'service_setting', 'pmr_code', 'barthel_initial', 'barthel_current', 'clinical_note'].forEach(function (k) {
        var el = box.querySelector('[name=' + k + ']');
        if (el) f[k] = el.value;
      });
      f.doc_ready = box.querySelector('[name=doc_ready]').checked;
      return f;
    }
    async function save(next) {
      var btn = box.querySelector(next ? '[data-save-next]' : '[data-save]');
      UI.busy(btn, true, 'บันทึก…');
      try {
        var res = await API.call('case.save', { id: c.id, fields: collect(), forceEdit: exported });
        UI.toast('บันทึกแล้ว', 'HN ' + c.hn + ' · ' + ({ VALID: 'พร้อมส่ง', WARNING: 'มีข้อควรระวัง', ERROR: 'ยังมีข้อมูลไม่ครบ' }[res.case.validation_status] || ''), res.case.validation_status === 'ERROR' ? 'warn' : 'ok', 2200);
        if (opts.onSaved) opts.onSaved(res.case);
        if (next && opts.onNext) opts.onNext(); else App.caseDrawer(box, c.id, opts);
      } catch (e) { UI.toast('บันทึกไม่สำเร็จ', e.message, 'err'); UI.busy(btn, false); }
    }
    var bs = box.querySelector('[data-save]'), bn = box.querySelector('[data-save-next]');
    if (bs) bs.addEventListener('click', function () { save(false); });
    if (bn) bn.addEventListener('click', function () { save(true); });
    box._save = locked ? null : save;

    $$('[data-assess]', box).forEach(function (b) {
      b.addEventListener('click', function () { App.assessForm(c, b.dataset.assess, r.assessments, function () { if (opts.onSaved) opts.onSaved(); App.caseDrawer(box, c.id, opts); }); });
    });
    $$('[data-del-assess]', box).forEach(function (b) {
      b.addEventListener('click', async function () {
        if (!(await UI.confirm('ลบแบบประเมิน?', 'คะแนน Barthel ในเคสของผู้ป่วยรายนี้จะถูกคำนวณใหม่', 'ลบ', 'btn-danger'))) return;
        try { await API.call('assess.delete', { id: Number(b.dataset.delAssess) }); if (opts.onSaved) opts.onSaved(); App.caseDrawer(box, c.id, opts); }
        catch (e) { UI.toast('ลบไม่สำเร็จ', e.message, 'err'); }
      });
    });
    if (opts.afterRender) opts.afterRender(box, c);
  };

  /* Ctrl+S / Ctrl+Enter ในแผงแก้ไข */
  document.addEventListener('keydown', function (e) {
    var dr = document.querySelector('.drawer');
    if (!dr || !dr._save || document.querySelector('.modal-bg')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); dr._save(false); }
    else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && dr.querySelector('[data-save-next]')) { e.preventDefault(); dr._save(true); }
  });

  /* ---------------- แบบประเมินแบบคลิกเร็ว ---------------- */
  App.assessForm = function (c, form, history, done) {
    var F = App.sys.forms[form];
    var prev = (history || []).filter(function (a) { return a.form === form; }).slice(-1)[0];
    var vals = {};
    var hasInitial = (history || []).some(function (a) { return a.form === form && a.phase === 'INITIAL'; });
    var html = '<div class="row" style="margin-bottom:10px">' +
      '<label class="field" style="margin:0"><span>วันที่ประเมิน</span><input type="date" class="input input-sm" id="asDate" value="' + UI.todayStr() + '"></label>' +
      '<label class="field" style="margin:0"><span>ช่วงเวลา</span><select class="input input-sm" id="asPhase">' + Object.keys(App.sys.phases).map(function (k) {
        return '<option value="' + k + '"' + ((hasInitial ? k === 'LATEST' : k === 'INITIAL') ? ' selected' : '') + '>' + App.sys.phases[k] + '</option>';
      }).join('') + '</select></label><span class="grow"></span>' +
      (prev ? '<button class="btn btn-sm" id="asCopy">📋 คัดลอกค่าจากครั้งก่อน (' + UI.thaiDate(prev.assess_date) + ')</button>' : '') + '</div>' +
      F.items.map(function (it) {
        var btns = ''; for (var i = 0; i <= it.max; i++) btns += '<button type="button" data-k="' + it.key + '" data-v="' + i + '">' + i + '</button>';
        return '<div class="assess-row"><div class="lbl">' + esc(it.label) + ' <span class="muted small">(0–' + it.max + ')</span></div><div class="score-btns">' + btns + '</div></div>';
      }).join('') +
      '<div class="row" style="margin-top:12px"><span class="soft">คะแนนรวม</span><span class="assess-total" id="asTotal">0</span><span class="muted">/ ' + F.max + '</span><span class="grow"></span><span class="small muted" id="asLeft"></span></div>';
    var m = UI.modal(F.label + ' · HN ' + c.hn + ' ' + (c.patient_name || ''), html, [
      { label: 'ยกเลิก' },
      { label: '💾 บันทึกแบบประเมิน', cls: 'btn-primary', onClick: async function (btn) {
        UI.busy(btn, true, 'บันทึก…');
        try {
          var res = await API.call('assess.save', { caseId: c.id, form: form, phase: $('#asPhase', m.el).value, date: $('#asDate', m.el).value, items: vals });
          UI.toast('บันทึกแบบประเมินแล้ว', F.label + ' = ' + res.total + '/' + F.max, 'ok');
          done && done();
        } catch (e) { UI.busy(btn, false); throw e; }
      } }
    ], { width: 720 });
    function paint() {
      var t = 0, n = 0;
      $$('.score-btns button', m.el).forEach(function (b) { b.classList.toggle('on', String(vals[b.dataset.k]) === b.dataset.v); });
      F.items.forEach(function (it) { if (vals[it.key] !== undefined) { t += Number(vals[it.key]); n++; } });
      $('#asTotal', m.el).textContent = t;
      $('#asLeft', m.el).textContent = n < F.items.length ? 'ยังไม่ได้ให้คะแนน ' + (F.items.length - n) + ' ข้อ' : 'ครบทุกข้อ';
    }
    $$('.score-btns button', m.el).forEach(function (b) { b.addEventListener('click', function () { vals[b.dataset.k] = Number(b.dataset.v); paint(); }); });
    var cp = $('#asCopy', m.el);
    if (cp) cp.addEventListener('click', function () { vals = Object.assign({}, prev.items); paint(); });
    paint();
  };
})(window);
