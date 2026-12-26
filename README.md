# 绿叶物流 · 活动管理平台

面向车队（ETS2 / TruckersMP）的活动管理平台：记录活动、发布公告、推送 QQ 群通知、审核账号，并提供存档接档器平台。服务端只使用 Node.js 内置模块，没有第三方运行时依赖。

## 功能

- 活动管理：新增/编辑/删除、回收站、批量完成、日历与最近登记、活动图片与活动日志
- 公告与通知：公告模板、公告图片、QQ 机器人群通知与发送记录
- 账号与权限：主管理/管理/只读角色、注册与审核、找回密码、QQ 号校验
- 数据与运维：SQLite 或 JSON 存储、每日数据库备份、备份下载/恢复、审计日志
- 存档接档器：存档上传/下载、接档器密钥校验
- 车队信息：TruckersMP / HMP 在线状态、TMP 活动及在线状态与地图查询
- 绿叶物流专属图床：主站右侧悬浮入口进入独立图床页面，支持拖拽/点击/粘贴上传、缩略图、图片库搜索、排序、只看我的、分页加载、大图预览、批量选择与批量删除，以及 URL / HTML / BBCode / Markdown / Markdown with link / Thumbnail url / Delete url 一键导出与“复制全部”

## 环境要求

- Node.js 18 及以上（`package.json` 的 `engines` 要求）。
- Node.js 22.5 及以上会自动启用内置 SQLite（`data/greenleaf.db`）；更低版本自动回退到 `data/activities.json` 等 JSON 文件。
- 推荐 Node.js 22.5+；本仓库的干净副本已用 Node.js 24.22.3 验证可启动。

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

## 图床说明

- 页面入口：`/image-host.html`（主站右侧靠边悬浮的「图床」按钮，原顶栏按钮布局保持不变）；`public/image-host.html`、`public/image-host.css`、`public/image-host.js` 为图床页面文件。
- 上传/删除/图片库管理需要登录；只读账号仅可浏览和复制链接。公开图片直链 `/gallery/<文件名>`、缩略图 `/gallery/thumb/<文件名>` 和删除确认页 `/gallery/delete/<token>` 不要求登录，适合在公告、论坛和 QQ 群中分享。
- 原图与缩略图保存在 `data/gallery/`，元数据保存在 `data/gallery.json`（都在被 Git 忽略的 `data/` 目录中，请照常备份 `data/`）。
- 单张原图上限 16MB，支持 JPG / PNG / WebP / GIF；删除链接带随机 token，打开后需再次确认才会删除。

## 许可证与第三方素材

- 本项目尚未附带 `LICENSE`。未添加许可证时默认保留所有权利；如果要公开并允许其他人复用代码，请先选择并添加合适的开源许可证。
- `public/jszip.min.js` 为 JSZip v3.10.1，遵循其文件头中的许可证声明。
- 公开发布前请确认仓库内的品牌 Logo、背景图片、地图数据和任何安装包均由你方拥有或有权分发。
