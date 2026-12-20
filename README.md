# 异常档案馆 · Anomaly Archive

把 **SCP 基金会各语言分部**、**被放逐者之图书馆** 与 **后室（The Backrooms）各个版本** 收进一个窗口的桌面聚合阅读器。

基于 Electron + React 构建，为 Windows 桌面设计；每个标签页都是一次真正的网页访问，而不是抓取后的转载——排版、图片、评分、评论都保持站点原样，同时补上跨分部对照、全文目录、专注阅读、连通性诊断等聚合软件才有的能力。

![icon](resources/icon.png)

## 收录站点（67 个）

| 宇宙 | 数量 | 说明 |
| --- | --- | --- |
| **SCP 基金会** | 47 | 17 个官方分部（EN 主站、CN、ZH-TR、RU、KO、JP、FR、PL、ES、TH、DE、IT、UA、PT、CS、VN、ID），2 个国际站（INT、UN），5 个发展中分部（EL、HU、KZ、ND、TR），23 个社区分部（RO、NL、ET、CA、KM、LA、SH、PIG、TL、CY、EO、IE、SQ、UZ、AR、HE、SL、JBO、DA、MS、SGA、BN、TW 等） |
| **被放逐者之图书馆** | 9 | 英文主站（EN）、中文（嵌于 SCP-CN 的 `wanderers:` 命名空间）、ZH-TR、PL、JP、KO、VN、CS、TH |
| **后室** | 11 | Wikidot 版（EN、CN、KO、TR、JP、RU、PL）、Fandom 版（EN、CN、自由写作 EN）、独立 MediaWiki 站「后室中文数据库」 |

平台构成：63 个 Wikidot 站点、3 个 Fandom 站点、1 个 MediaWiki 站点；共 82 个主机名（含 `scpwiki.com`、`scpfoundation.net`、镜像域名等别名）。每个站点都记录了语言、层级（官方 / 国际 / 发展 / 社区 / 休眠）、搜索方式与最近核实时间。站点目录在 `src/shared/sites.ts`，可自由增删。

## 功能

**浏览**
- 每个标签是一个独立的、沙箱化的 `<webview>`，位于与外壳隔离的会话分区（`persist:anarchive`）：登录态、Cookie 只属于网页，外壳永远不暴露给页面。
- 标签页可拖拽排序、右键菜单（固定 / 关闭 / 关闭其它 / 复制链接 / 打开站点首页）、关闭后 Ctrl+Shift+T 恢复、退出时自动保存会话并在下次启动恢复。
- 自定义标题栏与 Windows 原生窗口按钮；中 / 英界面，浅色 / 深色 / 跟随系统，琥珀、青、绯红、紫四种强调色。
- 侧栏按宇宙分组列出全部站点，实时显示每个站点的连通状态（可达 / 修复中 / 需同意 / 不可达），支持置顶常用站点。

**地址栏与导航**
- 输入 `scp-173`、`cn-3008`、纯数字 `3008` 等编号，直接在当前分部打开对应文档；也可以输入任意 URL、站内搜索词，或从本地索引、书签、历史里选择。
- 地址栏建议会实时检索本地目录（标题 / 编号），并给出「在其它分部查看此文档」的入口。
- 外部链接策略：用系统浏览器打开（默认）/ 在应用内打开 / 每次询问。
- 已知站点的 `http://` 链接自动升级为 `https://`；`target="_blank"` 链接按同一策略在新标签页或系统浏览器打开。

**跨分部对照**
- 打开 SCP 编号文档后，工具栏的「其它分部版本」会探测其它所有分部是否有同编号页面（`scp-173` 在各分部均为 `scp-173`）。
- 结论分三类：**已确认**、**暂无译本**（对方返回 404，一周内不重复询问）、**未能确认**（加载繁忙时超时，可点「重新确认」）。
- 文档页内还会提取评分、作者 / 译者、标签、字数、摘要（Wikidot、Fandom、MediaWiki 各自的版式均已适配）。

**本地目录与搜索**
- 安装包自带一份离线索引（`resources/seed/index.json`，由 `npm run seed` 生成）：包含各站点的目录页（系列页、故事页、层级页、图书馆书架页，MediaWiki 站通过 `api.php` 取全部页面），记录「slug → 标题」。
- 搜索按站点分组展示结果，支持按宇宙 / 站点过滤、高亮匹配片段、直接打开或在新标签页打开。
- 「随便看看」从索引里随机抽一篇（全部官方分部或仅中文分部）。
- 索引可在搜索页或设置中按站点在线刷新。

