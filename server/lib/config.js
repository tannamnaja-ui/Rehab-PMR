'use strict';
/** จัดเก็บ/อ่านค่าการเชื่อมต่อฐานข้อมูล HOSxP + ค่าตั้งระบบ Rehab PMR (จำค่าที่ตั้งไว้) */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CONFIG_DIR = path.join(__dirname, '..', '..', 'config');
const CONFIG_FILE = path.join(CONFIG_DIR, 'connection.json');
const SECRET_FILE = path.join(CONFIG_DIR, '.secret');

/** กลุ่มเป้าหมายเริ่มต้น (prefix ของรหัส ICD-10) */
const DEFAULT_GROUPS = [
  { key: 'IMC_STROKE', label: 'IMC Stroke', imc: true, prefixes: ['I60', 'I61', 'I62', 'I63', 'I64', 'I65', 'I66', 'I67', 'I68', 'I69'] },
  { key: 'IMC_TBI', label: 'IMC TBI', imc: true, prefixes: ['S06'] },
  { key: 'IMC_SCI', label: 'IMC SCI', imc: true, prefixes: ['S14', 'S24', 'S34', 'G82', 'T09.3', 'T91.3'] },
  { key: 'IMC_HIP', label: 'IMC Hip Fracture', imc: true, prefixes: ['S72.0', 'S72.1', 'S72.2'] },
  { key: 'DISABILITY', label: 'ผู้พิการ', imc: false, prefixes: ['Z73.6', 'Z99.3', 'Z89', 'Z96.6', 'G80'] }
];

const DEFAULT = {
  /* การเชื่อมต่อ HOSxP */
  driver: 'mysql',
  host: '127.0.0.1',
  port: 3306,
  database: 'hos',
  username: 'sa',
  password: '',
  hospCode: '',
  token: '',
  /* หน่วยบริการ */
  hospName: '',
  signerName: '',
  signerPosition: '',
  /* การดึงข้อมูล */
  pullSource: 'physic',      // physic = ทะเบียนกายภาพ (physic_plan_*) | clinic = ovst.main_dep
  physioDeps: '',            // รหัสแผนกกายภาพ (main_dep) คั่นด้วย , ใช้กับ pullSource=clinic
  includeImcDischarge: true, // ดึงผู้ป่วยใน IMC ที่จำหน่ายแล้ว (ยังไม่มีบริการฟื้นฟู) มาคัดกรองด้วย
  imcWindowDays: 180,
  alertDays: 30,
  claimRights: 'UCS',        // สิทธิที่เบิกได้ (hipdata_code) คั่นด้วย ,
  targetGroups: DEFAULT_GROUPS,
  /* ช่องทางนำส่ง */
  exportMode: 'file',        // file | api | both
  outputDir: '',
  apiEndpoint: '',
  apiToken: '',
  updatedAt: null
};

function ensureDir() {
  if (!fs.existsSync(CONFIG_DIR)) fs.mkdirSync(CONFIG_DIR, { recursive: true });
}

/** secret ประจำเครื่อง ใช้ทำ route id + เข้ารหัสรหัสผ่านใน config */
function appSecret() {
  ensureDir();
  if (!fs.existsSync(SECRET_FILE)) {
    fs.writeFileSync(SECRET_FILE, crypto.randomBytes(48).toString('hex'), 'utf8');
  }
  return fs.readFileSync(SECRET_FILE, 'utf8').trim();
}

const keyOf = () => crypto.createHash('sha256').update('cfg|' + appSecret()).digest();

function encField(plain) {
  if (plain === undefined || plain === null || plain === '') return '';
  const iv = crypto.randomBytes(16);
  const c = crypto.createCipheriv('aes-256-cbc', keyOf(), iv);
  return 'enc:' + iv.toString('hex') + ':' + Buffer.concat([c.update(String(plain), 'utf8'), c.final()]).toString('hex');
}

function decField(v) {
  if (!v || typeof v !== 'string' || !v.startsWith('enc:')) return v || '';
  try {
    const [, ivHex, dataHex] = v.split(':');
    const d = crypto.createDecipheriv('aes-256-cbc', keyOf(), Buffer.from(ivHex, 'hex'));
    return Buffer.concat([d.update(Buffer.from(dataHex, 'hex')), d.final()]).toString('utf8');
  } catch (e) { return ''; }
}

const SECRET_FIELDS = ['password', 'apiToken'];
let cache = null;

function load() {
  if (cache) return cache;
  ensureDir();
  let raw = {};
  if (fs.existsSync(CONFIG_FILE)) {
    try { raw = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch (e) { raw = {}; }
  }
  cache = Object.assign({}, DEFAULT, raw);
  for (const f of SECRET_FIELDS) cache[f] = decField(cache[f]);
  if (!Array.isArray(cache.targetGroups) || !cache.targetGroups.length) cache.targetGroups = DEFAULT_GROUPS;
  return cache;
}

function save(cfg) {
  ensureDir();
  const cur = load();
  const next = Object.assign({}, cur, cfg, { updatedAt: new Date().toISOString() });
  next.port = parseInt(next.port, 10) || (next.driver === 'postgres' ? 5432 : 3306);
  next.imcWindowDays = parseInt(next.imcWindowDays, 10) || 180;
  next.alertDays = parseInt(next.alertDays, 10) || 30;
  cache = next;
  const onDisk = Object.assign({}, next);
  for (const f of SECRET_FIELDS) onDisk[f] = encField(next[f]);
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(onDisk, null, 2), 'utf8');
  return next;
}

/** ค่าการเชื่อมต่อที่ส่งกลับหน้าจอ (ปกปิดรหัสผ่านจริงด้วย placeholder) */
function publicView() {
  const c = load();
  return {
    driver: c.driver, host: c.host, port: c.port, database: c.database,
    username: c.username, password: c.password ? '********' : '',
    hospCode: c.hospCode, token: c.token, updatedAt: c.updatedAt,
    configured: !!(c.host && c.database && c.username && c.token)
  };
}

/** ค่าตั้งระบบ (หน้าตั้งค่าหลัง login) */
function systemView() {
  const c = load();
  return {
    hospCode: c.hospCode, hospName: c.hospName, signerName: c.signerName, signerPosition: c.signerPosition,
    pullSource: c.pullSource, physioDeps: c.physioDeps, includeImcDischarge: !!c.includeImcDischarge,
    imcWindowDays: c.imcWindowDays, alertDays: c.alertDays, claimRights: c.claimRights,
    targetGroups: c.targetGroups,
    exportMode: c.exportMode, outputDir: c.outputDir, apiEndpoint: c.apiEndpoint,
    apiToken: c.apiToken ? '********' : ''
  };
}

module.exports = { load, save, publicView, systemView, appSecret, DEFAULT, DEFAULT_GROUPS, CONFIG_FILE };
