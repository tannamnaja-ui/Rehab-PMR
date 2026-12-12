'use strict';
/** ยืนยันตัวตนจากตาราง officer ของฐานข้อมูล HOSxP ที่เชื่อมต่อ
 *  officer_login_password_md5 เป็นค่า hash MD5 (ถอดกลับไม่ได้) จึงตรวจโดยนำรหัสที่กรอกมา MD5 แล้วเทียบ */
const db = require('./db');
const { md5 } = require('./secure');

function passwordMatches(input, storedMd5) {
  const stored = String(storedMd5 || '').trim().toLowerCase();
  const raw = String(input === null || input === undefined ? '' : input);
  if (!stored) return false;
  const candidates = [md5(raw), md5(raw.toUpperCase()), md5(raw.toLowerCase()), md5(raw.trim())];
  return candidates.some((c) => c === stored);
}

/** อ่านค่าจากแถวโดยไม่สนตัวพิมพ์เล็ก/ใหญ่ของชื่อคอลัมน์ */
function pick(row, names) {
  const lower = {};
  for (const k of Object.keys(row)) lower[k.toLowerCase()] = row[k];
  for (const n of names) {
    const v = lower[n.toLowerCase()];
    if (v !== undefined && v !== null && String(v) !== '') return v;
  }
  return '';
}

async function login(cfg, username, password) {
  const uname = String(username || '').trim();
  if (!uname) return { ok: false, reason: 'กรุณาระบุชื่อผู้ใช้' };

  let rows;
  try {
    rows = await db.query(cfg, 'SELECT * FROM officer WHERE officer_login_name = ? LIMIT 1', [uname]);
  } catch (err) {
    return { ok: false, reason: 'เชื่อมต่อฐานข้อมูลไม่สำเร็จ: ' + (err.message || err), dbError: true };
  }
  if (!rows.length) return { ok: false, reason: 'ไม่พบชื่อผู้ใช้นี้ในตาราง officer' };

  const row = rows[0];
  const active = String(pick(row, ['officer_active']) || 'Y').toUpperCase();
  if (active === 'N') return { ok: false, reason: 'บัญชีผู้ใช้นี้ถูกปิดการใช้งานใน HOSxP' };

  const storedMd5 = pick(row, ['officer_login_password_md5']);
  if (!storedMd5) return { ok: false, reason: 'บัญชีนี้ยังไม่ได้ตั้งรหัสผ่านในระบบ HOSxP' };
  if (!passwordMatches(password, storedMd5)) return { ok: false, reason: 'รหัสผ่านไม่ถูกต้อง' };

  return {
    ok: true,
    user: {
      username: uname,
      officerId: String(pick(row, ['officer_id']) || ''),
      doctorCode: String(pick(row, ['officer_doctor_code', 'doctorcode', 'doctor_code']) || ''),
      name: String(pick(row, ['officer_name', 'name']) || uname)
    }
  };
}

/** รหัสงานใน HOSxP ที่ให้สิทธิ์ผู้ดูแลระบบของแอป: officer_task 77 = "ผู้ดูแล : ตั้งค่าระบบ" (ADMIN_SYSTEM_SETTING) */
const ADMIN_TASK_ID = 77;

/**
 * ตรวจว่า officer อยู่ในกลุ่มที่มีสิทธิ์งาน 77 หรือไม่
 * officer_group_task_access → officer_group → officer_group_list.officer_id
 * @returns {Promise<boolean>} (เชื่อมต่อ/คิวรี่ไม่ได้ = false)
 */
async function isAdmin(cfg, officerId) {
  if (!String(officerId || '').trim()) return false;
  try {
    const rows = await db.query(cfg, `SELECT l.officer_id
      FROM officer_group_task_access t
      LEFT OUTER JOIN officer_group g ON g.officer_group_id = t.officer_group_id
      LEFT OUTER JOIN officer_group_list l ON l.officer_group_id = g.officer_group_id
      WHERE t.officer_task_id = ${ADMIN_TASK_ID} AND l.officer_id = ?
      LIMIT 1`, [String(officerId).trim()]);
    return rows.length > 0;
  } catch (e) {
    console.warn('[auth] ตรวจสิทธิ์ผู้ดูแล (officer_task_id=' + ADMIN_TASK_ID + ') ไม่สำเร็จ:', e.message);
    return false;
  }
}

module.exports = { login, passwordMatches, isAdmin, ADMIN_TASK_ID };
