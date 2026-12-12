'use strict';
/** กฎคัดกรองกลุ่มเป้าหมาย, กรอบเวลา IMC, ประมาณการยอดเบิก และการตรวจความถูกต้องก่อนส่ง (Validation Engine) */

const SETTINGS = ['OPD', 'IPD', 'HOME_VISIT', 'COMMUNITY'];
const SETTING_LABEL = { OPD: 'ผู้ป่วยนอก (ในหน่วยบริการ)', IPD: 'ผู้ป่วยใน', HOME_VISIT: 'เยี่ยมบ้าน', COMMUNITY: 'ชุมชน' };
const LOCKED_CLAIM = ['EXPORTED', 'ACCEPTED'];

const norm = (c) => String(c || '').toUpperCase().replace(/\./g, '').trim();
const today = () => new Date().toLocaleDateString('sv-SE');

function addDays(dateStr, n) {
  if (!dateStr) return null;
  const d = new Date(dateStr + 'T00:00:00');
  if (isNaN(d)) return null;
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString('sv-SE');
}
function daysBetween(a, b) {
  return Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000);
}

/** แยกกลุ่มเป้าหมายจากรหัสวินิจฉัย: ดู PDx ก่อน แล้วจึงดูรหัสร่วม */
function classify(pdx, allDiag, groups) {
  const list = [norm(pdx)].concat(String(allDiag || '').split(',').map(norm)).filter(Boolean);
  for (const code of list) {
    for (const g of groups) {
      if ((g.prefixes || []).some((p) => code.startsWith(norm(p)))) return g.key;
    }
  }
  return 'GENERAL';
}

