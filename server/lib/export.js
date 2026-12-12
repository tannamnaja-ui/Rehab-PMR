'use strict';
/** สร้างไฟล์ส่งออก (XLSX / CSV / TXT / ZIP) ตาม Template และส่งข้อมูลผ่าน API */
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');

const DEFAULT_OUT = path.join(__dirname, '..', '..', 'exports');
const compact = (d) => (d ? String(d).replace(/-/g, '') : '');
const nowStamp = () => { const d = new Date(); return d.toLocaleDateString('sv-SE').replace(/-/g, '') + d.toTimeString().slice(0, 8).replace(/:/g, ''); };

/**
 * Template คอลัมน์ — ปรับลำดับ/หัวคอลัมน์ให้ตรงกับระบบปลายทางได้ที่นี่
 * value(c, ctx) คืนค่าของคอลัมน์จากเคส
 */
const TEMPLATES = {
  PMR: {
    label: 'โครงสร้างส่งออก Rehab PMR',
    cols: [
      ['HCODE', (c, x) => x.hcode], ['HN', (c) => c.hn], ['AN', (c) => c.an], ['PID', (c) => c.cid],
      ['NAME', (c) => c.patient_name], ['INSCL', (c) => c.right_code], ['VISIT_TYPE', (c) => c.visit_type],
      ['DATE_SERV', (c) => compact(c.service_date)], ['DATE_ADMIT', (c) => compact(c.admit_date)], ['DATE_DCH', (c) => compact(c.discharge_date)],
      ['IMC_DEADLINE', (c) => compact(c.imc_deadline_date)], ['PDX', (c) => c.pdx_code], ['SDX', (c) => String(c.all_diag_codes || '').split(',').slice(1).join(';')],
      ['TARGET_GROUP', (c) => c.target_group], ['SERVICE_SETTING', (c) => c.service_setting], ['HIS_PROC', (c) => c.his_proc_code], ['PROC_NAME', (c) => c.his_proc_name],
      ['PMR_CODE', (c) => c.pmr_code], ['QTY', (c) => c.qty], ['PROVIDER', (c) => c.provider_name], ['LICENSE', (c) => c.provider_license],
      ['BARTHEL_FIRST', (c) => c.barthel_initial], ['BARTHEL_LAST', (c) => c.barthel_current], ['ADL_GAIN', (c) => c.barthel_gain],
      ['AMOUNT', (c) => Number(c.estimated_amount || 0).toFixed(2)]
    ]
  }
};

/** คำอธิบายคอลัมน์ (แสดงในหน้าคิวงาน "โครงสร้างไฟล์ส่งออก") */
const DESC = {
  HCODE: 'รหัสสถานพยาบาล (5 หลัก)', HOSPCODE: 'รหัสสถานพยาบาล (5 หลัก)', HN: 'เลขประจำตัวผู้ป่วย', PID: 'เลขประจำตัวประชาชน 13 หลัก',
  AN: 'เลขผู้ป่วยใน (ถ้ามี)', SEQ: 'ลำดับการมารับบริการ (VN)', NAME: 'ชื่อ-สกุลผู้ป่วย', INSCL: 'สิทธิการรักษา (UCS/OFC/SSS/LGO)',
  VISIT_TYPE: 'ประเภทผู้ป่วย OPD / IPD', DATE_SERV: 'วันที่ให้บริการ (YYYYMMDD)', DATE_ADMIT: 'วันที่รับไว้ (YYYYMMDD)',
  DATE_DCH: 'วันจำหน่าย D/C (YYYYMMDD)', IMC_DEADLINE: 'วันครบกรอบฟื้นฟู IMC = D/C + 180 วัน', PDX: 'รหัสวินิจฉัยหลัก ICD-10',
  SDX: 'รหัสวินิจฉัยร่วม (คั่นด้วย ;)', TARGET_GROUP: 'กลุ่มเป้าหมาย (IMC_STROKE / IMC_TBI / IMC_SCI / IMC_HIP / DISABILITY / GENERAL)',
  SERVICE_SETTING: 'สถานที่บริการ (OPD / IPD / HOME_VISIT / COMMUNITY)', HIS_PROC: 'รหัสบริการ/หัตถการใน HOSxP', PROC_NAME: 'ชื่อหัตถการ/โปรแกรมการรักษาใน HOSxP (physic_items.name / physic_consult_for)', PMR_CODE: 'รหัสหัตถการ PMR / รหัสเบิก (จากตาราง Mapping)',
  QTY: 'จำนวนครั้ง/หน่วย', PROVIDER: 'ผู้ให้บริการ', LICENSE: 'เลขที่ใบประกอบวิชาชีพผู้ให้บริการ', BARTHEL_FIRST: 'คะแนน Barthel แรกรับ (0–20)',
  BARTHEL_LAST: 'คะแนน Barthel ล่าสุด/จำหน่าย (0–20)', ADL_GAIN: 'ผลต่างคะแนน ADL (ล่าสุด − แรกรับ)', AMOUNT: 'ยอดประมาณการเบิก (บาท)',
  DATE_START: 'วันเริ่มฟื้นฟู (YYYYMMDD)', DATE_FINISH: 'วันสิ้นสุดฟื้นฟู (YYYYMMDD)', REHABCODE: 'รหัสบริการฟื้นฟูสมรรถภาพ',
  AT_DEVICE: 'รหัสอุปกรณ์เครื่องช่วยความพิการ (ถ้ามี)', AT_NO: 'จำนวนอุปกรณ์', REHABPLACE: 'รหัสสถานที่รับบริการฟื้นฟู',
  D_UPDATE: 'วันเวลาที่ปรับปรุงข้อมูล (YYYYMMDDHHMMSS)', CID: 'เลขประจำตัวประชาชน 13 หลัก'
};

