/* หน้าจอที่ 4: ตั้งค่าระบบและจับคู่รหัส (ผู้ดูแลระบบ) */
(function () {
  'use strict';
  var $ = UI.$, $$ = UI.$$, esc = UI.esc;
  var tab = 'conn';

  App.register('settings', {
    render: function (root) {
      root.innerHTML = '<div class="page-h"><h2>⚙️ ตั้งค่าระบบและจับคู่รหัส</h2></div>' +
        '<div class="tabs"><button data-t="conn">เชื่อมต่อ HOSxP & หน่วยบริการ</button><button data-t="map">จับคู่รหัสหัตถการและอัตราชดเชย</button><button data-t="rules">กลุ่มเป้าหมาย & เกณฑ์</button><button data-t="channel">ช่องทางนำส่ง & สิทธิ์ผู้ใช้</button></div><div id="sBody"></div>';
      $$('.tabs button', root).forEach(function (b) { b.addEventListener('click', function () { tab = b.dataset.t; paint(); }); });
      paint();
    }
  });

  async function paint() {
    $$('.tabs button').forEach(function (b) { b.classList.toggle('active', b.dataset.t === tab); });
    await App.reloadSys();
    ({ conn: conn, map: mapping, rules: rulesTab, channel: channel })[tab]($('#sBody'));
  }

  async function saveSys(patch, btn) {
    UI.busy(btn, true, 'บันทึก…');
    try {
      var r = await API.call('sys.save', patch);
      await App.reloadSys();
      UI.toast('บันทึกการตั้งค่าแล้ว', 'ประเมินเคสที่ยังไม่ส่งใหม่ ' + r.reevaluated + ' เคส', 'ok');
    } catch (e) { UI.toast('บันทึกไม่สำเร็จ', e.message, 'err'); }
    UI.busy(btn, false);
  }

  /* ---------- แท็บ 1 ---------- */
  function conn(box) {
    var c = App.sys.conn, s = App.sys.sys;
    box.innerHTML = '<div class="dash-grid">' +
      '<div class="card"><div class="card-h"><h3 class="grow">การเชื่อมต่อฐานข้อมูล HOSxP</h3><a class="btn btn-sm" href="/setup">✏️ แก้ไขการเชื่อมต่อ / Token</a></div><div class="card-b">' +
        '<dl class="kv"><dt>ชนิดฐานข้อมูล</dt><dd>' + (c.driver === 'postgres' ? 'PostgreSQL' : 'MySQL / MariaDB') + '</dd><dt>Server</dt><dd>' + esc(c.host) + ':' + esc(c.port) + '</dd>' +
        '<dt>Database</dt><dd>' + esc(c.database) + '</dd><dt>Username</dt><dd>' + esc(c.username) + '</dd><dt>Token</dt><dd class="mono">' + esc(String(c.token || '').slice(0, 5)) + '••••••••••</dd>' +
        '<dt>แก้ไขล่าสุด</dt><dd>' + UI.thaiDateTime(c.updatedAt) + '</dd></dl>' +
        '<div class="row" style="margin-top:12px"><button class="btn btn-blue btn-sm" id="cPing">🔌 ทดสอบ & วัด Latency</button><span id="cPingRes" class="small"></span></div></div></div>' +
      '<div class="card"><div class="card-h"><h3>หน่วยบริการ & แหล่งข้อมูล</h3></div><div class="card-b">' +
        '<div class="grid2"><label class="field"><span>รหัสสถานพยาบาล (Hcode)</span><input class="input" value="' + esc(s.hospCode) + '" disabled></label>' +
        '<label class="field"><span>ชื่อหน่วยบริการ</span><input class="input" id="sName" value="' + esc(s.hospName) + '"></label>' +
        '<label class="field"><span>ผู้รับผิดชอบ/ผู้ลงนาม</span><input class="input" id="sSigner" value="' + esc(s.signerName) + '"></label>' +
        '<label class="field"><span>ตำแหน่ง</span><input class="input" id="sSignerPos" value="' + esc(s.signerPosition) + '"></label></div>' +
        '<label class="field"><span>แหล่งข้อมูลงานกายภาพใน HOSxP</span><select class="input" id="sSrc">' +
          '<option value="physic">ทะเบียนกายภาพบำบัด (physic_plan_detail / physic_plan_ipd_detail)</option><option value="clinic">แผนกกายภาพ (ovst.main_dep) + หัตถการ ICD-9 ใน ovstdiag</option></select></label>' +
        '<label class="field" id="sDepWrap"><span>รหัสแผนกกายภาพบำบัด (main_dep) คั่นด้วย ,</span><input class="input" id="sDeps" value="' + esc(s.physioDeps) + '" placeholder="เช่น 018,045"></label>' +
        '<label class="row small"><input type="checkbox" id="sImc"' + (s.includeImcDischarge ? ' checked' : '') + '> ดึงผู้ป่วยใน IMC ที่จำหน่ายในช่วงวันที่ (ตาม PDx กลุ่ม IMC) มาคัดกรองด้วย แม้ยังไม่มีบริการกายภาพ</label>' +
        '<div style="margin-top:12px"><button class="btn btn-primary" id="sSave1">💾 บันทึก</button></div></div></div></div>';
    $('#sSrc').value = s.pullSource;
    var dep = function () { $('#sDepWrap').classList.toggle('hidden', $('#sSrc').value !== 'clinic'); };
    $('#sSrc').addEventListener('change', dep); dep();
    $('#cPing').addEventListener('click', async function () {
      UI.busy(this, true, '…');
      try { var r = await API.call('sys.ping', {}); $('#cPingRes').innerHTML = r.online ? '<span class="badge b-ok">ออนไลน์ ' + r.latency + ' ms</span>' : '<span class="badge b-err">' + esc(r.error) + '</span>'; } catch (e) { $('#cPingRes').textContent = e.message; }
      UI.busy(this, false);
    });
    $('#sSave1').addEventListener('click', function () {
      saveSys({ hospName: $('#sName').value, signerName: $('#sSigner').value, signerPosition: $('#sSignerPos').value, pullSource: $('#sSrc').value, physioDeps: $('#sDeps').value, includeImcDischarge: $('#sImc').checked }, this);
    });
  }

  /* ---------- แท็บ 2: Mapping ---------- */
  async function mapping(box) {
    box.innerHTML = '<div class="toolbar"><div class="row"><button class="btn btn-primary btn-sm" id="mAdd">＋ เพิ่มการจับคู่</button><button class="btn btn-sm" id="mHis">📥 เลือกจากรายการบริการใน HOSxP</button>' +
      '<button class="btn btn-blue btn-sm" id="mSync" title="ดึงรหัส F43 (PMR_CODE) และราคาล่าสุดจาก HOSxP รวมถึงรายการที่เพิ่มใหม่ใน HOSxP">🔄 อัปเดต PMR CODE จาก HOSxP</button>' +
      '<span class="grow"></span><button class="btn btn-sm" id="mImp">⬆ นำเข้า CSV</button><button class="btn btn-sm" id="mExp">⬇ ส่งออก CSV (เปิดด้วย Excel)</button></div></div>' +
      '<div class="toolbar"><div class="row"><span class="small muted" id="mInfo">กำลังนำเข้ารายการบริการที่เปิดใช้งานจาก HOSxP…</span><span class="grow"></span>' +
      '<label class="row small"><input type="checkbox" id="mOnlyMiss"> แสดงเฉพาะที่ยังไม่ระบุรหัส PMR</label><input class="input input-sm" id="mQ" placeholder="ค้นหารหัส/ชื่อ…" style="width:200px"></div></div>' +
      '<div class="card"><div class="tbl-wrap" style="max-height:calc(100vh - 320px)"><table class="tbl"><thead><tr><th>รหัส HOSxP</th><th>ชื่อใน HOSxP</th><th>รหัส PMR</th><th>ชื่อรายการเบิก</th><th>กลุ่มเป้าหมาย</th><th>ประเภทบริการ</th><th class="right">อัตราชดเชย</th><th class="right">ราคา HOSxP</th><th>ที่มา</th><th>ใช้งาน</th><th></th></tr></thead><tbody></tbody></table></div></div>';
    var rows = [], autoInfo = null, autoTimer = null;
    async function load() {
      // นำเข้าอัตโนมัติ: รายการบริการกายภาพที่เปิดใช้งานใน HOSxP ที่ยังไม่มีในตาราง
      try {
        var a = await API.call('map.auto', {});
        rows = a.mapping; autoInfo = a.auto;
        if (a.imported || a.updated) UI.toast('อัปเดตจาก HOSxP แล้ว', (a.imported ? 'เพิ่มใหม่ ' + a.imported + ' รายการ ' : '') + (a.updated ? 'อัปเดตรหัส/ราคา ' + a.updated + ' รายการ' : ''), 'ok', 4000);
      } catch (e) {
        var ml = await API.call('map.list', {}); rows = ml.mapping; autoInfo = ml.auto;
        UI.toast('นำเข้าจาก HOSxP ไม่สำเร็จ', e.message, 'warn');
      }
      draw();
    }
    var missing = function (m) { return !String(m.pmr_code || '').trim(); };
    function draw() {
      var miss = rows.filter(missing).length;
      var au = autoInfo ? '<div class="small" style="margin-bottom:4px">' +
          (autoInfo.ok === false ? '<span style="color:var(--err)">⚠ อัปเดตจาก HOSxP อัตโนมัติไม่สำเร็จ: ' + esc(autoInfo.error) + '</span>'
            : '<span style="color:var(--g-700)">🔄 อัปเดตตาม HOSxP อัตโนมัติทุก ' + autoInfo.everyMin + ' นาที</span>') +
          (autoInfo.at ? ' · ล่าสุด ' + esc(UI.thaiDateTime(autoInfo.at)) : '') + '</div>' : '';
      $('#mInfo', box).innerHTML = au + 'ทั้งหมด <b>' + rows.length + '</b> รายการ · ระบุรหัส PMR แล้ว <b>' + (rows.length - miss) + '</b> · ' +
        (miss ? '<span style="color:var(--err)">ยังไม่ระบุรหัส PMR <b>' + miss + '</b></span>' : 'ครบทุกรายการ') +
        ' · แก้เอง <b>' + rows.filter(function (m) { return m.manual; }).length + '</b> <span class="muted">(แถว "HOSxP" อัปเดตชื่อ รหัส F43 และราคาตาม HOSxP อัตโนมัติ)</span>';
      var only = $('#mOnlyMiss', box).checked, q = $('#mQ', box).value.trim().toLowerCase();
      $('tbody', box).innerHTML = rows.map(function (m, i) {
        if (only && !missing(m)) return '';
        if (q && (m.his_proc_code + ' ' + (m.his_proc_name || '') + ' ' + m.pmr_code + ' ' + (m.pmr_name || '')).toLowerCase().indexOf(q) < 0) return '';
        return '<tr><td class="mono">' + esc(m.his_proc_code) + '</td><td>' + esc(m.his_proc_name || '') + '</td><td class="mono">' + (missing(m) ? '<span class="badge b-err">ยังไม่ระบุ</span>' : '<b>' + esc(m.pmr_code) + '</b>') + '</td><td>' + esc(m.pmr_name || '') + '</td>' +
          '<td>' + esc(App.groupLabel(m.target_group)) + '</td><td>' + esc(m.service_setting) + '</td><td class="right">' + UI.money(m.tariff_amount) + '</td><td class="right muted">' + (m.his_price === null || m.his_price === undefined ? '-' : UI.money(m.his_price)) + '</td>' +
          '<td>' + (m.manual ? '<span class="badge b-orange" title="ผู้ใช้แก้เอง — ไม่ถูกทับด้วยค่าจาก HOSxP">✎ แก้เอง</span>' : '<span class="badge b-green" title="อัปเดตตาม HOSxP อัตโนมัติ">HOSxP</span>') + '</td>' +
          '<td>' + (m.is_active ? '✔' : '<span class="muted">ปิด</span>') + '</td>' +
          '<td class="nowrap"><button class="btn btn-sm" data-ed="' + i + '">แก้ไข</button> ' + (m.manual ? '<button class="btn btn-sm" data-rs="' + m.id + '" title="กลับไปใช้รหัส F43 และราคาจาก HOSxP">↺ ใช้ค่า HOSxP</button> ' : '') + '<button class="btn btn-sm btn-danger" data-del="' + m.id + '">ลบ</button></td></tr>';
      }).join('') || '<tr><td colspan="11"><div class="empty"><div class="ic">🔗</div>ยังไม่มีการจับคู่รหัส — เคสทั้งหมดจะติด Error "ยังไม่ได้จับคู่รหัส PMR"</div></td></tr>';
      $$('[data-ed]', box).forEach(function (b) { b.addEventListener('click', function () { editMap(rows[Number(b.dataset.ed)]); }); });
      $$('[data-rs]', box).forEach(function (b) { b.addEventListener('click', async function () {
        if (!(await UI.confirm('กลับไปใช้ค่าจาก HOSxP?', 'รหัส PMR และอัตราชดเชยของแถวนี้จะถูกแทนด้วยรหัส F43 และราคาใน HOSxP', 'ใช้ค่า HOSxP'))) return;
        try { rows = (await API.call('map.reset', { id: Number(b.dataset.rs) })).mapping; draw(); UI.toast('ใช้ค่าจาก HOSxP แล้ว', '', 'ok', 1500); } catch (e) { UI.toast('ผิดพลาด', e.message, 'err'); }
      }); });
      $$('[data-del]', box).forEach(function (b) { b.addEventListener('click', async function () {
        if (!(await UI.confirm('ลบการจับคู่?', 'เคสที่ยังไม่ส่งจะถูกตรวจสอบใหม่', 'ลบ', 'btn-danger'))) return;
        rows = (await API.call('map.delete', { id: Number(b.dataset.del) })).mapping; draw();
      }); });
    }
    function editMap(m) {
      m = m || { service_setting: 'OPD', target_group: 'GENERAL', is_active: 1, tariff_amount: 0 };
      var groups = [['GENERAL', 'ทั่วไป (ทุกกลุ่ม)']].concat((App.sys.sys.targetGroups || []).map(function (g) { return [g.key, g.label]; }));
      var d = UI.modal(m.id ? 'แก้ไขการจับคู่รหัส' : 'เพิ่มการจับคู่รหัส',
        '<div class="grid2"><label class="field"><span>รหัสใน HOSxP *</span><input class="input" id="eHis" value="' + esc(m.his_proc_code || '') + '"></label><label class="field"><span>ชื่อใน HOSxP' + (m.id ? ' (ตาม HOSxP อัตโนมัติ)' : '') + '</span><input class="input" id="eHisN" value="' + esc(m.his_proc_name || '') + '"' + (m.id ? ' readonly style="background:var(--g-50)"' : '') + '></label>' +
        '<label class="field"><span>รหัส PMR / รหัสเบิก *</span><input class="input" id="ePmr" value="' + esc(m.pmr_code || '') + '"></label><label class="field"><span>ชื่อรายการเบิก</span><input class="input" id="ePmrN" value="' + esc(m.pmr_name || '') + '"></label>' +
        '<label class="field"><span>กลุ่มเป้าหมาย</span><select class="input" id="eGrp">' + groups.map(function (g) { return '<option value="' + g[0] + '"' + (g[0] === m.target_group ? ' selected' : '') + '>' + esc(g[1]) + '</option>'; }).join('') + '</select></label>' +
        '<label class="field"><span>ประเภทบริการ</span><select class="input" id="eSet">' + Object.keys(App.sys.settings).map(function (k) { return '<option value="' + k + '"' + (k === m.service_setting ? ' selected' : '') + '>' + esc(App.sys.settings[k]) + '</option>'; }).join('') + '</select></label>' +
        '<label class="field"><span>อัตราชดเชย (บาท/ครั้ง)' + (m.his_price ? ' · ราคาใน HOSxP ' + UI.money(m.his_price) : '') + '</span><input type="number" step="0.01" class="input" id="eAmt" value="' + esc(m.tariff_amount) + '"></label>' +
        '<label class="field"><span>&nbsp;</span><label class="row"><input type="checkbox" id="eAct"' + (m.is_active ? ' checked' : '') + '> ใช้งาน</label></label></div>' +
        '<div class="small muted">หนึ่งรหัส HOSxP ตั้งได้หลายแถวตามประเภทบริการ (เช่น ในโรงพยาบาล vs เยี่ยมบ้าน ซึ่งอัตราเบิกต่างกัน)<br>ถ้าแก้รหัส PMR หรืออัตราชดเชย แถวนี้จะเป็น "แก้เอง" และไม่ถูกทับด้วยค่าจาก HOSxP อีก (กด ↺ ใช้ค่า HOSxP เพื่อกลับไปใช้ค่าจาก HOSxP)</div>',
        [{ label: 'ยกเลิก' }, { label: '💾 บันทึก', cls: 'btn-primary', onClick: async function () {
          rows = (await API.call('map.save', { mapping: { id: m.id, his_proc_code: $('#eHis', d.el).value, his_proc_name: $('#eHisN', d.el).value, pmr_code: $('#ePmr', d.el).value, pmr_name: $('#ePmrN', d.el).value,
            target_group: $('#eGrp', d.el).value, service_setting: $('#eSet', d.el).value, tariff_amount: $('#eAmt', d.el).value, is_active: $('#eAct', d.el).checked } })).mapping;
          draw(); UI.toast('บันทึกแล้ว', '', 'ok', 1500);
        } }], { width: 640 });
    }
    $('#mAdd').addEventListener('click', function () { editMap(null); });
    $('#mOnlyMiss').addEventListener('change', draw);
    $('#mQ').addEventListener('input', draw);
    // อัปเดตทันทีจาก HOSxP: เพิ่มรายการใหม่ + อัปเดตรหัส F43/ราคา ของแถวที่มาจาก HOSxP (แถว "แก้เอง" ไม่ถูกทับ)
    clearInterval(autoTimer);
    autoTimer = setInterval(async function () {
      if (!document.body.contains(box) || !$('#mInfo', box)) return clearInterval(autoTimer);
      if (document.hidden || document.querySelector('.modal-bg')) return;
      try { var ml = await API.call('map.list', {}); rows = ml.mapping; autoInfo = ml.auto; draw(); } catch (e) { /* เงียบ */ }
    }, 60 * 1000);
    $('#mSync').addEventListener('click', async function () {
      var btn = this, before = rows.filter(function (m) { return String(m.pmr_code || '').trim(); }).length;
      UI.busy(btn, true, 'กำลังอัปเดตจาก HOSxP…');
      try {
        var a = await API.call('map.auto', {});
        rows = a.mapping; autoInfo = a.auto; draw();
        var after = rows.filter(function (m) { return String(m.pmr_code || '').trim(); }).length;
        var manual = rows.filter(function (m) { return m.manual; }).length;
        UI.toast(a.imported || a.updated ? 'อัปเดต PMR CODE จาก HOSxP แล้ว' : 'ข้อมูลตรงกับ HOSxP แล้ว',
          'รายการใน HOSxP ' + UI.num(a.total) + ' · เพิ่มใหม่ ' + UI.num(a.imported || 0) + ' · อัปเดต ' + UI.num(a.updated || 0) +
          (a.deviceRemoved ? '\nตัดรายการกายอุปกรณ์ออก ' + UI.num(a.deviceRemoved) + ' รายการ' : '') + '\nมี PMR CODE ' + UI.num(before) + ' → ' + UI.num(after) + ' รายการ' + (manual ? '\n(แถว "แก้เอง" ' + manual + ' รายการ ไม่ถูกทับ)' : ''),
          'ok', 6000);
      } catch (e) { UI.toast('อัปเดตจาก HOSxP ไม่สำเร็จ', e.message, 'err'); }
      UI.busy(btn, false);
    });
    $('#mHis').addEventListener('click', async function () {
      UI.busy(this, true, 'โหลด…');
      try {
        var items = (await API.call('his.items', {})).items;
        var mapped = new Set(rows.map(function (r) { return r.his_proc_code; }));
        var d = UI.modal('รายการบริการกายภาพใน HOSxP (' + items.length + ')', '<input class="input input-sm" id="hq" placeholder="ค้นหา…" style="margin-bottom:8px"><div class="tbl-wrap" style="max-height:55vh"><table class="tbl"><thead><tr><th>รหัส</th><th>ชื่อ</th><th>REHAB code</th><th></th></tr></thead><tbody></tbody></table></div>', [{ label: 'ปิด' }], { width: 760 });
        var drawItems = function () {
          var q = $('#hq', d.el).value.toLowerCase();
          $('tbody', d.el).innerHTML = items.filter(function (x) { return !q || (x.code + ' ' + x.name).toLowerCase().indexOf(q) >= 0; }).slice(0, 400).map(function (x, i) {
            return '<tr><td class="mono">' + esc(x.code) + '</td><td>' + esc(x.name) + '</td><td class="mono">' + esc(x.rehab) + '</td><td>' + (mapped.has(x.code) ? '<span class="badge b-ok">จับคู่แล้ว</span>' : '<button class="btn btn-sm" data-pick="' + esc(x.code) + '">จับคู่</button>') + '</td></tr>';
          }).join('');
          $$('[data-pick]', d.el).forEach(function (b) { b.addEventListener('click', function () {
            var x = items.find(function (y) { return y.code === b.dataset.pick; });
            d.close(); editMap({ his_proc_code: x.code, his_proc_name: x.name, pmr_code: x.rehab, service_setting: 'OPD', target_group: 'GENERAL', is_active: 1, tariff_amount: 0 });
          }); });
        };
        $('#hq', d.el).addEventListener('input', drawItems); drawItems();
      } catch (e) { UI.toast('โหลดรายการจาก HOSxP ไม่สำเร็จ', e.message, 'err'); }
      UI.busy(this, false);
    });
    var HEAD = ['his_proc_code', 'his_proc_name', 'pmr_code', 'pmr_name', 'target_group', 'service_setting', 'tariff_amount', 'is_active'];
    $('#mExp').addEventListener('click', function () { UI.csvDownload('pmr_code_mapping.csv', HEAD, rows.map(function (m) { return HEAD.map(function (h) { return m[h]; }); })); });
    $('#mImp').addEventListener('click', async function () {
      var f = await UI.readFile('.csv');
      if (!f) return;
      var data = UI.parseCsv(f.text).map(function (r) { r.is_active = !/^(0|n|no|false)$/i.test(r.is_active || '1'); return r; });
      try {
        var r = await API.call('map.import', { rows: data });
        rows = r.mapping; draw();
        UI.toast('นำเข้าแล้ว ' + r.imported + ' แถว', r.errors.slice(0, 5).join('\n'), r.errors.length ? 'warn' : 'ok', 6000);
      } catch (e) { UI.toast('นำเข้าไม่สำเร็จ', e.message, 'err'); }
    });
    load();
  }

  /* ---------- แท็บ 3: กลุ่มเป้าหมาย & เกณฑ์ ---------- */
  function rulesTab(box) {
    var s = App.sys.sys;
    var groups = JSON.parse(JSON.stringify(s.targetGroups || []));
    box.innerHTML = '<div class="dash-grid"><div class="card"><div class="card-h"><h3 class="grow">กลุ่มเป้าหมาย (คัดกรองอัตโนมัติจาก ICD-10)</h3><button class="btn btn-sm" id="gAdd">＋ เพิ่มกลุ่ม</button></div><div class="card-b"><table class="tbl"><thead><tr><th>รหัสกลุ่ม</th><th>ชื่อ</th><th>IMC</th><th>prefix ICD-10 (คั่นด้วย ,)</th><th></th></tr></thead><tbody id="gBody"></tbody></table>' +
      '<div class="small muted" style="margin-top:8px">ระบบตรวจ PDx ก่อน แล้วจึงตรวจรหัสวินิจฉัยร่วม ตามลำดับกลุ่มด้านบน · ไม่ตรงกลุ่มใด = ทั่วไป</div></div></div>' +
      '<div class="card"><div class="card-h"><h3>เกณฑ์เบิกจ่าย & การแจ้งเตือน</h3></div><div class="card-b">' +
        '<label class="field"><span>กรอบเวลาฟื้นฟู IMC นับจากวันจำหน่าย (วัน)</span><input type="number" class="input" id="rWin" value="' + esc(s.imcWindowDays) + '"></label>' +
        '<label class="field"><span>แจ้งเตือนเมื่อเหลือน้อยกว่า (วัน)</span><input type="number" class="input" id="rAlert" value="' + esc(s.alertDays) + '"></label>' +
        '<label class="field"><span>สิทธิที่เบิกได้ (hipdata_code คั่นด้วย , เว้นว่าง = ทุกสิทธิ)</span><input class="input" id="rRights" value="' + esc(s.claimRights) + '"></label>' +
        '<div class="small muted">อัตราชดเชยกำหนดในแท็บ "จับคู่รหัสหัตถการและอัตราชดเชย" แยกตามประเภทบริการ</div></div></div></div>' +
      '<div style="margin-top:12px"><button class="btn btn-primary" id="rSave">💾 บันทึกกลุ่มเป้าหมายและเกณฑ์</button></div>';
    function draw() {
      $('#gBody').innerHTML = groups.map(function (g, i) {
        return '<tr><td><input class="input input-sm mono" data-g="' + i + '" data-f="key" value="' + esc(g.key) + '" style="width:120px"></td><td><input class="input input-sm" data-g="' + i + '" data-f="label" value="' + esc(g.label) + '"></td>' +
          '<td class="center"><input type="checkbox" data-g="' + i + '" data-f="imc"' + (g.imc ? ' checked' : '') + '></td><td><input class="input input-sm mono" data-g="' + i + '" data-f="prefixes" value="' + esc((g.prefixes || []).join(',')) + '"></td>' +
          '<td><button class="btn btn-sm btn-ghost" data-rm="' + i + '">🗑</button></td></tr>';
      }).join('');
      $$('[data-g]', box).forEach(function (el) { el.addEventListener('change', function () {
        var g = groups[Number(el.dataset.g)], f = el.dataset.f;
        g[f] = f === 'imc' ? el.checked : (f === 'prefixes' ? el.value.split(',').map(function (x) { return x.trim().toUpperCase(); }).filter(Boolean) : el.value);
      }); });
      $$('[data-rm]', box).forEach(function (b) { b.addEventListener('click', function () { groups.splice(Number(b.dataset.rm), 1); draw(); }); });
    }
    $('#gAdd').addEventListener('click', function () { groups.push({ key: 'NEW_GROUP', label: 'กลุ่มใหม่', imc: false, prefixes: [] }); draw(); });
    $('#rSave').addEventListener('click', function () { saveSys({ targetGroups: groups, imcWindowDays: $('#rWin').value, alertDays: $('#rAlert').value, claimRights: $('#rRights').value }, this); });
    draw();
  }

  /* ---------- แท็บ 4: ช่องทางนำส่ง & สิทธิ์ ---------- */
  async function channel(box) {
    var s = App.sys.sys;
    box.innerHTML = '<div class="dash-grid"><div class="card"><div class="card-h"><h3>ช่องทางนำส่งข้อมูล</h3></div><div class="card-b">' +
      '<label class="field"><span>รูปแบบการนำส่ง</span><select class="input" id="xMode"><option value="file">ไฟล์ (Excel / CSV / TXT / ZIP)</option><option value="api">API</option><option value="both">ทั้งสองแบบ</option></select></label>' +
      '<label class="field"><span>โฟลเดอร์ปลายทางสำหรับไฟล์ส่งออก (บนเครื่องเซิร์ฟเวอร์ · เว้นว่าง = ./exports)</span><input class="input" id="xDir" value="' + esc(s.outputDir) + '" placeholder="เช่น D:\\PMR_Export"></label>' +
      '<label class="field"><span>API Endpoint ปลายทาง (POST JSON)</span><input class="input" id="xApi" value="' + esc(s.apiEndpoint) + '" placeholder="https://..."></label>' +
      '<label class="field"><span>API Token / Credential (ส่งเป็น Bearer)</span><input class="input" type="password" id="xTok" value="' + esc(s.apiToken) + '" autocomplete="new-password"></label>' +
      '<div class="small muted">ระบบจะส่ง <span class="mono">{ hcode, batch_code, template, records:[...] }</span> และอ่านผลรายเคสจาก <span class="mono">results[]</span> ({ ref/case_id, status, code, message }) ถ้ามี</div>' +
      '<div style="margin-top:12px"><button class="btn btn-primary" id="xSave">💾 บันทึก</button></div></div></div>' +
      '<div class="card"><div class="card-h"><h3 class="grow">สิทธิ์ผู้ใช้งาน (RBAC)</h3></div><div class="card-b">' +
      '<div class="row" style="margin-bottom:10px"><input class="input input-sm" id="uName" placeholder="ชื่อผู้ใช้ (officer_login_name)" style="width:200px"><select class="input input-sm" id="uRole" style="width:auto"></select><button class="btn btn-sm btn-primary" id="uAdd">กำหนดสิทธิ์</button></div>' +
      '<table class="tbl"><thead><tr><th>ผู้ใช้</th><th>ชื่อ</th><th>สิทธิ์</th><th></th></tr></thead><tbody id="uBody"></tbody></table>' +
      '<div class="small muted" style="margin-top:8px">นักกายภาพบำบัด: ดึง/ดู/บันทึกเคสและแบบประเมิน · เจ้าหน้าที่เคลม/หัวหน้างาน: + ส่งออก ติดตามผล จัดการเคสตีกลับ ดู Audit · ผู้ดูแลระบบ: + ตั้งค่า Mapping และสิทธิ์<br>ผู้ใช้ใหม่ที่เข้าระบบครั้งแรกจะได้สิทธิ์นักกายภาพบำบัด · ผู้ดูแลระบบกำหนดจาก HOSxP: ผู้ที่อยู่ในกลุ่มที่มีสิทธิ์งาน "ผู้ดูแล : ตั้งค่าระบบ" (officer_task_id 77) ตรวจทุกครั้งที่เข้าระบบ</div></div></div></div>';
    $('#xMode').value = s.exportMode;
    $('#xSave').addEventListener('click', function () { saveSys({ exportMode: $('#xMode').value, outputDir: $('#xDir').value, apiEndpoint: $('#xApi').value, apiToken: $('#xTok').value }, this); });
    // ADMIN มาจากสิทธิ์งาน 77 ใน HOSxP เท่านั้น — ไม่ให้เลือกในแอป
    var roleOpts = function (sel) { return Object.keys(App.ROLE_LABEL).filter(function (k) { return k !== 'ADMIN'; }).map(function (k) { return '<option value="' + k + '"' + (k === sel ? ' selected' : '') + '>' + App.ROLE_LABEL[k] + '</option>'; }).join(''); };
    $('#uRole').innerHTML = roleOpts('THERAPIST');
    function drawUsers(list) {
      $('#uBody').innerHTML = list.map(function (u) {
        var roleCell = u.role === 'ADMIN'
          ? '<span class="badge b-green">ผู้ดูแลระบบ (สิทธิ์งาน 77 ใน HOSxP)</span>'
          : '<select class="input input-sm" data-u="' + esc(u.username) + '">' + roleOpts(u.role) + '</select>';
        return '<tr><td class="mono">' + esc(u.username) + '</td><td>' + esc(u.display_name || '') + '</td><td>' + roleCell + '</td>' +
          '<td><button class="btn btn-sm btn-ghost" data-ud="' + esc(u.username) + '">🗑</button></td></tr>';
      }).join('');
      $$('[data-u]', box).forEach(function (sel) { sel.addEventListener('change', async function () {
        try { drawUsers((await API.call('users.save', { username: sel.dataset.u, role: sel.value })).users); UI.toast('เปลี่ยนสิทธิ์แล้ว', sel.dataset.u, 'ok', 1500); } catch (e) { UI.toast('ผิดพลาด', e.message, 'err'); }
      }); });
      $$('[data-ud]', box).forEach(function (b) { b.addEventListener('click', async function () {
        try { drawUsers((await API.call('users.delete', { username: b.dataset.ud })).users); } catch (e) { UI.toast('ผิดพลาด', e.message, 'err'); }
      }); });
    }
    $('#uAdd').addEventListener('click', async function () {
      try { drawUsers((await API.call('users.save', { username: $('#uName').value, role: $('#uRole').value })).users); $('#uName').value = ''; } catch (e) { UI.toast('ผิดพลาด', e.message, 'err'); }
    });
    try { drawUsers((await API.call('users.list', {})).users); } catch (e) { $('#uBody').innerHTML = '<tr><td colspan="4">' + esc(e.message) + '</td></tr>'; }
  }
})();
