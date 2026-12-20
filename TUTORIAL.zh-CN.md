# 在 Windows 上使用 Common App MCP

[English README](README.md)

这个本地工具让 Codex 读取你在 Common App 本科新生申请系统里能看到的表单、各校问题、推荐信状态和已提交申请的 PDF 文本。也可以预览并保存文书、短答和选项。

## 1. 准备环境

需要 Google Chrome、Node.js 24、npm 和 Codex CLI。打开 PowerShell，逐行运行下列命令。

```powershell
node --version
npm.cmd --version
codex --version
```

第一行应显示 `v24` 开头的版本号，另外两行应各自显示版本号。缺少程序时，可从 [Node.js](https://nodejs.org/)、[Chrome](https://www.google.com/chrome/) 和 [Codex CLI](https://developers.openai.com/codex/cli/) 获取。安装后重新打开 PowerShell。

## 2. 下载、安装和登录

1. 在仓库主页点击绿色的 **Code**，选择 **Download ZIP**。解压到一个准备长期保留的目录。注册后移动目录需要重新安装。
2. 打开包含 `install.cmd` 和 `package.json` 的那层文件夹。在资源管理器地址栏输入 `powershell`，按 Enter。
3. 运行下方命令。脚本会下载依赖、编译 TypeScript、注册本地 MCP 服务并启动独立的 Chrome 窗口。

```powershell
.\install.cmd
```

4. 在刚打开的 Chrome 窗口中登录自己的 First Year 账户。只在官网输入密码和验证码。看到 Dashboard 后，等待窗口自动关闭。
5. 在 PowerShell 中运行 `codex mcp get commonapp`。正常情况下会看到 `enabled: true`、`transport: stdio` 和指向 `dist\index.js` 的路径。

**验证读取**。新开一个 Codex 对话，输入下面这句话。

> 用 commonapp_dashboard 读取我的 Common App。只告诉我有几个申请板块、几所学校，不要列出姓名、联系方式或具体答案。

能返回当前账户的数量，就可以继续使用。以后登录过期时，告诉 Codex「调用 commonapp_login，我来登录」，或在安装目录双击 `login.cmd`。

## 3. 按需读取

### 核对活动

> 找到 Activities and experiences，按活动顺序列出职位、每周小时数和每年周数。读取所有分页，保留空值，并注明来自哪个页面。

### 只查一所学校

> 在 Dashboard 找到我指定的学校，读取这所学校的申请问题、写作要求、推荐信状态和截止日期。分开列出已填、未填和页面未显示的项目。只列题目和状态，不输出文书正文。

将“我指定的学校”换成 Dashboard 上的校名。学校页面的 `links` 提供子页路径，`navigation` 提供侧栏完成度，`fields` 提供问题和答案，`text` 适合查看说明及状态。

### 核对提交版本

> 读取某所学校已提交的主申请 PDF，搜索 robotics，给出命中的页码和上下文。再读取当前活动表单，对比两处描述的差异。

主申请对应 `kind="application"`，补充文书对应 `kind="writing"`。有些学校将写作问题合并在主申请里。PDF 页码从 1 开始，纯图片页没有可搜索的文字。

## 4. 全量扫描和检索

可以直接把这段话发给 Codex。

> 调用 commonapp_fetch_all 扫描所有申请和可用的提交版 PDF。每隔约 10 秒检查 commonapp_status，等扫描结束后列出成功页数、PDF 数量和失败路径。先不要输出申请正文。

如果要自己调工具，按下表顺序执行。每行右侧都是独立的 JSON 参数。

| 步骤 | 工具 | 参数 |
| --- | --- | --- |
| 启动一次扫描 | `commonapp_fetch_all` | `{"scope":"all","include_pdfs":true}` |
| 检查进度 | `commonapp_status` | `{}` |
| 查看已读取的页面 | `commonapp_list` | `{"limit":20}` |
| 列出失败路径 | `commonapp_list` | `{"failed":true}` |
| 在提交版 PDF 里搜索 | `commonapp_search` | `{"query":"robotics","source":"pdf"}` |
| 读取全部缓存的首段 | `commonapp_read_all` | `{"offset":0}` |
| 结束并清空缓存 | `commonapp_stop` | `{"clear":true}` |

- `scope` 可选 `common`（通用申请）、`colleges`（各校申请）、`documents`（提交材料）、`index`（页面入口）和 `all`（所有支持的板块）。只查一所学校时传入 Dashboard 返回的数字 `college_id`。
- `scan.state` 为 `running` 时可以查看已缓存的页面。到达 `done`、`partial`、`failed` 或 `cancelled` 时扫描结束。遇到失败项，检查登录状态，再用 `commonapp_fetch` 和 `refresh: true` 重读对应路径。
- 只启动一次扫描。再次启动会替换之前的缓存。搜索范围是当前进程已经读到的内容。
- 如有 `next_offset`，将其原值作为下一次的 `offset`，直到返回空值。列表结果合并 `items`，分段 JSON 按顺序拼接 `fragment` 后再解析。

## 5. 修改草稿

可以直接告诉 Codex 要改哪一题。

> 找到我指定学校的补充文书，把我给你的正文按原段落填入。先给我看预览，等我确认后再保存并重新读取核对。

> 把这道多选题改为只勾选 Arts 和 Music，先列出会新增和取消的选项。

1. 用 `commonapp_fetch` 找到完整题目页路径。调用 `commonapp_draft_fields`，查看题目、`field_id` 和当前答案 `value`。要查看下拉选项，再传入同一路径和该题的 `field_id`。
2. 调用 `commonapp_write_draft`，把原答案原样放入 `expected`。文书用纯文本，换行用 `\n`，替换全文会覆盖原有的加粗、斜体等格式。单选和下拉框用完整选项文字，多选用包含全部目标选项的数组。
3. 默认只预览。核对无误后，用相同参数加上 `"confirm":true` 保存。工具会核对原答案，通过页面的 Continue 保存，并在新页面回读。返回 `verified` 表示回读一致，`unchanged` 表示原答案已经匹配。若提示保存未验证，先重新读取当前答案。

以下参数用于预览，请替换示例路径、字段 ID 和答案。

```json
{
  "path": "/common/7/9001",
  "field_id": "0123456789abcdef01234567",
  "expected": ["Arts"],
  "value": ["Arts", "Music"]
}
```

每次保存一道题。改变选项后，关联题目可能发生变化，请重新核对本页。工具仅列出能唯一定位并支持编辑的可见题目。尝试保存时会清空扫描缓存。

## 6. 故障排查

| 遇到的情况 | 处理方法 |
| --- | --- |
| 终端提示找不到 `install.cmd` | 运行 `Get-ChildItem`，确认当前目录直接包含 `install.cmd`，并检查是否已解压 |
| 已注册但新对话找不到工具 | 运行 `codex mcp get commonapp`，核对路径。目录移动后，在新目录重新运行安装脚本并重启客户端 |
| Chrome profile busy | 等当前扫描结束，关闭独立登录窗口，确保没有另一个会话占用此配置 |
| 题目页只显示 Review Responses | 改用 `commonapp_pdf` 读取已提交版本 |
| 搜索结果为空 | 检查扫描范围、失败路径及 `pages_searched`。需要时查看对应 PDF 的原页 |
| 本人在网页上修改了内容 | 等网页保存后，给单页读取传入 `refresh: true` 或重新扫描 |

## 7. 隐私与卸载

服务使用独立 Chrome 配置，登录状态保存在 `%LOCALAPPDATA%\CommonAppMCP\Chrome`。读取期间会拦截写入请求。确认保存时仅放行一次与目标题目匹配的草稿写入请求。工具不提供邀请推荐人、付款或正式提交申请的功能。

提取结果缓存在本机服务内存里。工具返回给客户端的内容可能进入聊天记录，并传给客户端使用的模型服务。查询时尽量缩小范围。清空缓存不会删除已进入对话的数据。报告故障时只分享已去除个人信息的错误摘要，避免上传账号资料、浏览器配置、完整链接、日志、截图和申请文件。

扫描范围不包括保密推荐信正文、未展示的条件题、付款收据、原始上传附件及第三方门户。网站改版可能影响读取。

运行 `codex mcp remove commonapp` 可取消注册。若还要清除本机登录状态，先退出服务和独立 Chrome 窗口，再删除上面列出的专用 Chrome 目录。
