# SiYuan Notes

给 DeepSeek Harness 加一组「写思源笔记」的工具。它直接调本地思源内核的 REST API（默认 `http://127.0.0.1:6806`），不经过 MCP，所以常驻上下文只有这六个工具的描述（约 700 token），而不是思源 MCP 整套 31 个工具的两万 token。

选定目标笔记本后，**整本笔记本都可写**：任意子路径新建文档、任意文档追加、任意块改写；插件不限定子目录。

## 工具

| 工具 | 用途 |
| --- | --- |
| `siyuan_notebooks` | 列出笔记本；必要时新建一个 |
| `siyuan_doc_create` | 用 Markdown 新建文档，可指定笔记本和任意父路径 |
| `siyuan_doc_append` | 在已有文档末尾追加 Markdown 块 |
| `siyuan_block_update` | 用 Markdown 覆盖某个块的内容 |
| `siyuan_search` | 全文检索，或执行只读 SQL |
| `siyuan_doc_read` | 按文档 id 读出 Markdown |

删除类接口（`removeDocByID`、`removeNotebook`、`deleteBlock`）**没有**封装，避免模型误删笔记。

## 配置

配置分三层，后者覆盖前者：

1. `cordis.patch.yml` 的 `config`：部署默认值。
2. `<DSH_HOME>/siyuan-notes/settings.json`：本机用户在设置页里保存的覆盖值（默认 `C:\Users\<你>\.dsh\siyuan-notes\settings.json`）。
3. 代码里的内置默认值。

设置页只做一件事：选目标笔记本（下拉，选项来自思源里已打开的笔记本，带文档数）。留空表示不固定目标——只开着一本时自动用它，否则工具调用需自带 `notebook`。换设备各选各的，配置保存在本机。保存后立即生效，无需重启插件；「清除选择」清空覆盖值。

设置页与工具调用都会主动引导：

- **思源没启动**：设置页顶部黄色横幅「思源笔记没有运行」，附上 `discoverSiYuanApp()` 找到的安装路径（候选：`D:/software/siyuan/SiYuan.exe`、`C:/Program Files/SiYuan/SiYuan.exe`、`C:/Program Files (x86)/SiYuan/SiYuan.exe`、`%LOCALAPPDATA%/Programs/SiYuan/SiYuan.exe`、环境变量 `SIYUAN_EXE`）与内核原始报错，并提供「重新检测」。插件**只做存在性检查，不会启动进程**。
- **还没绑定笔记本**：`recommendNotebook()` 排序给出建议 —— 最近有写入（`SELECT box, MAX(updated) … GROUP BY box`）优先，其次是名字像收集箱(+25)/日常(+12)/笔记库(+6)，最后按文档数（`min(20, log2(1+n)*3)`）。返回值 `recommendation {ok,id,name,reason,candidates[≤5]}` 既给设置页渲染「推荐绑定」卡片（一键绑定 + 其他候选），也用于 `resolveNotebook()` 在缺省目标时的报错文案。

字段说明：

- `notebook`：目标笔记本 id 或名称；设置页写入的就是它。旧字段名 `defaultNotebook` 仍被识别。
- `baseUrl`：思源内核地址，默认 `http://127.0.0.1:6806`。
- `tokenFile`：工作区的 `conf/conf.json`。token 在每次调用时读取，不写入对话、不写日志。留空/读不到时自动找：`SIYUAN_TOKEN` → `SIYUAN_CONF` → `~/SiYuan/*/conf/conf.json`（含 `~/Documents/SiYuan/*`）。
- `defaultDocId`：`siyuan_doc_append` / `siyuan_doc_read` 省略 id 时的兜底文档（可选）。
- `timeoutMs`：单次内核调用超时，默认 20000。

设置页读写的两条路由（`GET /api/siyuan-notes/state`、`POST /api/siyuan-notes/settings`）只接受回环地址的请求，非回环返回 403。`state` 还会返回内核连接状态、笔记本列表，以及当前解析出的目标笔记本。

## 输入框里的 `@` 引用

客户端半区在插件声明里带上 `inject: ['slots', 'inputTriggers']`，向 `inputTriggers` 注册一个 `@` 源（name `siyuan-notes`，order -20）。默认就是目录树，三种用法：

