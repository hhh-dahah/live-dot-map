# 线上云端预览验收

默认只对获准写入的、使用隔离测试存储的 HTTPS 预览环境运行。正式上线后，仅在发布负责人明确允许留下合成测试账号和测试记录时对正式地址运行；不要输入真实账号。需要 Node、仓库锁定的 `@playwright/test` 依赖，以及已安装的 Google Chrome。脚本不会启动本地服务，也不占用本地服务端口。

## 常规验收

在发布工位根目录执行（替换示例 origin）：

```powershell
Set-Location 'D:\ldm-local\integration\live-dot-map'
$env:LDM_ONLINE_ORIGIN = 'https://preview.example.invalid'
$env:LDM_ONLINE_ACK = 'isolated-test-account-writes'
Remove-Item Env:LDM_ONLINE_MODE, Env:LDM_ONLINE_WIDTH, Env:LDM_ONLINE_PREVIEW_URL, Env:LDM_ONLINE_SCENARIO -ErrorAction SilentlyContinue
node tests/e2e/cloud-preview-online.mjs
```

`LDM_ONLINE_ORIGIN` 只接受 HTTPS origin（可带末尾 `/`），不接受路由、查询串、片段、用户名或密码；
`LDM_ONLINE_ACK` 必须与示例完全一致。默认依次运行 1440×900 桌面 Chrome 和
390×844 Chrome 触屏模拟（真实触摸事件，不是实体手机）。可用 `LDM_ONLINE_WIDTH=1440` 或 `390`
只跑其中一个尺寸。

定位问题时可设置 `LDM_ONLINE_SCENARIO`，在认证和清理之外只跑一个场景（如 `editor-and-persistence` 或 `large-document`）。全量验收前移除此变量。

脚本经由 UI 注册随机账号、登出及验证错误密码/重新登录；操作画布新增、改名、连线、拖动和添加标注，
并以刷新及独立登录会话核实保存。随后检查删除、列表新建/改名后的即时刷新，以及独立登录后删除结果；
核对跨账号读取、保存、改名和删除均被拒绝，原图不变；用受 Service Worker 控制的页面检查已登录 API 不从缓存读取。
还会检查首页入口与视频、新手引导、匿名注册自动存图，以及使用另一份本地草稿验证同标签换号隔离。
两个独立会话从相同云端版本起步，先保存胜出编辑，再验证另一会话的 409 和本地草稿在关闭重开后仍存在，
最后从第三个独立会话检查云端没有被败方覆盖。离线场景在 Chrome context 层切断网络，
观察真实 PUT 网络失败、离线提示与恢复网络后的自动保存，再用独立登录会话读取验证。
脚本不拦截、不伪造业务请求。

热态记录登录、保存、打开；约 1 MiB 的有效地图从文件选择器导入，修改后经真实 PUT 写入，再经真实 GET
读回，核对字节数、填充字段和标注，不把请求或响应正文写入报告。每个尺寸使用独立账号；
场景用独立浏览器状态和测试地图，失败后继续尝试其余场景。脚本清理匿名自动保存的测试图，
并尽力经界面清理本次主测试账号名下的地图，
不会删除账号。隔离检查使用的另一账号和冷态测试账号不创建地图。账号会留在测试环境；
失败、强制退出或断电可能留下测试地图。需要彻底清理时，由环境维护者按自己的测试环境保留策略处理。

## 私有预览

支持能通过**同源的一次正常入口导航**建立浏览器访问状态、随后可无查询凭证访问应用子路径的私有预览。
保留普通 origin 配置，把完整入口通过批准的秘密输入方式注入 `LDM_ONLINE_PREVIEW_URL`。
不要把私有链接直接写进命令历史、日志、票据或报告。PowerShell 可用遮挡输入：

```powershell
$secret = Read-Host '输入同源私有预览入口' -AsSecureString
$env:LDM_ONLINE_PREVIEW_URL = [System.Net.NetworkCredential]::new('', $secret).Password
try { node tests/e2e/cloud-preview-online.mjs }
finally { Remove-Item Env:LDM_ONLINE_PREVIEW_URL; Remove-Variable secret }
```

每个新 context 先打开入口，再只访问普通应用路径。若平台要求每个请求附查询凭证、跨域登录或其它认证，
本脚本不支持；请改用获准的直连测试 origin。私有预览模式不允许截图。
不要同时开启 Playwright 追踪、HAR、视频或外部浏览器录制，也不要分享 Chrome 临时配置文件。

## 冷态首登

先和部署/验收人员约定独占同一后端，暂停其它验收、保活、自动探测和人工访问，直到此模式结束；
如果无法控制入口之外的流量，只能按“等待后首登”解读，不能断言后端真的休眠。
先完成发布所需的常规验收，再安排独占等待窗口。保留常规命令里的 origin 和写入确认设置，然后运行：

```powershell
$env:LDM_ONLINE_MODE = 'cold'
$env:LDM_ONLINE_EXCLUSIVE = 'confirmed'
try { node tests/e2e/cloud-preview-online.mjs }
finally { Remove-Item Env:LDM_ONLINE_MODE, Env:LDM_ONLINE_EXCLUSIVE }
```

默认 1440，可用 `LDM_ONLINE_WIDTH=390` 单独测触屏。脚本先准备用于登录的随机账号和一个独立、
未登录的 context，再从 `idle-start` 记录起等待至少 360 秒；不要在此期间打开目标页面检查进度。
随后只尝试一次首登，记录实际等待时间、从打开页面到结果的时间、登录提交状态、列表加载/唤醒提示和错误提示是否出现，
首登成功后再做一次温态登录供对照。脚本不能验证其它客户端、监控或代理是否访问过后端。

## 结果与无网络检查

标准输出为 JSON Lines，仅含场景、阶段、结果、HTTP 状态码、错误计数、实际毫秒值及字节数。
任一场景失败，进程返回非零。预期的 401/404/409 只在对应页面、请求方法和接口上放行；
离线失败只在主动断网窗口内对该测试地图的 PUT 放行。另计被浏览器取消的非 API 请求、
未捕获的页面异常、未处理的 Promise 拒绝及意外网络/HTTP 错误。
`actionToHeadersMs` 从测试动作开始到响应头到达，`actionToReadyMs` 到场景指定的 UI/内容检查结束；
`requestToHeadersMs` / `requestToEndMs` 为 Chrome 请求自身计时（不可用时可能为 `-1`）。
保存的动作时间包含编辑和 UI 防抖，不能视为后端耗时。可重定向标准输出保留原始记录。

非私有环境可设置 `LDM_ONLINE_SCREENSHOTS` 为绝对目录。截图带 `online-` 前缀；
仅拍首页、匿名画布或该随机账号的测试地图，不拍认证页、地图列表或失败页；云端画布截图遮挡输入框。
省略该变量则不写截图。

```powershell
node --check tests/e2e/cloud-preview-online.mjs
node tests/e2e/cloud-preview-online.mjs --check-fixture
```

以上两条只检查脚本和约 1 MiB 的 fixture，不解析远端配置、不启动 Chrome，也不发请求。