/** ข้อมูลโครงสร้างทุก Template สำหรับแสดงบนหน้าจอ */
function templateInfo() {
  const out = {};
  for (const [k, t] of Object.entries(TEMPLATES)) {
    out[k] = { label: t.label, cols: t.cols.map((c) => ({ name: c[0], desc: DESC[c[0]] || '' })) };
  }
  return out;
}

function table(template, cases, ctx) {
  const t = TEMPLATES[template] || TEMPLATES.PMR;
  const head = t.cols.map((c) => c[0]);
  const rows = cases.map((c) => t.cols.map((col) => { const v = col[1](c, ctx); return v === null || v === undefined ? '' : v; }));
  return { head, rows };
}

/* ---------------- CSV / TXT ---------------- */
function toCsv(head, rows) {
  const esc = (v) => { const s = String(v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return '﻿' + [head, ...rows].map((r) => r.map(esc).join(',')).join('\r\n') + '\r\n';
}
function toTxt(head, rows) {
  const clean = (v) => String(v).replace(/[|\r\n]/g, ' ');
  return [head, ...rows].map((r) => r.map(clean).join('|')).join('\r\n') + '\r\n';
}

/* ---------------- XLSX (สร้างเองด้วย JSZip — ไม่ต้องพึ่งไลบรารีภายนอก) ---------------- */
const xmlEsc = (s) => String(s).replace(/[<>&"]/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[ch]))
  .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
function colName(i) { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }

/** sheets: [{name, head, rows}] */
async function toXlsx(sheets) {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    sheets.map((s, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') +
    '</Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  zip.file('xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
    sheets.map((s, i) => '<sheet name="' + xmlEsc(String(s.name).slice(0, 31)) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') +
    '</sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    sheets.map((s, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') +
    '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
  zip.file('xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="2"><font><sz val="11"/><name val="Tahoma"/></font><font><b/><sz val="11"/><name val="Tahoma"/></font></fonts>' +
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFDDF3E4"/></patternFill></fill></fills>' +
    '<borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs>' +
    '<cellXfs count="2"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/></cellXfs></styleSheet>');
  sheets.forEach((s, i) => {
    const all = [s.head, ...s.rows];
    const widths = s.head.map((h, ci) => Math.min(48, Math.max(8, ...all.slice(0, 300).map((r) => String(r[ci] === undefined ? '' : r[ci]).length + 2))));
    const body = all.map((r, ri) => '<row r="' + (ri + 1) + '">' + r.map((v, ci) => {
      const ref = colName(ci) + (ri + 1);
      const st = ri === 0 ? ' s="1"' : '';
      // ตัวเลขที่ขึ้นต้นด้วย 0 หรือยาวเกิน 15 หลัก (เช่น CID, HN) ต้องเก็บเป็นข้อความ
      if (ri > 0 && typeof v === 'number' && isFinite(v)) return '<c r="' + ref + '"' + st + '><v>' + v + '</v></c>';
      return '<c r="' + ref + '"' + st + ' t="inlineStr"><is><t xml:space="preserve">' + xmlEsc(v === null || v === undefined ? '' : v) + '</t></is></c>';
    }).join('') + '</row>').join('');
    zip.file('xl/worksheets/sheet' + (i + 1) + '.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
      '<cols>' + widths.map((w, ci) => '<col min="' + (ci + 1) + '" max="' + (ci + 1) + '" width="' + w + '" customWidth="1"/>').join('') + '</cols>' +
      '<sheetData>' + body + '</sheetData></worksheet>');
  });
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

function outDir(sys) {
  const dir = sys.outputDir && String(sys.outputDir).trim() ? String(sys.outputDir).trim() : DEFAULT_OUT;
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * สร้างไฟล์ตาม channel แล้วบันทึกลงโฟลเดอร์ส่งออก
 * channel: FILE_XLSX | FILE_CSV | FILE_TXT | FILE_ZIP
 * @returns {Promise<{fileName, filePath, buffer}>}
 */
async function buildFile(channel, template, cases, ctx, sys, batchCode) {
  const { head, rows } = table(template, cases, ctx);
  const base = batchCode;   // Hcode_YYYYMMDD_NN
  let fileName, buffer;
  if (channel === 'FILE_CSV') { fileName = base + '.csv'; buffer = Buffer.from(toCsv(head, rows), 'utf8'); }
  else if (channel === 'FILE_TXT') { fileName = base + '.txt'; buffer = Buffer.from(toTxt(head, rows), 'utf8'); }
  else if (channel === 'FILE_XLSX') { fileName = base + '.xlsx'; buffer = await toXlsx([{ name: template, head, rows }]); }
  else if (channel === 'FILE_ZIP') {
    const zip = new JSZip();
    zip.file(base + '.txt', toTxt(head, rows));
    zip.file(base + '.xlsx', await toXlsx([{ name: template, head, rows }]));
    fileName = base + '.zip';
    buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  } else throw Object.assign(new Error('ไม่รู้จักรูปแบบไฟล์'), { status: 400 });
  const filePath = path.join(outDir(sys), fileName);
  fs.writeFileSync(filePath, buffer);
  return { fileName, filePath, buffer };
}

/**
 * ส่งข้อมูลผ่าน API ปลายทาง (POST JSON + Bearer token)
 * รองรับผลตอบกลับรายเคสรูปแบบ { results|items: [{ case_id|ref, status, code, message }] }
 */
async function submitApi(sys, template, cases, ctx, batchCode) {
  if (!sys.apiEndpoint) throw Object.assign(new Error('ยังไม่ได้ตั้งค่า API Endpoint (ตั้งค่า > ช่องทางนำส่ง)'), { status: 400 });
  const { head, rows } = table(template, cases, ctx);
  const payload = {
    hcode: ctx.hcode, batch_code: batchCode, template, sent_at: new Date().toISOString(),
    records: rows.map((r, i) => Object.assign({ ref: String(cases[i].id) }, Object.fromEntries(head.map((h, j) => [h, r[j]]))))
  };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 60000);
  let res, text;
  try {
    res = await fetch(sys.apiEndpoint, {
      method: 'POST', signal: ctrl.signal,
      headers: Object.assign({ 'Content-Type': 'application/json', Accept: 'application/json' },
        sys.apiToken ? { Authorization: 'Bearer ' + sys.apiToken } : {}),
      body: JSON.stringify(payload)
    });
    text = await res.text();
  } catch (e) {
    throw Object.assign(new Error('เชื่อมต่อ API ปลายทางไม่สำเร็จ: ' + (e.name === 'AbortError' ? 'หมดเวลา 60 วินาที' : e.message)), { status: 502 });
  } finally { clearTimeout(timer); }

  let body = null;
  try { body = JSON.parse(text); } catch (e) { /* ไม่ใช่ JSON */ }
  const list = body && (body.results || body.items || body.data);
  const perCase = [];
  if (Array.isArray(list)) {
    for (const it of list) {
      const ref = String(it.case_id || it.ref || it.id || '');
      const st = String(it.status || it.result || '').toUpperCase();
      const status = /REJECT|DENY|ERROR|FAIL/.test(st) ? 'REJECTED' : (/ACCEPT|SUCCESS|OK|PASS/.test(st) ? 'ACCEPTED' : '');
      if (ref && status) perCase.push({ caseId: Number(ref), status, code: it.code || it.reject_code || '', reason: it.message || it.reason || '' });
    }
  }
  return { ok: res.ok, status: res.status, text: String(text || '').slice(0, 20000), perCase };
}

module.exports = { TEMPLATES, templateInfo, table, buildFile, submitApi, toXlsx, toCsv, outDir };
