# ระบบส่งออกข้อมูล Rehab PMR

ระบบส่งออกข้อมูลเวชศาสตร์ฟื้นฟูและกายภาพบำบัด เชื่อมโยง HOSxP (MySQL/MariaDB หรือ PostgreSQL) — ดึงข้อมูล → ตรวจสอบ → เติมเฉพาะจุดที่ขาด → ส่งออกไฟล์หรือส่งผ่าน API → ติดตามผล/ส่งซ้ำ

- พอร์ต: **3503** → http://localhost:3503
- ต้องใช้ Node.js 22.5 ขึ้นไป (ใช้ SQLite ที่มีในตัว Node เป็นฐานข้อมูลของแอป)

## เริ่มใช้งาน

```bash
npm install
npm start          # หรือดับเบิลคลิก start.bat
```

1. หน้า login → **⚙️ ตั้งค่าการเชื่อมต่อ** → เลือก MySQL หรือ PostgreSQL แล้วกรอก IP Server, Port, Database, Username, Password
2. กรอกรหัสสถานพยาบาล (5 หรือ 9 หลัก) แล้วกด **สร้าง** Token (รหัสสถานพยาบาล + รหัสสุ่ม 10 หลัก)
3. **ทดสอบการเชื่อมต่อ** → **บันทึกข้อมูลเชื่อมต่อ** → ระบบจะกลับไปหน้า login
4. เข้าระบบด้วย `officer_login_name` และรหัสผ่านของ HOSxP — **ผู้ดูแลระบบ = ผู้ที่อยู่ในกลุ่มที่มีสิทธิ์งาน "ผู้ดูแล : ตั้งค่าระบบ" (officer_task_id 77) ใน HOSxP** (ตรวจทุกครั้งที่เข้าระบบ ผู้ไม่มีสิทธิ์จะเห็น popup ให้ติดต่อ Admin)
5. ไปที่ ตั้งค่าระบบ → **จับคู่รหัสหัตถการและอัตราชดเชย** (ถ้ายังไม่จับคู่ ทุกเคสจะติด Error)

### การเข้าระบบ
เข้าได้ด้วยชื่อผู้ใช้/รหัสผ่านของ HOSxP (ตาราง officer) เท่านั้น — ยกเลิกการเข้าด้วย BMS Session แล้ว

## ความปลอดภัยของ API
- เส้นทาง API ทั้งหมดเป็นรหัสที่เข้ารหัส (`/q/<รหัส 24 หลัก>`) ไม่เปิดเผยชื่อจริง
- ทุกคำขอต้องมี header `X-API-Token: <token ของสถานพยาบาล>` — ถ้าไม่มีจะได้ 401 ถ้าผิดจะได้ 403
- ทั้ง body ที่ส่งและข้อมูลที่ตอบกลับถูกเข้ารหัสด้วยกุญแจที่สร้างจาก token นั้น ถ้าคัดลอก URL ไปยิงจาก Postman โดยไม่มี token ที่ถูกต้องจะไม่ได้ข้อมูลกลับไป
- endpoint ข้อมูลต้องมี session ที่ login แล้ว (อายุ 12 ชม.) และตรวจสิทธิ์ตามบทบาท: นักกายภาพบำบัด / เจ้าหน้าที่เคลม / ผู้ดูแลระบบ
- รหัสผ่าน DB และ API token ของระบบปลายทางเข้ารหัส AES-256 ก่อนเก็บใน `config/connection.json`

## โครงสร้าง
| ส่วน | ที่อยู่ |
|---|---|
| Server / endpoint / RBAC | `server/index.js` |
| คิวรี่ HOSxP (อ่านอย่างเดียว) | `server/lib/his.js` |
| กฎคัดกรอง IMC, Validation, Barthel/Berg/Motor | `server/lib/rules.js` |
| ฐานข้อมูลแอป (SQLite: `data/rehab_pmr.db`) | `server/lib/store.js` |
| โครงสร้างส่งออก Rehab PMR (25 คอลัมน์), XLSX/CSV/TXT/ZIP, API | `server/lib/export.js` |
| หน้าจอ | `public/` (คิวงาน `queue.js`, ติดตามผล `tracking.js`, แดชบอร์ด `dashboard.js`, ตั้งค่า `settings.js`) |

ตารางในฐานข้อมูลแอป: `pmr_code_mapping`, `pmr_case`, `pmr_assessment`, `pmr_submission_batch`, `pmr_submission_item`, `pmr_audit_log`, `pmr_user_role` (แยกจาก HOSxP ไม่เขียนลงฐาน HOSxP)

## ตารางที่ใช้ใน HOSxP
- แหล่ง "ทะเบียนกายภาพบำบัด" (ค่าเริ่มต้น): `physic_plan_detail`, `physic_plan_ipd_detail`, `physic_plan`, `physic_register`, `physic_items`
- แหล่ง "แผนกกายภาพ": `ovst.main_dep` + หัตถการ ICD-9 ใน `ovstdiag` (กำหนดรหัสแผนกในหน้าตั้งค่า)
- ร่วมกัน: `ovst`, `vn_stat`, `ipt`, `an_stat`, `patient`, `doctor` (`licenseno`), `pttype` (`hipdata_code`)

## ⚠️ ต้องปรับให้ตรงกับโรงพยาบาลก่อนใช้งานจริง
- **โครงสร้างส่งออก Rehab PMR** ใน `server/lib/export.js` (TEMPLATES.PMR) ปรับลำดับ/หัวคอลัมน์ให้ตรงกับระบบปลายทางได้ที่นี่
- **รูปแบบ API ปลายทาง** เป็นแบบทั่วไป (POST JSON + Bearer) ต้องปรับตามสเปก API จริงของระบบปลายทาง
- ชื่อคอลัมน์ HOSxP แต่ละเวอร์ชันอาจต่างกัน ถ้า Sync แจ้งเตือนว่าดึงบางแหล่งไม่ได้ ให้ปรับ SQL ใน `server/lib/his.js`
- คะแนน Barthel บันทึกในแอป (ยังไม่ได้ดึงจากตารางแบบประเมินใน HOSxP เพราะแต่ละโรงพยาบาลเก็บต่างกัน)

## สร้างตัวติดตั้ง (Rehab PMR.exe)
รัน `powershell -ExecutionPolicy Bypass -File build\build.ps1` (ต้องมี Git, Node.js >= 22.5, Inno Setup 6)
- ดึงโค้ดล่าสุดจาก GitHub แล้วรวม Node.js runtime + dependencies + VC++ Runtime ไว้ในตัวติดตั้ง ติดตั้งแบบออฟไลน์ได้
- ผลลัพธ์อยู่ที่ `dist\Rehab PMR.exe` (ลบตัวเดิมใน dist ก่อน build ทุกครั้ง)
- ตัวติดตั้งถอนการติดตั้งเวอร์ชันเดิมให้อัตโนมัติ (ค่าการเชื่อมต่อและฐานข้อมูลของแอปยังอยู่) และข้าม VC++ Runtime ถ้ามีอยู่แล้ว
- เปิดโปรแกรมผ่าน `RehabPMR.exe` (ไม่มีหน้าต่าง command prompt) มีไอคอนที่ system tray สำหรับเปิดหน้าโปรแกรม/ออกจากโปรแกรม
