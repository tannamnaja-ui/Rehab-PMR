/* หน้าจอที่ 3: รายงานและแดชบอร์ด */
(function () {
  'use strict';
  var $ = UI.$, $$ = UI.$$, esc = UI.esc;
  var C_INIT = '#257de0', C_CUR = '#f47230';   // ผ่าน validate_palette (light) แล้ว

  App.register('dashboard', {
    render: function (root) {
      var canReport = App.can('CLAIM,ADMIN');
      root.innerHTML = '<div class="page-h"><h2>📊 รายงานและแดชบอร์ด</h2><span class="grow"></span>' +
        '<div class="row no-print"><label class="inl small">ตั้งแต่ <input type="date" class="input input-sm" id="dFrom" value="' + App.range.from + '"></label>' +
        '<label class="inl small">ถึง <input type="date" class="input input-sm" id="dTo" value="' + App.range.to + '"></label>' +
        (canReport ? '<button class="btn btn-sm" id="dXlsx">⬇ รายงาน Excel</button>' : '') + '<button class="btn btn-sm" id="dPrint">🖨 พิมพ์ / PDF</button></div></div>' +
        '<div id="dBody"><div class="empty"><span class="spin dark"></span></div></div>';
      $('#dFrom').addEventListener('change', function () { App.range.from = this.value; load(); });
      $('#dTo').addEventListener('change', function () { App.range.to = this.value; load(); });
      $('#dPrint').addEventListener('click', function () { window.print(); });
      if (canReport) $('#dXlsx').addEventListener('click', async function () {
        UI.busy(this, true, '…');
        try { API.download((await API.call('export.report', { from: App.range.from, to: App.range.to })).file); } catch (e) { UI.toast('ออกรายงานไม่สำเร็จ', e.message, 'err'); }
        UI.busy(this, false);
      });
      load();
    }
  });

  async function load() {
    var box = $('#dBody');
    try {
      var d = await API.call('dash.summary', { from: App.range.from, to: App.range.to });
      var k = d.kpi;
      box.innerHTML =
        '<div class="kpis">' +
          kpi('เคสกายภาพทั้งหมดในรอบ', UI.num(k.total), UI.num(k.patients) + ' ราย · ส่งออกแล้ว ' + UI.num(k.exported + k.accepted)) +
          kpi('อัตราความพร้อมส่งออก', k.readyPct + '%', 'พร้อม ' + UI.num(k.valid) + ' · ควรตรวจ ' + UI.num(k.warning) + ' · ไม่ครบ ' + UI.num(k.error)) +
          kpi('IMC ใกล้ครบกำหนด 6 เดือน', UI.num(k.imcNear), 'เหลือไม่เกิน ' + (App.sys.sys.alertDays || 30) + ' วัน') +
          kpi('ประมาณการยอดเบิกชดเชย', UI.money(k.amount), 'พร้อมส่ง ' + UI.money(k.amountReady) + ' · ตีกลับ ' + UI.num(k.rejected) + ' เคส') +
        '</div>' +
        '<div class="dash-grid">' +
          '<div class="card"><div class="card-h"><h3 class="grow">คะแนน Barthel Index เฉลี่ย แรกรับ vs ล่าสุด แยกตามกลุ่มโรค</h3>' +
            '<div class="legend"><span><i style="background:' + C_INIT + '"></i>แรกรับ</span><span><i style="background:' + C_CUR + '"></i>ล่าสุด</span></div></div>' +
            '<div class="card-b" id="chart"></div>' +
            '<div class="card-b" style="padding-top:0"><table class="tbl"><thead><tr><th>กลุ่ม</th><th class="right">เคส</th><th class="right">ราย</th><th class="right">แรกรับ</th><th class="right">ล่าสุด</th><th class="right">ADL Gain</th><th class="right">ยอดประมาณการ</th></tr></thead><tbody>' +
              d.byGroup.map(function (g) {
                return '<tr><td>' + esc(g.label) + '</td><td class="right">' + g.count + '</td><td class="right">' + g.patients + '</td><td class="right">' + fmt(g.bInit) + '</td><td class="right">' + fmt(g.bCur) + '</td>' +
                  '<td class="right">' + (g.gain === null ? '-' : '<b style="color:var(--ok)">' + (g.gain >= 0 ? '+' : '') + g.gain + '</b>') + '</td><td class="right">' + UI.money(g.amount) + '</td></tr>';
              }).join('') + '</tbody></table><div class="small muted" style="margin-top:6px">ค่าเฉลี่ยคิดจากเคสที่มีคะแนน · ADL Gain = ล่าสุด − แรกรับ (เฉพาะเคสที่มีครบทั้งสองครั้ง)</div></div></div>' +
          '<div class="stack">' +
            '<div class="card"><div class="card-h"><h3>⏳ IMC ใกล้ครบกรอบเวลาฟื้นฟู</h3></div><div class="tbl-wrap" style="max-height:260px"><table class="tbl"><thead><tr><th>HN</th><th>ชื่อ</th><th>กลุ่ม</th><th>ครบกำหนด</th><th class="right">เหลือ</th></tr></thead><tbody>' +
              (d.imcNearList.map(function (r) {
                return '<tr class="clickable" data-case="' + r.id + '"><td>' + esc(r.hn) + '</td><td>' + esc(r.name || '') + '</td><td class="small">' + esc(r.group) + '</td><td>' + UI.thaiDate(r.deadline) + '</td><td class="right"><span class="badge b-orange">' + r.left + ' วัน</span></td></tr>';
              }).join('') || '<tr><td colspan="5" class="center muted">ไม่มีเคสใกล้ครบกำหนด</td></tr>') + '</tbody></table></div></div>' +
            '<div class="card"><div class="card-h"><h3>แยกตามสิทธิการรักษา</h3></div><table class="tbl"><thead><tr><th>สิทธิ</th><th class="right">เคส</th><th class="right">ยอดประมาณการ</th></tr></thead><tbody>' +
              d.byRight.map(function (r) { return '<tr><td>' + esc(r.key) + '</td><td class="right">' + r.count + '</td><td class="right">' + UI.money(r.amount) + '</td></tr>'; }).join('') + '</tbody></table></div>' +
          '</div>' +
        '</div>' +
        '<div class="card" style="margin-top:12px"><div class="card-h"><h3>สรุปผลงานแยกตามนักกายภาพบำบัด / ผู้ให้บริการ</h3></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>ผู้ให้บริการ</th><th>ใบประกอบวิชาชีพ</th><th class="right">เคส</th><th class="right">ผ่านเกณฑ์</th><th class="right">ข้อมูลไม่ครบ</th><th class="right">ยอดประมาณการ</th></tr></thead><tbody>' +
          (d.byProvider.map(function (p) {
            return '<tr><td>' + esc(p.name) + '</td><td>' + (p.license ? esc(p.license) : '<span class="badge b-err">ไม่มี</span>') + '</td><td class="right">' + p.count + '</td><td class="right">' + p.valid + '</td><td class="right">' + (p.error ? '<span class="badge b-err">' + p.error + '</span>' : 0) + '</td><td class="right">' + UI.money(p.amount) + '</td></tr>';
          }).join('') || '<tr><td colspan="6" class="center muted">ไม่มีข้อมูล</td></tr>') + '</tbody></table></div></div>';
      chart($('#chart'), d.byGroup.filter(function (g) { return g.bInit !== null; }));
      $$('[data-case]', box).forEach(function (tr) { tr.addEventListener('click', function () { App.go('queue', { status: 'ALL', select: Number(tr.dataset.case) }); }); });
    } catch (e) { box.innerHTML = '<div class="alert alert-err">' + esc(e.message) + '</div>'; }
  }

  function kpi(l, v, s) { return '<div class="card kpi"><div class="lbl">' + l + '</div><div class="val">' + v + '</div><div class="sub">' + s + '</div></div>'; }
  function fmt(v) { return v === null || v === undefined ? '-' : v; }

  /** กราฟแท่งแนวนอนแบบกลุ่ม (0–20) แรกรับ vs ล่าสุด */
  function chart(el, groups) {
    if (!groups.length) { el.innerHTML = '<div class="empty small">ยังไม่มีคะแนน Barthel ในช่วงนี้</div>'; return; }
    var W = Math.max(380, el.clientWidth - 4), labelW = 130, padR = 36, barH = 14, gap = 2, rowH = barH * 2 + gap + 18, top = 8, axisH = 22;
    var H = top + groups.length * rowH + axisH;
    var x = function (v) { return labelW + (W - labelW - padR) * (v / 20); };
    var svg = '<svg width="' + W + '" height="' + H + '" style="display:block;font-family:inherit">';
    [0, 5, 10, 15, 20].forEach(function (t) {
      svg += '<line x1="' + x(t) + '" x2="' + x(t) + '" y1="' + top + '" y2="' + (H - axisH) + '" stroke="#e6efe9" stroke-width="1"/>' +
        '<text x="' + x(t) + '" y="' + (H - 6) + '" font-size="11" fill="#8ea597" text-anchor="middle">' + t + '</text>';
    });
    groups.forEach(function (g, i) {
      var y = top + i * rowH + 6;
      svg += '<text x="' + (labelW - 10) + '" y="' + (y + barH + 4) + '" font-size="12.5" fill="#2c463a" text-anchor="end">' + esc(g.label) + '</text>';
      [[g.bInit, C_INIT, 'แรกรับ'], [g.bCur, C_CUR, 'ล่าสุด']].forEach(function (s, j) {
        if (s[0] === null) return;
        var yy = y + j * (barH + gap), w = Math.max(2, x(s[0]) - labelW);
        var tip = esc(g.label) + ' · ' + s[2] + ' ' + s[0] + '/20 (' + g.count + ' เคส)' + (g.gain !== null ? ' · ADL Gain ' + (g.gain >= 0 ? '+' : '') + g.gain : '');
        // ปลายแท่งมน 4px ฝั่งค่า ฐานแท่งตรงชิดแกน
        svg += '<path d="M' + labelW + ',' + yy + ' h' + (w - 4) + ' a4,4 0 0 1 4,4 v' + (barH - 8) + ' a4,4 0 0 1 -4,4 h' + -(w - 4) + 'z" fill="' + s[1] + '"/>' +
          '<rect x="' + labelW + '" y="' + (yy - 1) + '" width="' + (W - labelW) + '" height="' + (barH + 2) + '" fill="transparent" data-tip="' + tip + '"/>' +
          '<text x="' + (labelW + w + 5) + '" y="' + (yy + barH - 3) + '" font-size="11.5" fill="#5b7568">' + s[0] + '</text>';
      });
    });
    el.innerHTML = svg + '</svg>';
    var tipEl = document.querySelector('.chart-tip') || document.body.appendChild(Object.assign(document.createElement('div'), { className: 'chart-tip hidden' }));
    $$('[data-tip]', el).forEach(function (r) {
      r.addEventListener('mousemove', function (e) { tipEl.textContent = r.getAttribute('data-tip'); tipEl.classList.remove('hidden'); tipEl.style.left = (e.clientX + 14) + 'px'; tipEl.style.top = (e.clientY + 12) + 'px'; });
      r.addEventListener('mouseleave', function () { tipEl.classList.add('hidden'); });
    });
  }
})();