**阅读**
- **专注模式**：隐藏站点自己的顶栏、侧栏与页脚，把正文居中放大（针对 Wikidot / Fandom / MediaWiki 分别写了样式）。
- 阅读设置：字号（80%–160%）、行高、正文宽度（紧凑 / 宽 / 满宽）、字体（站点原字体 / 衬线 / 无衬线 / 楷体）、夜间滤色。
- 按站点记忆缩放比例；页内查找（Ctrl+F）并显示匹配计数；导出 PDF；复制链接；打开页面开发者工具。
- 历史记录（按日分组、可过滤、保留天数可设、可清空）与书签（可加标签与备注、导入导出 JSON）。

**网络（受限网络下的可用性）**
- 启动后在后台诊断全部站点，给出每台主机的状态：`可达`、`JS 挑战`、`DNS 污染`、`SNI 阻断`、`网络错误`、`不可达` 等，并在侧栏显示摘要。
- **DNS 污染修复**：系统解析结果连不上时，用加密 DNS（DoH，默认 DNSPod + 阿里，可自定义）取得的地址替代后重新验证。
- **SNI 阻断直连修复**（默认**询问**后启用）：见下文「直连修复说明」。
- 连接方式三选一：跟随系统（含 PAC / 规则型代理）、始终直连、手动代理（HTTP / HTTPS / SOCKS5，可带用户名密码）——系统或手动代理可用时优先走代理，内置修复只接管被系统直连且确实被干扰的主机。
- 网络页提供逐站点诊断表、等待同意的站点列表、修复撤销与中转统计。
- 可添加自定义站点（自动识别 Wikidot / Fandom / MediaWiki）。

## 直连修复说明（请先读）

某些网络对特定域名做 **SNI 过滤**（TLS 握手里的域名被识别后直接断开），例如部分网络下的 `backrooms-wiki-cn.wikidot.com`。对这类主机，应用提供可选的「直连修复」：

1. 应用在本机 `127.0.0.1` 上起一个仅监听回环地址的中转，网页对这类域名的请求走本地中转。
2. 中转向源站 IP 发起 TLS 时**不发送 SNI**，并以系统公信证书链校验源站，且要求证书的 SAN 必须包含 `*.wikidot.com` —— 确认对端确实是 Wikidot 的服务器。
3. 中转用应用**本机自签的 CA**（保存在数据目录 `net/relay-ca.json`，不进入系统证书库）给该域名临时签发叶证书，与网页完成 TLS；应用只对「确实走了中转的域名 + 证书字节确实是本应用所签」这一种情况放行 Chromium 的证书校验，其它所有连接仍按系统正常规则校验。
4. 该修复**仅对 Wikidot 主机生效**，且默认需要用户在提示或网络设置中明确同意（`询问` / `总是启用` / `关闭`）；未同意的域名，中转会拒绝建立隧道。
5. 如果系统或手动代理可以访问该主机，则不会启用直连修复。

> 直连修复只改变「如何连到源站」，不会降低对其它站点的任何校验。若你不希望应用在本机做代理中转，把「SNI 阻断直连修复」设为「关闭」即可，此时应用退回普通浏览器行为。
>
> **Fandom** 站点在本环境被 DNS 污染且 SNI 过滤（Cloudflare 边缘），不适用该修复；需要访问请配置可用的代理。

## 快捷键

| 快捷键 | 作用 |
| --- | --- |
| `Ctrl T` / `Ctrl Shift T` | 新建标签页 / 重新打开刚关闭的标签页 |
| `Ctrl W` | 关闭当前标签页 |
| `Ctrl Tab` / `Ctrl Shift Tab` | 下一个 / 上一个标签页 |
| `Ctrl L` | 定位地址栏 |
| `Ctrl K` | 打开搜索视图 |
| `Alt Home` | 主页（首页视图） |
| `Ctrl D` | 收藏 / 取消收藏当前页 |
| `Ctrl F` | 页内查找（`Enter` 下一个，`Shift Enter` 上一个，`Esc` 关闭） |
| `Ctrl +` / `Ctrl -` / `Ctrl 0` | 放大 / 缩小 / 按站点重置缩放 |
| `Ctrl Shift R` | 切换专注模式 |
| `Alt ←` / `Alt →` | 后退 / 前进 |
| `F5` | 刷新当前页 |
| `Ctrl ,` | 设置 |
| `Ctrl Shift I` / `F12` | 当前页面的开发者工具 |
| `Esc` | 关闭弹层 / 退出当前视图 |

（`Ctrl` 也可用 `Cmd`；快捷键在网页获得焦点或外壳获得焦点时都有效。）

## 快速开始

环境：Node.js ≥ 22.12（开发时使用 Node 24）、npm 11、Windows 10/11。

