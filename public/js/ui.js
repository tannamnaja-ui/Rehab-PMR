/* ตัวช่วย UI ที่ใช้ร่วมกันทุกหน้า */
(function (global) {
  'use strict';
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function toast(title, msg, kind, ms) {
    var box = $('#toasts');
    if (!box) { box = document.createElement('div'); box.id = 'toasts'; document.body.appendChild(box); }
    var icons = { ok: '✅', err: '⛔', warn: '⚠️', info: '🌿' };
    var el = document.createElement('div');
    el.className = 'toast ' + (kind || 'info');
    el.innerHTML = '<span style="font-size:17px;line-height:1.2">' + (icons[kind] || icons.info) + '</span><div style="flex:1"><div class="ttl">' + esc(title) + '</div>' + (msg ? '<div class="msg">' + esc(msg) + '</div>' : '') + '</div>';
    box.appendChild(el);
    setTimeout(function () { el.style.transition = 'opacity .3s'; el.style.opacity = '0'; setTimeout(function () { el.remove(); }, 320); }, ms || 4200);
  }

  function busy(btn, on, label) {
    if (!btn) return;
    if (on) {
      btn.dataset.html = btn.dataset.html || btn.innerHTML;
      btn.disabled = true;
      var dark = /btn-(primary|blue)/.test(btn.className) ? '' : ' dark';
      btn.innerHTML = '<span class="spin' + dark + '"></span> ' + (label || 'กำลังทำงาน…');
    } else {
      btn.disabled = false;
      if (btn.dataset.html) { btn.innerHTML = btn.dataset.html; delete btn.dataset.html; }
    }
  }

  function todayStr(offsetDays) {
    var d = new Date();
    if (offsetDays) d.setDate(d.getDate() + offsetDays);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  var TH_MONTH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  function thaiDate(iso) {
    if (!iso) return '-';
    var p = String(iso).slice(0, 10).split('-');
    if (p.length !== 3) return iso;
    return Number(p[2]) + ' ' + TH_MONTH[Number(p[1]) - 1] + ' ' + String(Number(p[0]) + 543).slice(-2);
  }
  function thaiDateTime(s) {
    if (!s) return '-';
    var str = String(s).replace('T', ' ');
    var d = new Date(/Z$|[+-]\d\d:\d\d$/.test(s) ? s : str.replace(' ', 'T'));
    if (isNaN(d)) return s;
    return thaiDate(d.toLocaleDateString('sv-SE')) + ' ' + d.toTimeString().slice(0, 5);
  }
  function money(n) { return Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function num(n) { return Number(n || 0).toLocaleString('th-TH'); }

  /** หน้าต่าง modal ทั่วไป: คืน { el, close } */
  function modal(title, bodyHtml, buttons, opts) {
    var bg = document.createElement('div');
    bg.className = 'modal-bg';
    bg.innerHTML = '<div class="modal" style="max-width:' + ((opts && opts.width) || 640) + 'px"><div class="modal-h"><h3>' + esc(title) + '</h3><button class="btn btn-ghost btn-sm" data-x>✕</button></div>' +
      '<div class="modal-b">' + bodyHtml + '</div><div class="modal-f"></div></div>';
    var foot = $('.modal-f', bg);
    function close() { bg.remove(); document.removeEventListener('keydown', onKey); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    (buttons || [{ label: 'ปิด' }]).forEach(function (b) {
      var btn = document.createElement('button');
      btn.className = 'btn ' + (b.cls || '');
      btn.innerHTML = b.label;
      btn.addEventListener('click', async function () {
        if (!b.onClick) return close();
        try { var r = await b.onClick(btn, close); if (r !== false) close(); } catch (e) { toast('ผิดพลาด', e.message, 'err'); }
      });
      foot.appendChild(btn);
    });
    $('[data-x]', bg).addEventListener('click', close);
    bg.addEventListener('mousedown', function (e) { if (e.target === bg) close(); });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(bg);
    return { el: bg, close: close };
  }

  function confirmBox(title, html, okLabel, cls) {
    return new Promise(function (resolve) {
      var done = false;
      var m = modal(title, html, [
        { label: 'ยกเลิก', onClick: function () { done = true; resolve(false); } },
        { label: okLabel || 'ยืนยัน', cls: cls || 'btn-primary', onClick: function () { done = true; resolve(true); } }
      ], { width: 520 });
      var obs = new MutationObserver(function () { if (!document.body.contains(m.el)) { obs.disconnect(); if (!done) resolve(false); } });
      obs.observe(document.body, { childList: true });
    });
  }

  /** อ่าน CSV (รองรับเครื่องหมายคำพูด) → array of objects ตามหัวคอลัมน์ (ตัวพิมพ์เล็ก) */
  function parseCsv(text) {
    text = String(text || '').replace(/^\uFEFF/, '');
    var rows = [], row = [], cur = '', q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (q) {
        if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch;
      } else if (ch === '"') q = true;
      else if (ch === ',' || ch === '\t' || ch === '|') { row.push(cur); cur = ''; }
      else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
      else if (ch !== '\r') cur += ch;
    }
    if (cur || row.length) { row.push(cur); rows.push(row); }
    rows = rows.filter(function (r) { return r.some(function (c) { return String(c).trim(); }); });
    if (!rows.length) return [];
    var head = rows[0].map(function (h) { return String(h).trim().toLowerCase(); });
    return rows.slice(1).map(function (r) { var o = {}; head.forEach(function (h, j) { o[h] = String(r[j] === undefined ? '' : r[j]).trim(); }); return o; });
  }

  function readFile(accept) {
    return new Promise(function (resolve) {
      var inp = document.createElement('input');
      inp.type = 'file'; inp.accept = accept || '.csv,.txt';
      inp.onchange = function () {
        var f = inp.files[0];
        if (!f) return resolve(null);
        var rd = new FileReader();
        rd.onload = function () { resolve({ name: f.name, text: rd.result }); };
        rd.readAsText(f, 'utf-8');
      };
      inp.click();
    });
  }

  function csvDownload(name, head, rows) {
    var e = function (v) { var s = String(v === null || v === undefined ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    var text = '\uFEFF' + [head].concat(rows).map(function (r) { return r.map(e).join(','); }).join('\r\n');
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
  }

  global.UI = { $: $, $$: $$, esc: esc, toast: toast, busy: busy, todayStr: todayStr, thaiDate: thaiDate, thaiDateTime: thaiDateTime,
    money: money, num: num, modal: modal, confirm: confirmBox, parseCsv: parseCsv, readFile: readFile, csvDownload: csvDownload };
})(window);
