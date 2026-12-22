# 绿叶物流 · 活动管理平台

面向车队（ETS2 / TruckersMP）的活动管理平台：记录活动、发布公告、推送 QQ 群通知、审核账号，并提供存档接档器与「初恋车队」子平台。服务端只使用 Node.js 内置模块，没有第三方运行时依赖。

> [!IMPORTANT]
> 线上运行数据不在本仓库中。`config.json` 与 `data/` 已被 `.gitignore` 忽略，里面有真实口令、账号、QQ 号、成员资料、活动图片、玩家存档、SQLite 数据库及备份。不要用 `git add -f` 强制添加它们，也不要把这些文件拖进 GitHub 网页上传。

## 功能

- 活动管理：新增/编辑/删除、回收站、批量完成、日历与最近登记、活动图片与活动日志
- 公告与通知：公告模板、公告图片、QQ 机器人群通知与发送记录
- 账号与权限：主管理/管理/只读角色、注册与审核、找回密码、QQ 号校验
- 数据与运维：SQLite 或 JSON 存储、每日数据库备份、备份下载/恢复、审计日志
- 存档接档器：存档上传/下载、接档器密钥校验
- 初恋车队子平台：独立账号、注册申请、审核与存档
- 车队信息：TruckersMP / HMP 在线状态、TMP 活动与地图查询

## 环境要求

- Node.js 18 及以上（`package.json` 的 `engines` 要求）。
- Node.js 22.5 及以上会自动启用内置 SQLite（`data/greenleaf.db`）；更低版本自动回退到 `data/activities.json` 等 JSON 文件。
- 推荐 Node.js 22.5+；本仓库的干净副本已用 Node.js 24.22.3 验证可启动。

## 快速开始

1. 安装 [Node.js](https://nodejs.org/)（LTS 版本即可）。
2. 在项目根目录创建本地配置：

   ```powershell
   copy config.example.json config.json
   ```

   macOS / Linux 使用 `cp config.example.json config.json`。

3. 编辑 `config.json`：
   - 把 `users` 里三个示例账号改成自己的**强密码**；不需要的账号可以删掉（至少保留一个 `owner`）。
   - 设置 `chuxinOwnerPassword`（初恋车队主管理密码）和 `saveLoaderKey`（接档器密钥）。
4. 启动：

   ```powershell
   node server.mjs
   # 或
   npm start
   ```

   无需 `npm install`：本项目没有第三方依赖。
5. 打开 <http://127.0.0.1:8787>，用 `config.json` 里配置的账号登录。

首次启动会在根目录自动创建 `data/`。`password` 明文只用于首次写入，服务启动后会自动替换为 `passwordHash` 并写回 `config.json`；之后重置某个账号的密码时，删除对应账号的 `passwordHash` 并重新填写 `password`，再重启服务即可。也可以用 `node hash.mjs 新密码` 生成哈希。

## 配置项

| 配置项 | 说明 |
| --- | --- |
| `port` / `host` | 监听端口与地址，默认 `8787` / `0.0.0.0`；环境变量 `PORT` / `HOST` 优先。 |
| `openBrowser` | 启动后是否自动打开浏览器；默认 `true`，服务器上建议 `false`（或设置环境变量 `NO_OPEN=1`）。 |
| `sessionMinutes` | 登录会话时长（分钟）。 |
| `users` | 登录账号：`username`、`password` 或 `passwordHash`、`role`（`owner` 主管理 / `manager` 管理 / `viewer` 只读）及可选 `displayName`。 |
| `publicUrl` | 对外访问地址，用于分享链接与 QQ 通知中的链接；未设置时默认 `https://www.cnxtteam.top`。也兼容 `siteUrl` 和环境变量 `PUBLIC_URL`。 |
| `saveLoaderKey` | 存档接档器的调用密钥。未设置时会使用源码里的公开默认值，**上线前必须改成只有自己知道的强随机值**，并同步更新接档器客户端。 |
| `chuxinOwnerUsername` / `chuxinOwnerPassword` / `chuxinOwnerDisplayName` | 初恋车队子平台的主管理账号。未设置时回退到源码中的默认账号和口令，**上线前必须设置强密码**。 |
| `qqBot` | 可选的 QQ 群通知机器人（OneBot 协议 HTTP 接口）：`enabled`、`apiUrl`、`token`、`groupIds`、`sendTimes` 等。`token` 属于机密。 |
| `tmpVtcId` / `tmpVtcName` / `companyVtcName` | 可选的 TruckersMP 车队名称/ID 等地图相关配置。 |

站点底部文字、联系方式和友情链接保存在运行时生成的 `data/site.json` 中，结构可以参考 `site.example.json`。这些文件同样不进入版本库。

## 目录结构

```text
greenleaf-activity/
├─ server.mjs            # HTTP 服务与全部接口
├─ db.mjs                # SQLite 封装（自动回退 JSON）
├─ password.mjs          # scrypt 密码哈希与校验
├─ hash.mjs              # 命令行生成密码哈希
├─ backup.mjs            # 备份 data/ 到 备份/（同样已被忽略）
├─ changelog.json        # 更新日志
├─ config.example.json   # 配置模板（可提交）
├─ site.example.json     # 站点信息示例
├─ public/               # 前端静态页面、脚本、样式与图片素材
└─ data/                 # 运行时生成的生产数据（不提交，git 忽略）
```

`public/downloads/LvYeSaveLoaderSetup.exe` 是未签名的接档器安装包，默认不纳入版本库。接档器下载按钮指向该路径；需要提供下载时，把你自行构建的可执行文件放到本地 `public/downloads/`，或把它作为 GitHub Release 附件发布。

## 数据与备份

- 需要备份的只有两样：根目录的 `config.json` 和整个 `data/`。
- 运行 `node backup.mjs` 会把 `data/` 复制到 `备份/活动数据_<时间>/`（同时生成一致的 SQLite 快照），该目录已被 `.gitignore` 排除。
- 备份文件、数据库、存档压缩包、上传图片含有真实用户数据，请只存到私有网盘/加密磁盘，不要提交到 Git、网盘公开链接或 Issue 附件里。
- 如果密钥、`config.json` 或 `data/` 曾被提交或发到公开渠道：仅删除文件不够，应立即更换对应口令、QQ 机器人令牌和接档器密钥，并清理 Git 历史。

## 部署提示

- 服务本身只提供 HTTP；公网部署请放在 Caddy / Nginx 等 HTTPS 反向代理后面，并把 `host` 设为 `127.0.0.1`。环境变量：`PORT`、`HOST`、`NO_OPEN=1`、`PUBLIC_URL`。
- 用 systemd、pm2 或 Windows 服务等守护进程让它常驻，不要依赖开着的终端窗口。
- 上线前检查：所有示例/默认口令都已替换；`saveLoaderKey` 已改；`qqBot.token` 只保存在服务器本地；`data/` 有私有备份。
- 源码中仍有几处需要留意的默认值：初恋车队主管理口令默认 `chuxin123`、接档器密钥默认值写死在 `server.mjs`、管理员重置用户密码时使用固定初始值 `123456`。仓库公开后这些默认值人人可见，请勿在未修改的情况下对公网开放。

## 许可证与第三方素材

- 本项目尚未附带 `LICENSE`。未添加许可证时默认保留所有权利；如果要公开并允许其他人复用代码，请先选择并添加合适的开源许可证。
- `public/jszip.min.js` 为 JSZip v3.10.1，遵循其文件头中的许可证声明。
- 公开发布前请确认仓库内的品牌 Logo、背景图片、地图数据和任何安装包均由你方拥有或有权分发。
