// mac-windows：列出 macOS 屏幕上可见的普通应用窗口（从前到后），输出 JSON 数组。
// 供 lib/windows.cjs 判断「大小姐被拎到哪个窗口的上边框」并跟随吸附。
// 只读取窗口位置和大小，不读取窗口内容，不需要屏幕录制权限。
//
// 编译（需 Xcode 命令行工具）：
//   swiftc -O tools/mac-windows-src/mac_windows.swift -o tools/mac-windows
//
// 输出示例：[{"wid":123,"owner":"Safari","x":80,"y":60,"w":1200,"h":800}]
import CoreGraphics
import Foundation

let ownPid = Int(ProcessInfo.processInfo.processIdentifier)
let parentPid = Int(getppid())
// 桌宠自己的窗口不算吸附目标
let selfOwners: Set<String> = ["Electron", "千问大小姐桌宠"]

let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
let infos = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] ?? []

var result: [[String: Any]] = []
for info in infos {
    // 只要普通窗口层（0）；菜单栏、程序坞、浮动置顶窗口都不要
    guard let layer = info[kCGWindowLayer as String] as? Int, layer == 0 else { continue }
    if let alpha = info[kCGWindowAlpha as String] as? Double, alpha <= 0.01 { continue }
    let pid = info[kCGWindowOwnerPID as String] as? Int ?? -1
    if pid == ownPid || pid == parentPid { continue }
    let owner = info[kCGWindowOwnerName as String] as? String ?? ""
    if selfOwners.contains(owner) { continue }
    guard let wid = info[kCGWindowNumber as String] as? Int,
          let b = info[kCGWindowBounds as String] as? [String: Any],
          let rect = CGRect(dictionaryRepresentation: b as CFDictionary) else { continue }
    if rect.width < 80 || rect.height < 60 { continue }
    result.append([
        "wid": wid,
        "owner": owner,
        "x": Int(rect.origin.x.rounded()),
        "y": Int(rect.origin.y.rounded()),
        "w": Int(rect.width.rounded()),
        "h": Int(rect.height.rounded())
    ])
}

let data = (try? JSONSerialization.data(withJSONObject: result, options: [])) ?? Data("[]".utf8)
FileHandle.standardOutput.write(data)
FileHandle.standardOutput.write(Data("\n".utf8))