```bash
npm install          # 安装依赖（Electron 会下载对应平台的二进制）
npm run dev          # 开发模式（热更新）
npm run build        # 构建到 out/
npm start            # 以构建产物启动
npm run typecheck    # 主进程 / 预加载 与 渲染层 两套 tsconfig
npm test             # 解析器单元测试（离线；--live 追加真实页面检查）
npm run e2e          # 端到端测试（Playwright 驱动构建产物；可分阶段运行）
npm run icon         # 重新生成 resources/icon.ico 与 icon.png
npm run seed -- --approve-relay   # 重建随应用分发的离线索引（见下）
npm run pack         # electron-builder 生成未打包目录 dist/win-unpacked
npm run dist         # electron-builder 生成 NSIS 安装包与便携版到 dist/
```

`npm run dist` 的产物在 `dist/`：`Anomaly-Archive-1.0.0-setup.exe`（NSIS 安装包，可选安装目录，开始菜单快捷方式名为「异常档案馆」）、`Anomaly-Archive-1.0.0-portable.exe`（便携版单文件）与 `win-unpacked/`（解包后的应用目录）。打包配置见 `electron-builder.yml`；应用图标由 `npm run icon` 从 SVG 生成（`resources/icon.ico` 含 16–256 px 全尺寸）。未配置代码签名，Windows 可能弹出 SmartScreen 提示。

`npm run e2e` 会启动构建好的应用、使用临时 profile 并截图到 `E2E_SHOTS` 指定的目录。阶段名称：`browse`（浏览 CN 分部、地址栏、版本菜单）、`guards`（外链策略、http→https、`target=_blank`、UA）、`app`（历史、书签、查找、阅读模式、缩放、窗口控制、会话恢复、深色主题与各视图）、`backrooms`（后室中文站 SNI 阻断 → 同意直连修复 → 自动重载）。不带参数运行全部阶段；`E2E_KEEP_PROFILE=1` 可保留上一次的 profile 以排查问题。

### 离线索引（seed）

```bash
npm run build
npm run seed                 # 仅访问无需修复的站点
npm run seed -- --approve-relay   # 允许抓取时启用直连修复（仅对本次构建有效）
```

`scripts/build-seed.mjs` 用独立的临时 profile 启动 `out/main/index.js --build-seed resources/seed/index.json`：先做一遍网络诊断，按与界面一致的规则启用 DNS 污染修复（以及显式给出的 SNI 中转），再以全局限速（约 4 请求/秒、单主机 ≤ 1.4 请求/秒）读取各站目录页，写入 `resources/seed/index.json`。若某个站点本次抓取失败，会保留上一份 seed 中它的数据；遇到需要 JS 验证的站点（如俄文分部的 Anubis 工作量证明、后室中文数据库的 Vercel 检查点），抓取器会在隐藏窗口中通过挑战后从页面内取数据。只重抓部分站点：`AANET_SEED_ONLY=scp-ru,br-db-zh npm run seed -- --approve-relay`（其余站点保留原数据）。抓取结果会显示每个站点收录的条目数与来源目录页数。

> 重新分发应用时请附带重新生成的 seed；目录页上的条目都是公开的页面标题与链接。

`npm run pack` 之后可运行 `npm run smoke`（即 `node scripts/smoke-dist.mjs`）：用 Playwright 启动 `dist/win-unpacked` 里的可执行文件，验证打包后的应用能读取随附 seed、加载 CN 分部并由 guest 预加载回传页面信息。

## 数据位置

所有个人数据都在 Electron 的 `userData` 目录（Windows 为 `%APPDATA%\Anomaly Archive`）：

| 文件 | 内容 |
| --- | --- |
| `settings.json` | 主题、语言、强调色、阅读设置、缩放、置顶站点、自定义站点、外部链接策略等 |
| `bookmarks.json` / `history.json` | 书签与历史 |
| `net/net.json` | 网络设置、诊断结果、已同意的直连修复域名 |
| `net/relay-ca.json`、`net/relay-leaf-key.json` | 直连修复使用的本地 CA 与叶证书私钥（仅本机，权限 600） |
| `index/*.json` | 用户在线刷新得到的站点索引（覆盖 seed 中同名站点） |
| `translation-cache.json` | 译本探测缓存 |
| `logs/main.log` | 运行日志 |
| `Partitions/anarchive/` | 网页会话的 Cookie / 本地存储（登录态） |

应用不做任何遥测；除访问你打开的站点（以及后台诊断/索引刷新/译本探测所必需的请求）外不发送数据。

## 项目结构

