using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;

// สร้างไอคอน Rehab PMR: วงกลมสีเขียว มีข้อความ "Rehab" / "PMR" อยู่ในวงกลม -> icon.ico (หลายขนาด, PNG)
// ใช้: icongen.exe <out.ico> [preview.png]
class IconGen
{
    static Font FitFont(Graphics g, string text, float maxW, float maxH, float start)
    {
        float fs = start;
        Font font = null;
        for (int i = 0; i < 60; i++)
        {
            if (font != null) font.Dispose();
            font = new Font("Segoe UI", fs, FontStyle.Bold, GraphicsUnit.Pixel);
            SizeF m = g.MeasureString(text, font, PointF.Empty, StringFormat.GenericTypographic);
            if (m.Width <= maxW && m.Height <= maxH) break;
            fs -= Math.Max(0.4f, start * 0.03f);
            if (fs < 3) break;
        }
        return font;
    }

    static Bitmap Render(int size)
    {
        var bmp = new Bitmap(size, size, PixelFormat.Format32bppArgb);
        using (var g = Graphics.FromImage(bmp))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.TextRenderingHint = size <= 24 ? TextRenderingHint.AntiAliasGridFit : TextRenderingHint.AntiAlias;
            g.Clear(Color.Transparent);

            float pad = size * 0.04f;
            var rect = new RectangleF(pad, pad, size - 2 * pad, size - 2 * pad);

            // วงกลมไล่เฉดเขียว
            using (var path = new GraphicsPath())
            {
                path.AddEllipse(rect);
                using (var br = new LinearGradientBrush(rect,
                        Color.FromArgb(0x4C, 0xC2, 0x8A),   // เขียวอ่อน
                        Color.FromArgb(0x1E, 0x8A, 0x5A),   // เขียวเข้ม
                        LinearGradientMode.ForwardDiagonal))
                {
                    g.FillPath(br, path);
                }
                using (var pen = new Pen(Color.FromArgb(120, 0x14, 0x6B, 0x45), Math.Max(1f, size * 0.025f)))
                {
                    g.DrawEllipse(pen, rect);
                }
            }

            var sf = new StringFormat(StringFormat.GenericTypographic) { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center };
            using (var white = new SolidBrush(Color.White))
            using (var shadow = new SolidBrush(Color.FromArgb(70, 0, 0, 0)))
            {
                if (size <= 24)
                {
                    // ขนาดเล็กมาก: แสดง "PMR" บรรทัดเดียวให้อ่านออก
                    using (var f = FitFont(g, "PMR", size * 0.82f, size * 0.6f, size * 0.5f))
                        g.DrawString("PMR", f, white, new RectangleF(0, 0, size, size), sf);
                }
                else
                {
                    // สองบรรทัด: Rehab (บน) / PMR (ล่าง ตัวใหญ่)
                    float w = size * 0.70f;
                    using (var f1 = FitFont(g, "Rehab", w, size * 0.24f, size * 0.26f))
                    using (var f2 = FitFont(g, "PMR", w, size * 0.34f, size * 0.36f))
                    {
                        var r1 = new RectangleF(0, size * 0.20f, size, size * 0.28f);
                        var r2 = new RectangleF(0, size * 0.45f, size, size * 0.36f);
                        float o = size * 0.015f;
                        g.DrawString("Rehab", f1, shadow, new RectangleF(r1.X + o, r1.Y + o, r1.Width, r1.Height), sf);
                        g.DrawString("PMR", f2, shadow, new RectangleF(r2.X + o, r2.Y + o, r2.Width, r2.Height), sf);
                        g.DrawString("Rehab", f1, white, r1, sf);
                        g.DrawString("PMR", f2, white, r2, sf);
                    }
                }
            }
        }
        return bmp;
    }

    static byte[] Png(Bitmap b)
    {
        using (var ms = new MemoryStream()) { b.Save(ms, ImageFormat.Png); return ms.ToArray(); }
    }

    static void Main(string[] args)
    {
        string outPath = args.Length > 0 ? args[0] : "icon.ico";
        int[] sizes = { 16, 24, 32, 48, 64, 128, 256 };
        var imgs = new List<byte[]>();
        foreach (int s in sizes) using (var b = Render(s)) imgs.Add(Png(b));
        if (args.Length > 1) using (var b = Render(256)) b.Save(args[1], ImageFormat.Png);

        using (var fs = new FileStream(outPath, FileMode.Create, FileAccess.Write))
        using (var bw = new BinaryWriter(fs))
        {
            bw.Write((short)0); bw.Write((short)1); bw.Write((short)sizes.Length);
            int offset = 6 + 16 * sizes.Length;
            for (int i = 0; i < sizes.Length; i++)
            {
                int s = sizes[i];
                bw.Write((byte)(s >= 256 ? 0 : s)); bw.Write((byte)(s >= 256 ? 0 : s));
                bw.Write((byte)0); bw.Write((byte)0);
                bw.Write((short)1); bw.Write((short)32);
                bw.Write(imgs[i].Length); bw.Write(offset);
                offset += imgs[i].Length;
            }
            foreach (var b in imgs) bw.Write(b);
        }
        Console.WriteLine("icon written: " + outPath);
    }
}
