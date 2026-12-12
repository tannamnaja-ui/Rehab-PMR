'use strict';
/**
 * ดึงข้อมูลงานกายภาพบำบัดจาก HOSxP (อ่านอย่างเดียว — SELECT เท่านั้น)
 * SQL เขียนให้ใช้ได้ทั้ง MySQL/MariaDB, PostgreSQL และโหมด BMS Session (API tunnel)
 *
 * แหล่งข้อมูล
 *  - physic : ทะเบียนกายภาพบำบัด  physic_plan_detail (OPD) / physic_plan_ipd_detail (IPD)
 *             → physic_plan → physic_register, physic_items (f43_rehab_code)
 *  - clinic : ovst.main_dep = แผนกกายภาพ + รหัสหัตถการ ICD-9 ใน ovstdiag
 *  - IMC discharge : ผู้ป่วยในที่จำหน่ายแล้วและมี PDx กลุ่ม IMC (ใช้คัดกรอง/นับกรอบเวลา)
 */
const db = require('./db');

const ymd = db.ymd;
const D = (cfg) => (cfg.driver === 'postgres' && !cfg.bms ? 'CAST(? AS DATE)' : '?');
const DX = (a) => [a + '.pdx', a + '.dx0', a + '.dx1', a + '.dx2', a + '.dx3', a + '.dx4', a + '.dx5'].map((c, i) => c + ' AS ' + (i ? 'dx' + (i - 1) : 'pdx')).join(', ');
const s = (v) => (v === null || v === undefined ? '' : String(v).trim());
const normIcd = (c) => s(c).toUpperCase().replace(/\./g, '');

function diagList(r) {
  return [r.pdx, r.dx0, r.dx1, r.dx2, r.dx3, r.dx4, r.dx5].map(normIcd).filter(Boolean)
    .filter((c, i, a) => a.indexOf(c) === i);
}

/** แบ่ง array เป็นก้อน ๆ สำหรับ IN (...) */
function chunks(arr, n) {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

async function inQuery(cfg, sqlHead, col, values, tail) {
  const uniq = [...new Set(values.map(s).filter(Boolean))];
  const rows = [];
  for (const part of chunks(uniq, 400)) {
    const sql = sqlHead + ' WHERE ' + col + ' IN (' + part.map(() => '?').join(',') + ')' + (tail || '');
    rows.push(...await db.query(cfg, sql, part));
  }
  return rows;
}

/* ---------------- แหล่ง physic ---------------- */
async function pullPhysicOpd(cfg, from, to) {
  const sql = `SELECT 'D' AS src, d.physic_plan_detail_id AS src_id, o.hn AS hn, o.vn AS vn, d.an AS an, o.vstdate AS service_date,
      d.physic_items_id AS item_id, it.name AS item_name, it.f43_rehab_code AS rehab_code,
      d.physic_plan_detail_qty AS qty,
      COALESCE(NULLIF(d.doctor, ''),
        (SELECT MIN(x.physic_plan_doctor_code) FROM physic_plan_doctor x WHERE x.physic_plan_detail_id = d.physic_plan_detail_id),
        NULLIF(r.physic_register_doctor_pt, ''), NULLIF(r.physic_register_doctor, '')) AS provider_code,
      r.physic_register_depcode AS place, r.physic_register_date AS reg_date, r.physic_register_dch_date AS reg_dch,
      v.pttype AS pttype, ${DX('v')}
    FROM physic_plan_detail d
    JOIN ovst o ON o.vn = d.vn
    LEFT JOIN physic_plan pp ON pp.physic_plan_id = d.physic_plan_id
    LEFT JOIN physic_register r ON r.physic_register_id = pp.physic_register_id
    LEFT JOIN physic_items it ON it.physic_items_id = d.physic_items_id
    LEFT JOIN vn_stat v ON v.vn = o.vn
    WHERE o.vstdate BETWEEN ${D(cfg)} AND ${D(cfg)}`;
  try {
    return await db.query(cfg, sql, [from, to]);
  } catch (e) {
    // บางฐานไม่มีตาราง physic_plan_doctor
    return db.query(cfg, sql.replace(/\(SELECT MIN\(x\.physic_plan_doctor_code\)[^)]*\)/, 'NULL'), [from, to]);
  }
}