- **默认看笔记本**：空查询（`@` 或 `@/`）进入树根，第一层列笔记本（按文档数排序）。
- **点击即引用**：点任何一行都是插入引用——笔记本行插入整本的芯片（`siyuan:notebook:<id>#<名称>`），文档行插入这一篇（`siyuan:<id>#<标题>`）；进入下一层只走 Tab 或行尾箭头（`drill: true`）。`onPick` 对 folder 行返回 `{ text: '@笔记本/目录/', continue: true }`（`levelText()` 去掉前导 `/`，根路径特判成 `@`，与默认根一致），菜单保持打开。菜单顶部由 `header()` 给出面包屑「全部笔记 / 笔记本 / 目录…」，点任意一级回到那一层。
- **按标题找**：在 `@` 后面直接打字（不含 `/`），改成按最后修改时间倒序搜**标题和 `hpath`**（输目录名也能筛出目录下的笔记），每行副标题是 `笔记本 · 目录/子目录`。
- **一行两用**：思源把文档当层级节点，父节点本身也是文档，所以同一标题会同时成为「子目录」和「可选文档」。宿主在返回前把这一对合并：`note.children = folders.get(note.title).count`，再从目录表里删掉同名项。客户端把 `children > 0` 的文档行标成 `drill: true`、副标题追加 `· N 篇`；`onPick` 里 `action === 'drill'` 返回 `{ text: '@笔记本/路径/', continue: true }`（下钻），普通 pick 仍返回 `{ insert }`（引用）。`controller.ts` 的按键约定正是 Enter → pick、Tab → `item.drill ? drill : pick`，而 `MenuView.tsx` 的行本体 mousedown 走 settling pick、只有行尾箭头传 `'drill'`，所以点击永远是引用。
- **纯目录行**：hpath 里没有对应文档的路径（极少见）没有引用目标，`kind: 'folder'`，点击与 Tab 都只下钻。
- **浏览与搜索的分界**：空查询进树根（`?path=/`），含 `/` 的查询按层级浏览（`?path=`），落定的 `…/` 之后继续输入只过滤当前层；不含 `/` 的非空查询是标题搜索（`?q=`）。

候选由同一条宿主路由 `GET /api/siyuan-notes/notes` 提供（仅回环，token 始终留在宿主）：

- `?q=&limit=`：`SELECT id, content, box, updated, hpath FROM blocks WHERE type = 'd' [AND (content LIKE '%q%' OR hpath LIKE '%q%')] ORDER BY updated DESC LIMIT n`。
- `?path=/笔记本/目录/&q=&limit=`：取该笔记本 `box` 下 `hpath LIKE '/目录/%'` 的文档，在 JS 里按第一段聚合成目录行（带文档数），其余直接子文档作为可选行（若有同名目录行，合并成带 `children` 的文档行）；`path` 末尾的 `/` 区分「已落定的层级」与「正在输入的过滤词」。

`limit` 夹在 1–50。引用 id 有两种：文档是 `siyuan:<文档id>#<URL 编码后的标题>`，笔记本是 `siyuan:notebook:<笔记本id>#<URL 编码后的名称>`；标题内嵌使 `codec.clipboardText` 不依赖网络就能还原芯片文本（草稿校验要求 offset 处文本等于 `clipboardText`）。

- 发送时 `codec.serialize` 把引用变成指针：文档 `@思源笔记《标题》(id: …)`、笔记本 `@思源笔记本《学习》(notebook: …)`，正文不内联——模型要内容时用 `siyuan_doc_read`，要翻整本时用 `siyuan_search`，避免长笔记撑大上下文。
- `appearance` 保持省略（该枚举只有 session/file/folder），芯片因此渲染 `@` 标记且不可点击，不额外实现 `openReference`。
- 声明了 `inputTriggers` 也就意味着：宿主没有输入框触发管线时整个插件会停在该依赖上（设置页也不加载）。DSH Web 一定带这条管线。

## 注意

- 思源必须正在运行，且「设置 → 关于」里的 API 端口与 `baseUrl` 一致。
- 标题里的 `/`、`\` 会被替换成 `-`，因为思源用标题做文件名。
- `siyuan_doc_create` 会自动去掉与标题相同的第一行 H1 —— 思源里文档标题本身就是标题，不删会重复显示一次。
- `siyuan_search` 的 `mode: "sql"` 可以跑只读查询，例如 `SELECT id, content FROM blocks WHERE type = 'p' LIMIT 20`。
- 修改本插件源码后必须卸载再装一次（`plugin_manager action=remove_bundle` → `install_bundle`）才会生效；这是本地 `link:` 依赖，改文件不会热重载。
