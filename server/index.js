'use strict';
/**
 * ระบบส่งออกข้อมูล Rehab PMR (เวชศาสตร์ฟื้นฟูและกายภาพบำบัด) — เชื่อมโยง HOSxP
 * Server: Express (port 3503)
 *
 * ความปลอดภัย
 *  - เส้นทาง API ถูกเข้ารหัสเป็นรหัส 24 หลัก (HMAC ของชื่อ endpoint กับ secret ประจำเครื่อง)
 *  - ทุก request/response ถูกเข้ารหัสด้วยกุญแจที่ได้จาก token ของสถานพยาบาล (รหัสสถานพยาบาล + 10 หลัก)
 *  - ถ้าไม่ส่ง token ที่ถูกต้องใน header X-API-Token จะไม่มีข้อมูลใด ๆ ส่งกลับ (เช่น ยิงจาก Postman)
 *  - endpoint ข้อมูลต้องมี session ที่ลงชื่อแล้ว + ตรวจสิทธิ์ตามบทบาท (RBAC)
 */
const path = require('path');
const fs = require('fs');
const express = require('express');
const cookieParser = require('cookie-parser');

const secure = require('./lib/secure');
const cfgStore = require('./lib/config');
const db = require('./lib/db');
const auth = require('./lib/auth');
const his = require('./lib/his');
const rules = require('./lib/rules');
const store = require('./lib/store');
const exporter = require('./lib/export');

const PORT = process.env.PORT || 3503;
const APP_SECRET = cfgStore.appSecret();
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const SESSION_TTL = 12 * 3600;   // 12 ชั่วโมง

/* ---------------- สิทธิ์ตามบทบาท ---------------- */
const T = 'THERAPIST', C = 'CLAIM', A = 'ADMIN';
const ENDPOINTS = {
  // เปิดก่อน login
  'settings.get': null, 'settings.test': null, 'settings.save': null, 'settings.token': null,
  'auth.login': null,
  // ทุกบทบาท
  'auth.me': [T, C, A], 'auth.logout': [T, C, A],
  'sys.get': [T, C, A], 'sys.ping': [T, C, A],
  'case.sync': [T, C, A], 'case.list': [T, C, A], 'case.get': [T, C, A], 'case.save': [T, C, A], 'case.revalidate': [T, C, A],
  'his.doctors': [T, C, A], 'his.items': [T, C, A], 'map.list': [T, C, A],
  'assess.save': [T, C, A], 'assess.delete': [T, C, A],
  'dash.summary': [T, C, A],
  // เจ้าหน้าที่เคลม / หัวหน้างาน
  'export.preview': [C, A], 'export.run': [C, A], 'export.download': [C, A], 'export.report': [C, A],
  'track.batches': [C, A], 'track.items': [C, A], 'track.result': [C, A], 'track.import': [C, A],
  'track.rejected': [C, A], 'track.requeue': [C, A], 'audit.list': [C, A],
  // ผู้ดูแลระบบ
  'sys.save': [A], 'map.save': [A], 'map.delete': [A], 'map.import': [A], 'map.auto': [A], 'map.reset': [A],
  'users.list': [A], 'users.save': [A], 'users.delete': [A]
};
const ROUTE_MAP = {}, ROUTE_REV = {};
for (const name of Object.keys(ENDPOINTS)) {
  const id = secure.routeId(APP_SECRET, name);
  ROUTE_MAP[name] = id;
  ROUTE_REV[id] = name;
}

/** cfg สำหรับคิวรี่ HOSxP — เชื่อมฐานข้อมูลตรงเท่านั้น (ยกเลิกการเข้าด้วย BMS Session แล้ว) */
async function hisCfg() {
  const cfg = cfgStore.load();
  if (!cfg.host || !cfg.database || !cfg.username) throw httpErr(400, 'ยังไม่ได้ตั้งค่าการเชื่อมต่อฐานข้อมูล HOSxP');
  return cfg;
}

/* ---------------- App ---------------- */
const app = express();
app.disable('x-powered-by');
app.use(express.text({ type: 'text/plain', limit: '20mb' }));
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});

const setupKey = () => 'SETUP-' + APP_SECRET.slice(0, 16);

function renderPage(file, res) {
  const cfg = cfgStore.load();
  const boot = { r: ROUTE_MAP, k: cfg.token || setupKey(), setup: !cfg.token, hosp: cfg.hospCode || '', hospName: cfg.hospName || '', ep: '/q/',
    db: cfg.token && cfg.host ? { driver: cfg.driver === 'postgres' ? 'postgresql' : 'mysql', host: cfg.host } : null };
  const html = fs.readFileSync(path.join(PUBLIC_DIR, file), 'utf8').replace('"__BOOT__"', JSON.stringify(boot));
  res.set('Cache-Control', 'no-store').type('html').send(html);
}
app.get('/', (req, res) => renderPage('login.html', res));
app.get('/login', (req, res) => renderPage('login.html', res));
app.get('/setup', (req, res) => renderPage('setup.html', res));
app.get('/app', (req, res) => renderPage('index.html', res));
app.use('/css', express.static(path.join(PUBLIC_DIR, 'css')));
app.use('/js', express.static(path.join(PUBLIC_DIR, 'js')));
app.use('/img', express.static(path.join(PUBLIC_DIR, 'img'), { maxAge: '7d' }));

/* ---------------- ตัวช่วย ---------------- */
function httpErr(status, msg) { const e = new Error(msg); e.status = status; return e; }
const fail = (res, code, msg) => res.status(code).json({ ok: false, error: msg });
const today = () => new Date().toLocaleDateString('sv-SE');
const dateOr = (v, d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : (d || today()));
const intOrNull = (v) => (v === '' || v === null || v === undefined ? null : (Number.isFinite(Number(v)) ? Math.round(Number(v)) : null));

const loginAttempts = new Map();
function throttle(key) {
  const rec = loginAttempts.get(key);
  return rec && rec.until > Date.now() ? Math.ceil((rec.until - Date.now()) / 1000) : 0;
}
function noteFail(key) {
  const rec = loginAttempts.get(key) || { n: 0, until: 0 };
  rec.n++;
  if (rec.n >= 5) { rec.until = Date.now() + 60000; rec.n = 0; }
  loginAttempts.set(key, rec);
}