async function pullPhysicIpd(cfg, from, to) {
  const sql = `SELECT 'I' AS src, i.physic_plan_ipd_detail_id AS src_id, ip.hn AS hn, ip.vn AS vn, ip.an AS an,
      ip.regdate AS admit_date, ip.dchdate AS discharge_date,
      i.physic_items_id AS item_id, it.name AS item_name, it.f43_rehab_code AS rehab_code,
      i.physic_consult_for_id AS cf_id, cf.physic_consult_for_name AS cf_name, i.physic_plan_ipd_detail_qty AS qty,
      COALESCE(NULLIF(r.physic_register_doctor_pt, ''), NULLIF(r.physic_register_doctor, '')) AS provider_code,
      r.physic_register_depcode AS place, r.physic_register_date AS reg_date, r.physic_register_dch_date AS reg_dch,
      a.pttype AS pttype, ${DX('a')}
    FROM physic_plan_ipd_detail i
    JOIN physic_plan pl ON pl.physic_plan_id = i.physic_plan_id
    JOIN ipt ip ON ip.an = pl.an
    LEFT JOIN physic_register r ON r.physic_register_id = pl.physic_register_id
    LEFT JOIN physic_items it ON it.physic_items_id = i.physic_items_id
    LEFT JOIN physic_consult_for cf ON cf.physic_consult_for_id = i.physic_consult_for_id
    LEFT JOIN an_stat a ON a.an = ip.an
    WHERE (ip.dchdate BETWEEN ${D(cfg)} AND ${D(cfg)})
       OR (ip.dchdate IS NULL AND ip.regdate <= ${D(cfg)})`;
  try {
    return await db.query(cfg, sql, [from, to, to]);
  } catch (e) {
    // บางฐานไม่มีตาราง physic_consult_for
    return db.query(cfg, sql.replace('cf.physic_consult_for_name AS cf_name', "'' AS cf_name")
      .replace(/LEFT JOIN physic_consult_for cf ON [^\n]*/, ''), [from, to, to]);
  }
}

/* ---------------- แหล่ง clinic (ovst.main_dep) ---------------- */
async function pullClinic(cfg, from, to, deps) {
  if (!deps.length) throw new Error('ยังไม่ได้กำหนดรหัสแผนกกายภาพบำบัด (main_dep) ในหน้าตั้งค่า');
  const sql = `SELECT 'C' AS src, o.vn AS src_id, o.hn AS hn, o.vn AS vn, o.an AS an, o.vstdate AS service_date,
      od.icd10 AS item_id, ic.name AS item_name, od.icd10 AS rehab_code, 1 AS qty,
      COALESCE(od.doctor, o.doctor) AS provider_code, v.pttype AS pttype, ${DX('v')}
    FROM ovst o
    JOIN vn_stat v ON v.vn = o.vn
    LEFT JOIN ovstdiag od ON od.vn = o.vn AND LEFT(od.icd10, 1) BETWEEN '0' AND '9'
    LEFT JOIN icd9cm1 ic ON ic.code = od.icd10
    WHERE o.vstdate BETWEEN ${D(cfg)} AND ${D(cfg)}
      AND o.main_dep IN (${deps.map(() => '?').join(',')})`;
  try {
    return await db.query(cfg, sql, [from, to, ...deps]);
  } catch (e) {
    // บางฐานไม่มีตาราง icd9cm1 → ตัดชื่อหัตถการออก
    return db.query(cfg, sql.replace("ic.name AS item_name", "'' AS item_name").replace(/LEFT JOIN icd9cm1 ic ON ic.code = od.icd10/, ''), [from, to, ...deps]);
  }
}

/* ---------------- IMC discharge ---------------- */
async function pullImcDischarge(cfg, from, to, prefixes) {
  if (!prefixes.length) return [];
  const likes = prefixes.map(() => 'a.pdx LIKE ?').join(' OR ');
  const sql = `SELECT 'IMC' AS src, ip.an AS src_id, ip.hn AS hn, ip.vn AS vn, ip.an AS an,
      ip.regdate AS admit_date, ip.dchdate AS discharge_date, a.pttype AS pttype, ${DX('a')}
    FROM ipt ip JOIN an_stat a ON a.an = ip.an
    WHERE ip.dchdate BETWEEN ${D(cfg)} AND ${D(cfg)} AND (${likes})`;
  return db.query(cfg, sql, [from, to, ...prefixes.map((p) => normIcd(p) + '%')]);
}

