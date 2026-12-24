# 安全边界

本插件不持有账号 cookie，不做邮箱或密码登录；账号绑定、认领与资产动作在网站完成。

设备私钥存放在本机共享身份文件 `<root>/identity/device.json`（目录 0700、文件 0600，见 API.md「本机共享设备身份」），由同一 OS 用户下的各客户端共用，并镜像在各客户端自己的 `hanamesh_core` storage-domain；冲突时被替换的旧私钥保留在本客户端存储的 `replacedDevices`，不删除。共享文件不可读或损坏时不新建、不覆盖，签名失败关闭（`CORE_NOT_READY`）。设备私钥只在插件进程内用于 `sign` / `signRequest`，不会进入契约响应、HTTP、日志或 diagnostics。远端 origin 固定，不跟随重定向；外链只允许与配置的 website origin 完全相同。

Core 的同意状态是本机真相，默认值分两种情形：

- **DSH（含 HanaMesh 桌面客户端）：默认开启。** 新安装的同意状态是 `granted`，设备注册后即可上传使用记录，首次启动显示一句告知；可在「使用记录」页关闭。明确关闭过的，以及旧版留下的 `withheld`，都保持关闭。
- **Agent 插件（Claude Code、Codex、Antigravity）：默认不上传。** 同意状态独立于 DSH，默认 `withheld`；调用先只记在本机，本人在网站点「同意并绑定」后才上传。

**插件报错回传默认不开，要另外确认。** 目前只有 DSH 有这一项，Agent 插件不发。开着使用记录还不够，要由本人在「使用记录」页看完说明、点「我看过了，开始上报」，才会发出。只发错误类别、步骤、版本、系统、小时、次数和认得出的目录编号，不发错误原文、路径、仓库地址和名字。关掉使用记录或停止上报时，没发的先删掉；使用记录关掉再开，旧的确认作废，要重新确认。停止上报不会删掉已经上传的，服务器保存 90 天；想提前删，要关掉使用记录或解绑这台设备。Core 只把固定代号交给 Usage，自己不发。

DSH 记录哪些字段见 API.md「默认开启与首次告知」。事件采集、缓冲删除与远端撤回由 Usage 插件负责。

组件健康只读 Loader 公共观察与包元数据，不 import 或执行被检查包。健康快照是诊断投影，不是授权；`notice` 组件缺失不会禁用设备身份或同意开关，损坏/不可读/Loader 失败仍进入 `repair`。

浏览器实现仅占用 DSH 原生 `settings.section` 与 `sidebar.footer.action`，不注入 index、不创建 fixed UI。所有设置数据都来自本插件路由。系统浏览器调用只有 `allowSystemBrowser:true` 且完整 origin 匹配时才执行；网页仍用 `window.open(..., 'noopener,noreferrer')` 打开新标签。


Binding deadline handoff (0.3.19): both controller bind-link and portable agent bindLink return the same `{url,expiresAt}` shape and add `expiresAt=<the original Identity challenge response>` plus `expiryClock=identity-server` to `/me/bind`. The deadline must be canonical UTC millisecond ISO; invalid/missing data is CORE_UPSTREAM_RESPONSE_INVALID/502, with no local TTL or replacement challenge. Identity nonce signature and three-field bind submission remain unchanged.

These URL values are editable, unsigned display hints. They are not a fresh challenge-status check, serverNow or a grant to enable Confirm; they cannot extend Identity's stored deadline or single-use acceptance. The clock domain is Identity's authoritative server storage (currently PostgreSQL now), not Core/browser/chain time. No exact countdown or used/revoked status is supplied; Identity must define a trustworthy status/time contract before a website can claim that verification. OAuth must preserve the same original query, never silently refresh or submit it. The website sends only deviceId/nonce/signature to Identity, never these metadata fields.

Windows 身份文件权限：Node 的 chmod/open mode 只改变写入位，不能表达 POSIX owner/group/other（[Node 官方说明](https://nodejs.org/docs/latest-v24.x/api/fs.html#fschmodpath-mode-callback)）。Core 在写入私钥前为 identity 目录设置不继承的当前 Windows SID FullControl DACL，新文件继承该 ACL；失败则报 CORE_DEVICE_STORE_UNAVAILABLE，不写入密钥。已有文件与显式共享根由同一 OS 用户管理，管理员可接管所有权的 OS 边界与 POSIX root 相同。Windows 不可读文件测试使用真实 FileShare.None 句柄，明确断言 Node 读取返回 EBUSY、身份失败关闭且解锁后字节未变；独立私有文件测试检查目录与文件的实际 SID DACL，不能以 chmod 000 或共享锁代替 ACL 隔离证明。

页面与电脑不在同一台设备（0.6.3）：DSH 可能放在去前缀的代理后面（如 `/m/`）。界面只用 `src/client/host-path.ts` 取本机接口地址：以 `document.baseURI` 为准，只收 `/api/hanamesh/` 下的小写路径，拒绝别的站点、`..`（含编码写法）和反斜杠。服务端看到的仍是去掉前缀的原路径，`Origin` 校验不变。`connection.isLoopback` 为 false 时，网站在显示页面的这台设备上打开，不调用 `open-external`：点击时先开空白页并断开 `opener`，只跳到已设置的网站 origin，不带 Referer；被浏览器拦下时改为页面内的链接。等绑定链接最多 15 秒，到时或失败就关掉空白页并在原页面提示，迟到的链接丢弃；等待中再点不会多开。取不到 `isLoopback` 的旧版 DSH 维持原做法。绑定链接不写日志。
