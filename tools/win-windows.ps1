param([int]$ExcludePid = 0)
$ErrorActionPreference = 'SilentlyContinue'

Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public static class WinEnum {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }

    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int maxCount);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int nIndex);
    [DllImport("user32.dll")] public static extern IntPtr SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);

    public static void InitDpi() {
        try { SetProcessDpiAwarenessContext((IntPtr)(-4)); } catch {}
    }

    public static string SnapshotJson(uint excludePid) {
        var sb = new StringBuilder();
        sb.Append('[');
        bool first = true;
        var cls = new StringBuilder(64);
        EnumWindows((h, l) => {
            if (!IsWindowVisible(h) || IsIconic(h)) return true;
            if (GetWindowTextLength(h) <= 0) return true;
            int exStyle = GetWindowLong(h, -20);
            // 排除工具浮窗、置顶覆盖层（桌宠/录屏/远程悬浮条等）、鼠标穿透透明层与不可激活浮层
            if ((exStyle & 0x080000A8) != 0) return true;
            int cloaked = 0;
            if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
            uint pid = 0;
            GetWindowThreadProcessId(h, out pid);
            if (excludePid != 0 && pid == excludePid) return true;
            cls.Clear();
            GetClassName(h, cls, 64);
            string cn = cls.ToString();
            if (cn == "Progman" || cn == "WorkerW" || cn == "Shell_TrayWnd" || cn == "Shell_SecondaryTrayWnd") return true;
            RECT r;
            if (DwmGetWindowAttribute(h, 9, out r, Marshal.SizeOf(typeof(RECT))) != 0) {
                if (!GetWindowRect(h, out r)) return true;
            }
            int w = r.Right - r.Left;
            int ht = r.Bottom - r.Top;
            if (w < 180 || ht < 120) return true;
            if (!first) sb.Append(',');
            first = false;
            sb.Append("{\"wid\":");
            sb.Append(h.ToInt64());
            sb.Append(",\"x\":");
            sb.Append(r.Left);
            sb.Append(",\"y\":");
            sb.Append(r.Top);
            sb.Append(",\"w\":");
            sb.Append(w);
            sb.Append(",\"h\":");
            sb.Append(ht);
            sb.Append('}');
            return true;
        }, IntPtr.Zero);
        sb.Append(']');
        return sb.ToString();
    }
}
"@

[WinEnum]::InitDpi()
while ($true) {
    [Console]::Out.WriteLine([WinEnum]::SnapshotJson([uint32]$ExcludePid))
    [Console]::Out.Flush()
    Start-Sleep -Milliseconds 120
}
