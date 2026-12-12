using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Threading;
using System.Windows.Forms;

// ตัวเปิดโปรแกรม Rehab PMR — เปิดเซิร์ฟเวอร์แบบเงียบ (ไม่มี command prompt)
// แสดงไอคอนที่ system tray แล้วเปิดหน้าโปรแกรมเป็นหน้าต่างของตัวเอง (Edge app mode — ไม่มีแถบเบราว์เซอร์)
// ถ้าเครื่องไม่มี Edge จะเปิดด้วยเบราว์เซอร์หลักแทน
static class Program
{
    const string APP_NAME = "Rehab PMR";
    const string PORT = "3503";
    const string URL = "http://localhost:" + PORT;
    const string APP_URL = URL + "/";
    static Process node;
    static NotifyIcon tray;
    static Mutex mutex;

    [STAThread]
    static void Main()
    {
        bool isNew;
        mutex = new Mutex(true, "Global\\RehabPMR_SingleInstance", out isNew);
        if (!isNew)
        {
            // เปิดอยู่แล้ว → แค่เปิดหน้าโปรแกรมซ้ำ
            OpenWindow();
            return;
        }

        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        string exeDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        string appDir = Path.Combine(exeDir, "app");
        string server = Path.Combine(appDir, "server", "index.js");
        string bundledNode = Path.Combine(exeDir, "runtime", "node.exe");
        string nodeExe = File.Exists(bundledNode) ? bundledNode : "node";

        // ---- ไอคอน tray ----
        Icon ico;
        try
        {
            string ip = Path.Combine(exeDir, "icon.ico");
            ico = File.Exists(ip) ? new Icon(ip) : Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        }
        catch { ico = SystemIcons.Application; }

        var menu = new ContextMenuStrip();
        menu.Items.Add("เปิดหน้าโปรแกรม", null, (s, e) => OpenWindow());
        menu.Items.Add("เปิดในเบราว์เซอร์", null, (s, e) => OpenBrowser());
        menu.Items.Add("เปิดโฟลเดอร์ข้อมูล", null, (s, e) => { try { Process.Start("explorer.exe", "\"" + appDir + "\""); } catch { } });
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("ออกจากโปรแกรม", null, (s, e) => ExitApp());

        tray = new NotifyIcon
        {
            Icon = ico,
            Text = APP_NAME + " (พอร์ต " + PORT + ")",
            Visible = true,
            ContextMenuStrip = menu
        };
        tray.DoubleClick += (s, e) => OpenWindow();

        // ---- ถ้ามีเซิร์ฟเวอร์รันอยู่แล้ว (เช่นเปิดค้างจากครั้งก่อน) ไม่ต้องเริ่มซ้ำ ----
        if (!ServerUp(800))
        {
            try
            {
                var psi = new ProcessStartInfo
                {
                    FileName = nodeExe,
                    Arguments = "--no-warnings \"" + server + "\"",
                    WorkingDirectory = appDir,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WindowStyle = ProcessWindowStyle.Hidden
                };
                psi.EnvironmentVariables["PORT"] = PORT;
                node = Process.Start(psi);
            }
            catch (Exception ex)
            {
                MessageBox.Show("เริ่มเซิร์ฟเวอร์ไม่สำเร็จ:\n" + ex.Message, APP_NAME,
                    MessageBoxButtons.OK, MessageBoxIcon.Error);
                tray.Visible = false;
                return;
            }
            tray.BalloonTipTitle = APP_NAME;
            tray.BalloonTipText = "กำลังเริ่มระบบ… จะเปิดหน้าโปรแกรมให้อัตโนมัติ";
            tray.ShowBalloonTip(3000);
        }

        // ---- รอเซิร์ฟเวอร์พร้อม แล้วเปิดหน้าโปรแกรม ----
        var t = new Thread(WaitAndOpen) { IsBackground = true };
        t.Start();

        Application.ApplicationExit += (s, e) => Cleanup();
        Application.Run();
    }

    static bool ServerUp(int timeoutMs)
    {
        try
        {
            var req = (HttpWebRequest)WebRequest.Create(URL + "/");
            req.Timeout = timeoutMs;
            using (var resp = (HttpWebResponse)req.GetResponse())
                return resp.StatusCode == HttpStatusCode.OK;
        }
        catch { return false; }
    }

    static void WaitAndOpen()
    {
        for (int i = 0; i < 60; i++)
        {
            if (node != null && node.HasExited)
            {
                MessageBox.Show("เซิร์ฟเวอร์หยุดทำงาน — พอร์ต " + PORT + " อาจถูกโปรแกรมอื่นใช้อยู่", APP_NAME,
                    MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
            if (ServerUp(1500)) { OpenWindow(); return; }
            Thread.Sleep(500);
        }
        OpenWindow();
    }

    static string FindEdge()
    {
        string[] cands = {
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86) + @"\Microsoft\Edge\Application\msedge.exe",
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles) + @"\Microsoft\Edge\Application\msedge.exe",
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData) + @"\Microsoft\Edge\Application\msedge.exe"
        };
        foreach (var c in cands) { try { if (File.Exists(c)) return c; } catch { } }
        return null;
    }

    /** เปิดเป็นหน้าต่างโปรแกรม (ไม่มีแถบที่อยู่/แท็บ) */
    static void OpenWindow()
    {
        string edge = FindEdge();
        if (edge != null)
        {
            try
            {
                Process.Start(new ProcessStartInfo(edge, "--app=" + APP_URL + " --start-maximized") { UseShellExecute = false });
                return;
            }
            catch { }
        }
        OpenBrowser();
    }

    static void OpenBrowser()
    {
        try { Process.Start(new ProcessStartInfo(APP_URL) { UseShellExecute = true }); } catch { }
    }

    static void ExitApp()
    {
        Cleanup();
        Application.Exit();
    }

    static void Cleanup()
    {
        try { if (tray != null) tray.Visible = false; } catch { }
        try
        {
            if (node != null && !node.HasExited)
            {
                var kill = new ProcessStartInfo("taskkill", "/PID " + node.Id + " /T /F")
                { CreateNoWindow = true, UseShellExecute = false, WindowStyle = ProcessWindowStyle.Hidden };
                Process.Start(kill).WaitForExit(4000);
            }
        }
        catch { }
    }
}
