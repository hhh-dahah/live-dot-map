# 本地云端预览验收

从仓库根目录运行。需要现有锁定依赖、Chrome、Edge（跨浏览器回读）、JDK 17、已启动的
`127.0.0.1:3307/livedotmap`、已打包的 `server/target/livedotmap-server.jar`
和 `npm run build:edgeone` 生成的静态文件。不要使用 `livedotmap_test`。
连续验收可使用 `livedotmap_preview_<12 位十六进制字符>` 的独立本地数据库，
避免共用 `livedotmap` 的注册限次窗口。

```powershell
$env:JAVA_HOME = '<JDK 17 目录>'
$env:I1_ENV_FILE = '<已有的后端本地环境文件绝对路径>'
$env:I1_SCREENSHOTS = '<截图输出目录绝对路径>'
$env:TEMP = Join-Path $PWD 'server\target'
$env:TMP = $env:TEMP
node --test tests/e2e/cloud-preview-real.mjs
```

只跑一个尺寸时设 `I1_WIDTH` 为 `1440` 或 `390`；不设则跑两个。可省略
`I1_SCREENSHOTS`。手机尺寸用浏览器真实触摸事件，不是物理手机。
同时设置 `U7_SCREENSHOTS_ONLY=1` 可只保存资料包相关截图。

脚本自行在回环地址启动 Java（8080）和本地转发（8788）；这两个端口须空闲。
L3 独占环境可设 `$env:I1_TARGET = 'l3'`，此时改用 8090、8798，
且 `I1_ENV_FILE` 必须指向 `127.0.0.1:3307/livedotmap_l3` 或上述独立库。
在新的独立库中，设置 `I1_TARGET=l3` 后可运行 `node --test tests/e2e/canvas-auth-l3.mjs`，
该脚本同样自行启停服务，默认测试两个尺寸。截图变量为 `L3_SCREENSHOTS`；
另设 `L3_BACKEND_OFF=1` 可单独验证代理仍运行、后端停止的场景。
两套脚本也支持 `I1_TARGET=a3`，端口同 L3，数据库改用独占的 `livedotmap_a3`。
可用 `I1_DATASOURCE_URL` 仅覆盖 JDBC 地址，仍从 `I1_ENV_FILE` 读取凭据；
`I1_BACKEND_PORT` 和 `I1_PROXY_PORT` 可按需覆盖端口。
Chrome 仅把 `preview.ldm.test` 解析到本机，以正常触发线上 UI，不改系统 DNS，
不拦截或模拟业务请求。测试操作由页面发起；退出用例暂缓将真实保存响应交给画布。
数据库辅助程序
仅对本次随机生成的账号制造会话过期，并在退出时清理该账号及关联数据。
断电或强制中止进程可能绕开清理，不要在共享或正式数据库上运行。
