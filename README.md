# Windows 右下角提醒（dsh-windows-notify）

DSH Host 插件。任务回合结束时（完成 / 目标阻塞）、工具请求批准时、`ask_user_question`
等待回答时，在本机屏幕右下角弹一张卡片；点击卡片把 DSH 窗口提到前台（窗口不在时
回退到浏览器打开带 launch token 的 GUI 地址）。

## 触发点

| 事件 | 依据 | 卡片标题 |
| --- | --- | --- |
| `session/event` → `turn/end`，`reason.kind === 'completed'` | `dsh-session/src/types.ts` | 任务完成 |
| 同上，`reason.kind === 'blocked'` | 同上 | 任务阻塞 |
| waterfall `approval/request` | `dsh-user-approval/src/types.ts:63-92` | 需要你确认 |
| waterfall `user-questions/request` | `dsh-user-questions/src/types.ts:145-179` | 需要你回答 |

两条 waterfall 只在事件里「顺手」排队通知，随后 `return next()`，不参与决策。

## 配置

在 profile 的 `cordis.patch.yml` 里覆盖该行的 `config`（键与 `index.js` 的 `Config`
一致）：

```yaml
- insert:
    - id: windows-notify
      name: '@local/dsh-windows-notify'
      config:
        timeoutMs: 12000
        includeSubagents: true
```

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `enabled` | `true` | 总开关 |
| `timeoutMs` | `30000` | 停留时长，悬停自动暂停倒计时 |
| `sound` | `false` | 是否播放系统提示音 |
| `includeSubagents` | `false` | 子代理会话是否也提醒（默认关，避免刷屏） |
| `onlyUserTurns` | `true` | 回合结束只为「用户发起的回合」提醒；Bot 之间的发言/回报、定时任务、后台作业回叫静默 |
| `skipWhenFocused` | `true` | DSH 窗口在前台时不弹卡片（用户正在看） |
| `completed` / `blocked` / `approval` / `question` | `true` | 分类型开关 |
| `maxQueue` | `3` | 同屏排队上限；只约束 `completed`（低优先级），超出丢弃最旧；高优先级永不丢 |
| `language` | `auto` | 文案语言：`auto` 跟随系统 locale（`zh*` 中文、其余英文），也可 `zh` / `en` |
| `appName` | `''`（自动） | 卡片抬头与焦点进程的进程名；空时取 `DSH_NODE_EXECUTABLE`（须 `.exe`）文件名，否则 `process.execPath` 文件名（去扩展名） |
| `respectFullscreen` | `true` | 全屏 / 演示 / 锁屏时不弹卡（退出码 3 暂缓），见下 |
| `deferRetryMs` | `30000`（最小 500） | 暂缓后重播间隔 |
| `deferMaxMs` | `1800000`（最小 5000） | 从首次入队起超过此时长仍未显示则丢弃并记一条 warn |

## 实现要点

- 卡片由同目录 `notify.ps1`（Windows PowerShell 5.1）绘制，对齐 Windows 11 通知观感：
  364×100 DIP（按目标屏 DPI 缩放）、置顶、无任务栏图标，贴在**当前所在屏幕**任务栏上方右侧；配色跟随系统明暗主题。
- 窗口是保留 DWM 边框的无边框窗体（`DshNotifyCardForm`：`WS_THICKFRAME` + `WM_NCCALCSIZE` 归零），
  圆角与柔化投影由系统绘制；淡入淡出用常量透明度（WinForms `Opacity`）。**不要改回
  `UpdateLayeredWindow` 逐像素透明**：本机装有 ToDesk / UU 远程虚拟显示器驱动，实测 DWM 不合成
  这类窗口（窗口「可见」但不上屏），WPF 透明窗同样不上屏。
- 布局：左侧 36px 圆角图标块（完成绿色对勾 / 阻塞与确认琥珀「!」/ 提问蓝色「?」），
  上行「DeepSeek Harness」+ 右侧时间，中行 15px 加粗标题，下行 13px 正文（最多两行，超出
  自动省略）。鼠标悬停时卡片换悬停底色、时间换成 ×，悬停期间暂停倒计时；点 × 关闭，点其余区域
  激活窗口。卡片图是不透明位图（`BackgroundImage`），悬停态换图。
- 多屏：目标屏取「前台窗口所在屏 → 鼠标所在屏 → 主屏」，按该屏的缩放比例换算卡片尺寸，
  用该屏工作区（扣除任务栏）定位；测试可用 `DSH_NOTIFY_AT="x,y"` 强制选屏。
- 入场从下往上滑入并淡入（约 180ms），停留后渐隐；字体 `Segoe UI`；文案经 UTF-8 JSON 文件
  传递，不拼接命令行参数，避免编码与注入问题。
- 点击 → `ShowWindow(SW_RESTORE)` + `SetForegroundWindow` 激活 `DeepSeek Harness`
  窗口；失败才 `Start-Process <带 token 的 GUI URL>`。
- 回合结束原因恒为 `completed`，哪怕回合停在一张等回答的卡片上。插件按会话记录「本回合发过
  `await_reply` 的 `show_view` / 提过问」，回合结束据此改弹「需要你回答」；`ask_user` 已弹过
  提问卡后不再追加「任务完成」。回归测试：工作区 `notify-preview\index-test\index.test.mjs`
  （桩掉 spawn，不弹真卡片）。
- **只在用户真正需要留意时提醒**：回合「由谁触发」取自下一条消息入队事件（`agent/inbox/spliced` →
  `target=next-turn` 的 `source`）。`user` / `user-question-reply`（用户发言、回答卡片）和 `bot` 的
  `handoff`（同一段对话换新部分）/ `secret`（用户刚填完安全卡片）算用户发起；其余 `bot` 角色
  （`post` 群聊发言、`report` 委派回报、`reply` Bot 回复 Bot、`room`/`continue`/`kickoff`）、`schedule`、
  `tool-jobs` 以及子代理会话的回合结束一律静默。「需要你确认 / 需要你回答」不受触发源限制。
