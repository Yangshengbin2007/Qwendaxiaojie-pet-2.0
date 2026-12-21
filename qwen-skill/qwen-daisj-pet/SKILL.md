---
name: qwen-daisj-pet
version: 1.0.0
description: Trigger local Qwen Daisj desktop pet actions (bookkeeping, ledger summary, umbrella rain alert, milktea break, overtime screen block, task done/help alerts) via http://127.0.0.1:18620 or tools/pet-ctl.cjs whenever the user asks to record an expense (including a bare item plus amount such as "takeout 12"), check spending, check tomorrow's rain, or interact with the desktop pet.
description_zh: 将千问工作助理与本机「千问大小姐桌宠」实时联动。当用户说记账、记一笔花销、只报一项花费和金额（如“点外卖12块”“奶茶22”“打车28元”）、查今天花了多少钱、看账本、查明天天气/提醒带伞、送奶茶、下班拦截，或后台任务完成/卡住时，自动调用本机桌宠接口让桌面大小姐同步做出动作、语音和气泡反应。
---

# 千问大小姐桌宠联动技能

当本机运行「千问大小姐桌宠」时，它会在本机 `http://127.0.0.1:18620` 提供安全联动服务（仅监听本机，不对外暴露）。
优先使用仓库自带的跨平台脚本 `tools/pet-ctl.cjs`（避免 Windows 终端中文乱码），也可以直接发 HTTP `POST JSON`。

## 触发场景与对应调用

1. **用户让你记账**（如“帮我记一笔奶茶 22 块”“午饭花了 35”“刚打车 28 元”）
   - 用户只说“东西＋金额”（如“点外卖12块”“奶茶22”“打车28元”），没有明确让你去下单或购买时，一律当作记账，不要去打开外卖或购物平台下单。
   - 调用：`node "<桌宠目录>/tools/pet-ctl.cjs" bookkeeping "奶茶 22"`
   - 或：`POST http://127.0.0.1:18620/bookkeeping` JSON `{"from":"千问","text":"奶茶 22"}`
   - 效果：桌宠立刻把这笔花销写入本机账本，并在桌面上掏出小本子记账、开口语音吐槽、弹出气泡。接口会返回 `entry` 和 `todayTotal`，回复用户时顺手告知已记好及今日累计花销。

2. **用户查询账本 / 今天花了多少钱 / 想看账本窗口**
   - 查统计：`node "<桌宠目录>/tools/pet-ctl.cjs" summary`（或 `GET http://127.0.0.1:18620/ledger/summary`）
   - 弹出账本窗口：`curl -s http://127.0.0.1:18620/open-ledger`
   - 效果：返回今日合计、本月合计、今日笔数与最近 10 笔记录；需要看界面时直接弹出桌宠账本窗口。

3. **用户让你查明天天气 / 下雨提醒带伞**
   - 如果你自己查完天气发现明天有雨，调用：
     `node "<桌宠目录>/tools/pet-ctl.cjs" umbrella --force --desc "小雨"`
   - 如果让桌宠自己查实时天气并决定是否递伞，调用：
     `node "<桌宠目录>/tools/pet-ctl.cjs" umbrella`
   - 效果：大小姐双手递出雨伞并语音提醒“明天有雨，记得带伞哦”。

4. **送奶茶 / 提醒休息**
   - 调用：`node "<桌宠目录>/tools/pet-ctl.cjs" milktea`
   - 效果：大小姐递出奶茶并语音说“辛苦啦，喝点奶茶吧”。

5. **提醒下班 / 拦着不让加班**
   - 调用：`node "<桌宠目录>/tools/pet-ctl.cjs" overtime`
   - 效果：大小姐跑到你当前窗口的正前方，张开双手拦住并喊“不许加班啦！”；硬点被拦住的地方她会气鼓鼓抱怨，点她一下或按 Esc 才让开。
   - 解除拦截：`node "<桌宠目录>/tools/pet-ctl.cjs" release`

6. **后台长任务完成 / 卡住求助**
   - 任务完成：`node "<桌宠目录>/tools/pet-ctl.cjs" done --from 千问 --text "简短说明"`
   - 卡住求助：`node "<桌宠目录>/tools/pet-ctl.cjs" help --from 千问 --text "需要用户做什么"`

7. **检查连通性 / 让大小姐说句话**
   - 检查状态：`node "<桌宠目录>/tools/pet-ctl.cjs" status`
   - 冒泡说话：`node "<桌宠目录>/tools/pet-ctl.cjs" say "我和千问已经连上啦！"`

## 注意事项
- 如果调用返回连接失败，说明桌宠当前没启动，正常完成用户的文字回复并轻声提示“桌面上的大小姐还没启动”即可，不要报错中断。
- 绝对不要把用户的 API Key、私人账本文件提交到 Git 或泄露到外部。
