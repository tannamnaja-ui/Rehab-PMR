'use strict';
/**
 * ฐานข้อมูลของแอป Rehab PMR (แยกจาก HOSxP — ไม่กระทบตารางหลักของโรงพยาบาล)
 * ใช้ SQLite ในตัวของ Node.js (node:sqlite) เก็บไว้ที่ data/rehab_pmr.db
 *
 * ตาราง: pmr_code_mapping, pmr_case, pmr_assessment, pmr_submission_batch,
 *        pmr_submission_item, pmr_audit_log, pmr_user_role
 * (ค่าการเชื่อมต่อ/หน่วยบริการ = pmr_config เก็บใน config/connection.json แบบเข้ารหัสรหัสผ่าน)
 */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_FILE = path.join(DATA_DIR, 'rehab_pmr.db');

const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS pmr_code_mapping (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  his_proc_code TEXT NOT NULL,
  his_proc_name TEXT,
  pmr_code TEXT NOT NULL,
  pmr_name TEXT,
  target_group TEXT NOT NULL DEFAULT 'GENERAL',
  service_setting TEXT NOT NULL DEFAULT 'OPD',
  tariff_amount REAL NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  UNIQUE (his_proc_code, service_setting)
);

CREATE TABLE IF NOT EXISTS pmr_case (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_key TEXT NOT NULL UNIQUE,
  source TEXT,
  hn TEXT NOT NULL,
  an TEXT,
  vn TEXT,
  cid TEXT,
  patient_name TEXT,
  birthday TEXT,
  sex TEXT,
  pttype TEXT,
  right_code TEXT,
  visit_type TEXT NOT NULL,
  service_date TEXT NOT NULL,
  admit_date TEXT,
  discharge_date TEXT,
  imc_deadline_date TEXT,
  pdx_code TEXT,
  all_diag_codes TEXT,
  target_group TEXT NOT NULL DEFAULT 'GENERAL',
  target_group_manual INTEGER NOT NULL DEFAULT 0,
  service_setting TEXT NOT NULL DEFAULT 'OPD',
  his_proc_code TEXT,
  his_proc_name TEXT,
  rehab_code TEXT,
  qty REAL NOT NULL DEFAULT 1,
  pmr_code TEXT,
  pmr_code_manual INTEGER NOT NULL DEFAULT 0,
  provider_code TEXT,
  provider_name TEXT,
  provider_license TEXT,
  barthel_initial INTEGER,
  barthel_current INTEGER,
  barthel_gain INTEGER,
  estimated_amount REAL NOT NULL DEFAULT 0,
  clinical_note TEXT,
  doc_ready INTEGER NOT NULL DEFAULT 0,
  validation_status TEXT NOT NULL DEFAULT 'PENDING',
  validation_messages TEXT,
  claim_status TEXT NOT NULL DEFAULT 'DRAFT',
  last_exported_at TEXT,
  synced_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_pmr_case_status ON pmr_case (validation_status, claim_status, service_date);
CREATE INDEX IF NOT EXISTS idx_pmr_case_cid ON pmr_case (cid);
CREATE INDEX IF NOT EXISTS idx_pmr_case_hn ON pmr_case (hn);

CREATE TABLE IF NOT EXISTS pmr_assessment (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hn TEXT NOT NULL,
  case_id INTEGER,
  form TEXT NOT NULL,              -- BARTHEL | BERG | MOTOR
  phase TEXT NOT NULL,             -- INITIAL | INTERIM | DISCHARGE | LATEST
  assess_date TEXT NOT NULL,
  items_json TEXT,
  total REAL,
  assessor TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_pmr_assess_hn ON pmr_assessment (hn, form, assess_date);

CREATE TABLE IF NOT EXISTS pmr_submission_batch (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_code TEXT NOT NULL UNIQUE,
  submission_channel TEXT NOT NULL,
  template TEXT,
  file_name TEXT,
  file_path TEXT,
  total_cases INTEGER NOT NULL DEFAULT 0,
  valid_cases INTEGER NOT NULL DEFAULT 0,
  total_amount REAL NOT NULL DEFAULT 0,
  is_resubmit INTEGER NOT NULL DEFAULT 0,
  api_response_code TEXT,
  api_response_body TEXT,
  submitted_by TEXT NOT NULL,
  submitted_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS pmr_submission_item (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id INTEGER NOT NULL REFERENCES pmr_submission_batch(id) ON DELETE CASCADE,
  case_id INTEGER NOT NULL REFERENCES pmr_case(id),
  item_status TEXT NOT NULL DEFAULT 'EXPORTED',
  reject_code TEXT,
  reject_reason TEXT,
  resolved_at TEXT,
  UNIQUE (batch_id, case_id)
);

CREATE TABLE IF NOT EXISTS pmr_audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_username TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action_type TEXT NOT NULL,
  target_table TEXT,
  target_id TEXT,
  detail_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_pmr_audit_at ON pmr_audit_log (created_at);

CREATE TABLE IF NOT EXISTS pmr_user_role (
  username TEXT PRIMARY KEY,
  display_name TEXT,
  role TEXT NOT NULL DEFAULT 'THERAPIST',   -- THERAPIST | CLAIM | ADMIN
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
`);

const plain = (r) => (r ? Object.assign({}, r) : r);
const all = (sql, ...p) => db.prepare(sql).all(...p).map(plain);
const get = (sql, ...p) => plain(db.prepare(sql).get(...p));
const run = (sql, ...p) => db.prepare(sql).run(...p);

/* migration: mapping ที่มาจาก HOSxP (manual=0 อัปเดตตาม HOSxP อัตโนมัติ) / ผู้ใช้แก้เอง (manual=1 ไม่ทับ) */
{
  const cols = all('PRAGMA table_info(pmr_code_mapping)').map((c) => c.name);
  if (!cols.includes('manual')) db.exec('ALTER TABLE pmr_code_mapping ADD COLUMN manual INTEGER NOT NULL DEFAULT 0');
  if (!cols.includes('his_price')) db.exec('ALTER TABLE pmr_code_mapping ADD COLUMN his_price REAL');
}

function tx(fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

/* ---------------- สิทธิ์ผู้ใช้ ---------------- */
const ROLES = ['THERAPIST', 'CLAIM', 'ADMIN'];

/** หา role ของผู้ใช้; ถ้ายังไม่มีใครในตารางเลย ผู้ใช้คนแรกที่เข้าระบบจะเป็นผู้ดูแลระบบ */
function roleOf(username, displayName) {
  const r = get('SELECT role FROM pmr_user_role WHERE username = ?', username);
  if (r) return r.role;
  // ผู้ใช้ใหม่เริ่มที่ THERAPIST เสมอ — ADMIN มาจากสิทธิ์งาน 77 ใน HOSxP (syncAdmin) เท่านั้น
  const role = 'THERAPIST';
  run('INSERT INTO pmr_user_role (username, display_name, role) VALUES (?, ?, ?)', username, displayName || username, role);
  return role;
}
function setRole(username, role, displayName) {
  if (!ROLES.includes(role)) throw new Error('สิทธิ์ไม่ถูกต้อง');
  run(`INSERT INTO pmr_user_role (username, display_name, role) VALUES (?, ?, ?)
       ON CONFLICT(username) DO UPDATE SET role = excluded.role,
       display_name = COALESCE(excluded.display_name, pmr_user_role.display_name), updated_at = datetime('now','localtime')`,
  username, displayName || null, role);
}
/**
 * ปรับสิทธิ์ ADMIN ให้ตรงกับ HOSxP ทุกครั้งที่เข้าระบบ
 *  - มีสิทธิ์งาน 77 → ADMIN
 *  - ไม่มี แต่เคยเป็น ADMIN → ลดเป็น THERAPIST (สิทธิ์ THERAPIST/CLAIM ที่ตั้งในแอปคงไว้)
 */
function syncAdmin(username, displayName, isAdmin) {
  const cur = get('SELECT role FROM pmr_user_role WHERE username = ?', username);
  if (isAdmin) { if (!cur || cur.role !== 'ADMIN') setRole(username, 'ADMIN', displayName); }
  else if (!cur) roleOf(username, displayName);
  else if (cur.role === 'ADMIN') setRole(username, 'THERAPIST', displayName);
}
function deleteRole(username) { run('DELETE FROM pmr_user_role WHERE username = ?', username); }
const listRoles = () => all('SELECT * FROM pmr_user_role ORDER BY role, username');

/* ---------------- Audit ---------------- */
function audit(actor, action, table, id, detail) {
  try {
    run('INSERT INTO pmr_audit_log (actor_username, actor_role, action_type, target_table, target_id, detail_json) VALUES (?,?,?,?,?,?)',
      (actor && actor.u) || 'system', (actor && actor.r) || '-', action, table || null,
      id === undefined || id === null ? null : String(id), detail ? JSON.stringify(detail) : null);
  } catch (e) { /* ไม่ให้การบันทึก log กระทบงานหลัก */ }
}
function auditList(from, to, action, limit) {
  let sql = 'SELECT * FROM pmr_audit_log WHERE date(created_at) BETWEEN ? AND ?';
  const p = [from, to];
  if (action) { sql += ' AND action_type = ?'; p.push(action); }
  sql += ' ORDER BY id DESC LIMIT ' + Math.min(parseInt(limit, 10) || 500, 5000);
  return all(sql, ...p);
}

/* ---------------- Mapping ---------------- */
const listMapping = () => all("SELECT * FROM pmr_code_mapping ORDER BY (his_proc_code GLOB 'CF*'), CAST(REPLACE(his_proc_code, 'CF', '') AS INTEGER), his_proc_code, service_setting");
function saveMapping(m) {
  const vals = [String(m.his_proc_code || '').trim(), m.his_proc_name || '', String(m.pmr_code || '').trim(), m.pmr_name || '',
    m.target_group || 'GENERAL', m.service_setting || 'OPD', Number(m.tariff_amount) || 0, m.is_active === false || m.is_active === 0 ? 0 : 1];
  if (!vals[0] || !vals[2]) throw Object.assign(new Error('กรุณาระบุรหัส HOSxP และรหัส PMR'), { status: 400 });
  const old = m.id ? get('SELECT * FROM pmr_code_mapping WHERE id = ?', m.id)
    : get('SELECT * FROM pmr_code_mapping WHERE his_proc_code = ? AND service_setting = ?', vals[0], vals[5]);
  // แก้รหัส PMR / อัตรา / กลุ่ม / ประเภทบริการ ต่างจากเดิม → ถือว่าแก้เอง (ไม่ถูกทับด้วยค่าจาก HOSxP อีก)
  const changed = !old || old.pmr_code !== vals[2] || Number(old.tariff_amount) !== vals[6] || old.target_group !== vals[4] ||
    old.service_setting !== vals[5] || (old.pmr_name || '') !== vals[3] || Number(old.is_active) !== vals[7];
  const manual = old && !changed ? Number(old.manual) || 0 : 1;
  if (old) {
    run(`UPDATE pmr_code_mapping SET his_proc_code=?, his_proc_name=?, pmr_code=?, pmr_name=?, target_group=?,
         service_setting=?, tariff_amount=?, is_active=?, manual=? WHERE id=?`, ...vals, manual, old.id);
    return old.id;
  }
  const r = run(`INSERT INTO pmr_code_mapping (his_proc_code, his_proc_name, pmr_code, pmr_name, target_group, service_setting, tariff_amount, is_active, manual)
       VALUES (?,?,?,?,?,?,?,?,1)`, ...vals);
  return Number(r.lastInsertRowid);
}
const deleteMapping = (id) => run('DELETE FROM pmr_code_mapping WHERE id = ?', id);

/**
 * นำเข้ารายการบริการกายภาพที่เปิดใช้งานใน HOSxP เข้าตาราง mapping อัตโนมัติ (เฉพาะรหัสที่ยังไม่มี)
 * รหัส PMR ตั้งต้นจาก f43_rehab_code (ถ้ามี) — ถ้าไม่มีปล่อยว่างให้ผู้ดูแลกรอกเอง
 * @param items [{code, name, rehab}] จาก his.items()
 */
function autoMapping(items) {
  const cur = new Map();
  for (const r of all('SELECT * FROM pmr_code_mapping')) {
    if (!cur.has(r.his_proc_code)) cur.set(r.his_proc_code, []);
    cur.get(r.his_proc_code).push(r);
  }
  let added = 0, updated = 0;
  tx(() => {
    for (const it of items) {
      const code = String(it.code || '').trim();
      if (!code) continue;
      const f43 = /^[0-9A-Z]{4,}$/i.test(String(it.rehab || '').trim()) ? String(it.rehab).trim() : '';
      const name = String(it.name || '').replace(/^\[IPD\]\s*/, '');
      const price = Number(it.price) > 0 ? Math.round(Number(it.price) * 100) / 100 : 0;
      const rows = cur.get(code);
      if (!rows) {
        // รายการใหม่: รหัส PMR = F43, อัตราชดเชย = ราคาใน HOSxP (physic_items.price)
        run(`INSERT OR IGNORE INTO pmr_code_mapping (his_proc_code, his_proc_name, pmr_code, pmr_name, target_group, service_setting, tariff_amount, is_active, manual, his_price)
             VALUES (?,?,?,?,?,?,?,1,0,?)`, code, name, f43, name, 'GENERAL', code.startsWith('CF') ? 'IPD' : 'OPD', price, price);
        added++;
        continue;
      }
      for (const m of rows) {
        if (!m.manual) {
          // แถวที่ยังเป็นค่าจาก HOSxP → ชื่อ / ชื่อรายการเบิก / รหัส F43 / ราคา ตาม HOSxP ทั้งหมด
          if (m.his_proc_name !== name || (m.pmr_name || '') !== name || m.pmr_code !== f43 || Number(m.tariff_amount) !== price || Number(m.his_price) !== price) {
            run('UPDATE pmr_code_mapping SET his_proc_name = ?, pmr_name = ?, pmr_code = ?, tariff_amount = ?, his_price = ? WHERE id = ?', name, name, f43, price, price, m.id);
            updated++;
          }
        } else if (m.his_proc_name !== name || Number(m.his_price) !== price) {
          // แถวที่แก้เอง → ชื่อใน HOSxP และราคาอ้างอิงตาม HOSxP (รหัส PMR / อัตรา / ชื่อรายการเบิก ที่ผู้ใช้กำหนดคงไว้)
          run('UPDATE pmr_code_mapping SET his_proc_name = ?, his_price = ? WHERE id = ?', name, price, m.id);
          updated++;
        }
      }
    }
  });
  // ชื่อหัตถการในเคสที่ยังไม่ส่ง (ทุกช่วงวันที่) ให้ตรงกับชื่อใน HOSxP
  const names = new Map(items.map((it) => [String(it.code || '').trim(), String(it.name || '').replace(/^\[IPD\]\s*/, '')]));
  let caseNames = 0;
  tx(() => {
    for (const r of all("SELECT DISTINCT his_proc_code AS c, his_proc_name AS n FROM pmr_case WHERE his_proc_code IS NOT NULL AND claim_status NOT IN ('EXPORTED','ACCEPTED')")) {
      const nm = names.get(r.c);
      if (nm && nm !== r.n) {
        caseNames += Number(run("UPDATE pmr_case SET his_proc_name = ? WHERE his_proc_code = ? AND claim_status NOT IN ('EXPORTED','ACCEPTED') AND COALESCE(his_proc_name,'') <> ?", nm, r.c, nm).changes);
      }
    }
  });
  return { added, updated, caseNames };
}

/** คืนแถวกลับไปใช้ค่าจาก HOSxP (manual=0) — จะถูกอัปเดตตาม HOSxP ในรอบถัดไป */
const resetMapping = (id) => run('UPDATE pmr_code_mapping SET manual = 0 WHERE id = ?', id);

/**
 * ตัดรายการกายอุปกรณ์ออกจากแอป
 *  - ลบแถวในตาราง mapping ที่เป็นรหัสกายอุปกรณ์
 *  - ลบเคสในคิวที่ยังไม่เคยส่ง (ไม่มีประวัติในรอบส่งออก) ที่เป็นรายการกายอุปกรณ์จากทะเบียนกายภาพ
 * @param codes Iterable<string> รหัส physic_items_id ของกายอุปกรณ์
 */
function purgeDevice(codes) {
  const list = [...codes].map(String).filter(Boolean);
  let mapping = 0, cases = 0;
  if (!list.length) return { mapping, cases };
  tx(() => {
    for (const part of chunk(list, 400)) {
      const ph = part.map(() => '?').join(',');
      mapping += Number(run(`DELETE FROM pmr_code_mapping WHERE his_proc_code IN (${ph})`, ...part).changes);
      cases += Number(run(`DELETE FROM pmr_case WHERE source IN ('D','I') AND his_proc_code IN (${ph})
          AND claim_status NOT IN ('EXPORTED','ACCEPTED')
          AND id NOT IN (SELECT case_id FROM pmr_submission_item)`, ...part).changes);
    }
  });
  return { mapping, cases };
}
function chunk(a, n) { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; }

/** หา mapping ของรหัส HOSxP ตามประเภทบริการ (ถ้าไม่มีของประเภทนั้นใช้ของประเภทใดก็ได้) */
function mappingIndex() {
  const idx = new Map();
  // แถวที่ยังไม่ได้กรอกรหัส PMR (นำเข้าอัตโนมัติ) ถือว่ายังไม่ได้จับคู่
  for (const m of all("SELECT * FROM pmr_code_mapping WHERE is_active = 1 AND TRIM(pmr_code) <> ''")) {
    idx.set(m.his_proc_code + '|' + m.service_setting, m);
    if (!idx.has(m.his_proc_code + '|*')) idx.set(m.his_proc_code + '|*', m);
  }
  return {
    find(code, setting) { return idx.get(code + '|' + setting) || idx.get(code + '|*') || null; },
    byPmr(pmr, setting) {
      for (const v of idx.values()) if (v.pmr_code === pmr && (v.service_setting === setting)) return v;
      for (const v of idx.values()) if (v.pmr_code === pmr) return v;
      return null;
    }
  };
}

/* ---------------- Case ---------------- */
const CASE_COLS = ['case_key', 'source', 'hn', 'an', 'vn', 'cid', 'patient_name', 'birthday', 'sex', 'pttype', 'right_code',
  'visit_type', 'service_date', 'admit_date', 'discharge_date', 'imc_deadline_date', 'pdx_code', 'all_diag_codes',
  'service_setting', 'his_proc_code', 'his_proc_name', 'rehab_code', 'qty',
  'provider_code', 'provider_name', 'provider_license'];
// target_group / pmr_code คำนวณโดย rules.evaluate() หลัง upsert (ไม่รับจาก HOSxP โดยตรง)

/** บันทึกเคสจาก HOSxP: ข้อมูลอ้างอิงจาก HOSxP อัปเดตทุกครั้ง แต่ค่าที่ผู้ใช้แก้ในแอปจะคงไว้ */
function upsertCase(c) {
  const cur = get('SELECT * FROM pmr_case WHERE case_key = ?', c.case_key);
  if (!cur) {
    const cols = CASE_COLS.concat(['synced_at']);
    const r = run('INSERT INTO pmr_case (' + cols.join(',') + ') VALUES (' + cols.map(() => '?').join(',') + ')',
      ...CASE_COLS.map((k) => (c[k] === undefined ? null : c[k])), new Date().toISOString());
    return { id: Number(r.lastInsertRowid), created: true };
  }
  // เคสที่ส่งออก/ยืนยันแล้ว: ไม่แก้ข้อมูล (คงตามที่ส่งไป)
  if (cur.claim_status === 'EXPORTED' || cur.claim_status === 'ACCEPTED') return { id: cur.id, created: false, locked: true };
  const upd = CASE_COLS.filter((k) => k !== 'case_key')
    // ผู้ใช้เลือกประเภทบริการเอง (เช่น เยี่ยมบ้าน) → ไม่ทับด้วยค่าจาก HOSxP
    .filter((k) => !(k === 'service_setting' && cur.service_setting !== c.service_setting && (cur.service_setting === 'HOME_VISIT' || cur.service_setting === 'COMMUNITY')))
    // ไม่ทับค่าที่ผู้ใช้เติมเองด้วยค่าว่างจาก HOSxP
    .filter((k) => !(['provider_license', 'provider_name', 'provider_code', 'cid', 'pdx_code', 'discharge_date', 'admit_date'].includes(k) && !c[k] && cur[k]));
  run('UPDATE pmr_case SET ' + upd.map((k) => k + ' = ?').join(', ') + ", synced_at = ?, updated_at = datetime('now','localtime') WHERE id = ?",
    ...upd.map((k) => (c[k] === undefined ? null : c[k])), new Date().toISOString(), cur.id);
  return { id: cur.id, created: false };
}

const getCase = (id) => get('SELECT * FROM pmr_case WHERE id = ?', id);

function updateCase(id, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  run('UPDATE pmr_case SET ' + keys.map((k) => k + ' = ?').join(', ') + ", updated_at = datetime('now','localtime') WHERE id = ?",
    ...keys.map((k) => fields[k]), id);
}

function listCases(q) {
  let sql = 'SELECT * FROM pmr_case WHERE 1=1';
  const p = [];
  if (q.from && q.to) {
    sql += ' AND ((visit_type = \'IPD\' AND COALESCE(discharge_date, service_date) BETWEEN ? AND ?) OR (visit_type <> \'IPD\' AND service_date BETWEEN ? AND ?))';
    p.push(q.from, q.to, q.from, q.to);
  }
  if (q.ids && q.ids.length) { sql += ' AND id IN (' + q.ids.map(() => '?').join(',') + ')'; p.push(...q.ids); }
  if (q.hn) { sql += ' AND hn = ?'; p.push(q.hn); }
  sql += ' ORDER BY service_date DESC, hn, id LIMIT ' + Math.min(parseInt(q.limit, 10) || 20000, 50000);
  return all(sql, ...p);
}

/** เคสก่อนหน้าของผู้ป่วยคนเดียวกัน (ใช้คัดลอกค่าประเมิน / หาวันแรกรับ) */
const casesOfHn = (hn) => all('SELECT * FROM pmr_case WHERE hn = ? ORDER BY service_date, id', hn);

/* ---------------- Assessment ---------------- */
function addAssessment(a) {
  const r = run('INSERT INTO pmr_assessment (hn, case_id, form, phase, assess_date, items_json, total, assessor) VALUES (?,?,?,?,?,?,?,?)',
    a.hn, a.case_id || null, a.form, a.phase, a.assess_date, JSON.stringify(a.items || {}), a.total, a.assessor || '');
  return Number(r.lastInsertRowid);
}
const assessmentsOfHn = (hn) => all('SELECT * FROM pmr_assessment WHERE hn = ? ORDER BY assess_date, id', hn)
  .map((r) => Object.assign(r, { items: JSON.parse(r.items_json || '{}') }));
const deleteAssessment = (id) => run('DELETE FROM pmr_assessment WHERE id = ?', id);

/* ---------------- Submission ---------------- */
function createBatch(b, caseIds) {
  return tx(() => {
    const r = run(`INSERT INTO pmr_submission_batch (batch_code, submission_channel, template, file_name, file_path, total_cases,
      valid_cases, total_amount, is_resubmit, api_response_code, api_response_body, submitted_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    b.batch_code, b.channel, b.template || null, b.file_name || null, b.file_path || null, b.total_cases, b.valid_cases,
    b.total_amount, b.is_resubmit ? 1 : 0, b.api_response_code || null, b.api_response_body || null, b.submitted_by);
    const batchId = Number(r.lastInsertRowid);
    const now = new Date().toISOString();
    for (const id of caseIds) {
      run('INSERT INTO pmr_submission_item (batch_id, case_id, item_status) VALUES (?,?,?)', batchId, id, b.is_resubmit ? 'RESUBMITTED' : 'EXPORTED');
      run("UPDATE pmr_case SET claim_status = 'EXPORTED', last_exported_at = ?, updated_at = datetime('now','localtime') WHERE id = ?", now, id);
      // เคสที่เคยถูกตีกลับ → ปิดรายการตีกลับเดิม
      run("UPDATE pmr_submission_item SET resolved_at = ? WHERE case_id = ? AND item_status = 'REJECTED' AND resolved_at IS NULL", now, id);
    }
    return batchId;
  });
}
function updateBatchApi(id, code, body) {
  run('UPDATE pmr_submission_batch SET api_response_code = ?, api_response_body = ? WHERE id = ?', code, body, id);
}
const listBatches = (limit) => all('SELECT * FROM pmr_submission_batch ORDER BY id DESC LIMIT ' + (parseInt(limit, 10) || 300));
const getBatch = (id) => get('SELECT * FROM pmr_submission_batch WHERE id = ?', id);
const batchItems = (id) => all(`SELECT i.*, c.hn, c.an, c.vn, c.cid, c.patient_name, c.service_date, c.pmr_code, c.target_group,
  c.estimated_amount, c.validation_status, c.claim_status FROM pmr_submission_item i JOIN pmr_case c ON c.id = i.case_id
  WHERE i.batch_id = ? ORDER BY c.service_date, c.hn`, id);

/** บันทึกผลตอบกลับรายเคส (ACCEPTED / REJECTED) */
function setItemResult(batchId, caseId, status, code, reason) {
  const r = run('UPDATE pmr_submission_item SET item_status = ?, reject_code = ?, reject_reason = ? WHERE batch_id = ? AND case_id = ?',
    status, code || null, reason || null, batchId, caseId);
  if (r.changes) run("UPDATE pmr_case SET claim_status = ?, updated_at = datetime('now','localtime') WHERE id = ?", status, caseId);
  return r.changes;
}

const rejectedOpen = () => all(`SELECT i.*, b.batch_code, b.submitted_at, c.hn, c.an, c.vn, c.patient_name, c.service_date, c.pmr_code,
  c.target_group, c.validation_status, c.claim_status, c.estimated_amount FROM pmr_submission_item i
  JOIN pmr_submission_batch b ON b.id = i.batch_id JOIN pmr_case c ON c.id = i.case_id
  WHERE i.item_status = 'REJECTED' AND i.resolved_at IS NULL ORDER BY b.id DESC`);

/** ประวัติการส่งของเคส (ใช้ duplicate guard) */
const caseHistory = (caseId) => all(`SELECT i.*, b.batch_code, b.submitted_at, b.submission_channel FROM pmr_submission_item i
  JOIN pmr_submission_batch b ON b.id = i.batch_id WHERE i.case_id = ? ORDER BY b.id DESC`, caseId);

function nextBatchCode(hcode) {
  const d = new Date();
  const ymd = d.getFullYear() + ('0' + (d.getMonth() + 1)).slice(-2) + ('0' + d.getDate()).slice(-2);
  const prefix = (hcode || 'H') + '_' + ymd + '_';
  const n = get('SELECT COUNT(*) AS n FROM pmr_submission_batch WHERE batch_code LIKE ?', prefix + '%').n;
  return prefix + String(n + 1).padStart(2, '0');
}

module.exports = {
  db, DB_FILE, ROLES, tx,
  roleOf, setRole, deleteRole, listRoles, syncAdmin,
  audit, auditList,
  listMapping, saveMapping, deleteMapping, mappingIndex, autoMapping, resetMapping, purgeDevice,
  upsertCase, getCase, updateCase, listCases, casesOfHn,
  addAssessment, assessmentsOfHn, deleteAssessment,
  createBatch, updateBatchApi, listBatches, getBatch, batchItems, setItemResult, rejectedOpen, caseHistory, nextBatchCode
};
