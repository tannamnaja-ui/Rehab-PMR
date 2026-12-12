/* หน้าเข้าสู่ระบบ: officer (username/password) จาก HOSxP เท่านั้น */
(function () {
  'use strict';
  var $ = UI.$, BOOT = API.boot;

  // ล้าง cookie BMS Session เดิม (ยกเลิกการเข้าด้วย BMS Session แล้ว)
  document.cookie = 'bms-session-id=; Max-Age=0; Path=/';

  function showErr(msg) { var el = $('#loginErr'); el.textContent = msg; el.classList.toggle('hidden', !msg); }

  function goApp(r) {
    API.setSession(r.session, r.user);
    location.href = '/app';
  }

  if (BOOT.hosp) $('#hospLine').textContent = 'งานเวชศาสตร์ฟื้นฟูและกายภาพบำบัด · ' + (BOOT.hospName || 'รหัสสถานพยาบาล ' + BOOT.hosp);
  if (BOOT.setup) {
    $('#stDot').className = 'dot err';
    $('#stText').textContent = 'ยังไม่ได้ตั้งค่าการเชื่อมต่อ — กรุณากด "ตั้งค่าการเชื่อมต่อ"';
  } else {
    $('#stDot').className = 'dot ok';
    $('#stText').textContent = BOOT.db ? 'เชื่อมต่อฐานข้อมูลแล้ว (' + BOOT.db.driver + ' · ' + BOOT.db.host + ')' : 'ตั้งค่าการเชื่อมต่อแล้ว';
  }

  var eye = $('#btnEye');
  if (eye) eye.addEventListener('click', function () {
    var p = $('#password');
    p.type = p.type === 'password' ? 'text' : 'password';
    eye.textContent = p.type === 'password' ? '👁' : '🙈';
  });

  $('#frmLogin').addEventListener('submit', async function (e) {
    e.preventDefault();
    showErr('');
    if (BOOT.setup) return showErr('กรุณาตั้งค่าการเชื่อมต่อฐานข้อมูลก่อน');
    var btn = $('#btnLogin');
    UI.busy(btn, true, 'กำลังตรวจสอบ…');
    try {
      goApp(await API.call('auth.login', { username: $('#username').value, password: $('#password').value }));
    } catch (err) { showErr(err.message); UI.busy(btn, false); }
  });

  // ลิงก์เก่าที่มี ?bms-session-id= → ลบออกจาก URL (ไม่ใช้แล้ว)
  var url = new URL(location.href);
  if (url.searchParams.has('bms-session-id')) {
    url.searchParams.delete('bms-session-id');
    history.replaceState(null, '', url.pathname + (url.search || '') + url.hash);
  }

  if (API.session()) {
    // มี session เดิมอยู่แล้ว → ตรวจสอบแล้วเข้าระบบต่อ
    API.call('auth.me', {}).then(function () { location.href = '/app'; }).catch(function () { API.setSession(''); $('#username').focus(); });
  } else {
    $('#username').focus();
  }
})();