- **DSH 在前台时不弹**：`notify.ps1` 启动后查前台窗口所属进程，等于 `appName`（进程名）
  即静默退出；测试用 `DSH_NOTIFY_FORCE=1` 绕过。
- **已知限制**：`language=en` 只切换插件文案（标题/正文），`notify.ps1` 卡片渲染的字体 `Segoe UI` 与时间格式仍按系统区域；`activateTitle` 为弃用兼容入参，新部署请用 `appName`。
- 串行队列：同一时刻只有一张卡片；相同会话同一类事件 10 秒内去重。
- **队列分级**：`approval` / `question` / `blocked` 为高优先级，排在所有 `completed` 之前，永不因 `maxQueue` 丢弃；同级先来先播，正在播的卡片不打断。`completed` 为低优先级：若已有等待中的 `completed`，新来的不新增，而是计数 +1、正文合并为「{标题} 等 N 个会话已完成」（N=1 保持原文，英文对应 "and N other sessions"）。
- **失败可见**：`notify.ps1` 失败写 stderr 并 exit 1；`index.js` 取退出码 + stderr 尾部（≤2KB）记 warn，同类告警 5 分钟内只记一条，并统计连续失败次数（成功一次清零）。
- **免打扰**：`respectFullscreen=true` 时，`notify.ps1` 在焦点检测之后检测：前台窗口句柄为 0（锁屏 / UAC / 远程断开）、`SHQueryUserNotificationState` 非 5、或前台窗口覆盖整块显示器且无 `WS_CAPTION`（真全屏、排除任务栏自动隐藏的普通最大化窗口）——任一成立 exit 3 暂缓，不弹卡。`DSH_NOTIFY_FORCE=1` 同时绕过焦点与免打扰检测（测试用）。退出码 3：`completed` 直接丢弃；高优先级记首次入队时间，`deferRetryMs` 后按高优先级重播，超过 `deferMaxMs` 丢弃并 warn；处置后队列继续播其他卡片。
- **会话标题**：卡片正文优先用宿主标题服务 `ctx.sessionTitle.get(session)`（插件重载之前创建的会话也有标题；组合里没有该服务时跳过），其次用 `session/title` 事件的「会话 id → 标题」缓存，最后回落「工作目录名」。
- **窗口识别**：焦点检测与点击聚焦均用 `appName`（进程名）；旧入参 `activateTitle` 保留兼容（有值则优先），已弃用。
- 动画/悬停/关闭共用同一个 hashtable 状态（`$state`）。注意不要改回 `$script:` 标量——
  `.GetNewClosure()` 会给每个处理器各复制一份，timer 之间会看不到对方的修改（已踩过）。
- 预览：`DSH_NOTIFY_PREVIEW_OUT=<png>` 导出卡片图（不含系统圆角/投影）；`DSH_NOTIFY_PREVIEW_DARK=1|0`
  强指明暗、`DSH_NOTIFY_PREVIEW_HOVER=1` 导出悬停态。
- 调试：存在 `$env:TEMP\dsh-notify-debug.on` 文件或设 `DSH_NOTIFY_DEBUG=1` 时，时间线追加到
  `$env:TEMP\dsh-notify-debug.txt`（`notify.ps1`：焦点检测、停留开始时的窗口可见性与矩形、关闭原因；`index.js`：
  每个回合结束的触发源与提醒决策）。
- 验证是否真的上屏：GDI 抓屏抓不到分层窗口，用 DXGI 桌面复制（工作区 `notify-preview\grab.py`，
  `uv run --no-project --with dxcam --with opencv-python-headless --with pillow python grab.py <png> x0,y0,x1,y1`）。

## 兼容性与降级

- 支持 DSH `^0.3.0-rc.4`（以运行版本为下限，含预发布后缀）；仅 Windows 11 实测。
- 插件依赖 DSH 内部事件与标题服务：`agent/inbox/spliced`、`tool/ptc-dispatch-start`、`turn/end`、`approval/request`、`user-questions/request`，以及标题服务 `ctx.sessionTitle`。各自失效时的表现：
  - 看不到入队事件（`agent/inbox/spliced`）时，回合按「用户发起」处理 —— 可能多提醒，不会少提醒；
  - 识别不到等待回答的卡片（`tool/ptc-dispatch-start` 的 `await_reply`）时，退回「任务完成」；
  - 没有标题服务（`ctx.sessionTitle`）时，正文显示工作目录名（仍可用 `session/title` 事件缓存）。
- 改 `index.js` 后需在「设置 → 插件」中禁用再启用该插件才生效；`notify.ps1` 每次弹卡新起进程，改完即时生效。

## 隐私

- 提醒文案经 `%TEMP%\dsh-windows-notify\*.json` 传给本机 PowerShell 进程，文件内含本机 GUI 的启动令牌；该文件仅当前用户可读，卡片关闭后立即删除。
- 全程不联网：卡片只在本机显示，点击仅把本机 DSH 窗口提到前台（窗口不存在时才用带令牌的本地 GUI 地址打开）。

## 开发与测试

- 语法检查：`node --check index.js`。
- 回归测试：`node test/index.test.mjs` —— 29 个场景，桩掉子进程与 schemastery，不弹真卡片；测试加载器每次从 `..\index.js` 源码生成临时桩模块，永远跟着源码走，不再手工同步副本。

## 声明

本插件是社区作品，与 DeepSeek 官方无关联，也未获其背书；「DeepSeek Harness」「DSH」是其各自权利人的名称。