/* ---------------- API เส้นทางเดียว: /q/:rid ---------------- */
app.post('/q/:rid', async (req, res) => {
  const name = ROUTE_REV[req.params.rid];
  if (!name) return fail(res, 404, 'ไม่พบปลายทางที่ร้องขอ');

  const cfg = cfgStore.load();
  const firstRun = !cfg.token;
  const sentToken = String(req.get('X-API-Token') || '').trim();
  let apiToken = cfg.token;

  if (firstRun) {
    apiToken = setupKey();
    if (!name.startsWith('settings.')) return fail(res, 401, 'ยังไม่ได้ตั้งค่าการเชื่อมต่อและ token');
    if (sentToken !== apiToken) return fail(res, 401, 'ต้องระบุ token ใน header: X-API-Token');
  } else {
    if (!sentToken) return fail(res, 401, 'ต้องระบุ token ของสถานพยาบาลใน header: X-API-Token');
    if (sentToken !== cfg.token) return fail(res, 403, 'token ไม่ถูกต้อง');
  }

  const payload = typeof req.body === 'string' ? secure.open(req.body, apiToken) : null;
  if (!payload) return fail(res, 400, 'รูปแบบคำขอไม่ถูกต้องหรือถอดรหัสไม่สำเร็จ');

  let session = null;
  const allowed = ENDPOINTS[name];
  if (allowed) {
    session = secure.verifySession(payload._s || req.cookies.rpmr || '', APP_SECRET);
    // เซสชันเดิมที่เข้าด้วย BMS Session ใช้ไม่ได้แล้ว ต้องเข้าระบบใหม่ด้วยชื่อผู้ใช้/รหัสผ่าน
    if (!session || session.mode === 'bms') return fail(res, 401, 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่');
    session.r = effRole(session);
    if (!allowed.includes(session.r)) return fail(res, 403, 'สิทธิ์ของคุณ (' + session.r + ') ไม่สามารถใช้งานส่วนนี้ได้');
  }

  try {
    const out = await handle(name, payload, session, req, res);
    res.type('text/plain').send(secure.seal(Object.assign({ ok: true }, out), apiToken));
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error('[' + name + ']', err);
    res.status(status).type('text/plain').send(secure.seal({ ok: false, error: err.message || 'เกิดข้อผิดพลาด', expired: status === 440 }, apiToken));
  }
});

/* ---------------- ตัวช่วยเกี่ยวกับเคส ---------------- */
function parseCase(c) {
  if (!c) return c;
  let msgs = [];
  try { msgs = JSON.parse(c.validation_messages || '[]'); } catch (e) { msgs = []; }
  const out = Object.assign({}, c, { validation_messages: msgs });
  if (c.imc_deadline_date) out.imc_days_left = rules.daysBetween(today(), c.imc_deadline_date);
  return out;
}

/** ประเมินกฎใหม่แล้วบันทึก */
function reevaluate(ids, sys, mapIdx) {
  const idx = mapIdx || store.mappingIndex();
  const s = sys || cfgStore.systemView();
  for (const id of ids) {
    const c = store.getCase(id);
    if (c) store.updateCase(id, rules.evaluate(c, s, idx));
  }
}

function summarize(rows) {
  const s = { all: rows.length, VALID: 0, WARNING: 0, ERROR: 0, PENDING: 0, exported: 0, ready: 0, rejected: 0, accepted: 0, amountReady: 0, amountAll: 0, imcNear: 0 };
  for (const r of rows) {
    if (!['EXPORTED', 'ACCEPTED'].includes(r.claim_status)) s[r.validation_status] = (s[r.validation_status] || 0) + 1;
    if (r.claim_status === 'EXPORTED') s.exported++;
    if (r.claim_status === 'ACCEPTED') s.accepted++;
    if (r.claim_status === 'REJECTED') s.rejected++;
    if (r.claim_status === 'READY') { s.ready++; s.amountReady += Number(r.estimated_amount) || 0; }
    s.amountAll += Number(r.estimated_amount) || 0;
    if (r.imc_days_left !== undefined && r.imc_days_left >= 0 && r.imc_days_left <= (cfgStore.load().alertDays || 30)) s.imcNear++;
  }
  return s;
}

function filterCases(rows, p, session) {
  let out = rows;
  if (p.visitType && p.visitType !== 'ALL') {
    out = out.filter((r) => (p.visitType === 'HOME_VISIT' ? (r.service_setting === 'HOME_VISIT' || r.service_setting === 'COMMUNITY') : r.visit_type === p.visitType));
  }
  if (p.group) out = out.filter((r) => r.target_group === p.group);
  if (p.right) out = out.filter((r) => String(r.right_code || '') === p.right);
  if (p.mine && session.dc) out = out.filter((r) => r.provider_code === session.dc);
  const q = String(p.q || '').trim().toLowerCase();
  if (q) {
    out = out.filter((r) => [r.hn, r.an, r.vn, r.cid, r.patient_name].some((v) => String(v || '').toLowerCase().includes(q)));
  }
  return out;
}

function statusFilter(rows, st) {
  if (!st || st === 'ALL') return rows;
  if (st === 'EXPORTED') return rows.filter((r) => r.claim_status === 'EXPORTED' || r.claim_status === 'ACCEPTED');
  if (st === 'REJECTED') return rows.filter((r) => r.claim_status === 'REJECTED');
  if (st === 'READY') return rows.filter((r) => !['EXPORTED', 'ACCEPTED'].includes(r.claim_status) && r.validation_status === 'VALID');
  if (st === 'WARNING') return rows.filter((r) => !['EXPORTED', 'ACCEPTED'].includes(r.claim_status) && r.validation_status === 'WARNING');
  if (st === 'ERROR') return rows.filter((r) => !['EXPORTED', 'ACCEPTED'].includes(r.claim_status) && r.validation_status === 'ERROR');
  return rows;
}

/** ตรวจ duplicate guard + ความพร้อมก่อนส่งออก */
function checkExportable(ids, allowResubmit) {
  const ok = [], blocked = [];
  for (const id of ids) {
    const c = store.getCase(id);
    if (!c) continue;
    if (c.validation_status === 'ERROR') { blocked.push({ id, hn: c.hn, reason: 'ข้อมูลไม่ผ่านการตรวจสอบ (Error)' }); continue; }
    if (['EXPORTED', 'ACCEPTED'].includes(c.claim_status) && !allowResubmit) {
      const h = store.caseHistory(id)[0];
      blocked.push({ id, hn: c.hn, reason: 'เคยส่งออกแล้ว' + (h ? ' ในรอบ ' + h.batch_code + ' (' + h.submitted_at + ')' : ''), duplicate: true });
      continue;
    }
    ok.push(c);
  }
  return { ok, blocked };
}

/* ---------------- ตัวจัดการแต่ละ endpoint ---------------- */
async function handle(name, p, session, req, res) {
  switch (name) {

    /* ===== ตั้งค่าการเชื่อมต่อ (หน้า login) ===== */
    case 'settings.get':
      return { config: cfgStore.publicView() };

    case 'settings.token': {
      const h = String(p.hospCode || '').trim();
      if (!/^\d{5}$|^\d{9}$/.test(h)) throw httpErr(400, 'รหัสสถานพยาบาลต้องเป็นตัวเลข 5 หรือ 9 หลัก');
      return { token: secure.generateToken(h) };
    }

    case 'settings.test': {
      const cur = cfgStore.load();
      const test = connFrom(p, cur);
      if (!test.host || !test.database || !test.username) throw httpErr(400, 'กรุณากรอก IP Server, Database และ Username ให้ครบ');
      return { result: await db.testConnection(test) };
    }

    case 'settings.save': {
      const cur = cfgStore.load();
      const next = connFrom(p, cur);
      next.hospCode = String(p.hospCode || '').trim();
      if (!/^\d{5}$|^\d{9}$/.test(next.hospCode)) throw httpErr(400, 'รหัสสถานพยาบาลต้องเป็นตัวเลข 5 หรือ 9 หลัก');
      next.token = String(p.token || '').trim() || secure.generateToken(next.hospCode);
      if (!next.token.startsWith(next.hospCode) || next.token.length !== next.hospCode.length + 10) {
        throw httpErr(400, 'Token ต้องขึ้นต้นด้วยรหัสสถานพยาบาลและตามด้วยรหัส 10 หลัก (กดปุ่มสร้าง Token)');
      }
      if (!next.host || !next.database || !next.username) throw httpErr(400, 'กรุณากรอก IP Server, Database และ Username ให้ครบ');
      await db.closeAll();
      cfgStore.save(next);
      store.audit(session || { u: 'setup', r: '-' }, 'CONFIG_CHANGE', 'pmr_config', next.hospCode, { driver: next.driver, host: next.host, database: next.database, tokenChanged: next.token !== cur.token });
      return { config: cfgStore.publicView(), token: next.token };
    }

    /* ===== เข้าสู่ระบบ ===== */
    case 'auth.login': {
      const cfg = await hisCfg(null);
      const key = (req.ip || '') + '|' + String(p.username || '');
      const wait = throttle(key);
      if (wait) throw httpErr(429, 'พยายามเข้าสู่ระบบบ่อยเกินไป กรุณารออีก ' + wait + ' วินาที');
      const r = await auth.login(cfg, p.username, p.password);
      if (!r.ok) {
        if (!r.dbError) noteFail(key);
        throw httpErr(r.dbError ? 502 : 401, r.reason);
      }
      loginAttempts.delete(key);
      // ผู้ดูแลระบบ = officer ที่มีสิทธิ์งาน officer_task_id 77 ใน HOSxP เท่านั้น
      const adm = await auth.isAdmin(cfg, r.user.officerId);
      store.syncAdmin(r.user.username, r.user.name, adm);
      return startSession(res, { u: r.user.username, n: r.user.name, dc: r.user.doctorCode, mode: 'db', a: adm ? 1 : 0 });
    }

    case 'auth.me':
      return { user: userView(session), mode: session.mode || 'db' };

    case 'auth.logout':
      res.clearCookie('rpmr');
      store.audit(session, 'LOGOUT');
      return { loggedOut: true };

    /* ===== ค่าตั้งระบบ ===== */
    case 'sys.get':
      return {
        sys: cfgStore.systemView(), conn: cfgStore.publicView(), mode: session.mode,
        templates: Object.fromEntries(Object.entries(exporter.TEMPLATES).map(([k, v]) => [k, v.label])), templateInfo: exporter.templateInfo(),
        forms: rules.FORMS, phases: rules.PHASES, settings: rules.SETTING_LABEL, user: userView(session)
      };

    case 'sys.ping': {
      const t0 = Date.now();
      try {
        const cfg = await hisCfg(session);
        const ms = await his.ping(cfg);
        return { online: true, latency: ms, mode: session.mode, at: new Date().toISOString() };
      } catch (e) { return { online: false, error: e.message, latency: Date.now() - t0 }; }
    }

    case 'sys.save': {
      const cur = cfgStore.load();
      const allowed = ['hospName', 'signerName', 'signerPosition', 'pullSource', 'physioDeps', 'includeImcDischarge', 'imcWindowDays',
        'alertDays', 'claimRights', 'targetGroups', 'exportMode', 'outputDir', 'apiEndpoint', 'apiToken'];
      const next = {};
      for (const k of allowed) if (p[k] !== undefined) next[k] = p[k];
      if (next.apiToken === '********') next.apiToken = cur.apiToken;
      if (next.targetGroups) {
        if (!Array.isArray(next.targetGroups)) throw httpErr(400, 'รูปแบบกลุ่มเป้าหมายไม่ถูกต้อง');
        next.targetGroups = next.targetGroups.map((g) => ({
          key: String(g.key || '').trim().toUpperCase(), label: String(g.label || g.key || ''), imc: !!g.imc,
          prefixes: (Array.isArray(g.prefixes) ? g.prefixes : String(g.prefixes || '').split(',')).map((x) => String(x).trim().toUpperCase()).filter(Boolean)
        })).filter((g) => g.key && g.key !== 'GENERAL');
      }
      cfgStore.save(next);
      store.audit(session, 'CONFIG_CHANGE', 'pmr_config', null, Object.assign({}, next, { apiToken: next.apiToken ? '***' : undefined }));
      // กฎเปลี่ยน → ประเมินเคสที่ยังไม่ส่งใหม่ทั้งหมด
      const open = store.db.prepare("SELECT id FROM pmr_case WHERE claim_status NOT IN ('EXPORTED','ACCEPTED')").all().map((r) => r.id);
      reevaluate(open);
      return { sys: cfgStore.systemView(), reevaluated: open.length };
    }

    /* ===== ดึงข้อมูลจาก HOSxP ===== */
    case 'case.sync': {
      const cfg = await hisCfg(session);
      const sys = cfgStore.systemView();
      const from = dateOr(p.from), to = dateOr(p.to, from);
      if (from > to) throw httpErr(400, 'วันที่เริ่มต้องไม่เกินวันที่สิ้นสุด');
      const t0 = Date.now();
      const r = await his.pull(cfg, sys, from, to);
      // อัปเดตตาราง mapping ตาม HOSxP (รหัส F43 / ราคา ที่แก้ใน HOSxP จะตามมาเอง) — ไม่ให้ล้มทั้ง sync ถ้าพลาด
      try { await refreshMapping(session, false); } catch (e) { r.warnings.push('อัปเดตรหัสหัตถการจาก HOSxP: ' + e.message); }
      // เคสกายอุปกรณ์ที่เคยดึงไว้ก่อนหน้า (ยังไม่ส่ง) → เอาออกจากคิว
      const devPurged = store.purgeDevice(r.deviceCodes || []).cases;
      const idx = store.mappingIndex();
      let created = 0, updated = 0;
      store.tx(() => {
        for (const c of r.cases) {
          const u = store.upsertCase(c);
          if (u.locked) continue;   // ส่งออก/ยืนยันแล้ว — ไม่แตะ
          if (u.created) created++; else updated++;
          // Barthel จาก HOSxP — ใช้เฉพาะเมื่อยังไม่มีแบบประเมินที่กรอกในแอป (ค่าที่กรอกในแอปมีลำดับความสำคัญกว่า)
          if (c.his_barthel_initial !== null && !hasAppBarthel(c.hn)) {
            store.updateCase(u.id, { barthel_initial: c.his_barthel_initial, barthel_current: c.his_barthel_current });
          }
          const cur = store.getCase(u.id);
          store.updateCase(u.id, rules.evaluate(cur, sys, idx));
        }
      });
      store.audit(session, 'SYNC_HIS', 'pmr_case', null, { from, to, fetched: r.cases.length, created, updated, deviceSkipped: r.devSkipped, devicePurged: devPurged, warnings: r.warnings });
      return { from, to, fetched: r.cases.length, created, updated, deviceSkipped: r.devSkipped, warnings: r.warnings, elapsed: Date.now() - t0, syncedAt: new Date().toISOString() };
    }

    case 'case.list': {
      const from = dateOr(p.from), to = dateOr(p.to, from);
      const base = filterCases(store.listCases({ from, to }).map(parseCase), p, session);
      const summary = summarize(base);
      const rows = statusFilter(base, p.status).slice(0, 5000);
      // ค่าตามโครงสร้างไฟล์ส่งออกที่เลือก (แสดงเต็มทุกคอลัมน์ในหน้าคิวงาน)
      const tpl = exporter.TEMPLATES[p.tpl] ? p.tpl : 'PMR';
      const t = exporter.table(tpl, rows, { hcode: cfgStore.load().hospCode });
      rows.forEach((r, i) => { r.x = t.rows[i]; });
      return { from, to, summary, total: rows.length, tpl, head: t.head, rows };
    }

    case 'case.get': {
      const c = parseCase(store.getCase(Number(p.id)));
      if (!c) throw httpErr(404, 'ไม่พบเคส');
      return { case: c, assessments: store.assessmentsOfHn(c.hn), history: store.caseHistory(c.id),
        mapping: store.listMapping().filter((m) => m.is_active) };
    }

    case 'case.save': {
      const id = Number(p.id);
      const c = store.getCase(id);
      if (!c) throw httpErr(404, 'ไม่พบเคส');
      if (c.claim_status === 'ACCEPTED') throw httpErr(409, 'เคสนี้ได้รับการยืนยันจ่ายแล้ว แก้ไขไม่ได้');
      if (c.claim_status === 'EXPORTED' && !p.forceEdit) throw httpErr(409, 'เคสนี้ส่งออกแล้ว หากต้องการแก้ไขให้บันทึกผลตีกลับก่อน หรือเลือกแก้ไขเพื่อส่งซ้ำ');
      const f = p.fields || {};
      const upd = {};
      const txt = (k) => { if (f[k] !== undefined) upd[k] = String(f[k] || '').trim() || null; };
      ['cid', 'pdx_code', 'provider_name', 'provider_code', 'provider_license', 'clinical_note', 'discharge_date', 'admit_date'].forEach(txt);
      if (upd.pdx_code) upd.pdx_code = upd.pdx_code.toUpperCase().replace(/\./g, '');
      for (const k of ['discharge_date', 'admit_date']) if (upd[k] && !/^\d{4}-\d{2}-\d{2}$/.test(upd[k])) throw httpErr(400, 'รูปแบบวันที่ไม่ถูกต้อง');
      if (f.barthel_initial !== undefined) upd.barthel_initial = intOrNull(f.barthel_initial);
      if (f.barthel_current !== undefined) upd.barthel_current = intOrNull(f.barthel_current);
      if (f.qty !== undefined) upd.qty = Number(f.qty) > 0 ? Number(f.qty) : 1;
      if (f.doc_ready !== undefined) upd.doc_ready = f.doc_ready ? 1 : 0;
      if (f.service_setting !== undefined) {
        if (!rules.SETTINGS.includes(f.service_setting)) throw httpErr(400, 'ประเภทสถานที่บริการไม่ถูกต้อง');
        upd.service_setting = f.service_setting;
      }
      if (f.target_group !== undefined) {
        if (f.target_group === '' || f.target_group === 'AUTO') { upd.target_group_manual = 0; }
        else { upd.target_group = f.target_group; upd.target_group_manual = 1; }
      }
      if (f.pmr_code !== undefined) {
        if (f.pmr_code === '' || f.pmr_code === 'AUTO') { upd.pmr_code_manual = 0; }
        else { upd.pmr_code = String(f.pmr_code).trim(); upd.pmr_code_manual = 1; }
      }
      if (c.claim_status === 'EXPORTED' && p.forceEdit) upd.claim_status = 'REJECTED';
      store.updateCase(id, upd);
      reevaluate([id]);
      store.audit(session, 'EDIT_CASE', 'pmr_case', id, { hn: c.hn, fields: Object.keys(upd) });
      const after = parseCase(store.getCase(id));
      return { case: after };
    }

    case 'case.revalidate': {
      const from = dateOr(p.from), to = dateOr(p.to, from);
      const ids = store.listCases({ from, to }).filter((c) => !rules.LOCKED_CLAIM.includes(c.claim_status)).map((c) => c.id);
      reevaluate(ids);
      store.audit(session, 'VALIDATE', 'pmr_case', null, { from, to, count: ids.length });
      return { count: ids.length };
    }

    /* ===== แบบประเมิน ===== */
    case 'assess.save': {
      const c = store.getCase(Number(p.caseId));
      if (!c) throw httpErr(404, 'ไม่พบเคส');
      const form = String(p.form || 'BARTHEL');
      const phase = rules.PHASES[p.phase] ? p.phase : 'LATEST';
      const total = rules.scoreForm(form, p.items || {});
      const date = dateOr(p.date);
      const aid = store.addAssessment({ hn: c.hn, case_id: c.id, form, phase, assess_date: date, items: p.items, total, assessor: session.n || session.u });
      // Barthel: อัปเดตคะแนนแรกรับ/ล่าสุดของทุกเคสที่ยังไม่ส่งของผู้ป่วยคนนี้
      if (form === 'BARTHEL') syncBarthel(c.hn);
      store.audit(session, 'ASSESS', 'pmr_assessment', aid, { hn: c.hn, form, phase, total });
      return { id: aid, total, case: parseCase(store.getCase(c.id)), assessments: store.assessmentsOfHn(c.hn) };
    }

    case 'assess.delete': {
      const row = store.db.prepare('SELECT * FROM pmr_assessment WHERE id = ?').get(Number(p.id));
      if (!row) throw httpErr(404, 'ไม่พบแบบประเมิน');
      store.deleteAssessment(row.id);
      if (row.form === 'BARTHEL') syncBarthel(row.hn);
      store.audit(session, 'ASSESS_DELETE', 'pmr_assessment', row.id, { hn: row.hn });
      return { deleted: true, assessments: store.assessmentsOfHn(row.hn) };
    }

    /* ===== HOSxP lookups / mapping ===== */
    case 'his.doctors': return { doctors: await his.doctors(await hisCfg(session), p.q) };
    case 'his.items': return { items: await his.items(await hisCfg(session), cfgStore.systemView()) };
    case 'map.list': return { mapping: store.listMapping(), auto: mapAutoInfo() };

    // นำเข้ารายการบริการกายภาพที่เปิดใช้งานใน HOSxP เข้าตาราง mapping อัตโนมัติ (เพิ่มเฉพาะรหัสใหม่)
    case 'map.auto': {
      const r = await refreshMapping(session, true);
      return { imported: r.added, updated: r.updated, deviceRemoved: r.deviceRemoved || 0, total: r.total, mapping: store.listMapping(), auto: mapAutoInfo() };
    }
    // คืนแถวที่แก้เองกลับไปใช้รหัส F43 / ราคาจาก HOSxP
    case 'map.reset': {
      store.resetMapping(Number(p.id));
      store.audit(session, 'MAPPING_RESET', 'pmr_code_mapping', p.id);
      await refreshMapping(session, true);
      return { mapping: store.listMapping() };
    }

    case 'map.save': {
      const id = store.saveMapping(p.mapping || {});
      store.audit(session, 'MAPPING_SAVE', 'pmr_code_mapping', id, p.mapping);
      reevaluateOpen();
      return { id, mapping: store.listMapping() };
    }
    case 'map.delete': {
      store.deleteMapping(Number(p.id));
      store.audit(session, 'MAPPING_DELETE', 'pmr_code_mapping', p.id);
      reevaluateOpen();
      return { mapping: store.listMapping() };
    }
    case 'map.import': {
      const rows = Array.isArray(p.rows) ? p.rows : [];
      let n = 0; const errors = [];
      store.tx(() => {
        rows.forEach((r, i) => { try { store.saveMapping(r); n++; } catch (e) { errors.push('แถว ' + (i + 2) + ': ' + e.message); } });
      });
      store.audit(session, 'MAPPING_IMPORT', 'pmr_code_mapping', null, { imported: n, errors: errors.length });
      reevaluateOpen();
      return { imported: n, errors, mapping: store.listMapping() };
    }

    /* ===== ส่งออก ===== */
    case 'export.preview': {
      const ids = (p.ids || []).map(Number);
      const r = checkExportable(ids, !!p.resubmit);
      return { exportable: r.ok.length, amount: r.ok.reduce((s, c) => s + (Number(c.estimated_amount) || 0), 0), blocked: r.blocked };
    }

    case 'export.run': {
      const ids = (p.ids || []).map(Number);
      if (!ids.length) throw httpErr(400, 'ยังไม่ได้เลือกเคสที่จะส่งออก');
      const channel = String(p.channel || 'FILE_XLSX');
      const template = exporter.TEMPLATES[p.template] ? p.template : 'PMR';
      const sys = cfgStore.load();
      if (!sys.hospCode) throw httpErr(400, 'ยังไม่ได้ตั้งรหัสสถานพยาบาล');
      const { ok, blocked } = checkExportable(ids, !!p.resubmit);
      if (!ok.length) throw httpErr(409, 'ไม่มีเคสที่ส่งออกได้ (' + blocked.length + ' เคสถูกกันไว้ — ดูรายละเอียดในหน้าต่างยืนยัน)');
      const ctx = { hcode: sys.hospCode };
      const batchCode = store.nextBatchCode(sys.hospCode);
      const amount = Math.round(ok.reduce((s, c) => s + (Number(c.estimated_amount) || 0), 0) * 100) / 100;
      const resubmit = !!p.resubmit || ok.some((c) => c.claim_status === 'REJECTED');

      if (channel === 'API') {
        const r = await exporter.submitApi(sys, template, ok, ctx, batchCode);
        if (!r.ok) {
          store.audit(session, 'SUBMIT_API_FAIL', 'pmr_submission_batch', batchCode, { status: r.status, body: r.text.slice(0, 2000), cases: ok.length });
          throw httpErr(502, 'ระบบปลายทางตอบกลับผิดพลาด (HTTP ' + r.status + '): ' + r.text.slice(0, 300));
        }
        const bid = store.createBatch({ batch_code: batchCode, channel, template, total_cases: ok.length, valid_cases: ok.length,
          total_amount: amount, is_resubmit: resubmit, api_response_code: String(r.status), api_response_body: r.text, submitted_by: session.u }, ok.map((c) => c.id));
        let accepted = 0, rejected = 0;
        for (const it of r.perCase) {
          if (store.setItemResult(bid, it.caseId, it.status, it.code, it.reason)) it.status === 'ACCEPTED' ? accepted++ : rejected++;
        }
        store.audit(session, resubmit ? 'RESUBMIT' : 'SUBMIT_API', 'pmr_submission_batch', bid, { batchCode, cases: ok.length, accepted, rejected });
        return { batchId: bid, batchCode, sent: ok.length, blocked, amount, api: { status: r.status, accepted, rejected, body: r.text.slice(0, 3000) } };
      }

      const f = await exporter.buildFile(channel, template, ok, ctx, sys, batchCode);
      const bid = store.createBatch({ batch_code: batchCode, channel, template, file_name: f.fileName, file_path: f.filePath,
        total_cases: ok.length, valid_cases: ok.length, total_amount: amount, is_resubmit: resubmit, submitted_by: session.u }, ok.map((c) => c.id));
      store.audit(session, resubmit ? 'RESUBMIT' : 'EXPORT', 'pmr_submission_batch', bid, { batchCode, channel, template, cases: ok.length, file: f.fileName });
      return { batchId: bid, batchCode, sent: ok.length, blocked, amount, file: { name: f.fileName, data: f.buffer.toString('base64') } };
    }

    case 'export.download': {
      const b = store.getBatch(Number(p.id));
      if (!b || !b.file_path) throw httpErr(404, 'รอบนี้ไม่มีไฟล์');
      if (!fs.existsSync(b.file_path)) throw httpErr(404, 'ไม่พบไฟล์ในโฟลเดอร์ส่งออก: ' + b.file_name);
      store.audit(session, 'DOWNLOAD', 'pmr_submission_batch', b.id, { file: b.file_name });
      return { file: { name: b.file_name, data: fs.readFileSync(b.file_path).toString('base64') } };
    }

    case 'export.report': {
      const from = dateOr(p.from), to = dateOr(p.to, from);
      const rows = filterCases(store.listCases({ from, to }).map(parseCase), p, session);
      const d = dashboard(rows);
      const full = exporter.table('PMR', rows, { hcode: cfgStore.load().hospCode });
      const buf = await exporter.toXlsx([
        { name: 'สรุป', head: ['รายการ', 'ค่า'], rows: [['ช่วงวันที่', from + ' ถึง ' + to], ['เคสทั้งหมด', d.kpi.total], ['พร้อมส่ง (%)', d.kpi.readyPct],
          ['IMC ใกล้ครบกำหนด', d.kpi.imcNear], ['ประมาณการยอดเบิก', d.kpi.amount], ['ส่งออกแล้ว', d.kpi.exported], ['ถูกตีกลับ', d.kpi.rejected]] },
        { name: 'ตามกลุ่ม', head: ['กลุ่ม', 'เคส', 'Barthel แรกรับ (เฉลี่ย)', 'Barthel ล่าสุด (เฉลี่ย)', 'ADL Gain (เฉลี่ย)', 'ยอดประมาณการ'],
          rows: d.byGroup.map((g) => [g.label, g.count, g.bInit, g.bCur, g.gain, g.amount]) },
        { name: 'ตามผู้ให้บริการ', head: ['ผู้ให้บริการ', 'ใบประกอบฯ', 'เคส', 'พร้อมส่ง', 'Error', 'ยอดประมาณการ'],
          rows: d.byProvider.map((x) => [x.name, x.license, x.count, x.valid, x.error, x.amount]) },
        { name: 'ตามสิทธิ', head: ['สิทธิ', 'เคส', 'ยอดประมาณการ'], rows: d.byRight.map((x) => [x.key, x.count, x.amount]) },
        { name: 'รายละเอียด', head: full.head, rows: full.rows }
      ]);
      store.audit(session, 'REPORT', null, null, { from, to });
      return { file: { name: 'RehabPMR_report_' + from.replace(/-/g, '') + '_' + to.replace(/-/g, '') + '.xlsx', data: buf.toString('base64') } };
    }

    /* ===== ติดตามสถานะ ===== */
    case 'track.batches': return { batches: store.listBatches(500) };
    case 'track.items': return { batch: store.getBatch(Number(p.id)), items: store.batchItems(Number(p.id)) };

    case 'track.result': {
      const st = String(p.status || '').toUpperCase();
      if (!['ACCEPTED', 'REJECTED', 'EXPORTED'].includes(st)) throw httpErr(400, 'สถานะไม่ถูกต้อง');
      const n = store.setItemResult(Number(p.batchId), Number(p.caseId), st, p.code, p.reason);
      if (!n) throw httpErr(404, 'ไม่พบรายการในรอบนี้');
      store.audit(session, 'CLAIM_RESULT', 'pmr_submission_item', p.batchId + ':' + p.caseId, { status: st, code: p.code, reason: p.reason });
      return { items: store.batchItems(Number(p.batchId)) };
    }

    case 'track.import': {
      // rows: [{ case_id | hn+service_date, status, code, reason }] สำหรับรอบที่เลือก
      const bid = Number(p.batchId);
      const items = store.batchItems(bid);
      if (!items.length) throw httpErr(404, 'ไม่พบรอบส่งออก');
      let accepted = 0, rejected = 0; const unmatched = [];
      for (const r of (p.rows || [])) {
        const st = /R|REJECT|DENY|ไม่ผ่าน|ปฏิเสธ/i.test(String(r.status || '')) ? 'REJECTED' : (/A|ACCEPT|PASS|ผ่าน|จ่าย/i.test(String(r.status || '')) ? 'ACCEPTED' : '');
        const hit = items.find((it) => (r.case_id && String(it.case_id) === String(r.case_id)) ||
          (r.hn && String(it.hn) === String(r.hn) && (!r.service_date || String(it.service_date).replace(/-/g, '') === String(r.service_date).replace(/-/g, ''))) ||
          (r.pid && String(it.cid) === String(r.pid) && (!r.service_date || String(it.service_date).replace(/-/g, '') === String(r.service_date).replace(/-/g, ''))));
        if (!hit || !st) { unmatched.push(r); continue; }
        store.setItemResult(bid, hit.case_id, st, r.code, r.reason);
        st === 'ACCEPTED' ? accepted++ : rejected++;
      }
      store.audit(session, 'IMPORT_RESPONSE', 'pmr_submission_batch', bid, { accepted, rejected, unmatched: unmatched.length });
      return { accepted, rejected, unmatched: unmatched.slice(0, 50), items: store.batchItems(bid) };
    }

    case 'track.rejected': return { rows: store.rejectedOpen() };

    case 'track.requeue': {
      const c = store.getCase(Number(p.caseId));
      if (!c) throw httpErr(404, 'ไม่พบเคส');
      // ประเมินใหม่ — ถ้าผ่าน สถานะยังเป็น REJECTED (จะถูกเลือกส่งซ้ำได้จากคิวงาน)
      reevaluate([c.id]);
      store.audit(session, 'REQUEUE', 'pmr_case', c.id, { hn: c.hn });
      return { case: parseCase(store.getCase(c.id)) };
    }

    /* ===== แดชบอร์ด ===== */
    case 'dash.summary': {
      const from = dateOr(p.from), to = dateOr(p.to, from);
      const rows = filterCases(store.listCases({ from, to }).map(parseCase), p, session);
      return Object.assign({ from, to }, dashboard(rows));
    }

    /* ===== Audit / Users ===== */
    case 'audit.list': {
      const from = dateOr(p.from), to = dateOr(p.to, from);
      return { rows: store.auditList(from, to, p.action, 2000) };
    }
    case 'users.list': return { users: store.listRoles(), roles: store.ROLES };
    case 'users.save': {
      const u = String(p.username || '').trim();
      if (!u) throw httpErr(400, 'กรุณาระบุชื่อผู้ใช้');
      // ADMIN กำหนดจากสิทธิ์งาน officer_task_id 77 ใน HOSxP เท่านั้น — ตั้ง/ถอดในแอปไม่ได้
      if (p.role === A) throw httpErr(400, 'สิทธิ์ผู้ดูแลระบบกำหนดจาก HOSxP (สิทธิ์งาน "ผู้ดูแล : ตั้งค่าระบบ" รหัส 77) — ตั้งในแอปไม่ได้');
      if (store.roleOf(u) === A) throw httpErr(400, 'ผู้ใช้นี้เป็นผู้ดูแลระบบตามสิทธิ์ใน HOSxP — เปลี่ยนสิทธิ์ในแอปไม่ได้');
      store.setRole(u, p.role, p.displayName);
      store.audit(session, 'ROLE_CHANGE', 'pmr_user_role', u, { role: p.role });
      return { users: store.listRoles() };
    }
    case 'users.delete': {
      if (String(p.username) === session.u) throw httpErr(400, 'ไม่สามารถลบสิทธิ์ของตนเองได้');
      store.deleteRole(String(p.username));
      store.audit(session, 'ROLE_DELETE', 'pmr_user_role', p.username);
      return { users: store.listRoles() };
    }

    default: throw httpErr(404, 'ไม่รู้จักคำสั่งนี้');
  }
}

/* ---------------- ฟังก์ชันประกอบ ---------------- */
function connFrom(p, cur) {
  const driver = p.driver === 'postgres' ? 'postgres' : 'mysql';
  return {
    driver,
    host: String(p.host || '').trim(),
    port: parseInt(p.port, 10) || (driver === 'postgres' ? 5432 : 3306),
    database: String(p.database || '').trim(),
    username: String(p.username || '').trim(),
    password: (p.password === '********' || p.password === undefined) ? cur.password : String(p.password)
  };
}

function startSession(res, body) {
  const role = effRole(body);
  const token = secure.signSession(body, APP_SECRET, SESSION_TTL);
  res.cookie('rpmr', token, { httpOnly: true, sameSite: 'lax', maxAge: SESSION_TTL * 1000 });
  store.audit({ u: body.u, r: role }, 'LOGIN', null, null, { mode: body.mode });
  return { session: token, user: Object.assign(userView(body), { role }) };
}

/** สิทธิ์ที่ใช้จริง: ADMIN เฉพาะ session ที่ตรวจพบสิทธิ์งาน 77 ตอนเข้าระบบ ไม่งั้นใช้สิทธิ์ในแอป (ADMIN เดิม → THERAPIST) */
function effRole(s) {
  if (s.a) return 'ADMIN';
  const r = store.roleOf(s.u, s.n);
  return r === 'ADMIN' ? 'THERAPIST' : r;
}

function userView(s) {
  return { username: s.u, name: s.n, doctorCode: s.dc || '', role: s.r || effRole(s), mode: s.mode || 'db', location: s.loc || '' };
}

/**
 * ดึงรายการบริการกายภาพที่เปิดใช้งานจาก HOSxP เข้าตาราง mapping (เพิ่มใหม่ + อัปเดตแถวที่ยังเป็นค่าจาก HOSxP)
 * @param force false = ข้ามถ้าเพิ่งทำไปไม่ถึง 10 นาที (ใช้ตอน sync อัตโนมัติ)
 */
let lastMapRefresh = 0;
async function refreshMapping(session, force) {
  if (!force && Date.now() - lastMapRefresh < 10 * 60 * 1000) return { added: 0, updated: 0, total: 0 };
  const items = await his.items(await hisCfg(session), cfgStore.systemView());
  const r = store.autoMapping(items);
  // ตัดรายการกายอุปกรณ์ออกจากตาราง mapping (และเคสที่ยังไม่ส่ง)
  const pg = store.purgeDevice(await his.deviceCodes(await hisCfg(session)));
  r.deviceRemoved = pg.mapping;
  lastMapRefresh = Date.now();
  if (r.added || r.updated || pg.mapping || pg.cases) {
    store.audit(session, 'MAPPING_AUTO', 'pmr_code_mapping', null, r);
    reevaluateOpen();
  }
  return Object.assign({ total: items.length }, r);
}

function reevaluateOpen() {
  const open = store.db.prepare("SELECT id FROM pmr_case WHERE claim_status NOT IN ('EXPORTED','ACCEPTED')").all().map((r) => r.id);
  reevaluate(open);
}

/** ดึงคะแนน Barthel แรกรับ (INITIAL ครั้งแรก) และล่าสุด (DISCHARGE/LATEST/INTERIM ครั้งล่าสุด) ไปใส่ในเคสของผู้ป่วย */
const hasAppBarthel = (hn) => store.assessmentsOfHn(hn).some((a) => a.form === 'BARTHEL');

function syncBarthel(hn) {
  const list = store.assessmentsOfHn(hn).filter((a) => a.form === 'BARTHEL');
  const initial = list.find((a) => a.phase === 'INITIAL') || list[0];
  const later = list.filter((a) => a !== initial);
  const latest = later[later.length - 1];
  const ids = store.casesOfHn(hn).filter((c) => !rules.LOCKED_CLAIM.includes(c.claim_status)).map((c) => c.id);
  for (const id of ids) {
    store.updateCase(id, { barthel_initial: initial ? Math.round(initial.total) : null, barthel_current: latest ? Math.round(latest.total) : null });
  }
  reevaluate(ids);
}

function dashboard(rows) {
  const sys = cfgStore.systemView();
  const groupLabel = Object.fromEntries((sys.targetGroups || []).map((g) => [g.key, g.label]));
  groupLabel.GENERAL = 'ทั่วไป';
  const s = summarize(rows);
  const notExported = rows.filter((r) => !['EXPORTED', 'ACCEPTED'].includes(r.claim_status));
  const ready = notExported.filter((r) => r.validation_status !== 'ERROR').length;
  const avg = (arr) => (arr.length ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10 : null);

  const byKey = (keyFn) => {
    const m = new Map();
    for (const r of rows) { const k = keyFn(r) || '-'; if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
    return m;
  };
  const byGroup = [...byKey((r) => r.target_group).entries()].map(([k, list]) => {
    const withB = list.filter((r) => r.barthel_initial !== null);
    const both = list.filter((r) => r.barthel_initial !== null && r.barthel_current !== null);
    return { key: k, label: groupLabel[k] || k, count: list.length,
      bInit: avg(withB.map((r) => r.barthel_initial)), bCur: avg(both.map((r) => r.barthel_current)), gain: avg(both.map((r) => r.barthel_gain)),
      patients: new Set(list.map((r) => r.hn)).size, amount: list.reduce((a, r) => a + (Number(r.estimated_amount) || 0), 0) };
  }).sort((a, b) => b.count - a.count);
  const byProvider = [...byKey((r) => r.provider_name).entries()].map(([k, list]) => ({
    name: k, license: (list.find((r) => r.provider_license) || {}).provider_license || '', count: list.length,
    valid: list.filter((r) => r.validation_status !== 'ERROR').length, error: list.filter((r) => r.validation_status === 'ERROR').length,
    amount: list.reduce((a, r) => a + (Number(r.estimated_amount) || 0), 0)
  })).sort((a, b) => b.count - a.count);
  const byRight = [...byKey((r) => r.right_code).entries()].map(([k, list]) => ({ key: k, count: list.length, amount: list.reduce((a, r) => a + (Number(r.estimated_amount) || 0), 0) }))
    .sort((a, b) => b.count - a.count);
  const bySetting = [...byKey((r) => r.service_setting).entries()].map(([k, list]) => ({ key: k, label: rules.SETTING_LABEL[k] || k, count: list.length }));
  const imcNearList = rows.filter((r) => r.imc_days_left !== undefined && r.imc_days_left >= 0 && r.imc_days_left <= sys.alertDays)
    .sort((a, b) => a.imc_days_left - b.imc_days_left).slice(0, 30)
    .map((r) => ({ id: r.id, hn: r.hn, name: r.patient_name, group: groupLabel[r.target_group] || r.target_group, deadline: r.imc_deadline_date, left: r.imc_days_left }));
  return {
    kpi: { total: rows.length, patients: new Set(rows.map((r) => r.hn)).size, readyPct: notExported.length ? Math.round((ready / notExported.length) * 100) : 0,
      valid: s.VALID || 0, warning: s.WARNING || 0, error: s.ERROR || 0, imcNear: s.imcNear, amount: Math.round(s.amountAll * 100) / 100,
      amountReady: Math.round(s.amountReady * 100) / 100, exported: s.exported, accepted: s.accepted, rejected: s.rejected },
    byGroup, byProvider, byRight, bySetting, imcNearList
  };
}

/* ---------------- ปลายทางอื่น ---------------- */
app.get('/health', (req, res) => res.json({ ok: true, service: 'Rehab PMR', port: Number(PORT) }));
app.use((req, res) => fail(res, 404, 'ไม่พบปลายทางที่ร้องขอ'));

/* ---------------- อัปเดตตาราง mapping ตาม HOSxP อัตโนมัติ (เบื้องหลัง ไม่ต้องเปิดหน้าจอ) ---------------- */
const MAP_AUTO_MS = 10 * 60 * 1000;
let mapAutoState = { at: null, ok: null, error: '', added: 0, updated: 0, deviceRemoved: 0 };
async function autoMapTick() {
  const c = cfgStore.load();
  if (!c.host || !c.database || !c.username) return;   // ยังไม่ได้ตั้งค่าการเชื่อมต่อ
  try {
    const r = await refreshMapping({ u: 'system', r: 'SYSTEM' }, true);
    mapAutoState = { at: new Date().toISOString(), ok: true, error: '', added: r.added, updated: r.updated, deviceRemoved: r.deviceRemoved || 0 };
  } catch (e) {
    mapAutoState = Object.assign({}, mapAutoState, { at: new Date().toISOString(), ok: false, error: e.message || String(e) });
    console.warn('[mapping] อัปเดตจาก HOSxP อัตโนมัติไม่สำเร็จ:', mapAutoState.error);
  }
}
/** สถานะสำหรับหน้าจอ: อัปเดตจาก HOSxP ล่าสุดเมื่อไร (รวมกรณีกดปุ่ม/เปิดแท็บ/ดึงคิวงาน) */
function mapAutoInfo() {
  return { at: lastMapRefresh ? new Date(lastMapRefresh).toISOString() : null, everyMin: MAP_AUTO_MS / 60000, ok: mapAutoState.ok, error: mapAutoState.ok === false ? mapAutoState.error : '' };
}
setTimeout(autoMapTick, 15 * 1000);
setInterval(autoMapTick, MAP_AUTO_MS);

app.listen(PORT, () => {
  const c = cfgStore.load();
  console.log('');
  console.log('  ระบบส่งออกข้อมูล Rehab PMR (เวชศาสตร์ฟื้นฟู/กายภาพบำบัด)');
  console.log('  ------------------------------------------------------');
  console.log('  URL       : http://localhost:' + PORT);
  console.log('  HOSxP DB  : ' + (c.host ? c.driver + ' @ ' + c.host + ':' + c.port + '/' + c.database : 'ยังไม่ได้ตั้งค่า'));
  console.log('  App DB    : ' + store.DB_FILE);
  console.log('  Token     : ' + (c.token ? c.token.slice(0, 5) + '**********' : 'ยังไม่ได้สร้าง'));
  console.log('');
});

process.on('SIGINT', async () => { await db.closeAll(); process.exit(0); });