/* ---------------- ข้อมูลประกอบ ---------------- */
async function enrich(cfg, rows) {
  const hns = rows.map((r) => r.hn);
  // วินิจฉัยจาก ovstdiag / iptdiag — ใช้แทนเมื่อ vn_stat.pdx / an_stat.pdx ว่าง (ยังไม่ได้สรุป)
  // (ผู้ป่วยใน: ovstdiag ของ ipt.vn = การวินิจฉัยตอนรับ admit ใช้เป็นลำดับสุดท้าย)
  const needVn = rows.filter((r) => !s(r.pdx) && s(r.vn)).map((r) => r.vn);
  const needAn = rows.filter((r) => !s(r.pdx) && s(r.an)).map((r) => r.an);
  const [patients, doctors, pttypes, admits, odiag, idiag, provis] = await Promise.all([
    inQuery(cfg, 'SELECT hn, cid, pname, fname, lname, birthday, sex FROM patient', 'hn', hns).catch(() => []),
    inQuery(cfg, 'SELECT code, name, licenseno FROM doctor', 'code', rows.map((r) => r.provider_code)).catch(() => []),
    inQuery(cfg, 'SELECT pttype, name, hipdata_code FROM pttype', 'pttype', rows.map((r) => r.pttype)).catch(() => []),
    // ประวัติ admit ของผู้ป่วย (ใช้หาวันจำหน่ายล่าสุดสำหรับเคส OPD เพื่อนับกรอบเวลา IMC)
    inQuery(cfg, `SELECT ip.hn AS hn, ip.an AS an, ip.regdate AS regdate, ip.dchdate AS dchdate, a.pdx AS pdx
        FROM ipt ip LEFT JOIN an_stat a ON a.an = ip.an`, 'ip.hn', hns, ' AND ip.dchdate IS NOT NULL').catch(() => []),
    inQuery(cfg, 'SELECT vn AS k, icd10, diagtype FROM ovstdiag', 'vn', needVn).catch(() => []),
    inQuery(cfg, 'SELECT an AS k, icd10, diagtype FROM iptdiag', 'an', needAn).catch(() => []),
    // วินิจฉัยแรกรับ (provisional diagnosis) ของผู้ป่วยใน
    inQuery(cfg, "SELECT an AS k, provision_dx_icd AS icd10, '1' AS diagtype FROM ipt", 'an', needAn).catch(() => [])
  ]);
  const B = await barthelOf(cfg, hns);
  /** key -> [รหัส...] เรียงหลักก่อน (diagtype 1,2,3...) ตัดรหัสหัตถการ ICD-9 (ขึ้นต้นด้วยตัวเลข) ออก */
  const diagMap = (list) => {
    const m = new Map();
    list.filter((d) => /^[A-Z]/.test(normIcd(d.icd10)))
      .sort((a, b) => String(a.diagtype || '9').localeCompare(String(b.diagtype || '9')))
      .forEach((d) => { const k = s(d.k); if (!m.has(k)) m.set(k, []); const c = normIcd(d.icd10); if (!m.get(k).includes(c)) m.get(k).push(c); });
    return m;
  };
  const OD = diagMap(odiag), ID = diagMap(idiag), PV = diagMap(provis);
  // ลำดับผู้ป่วยใน: iptdiag (สรุปแล้ว) → provision_dx_icd (แรกรับ)
  for (const [k, v] of PV) if (!ID.has(k)) ID.set(k, v);
  const P = new Map(patients.map((p) => [s(p.hn), p]));
  const Dc = new Map(doctors.map((d) => [s(d.code), d]));
  const T = new Map(pttypes.map((t) => [s(t.pttype), t]));
  const A = new Map();
  for (const a of admits) {
    const k = s(a.hn);
    if (!A.has(k)) A.set(k, []);
    A.get(k).push({ an: s(a.an), regdate: ymd(a.regdate), dchdate: ymd(a.dchdate), pdx: normIcd(a.pdx) });
  }
  return { P, Dc, T, A, OD, ID, B };
}

/**
 * คะแนน Barthel Index ที่บันทึกใน HOSxP (แปลงเป็นสเกล 0–20)
 *  - physic_barthel_scale : แบบประเมินในงานกายภาพ (คะแนนรวม 0–100 ตาม physic_barthel_value)
 *  - barthel_assessment   : แบบประเมินทั่วไป (คะแนนรวม 0–20)
 * @returns Map hn -> [{ d: 'YYYY-MM-DD', score }] เรียงตามวันที่
 */