/** เลขประจำตัวประชาชน 13 หลัก + check digit */
function validCid(cid) {
  const c = String(cid || '').trim();
  if (!/^\d{13}$/.test(c)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(c[i]) * (13 - i);
  return (11 - (sum % 11)) % 10 === Number(c[12]);
}

/**
 * คำนวณค่าที่ขึ้นกับกฎ (ไม่แตะฟิลด์ที่ผู้ใช้กรอกเอง) แล้วคืนฟิลด์ที่ต้องอัปเดต
 * @param c pmr_case row
 * @param sys systemView config
 * @param mapIdx store.mappingIndex()
 */
function evaluate(c, sys, mapIdx) {
  const groups = sys.targetGroups || [];
  const out = {};
  const g = c.target_group_manual ? c.target_group : classify(c.pdx_code, c.all_diag_codes, groups);
  out.target_group = g;
  const group = groups.find((x) => x.key === g);
  const isImc = !!(group && group.imc);

  // รหัส PMR + อัตราชดเชยจากตาราง mapping
  let map = null;
  if (c.pmr_code_manual && c.pmr_code) map = mapIdx.byPmr(c.pmr_code, c.service_setting);
  else if (c.his_proc_code) map = mapIdx.find(c.his_proc_code, c.service_setting);
  // ยังไม่ได้จับคู่ → ใช้รหัสฟื้นฟู F43 ที่ตั้งไว้ใน HOSxP (physic_items.f43_rehab_code) แทน (ยังไม่มีอัตราชดเชย)
  const f43 = /^[0-9A-Z]{4,}$/i.test(String(c.rehab_code || '').trim()) ? String(c.rehab_code).trim() : null;
  const fromF43 = !c.pmr_code_manual && !map && !!f43;
  out.pmr_code = c.pmr_code_manual ? c.pmr_code : (map ? map.pmr_code : f43);
  const qty = Number(c.qty) > 0 ? Number(c.qty) : 1;
  out.estimated_amount = map ? Math.round(Number(map.tariff_amount) * qty * 100) / 100 : 0;

  // กรอบเวลา IMC = วันจำหน่าย + imcWindowDays
  out.imc_deadline_date = isImc && c.discharge_date ? addDays(c.discharge_date, Number(sys.imcWindowDays) || 180) : null;

  out.barthel_gain = c.barthel_initial !== null && c.barthel_initial !== undefined && c.barthel_current !== null && c.barthel_current !== undefined
    ? Number(c.barthel_current) - Number(c.barthel_initial) : null;

  /* ---------- Validation ---------- */
  const msgs = [];
  const err = (field, msg) => msgs.push({ level: 'error', field, msg });
  const warn = (field, msg) => msgs.push({ level: 'warning', field, msg });
  const now = today();

  if (!c.hn) err('hn', 'ไม่มี HN');
  if (String(c.cid || '').includes('MASKED')) err('cid', 'เลขประจำตัวประชาชนถูกปิดบัง ([MASKED]) จาก BMS API — ตั้งค่าเชื่อมต่อฐานข้อมูลตรงเพื่อดึงเลข 13 หลักจริง');
  else if (!c.cid) err('cid', 'ไม่มีเลขประจำตัวประชาชน 13 หลัก');
  else if (!validCid(c.cid)) err('cid', 'เลขประจำตัวประชาชนไม่ถูกต้อง (' + c.cid + ')');
  if (!c.pdx_code) err('pdx_code', 'ไม่มีรหัสวินิจฉัยหลัก (PDx)');
  if (!c.service_date) err('service_date', 'ไม่มีวันที่รับบริการ');
  if (c.visit_type === 'IPD' && !c.an) err('an', 'ผู้ป่วยในไม่มี AN');
  if (c.visit_type === 'IPD' && !c.discharge_date) err('discharge_date', 'ผู้ป่วยในยังไม่มีวันจำหน่าย (D/C Date)');
  if (isImc && !c.discharge_date) err('discharge_date', 'กลุ่ม IMC ต้องมีวันจำหน่ายผู้ป่วยใน (D/C Date) เพื่อนับกรอบ 6 เดือน');
  if (!c.his_proc_code && !c.pmr_code) err('pmr_code', 'ไม่มีรายการหัตถการ/บริการกายภาพ');
  else if (!out.pmr_code) err('pmr_code', 'รหัสหัตถการ ' + (c.his_proc_code || '') + ' ยังไม่ได้จับคู่รหัส PMR (ตั้งค่า > จับคู่รหัส)');
  else if (fromF43) warn('pmr_code', 'ใช้รหัส F43 ' + f43 + ' จาก HOSxP (physic_items) — ยังไม่ได้จับคู่อัตราชดเชยในตั้งค่า > จับคู่รหัส');
  if (!c.provider_name && !c.provider_code) err('provider', 'ไม่ระบุผู้ให้บริการ');
  if (!c.provider_license) err('provider_license', 'ไม่พบเลขที่ใบประกอบวิชาชีพของผู้ให้บริการ');
  else if (!/^[A-Za-zก-ฮ.\-\s]*\d{3,}/.test(String(c.provider_license))) warn('provider_license', 'รูปแบบเลขใบประกอบวิชาชีพไม่ปกติ (' + c.provider_license + ')');

  if (isImc && (c.barthel_initial === null || c.barthel_initial === undefined)) err('barthel_initial', 'ยังไม่ได้ระบุคะแนน Barthel Index แรกรับ');
  for (const [k, label] of [['barthel_initial', 'แรกรับ'], ['barthel_current', 'ล่าสุด']]) {
    const v = c[k];
    if (v !== null && v !== undefined && (Number(v) < 0 || Number(v) > 20)) err(k, 'คะแนน Barthel ' + label + ' ต้องอยู่ระหว่าง 0–20');
  }
  if (isImc && c.barthel_initial !== null && c.barthel_initial !== undefined && (c.barthel_current === null || c.barthel_current === undefined)) {
    warn('barthel_current', 'ยังไม่มีคะแนน Barthel ครั้งล่าสุด/จำหน่าย (ใช้คำนวณ ADL Gain)');
  }

  // ตรรกะวันที่
  if (c.service_date && c.service_date > now) err('service_date', 'วันที่รับบริการอยู่ในอนาคต');
  if (c.service_date && c.birthday && c.service_date < c.birthday) err('service_date', 'วันที่รับบริการก่อนวันเกิดผู้ป่วย');
  if (c.admit_date && c.discharge_date && c.discharge_date < c.admit_date) err('discharge_date', 'วันจำหน่ายก่อนวันรับไว้');
  if (out.imc_deadline_date && c.visit_type === 'OPD' && c.service_date > out.imc_deadline_date) {
    warn('imc_deadline_date', 'บริการหลังพ้นกรอบเวลาฟื้นฟู IMC (' + out.imc_deadline_date + ')');
  }
  if (out.imc_deadline_date && out.imc_deadline_date >= now) {
    const left = daysBetween(now, out.imc_deadline_date);
    if (left <= (Number(sys.alertDays) || 30)) warn('imc_deadline_date', 'ใกล้ครบกรอบเวลา IMC เหลือ ' + left + ' วัน — ควรประเมินซ้ำ/ส่งเคลม');
  }

  // ความสอดคล้องของรหัสกับกลุ่มผู้ป่วย/ประเภทบริการ
  if (map && map.target_group && map.target_group !== 'GENERAL' && map.target_group !== g) {
    warn('pmr_code', 'รหัส ' + map.pmr_code + ' กำหนดไว้สำหรับกลุ่ม ' + map.target_group + ' แต่เคสนี้เป็นกลุ่ม ' + g);
  }
  if (map && out.estimated_amount === 0) warn('estimated_amount', 'อัตราชดเชยของรหัส ' + map.pmr_code + ' เป็น 0');
  const rights = String(sys.claimRights || '').split(',').map((x) => x.trim().toUpperCase()).filter(Boolean);
  if (rights.length && c.right_code && !rights.includes(String(c.right_code).toUpperCase())) {
    warn('right_code', 'สิทธิ ' + c.right_code + ' ไม่อยู่ในกลุ่มสิทธิที่ตั้งค่าให้เบิก (' + rights.join(', ') + ')');
  }
  if (!c.right_code) warn('right_code', 'ไม่พบรหัสสิทธิการรักษา (hipdata_code)');

  const hasErr = msgs.some((m) => m.level === 'error');
  out.validation_status = hasErr ? 'ERROR' : (msgs.length ? 'WARNING' : 'VALID');
  out.validation_messages = JSON.stringify(msgs);

  // สถานะเคลม: ไม่เปลี่ยนเคสที่ส่งออก/ยืนยันแล้ว; เคสถูกตีกลับคงสถานะไว้จนกว่าจะส่งซ้ำ
  if (!LOCKED_CLAIM.includes(c.claim_status) && c.claim_status !== 'REJECTED') {
    out.claim_status = hasErr ? 'DRAFT' : 'READY';
  }
  return out;
}

/* ---------------- แบบประเมิน ---------------- */
const BARTHEL = [
  { key: 'feeding', label: 'การรับประทานอาหาร (Feeding)', max: 2 },
  { key: 'grooming', label: 'การล้างหน้า หวีผม แปรงฟัน (Grooming)', max: 1 },
  { key: 'transfer', label: 'การลุกนั่งจากที่นอน/เตียงไปเก้าอี้ (Transfer)', max: 3 },
  { key: 'toilet', label: 'การใช้ห้องน้ำ (Toilet use)', max: 2 },
  { key: 'mobility', label: 'การเคลื่อนที่ภายในห้อง/บ้าน (Mobility)', max: 3 },
  { key: 'dressing', label: 'การสวมใส่เสื้อผ้า (Dressing)', max: 2 },
  { key: 'stairs', label: 'การขึ้นลงบันได 1 ชั้น (Stairs)', max: 2 },
  { key: 'bathing', label: 'การอาบน้ำ (Bathing)', max: 1 },
  { key: 'bowels', label: 'การกลั้นอุจจาระ (Bowels)', max: 2 },
  { key: 'bladder', label: 'การกลั้นปัสสาวะ (Bladder)', max: 2 }
];
const BERG = ['นั่งเป็นลุกยืน', 'ยืนโดยไม่มีสิ่งช่วยพยุง', 'นั่งโดยไม่พิงพนัก', 'ยืนเป็นนั่ง', 'การเคลื่อนย้ายตัว', 'ยืนหลับตา',
  'ยืนเท้าชิด', 'เอื้อมมือไปข้างหน้า', 'ก้มเก็บของจากพื้น', 'หันมองข้างหลัง', 'หมุนตัว 360°', 'ก้าวเท้าสลับวางบนขั้นบันได',
  'ยืนต่อเท้า (Tandem)', 'ยืนขาเดียว'].map((label, i) => ({ key: 'b' + (i + 1), label, max: 4 }));
const MOTOR = [
  { key: 'rue', label: 'แขนขวา (RUE)', max: 5 }, { key: 'lue', label: 'แขนซ้าย (LUE)', max: 5 },
  { key: 'rle', label: 'ขาขวา (RLE)', max: 5 }, { key: 'lle', label: 'ขาซ้าย (LLE)', max: 5 }
];
const FORMS = {
  BARTHEL: { label: 'Barthel Index (ADL)', max: 20, items: BARTHEL },
  BERG: { label: 'Berg Balance Scale', max: 56, items: BERG },
  MOTOR: { label: 'Motor Power (MRC 0–5)', max: 20, items: MOTOR }
};
const PHASES = { INITIAL: 'แรกรับ', INTERIM: 'ระหว่างฟื้นฟู', DISCHARGE: 'จำหน่าย', LATEST: 'ล่าสุด' };

function scoreForm(form, items) {
  const f = FORMS[form];
  if (!f) throw Object.assign(new Error('ไม่รู้จักแบบประเมิน'), { status: 400 });
  let total = 0;
  for (const it of f.items) {
    const v = items[it.key];
    if (v === undefined || v === null || v === '') throw Object.assign(new Error('กรุณาให้คะแนนให้ครบ: ' + it.label), { status: 400 });
    const n = Number(v);
    if (!(n >= 0 && n <= it.max)) throw Object.assign(new Error('คะแนนไม่ถูกต้อง: ' + it.label), { status: 400 });
    total += n;
  }
  return total;
}

module.exports = { evaluate, classify, validCid, addDays, daysBetween, today, scoreForm, FORMS, PHASES, SETTINGS, SETTING_LABEL, LOCKED_CLAIM };
