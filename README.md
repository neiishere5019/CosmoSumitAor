# Cosmo 模拟器（cosmo-simulator）

非官方粉丝制作的 Cosmo Objekt 收藏模拟器：tripleS、ARTMS、idntt 三个团体各有独立页面，全部账号、Objekt、COMO 与玩法都是虚拟的，**不连接真实 Cosmo、不收集真实账号密码**。卡面与卡资料来自 [Objekt.top](https://objekt.top) 公开卡目录，首次使用时自动同步（约 1.8 万张）。

> Unofficial fan-made simulator. All accounts, Objekts and COMO are virtual; it never connects to the real Cosmo app. Card metadata/images come from the public Objekt.top catalog at runtime.

## 玩法

- **账号**：注册 / 登录 / 昵称快速进入（模拟账号，数据按账号隔离）；选第一个关注团体、选成员领取 Welcome Objekt，之后首次关注其他团体随机发放 Welcome
- **Collect**：收藏网格（重复卡叠摞、逐张序列号）、筛选 / 搜索 / 排序、收集度卡册、点卡翻正反面、紫色未领取框与 Receive all（只有 Reward 需要领取，Shop / Spin 直接进 Collect）
- **Shop**：无限购买不扣费；常规池可切换赛季买旧季 FCO / BTO，单人池、特别售卖、年度 Double / Event 单成员混池、ByteS 盲盒等
- **Grid / Unit Grid**：集齐编号合成 Special / Unit，可重复合成，材料卡锁定
- **Spin**：不用票，选可传送卡 → 洗牌 → 16 张卡背选 1 → 揭晓，概率按赛季明示，揭晓后可「全部查看」16 格
- **COMO / Gravity**：按官方 Class 规则分团计算（互不通用），Gravity 投票 1 COMO = 1 票
- **传送**：多选模拟传送给昵称、收件箱领取、传送记录
- **Pass / Pass+**：成员专属频道聊天；Pass+ 每月 15 号自动发放专属 Double / Event Objekt（错过月份自动补领）
- **电子卡签售**：按粉丝真实下单流程（选成员版本 / 数量 → 填应募信息 → 模拟付款 → 等中选公布），下单即得签售卡，落选照给，中选解锁模拟视频签售聊天
- **Profile / Ranking**：个人简介、收藏的 Objekt、拥有的 Objekt 成员占比、徽章、Objekt / Grid / Gravity 榜单与赛季 Premier 奖励、清除数据

## 快速开始

需要 Node.js ≥ 20。

```bash
git clone <仓库地址> cosmo-simulator
cd cosmo-simulator
npm install
npm run dev
```

打开 http://localhost:5173 ，注册或填昵称快速进入。首次登录会自动从 Objekt.top 同步卡目录（需要能访问 `objekt.top`，约十几秒），同步完成后选团体、选成员领取 Welcome 即可开始玩。

开发模式下前端在 `:5173`（Vite，热更新），后端 API 在 `:3000`，`/api` 与卡图缓存 `/blobs` 由 Vite 代理。

## 生产运行 / 部署

```bash
npm run build   # 构建前端 client/dist + 服务端 server/dist
npm start       # 单进程同时提供页面、API 与卡图缓存，默认 http://localhost:3000
```

Docker：

```bash
docker build -t cosmo-simulator .
docker run -p 3000:3000 -v cosmo-data:/app/data cosmo-simulator
```

部署到 VPS / Railway / Render / Fly.io 等平台时注意：

- **持久化数据目录**：账号、收藏与卡图缓存都在 `DATA_DIR`（默认 `./data`，内含 SQLite 数据库 `app.db` 与 `blobs/` 卡图）。平台上请挂持久卷并把 `DATA_DIR` 指向它，否则重启后数据会丢；备份就是备份这个目录。
- **端口**：用环境变量 `PORT` 指定（默认 3000），平台一般会自动注入。
- **单实例**：SQLite 本地文件存储，请只跑一个实例，不要多副本共享同一数据目录。
- 对外提供服务时建议在前面加一层 HTTPS 反向代理（Caddy / Nginx / 平台自带域名）。

## 配置（可选）

复制 `.env.example` 为 `.env` 后按需修改；不配置也能正常运行。真实环境变量优先于 `.env`。

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 服务端端口 |
| `DATA_DIR` | `./data` | 数据库与卡图缓存目录 |
| `AI_API_KEY` / `AI_BASE_URL` / `AI_MODEL` | 无 | Pass 频道与视频签售的成员聊天需要语言模型，填任意 OpenAI 兼容接口（OpenAI、DeepSeek、Moonshot、本地 Ollama 等）。不填时其他玩法不受影响，只有成员聊天回复会失败 |

## 卡目录与卡图

- 仓库里**不包含**卡目录、卡图、用户数据或任何密钥。
- 卡目录在首次登录时自动从 Objekt.top 公开接口拉取：`https://objekt.top/api/v1/collections?artist=<triples|artms|idntt>&originals=false&ids=false`，之后可在页面里手动「同步卡目录」，或在服务运行时执行 `npm run sync-catalog` 预热 / 定时刷新。
- 卡图按需下载并缓存到本地 `DATA_DIR/blobs/`（卡进入收藏时才缓存，不预下载全部 1.8 万张），页面只渲染本地缓存图。
- 成员头像与团体 Logo 是仓库内的小尺寸图片资源（来自 Objekt.top 公开艺人接口），版权归原权利方，见 LICENSE 说明。

## 数据与安全说明

- 所有数据只存在你自己部署的服务器上（本地 SQLite），没有第三方统计或上报。
- 模拟账号密码以加盐哈希保存；这毕竟是模拟器，**请勿使用你的真实 Cosmo / 其他重要账号密码**注册。
- 签售应募信息（姓名 / 联系方式 / 通话账号）只存本地数据库用于模拟订单展示，不会发送到任何平台；填写时可用昵称代替。
- 想重置：页面 Profile 里有「清除数据」；或停服后删除 `DATA_DIR` 整个目录，重启即回到全新状态（会重新同步卡目录）。

## 项目结构

```
client/src/     React 前端（App / Shop / Grid / Play(Spin) / Pass / Fansign / Ranking …）
server/src/     Node 服务端
  actions.ts    全部玩法逻辑（类型化 action，请求/响应均有 Zod 校验）
  schema.ts     Drizzle 表结构
  sdk.ts        本地 action SDK（defineAction / ctx.db / ctx.blobs / ctx.inference）
  index.ts      Express 服务：/api/<action>、/blobs 卡图、生产静态托管、迁移执行
drizzle/        SQLite 迁移（启动时自动按序应用到 DATA_DIR/app.db）
scripts/        sync-catalog.mjs 等运维脚本
```

## 常用命令

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 开发模式（前端 :5173 + 后端 :3000） |
| `npm run build` | 构建前端与服务端 |
| `npm start` | 生产运行（需先 build） |
| `npm run typecheck` | 前后端 TypeScript 类型检查 |
| `npm run sync-catalog` | 向运行中的服务触发一次卡目录同步 |

## 常见问题

- **卡目录同步失败**：检查服务器能否访问 `https://objekt.top`；同步失败时页面会给出重试按钮，目录为空时玩法不可用是正常的。
- **端口被占用**：`PORT=8080 npm start`，或开发时改 `vite.config.ts` 的代理与端口。
- **成员聊天没回复**：未配置 AI 接口，见上方配置表；配置后重启服务。
- **换机器迁移**：把 `DATA_DIR` 整个目录拷到新机器并指向它即可，账号与收藏都在里面。

## 声明

本项目为粉丝非官方模拟作品，与 MODHAUS、Cosmo: the Gate 无关。Objekt 卡面、成员照片、团体名称与 Logo 的权利归原权利方所有；源码以 MIT 协议开源（见 [LICENSE](LICENSE)），媒体资源不在授权范围内。仅供个人学习与娱乐，请勿用于商业用途或冒充官方服务。
