/* ตัวเรียก API — เข้ารหัสคำขอ/คำตอบด้วย token ของสถานพยาบาล และซ่อนเส้นทางจริง */
(function (global) {
  'use strict';
  var BOOT = global.__BOOT || {};
  var SESS = 'rpmr.session', USER = 'rpmr.user';

  function session() { try { return localStorage.getItem(SESS) || ''; } catch (e) { return ''; } }
  function setSession(tok, user) {
    try {
      if (tok) { localStorage.setItem(SESS, tok); localStorage.setItem(USER, JSON.stringify(user || {})); }
      else { localStorage.removeItem(SESS); localStorage.removeItem(USER); }
    } catch (e) {}
  }
  function currentUser() { try { return JSON.parse(localStorage.getItem(USER) || 'null'); } catch (e) { return null; } }

  /** เรียก endpoint ตามชื่อเชิงตรรกะ — ชื่อจริงถูกแปลงเป็นรหัสที่เข้ารหัสไว้ */
  async function call(name, payload) {
    var rid = (BOOT.r || {})[name];
    if (!rid) throw new Error('ไม่รู้จักปลายทาง: ' + name);
    var key = BOOT.k || '';
    var sealed = global.RCrypto.seal(Object.assign({}, payload || {}, { _s: session(), _t: Date.now() }), key);
    var res;
    try {
      res = await fetch((BOOT.ep || '/q/') + rid, {
        method: 'POST', headers: { 'Content-Type': 'text/plain', 'X-API-Token': key }, body: sealed, credentials: 'same-origin'
      });
    } catch (e) { throw new Error('ติดต่อเซิร์ฟเวอร์ไม่ได้'); }
    var text = await res.text();
    var data = global.RCrypto.open(text, key);
    if (!data) {
      var msg = 'ตอบกลับไม่ถูกต้อง (' + res.status + ')';
      try { msg = JSON.parse(text).error || msg; } catch (e) {}
      var e1 = new Error(msg); e1.status = res.status; throw e1;
    }
    if (!data.ok) {
      var err = new Error(data.error || 'เกิดข้อผิดพลาด');
      err.status = res.status; err.expired = data.expired;
      if (res.status === 401 && name.indexOf('settings.') !== 0 && name.indexOf('auth.') !== 0) {
        setSession('');
        if (location.pathname !== '/') location.href = '/';
      }
      throw err;
    }
    return data;
  }

  /** ดาวน์โหลดไฟล์ base64 ที่ได้จาก API */
  function download(file) {
    var bin = atob(file.data), arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([arr]));
    a.download = file.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
  }

  global.API = { call: call, boot: BOOT, session: session, setSession: setSession, currentUser: currentUser, download: download };
})(window);