async function barthelOf(cfg, hns) {
  const out = new Map();
  const add = (hn, d, score) => {
    if (!d || score === null || score === undefined || isNaN(Number(score))) return;
    const k = s(hn);
    if (!out.has(k)) out.set(k, []);
    out.get(k).push({ d, score: Math.max(0, Math.min(20, Math.round(Number(score)))) });
  };
  let full = 100;
  try {
    const mx = await db.query(cfg, 'SELECT physic_barthel_activity_id AS a, MAX(value) AS m FROM physic_barthel_value GROUP BY physic_barthel_activity_id', []);
    const sum = mx.reduce((t, r) => t + (Number(r.m) || 0), 0);
    if (sum > 0) full = sum;
  } catch (e) { /* ใช้ค่าเริ่มต้น 100 */ }
  const [pb, ba] = await Promise.all([
    inQuery(cfg, 'SELECT hn, physic_barthel_scale_date AS d, score FROM physic_barthel_scale', 'hn', hns).catch(() => []),
    inQuery(cfg, 'SELECT hn, create_date AS d, barthel_score AS score FROM barthel_assessment', 'hn', hns).catch(() => [])
  ]);
  pb.forEach((r) => add(r.hn, ymd(r.d), r.score === null ? null : Number(r.score) * 20 / full));
  ba.forEach((r) => add(r.hn, ymd(r.d), r.score));
  for (const list of out.values()) list.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
  return out;
}

const addDaysYmd = (d, n) => { const t = new Date(d + 'T00:00:00'); t.setDate(t.getDate() + n); return ymd(t); };

/**
 * ดึงข้อมูลตามช่วงวันที่ คืนรายการเคสในรูปแบบ pmr_case (ยังไม่ผ่านกฎ)
 * @returns {Promise<{cases:Array, warnings:Array<string>}>}
 */
