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
| `maxQueue` | `3` | 同屏排队上限，超出丢弃最旧 |

## 实现要点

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
- **DSH 在前台时不弹**：`notify.ps1` 启动后查前台窗口所属进程，等于 `activateTitle`（`DeepSeek Harness`）
  即静默退出；测试用 `DSH_NOTIFY_FORCE=1` 绕过。
- 串行队列：同一时刻只有一张卡片；相同会话同一类事件 10 秒内去重。
- 动画/悬停/关闭共用同一个 hashtable 状态（`$state`）。注意不要改回 `$script:` 标量——
  `.GetNewClosure()` 会给每个处理器各复制一份，timer 之间会看不到对方的修改（已踩过）。
- 预览：`DSH_NOTIFY_PREVIEW_OUT=<png>` 导出卡片图（不含系统圆角/投影）；`DSH_NOTIFY_PREVIEW_DARK=1|0`
  强指明暗、`DSH_NOTIFY_PREVIEW_HOVER=1` 导出悬停态。
- 调试：存在 `$env:TEMP\dsh-notify-debug.on` 文件或设 `DSH_NOTIFY_DEBUG=1` 时，时间线追加到
  `$env:TEMP\dsh-notify-debug.txt`（`notify.ps1`：焦点检测、停留开始时的窗口可见性与矩形、关闭原因；`index.js`：
  每个回合结束的触发源与提醒决策）。
- 验证是否真的上屏：GDI 抓屏抓不到分层窗口，用 DXGI 桌面复制（工作区 `notify-preview\grab.py`，
  `uv run --no-project --with dxcam --with opencv-python-headless --with pillow python grab.py <png> x0,y0,x1,y1`）。
