; ============================================================
;  Rehab PMR - Offline Installer (Inno Setup 6)
;  บันเดิล Node.js runtime + โค้ด + dependencies + VC++ Runtime ครบในตัว
;  ติดตั้งแบบออฟไลน์ 100% ไม่ต้องใช้อินเทอร์เน็ต
;  - ตัวที่ต้องใช้ (VC++ Runtime) ถ้ามีอยู่แล้วจะข้ามไป ติดตั้งตัวอื่นต่อ
;    (Node.js ใช้ตัวที่ฝังมากับโปรแกรม ไม่ต้องติดตั้งแยก ไม่ชนกับ Node ที่มีในเครื่อง)
;  - ลบตัวเดิมอัตโนมัติก่อนติดตั้งใหม่ (ค่าการเชื่อมต่อ + ฐานข้อมูลของแอปเก็บไว้ ไม่ถูกลบ)
;  - เปิดใช้งานแบบไม่มี command prompt (ผ่านตัว launcher RehabPMR.exe)
; ============================================================

#define AppName "Rehab PMR"
#define AppVer "1.0.0"
#define AppExe "RehabPMR.exe"
#define AppId "{{A0D90E5B-BE3C-4388-AF70-932C018D841D}"

[Setup]
AppId={#AppId}
AppName={#AppName}
AppVersion={#AppVer}
AppVerName={#AppName} {#AppVer}
AppPublisher=IM HOSxP
AppPublisherURL=https://github.com/tannamnaja-ui/Rehab-PMR
DefaultDirName={localappdata}\Programs\Rehab PMR
DefaultGroupName=Rehab PMR
DisableProgramGroupPage=yes
DisableDirPage=no
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
OutputDir=..\dist
OutputBaseFilename=Rehab PMR
SetupIconFile=icon.ico
UninstallDisplayIcon={app}\icon.ico
UninstallDisplayName=Rehab PMR
WizardStyle=modern
Compression=lzma2/max
SolidCompression=yes
ArchitecturesInstallIn64BitMode=x64compatible
ArchitecturesAllowed=x64compatible
MinVersion=6.1
CloseApplications=force
RestartApplications=no
ShowLanguageDialog=no

[Languages]
Name: "thai"; MessagesFile: "compiler:Languages\Thai.isl"
Name: "en";   MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "สร้างไอคอนบนหน้าจอ (Desktop)"; GroupDescription: "ไอคอนเพิ่มเติม:"

[Files]
Source: "launcher\{#AppExe}"; DestDir: "{app}"; Flags: ignoreversion restartreplace
Source: "icon.ico";           DestDir: "{app}"; Flags: ignoreversion
Source: "runtime\node.exe";   DestDir: "{app}\runtime"; Flags: ignoreversion restartreplace
Source: "app\*";              DestDir: "{app}\app"; Flags: ignoreversion recursesubdirs createallsubdirs
; ---- ตัวที่ต้องใช้แบบออฟไลน์: ฝังในตัว setup, แตกออกมาเฉพาะเครื่องที่ยังไม่มี ----
Source: "prereq\vc_redist.x64.exe"; DestDir: "{tmp}"; Flags: dontcopy

[Dirs]
Name: "{app}\app\config"
Name: "{app}\app\data"
Name: "{app}\app\exports"
Name: "{app}\app\logs"

[Icons]
Name: "{group}\Rehab PMR";                Filename: "{app}\{#AppExe}"; IconFilename: "{app}\icon.ico"
Name: "{group}\ถอนการติดตั้ง Rehab PMR";   Filename: "{uninstallexe}"
Name: "{autodesktop}\Rehab PMR";          Filename: "{app}\{#AppExe}"; IconFilename: "{app}\icon.ico"; Tasks: desktopicon

[Run]
; 1) ติดตั้ง VC++ Runtime แบบเงียบ — เฉพาะเมื่อยังไม่ได้ติดตั้ง (ถ้ามีแล้วข้าม)
Filename: "{tmp}\vc_redist.x64.exe"; Parameters: "/install /quiet /norestart"; \
  StatusMsg: "กำลังติดตั้งไลบรารีที่จำเป็น (Visual C++ Runtime)..."; \
  Check: VCRedistNeeded; Flags: waituntilterminated

; 2) เปิดโปรแกรมหลังติดตั้งเสร็จ (ไม่มี command prompt)
Filename: "{app}\{#AppExe}"; Description: "เปิดโปรแกรม Rehab PMR"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "{cmd}"; Parameters: "/C taskkill /IM {#AppExe} /T /F"; Flags: runhidden; RunOnceId: "KillApp"

[Code]
{ ---- ตรวจว่ามี VC++ 2015-2022 x64 Runtime ติดตั้งอยู่แล้วหรือยัง ---- }
function VCRedistInstalled(): Boolean;
var
  v: Cardinal;
begin
  Result := False;
  if RegQueryDWordValue(HKLM64, 'SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64', 'Installed', v) then
    Result := (v = 1)
  else if RegQueryDWordValue(HKLM, 'SOFTWARE\WOW6432Node\Microsoft\VisualStudio\14.0\VC\Runtimes\x64', 'Installed', v) then
    Result := (v = 1);
end;

function VCRedistNeeded(): Boolean;
begin
  Result := not VCRedistInstalled();
end;

{ ---- ปิดโปรแกรมที่กำลังรันอยู่ (launcher + node.exe ของโปรแกรม) ---- }
procedure KillApp();
var
  code: Integer;
begin
  Exec(ExpandConstant('{cmd}'), '/C taskkill /IM {#AppExe} /T /F', '', SW_HIDE, ewWaitUntilTerminated, code);
  { node.exe ที่รันจากโฟลเดอร์ runtime ของโปรแกรม (กรณี launcher ถูกปิดไปแล้วแต่เซิร์ฟเวอร์ค้าง) }
  Exec('powershell.exe',
    '-NoProfile -WindowStyle Hidden -Command "Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -like ''*\Rehab PMR\runtime\node.exe'' } | Stop-Process -Force"',
    '', SW_HIDE, ewWaitUntilTerminated, code);
  Sleep(1200);
end;

{ ---- หา uninstaller ของตัวเดิมตาม AppId ---- }
function UninstallStringOf(const Id: String): String;
var
  regKey, s: String;
begin
  Result := '';
  regKey := 'Software\Microsoft\Windows\CurrentVersion\Uninstall\' + Id + '_is1';
  if RegQueryStringValue(HKCU, regKey, 'UninstallString', s) then Result := s
  else if RegQueryStringValue(HKLM, regKey, 'UninstallString', s) then Result := s
  else if RegQueryStringValue(HKLM32, regKey, 'UninstallString', s) then Result := s;
end;

procedure RunUninstaller(const Id: String);
var
  uninst: String;
  code: Integer;
begin
  uninst := UninstallStringOf(Id);
  if uninst <> '' then
  begin
    uninst := RemoveQuotes(uninst);
    Exec(uninst, '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART', '', SW_HIDE, ewWaitUntilTerminated, code);
    Sleep(800);
  end;
end;

{ PrepareToInstall รันก่อนก๊อปไฟล์ — ปิดโปรแกรม + ลบตัวเดิมให้เรียบร้อยก่อน
  (ไฟล์ที่สร้างตอนใช้งาน เช่น app\config, app\data ไม่ถูกลบโดย uninstaller จึงคงค่าเดิมไว้) }
function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  KillApp();
  RunUninstaller('{#AppId}');
  KillApp();

  { แตก vc_redist ออกมาเฉพาะเครื่องที่ยังไม่มี VC++ Runtime (มีแล้วข้าม) }
  if VCRedistNeeded() then
    ExtractTemporaryFile('vc_redist.x64.exe');
  Result := '';
end;