```
src/
  shared/        types.ts · sites.ts（站点目录）· registry.ts（URL 归类、地址解析）·
                 ipc.ts（通道表与接口）· guest-channels.ts（guest 与宿主的通道、分区名）
  main/          index.ts（启动、单实例、--build-seed）· windows.ts（窗口、快捷键转发、webview 加固）
                 settings.ts · registry.ts · ipc.ts
    net/         engine.ts（诊断/修复/代理引擎）· diagnose.ts（主机探测）· probe.ts · doh.ts
                 relay.ts（本地中转，无 SNI 重加密）· tunnel.ts（HTTP/SOCKS 上游）· x509mini.ts（DER/X.509）
                 guard.ts（导航守卫、会话权限、证书回调、下载）· translations.ts
    indexer/     crawl.ts（目录解析、MediaWiki API、限速）· store.ts（搜索）· index.ts（索引服务、seed）
    data/        history.ts · bookmarks.ts
    util/        log.ts · jsonStore.ts（原子写入）· misc.ts
  preload/       index.ts（外壳 API）· guest.ts（页面内：页面信息、阅读样式、外链点击转发）
  renderer/      App.tsx · components/（BrowserStage、TabStrip、Toolbar、Sidebar、Overlays）
                 views/（Home、Search、Bookmarks、History、Sites、Network、Settings）
                 state/ · lib/ · i18n/（zh-CN / en）· styles/
scripts/         e2e.mjs · test-parser.mjs · build-seed.mjs · gen-icon.mjs · diag-*.mjs（排查工具）
resources/       seed/index.json · icon.ico · icon.png
```

安全设计要点：
- 只有外壳窗口的 main frame 能调用 IPC（`registerIpc` 校验 `event.sender` 与 `senderFrame`）；启动时核对「外壳可能发送请求的通道」与「主进程已注册的处理器」两张表，不一致就记错误日志。
- 网页 `<webview>` 强制 `sandbox`、`contextIsolation`、无 Node、独立会话分区；`will-attach-webview` 拒绝不在 `persist:anarchive` 分区的 guest，并强制设置 preload。
- 网页权限只允许 `fullscreen`；下载统一交由主进程保存到系统「下载」目录（自动避免重名）；`window.open` 被禁止，真实点击的 `_blank` 链接由 guest 预加载转发给外壳按链接策略处理。
- 外壳页面有严格的 CSP（`default-src 'self'`，仅放行图片/字体与需要嵌入的框架）。

## 已知限制

- **Fandom 站点**在部分网络下既被 DNS 污染又被 SNI 过滤（Cloudflare），应用内置修复无法绕过，需要配置代理（网络页 → 手动代理，支持 HTTP / SOCKS5）。在这类网络里生成的 seed 不含 Fandom 站点；配置代理后可在搜索页刷新索引。
- 直连修复只适用于 Wikidot 主机（按 `*.wikidot.com` 证书验证设计）；其它平台若被 SNI 过滤，只能走代理。
- 俄文分部（scpfoundation.net）有 Anubis 工作量证明（JS 反爬）：在应用里打开可正常通过；离线索引抓取时，无头挑战窗口在该网络下未能通过验证，因此随附 seed 不含俄文分部（可在线刷新或另行重建）。
- 后室中文数据库（`www.backroomszh.org`）开启着 Vercel Security Checkpoint：应用内打开正常，脚本抓取会被 403 拒绝，随附 seed 不含该站。
- HTML 目录版式特殊的站点（如被放逐者之图书馆的 ZH-TR、JP 分部）、若干休眠分部，以及上面提到的 Fandom、俄文分部、后室中文数据库没有可解析的目录页或无法抓取，因此不在随附 seed 中；随附 seed 覆盖 67 个站点中的 44 个（SCP 各主要分部、图书馆大部分分部、后室 Wikidot 英文/中文/韩文版等），共约 26 万条。对未收录的站点，可直接使用各站自带的搜索，或在搜索页点「更新索引」在线刷新。
- 目录索引依赖各站自述的目录页；部分休眠分部没有可解析的目录页，或站点结构特殊（如极少数自定义版式）时，收录条目可能偏少，可等待后续 seed 改进或在线刷新。
- 仅提供 Windows 打包配置（NSIS + 便携版）；源码本身不依赖平台特有 API，迁移到 macOS / Linux 打包主要需补平台图标与签名配置。
- 「其它分部版本」基于各分部沿用同一编号 slug 的约定；对分部自行命名（非 `scp-NNNN` 形式）的页面不会探测。

## 许可与致谢

- 应用代码：MIT。
- 各站点内容分别遵循其社区许可：SCP 基金会（含各语言分部）与部分后室维基的内容通常为 **CC BY-SA 3.0**（或更新版本），部分 Fandom 社区使用 CC BY-SA；引用、转载或二次创作前请查阅对应站点的授权指引。本应用不缓存或再分发正文内容，只保存页面标题与链接构成的目录索引。
- 应用名「异常档案馆」与图标为原创；与 SCP 基金会、Wikidot、Fandom、Miraheze 等站点运营方无从属关系。