async function pull(cfg, sys, from, to) {
  const warnings = [];
  const raw = [];
  let attempts = 0;
  const safe = async (label, fn) => {
    attempts++;
    try { raw.push(...await fn()); } catch (e) { warnings.push(label + ': ' + (e.message || e)); }
  };

  if (sys.pullSource === 'clinic') {
    const deps = String(sys.physioDeps || '').split(',').map(s).filter(Boolean);
    await safe('แผนกกายภาพ (ovst)', () => pullClinic(cfg, from, to, deps));
  } else {
    await safe('กายภาพ OPD (physic_plan_detail)', () => pullPhysicOpd(cfg, from, to));
    await safe('กายภาพ IPD (physic_plan_ipd_detail)', () => pullPhysicIpd(cfg, from, to));
  }
  if (sys.includeImcDischarge) {
    const prefixes = (sys.targetGroups || []).filter((g) => g.imc).flatMap((g) => g.prefixes || []);
    await safe('ผู้ป่วยใน IMC ที่จำหน่าย (ipt/an_stat)', () => pullImcDischarge(cfg, from, to, prefixes));
  }

  if (attempts && warnings.length === attempts) {
    const e = new Error('ดึงข้อมูลจาก HOSxP ไม่สำเร็จ:\n' + warnings.join('\n'));
    e.status = 502;
    throw e;
  }
  // ตัดรายการกายอุปกรณ์ออก — ผู้ป่วยที่มีเฉพาะกายอุปกรณ์จะไม่เข้าคิวงานส่งออก
  const dev = await deviceCodes(cfg);
  let devSkipped = 0;
  if (dev.size) {
    for (let i = raw.length - 1; i >= 0; i--) {
      const x = raw[i];
      const code = s(x.item_id) || (x.src === 'I' && s(x.cf_id) ? 'CF' + s(x.cf_id) : '');
      if ((x.src === 'D' || x.src === 'I') && code && dev.has(code)) { raw.splice(i, 1); devSkipped++; }
    }
  }
  const { P, Dc, T, A, OD, ID, B } = await enrich(cfg, raw);
  const cases = [];
  for (const r of raw) {
    const hn = s(r.hn);
    if (!hn) continue;
    const an = s(r.an);
    const isIpd = r.src === 'I' || r.src === 'IMC' || (r.src === 'D' && an);
    const p = P.get(hn) || {};
    const doc = Dc.get(s(r.provider_code)) || {};
    const pt = T.get(s(r.pttype)) || {};
    let diags = diagList(r);
    if (!s(r.pdx)) {
      // vn_stat/an_stat ยังไม่มี PDx → ใช้วินิจฉัยหลักจาก iptdiag (ผู้ป่วยใน) หรือ ovstdiag (ผู้ป่วยนอก)
      const alt = (an && ID.get(an)) || OD.get(s(r.vn)) || [];
      diags = alt.concat(diags.filter((c) => !alt.includes(c)));
    }

    let admit = ymd(r.admit_date), dch = ymd(r.discharge_date);
    const service = ymd(r.service_date) || dch || ymd(r.reg_date) || admit;
    // เคส OPD: หาวันจำหน่ายผู้ป่วยในครั้งล่าสุดก่อนวันรับบริการ (ไว้นับกรอบเวลา IMC)
    if (!isIpd || (!dch && an)) {
      const list = (A.get(hn) || []).filter((x) => (an ? x.an === an : x.dchdate && x.dchdate <= service));
      list.sort((a, b) => (a.dchdate < b.dchdate ? 1 : -1));
      if (list[0]) { admit = admit || list[0].regdate; dch = dch || list[0].dchdate; }
    }

    // IPD: HOSxP มักไม่บันทึก physic_items_id ใน physic_plan_ipd_detail → ใช้โปรแกรมการรักษา (physic_consult_for) แทน รหัส "CF<id>"
    let itemCode = r.src === 'C' ? s(r.item_id) : (s(r.item_id) ? String(r.item_id) : '');
    let itemName = s(r.item_name);
    if (!itemCode && s(r.cf_id)) { itemCode = 'CF' + s(r.cf_id); itemName = s(r.cf_name); }

    // Barthel จาก HOSxP ในช่วงการรักษานี้: ตั้งแต่วัน admit (หรือ 1 ปีก่อนรับบริการ) ถึงวันจำหน่าย/วันรับบริการ
    const lo = admit || addDaysYmd(service, -365);
    const hi = (isIpd && dch) ? dch : (isIpd ? '9999-12-31' : service);
    const bl = (B.get(hn) || []).filter((x) => x.d >= lo && x.d <= hi);
    cases.push({
      case_key: r.src + ':' + s(r.src_id) + (r.src === 'C' ? ':' + itemCode : ''),
      source: r.src,
      hn, an: an || null, vn: s(r.vn) || null,
      cid: s(p.cid) || null,
      patient_name: [s(p.pname) + s(p.fname), s(p.lname)].filter(Boolean).join(' ') || null,
      birthday: ymd(p.birthday) || null,
      sex: s(p.sex) || null,
      pttype: s(r.pttype) || null,
      right_code: s(pt.hipdata_code) || null,
      visit_type: isIpd ? 'IPD' : 'OPD',
      service_date: service,
      admit_date: admit || null,
      discharge_date: dch || null,
      pdx_code: diags[0] || null,
      all_diag_codes: diags.join(','),
      service_setting: isIpd ? 'IPD' : 'OPD',
      his_proc_code: itemCode || null,
      his_proc_name: itemName || null,
      rehab_code: s(r.rehab_code) || null,
      qty: Number(r.qty) > 0 ? Number(r.qty) : 1,
      provider_code: s(r.provider_code) || null,
      provider_name: s(doc.name) || null,
      provider_license: s(doc.licenseno) || null,
      // ไม่เก็บลง pmr_case โดยตรง — case.sync ใช้เมื่อยังไม่มีแบบประเมิน Barthel ในแอป
      his_barthel_initial: bl.length ? bl[0].score : null,
      his_barthel_current: bl.length > 1 ? bl[bl.length - 1].score : null
    });
  }
  return { cases, warnings, raw: raw.length, devSkipped, deviceCodes: [...dev] };
}

/**
 * รหัสรายการ "กายอุปกรณ์" ใน HOSxP — ไม่นำมาส่งออก/จับคู่รหัส
 * เงื่อนไข: physic_items.physic_items_tool_chk = 'Y' หรืออยู่ในกลุ่ม (physic_group) ชื่อ "กายอุปกรณ์"
 * @returns {Promise<Set<string>>}
 */
