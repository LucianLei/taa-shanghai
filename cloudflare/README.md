# TAA Cloudflare 工作区

Worker 使用同一仓库的 `docs/` 作为前端，并通过同源接口访问 D1。Worker 比较 GitHub Raw、GitHub Pages 和部署快照，索引按 attempted、月度文件按最新 checked 选取有效版本。响应头 X-Archive-Source 标明来源。浏览器也会直接比较两个公开源，仅请求公开文件，不附带工作区身份信息。团队成员可共同读取和编辑团队记录，个人记录按成员编号隔离。此前保存的 JSON 备份可由用户选择导入个人或团队区。

## 部署

复制 `wrangler.example.jsonc` 为本地的 `wrangler.jsonc`，填入实际 D1 数据库 ID。运行 `wrangler d1 migrations apply taa-shanghai-workspace --remote`，再运行 `wrangler deploy`。这两个命令需从此目录运行。部署命名固定使用独立 Worker 和子域名。

## 成员

首次部署通过受信任的 Cloudflare 管理工具写入管理员记录。为每位成员使用随机生成的 32 字节邀请值，D1 的 `members.invite_hash` 只保存该值的 SHA-256 十六进制摘要。单独把 `https://taa.lucianlei.uk/#join=<邀请值>` 分享给对应人员。邀请值和实际姓名勿提交到 Git。管理员登录后可在「成员名单」添加同事、生成新链接和停用成员。生成新链接或停用后，该成员的旧登录会话立即失效。