async function deviceCodes(cfg) {
  const like = '%กายอุปกรณ์%';
  const rows = await db.query(cfg, `SELECT i.physic_items_id AS id FROM physic_items i
      LEFT JOIN physic_group g ON g.physic_group_id = i.physic_group_id
      WHERE i.physic_items_tool_chk = 'Y' OR g.physic_group_name LIKE ?`, [like])
    .catch(() => db.query(cfg, `SELECT i.physic_items_id AS id FROM physic_items i
      JOIN physic_group g ON g.physic_group_id = i.physic_group_id WHERE g.physic_group_name LIKE ?`, [like]))
    .catch(() => []);
  const set = new Set(rows.map((r) => String(r.id)));
  // ผู้ป่วยใน: โปรแกรมการรักษา (physic_consult_for) ที่เป็นกายอุปกรณ์ ดูจากชื่อ (ไม่รวมรายการ "training" เช่น Orthotic or prosthetic training)
  const cf = await db.query(cfg, 'SELECT physic_consult_for_id AS id, physic_consult_for_name AS name FROM physic_consult_for', []).catch(() => []);
  for (const r of cf) if (isDeviceName(r.name)) set.add('CF' + r.id);
  return set;
}

/** ชื่อโปรแกรม/รายการที่เป็นกายอุปกรณ์ (เฝือก/ดาม/support/รองเท้า/แผ่นรองเท้า) */
function isDeviceName(name) {
  const n = s(name).toLowerCase();
  if (!n || /training|ฝึก/.test(n)) return false;
  return /splint|support|brace|insole|shoe|off\s*-?\s*loading|orthosis|prosthesis|กายอุปกรณ์|รองเท้า|ดาม|เฝือก|อุปกรณ์เสริม|ขาเทียม|แขนเทียม/.test(n);
}

/** รายการหัตถการ/บริการกายภาพใน HOSxP สำหรับหน้าจับคู่รหัส (ไม่รวมกายอุปกรณ์) */
async function items(cfg, sys) {
  if (sys.pullSource === 'clinic') {
    try {
      return (await db.query(cfg, "SELECT code, name FROM icd9cm1 WHERE code LIKE '93%' ORDER BY code LIMIT 500", []))
        .map((r) => ({ code: s(r.code), name: s(r.name), rehab: s(r.code) }));
    } catch (e) { return []; }
  }
  // แสดงเฉพาะรายการที่เปิดใช้งาน (active_status = 'Y')
  const rows = await db.query(cfg, "SELECT physic_items_id AS id, name, f43_rehab_code AS rehab, price FROM physic_items WHERE active_status = 'Y' ORDER BY physic_items_id", [])
    .catch(() => db.query(cfg, 'SELECT physic_items_id AS id, name, f43_rehab_code AS rehab, price FROM physic_items ORDER BY physic_items_id', []));
  // โปรแกรมการรักษาผู้ป่วยใน (physic_consult_for) ใช้รหัส CF<id> — ใช้จับคู่เคส IPD ที่ไม่มี physic_items_id
  const cf = await db.query(cfg, "SELECT physic_consult_for_id AS id, physic_consult_for_name AS name FROM physic_consult_for WHERE active_status = 'Y' ORDER BY physic_consult_for_id", []).catch(() => []);
  const dev = await deviceCodes(cfg);
  return rows.filter((r) => !dev.has(String(r.id)))
    .map((r) => ({ code: String(r.id), name: s(r.name), rehab: s(r.rehab), price: Number(r.price) || 0 }))
    .concat(cf.filter((r) => !dev.has('CF' + r.id)).map((r) => ({ code: 'CF' + r.id, name: '[IPD] ' + s(r.name), rehab: '' })));
}

/** ค้นหาผู้ให้บริการ (ตาราง doctor) */
async function doctors(cfg, q) {
  const k = '%' + s(q) + '%';
  return (await db.query(cfg, 'SELECT code, name, licenseno FROM doctor WHERE name LIKE ? OR code LIKE ? OR licenseno LIKE ? ORDER BY name LIMIT 30', [k, k, k]))
    .map((r) => ({ code: s(r.code), name: s(r.name), license: s(r.licenseno) }));
}

async function ping(cfg) {
  const t = Date.now();
  await db.query(cfg, 'SELECT 1 AS ok', []);
  return Date.now() - t;
}

module.exports = { pull, items, doctors, ping, normIcd, deviceCodes };
