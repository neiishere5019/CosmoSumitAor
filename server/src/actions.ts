// Cosmo 模拟器 — 全部为虚拟玩法。卡面与卡资料来自 Objekt.top 公开卡目录
// (https://objekt.top/api/v1/collections)，卡图在入藏时缓存进应用 blob 存储。
// 不涉及任何真实 Cosmo 账号、登录或资产；模拟账号密码只存加盐哈希。
//
// COMO 按 Cosmo 官方 Class 规则、按团体分别计算（互不通用），只用于对应团体
// Gravity（1 COMO = 1 票）：Welcome 1、First 1、Basic 1、Double 2、Event 2、
// Motion 3、Unit 4、Zero 0（铸造时一次性发放）；Special 每月 1、Premier 每月 2
//（从铸造当天起每月同日给当前持有者）。Shop 可无限购买、不扣 Points；Spin 不需要票数。

import { defineAction, z, type ActionsModule, type Ctx } from "./sdk";
import { and, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import * as schema from "./schema";

const ARTISTS = ["triples", "artms", "idntt"] as const;
const NON_TRANSFERABLE = new Set(["Welcome", "Zero"]);
/**
 * 官方公告明确说不可传送的活动卡（slug 列表）。
 * 规则：Event（女团 Class / idntt Type）默认全部可传送，只有参加活动且
 * 官方公告明确标注该卡不能传送的，才加入此列表标为不可传送。
 * 目前目录里没有已确认的此类卡，列表为空；确认后往这里加 slug 即可。
 */
const OFFICIALLY_NON_TRANSFERABLE_SLUGS = new Set<string>([]);
/** 不可传送判定：Welcome / Zero 不可传送；Event 默认可传送，官方公告明确不可传送的活动卡除外。 */
const isNonTransferable = (row: { artist: string; class: string; slug?: string }) =>
  NON_TRANSFERABLE.has(row.class)
  || (row.slug !== undefined && OFFICIALLY_NON_TRANSFERABLE_SLUGS.has(row.slug));
const GRID_NOS = ["101Z", "102Z", "103Z", "104Z", "105Z", "106Z", "107Z", "108Z"];
/** Shop 所有池子的购买数量档位（按 Cosmo 网页版）：Purchase N item(s)，
 * 不再有单抽/五连/十连，也不用 1–100 下拉。无限购买、不扣费。 */
const SHOP_QUANTITIES = [1, 4, 8, 15, 25, 40];

// 仅用于收藏「按稀有度」排序，不再用于抽卡/Spin 概率
const CLASS_WEIGHTS: Record<string, number> = {
  First: 50, Basic: 50, Double: 32, Special: 12, Motion: 3,
  Premier: 1.5, Unit: 1.5, Welcome: 0.5, Event: 0.5, Zero: 0.2,
};
// 官方 Class / COMO 规则：once = 铸造时一次性，monthly = 每月发放
const COMO_RULES: Record<string, { once: number; monthly: number }> = {
  Welcome: { once: 1, monthly: 0 },
  First: { once: 1, monthly: 0 },
  Basic: { once: 1, monthly: 0 },
  Double: { once: 2, monthly: 0 },
  Event: { once: 2, monthly: 0 },
  Motion: { once: 3, monthly: 0 },
  Unit: { once: 4, monthly: 0 },
  Zero: { once: 0, monthly: 0 },
  Special: { once: 0, monthly: 1 },
  Premier: { once: 0, monthly: 2 },
};
const comoRule = (cls: string) => COMO_RULES[cls] ?? { once: 0, monthly: 0 };

type Db = ReturnType<Ctx["db"]>;
type CatalogRow = typeof schema.catalog.$inferSelect;
type AccountRow = typeof schema.account.$inferSelect;

/**
 * Shop 里的 Double / Event 只包含官方公开在 Cosmo Shop 售卖的线上 Objekt。
 * Objekt.top 目录以 onOffline 区分线上/线下，编号后缀与之对应：
 * 线上为 Z，线下活动为 A（个别为 U）；目录未存 onOffline，故以 Z 编号判定。
 */
function isOfficialCosmoShopObjekt(row: CatalogRow): boolean {
  // Pass+ 自制团体标志卡不是官方售卖卡，任何 Shop 池都不出现
  if (row.slug.startsWith("passplus-logo-")) return false;
  // Premier Class 与 Unit Objekt 都不会被售卖：任何 Shop 售卖池都不能
  // 直接买到 Premier / Unit（Unit 只能 Unit Grid 合成，男团 Spin UTO 保留）
  if (row.class === "Premier" || row.class === "Unit") return false;
  if (row.class !== "Double" && row.class !== "Event") return true;
  return row.collectionNo.endsWith("Z");
}

const tokenField = z.string().max(200).optional();
/**
 * 头像裁剪参数：方形裁剪框在原图中的位置（均为比例）。
 * x/sw 相对原图宽，y/sh 相对原图高。只存参数、不在浏览器里裁图上传，
 * 显示时按原图宽高比等比缩放（只定宽度、高度自动），不拉伸变形。
 */
const avatarCropField = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  sw: z.number().gt(0).max(1),
  sh: z.number().gt(0).max(1),
});
type AvatarCrop = z.infer<typeof avatarCropField>;
function parseAvatarCrop(raw: string | null): AvatarCrop | null {
  if (!raw) return null;
  try {
    const parsed = avatarCropField.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * 用户头像按团体独立保存（artist_avatars 一团一行），在一个团换头像
 * 不影响其他团，取消旧版全团体同步。account 表上的 avatar_* 只剩
 * 迁移来源用途：某账号还没有任何按团头像行、但旧共用头像还在时，
 * 把它复制成三份独立副本（之后各改各的），并清掉旧字段防复活。
 */
type ArtistAvatarRow = typeof schema.artistAvatars.$inferSelect;
async function ensureArtistAvatars(db: Db, acct: AccountRow): Promise<ArtistAvatarRow[]> {
  const rows = await db.select().from(schema.artistAvatars)
    .where(eq(schema.artistAvatars.accountId, acct.id));
  if (rows.length > 0) return rows;
  if (!acct.avatarBlobKey && !acct.avatarSlug && !acct.avatarCrop) return rows;
  const seeded = ARTISTS.map((artist) => ({
    accountId: acct.id, artist, avatarColor: acct.avatarColor,
    avatarBlobKey: acct.avatarBlobKey, avatarSlug: acct.avatarSlug,
    avatarCrop: acct.avatarCrop,
  }));
  await db.insert(schema.artistAvatars).values(seeded).onConflictDoNothing();
  await db.update(schema.account)
    .set({ avatarBlobKey: null, avatarSlug: null, avatarCrop: null })
    .where(eq(schema.account.id, acct.id));
  return db.select().from(schema.artistAvatars)
    .where(eq(schema.artistAvatars.accountId, acct.id));
}

async function upsertArtistAvatar(
  db: Db, acct: AccountRow, artist: string,
  patch: Partial<Pick<ArtistAvatarRow, "avatarColor" | "avatarBlobKey" | "avatarSlug" | "avatarCrop">>,
) {
  await ensureArtistAvatars(db, acct);
  await db.insert(schema.artistAvatars).values({
    accountId: acct.id, artist, avatarColor: acct.avatarColor,
    avatarBlobKey: null, avatarSlug: null, avatarCrop: null, ...patch,
  }).onConflictDoUpdate({
    target: [schema.artistAvatars.accountId, schema.artistAvatars.artist],
    set: patch,
  });
}

async function artistAvatarRow(
  db: Db, acct: AccountRow, artist: string,
): Promise<ArtistAvatarRow | null> {
  const rows = await ensureArtistAvatars(db, acct);
  return rows.find((r) => r.artist === artist) ?? null;
}

/** 某团头像的显示地址：有裁剪参数用所选 Objekt 卡面原图，旧裁剪图 blob 兜底 */
async function resolveAvatarUrl(
  ctx: Ctx, row: ArtistAvatarRow | null,
): Promise<string | null> {
  if (!row) return null;
  let url: string | null = null;
  if (parseAvatarCrop(row.avatarCrop) && row.avatarSlug) {
    url = (await thumbUrlMap(ctx, [row.avatarSlug])).get(row.avatarSlug) ?? null;
  }
  if (!url && row.avatarBlobKey) url = await ctx.blobs.getUrl(row.avatarBlobKey);
  if (!url && row.avatarSlug) {
    url = (await thumbUrlMap(ctx, [row.avatarSlug])).get(row.avatarSlug) ?? null;
  }
  return url;
}
const cardSummary = z.object({
  slug: z.string(),
  collectionId: z.string(),
  season: z.string(),
  member: z.string(),
  artist: z.string(),
  collectionNo: z.string(),
  class: z.string(),
  bgColor: z.string(),
  textColor: z.string(),
  thumbUrl: z.string().nullable(),
  transferable: z.boolean(),
  comoOnce: z.number(),
  comoMonthly: z.number(),
});

/** Ranking 榜单一行（并列合并）与整榜（TOP10 + 上下名 + 总人数） */
const rankRowField = z.object({
  rank: z.number(), nickname: z.string(), others: z.number(),
  value: z.number(), isMe: z.boolean(), avatarColor: z.string(),
  avatarUrl: z.string().nullable(),
  // 头像跟随该账号当前团体 Profile 头像：Objekt 卡面 + 裁剪缩放一并下发，
  // 榜单与 Profile 用同一套参数渲染，换头像后榜单立即变换
  avatarSlug: z.string().nullable(),
  avatarCrop: avatarCropField.nullable(),
});
const rankBoardField = z.object({
  member: z.string().nullable(), rank: z.number().nullable(),
  value: z.number(), rows: z.array(rankRowField), total: z.number(),
  above: rankRowField.nullable(), below: rankRowField.nullable(),
});

/** Unit Grid 候选 Special 叠摞：同 slug 合并，逐张序列号与可用状态 */
const specialStack = z.object({
  card: cardSummary,
  count: z.number(),
  usableCount: z.number(),
  copies: z.array(z.object({
    ownedId: z.number(), serial: z.string(),
    claimed: z.boolean(), locked: z.boolean(), isNew: z.boolean(),
  })),
});

function summarize(row: CatalogRow, thumbUrl: string | null) {
  const rule = comoRule(row.class);
  return {
    slug: row.slug,
    collectionId: row.collectionId,
    season: row.season,
    member: row.member,
    artist: row.artist,
    collectionNo: row.collectionNo,
    class: row.class,
    bgColor: row.bgColor,
    textColor: row.textColor,
    thumbUrl,
    transferable: !isNonTransferable(row),
    comoOnce: rule.once,
    comoMonthly: rule.monthly,
  };
}

function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function hashPassword(salt: string, password: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${password}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function getMeta(db: Db, key: string): Promise<string | null> {
  const rows = await db.select().from(schema.meta).where(eq(schema.meta.key, key));
  return rows[0]?.value ?? null;
}
async function setMeta(db: Db, key: string, value: string) {
  await db.insert(schema.meta).values({ key, value })
    .onConflictDoUpdate({ target: schema.meta.key, set: { value } });
}

// ---- 账号与会话（模拟账号，不是真实 Cosmo 登录） ----
async function createSession(ctx: Ctx, accountId: number): Promise<string> {
  const db = ctx.db<typeof schema>();
  const token = randomHex(32);
  await db.insert(schema.sessions).values({ token, accountId, createdAt: Date.now() });
  return token;
}

async function accountByToken(ctx: Ctx, token: string | undefined): Promise<AccountRow | null> {
  if (!token) return null;
  const db = ctx.db<typeof schema>();
  const sess = (await db.select().from(schema.sessions)
    .where(eq(schema.sessions.token, token)))[0];
  if (!sess) return null;
  return (await db.select().from(schema.account)
    .where(eq(schema.account.id, sess.accountId)))[0] ?? null;
}

async function requireAccount(ctx: Ctx, token: string | undefined): Promise<AccountRow> {
  const acct = await accountByToken(ctx, token);
  if (!acct) throw new Error("请先登录模拟账号");
  return acct;
}

/** 旧版单账号（id=1、未设用户名）首次注册/快速进入时被接管，保留已有收藏与进度。 */
async function legacyAccount(db: Db): Promise<AccountRow | null> {
  const row = (await db.select().from(schema.account)
    .where(eq(schema.account.id, 1)))[0];
  if (row && !row.username && row.isGuest === 0) return row;
  return null;
}

async function newAccount(
  ctx: Ctx,
  fields: { nickname: string; username: string | null; passwordHash: string | null; salt: string | null; isGuest: number },
): Promise<AccountRow> {
  const db = ctx.db<typeof schema>();
  const now = Date.now();
  const [created] = await db.insert(schema.account).values({
    nickname: fields.nickname, avatarColor: "#8B3DFF", avatarBlobKey: null, avatarSlug: null,
    como: 0, points: 0, spinTickets: 0,
    lastGiftAt: now, createdAt: now,
    username: fields.username, passwordHash: fields.passwordHash, salt: fields.salt,
    isGuest: fields.isGuest, lastArtist: null, comoMigrated: 1,
  }).returning();
  if (!created) throw new Error("账号创建失败");
  return created;
}

// ---- COMO 钱包 ----
async function comoBalance(db: Db, accountId: number, artist: string): Promise<number> {
  const row = (await db.select().from(schema.comoBalances)
    .where(and(eq(schema.comoBalances.accountId, accountId),
      eq(schema.comoBalances.artist, artist))))[0];
  return row?.balance ?? 0;
}

async function addArtistComo(
  ctx: Ctx, accountId: number, artist: string, delta: number, reason: string,
  at: number = Date.now(),
) {
  if (delta === 0) return;
  const db = ctx.db<typeof schema>();
  const current = await comoBalance(db, accountId, artist);
  await db.insert(schema.comoBalances)
    .values({ accountId, artist, balance: current + delta })
    .onConflictDoUpdate({
      target: [schema.comoBalances.accountId, schema.comoBalances.artist],
      set: { balance: current + delta },
    });
  await db.insert(schema.comoLedger).values({
    accountId, artist, delta, reason, createdAt: at,
  });
}

/** 铸造当天起每月同日（月末自动收至当月最后一天） */
function addMonths(ms: number, months: number): number {
  const d = new Date(ms);
  const day = d.getDate();
  const target = new Date(d.getFullYear(), d.getMonth() + months, 1,
    d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds());
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(day, lastDay));
  return target.getTime();
}

/** Special/Premier 到期月度 COMO：给当前持有者，碎卡/传送后自然停止。 */
async function processMonthlyComo(ctx: Ctx, accountId: number) {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.owned)
    .where(eq(schema.owned.accountId, accountId));
  const catMap = await catalogBySlugs(db, rows.map((r) => r.slug));
  const now = Date.now();
  for (const r of rows) {
    const c = catMap.get(r.slug);
    if (!c) continue;
    const monthly = comoRule(c.class).monthly;
    if (!monthly) continue;
    let granted = Math.max(1, r.comoMonthsGranted);
    let due = addMonths(r.obtainedAt, granted);
    let changed = false;
    while (due <= now) {
      await addArtistComo(ctx, accountId, c.artist, monthly,
        `${c.class} 月度 COMO · ${c.collectionId}`, due);
      granted += 1;
      changed = true;
      due = addMonths(r.obtainedAt, granted);
    }
    if (changed || granted !== r.comoMonthsGranted) {
      await db.update(schema.owned).set({ comoMonthsGranted: granted })
        .where(eq(schema.owned.id, r.id));
    }
  }
}

/**
 * 旧账号迁移：移除旧初始 1,000 COMO 与旧账单，按保留下来的自获卡铸造记录
 * （仍持有 / 已传送 / 已 Spin 的卡）与已投 Gravity 重新计算各团体 COMO。
 */
async function ensureComoMigration(ctx: Ctx, acct: AccountRow) {
  if (acct.comoMigrated === 1) return;
  const db = ctx.db<typeof schema>();
  const accountId = acct.id;
  await db.delete(schema.comoLedger).where(eq(schema.comoLedger.accountId, accountId));
  await db.delete(schema.comoBalances).where(eq(schema.comoBalances.accountId, accountId));

  const now = Date.now();
  const ownedRows = await db.select().from(schema.owned)
    .where(eq(schema.owned.accountId, accountId));
  const outTransfers = await db.select().from(schema.transfers)
    .where(and(eq(schema.transfers.accountId, accountId),
      eq(schema.transfers.direction, "out")));
  const spinRows = await db.select().from(schema.spinHistory)
    .where(eq(schema.spinHistory.accountId, accountId));
  const catMap = await catalogBySlugs(db, [
    ...ownedRows.map((r) => r.slug),
    ...outTransfers.map((r) => r.slug),
    ...spinRows.map((r) => r.slugIn),
  ]);

  // 仍持有的卡：按铸造日（获得日）全额重算，月度卡补齐到今天的期数
  for (const r of ownedRows) {
    const c = catMap.get(r.slug);
    if (!c) continue;
    const rule = comoRule(c.class);
    if (rule.once > 0) {
      await addArtistComo(ctx, accountId, c.artist, rule.once,
        `铸造 COMO · ${c.collectionId}（迁移重算）`, r.obtainedAt);
    }
    let months = 0;
    if (rule.monthly > 0) {
      let k = 0;
      while (addMonths(r.obtainedAt, k) <= now) {
        await addArtistComo(ctx, accountId, c.artist, rule.monthly,
          `${c.class} 月度 COMO · ${c.collectionId}（迁移重算）`,
          addMonths(r.obtainedAt, k));
        k += 1;
      }
      months = Math.max(1, k);
    }
    await db.update(schema.owned)
      .set({ comoGranted: 1, comoMonthsGranted: months })
      .where(eq(schema.owned.id, r.id));
  }
  // 已传送 / 已 Spin 的卡：发送者保留已获得的一次性 COMO（铸造日未知，按事件日记）
  for (const t of outTransfers) {
    const c = catMap.get(t.slug);
    if (!c) continue;
    const rule = comoRule(c.class);
    const amount = rule.once + rule.monthly;
    if (amount > 0) {
      await addArtistComo(ctx, accountId, c.artist, amount,
        `铸造 COMO · ${c.collectionId}（已传送，迁移重算）`, t.createdAt);
    }
  }
  for (const s of spinRows) {
    const c = catMap.get(s.slugIn);
    if (!c) continue;
    const rule = comoRule(c.class);
    const amount = rule.once + rule.monthly;
    if (amount > 0) {
      await addArtistComo(ctx, accountId, c.artist, amount,
        `铸造 COMO · ${c.collectionId}（已 Spin，迁移重算）`, s.createdAt);
    }
  }
  // 已投 Gravity 按团体扣除
  const votes = await db.select().from(schema.gravityVotes)
    .where(eq(schema.gravityVotes.accountId, accountId));
  const polls = await db.select().from(schema.gravityPolls);
  const pollArtist = new Map(polls.map((p) => [p.id, p.artist]));
  for (const v of votes) {
    const artist = pollArtist.get(v.pollId);
    if (!artist) continue;
    await addArtistComo(ctx, accountId, artist, -v.como,
      "Gravity 模拟投票（迁移重算）", v.createdAt);
  }
  // 余额不为负：旧规则下多投的部分做迁移调整
  for (const artist of ARTISTS) {
    const bal = await comoBalance(db, accountId, artist);
    if (bal < 0) {
      await addArtistComo(ctx, accountId, artist, -bal,
        "迁移调整（旧规则多投部分不倒扣）", now);
    }
  }
  // 已完成 Grid 的参与卡锁定为不可传送
  const claims = await db.select().from(schema.gridClaims)
    .where(eq(schema.gridClaims.accountId, accountId));
  for (const claim of claims) {
    await lockGridCards(ctx, accountId, claim.artist, claim.member, claim.season);
  }
  await db.update(schema.account).set({ como: 0, comoMigrated: 1 })
    .where(eq(schema.account.id, accountId));
}

/** Grid 完成/合成后，参与的卡锁定为不可传送（也不可 Spin） */
async function lockOwnedCards(ctx: Ctx, ownedIds: number[]): Promise<number> {
  const db = ctx.db<typeof schema>();
  for (const id of ownedIds) {
    await db.update(schema.owned).set({ gridLocked: 1 })
      .where(eq(schema.owned.id, id));
  }
  return ownedIds.length;
}

async function lockGridCards(
  ctx: Ctx, accountId: number, artist: string, member: string, season: string,
): Promise<number> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.owned)
    .where(and(eq(schema.owned.accountId, accountId), eq(schema.owned.claimed, 1)));
  const catMap = await catalogBySlugs(db, rows.map((r) => r.slug));
  const lockedNos = new Set<string>();
  const ids: number[] = [];
  for (const r of rows) {
    const c = catMap.get(r.slug);
    if (!c || c.artist !== artist || c.member !== member || c.season !== season) continue;
    if (!GRID_NOS.includes(c.collectionNo)) continue;
    if (c.class !== "First" && c.class !== "Basic") continue;
    if (lockedNos.has(c.collectionNo)) continue;
    lockedNos.add(c.collectionNo);
    ids.push(r.id);
  }
  return lockOwnedCards(ctx, ids);
}

// ---- 卡图缓存（下载到应用存储，渲染只用自有 blob；失败重试 + 备用地址） ----
// Objekt.top 目录核对（2026-12-28）：三团共 17,759 张，thumbnail/front 全部有图，
// back 有 16,882 张、877 张源站未提供背面（这批按同系列已有卡背样式自制，见 signatureDonors）。
// thumb 与 front 同文件名不同目录，可互为备用。
async function fetchImageBytes(url: string): Promise<{ bytes: ArrayBuffer; contentType: string } | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, { headers: { accept: "image/*" } });
      if (res.ok) {
        const bytes = await res.arrayBuffer();
        const head = new Uint8Array(bytes.slice(0, 12));
        const ascii = (from: number, to: number) =>
          String.fromCharCode(...head.slice(from, to));
        // 按文件头认真实格式，截断/错误页冒充图片时不缓存，避免存下坏图反复加载失败
        const contentType =
          ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP" ? "image/webp"
          : head[0] === 0x89 && ascii(1, 4) === "PNG" ? "image/png"
          : head[0] === 0xff && head[1] === 0xd8 ? "image/jpeg"
          : ascii(0, 3) === "GIF" ? "image/gif"
          : null;
        if (bytes.byteLength > 1024 && contentType) {
          return { bytes, contentType };
        }
      }
    } catch { /* 重试一次 */ }
    if (attempt === 0) await new Promise((r) => setTimeout(r, 350));
  }
  return null;
}

async function cacheImage(
  ctx: Ctx, row: CatalogRow, kind: "thumb" | "front" | "back",
  opts: { repair?: boolean } = {},
): Promise<string | null> {
  const db = ctx.db<typeof schema>();
  const primary = kind === "thumb" ? row.thumbUrl : kind === "front" ? row.frontUrl : row.backUrl;
  const fallback = kind === "thumb" ? row.frontUrl : kind === "front" ? row.thumbUrl : "";
  const candidates = [...new Set([primary, fallback].filter(Boolean))];
  if (!candidates.length) return null;
  const existing = (await db.select().from(schema.imageCache).where(eq(schema.imageCache.slug, row.slug)))[0];
  const existingKey = existing ? (kind === "thumb" ? existing.thumbKey : kind === "front" ? existing.frontKey : existing.backKey) : null;
  let existingExists = false;
  if (existingKey) {
    const head = await ctx.blobs.head(existingKey).catch(() => null);
    existingExists = Boolean(head);
    if (existingExists && !opts.repair) return ctx.blobs.getUrl(existingKey);
    // 缓存记录在但 blob 丢失：往下重新下载修复；repair 时也重新下载覆盖坏图
  }
  for (const url of candidates) {
    const got = await fetchImageBytes(url);
    if (!got) continue;
    const ext = got.contentType.includes("png") ? "png"
      : got.contentType.includes("jpeg") ? "jpg" : "webp";
    const key = `cards/${row.slug}/${kind}.${ext}`;
    await ctx.blobs.put(key, got.bytes, { contentType: got.contentType });
    const patch = kind === "thumb" ? { thumbKey: key } : kind === "front" ? { frontKey: key } : { backKey: key };
    await db.insert(schema.imageCache).values({ slug: row.slug, thumbKey: null, frontKey: null, backKey: null, ...patch })
      .onConflictDoUpdate({ target: schema.imageCache.slug, set: patch });
    return ctx.blobs.getUrl(key);
  }
  // 重新下载失败时只回退到确认还存在的旧缓存，blob 已丢失就返回 null 让上层换备用图，
  // 不能把指向不存在文件的地址当成功返回（头像框会一直黑屏报错）
  return existingKey && existingExists ? ctx.blobs.getUrl(existingKey) : null;
}

/**
 * 自制卡背的签名来源：源站没给卡背的卡（约 877 张），客户端按同系列已有
 * 卡背的排版自制（底色/字色用本卡的 bgColor/textColor，与同团体/同赛季/
 * 同 Class 已有卡背一致），签名则借同成员另一张已有卡背的签名区裁切显示
 * （同一成员在各卡背上的签名一致）。优先同赛季+同 Class+同底色，其次
 * 同底色、同赛季、同 Class，保证签名墨色与底色搭配和原卡背一致。
 * Unit 卡借两位成员各自的签名。找不到同成员卡背时返回空，签名区留空。
 */
async function signatureDonors(
  ctx: Ctx, row: CatalogRow,
): Promise<{ url: string; bgColor: string }[]> {
  const db = ctx.db<typeof schema>();
  const pair = row.class === "Unit" ? unitMembers(row) : null;
  const members = pair ? [...pair] : [row.member];
  const out: { url: string; bgColor: string }[] = [];
  for (const member of members) {
    const candidates = await db.select().from(schema.catalog).where(and(
      eq(schema.catalog.artist, row.artist),
      eq(schema.catalog.member, member),
      sql`${schema.catalog.backUrl} <> ''`,
    ));
    const lum = (hex: string) => {
      const m = hex.replace("#", "").match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
      if (!m) return 0.5;
      const [r = 0, g = 0, b = 0] = [m[1], m[2], m[3]]
        .map((v) => parseInt(v ?? "0", 16) / 255);
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const score = (c: CatalogRow) =>
      (c.season === row.season ? 30 : 0)
      + (c.class === row.class ? 20 : 0)
      + (c.bgColor.toLowerCase() === row.bgColor.toLowerCase() ? 40 : 0)
      + (c.textColor.toLowerCase() === row.textColor.toLowerCase() ? 15 : 0)
      // 底色明暗越接近，签名裁切融入自制卡背越自然
      - Math.abs(lum(c.bgColor) - lum(row.bgColor)) * 60;
    const best = candidates.sort((a, b) => score(b) - score(a))[0];
    if (!best) continue;
    const url = await cacheImage(ctx, best, "back");
    if (url) out.push({ url, bgColor: best.bgColor });
  }
  return out;
}

/**
 * 缩略图 URL 映射：已缓存直接用；未缓存的当场从 Objekt.top 下载补齐
 * （每调用最多补 64 张、并发 8，其余由客户端 CardFace 逐张懒修复），
 * 保证 Collect/Shop/Grid/Spin/收件箱等所有位置卡面正常显示，不留空白占位。
 */
async function thumbUrlMap(ctx: Ctx, slugs: string[]): Promise<Map<string, string | null>> {
  const db = ctx.db<typeof schema>();
  const map = new Map<string, string | null>();
  const unique = [...new Set(slugs)];
  for (let i = 0; i < unique.length; i += 200) {
    const chunk = unique.slice(i, i + 200);
    if (!chunk.length) continue;
    const rows = await db.select().from(schema.imageCache).where(inArray(schema.imageCache.slug, chunk));
    for (const r of rows) {
      map.set(r.slug, r.thumbKey ? await ctx.blobs.getUrl(r.thumbKey) : null);
    }
  }
  const missing = unique.filter((slug) => !map.get(slug)).slice(0, 64);
  if (missing.length) {
    const catMap = await catalogBySlugs(db, missing);
    const rows = missing.flatMap((slug) => {
      const row = catMap.get(slug);
      return row ? [row] : [];
    });
    for (let i = 0; i < rows.length; i += 8) {
      await Promise.all(rows.slice(i, i + 8).map(async (row) => {
        map.set(row.slug, await cacheImage(ctx, row, "thumb"));
      }));
    }
  }
  for (const slug of unique) if (!map.has(slug)) map.set(slug, null);
  return map;
}

/**
 * 只读已缓存的缩略图地址，不当场下载补齐。收集度卡册一位成员全部季节
 * 有几百种卡，未拥有的大多没缓存过；当场补齐会让打开卡册等很久，
 * 改由客户端滚到哪张再逐张懒加载（CardFace 缺图自动请 cardImage 缓存）。
 */
async function cachedThumbUrlMap(ctx: Ctx, slugs: string[]): Promise<Map<string, string | null>> {
  const db = ctx.db<typeof schema>();
  const map = new Map<string, string | null>();
  const unique = [...new Set(slugs)];
  for (let i = 0; i < unique.length; i += 200) {
    const chunk = unique.slice(i, i + 200);
    if (!chunk.length) continue;
    const rows = await db.select().from(schema.imageCache)
      .where(inArray(schema.imageCache.slug, chunk));
    for (const r of rows) {
      map.set(r.slug, r.thumbKey ? await ctx.blobs.getUrl(r.thumbKey) : null);
    }
  }
  for (const slug of unique) if (!map.has(slug)) map.set(slug, null);
  return map;
}

async function catalogBySlugs(db: Db, slugs: string[]): Promise<Map<string, CatalogRow>> {
  const map = new Map<string, CatalogRow>();
  const unique = [...new Set(slugs)];
  for (let i = 0; i < unique.length; i += 200) {
    const chunk = unique.slice(i, i + 200);
    if (!chunk.length) continue;
    const rows = await db.select().from(schema.catalog).where(inArray(schema.catalog.slug, chunk));
    for (const r of rows) map.set(r.slug, r);
  }
  return map;
}

/**
 * 发放（铸造）卡片：写入 owned、缓存缩略图，并按官方 Class 规则发放 COMO
 *（一次性立即到账；Special/Premier 铸造当天先发第一期，之后每月同日）。
 * como=false 用于已铸造卡转入（如收件箱），接收者不重复获得一次性 COMO。
 * 序列号：每种 Objekt（slug）独立计数，第一次铸造 #00001，购买/铸造量越多
 * 后面越大（#00002、#00003…五位补零）；Z-Type 带 Z 后缀（#00001Z）。
 * 传送保留原序列号（opts.serialNo），销毁不回收。
 */
export function formatSerial(serialNo: number, zType: number): string {
  return `#${String(serialNo).padStart(5, "0")}${zType === 1 ? "Z" : ""}`;
}

async function nextSerialNo(db: Db, slug: string): Promise<number> {
  const row = await db.get<{ minted: number }>(sql`
    INSERT INTO serial_counters (slug, minted) VALUES (${slug}, 1)
    ON CONFLICT(slug) DO UPDATE SET minted = minted + 1
    RETURNING minted
  `);
  return row?.minted ?? 1;
}
/** 只有 Reward（Ranking 奖励 Premier）需要领取：进未领取紫框、Receive all 后
 * 才进 Collect；Shop/Spin/Grid/Unit/Pass+/签售/传送接收等其他所有来源
 * 都直接进 Collect（claimed=1）。grantCards 中央兜底，非 Reward 永不未领取。 */
const isRewardSource = (source: string) => source.startsWith("Ranking 奖励");

async function grantCards(
  ctx: Ctx, accountId: number, rows: CatalogRow[], source: string,
  claimed: boolean, opts: { como?: boolean; zType?: number; serialNo?: number } = {},
) {
  const directToCollect = claimed || !isRewardSource(source);
  const db = ctx.db<typeof schema>();
  const now = Date.now();
  const inserted: (typeof schema.owned.$inferSelect)[] = [];
  let comoGranted = 0;
  for (const row of rows) {
    const rule = comoRule(row.class);
    const serialNo = opts.serialNo ?? (await nextSerialNo(db, row.slug));
    const [ins] = await db.insert(schema.owned).values({
      accountId, slug: row.slug,
      serial: formatSerial(serialNo, opts.zType ?? 0), serialNo,
      claimed: directToCollect ? 1 : 0,
      source, obtainedAt: now,
      comoGranted: 1,
      comoMonthsGranted: rule.monthly > 0 ? 1 : 0,
      gridLocked: 0,
      zType: opts.zType ?? 0,
    }).returning();
    if (ins) inserted.push(ins);
    if (opts.como !== false) {
      const amount = rule.once + rule.monthly;
      if (amount > 0) {
        await addArtistComo(ctx, accountId, row.artist, amount,
          rule.monthly > 0
            ? `${row.class} 月度 COMO · ${row.collectionId}`
            : `铸造 COMO · ${row.collectionId}`, now);
        comoGranted += amount;
      }
    }
  }
  const uniqueRows = [...new Map(rows.map((r) => [r.slug, r])).values()];
  for (let i = 0; i < uniqueRows.length; i += 6) {
    await Promise.all(uniqueRows.slice(i, i + 6).map((r) => cacheImage(ctx, r, "thumb")));
  }
  return { inserted, comoGranted };
}


// ---- 赛季时间线 ----
// 女团：Atom01→Binary01→Cream01→Divine01→Ever01→Atom02→Binary02→Cream02→Divine02→Ever02…
// 男团 idntt：Spring25→Summer25→Autumn25→Winter26→Spring26→Summer26→Autumn26→Winter27…
// （Winter 用下一年年份编号，排在上一年 Autumn 之后、Spring 之前）
function seasonScore(season: string): number {
  const s = season.toLowerCase();
  const numMatch = s.match(/(\d+)$/);
  const num = numMatch?.[1] ? Number(numMatch[1]) : 0;
  const name = s.replace(/\d+$/, "");
  const female: Record<string, number> = {
    atom: 0, binary: 1, cream: 2, divine: 3, ever: 4,
  };
  if (name in female) return num * 10 + (female[name] ?? 0);
  const male: Record<string, number> = {
    spring: 1, summer: 2, autumn: 3, fall: 3,
  };
  if (name === "winter") return (num - 1) * 10 + 4;
  return num * 10 + (male[name] ?? 0);
}

function sortSeasonsDesc(seasons: string[]): string[] {
  return [...seasons].sort((a, b) => seasonScore(b) - seasonScore(a));
}

/** Shop 常规池 Class：女团 First Class Objekt，男团 Basic Type Objekt */
const shopClass = (artist: string) => (artist === "idntt" ? "Basic" : "First");
/**
 * 女团单人 FCO 池 5% 赠予的 Premier：同成员同赛季，优先 402Z（tripleS）；
 * ARTMS 目录里 Premier 是 401Z（无 402Z），与 tripleS 一致也赠予其 Premier 401Z。
 */
function pickPremierGift<T extends { collectionNo: string }>(
  rows: T[], artist: string,
): T | undefined {
  const by402 = rows.find((r) => r.collectionNo === "402Z");
  if (by402) return by402;
  if (artist !== "artms") return undefined;
  return rows.find((r) => r.collectionNo === "401Z")
    ?? rows.filter((r) => r.collectionNo.endsWith("Z"))
      .sort((a, b) => b.collectionNo.localeCompare(a.collectionNo))[0];
}

/** Shop 可切换的赛季 = 目录中已有 First/Basic 卡的全部赛季（最新在前） */
async function shopSeasons(db: Db, artist: string): Promise<string[]> {
  const rows = await db.all<{ season: string }>(
    sql`SELECT DISTINCT season FROM catalog WHERE artist = ${artist} AND class = ${shopClass(artist)}`,
  );
  return sortSeasonsDesc(rows.map((r) => r.season));
}

/** 当前 Season = 目录中最新且已有 First/Basic 卡的赛季 */
async function currentSeason(db: Db, artist: string): Promise<string | null> {
  const sorted = await shopSeasons(db, artist);
  return sorted[0] ?? null;
}

async function artistSeasons(db: Db, artist: string): Promise<string[]> {
  const rows = await db.all<{ season: string }>(
    sql`SELECT DISTINCT season FROM catalog WHERE artist = ${artist} AND slug NOT LIKE 'passplus-logo-%'`,
  );
  return sortSeasonsDesc(rows.map((r) => r.season));
}

// ---- Spin 概率（按用户提供的 Cosmo 概率资讯截图；Premier 按用户要求调到 3%） ----
// Spin 池构成：女团只有 FCO、SCO（Grid 合成的 Special）、PCO（402Z）、Fail；
// 男团只有 BTO、STO（Grid 合成的 Special 301Z/302Z）、UTO、Fail。
// 其他 Class/Type（Double/Motion/Event/Unit（女团）等）不进 Spin 池；
// 非 Grid 合成的 Special（A 编号、ARTMS 207Z 等）也不进 SCO/STO 池。
// tripleS Atom01 Grid Special 编号特殊：1st→201Z/202Z、2nd→216Z/217Z、
// 3rd→218Z/219Z，不套用 203Z–206Z；Atom01 Spin 的 SCO 池也按此编号。
// 男团 idntt 每赛季：BTO 87.5 / STO 3.13 / UTO 0.63 / Fail 8.74
// 女团 Atom01–Cream01：FCO 87.5 / SCO 3.13 / Fail 9.37
// tripleS Divine01：FCO 85.5 / SCO 3.13 / SCO 207Z–210Z 2 / Fail 9.37
//   （2% 从 FCO 扣，Fail 不变；207Z/208Z/209Z/210Z 只从这个 2% 池出，
//    普通 SCO 池只含 Grid 合成 201Z–206Z）
// 女团 Ever01、Atom02：FCO 84.56 / SCO 3.13 / PCO 402Z 3 / Fail 9.31
// 女团 Binary02 起（含 Cream02、Divine02）：FCO 87.69 / PCO 402Z 3 / Fail 9.31（池中无 SCO）
// Spin 池中的 PCO 只会是 402Z（同团体同赛季 Premier 402Z，不出 401A/401Z 等其他编号）；
// 目录里该赛季没有 402Z 时（例如 ARTMS 只有 401Z），该项概率并回 FCO，概率页同步不显示 PCO。
interface SpinOddEntry {
  class: string; pct: number;
  poolClass?: string; collectionNos?: string[]; excludeNos?: string[];
}
interface SpinOdds { entries: SpinOddEntry[]; failPct: number }
const DIVINE01_SPECIAL_NOS = ["207Z", "208Z", "209Z", "210Z"];
/** Grid 合成的 SCO 编号（1st 201/202、2nd 203/204、3rd 205/206） */
const GRID_SCO_NOS = ["201Z", "202Z", "203Z", "204Z", "205Z", "206Z"];
/** tripleS Atom01 Grid Special 编号特殊（1st 201/202、2nd 216/217、3rd 218/219） */
const ATOM01_GRID_SCO_NOS = ["201Z", "202Z", "216Z", "217Z", "218Z", "219Z"];
function gridScoNos(artist: string, season: string): string[] {
  return artist === "triples" && season === "Atom01"
    ? ATOM01_GRID_SCO_NOS : GRID_SCO_NOS;
}
/** Grid 合成的 STO 编号 */
const GRID_STO_NOS = ["301Z", "302Z"];
function spinOddsFor(artist: string, season: string): SpinOdds {
  if (artist === "idntt") {
    return {
      entries: [
        { class: "BTO", pct: 87.5, poolClass: "Basic" },
        { class: "STO", pct: 3.13, poolClass: "Special", collectionNos: GRID_STO_NOS },
        { class: "UTO", pct: 0.63, poolClass: "Unit" },
      ],
      failPct: 8.74,
    };
  }
  const score = seasonScore(season);
  if (score >= seasonScore("Binary02")) {
    return {
      entries: [
        { class: "FCO", pct: 87.69, poolClass: "First" },
        { class: "PCO 402Z", pct: 3, poolClass: "Premier", collectionNos: ["402Z"] },
      ],
      failPct: 9.31,
    };
  }
  if (score >= seasonScore("Ever01")) {
    return {
      entries: [
        { class: "FCO", pct: 84.56, poolClass: "First" },
        { class: "SCO", pct: 3.13, poolClass: "Special", collectionNos: gridScoNos(artist, season) },
        { class: "PCO 402Z", pct: 3, poolClass: "Premier", collectionNos: ["402Z"] },
      ],
      failPct: 9.31,
    };
  }
  if (artist === "triples" && season === "Divine01") {
    return {
      entries: [
        { class: "FCO", pct: 85.5, poolClass: "First" },
        { class: "SCO", pct: 3.13, poolClass: "Special", collectionNos: gridScoNos(artist, season) },
        {
          class: "SCO 207Z–210Z", pct: 2,
          poolClass: "Special", collectionNos: DIVINE01_SPECIAL_NOS,
        },
      ],
      failPct: 9.37,
    };
  }
  return {
    entries: [
      { class: "FCO", pct: 87.5, poolClass: "First" },
      { class: "SCO", pct: 3.13, poolClass: "Special", collectionNos: gridScoNos(artist, season) },
    ],
    failPct: 9.37,
  };
}

/** Spin 某一概率项的实际卡池（同团体同赛季，PCO 只限 402Z，Divine01 207Z–210Z 单独成池） */
async function spinPool(db: Db, artist: string, season: string, entry: SpinOddEntry) {
  const conditions = [
    eq(schema.catalog.artist, artist),
    eq(schema.catalog.season, season),
    eq(schema.catalog.class, entry.poolClass ?? entry.class),
  ];
  if (entry.collectionNos?.length) {
    conditions.push(inArray(schema.catalog.collectionNo, entry.collectionNos));
  }
  if (entry.excludeNos?.length) {
    conditions.push(notInArray(schema.catalog.collectionNo, entry.excludeNos));
  }
  return db.select().from(schema.catalog).where(and(...conditions));
}

/**
 * 按目录实际卡池校准概率：池为空的项（例如 ARTMS 没有 Premier 402Z）
 * 概率并回第一项（FCO/BTO），Fail 不变，总和保持 100%，概率页与实际一致。
 */
async function resolveSpinOdds(db: Db, artist: string, season: string): Promise<SpinOdds> {
  const base = spinOddsFor(artist, season);
  const entries: SpinOddEntry[] = [];
  let returnedPct = 0;
  for (const entry of base.entries) {
    const pool = await spinPool(db, artist, season, entry);
    if (pool.length) entries.push({ ...entry });
    else returnedPct += entry.pct;
  }
  const first = entries[0];
  if (first && returnedPct > 0) {
    first.pct = Math.round((first.pct + returnedPct) * 100) / 100;
  }
  return { entries, failPct: base.failPct };
}

// ---- Grid Edition 定义 ----
// 女团单人 Grid：1st Edition 101Z-108Z（8 张）→ Special 201Z/202Z；
// 2nd Edition 109Z-116Z（8 张）→ Special 203Z/204Z；3rd Edition 117Z-120Z（4 张）→
// Special 205Z/206Z。每组两张随机赠予一张。
// 例外 tripleS Atom01：1st→201Z/202Z、2nd→216Z/217Z、3rd→218Z/219Z，
// 不套用 203Z–206Z（ARTMS Atom01 不变）。
// 男团：Grid 101-108（Basic）→ Special 301-302；Unit Grid 用两位成员 Special 合成 Unit。
const FEMALE_EDITIONS = [
  { id: "1st", label: "1st Edition", nos: ["101Z", "102Z", "103Z", "104Z", "105Z", "106Z", "107Z", "108Z"], rewardNos: ["201Z", "202Z"] },
  { id: "2nd", label: "2nd Edition", nos: ["109Z", "110Z", "111Z", "112Z", "113Z", "114Z", "115Z", "116Z"], rewardNos: ["203Z", "204Z"] },
  { id: "3rd", label: "3rd Edition", nos: ["117Z", "118Z", "119Z", "120Z"], rewardNos: ["205Z", "206Z"] },
] as const;

/** tripleS Atom01 各 Edition 的 Special 奖励编号（特殊编号，不套 203Z–206Z） */
const ATOM01_REWARD_NOS: Record<string, readonly string[]> = {
  "1st": ["201Z", "202Z"],
  "2nd": ["216Z", "217Z"],
  "3rd": ["218Z", "219Z"],
};
function femaleRewardNos(
  artist: string, season: string, editionId: string,
): readonly string[] | undefined {
  if (artist === "triples" && season === "Atom01") {
    return ATOM01_REWARD_NOS[editionId];
  }
  return FEMALE_EDITIONS.find((e) => e.id === editionId)?.rewardNos;
}

function rangeLabel(nos: readonly string[]): string {
  const first = nos[0]?.replace(/Z$/, "") ?? "";
  const last = nos[nos.length - 1]?.replace(/Z$/, "") ?? "";
  return `${first}-${last}`;
}

/**
 * Unit Grid 模式（用户规则）：Unit 不随机——用哪两位成员的 Special/STO 合成，
 * 得到的就正是这两位成员的那张 Unit Objekt（按成员+编号匹配材料）。
 * - idntt 只有 Autumn26 是固定组合列表，其他赛季任选两位成员；
 * - tripleS 从 Cream02 开始 Grid 才有 Unit Grid，Cream02 之前赛季（01 赛季及
 *   Atom02/Binary02）没有 Unit Grid 入口、不能合成；开放的赛季任选两位成员。
 * 任选时也只合成目录里正好是这两位成员的 Unit；该赛季没有这对组合的 Unit 则不能合成。
 */
function unitMode(artist: string, season: string): "fixed" | "free" {
  if (artist === "idntt") return season === "Autumn26" ? "fixed" : "free";
  if (artist === "triples") return "free";
  return "fixed";
}

/** 该团体该赛季是否开放 Unit Grid：tripleS 只有 Cream02 及之后赛季才有 */
function unitGridOpen(artist: string, season: string): boolean {
  if (artist === "triples") return seasonScore(season) >= seasonScore("Cream02");
  return true;
}

/** Unit 卡成员组合：members 字段为 [组合名, 成员A, 成员B] */
function unitMembers(row: CatalogRow): [string, string] | null {
  try {
    const parsed = JSON.parse(row.members) as string[];
    const names = parsed.filter((m) => m && m !== row.member);
    if (names.length >= 2 && names[0] && names[1]) return [names[0], names[1]];
  } catch { /* 目录未同步 members 时为空 */ }
  return null;
}

/** Unit Grid 材料编号组：按各团 Special 编号成对（idntt 301/302；女团 201/202、203/204、205/206），以目录该赛季实际编号为准 */
function specialPairsFromNos(nos: string[]): { nos: [string, string]; label: string }[] {
  const groups = new Map<number, string[]>();
  for (const no of [...new Set(nos)].sort()) {
    const n = parseInt(no, 10);
    if (!Number.isFinite(n)) continue;
    const base = n % 2 === 0 ? n - 1 : n;
    groups.set(base, [...(groups.get(base) ?? []), no]);
  }
  return [...groups.entries()]
    .filter(([, g]) => g.length >= 2)
    .sort((a, b) => a[0] - b[0])
    .map(([, g]) => {
      const pair: [string, string] = [g[0] as string, g[1] as string];
      return { nos: pair, label: pair.map((x) => x.replace(/Z$/, "")).join(" / ") };
    });
}

// ---- Shop 特别售卖（模拟特别日子：提前 3 天发售卖通知，当天开放特殊池） ----
const SALE_DAYS: Record<string, number[]> = {
  triples: [1, 8, 15, 22],
  artms: [4, 11, 18, 25],
  idntt: [7, 14, 21, 28],
};
// Premier Class 与 Unit Objekt 都不在 Shop 售卖：不进特别售卖轮换，
// 任何池子都不能直接买到（单人 FCO 池 5% 赠予 Premier、Spin 出 Premier、
// Unit Grid 合成 Unit、男团 Spin UTO 不受影响，那些不是售卖）
const SALE_CLASSES: Record<string, string[]> = {
  triples: ["Double", "Motion"],
  artms: ["Double", "Motion"],
  idntt: ["Event", "Motion"],
};

/** 以 Asia/Shanghai 日期为准的「今天」 */
function shanghaiToday(): { y: number; m: number; d: number; key: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const y = get("year"); const m = get("month"); const d = get("day");
  return { y, m, d, key: `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` };
}

interface SaleEvent {
  id: string; artist: string; date: string; announceDate: string;
  class: string; status: "upcoming" | "live" | "ended";
}

function saleEvents(windowDays = 45): SaleEvent[] {
  const today = shanghaiToday();
  const todayMs = Date.UTC(today.y, today.m - 1, today.d);
  const events: SaleEvent[] = [];
  for (const artist of ARTISTS) {
    const days = SALE_DAYS[artist] ?? [];
    const classes = SALE_CLASSES[artist] ?? ["Double"];
    for (let offset = -10; offset <= windowDays; offset++) {
      const date = new Date(todayMs + offset * 86400000);
      const y = date.getUTCFullYear(); const m = date.getUTCMonth() + 1; const d = date.getUTCDate();
      if (!days.includes(d)) continue;
      const seq = y * 12 + m + days.indexOf(d);
      const cls = classes[seq % classes.length] ?? classes[0] ?? "Double";
      const key = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      const announce = new Date(date.getTime() - 3 * 86400000);
      const announceKey = `${announce.getUTCFullYear()}-${String(announce.getUTCMonth() + 1).padStart(2, "0")}-${String(announce.getUTCDate()).padStart(2, "0")}`;
      events.push({
        id: `${artist}-${key}`,
        artist, date: key, announceDate: announceKey, class: cls,
        status: offset === 0 ? "live" : offset > 0 ? "upcoming" : "ended",
      });
    }
  }
  return events.sort((a, b) => a.date.localeCompare(b.date) || a.artist.localeCompare(b.artist));
}

async function shopUnreadCount(db: Db, accountId: number): Promise<number> {
  const lastRead = await getMeta(db, `shop_notif_read:${accountId}`);
  const todayKey = shanghaiToday().key;
  const sales = saleEvents().filter(
    (e) => e.announceDate <= todayKey && e.status !== "ended"
      && (!lastRead || e.announceDate > lastRead),
  ).length;
  // 年度活动提前 3 天发售卖通知（12月25日），活动结束前未读算一条
  const annual = annualEventWindow();
  const announceKey = shanghaiDateKey(annual.startsAt - 3 * 86400000);
  const annualUnread = todayKey >= announceKey && Date.now() < annual.endsAt
    && (!lastRead || announceKey > lastRead) ? 1 : 0;
  return sales + annualUnread;
}

// ---- 年度活动：每年 12月28日 00:00 – 次年 1月1日 23:00（Asia/Shanghai） ----
// 各团 Shop 开启所有季节中官方公开售卖的 Double / Event Objekt 单成员混池，
// 只含进入过 Cosmo Shop 的线上卡（Z 编号），线下活动卡（A 编号）不包含。
function shanghaiDateKey(ms: number): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "0";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

interface AnnualWindow { live: boolean; startsAt: number; endsAt: number; nextStartsAt: number }
function annualEventWindow(now = Date.now()): AnnualWindow {
  // 上海时间 12月28日 00:00 = UTC 12月27日 16:00；1月1日 23:00 = UTC 1月1日 15:00
  const windowFor = (year: number) => ({
    startsAt: Date.UTC(year, 11, 27, 16, 0, 0),
    endsAt: Date.UTC(year + 1, 0, 1, 15, 0, 0),
  });
  const shanghaiYear = Number(shanghaiDateKey(now).slice(0, 4));
  for (const year of [shanghaiYear - 1, shanghaiYear]) {
    const w = windowFor(year);
    if (now >= w.startsAt && now < w.endsAt) {
      return { live: true, ...w, nextStartsAt: windowFor(year + 1).startsAt };
    }
  }
  const upcoming = [shanghaiYear, shanghaiYear + 1]
    .map(windowFor).find((w) => w.startsAt > now) ?? windowFor(shanghaiYear + 1);
  return { live: false, ...upcoming, nextStartsAt: upcoming.startsAt };
}

/** 年度池按 Class/Type 分团：tripleS/ARTMS 只卖本团 Double Class，idntt 只卖本团 Event Type，不混团 */
const annualClassFor = (artist: string) => (artist === "idntt" ? "Event" : "Double");

// ---- tripleS Double 活动混池：照 reprint.mod-haus.com/triples 的购买方式 ----
// 商品为单成员随机包「Presint 01 SeaSon--成员名」，池子是五个 01 赛季
// （Atom01/Binary01/Cream01/Divine01/Ever01）的 Double Class 混池，
// 编号套装按 reprint 页面 Double Class 区列出的编号；不能选具体卡/编号/赛季，
// 随机出该成员池内一张，买到的卡带 RS/Reprint 标记。
const REPRINT_SEASONS = ["Atom01", "Binary01", "Cream01", "Divine01", "Ever01"] as const;
const REPRINT_DOUBLE_NOS: Record<string, ReadonlySet<string>> = {
  Atom01: new Set(["317Z", "318Z", "319Z", "329Z", "331Z", "332Z", "333Z"]),
  Binary01: new Set(["310Z", "325Z", "326Z", "355Z", "356Z", "357Z"]),
  Cream01: new Set([
    "304Z", "305Z", "311Z", "312Z", "313Z", "315Z", "320Z", "321Z",
    "322Z", "323Z", "326Z", "327Z", "329Z", "330Z", "331Z", "332Z",
  ]),
  Divine01: new Set([
    "309Z", "314Z", "315Z", "324Z", "325Z", "326Z", "327Z", "329Z", "335Z",
  ]),
  Ever01: new Set([
    "312Z", "317Z", "318Z", "319Z", "320Z", "332Z", "333Z", "338Z",
    "339Z", "340Z", "341Z", "347Z", "348Z", "349Z", "353Z", "354Z",
    "356Z", "357Z",
  ]),
};
/**
 * 成员公开顺序：tripleS S1–S24、ARTMS 公开顺序、idntt id1–id24
 * （Objekt.top 艺人接口 artistMembers order 核对，2026-12-28：
 * SunJae 为 id3 排 HeeJu 之后，DoHyung id22 / GyeongRyul id23 /
 * JiHoo id24 排 EunSung 之后；MinGyeol 同为 id3 但已不在现役名单，
 * 不排入。头像见 client/src/memberAvatars.ts 同序。）
 */
const MEMBER_ORDER: Record<string, string[]> = {
  triples: [
    "SeoYeon", "HyeRin", "JiWoo", "ChaeYeon", "YooYeon", "SooMin",
    "NaKyoung", "YuBin", "Kaede", "DaHyun", "Kotone", "YeonJi",
    "Nien", "SoHyun", "Xinyu", "Mayu", "Lynn", "JooBin",
    "HaYeon", "ShiOn", "ChaeWon", "Sullin", "SeoAh", "JiYeon",
  ],
  artms: ["HeeJin", "HaSeul", "KimLip", "JinSoul", "Choerry"],
  idntt: [
    "DoHun", "HeeJu", "SunJae", "TaeIn", "JaeYoung", "JuHo", "JiWoon",
    "HwanHee", "CheongMyeong", "Towa", "KyuHyuk", "NuRi", "SeongJun",
    "YeJoon", "GyeongBeen", "EunSoo", "GiWoong", "JooHeon", "GyungHo",
    "EunChan", "EunSung", "DoHyung", "GyeongRyul", "JiHoo",
  ],
};
/**
 * 目录暂无 Welcome / Basic / Special 卡、只有 Event 卡的现役成员
 * （idntt SunJae / DoHyung / GyeongRyul / JiHoo：Objekt.top 目录
 * 2026-12-28 核对各有 Autumn26 Event 33 张）。现役名单以最新 Welcome
 * 赛季为准会漏掉他们，故显式补入：头像排、Shop、Grid、收集度卡册、
 * 选成员/Welcome 都出现；Welcome 发放其最新赛季 Event 卡，
 * Shop 常规 BTO 池与 Grid 因目录无 Basic 卡显示暂无、不能购买/合成，
 * 年度混池与节日 Event 池可正常购买其 Event 卡。
 */
const EXTRA_ROSTER_MEMBERS: Record<string, string[]> = {
  idntt: ["SunJae", "DoHyung", "GyeongRyul", "JiHoo"],
};
function memberOrderCompare(artist: string, a: string, b: string): number {
  const order = MEMBER_ORDER[artist] ?? [];
  const ia = order.indexOf(a);
  const ib = order.indexOf(b);
  if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  return a.localeCompare(b);
}
const reprintPackName = (member: string) => `Presint 01 SeaSon--${member}`;
const isReprintSource = (source: string) => source.startsWith("Presint 01 SeaSon--");

/**
 * tripleS msnz 四个分队（官方名单，2025-09 Grand Gravity 定队；每队 6 人）：
 * moon Sullin/SoHyun/JiYeon/Kaede/ShiOn/Lynn，sun Xinyu/YooYeon/Mayu/
 * ChaeYeon/HyeRin/ChaeWon，neptune SeoYeon/NaKyoung/DaHyun/Nien/Kotone/SeoAh，
 * zenith HaYeon/YuBin/JiWoo/SooMin/YeonJi/JooBin。
 * ByteS 官方娃娃盲盒按分队售卖：选哪个分队的盲盒，就随机出该分队 6 位成员
 * 之一的 Cream02 355A；钥匙扣按成员选购，买哪位成员就给哪位成员的 Cream02 356A。
 * 目录核对（2026-12-28 实拉 Objekt.top）：Cream02 355A / 356A 各 24 张
 * （24 位成员各一张，Double Class，正面/缩略图齐全）。
 */
const MSNZ_UNITS = [
  { id: "moon", label: "moon", members: ["Sullin", "SoHyun", "JiYeon", "Kaede", "ShiOn", "Lynn"] },
  { id: "sun", label: "sun", members: ["Xinyu", "YooYeon", "Mayu", "ChaeYeon", "HyeRin", "ChaeWon"] },
  { id: "neptune", label: "neptune", members: ["SeoYeon", "NaKyoung", "DaHyun", "Nien", "Kotone", "SeoAh"] },
  { id: "zenith", label: "zenith", members: ["HaYeon", "YuBin", "JiWoo", "SooMin", "YeonJi", "JooBin"] },
] as const;
/** ByteS 卡池目录行：Cream02 指定编号（355A 盲盒 / 356A 钥匙扣），现役成员过滤 */
async function bytesRows(db: Db, collectionNo: "355A" | "356A"): Promise<CatalogRow[]> {
  const roster = await currentRoster(db, "triples");
  return (await db.select().from(schema.catalog)
    .where(and(eq(schema.catalog.artist, "triples"),
      eq(schema.catalog.season, "Cream02"),
      eq(schema.catalog.collectionNo, collectionNo))))
    .filter((r) => isCurrentMemberCard(r, roster));
}

/** Shop 购买来源（开包/单人池/特别售卖/年度活动/Presint 包/ByteS 盲盒与钥匙扣，含单人池 Premier 赠予） */
const PURCHASE_SOURCES = new Set([
  "Shop 开包", "单人池", "特别售卖", "年度活动", "ByteS 盲盒", "ByteS 钥匙扣",
]);
const isPurchaseSource = (source: string) =>
  PURCHASE_SOURCES.has(source) || isReprintSource(source);
/** 购买与 Pass+ 订阅发放的 Objekt 带 New 标志，获得后 24 小时自动消失 */
const NEW_BADGE_MS = 24 * 3600 * 1000;
const isNewPurchase = (source: string, obtainedAt: number, now: number) =>
  (isPurchaseSource(source) || source.startsWith("Pass+ 订阅")
    || source.startsWith("签售"))
  && now - obtainedAt >= 0 && now - obtainedAt < NEW_BADGE_MS;
function isReprintDouble(row: CatalogRow): boolean {
  return row.artist === "triples" && row.class === "Double"
    && (REPRINT_DOUBLE_NOS[row.season]?.has(row.collectionNo) ?? false);
}

/**
 * 年度活动池：tripleS 为 Presint 01 SeaSon Double 混池（五个 01 赛季、
 * reprint 编号套装、现役成员）；ARTMS / idntt 不变，仍是所有季节中官方公开
 * 在 Cosmo Shop 售卖的本团 Double Class / Event Type 线上 Z 编号、现役成员。
 */
async function annualPoolRows(db: Db, artist: string): Promise<{ season: string; rows: CatalogRow[] }> {
  const roster = await currentRoster(db, artist);
  const rows = (await db.select().from(schema.catalog)
    .where(and(eq(schema.catalog.artist, artist),
      eq(schema.catalog.class, annualClassFor(artist)))))
    .filter((r) => (artist === "triples"
      ? isReprintDouble(r)
      : isOfficialCosmoShopObjekt(r)) && isCurrentMemberCard(r, roster))
    // 最近发售的卡排前面，成员池预览优先展示最新官方售卖卡
    .sort((a, b) => b.catalogCreatedAt - a.catalogCreatedAt
      || b.collectionNo.localeCompare(a.collectionNo)
      || a.member.localeCompare(b.member));
  return { season: artist === "triples" ? "01 Seasons" : "全部赛季", rows };
}

/** 无 Welcome 卡成员的代表卡：最新赛季 Event 线上 Z 编号最小一张（预览与 Welcome 发放用） */
async function memberFallbackCard(
  db: Db, artist: string, member: string,
): Promise<CatalogRow | null> {
  const rows = (await db.select().from(schema.catalog)
    .where(and(eq(schema.catalog.artist, artist),
      eq(schema.catalog.member, member))))
    .filter((r) => !r.slug.startsWith("passplus-logo-"));
  if (!rows.length) return null;
  return [...rows].sort((a, b) =>
    seasonScore(b.season) - seasonScore(a.season)
    || Number(b.class === "Event") - Number(a.class === "Event")
    || Number(b.collectionNo.endsWith("Z")) - Number(a.collectionNo.endsWith("Z"))
    || a.collectionNo.localeCompare(b.collectionNo))[0] ?? null;
}

/**
 * 该团体每位成员最新可用赛季的 Welcome 卡（成员列表与预览用）；
 * 目录暂无 Welcome 卡的现役成员（EXTRA_ROSTER_MEMBERS）用其最新赛季
 * Event 卡作代表卡并照常发放。按成员公开顺序排。
 */
async function welcomeOptions(db: Db, artist: string): Promise<CatalogRow[]> {
  const rows = await db.select().from(schema.catalog)
    .where(and(eq(schema.catalog.artist, artist), eq(schema.catalog.class, "Welcome")));
  const byMember = new Map<string, CatalogRow>();
  for (const r of rows) {
    const prev = byMember.get(r.member);
    if (!prev || seasonScore(r.season) > seasonScore(prev.season)) {
      byMember.set(r.member, r);
    }
  }
  for (const member of EXTRA_ROSTER_MEMBERS[artist] ?? []) {
    if (byMember.has(member)) continue;
    const fallback = await memberFallbackCard(db, artist, member);
    if (fallback) byMember.set(member, fallback);
  }
  return [...byMember.values()].sort(
    (a, b) => memberOrderCompare(artist, a.member, b.member),
  );
}

/**
 * 当前团体现役成员：最新 Welcome 赛季的成员名单（已退团/非成员不在内），
 * 再补入目录暂无 Welcome 卡的现役成员（EXTRA_ROSTER_MEMBERS）。
 */
async function currentRoster(db: Db, artist: string): Promise<Set<string>> {
  const rows = await db.select().from(schema.catalog)
    .where(and(eq(schema.catalog.artist, artist), eq(schema.catalog.class, "Welcome")));
  if (!rows.length) return new Set();
  const latest = Math.max(...rows.map((r) => seasonScore(r.season)));
  const roster = new Set(rows.filter((r) => seasonScore(r.season) === latest)
    .map((r) => r.member));
  for (const member of EXTRA_ROSTER_MEMBERS[artist] ?? []) roster.add(member);
  return roster;
}

/** Shop 只出现现役成员的卡：单人卡成员须在名单内；Unit 组合卡两位成员都须在名单内 */
function isCurrentMemberCard(row: CatalogRow, roster: Set<string>): boolean {
  if (!roster.size) return true;
  if (roster.has(row.member)) return true;
  const pair = unitMembers(row);
  return Boolean(pair && pair.every((m) => roster.has(m)));
}

// ---- 无初始 Objekt：目录同步后不发放任何起始卡/赠卡 ----
async function ensureSeed(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  if (await getMeta(db, "seeded")) return;
  const count = await db.get<{ n: number }>(sql`SELECT COUNT(*) AS n FROM catalog WHERE slug NOT LIKE 'passplus-logo-%'`);
  if (!count || count.n === 0) return;
  await setMeta(db, "seeded", "1");
}

const GRAVITY_SEED = [
  {
    title: "【模拟 Gravity】下一首 Unit 曲想要什么概念？",
    artist: "triples",
    options: ["清凉夏日", "暗黑概念", "复古 City Pop", "梦幻仙气"],
  },
  {
    title: "【模拟 Gravity】ARTMS 下一次回归舞台造型选哪个？",
    artist: "artms",
    options: ["白色天鹅", "黑色皮衣", "彩色 Y2K", "校服风"],
  },
  {
    title: "【模拟 Gravity】idntt 特别舞台想看哪种风格？",
    artist: "idntt",
    options: ["街头 Hip-hop", "清新校园", "复古迪斯科", "摇滚乐队"],
  },
];

async function ensureGravity(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const existing = await db.select().from(schema.gravityPolls);
  const now = Date.now();
  if (existing.length === 0) {
    for (let i = 0; i < GRAVITY_SEED.length; i++) {
      const seed = GRAVITY_SEED[i];
      if (!seed) continue;
      const options = seed.options.map((label) => ({
        label, base: 800 + Math.floor(Math.random() * 2400),
      }));
      await db.insert(schema.gravityPolls).values({
        title: seed.title, artist: seed.artist, options: JSON.stringify(options),
        endsAt: now + (2 + i) * 24 * 3600 * 1000, createdAt: now,
      });
    }
    return;
  }
  for (const poll of existing) {
    if (poll.endsAt > now) continue;
    const parsed = JSON.parse(poll.options) as { label: string; base: number }[];
    const options = parsed.map((o) => ({ label: o.label, base: 800 + Math.floor(Math.random() * 2400) }));
    await db.update(schema.gravityPolls)
      .set({ options: JSON.stringify(options), endsAt: now + 3 * 24 * 3600 * 1000, createdAt: now })
      .where(eq(schema.gravityPolls.id, poll.id));
    // 旧轮次投票不删除：Gravity 徽章与 Ranking 按赛季结算都要保留记录；
    // 列表只统计本轮（createdAt 之后）的票数
  }
}

// ---- Pass / Pass+ 订阅（模拟，不扣费） ----
// Cosmo 规则（2026-12-28 查证）：Pass 只有成员专属频道聊天；Pass+ 聊天之外，
// 每月给每位订阅成员一张专属 Double Objekt（idntt 为 Event Type），可传送、
// +2 COMO。档位 1 / 2 / 4 / 8 / 全员（tier 0 = 全员，ARTMS 只有 5 人故无
// 8 人档）。发放日按用户定版：每月当月 15 号发卡（不是次月）——15 号前（含
// 15 号）订阅当月 15 号领，15 号后订阅下月 15 号领，之后每月 15 号自动领；
// 取消自动续订后已生成权益的本期卡照常发放。
// 专属编号识别：tripleS 已确认 2026-09-15 发 Cream02 358Z、10-15 发 362Z、
// 11-15 发 376Z、12-15 发 Divine02 321Z（Objekt Stats Pass+ 记录与
// Objekt.top 目录 createdAt 均为发放日 15 号）；之后月份按目录识别——当月
// 15 号（上海时间）新上架的全员 Double/Event Z 编号套装即本期专属套装。
// 没有 Pass+ 专属卡面时（ARTMS / idntt 目录暂无专属套装，或新月份目录
// 同步到发放日之后仍识别不到专属套装），自制一张团体标志卡发放：卡面为
// 团体标志，卡边与卡背都是该成员的官方应援色（代表色），界面明示自制。
const PASS_TIERS = [1, 2, 4, 8, 0] as const;
const PASSPLUS_KNOWN_SETS: Record<string, Record<string, { season: string; collectionNo: string }>> = {
  triples: {
    "2026-09": { season: "Cream02", collectionNo: "358Z" },
    "2026-10": { season: "Cream02", collectionNo: "362Z" },
    "2026-11": { season: "Cream02", collectionNo: "376Z" },
    "2026-12": { season: "Divine02", collectionNo: "321Z" },
  },
};

/**
 * 成员官方应援色（代表色，MODHAUS 公开时为每位成员指定）。
 * 来源核对（2026-12-28）：Kprofiles「Representative Colors of MODHAUS
 * Idols」三团成员代表色与 HEX；idntt 新成员 SunJae / DoHyung /
 * GyeongRyul / JiHoo 用 Idntt Wiki 成员表（Berry #D9325D / Vicious
 * Violet #97429B / Berries n Cream #F793A9 / Curry Bubbles #F6BF00）。
 */
const MEMBER_CHEER_COLORS: Record<string, Record<string, string>> = {
  triples: {
    SeoYeon: "#22aeff", HyeRin: "#9200ff", JiWoo: "#fff800",
    ChaeYeon: "#98f21d", YooYeon: "#d80d76", SooMin: "#ec8aa5",
    NaKyoung: "#6799a0", YuBin: "#ffe3e2", Kaede: "#ffc935",
    DaHyun: "#fba0e3", Kotone: "#ffde00", YeonJi: "#5974ff",
    Nien: "#ff953f", SoHyun: "#1222b5", Xinyu: "#d51313",
    Mayu: "#fe8e76", Lynn: "#ac62b7", JooBin: "#b7f54c",
    HaYeon: "#52d9bb", ShiOn: "#ff428a", ChaeWon: "#c7a3e0",
    Sullin: "#7bba8d", SeoAh: "#cff3ff", JiYeon: "#ffab62",
  },
  artms: {
    HeeJin: "#ed0090", HaSeul: "#00a652", KimLip: "#ef1841",
    JinSoul: "#1724a7", Choerry: "#5a2b92",
  },
  idntt: {
    DoHun: "#fe3600", HeeJu: "#7dd0f4", SunJae: "#d9325d",
    TaeIn: "#564fed", JaeYoung: "#b8ace8", JuHo: "#ff833e",
    JiWoon: "#8ad363", HwanHee: "#ffed4a", CheongMyeong: "#f99bbb",
    Towa: "#338ce5", KyuHyuk: "#c6e800", NuRi: "#ffd72e",
    SeongJun: "#94a8d6", YeJoon: "#49369a", GyeongBeen: "#4edd9c",
    EunSoo: "#ff7364", GiWoong: "#0049a7", JooHeon: "#28d3d1",
    GyungHo: "#ffd178", EunChan: "#8e74ff", EunSung: "#6896b6",
    DoHyung: "#97429b", GyeongRyul: "#f793a9", JiHoo: "#f6bf00",
  },
};
const isPassPlusLogoSlug = (slug: string) => slug.startsWith("passplus-logo-");
function cheerTextColor(hex: string): string {
  const m = hex.replace("#", "").match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return "#ffffff";
  const [r = 0, g = 0, b = 0] = [m[1], m[2], m[3]]
    .map((v) => parseInt(v ?? "0", 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55 ? "#111111" : "#ffffff";
}
/**
 * 自制 Pass+ 团体标志卡的目录行（每位成员每发放月一种，slug 稳定）：
 * 卡面由客户端按团体标志图渲染，bgColor = 该成员应援色（卡边与卡背
 * 都用它），textColor 按应援色明暗取黑/白保证可读。编号 P+年月（非 Z
 * 编号，不进 Shop 年度池与 Pass+ 套装识别），Class/Type 与专属卡一致
 * （Double / idntt Event，+2 COMO、可传送）。
 */
async function ensurePassPlusLogoRow(
  db: Db, artist: string, member: string, subMonth: string,
): Promise<CatalogRow> {
  const slug = `passplus-logo-${artist}-${member.toLowerCase()}-${subMonth.replace("-", "")}`;
  const cheer = MEMBER_CHEER_COLORS[artist]?.[member] ?? "#7c3dff";
  const row = {
    slug,
    collectionId: `${member} Pass+ 自制团体标志卡 ${subMonth}`,
    season: "Pass+", member, members: JSON.stringify([member]),
    artist, collectionNo: `P${subMonth.replace("-", "")}`,
    class: annualClassFor(artist),
    thumbUrl: "", frontUrl: "", backUrl: "",
    bgColor: cheer, textColor: cheerTextColor(cheer),
    catalogCreatedAt: issueAtForIssueMonth(subMonth),
  };
  await db.insert(schema.catalog).values(row).onConflictDoUpdate({
    target: schema.catalog.slug,
    set: {
      collectionId: row.collectionId, season: row.season,
      member: row.member, members: row.members, artist: row.artist,
      collectionNo: row.collectionNo, class: row.class,
      bgColor: row.bgColor, textColor: row.textColor,
    },
  });
  const saved = (await db.select().from(schema.catalog)
    .where(eq(schema.catalog.slug, slug)))[0];
  return saved ?? row;
}

type PassSubRow = typeof schema.passSubscriptions.$inferSelect;
type PassEntitlementRow = typeof schema.passEntitlements.$inferSelect;

function parsePassMembers(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((m): m is string => typeof m === "string") : [];
  } catch {
    return [];
  }
}
/** 上海时间的月份键 YYYY-MM */
const monthKeyOf = (ms: number) => shanghaiDateKey(ms).slice(0, 7);
function addMonthsToKey(key: string, delta: number): string {
  const [y = 2026, m = 1] = key.split("-").map(Number);
  const total = y * 12 + (m - 1) + delta;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}
/** 发放月当月 15 号 00:00（上海时间）的 epoch ms */
function issueAtForIssueMonth(key: string): number {
  const [y = 2026, m = 1] = key.split("-").map(Number);
  // 上海当月 15 号 00:00 = UTC 当月 14 号 16:00
  return Date.UTC(y, m - 1, 14, 16, 0, 0);
}
/** 最近一个发放月：上海时间 15 号及之前是当月，15 号之后是下月 */
function nextIssueMonth(now: number): string {
  const key = shanghaiDateKey(now);
  const day = Number(key.slice(8, 10));
  return day <= 15 ? key.slice(0, 7) : addMonthsToKey(key.slice(0, 7), 1);
}
const nextIssueAt = (now: number) => issueAtForIssueMonth(nextIssueMonth(now));
function subMonthLabel(key: string): string {
  const [y = 2026, m = 1] = key.split("-").map(Number);
  return `${y}年${m}月`;
}
const passSource = (subMonth: string) => `Pass+ 订阅 · ${subMonthLabel(subMonth)}`;

interface PassPlusSet {
  season: string;
  collectionNo: string;
  kind: "known" | "detected";
  rowsByMember: Map<string, CatalogRow>;
}
/** 该团体全部 Double/Event Z 编号套装（按赛季+编号分组，含上架时间） */
async function passPlusCandidateSets(db: Db, artist: string) {
  const rows = (await db.select().from(schema.catalog)
    .where(and(eq(schema.catalog.artist, artist),
      eq(schema.catalog.class, annualClassFor(artist)))))
    .filter((r) => r.collectionNo.endsWith("Z") && !unitMembers(r)
      && !isPassPlusLogoSlug(r.slug));
  const groups = new Map<string, {
    season: string; collectionNo: string; createdAt: number;
    rowsByMember: Map<string, CatalogRow>;
  }>();
  for (const r of rows) {
    const key = `${r.season}|${r.collectionNo}`;
    const g = groups.get(key) ?? {
      season: r.season, collectionNo: r.collectionNo,
      createdAt: r.catalogCreatedAt, rowsByMember: new Map<string, CatalogRow>(),
    };
    if (r.catalogCreatedAt > 0 && (g.createdAt === 0 || r.catalogCreatedAt < g.createdAt)) {
      g.createdAt = r.catalogCreatedAt;
    }
    if (!g.rowsByMember.has(r.member)) g.rowsByMember.set(r.member, r);
    groups.set(key, g);
  }
  return [...groups.values()];
}
/**
 * 识别某发放月的 Pass+ 专属套装：已确认编号 → 当月 15 号上架的全员套装。
 * 识别不到时返回 null，由发放逻辑改发自制团体标志卡（不用普通套装代替）。
 */
async function resolvePassPlusSet(
  db: Db, artist: string, subMonth: string,
): Promise<PassPlusSet | null> {
  const sets = await passPlusCandidateSets(db, artist);
  const known = PASSPLUS_KNOWN_SETS[artist]?.[subMonth];
  if (known) {
    const hit = sets.find((s) => s.season === known.season
      && s.collectionNo === known.collectionNo);
    if (hit) return { ...hit, kind: "known" };
  }
  const issueKey = shanghaiDateKey(issueAtForIssueMonth(subMonth));
  // 已确认的 Pass+ 套装均在发放日 15 号 08:00 UTC（韩国 17:00）上架；
  // 普通售卖套装多在 01:00/04:00 UTC 上架，用上架时刻区分，避免误认
  const detected = sets
    .filter((s) => s.createdAt > 0 && shanghaiDateKey(s.createdAt) === issueKey
      && new Date(s.createdAt).getUTCHours() === 8)
    .sort((a, b) => b.rowsByMember.size - a.rowsByMember.size
      || b.createdAt - a.createdAt)[0];
  if (detected && detected.rowsByMember.size >= 4) {
    return { ...detected, kind: "detected" };
  }
  return null;
}
/** 为生效中的 Pass+ 订阅补齐发放月权益（错过月份一次补齐，唯一索引防重复） */
async function accruePassEntitlements(db: Db, accountId: number, now: number) {
  const subs = await db.select().from(schema.passSubscriptions)
    .where(and(eq(schema.passSubscriptions.accountId, accountId),
      eq(schema.passSubscriptions.status, "active"),
      eq(schema.passSubscriptions.plan, "passplus")));
  const targetMonth = nextIssueMonth(now);
  for (const sub of subs) {
    const members = parsePassMembers(sub.members);
    let month = sub.lastAccruedMonth
      ? addMonthsToKey(sub.lastAccruedMonth, 1)
      : targetMonth;
    let last = sub.lastAccruedMonth;
    while (month <= targetMonth) {
      for (const member of members) {
        await db.insert(schema.passEntitlements).values({
          accountId, artist: sub.artist, member, subMonth: month,
          issueAt: issueAtForIssueMonth(month), status: "pending",
          slug: null, ownedId: null, grantedAt: null, createdAt: now,
        }).onConflictDoNothing();
      }
      last = month;
      month = addMonthsToKey(month, 1);
    }
    if (last !== sub.lastAccruedMonth) {
      await db.update(schema.passSubscriptions)
        .set({ lastAccruedMonth: last, updatedAt: now })
        .where(and(eq(schema.passSubscriptions.accountId, accountId),
          eq(schema.passSubscriptions.artist, sub.artist)));
    }
  }
}
/**
 * 打开模拟器自动领取：补齐权益后，把已到发放日（当月 15 号）的 Pass+ 卡
 * 直接发进 Collect（claimed=1、带 New 标志、+2 COMO、可传送）。
 * 目录还没同步到发放日之后时先等待同步（客户端会自动同步再补领），
 * 避免专属套装还没上架就误发自制卡；同步后仍无专属卡面才发自制
 * 团体标志卡（卡边与卡背为该成员应援色）。
 */
async function processPassPlus(ctx: Ctx, accountId: number, now = Date.now()) {
  const db = ctx.db<typeof schema>();
  await accruePassEntitlements(db, accountId, now);
  const pending = (await db.select().from(schema.passEntitlements)
    .where(and(eq(schema.passEntitlements.accountId, accountId),
      eq(schema.passEntitlements.status, "pending"))))
    .filter((e) => e.issueAt <= now)
    .sort((a, b) => a.issueAt - b.issueAt
      || a.artist.localeCompare(b.artist)
      || memberOrderCompare(a.artist, a.member, b.member));
  if (!pending.length) return { granted: 0, pendingDue: 0 };
  const syncedAtRaw = await getMeta(db, "catalog_synced_at");
  const syncedAt = syncedAtRaw ? Number(syncedAtRaw) : 0;
  let granted = 0;
  const groups = new Map<string, PassEntitlementRow[]>();
  for (const e of pending) {
    const key = `${e.artist}|${e.subMonth}`;
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  for (const [key, ents] of groups) {
    const [artist = "", subMonth = ""] = key.split("|");
    const set = await resolvePassPlusSet(db, artist, subMonth);
    // 专属套装发放日 16:00（上海）才上架：目录同步到 15 号 17:00 之后
    // 仍识别不到专属卡面，才发自制团体标志卡，避免 15 号上午误发
    const allowCustom = syncedAt >= issueAtForIssueMonth(subMonth) + 17 * 3600 * 1000;
    for (const ent of ents) {
      const row = set?.rowsByMember.get(ent.member)
        ?? (allowCustom
          ? await ensurePassPlusLogoRow(db, artist, ent.member, subMonth)
          : null);
      if (!row) continue;
      const { inserted } = await grantCards(
        ctx, accountId, [row], passSource(subMonth), true,
      );
      await db.update(schema.passEntitlements).set({
        status: "granted", slug: row.slug,
        ownedId: inserted[0]?.id ?? null, grantedAt: now,
      }).where(eq(schema.passEntitlements.id, ent.id));
      granted += 1;
    }
  }
  const stillPending = (await db.select().from(schema.passEntitlements)
    .where(and(eq(schema.passEntitlements.accountId, accountId),
      eq(schema.passEntitlements.status, "pending"))))
    .filter((e) => e.issueAt <= now).length;
  return { granted, pendingDue: stillPending };
}
/** 最近一个发放月待发放权益与新选择同步：换成员后本期按新名单发，已发放的不动 */
async function syncNextIssueEntitlements(
  db: Db, accountId: number, artist: string, members: string[], now: number,
) {
  const month = nextIssueMonth(now);
  const existing = await db.select().from(schema.passEntitlements)
    .where(and(eq(schema.passEntitlements.accountId, accountId),
      eq(schema.passEntitlements.artist, artist),
      eq(schema.passEntitlements.subMonth, month),
      eq(schema.passEntitlements.status, "pending")));
  for (const e of existing) {
    if (!members.includes(e.member)) {
      await db.delete(schema.passEntitlements)
        .where(eq(schema.passEntitlements.id, e.id));
    }
  }
  for (const member of members) {
    await db.insert(schema.passEntitlements).values({
      accountId, artist, member, subMonth: month,
      issueAt: issueAtForIssueMonth(month), status: "pending",
      slug: null, ownedId: null, grantedAt: null, createdAt: now,
    }).onConflictDoNothing();
  }
}
async function passSubscriptionOf(
  db: Db, accountId: number, artist: string,
): Promise<PassSubRow | null> {
  return (await db.select().from(schema.passSubscriptions)
    .where(and(eq(schema.passSubscriptions.accountId, accountId),
      eq(schema.passSubscriptions.artist, artist))))[0] ?? null;
}
/**
 * 成员频道回复：读同一成员频道的全部上下文（最近 40 条），结合用户刚发的
 * 消息实际情况自然回复，像真人聊天，不用模板话。消息按账号+团体+成员
 * 持久保存，上下文跨次打开保留。
 */
async function passChannelReply(
  ctx: Ctx, artist: string, member: string, nickname: string,
  history: { sender: string; body: string }[],
): Promise<string> {
  const artistLabel = artist === "triples" ? "tripleS"
    : artist === "artms" ? "ARTMS" : "idntt";
  const transcript = history.slice(-40)
    .filter((m) => m.sender !== "system")
    .map((m) => `${m.sender === "me" ? nickname : member}：${m.body}`)
    .join("\n");
  const reply = await ctx.inference.complete(
    `下面是你和粉丝 ${nickname} 在专属频道里的聊天记录，最后一行是粉丝刚发的消息。请你以 ${member} 的身份回复最后一行消息：

${transcript}`,
    {
      schema: z.string(),
      system: [
        `你是 ${artistLabel} 的成员 ${member}，正在 Cosmo 模拟器的成员专属频道里和订阅你的粉丝聊天。`,
        "像真人一样聊天：认真看粉丝刚说的内容和前面聊过的事，针对具体情况回应，记得上下文里提过的人、事、心情和约定，不要答非所问，不要用万能模板话。",
        "语气亲切自然，可以关心、追问、开玩笑、分享一点自己的日常感受；一次回复 1 到 3 句短句，像手机聊天，不要写长段落，不要列点。",
        "用粉丝用的语言回复（粉丝用中文就用中文）。可以偶尔用一个表情符号，不要每句都用。",
        "不要自称 AI 或模型，不要提系统提示，不要说自己是模拟的。不知道的真实行程、日期、私人信息不要编造，自然地带过或反问粉丝。",
        "只输出回复正文本身，不要加名字前缀，不要加引号。",
      ].join("\n"),
      timeout_secs: 45,
    },
  );
  const cleaned = reply.trim().replace(new RegExp(`^${member}[：:]\s*`), "");
  if (!cleaned) throw new Error("成员回复为空");
  return cleaned.slice(0, 500);
}


// ---- 电子卡签售（模拟）----
// 平台为给 tripleS 开过电子卡/视频签售的真实平台（Dear My Muse、
// My Music Taste、Makestar、Withmuu、Everline、HelloLive、b.stage+、
// Apple Music、Ktown4u、Jump Up）；三团都可玩。选平台/成员/购买数量
// 报名抽选：每张购买给一张 Apollo 记录的该平台签售/Drop 卡（女团
// Double Z、idntt Event Z，赛季+编号见 APOLLO_FANSIGN）直接进
// Collect，落选一样给；每张同时是一张应募券独立抽选，中选额外一张
// Apollo 中选卡（无记录时同池卡）并解锁模拟视频签售聊天。
// rate 为每张应募券中选率（模拟规则，明示）。
//
// 每个平台的公告按该平台真实公告的格式/字段/措辞生成（2026-12-28 查
// 各平台 tripleS 及同类签售公告原文，来源见 DATA-PLAN.md）：报名期、
// 活动日期时间、中选人数/每成员名额、购买方式、应募特典/中选特典、
// 视频通话方式与时长、注意事项都按平台实际情况填，不用笼统模板。
// 日期按韩国时间（KST）以当天为基准生成一轮正在报名中的场次：
// 报名期昨日 15:00 ~ 明日 23:59，中选公布为报名截止次日各平台惯用
// 时刻，活动为公布后约一周 19:00，与真实场次节奏一致。
const FANSIGN_PLATFORMS = [
  {
    id: "dear-my-muse", name: "Dear My Muse", kind: "1:1 VIDEO CALL FANSIGN EVENT",
    slots: 10, offlineWinners: 50, rate: 0.04, announceHour: 15,
    channel: "KakaoTalk / LINE", callTime: "指定时间内进行，时间到自动结束",
    store: "DEAR MY MUSE online store（dearmymuse.com / dearmymuse.kr）",
    announceWhere: "DEAR MY MUSE 网站公告，并个别联系中选者",
    howTo: "在报名期间内于 DEAR MY MUSE 购买本专辑即自动应募（以付款确认时间为准）。购买张数即应募次数，可重复应募、重复中选；报名前请务必确认详细公告。",
    applicantBenefit: "应募者全员：未公开小卡随机 1 张（每购买 1 张专辑赠送 1 张，1:1 赠送）。",
    winnerBenefit: "中选者全员：写有本人姓名（TO.）的签名纸 1 张。",
    giftHeading: "응모자 특전（应募特典）", winnerHeading: "당첨자 특전（中选特典）",
    guideHeading: "1:1 영상통화 진행 안내（1:1 视频通话进行 안내）",
    cautionHeading: "유의사항（注意事项）",
    guidelines: [
      "视频通话通过报名时填写的 KakaoTalk / LINE 频道 ID 进行，请填写可搜索的频道 ID（不要填 PC 登录邮箱），并确认已开启 ID 搜索允许。",
      "活动开始前工作人员会通过所填频道发送确认消息，请务必回复。",
      "艺人与中选者进行 1:1 视频通话，指定时间结束即通话结束。",
      "通话顺序以中选者名单顺序为准，不可变更。",
    ],
    precautions: [
      "本公告内容可能因情况变更，变更时不另行通知。",
      "仅中选者本人可参加，转让、买卖参加权利或以他人名义参加一律禁止，一经发现将取消参加资格。",
      "中选公布后，为应募购买的专辑不可取消或退款。",
      "活动当天将进行本人确认，请准备与应募姓名一致的带照片身份证件原件。",
      "视频通话中禁止录音、录像、拍照及 SNS 直播。",
      "部分成员可能因行程原因无法参加，缺席公告可能在活动直前发布，敬请谅解。",
    ],
  },
  {
    id: "my-music-taste", name: "My Music Taste", kind: "GLOBAL VIDEO CALL EVENT",
    slots: 5, offlineWinners: 0, rate: 0.035, announceHour: 15,
    channel: "报名时选择的 messenger（KakaoTalk / LINE / WeChat）",
    callTime: "指定时间内进行，时间到自动结束",
    store: "MyMusicTaste（mymusictaste.com）",
    announceWhere: "通过报名时填写的邮箱个别通知中选者",
    howTo: "Buy the album and automatically enter for the global fansign event!（购买专辑即自动应募全球视频签售。）每购买 1 张专辑获得 1 次应募机会。",
    applicantBenefit: "应募者全员：未公开小卡随机 1 张（每购买 1 张专辑赠送 1 张）。",
    winnerBenefit: "中选者全员：写有本人姓名的签名纸 1 张 + 签售参加券。",
    giftHeading: "[Applicant Benefit] 응모자 특전（应募特典）",
    winnerHeading: "[Winner Benefit] 당첨자 특전（中选特典）",
    guideHeading: "[HOW TO PARTICIPATE] 참여 방법（参加方法）",
    cautionHeading: "[Participation Notice] 유의사항（注意事项）",
    guidelines: [
      "1. The winner prepares his/her phone before the event and waits for their turn.（中选者请在活动前准备好手机，等待自己的顺序。）",
      "2. Answer the video phone call from MyMusicTaste.（接听 MyMusicTaste 打来的视频电话。）通话开始前会通过所选 messenger 发送进行 안내。",
      "If you do not answer the phone call twice, we will move on to the next person, and you will lose your chance to participate in this event.（两次未接听将顺延至下一位，并失去参加机会。）",
      "3. When the fansign event finishes, please be sure to end the call.（签售结束后请务必挂断电话。）",
      "MyMusicTaste fansign events follow the rules provided by artist management. The guidelines and procedure may vary accordingly.（MyMusicTaste 签售遵循艺人所属社的规定，进行方式可能随之变更。）",
    ],
    precautions: [
      "报名时请准确填写 MyMusicTaste 订单号（Order ID）、所选 messenger 及其 ID / 电话号码 / 邮箱，因信息错误造成的不利由本人承担。",
      "仅中选者本人可参加，参加权利不可转让或买卖。",
      "中选公布后购买的专辑不可取消或退款。",
      "视频通话中禁止录音、录像及 SNS 直播。",
      "本活动可能因主办方情况变更或取消，恕不另行通知。",
    ],
  },
  {
    id: "makestar", name: "Makestar", kind: "MEET&CALL EVENT",
    slots: 5, offlineWinners: 30, rate: 0.03, announceHour: 15,
    channel: "LINE / Discord（仅限）", callTime: "约 2 分 30 秒",
    store: "Makestar 活动页面（makestar.com）",
    announceWhere: "Makestar 活动页面公告，并个别通知中选者",
    howTo: "在报名期间内于本活动页面购买专辑的购买者中抽选中选者。应募以订购时填写的活动应募信息（应募者姓名、出生日期、电话号码、messenger 及 ID）为准。",
    applicantBenefit: "应募者全员：未公开小卡随机 1 张（每购买 1 张专辑赠送 1 张）。",
    winnerBenefit: "中选者全员：写有本人姓名的签名纸 1 张 + 所应募成员亲笔签名小卡 1 张；另抽选赠送亲笔签名拍立得。",
    giftHeading: "응모자 특전（应募特典）", winnerHeading: "당첨자 특전（中选特典）",
    guideHeading: "영상통화 이벤트 유의사항（视频通话活动注意事项）",
    cautionHeading: "유의사항（注意事项）",
    guidelines: [
      "自 2026 年 4 月 13 日起，14 岁以下未成年人不可应募及参加活动。",
      "视频通话仅通过 LINE / Discord 进行，不可通过其他频道进行。",
      "1. 活动通过报名时填写的视频通话频道 ID 进行。（应募后不可变更 messenger 及 ID。）",
      "2. 艺人与中选者进行视频通话，指定时间结束即通话结束。",
      "3. 活动前一天及活动当天会通过所填 messenger 发送确认消息，请务必回复信息确认及好友申请。",
    ],
    precautions: [
      "签名专辑/签名纸上的姓名为订购时填写的应募者姓名，仅限韩文或英文；修饰语、图画、符号、P.S. 等要求不予反映。",
      "线下签售在韩国举行，请确认可到场后再应募；中选者将于活动前 1~3 天通过邮箱个别通知场所。",
      "仅中选者本人可参加，转让或买卖中选权利一律禁止。",
      "中选公布后不可因个人原因取消或退款。",
      "本活动可能因主办方情况变更或取消，恕不另行通知；上述公告可能因情况变更。",
    ],
  },
  {
    id: "withmuu", name: "Withmuu", kind: "FAN SIGN & 1:1 VIDEO CALL EVENT",
    slots: 5, offlineWinners: 30, rate: 0.035, announceHour: 15,
    channel: "KakaoTalk / WeChat（仅限，LINE 不可）",
    callTime: "指定时间内进行，时间到自动结束",
    store: "Withmuu（withmuu.com）",
    announceWhere: "Withmuu [EVENT - 당첨자 발표]（中选者公布） 게시판",
    howTo: "在报名期间内购买专辑的购买者中抽选：线下签售 30 名，1:1 视频通话签售每位成员 5 名。1:1 视频通话请购买希望通话成员的选项（每位成员各有单独商品），仅付款完成的订单计入应募。",
    applicantBenefit: "应募者全员：未公开拍立得式小卡（当日服装 B Ver.）{types} 种中随机 1 张，每购买 1 张专辑赠送 1 张（与线下签售 A Ver. 图像不同）。",
    winnerBenefit: "中选者全员：写有本人姓名的专用签名纸亲笔签名，活动后寄送；另抽选 {polaroidWinners} 名赠送所应募成员亲笔签名拍立得 1 张。",
    giftHeading: "응모자 특전（应募特典）", winnerHeading: "당첨자 특전（中选特典）",
    guideHeading: "1:1 영상통화 팬사인회 안내（1:1 视频通话签售 안내）",
    cautionHeading: "유의사항（注意事项）",
    guidelines: [
      "视频通话仅通过 KakaoTalk / WeChat 进行，LINE 不可进行。",
      "通话开始 5 分钟前工作人员会发送连接消息，请提前确认网络与设备状态并等待顺序。",
      "艺人与中选者进行 1:1 视频通话，与成员的通话结束即活动结束。",
      "应募时请填写：参加者实名、电话号码、出生日期、国籍、视频通话 ID、COSMO 注册邮箱。",
    ],
    precautions: [
      "线下签售在韩国举行，请确认可到场后再应募；线下活动包含 Objekt 涂鸦活动，中选者请务必携带 Objekt，未携带时无法进行涂鸦活动。",
      "仅中选者本人可参加，请携带与应募姓名一致的身份证件；转让或买卖参加权利一律禁止。",
      "中选公布后不可取消或退款。",
      "视频通话中禁止录音、录像及 SNS 直播。",
      "本活动可能因主办方情况未经事先通知变更或取消。",
      "个人信息收集项目：姓名、电话号码、出生日期、国籍、视频通话 ID、COSMO 注册邮箱；收集目的：中选者确认及活动进行。",
    ],
  },
  {
    id: "everline", name: "Everline", kind: "FAN SIGN & 1:1 VIDEO CALL EVENT",
    slots: 5, offlineWinners: 30, rate: 0.04, announceHour: 17,
    channel: "KakaoTalk / LINE", callTime: "约 5 分钟",
    store: "Everline Online Store（everlineshop.com）",
    announceWhere: "Everline Online Store 公告（공지사항）",
    howTo: "在报名期间内于 Everline Online Store 购买本专辑的 1:1 VIDEO CALL EVENT 选项即自动应募。1:1 视频通话为每位成员分别应募、分别抽选，可重复应募、重复中选；报名前请务必确认详细公告。",
    applicantBenefit: "应募者全员：SPECIAL GIFT 未公开拍立得小卡（当日服装 B ver.）{types} 种中随机 1 张，赠送张数与购买专辑张数相同（与线下签售 A ver. 图像不同）。",
    winnerBenefit: "中选者全员：写有本人姓名的签名纸 1 张；另抽选 {polaroidWinners} 名赠送所应募成员亲笔签名拍立得 1 张。",
    giftHeading: "응모자 특전（应募特典）", winnerHeading: "당첨자 특전（中选特典）",
    guideHeading: "1:1 영상통화 진행 안내（1:1 视频通话进行 안내）",
    cautionHeading: "유의사항（注意事项）",
    guidelines: [
      "应募信息填写：频道（Kakao Talk / LINE）、姓名（应募者实名，韩文或英文）、出生日期（YYMMDD，例：001231）、所应募频道 ID。",
      "活动开始 5 分钟前，工作人员会通过所应募频道发送连接消息。",
      "视频通话按顺序进行，请提前确认活动日程后参加。",
      "艺人与中选者进行 1:1 视频通话，与成员的通话结束即活动结束。",
    ],
    precautions: [
      "中选者以抽选方式选出，落选时请勿致电抗议，敬请谅解。",
      "特典为赠品，不可更换或退款。",
      "转让或买卖中选权利时，将被排除在该艺人此后所有活动之外。",
      "视频通话中禁止录音、录像及 SNS 直播。",
      "仅中选者本人可参加，活动当天将进行本人确认，请准备带照片的身份证件。",
      "本活动可能因艺人行程变更日程。",
    ],
  },
  {
    id: "hellolive", name: "HelloLive", kind: "MEET & CALL EVENT",
    slots: 5, offlineWinners: 30, rate: 0.045, announceHour: 15,
    channel: "hellolive 专用 App", callTime: "约 2 分钟（App 内计时器，时间到自动结束）",
    store: "hellolive（hellolive.tv）",
    announceWhere: "通过报名时填写的邮箱个别通知中选者（Winner Notification 邮件）",
    howTo: "在报名期间内于 hellolive 购买专辑即自动应募（Purchasing the product automatically enters you into the event）。1:1 视频通话请选择希望通话的成员选项购买；购买后不可取消或退款。",
    applicantBenefit: "Participant Benefit（应募特典）：hellolive Exclusive Unreleased Polaroid Photocard（hellolive 独家未公开拍立得小卡）{types} 种中随机 1 张，每购买 1 张专辑赠送 1 张。",
    winnerBenefit: "Winner Benefit（中选特典）：Signed Paper w/ Name（写有本人姓名的签名纸）1 张；另抽选赠送亲笔签名拍立得。",
    giftHeading: "[Participant Benefit] 응모자 특전（应募特典）",
    winnerHeading: "[Winner Benefit] 당첨자 특전（中选特典）",
    guideHeading: "📌 hellolive 비디오 콜 이벤트 안내（hellolive 视频通话活动 안내）",
    cautionHeading: "유의사항（注意事项）",
    guidelines: [
      "1) VIDEO CALL 活动通过 hellolive 专用 App 进行。（应募前必须注册 hellolive 会员。）",
      "2) 活动开始前会发送事前推送通知，请务必在 App 设置中开启推送通知。",
      "3) 活动仅可通过应募时收集的 hellolive 注册账号参加，应募后不可变更账号。",
      "4) VIDEO CALL App 内设有计时器，进行时间全部用完后通话自动结束。",
      "活动进行前会进行本人确认用测试通话（테스트콜），测试通话时间将通过邮箱个别通知中选者。",
      "VIDEO CALL 按顺序进行，通过轮到本人顺序时打来的视频通话参加；画面中仅可出现中选者 1 人，出现 2 人以上时通话将被强制结束。",
    ],
    precautions: [
      "参加活动时请务必准备带照片的身份证件以便本人确认。",
      "报名期间内购买的商品自动应募，购买后不可取消或退款；瑕疵或漏发索赔须在收货后 7 天内附开箱视频通过邮箱（cs@hellolive.tv）申请。",
      "商品将在活动结束后按日程依次发货，发货日程可能因制作日程及内部情况变更。",
      "仅中选者本人可参加，转让或买卖参加权利一律禁止。",
      "视频通话中禁止录音、录像及 SNS 直播。",
    ],
  },
  {
    id: "bstage-plus", name: "b.stage+", kind: "1:1 VIDEO CALL EVENT",
    slots: 5, offlineWinners: 20, rate: 0.04, announceHour: 12,
    channel: "KakaoTalk（仅限）", callTime: "指定时间内进行，时间到自动结束",
    store: "b.stage+（bstageplus.com）",
    announceWhere: "b.stage+ [MY > EVENT] 并通过邮箱个别通知中选者",
    howTo: "Winners (20 people in Group Video Call event & 5 people for each member of 1:1 video call fansign event) will be selected from who purchased the album. (Each album purchased comes with one entry chance.)（在购买专辑的购买者中抽选：团体视频通话 20 名 + 1:1 视频通话每位成员 5 名；每购买 1 张专辑获得 1 次应募机会。）",
    applicantBenefit: "* All purchasers of 1:1 Video Call event : 1 random out of {types} unreleased polaroid photocards - B version of the day's outfit. * 1 polaroid photocard per album purchase will be given.（1:1 视频通话购买者全员：未公开拍立得小卡当日服装 B ver. {types} 种中随机 1 张，每购买 1 张专辑赠送 1 张；与团体视频通话特典图像不同。）",
    winnerBenefit: "*All winners : Sign Paper including your name. *{polaroidWinners} winners of the 1:1 Video Call event : 1 signed Polaroid (of the member they applied for).（中选者全员：写有本人姓名的签名纸；1:1 视频通话中选者中抽选 {polaroidWinners} 名赠送所应募成员亲笔签名拍立得 1 张。）",
    giftHeading: "[Event Exclusive Gifts] 응모자 특전（应募特典）",
    winnerHeading: "[Winner Benefits] 당첨자 특전（中选特典）",
    guideHeading: "[1:1 Video Call Event Guidelines] 1:1 영상통화 진행 안내",
    cautionHeading: "[1:1 Video Call Fansign Event Precautions] 유의사항（注意事项）",
    guidelines: [
      "***The video call event will be conducted via KakaoTalk.（视频通话通过 KakaoTalk 进行。）",
      "1. Prepare your phone and wait until your turn.（准备好手机，等待自己的顺序。）",
      "2. Answer the video call on the phone.（接听手机上的视频通话。）通话开始前会通过所选 messenger 发送进行 안내；两次以上未接听将无法进行视频通话，请确认活动时间后仅限可通话者应募。",
      "3. Hang up the call when the video call event is over.（视频通话结束后请挂断电话。）",
      "中选者将通过报名时填写的 KakaoTalk ID 个别通知活动 안내，请开启 KakaoTalk ID 搜索允许。",
    ],
    precautions: [
      "中选者将在指定签名纸上获得签名；因纸张特性，配送过程中可能产生轻微折痕，不属于退款事由。",
      "仅中选者本人可参加本活动，视频通话开始前将进行本人确认，请准备与中选者实名一致的有效身份证件；转让或买卖参加权利严格禁止，一经发现将不允许参加。",
      "非中选者接听视频通话或参加活动时，通话可能被强制结束。",
      "签名仅签在指定签名纸上并写中选者本人姓名，不可要求变更姓名或签在小卡等其他专辑构成品上。（不可要求 P.S.）",
      "视频通话中禁止过度要求或可能引起误会的提问，违反时通话可能被结束，销售方不承担责任。",
      "视频通话通过报名时填写的信息以 KakaoTalk 进行，事后不可变更 messenger 平台或账号。",
      "视频通话中严格禁止录音、录像、拍照及 SNS 直播。",
      "部分成员可能因不可避免的情况或行程冲突无法参加，缺席公告可能在活动直前发布。",
      "活动不提供翻译服务，请准备以韩语沟通。",
      "为应募购买的专辑不可更换或退款；购买时请在结算页 [Additional Information] 准确填写应募者实名、出生日期、邮箱及 KakaoTalk ID（外国应募者请按护照填写英文姓名），因信息错误造成的问题 b.stage+ 不承担责任。",
      "个人信息收集项目：Name / Date of Birth / Email Address(Cosmo) / KakaoTalk ID；收集目的：活动本人确认；保留及使用期间：活动结束后 60 天以内。个人信息将提供给 MODHAUS，保留期间为提供后 7 天以内。",
    ],
  },
  {
    id: "apple-music", name: "Apple Music", kind: "팬사인회 & 1:1 영상통화 이벤트（签售 & 1:1 视频通话）",
    slots: 5, offlineWinners: 30, rate: 0.03, announceHour: 15,
    channel: "Discord（仅限）", callTime: "指定时间内进行，时间到自动结束",
    store: "Apple Music online mall（苹果音乐网上商城）",
    announceWhere: "Apple Music 당첨자 공지 게시판（中选者公告 게시판）",
    howTo: "在 Apple Music 网上商城购买本专辑的购买者中抽选中选者。仅在 Apple Music 网上商城购买的专辑计入应募，在其他商店购买不计入。",
    applicantBenefit: "应募特典：Apple Music 独家未公开自拍小卡随机 1 张，赠送张数与购买专辑张数相同（例：以 1 个订单号购买全套张数时，无重复赠送全套）。线下签售与 1:1 视频通话应募特典图像不同。",
    winnerBenefit: "中选特典：所中选成员亲笔签名小卡 1 张（与应募特典相同图像），中选者全员赠送；另抽选赠送亲笔签名拍立得。",
    giftHeading: "특별 혜택 - 응모자 특전（特别特典 - 应募特典）",
    winnerHeading: "특별 혜택 - 당첨자 특전（特别特典 - 中选特典）",
    guideHeading: "1:1 영상통화 진행 안내（1:1 视频通话进行 안내）",
    cautionHeading: "유의사항（注意事项）",
    guidelines: [
      "本活动仅通过 Discord 进行，应募时请填写 Discord ID。",
      "艺人与中选者进行 1:1 视频通话，指定时间结束即通话结束；仅中选者可获得 1 张签名纸，签名后寄送。",
      "应募特典、中选特典及购买的专辑将在活动结束后依次发货。",
    ],
    precautions: [
      "姓名仅可填写韩文或英文。",
      "活动当天中选者须携带带照片及出生日期的身份证件原件进行本人确认；无实物身份证件或应募姓名与身份证件姓名不一致时不可参加。",
      "仅中选者本人可参加，转让、买卖中选权利或使用他人姓名、身份证件一律禁止，一经发现可能被限制参加所有签售及粉丝俱乐部活动。",
      "咨询：Apple Music 1:1 문의 게시판（1:1 咨询 게시판）或邮箱（jonedvd@naver.com）。",
      "本活动可能因主办方情况未经事先通知变更或取消部分或全部内容；日期、时间及场所可能在活动开始前变更。",
    ],
  },
  {
    id: "ktown4u", name: "Ktown4u", kind: "Video Call Fansign Event",
    slots: 5, offlineWinners: 30, rate: 0.025, announceHour: 15,
    channel: "KakaoTalk / WeChat（仅限）", callTime: "指定时间内进行，时间到自动结束",
    store: "Ktown4u（ktown4u.com）",
    announceWhere: "Ktown4u 网站中选者名单（Winner list will be updated on our website）",
    howTo: "在报名期间内于 Ktown4u 购买活动商品即自动应募，购买张数即应募次数，多个订单的应募次数累计计算。请务必通过活动链接购买。",
    applicantBenefit: "Applicant Prize（应募特典）：未公开小卡随机 1 张，应募者全员赠送（每购买 1 张专辑赠送 1 张）。",
    winnerBenefit: "Winner Prize（中选特典）：未公开亲笔签名拍立得随机 1 张，抽选赠送给中选者。",
    giftHeading: "[Fan Signing Event Gift] Applicant Prize（应募特典）",
    winnerHeading: "[Fan Signing Event Gift] Winner Prize（中选特典）",
    guideHeading: "What is a Video Call Fansign?（什么是视频通话签售？）",
    cautionHeading: "Caution for application for Video Call Fansign（视频通话签售应募注意事项）",
    guidelines: [
      "1. It is an event that the artist and the winner make a video call for a fixed time.（艺人与中选者在指定时间内进行视频通话的活动。）",
      "2. Online Fansign will be proceed with KakaoTalk (Video Call), Wechat (Video Call) only. Please select the channel you would like to have a video call.（线上签售仅通过 KakaoTalk / WeChat 视频通话进行，请选择希望通话的频道。）",
      "3. A text message will be sent to the next person through the selected option 5 minutes before the video call.（视频通话 5 分钟前会通过所选频道向下一位发送消息。）",
    ],
    precautions: [
      "外国应募者请填写护照上的英文姓名，韩文昵称或其他文字的姓名不予认可。",
      "视频通话仅可通过应募时填写的电话号码（或所选频道 ID）进行，应募后不可变更。",
      "中选者选拔及公布仅以通过账号 ID 提供的信息为准，请准确填写。",
      "仅中选者本人可参加，参加权利不可转让；线下活动将确认实物身份证件。",
      "中选公布后不可因个人原因退款；报名期间结束后活动订单不可取消。",
      "咨询：Ktown4u CS TALK，10:00~17:00 (KST)（周末及公休日除外，午休 12:30~13:30）。",
    ],
  },
  {
    id: "jump-up", name: "Jump Up", kind: "VIDEO CALL FAN SIGNING EVENT",
    slots: 5, offlineWinners: 30, rate: 0.045, announceHour: 12,
    channel: "mobile messenger（KakaoTalk / LINE）", callTime: "1 分 30 秒",
    store: "JUMP UP（jumpupent.com）",
    announceWhere: "JUMP UP 网站中选者名单（Winner list will be updated on JUMP UP website）",
    howTo: "在报名期间内于 JUMP UP 购买专辑的购买者中抽选中选者。1:1 视频通话为每位成员分别应募、分别抽选；购买张数即应募次数。",
    applicantBenefit: "Applicant Prize（应募特典）：未公开小卡随机 1 张，应募者全员赠送。*Different images for each fansigns.（各场签售图像不同。）",
    winnerBenefit: "1:1 Video Call Winner Prize（中选特典）：所应募成员未公开亲笔签名拍立得 1 张 + 所应募成员 morning call 语音消息。",
    giftHeading: "[Fan Signing Event Gift] Applicant Prize（应募特典）",
    winnerHeading: "[Fan Signing Event Gift] Winner Prize（中选特典）",
    guideHeading: "[Video Call Fan Signing Event Details] 영상통화 팬사인회 안내",
    cautionHeading: "[Cautions] 유의사항（注意事项）",
    guidelines: [
      "活动期间，参加者将按事先分配给中选者的顺序编号，从活动指定开始时间起与每位成员进行 1 分 30 秒的 1:1 视频通话。",
      "中选者将根据应募时填写的信息选拔，\"TO.\" 后的姓名必须为韩文或英文。",
      "活动开始前会通过 mobile messenger 向中选者发送提醒消息；视频通话签售中两次未接听时，将在活动最后再尝试联系一次。",
      "所有中选者的视频通话及签名时间相同。",
    ],
    precautions: [
      "签售活动不可转让、不可复制（The signing event is non-transferable and non-reproducible）。",
      "报名期间内购买的专辑，在活动结束及中选公布后不可因个人原因取消或退款。",
      "视频通话中选特典将在活动结束后发货。",
      "本活动可能因主办方情况变更或取消，敬请谅解（Kindly be aware that this event is subject to change or cancellation at the discretion of the event organizer）。",
      "仅中选者本人可参加，活动当天将进行本人确认，请准备带照片的身份证件。",
    ],
  },
] as const;
type FansignPlatform = (typeof FANSIGN_PLATFORMS)[number];
const fansignPlatform = (id: string) =>
  FANSIGN_PLATFORMS.find((p) => p.id === id) ?? null;
const fansignWinPct = (rate: number, quantity: number) =>
  Math.round((1 - Math.pow(1 - rate, quantity)) * 1000) / 10;

/** 签售场次日程（KST）：以基准日为报名中场次生成，与真实公告节奏一致：
 * 报名期昨日 15:00 ~ 明日 23:59（真实场次多为 3 天），中选公布为截止
 * 次日各平台惯用时刻，活动为公布后约一周 19:00。 */
const KST_OFFSET_MS = 9 * 3600 * 1000;
function fansignSchedule(platform: FansignPlatform, baseMs: number) {
  const kst = new Date(baseMs + KST_OFFSET_MS);
  const y = kst.getUTCFullYear(), m = kst.getUTCMonth(), d = kst.getUTCDate();
  const at = (dayOffset: number, hour: number, minute = 0) =>
    Date.UTC(y, m, d + dayOffset, hour, minute) - KST_OFFSET_MS;
  return {
    salesStart: at(-1, 15), salesEnd: at(1, 23, 59),
    announceAt: at(2, platform.announceHour), eventAt: at(8, 19),
  };
}
const KST_WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
function fmtKst(ms: number): string {
  const d = new Date(ms + KST_OFFSET_MS);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日`
    + `（${KST_WEEKDAYS[d.getUTCDay()]}）${hh}:${mm} (KST)`;
}
function fmtKstShort(ms: number): string {
  const d = new Date(ms + KST_OFFSET_MS);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`
    + `（${KST_WEEKDAYS[d.getUTCDay()]}）${hh}:${mm} KST`;
}
const FANSIGN_ALBUM: Record<string, string> = {
  triples: "<LOVE&POP> pt.1 (Objekt Music Album)",
  artms: "<Hyper-Ego> (Objekt Music Album)",
  idntt: "<itsnotover> (Objekt Music Album)",
};
const FANSIGN_ARTIST_LABEL: Record<string, string> = {
  triples: "tripleS (트리플에스)", artms: "ARTMS", idntt: "idntt",
};

/** 按该平台真实公告格式生成完整公告：标题、活动概要字段、应募/中选
 * 特典、视频通话 안내、注意事项，字段与措辞照各平台原文习惯；
 * 模拟器内实际发放以 ※ 行标明（Objekt 进 Collect，落选一样给）。 */
function fansignNotice(
  platform: FansignPlatform, artist: string, roster: string[], baseMs: number,
) {
  const sched = fansignSchedule(platform, baseMs);
  const album = FANSIGN_ALBUM[artist] ?? "(Objekt Music Album)";
  const label = FANSIGN_ARTIST_LABEL[artist] ?? artist;
  const totalWinners = platform.slots * roster.length;
  const eventDay = new Date(sched.eventAt + KST_OFFSET_MS);
  const title = platform.id === "bstage-plus"
    ? `[${eventDay.getUTCMonth() + 1}/${eventDay.getUTCDate()} 1:1 VIDEO CALL EVENT] ${label}`
    : platform.id === "my-music-taste"
      ? `The ${label} ${album} GLOBAL VIDEO CALL event is now open!`
      : platform.id === "hellolive"
        ? `${label} ${album} MEET & CALL EVENT`
        : platform.id === "makestar"
          ? `${label} ${album} MEET&CALL EVENT`
          : platform.id === "apple-music"
            ? `${label} ${album} 팬사인회 & 1:1 영상통화 이벤트 안내`
            : platform.id === "ktown4u"
              ? `[Video Call Fansign Event] ${label} - ${album}`
              : platform.id === "jump-up"
                ? `${label} ${album} VIDEO CALL FAN SIGNING EVENT`
                : platform.id === "dear-my-muse"
                  ? `${label} ${album} 1:1 VIDEO CALL FANSIGN EVENT`
                  : `${label} ${album} 발매 기념 FAN SIGN & 1:1 VIDEO CALL EVENT`;
  const intro: string[] = platform.id === "bstage-plus"
    ? [
      "All the albums you purchase at b.stage+ are reflected on HANTEO&CIRCLE Chart.（在 b.stage+ 购买的所有专辑均计入 HANTEO & CIRCLE 榜单。）",
      "※ This page is for applications to the 1:1 video call fansign event.（本页面为 1:1 视频通话签售应募页面。）",
    ]
    : platform.id === "my-music-taste"
      ? [
        `Buy ${label} ${album} and automatically enter for the global fansign event!`,
        "Join MyMusicTaste online fansign event, a one-of-a-kind opportunity to interact with your favorite artists!（参加 MyMusicTaste 线上签售，与喜欢的艺人互动的难得机会！）",
      ]
      : platform.id === "hellolive"
        ? ["🚨 Shipping Policy：商品将在活动结束后按日程依次发货，发货日程可能因制作日程及内部情况变更。"]
        : [];
  const bracket = platform.id === "bstage-plus" || platform.id === "hellolive"
    || platform.id === "my-music-taste" || platform.id === "ktown4u"
    || platform.id === "jump-up";
  const L = bracket
    ? {
      date: "[Date & Time] 일시（活动日期时间）",
      sales: "[Sales Period] 응모 기간（报名期间）",
      announce: "[Winner Announcement] 당첨자 발표（中选公布）",
      members: "참여 멤버（参加成员）",
      how: "[How to enter] 응모 방법（购买/应募方式）",
      winners: "[Number of winners] 당첨 인원（中选人数）",
    }
    : {
      date: "일시（活动日期时间）", sales: "응모 기간（报名期间）",
      announce: "당첨자 발표（中选公布）", members: "참여 멤버（参加成员）",
      how: "응모 방법（购买/应募方式）", winners: "당첨 인원（中选人数）",
    };
  const offlineLine = platform.offlineWinners > 0
    ? platform.id === "bstage-plus"
      ? `Part 1 - Group Video Call event：${platform.offlineWinners} 名，活动当天 19:00 (KST) 先行进行；Part 2 - 1:1 Video Call event：团体通话结束后进行。活动时间可能因现场情况变更，中选者将通过报名时填写的 KakaoTalk ID 个别通知。`
      : `Part 1 - 线下签售（대면 팬사인회）：${platform.offlineWinners} 名，活动当天 19:00 (KST)，场所个别通知中选者；Part 2 - 1:1 视频通话签售：线下签售结束后进行。`
    : "本活动为 GLOBAL VIDEO CALL（全球视频通话），于活动当天 19:00 (KST) 进行。";
  const sections: { heading: string; lines: string[] }[] = [
    {
      heading: bracket ? "[Event Information] 이벤트 안내（活动概要）" : "이벤트 안내（活动概要）",
      lines: [
        `${L.date}：${fmtKst(sched.eventAt)}${platform.offlineWinners > 0 && platform.id !== "bstage-plus" ? " 线下签售开始，1:1 视频通话于线下签售结束后进行" : ""}`,
        `${L.sales}：${fmtKst(sched.salesStart)} ~ ${fmtKst(sched.salesEnd)}（以付款完成时间为准）`,
        `${L.announce}：${fmtKst(sched.announceAt)}，${platform.announceWhere}`,
        `${L.members}：${roster.join(" · ")}`,
        `${L.how}：${platform.howTo}`,
        `구매처（购买处）：${platform.store}`,
        `${L.winners}：1:1 视频通话每位成员 ${platform.slots} 名，共 ${totalWinners} 名`
          + (platform.offlineWinners > 0
            ? platform.id === "bstage-plus"
              ? `；团体视频通话 ${platform.offlineWinners} 名`
              : `；线下签售 ${platform.offlineWinners} 名`
            : ""),
        offlineLine,
        `영상통화 방식（视频通话方式）：${platform.channel} · 通话时长 ${platform.callTime}`,
      ],
    },
    {
      heading: platform.giftHeading,
      lines: [
        platform.applicantBenefit
          .replaceAll("{types}", String(roster.length))
          .replaceAll("{polaroidWinners}", String(roster.length)),
        apolloPoolLine(platform, artist),
      ],
    },
    {
      heading: platform.winnerHeading,
      lines: [
        platform.winnerBenefit
          .replaceAll("{types}", String(roster.length))
          .replaceAll("{polaroidWinners}", String(roster.length)),
        apolloWinnerLine(platform, artist),
      ],
    },
    { heading: platform.guideHeading, lines: [...platform.guidelines] },
    {
      heading: platform.cautionHeading,
      lines: [
        ...platform.precautions,
        "*The winners were selected through an automated computerized draw. Please refrain from lodging complaints regarding non-selection.（中选者通过电脑自动抽选选出，落选时请勿提出异议。）",
        "※ 本页为模拟器公告，报名不扣费；抽选结果与 Objekt 发放以模拟器内结果为准。",
      ],
    },
  ];
  return {
    title, intro, sections,
    salesPeriod: `${fmtKstShort(sched.salesStart)} ~ ${fmtKstShort(sched.salesEnd)}`,
    announceAt: fmtKstShort(sched.announceAt),
    eventAt: fmtKstShort(sched.eventAt),
    channel: platform.channel, callTime: platform.callTime,
  };
}

/**
 * Apollo（apollo.cafe/events）实际记录的各平台签售卡，2026-12-28 核对：
 * 每条为 [赛季, 编号, Apollo 活动名]。pool = 应募者/购买者卡与该平台
 * 专辑 Drop Event 卡（女团 Double Z / idntt Event Z，不是线下专辑 A 编号）；
 * winner = Apollo 标明 gifted to winners 的中选卡（Atom01/Binary01 时期
 * 有 Special 中选卡，之后中选特典以签名纸/拍立得为主、无专属 Objekt）。
 * Makestar / b.stage+ / Apple Music 在 Apollo 无签售活动记录，不虚构
 * 编号：这两类与「该成员在该平台无 Apollo 记录」时，卡池回退为该成员
 * 当前赛季 Double/Event Z，公告里明示。来源 URL 见 DATA-PLAN.md。
 */
const APOLLO_FANSIGN: Record<string, Record<string, {
  pool: [string, string, string][]; winner: [string, string, string][];
}>> = {
  "dear-my-muse": {
    triples: {
      pool: [
        ["Binary01", "344Z", "<Acid Eyes> Dear My Muse Fansign #1"],
        ["Binary01", "347Z", "<Acid Eyes> Dear My Muse Fansign #2"],
      ],
      winner: [
        ["Atom01", "304Z", "<ACCESS> Dear My Muse Fansign"],
        ["Atom01", "308Z", "<ACCESS> Dear My Muse Fansign"],
        ["Atom01", "330Z", "<ACCESS> Dear My Muse Fansign"],
        ["Atom01", "305Z", "<ACCESS> Dear My Muse Video Call"],
        ["Atom01", "309Z", "<ACCESS> Dear My Muse Video Call"],
        ["Atom01", "321Z", "<ACCESS> Dear My Muse Video Call"],
        ["Atom01", "322Z", "<ACCESS> Dear My Muse Video Call"],
        ["Atom01", "328Z", "<ACCESS> Dear My Muse Video Call"],
        ["Atom01", "203Z", "Dear My Muse HAUS 1 Fansign"],
        ["Atom01", "213Z", "Dear My Muse HAUS 1 Fansign"],
        ["Atom01", "214Z", "Dear My Muse HAUS 1 Fansign"],
      ],
    },
  },
  "my-music-taste": {
    artms: {
      pool: [
        ["Atom01", "311Z", "<Version Up> MyMusicTaste Fansign #1"],
        ["Atom01", "312Z", "<Version Up> MyMusicTaste Fansign #1"],
        ["Atom01", "313Z", "<Version Up> MyMusicTaste Fansign #2"],
        ["Atom01", "314Z", "<Version Up> MyMusicTaste Fansign #2"],
      ],
      winner: [
      ],
    },
    triples: {
      pool: [
        ["Binary01", "342Z", "<Acid Eyes> MyMusicTaste Fansign #1"],
        ["Binary01", "346Z", "<Acid Eyes> MyMusicTaste Fansign #2"],
        ["Binary01", "336Z", "<AESTHETIC> MyMusicTaste Fansign #1"],
        ["Binary01", "337Z", "<AESTHETIC> MyMusicTaste Fansign #1"],
        ["Binary01", "338Z", "<AESTHETIC> MyMusicTaste Fansign #2"],
        ["Binary01", "339Z", "<AESTHETIC> MyMusicTaste Fansign #2"],
        ["Binary01", "340Z", "<AESTHETIC-Touch+> MyMusicTaste Fansign"],
        ["Binary01", "341Z", "<AESTHETIC-Touch+> MyMusicTaste Fansign"],
        ["Binary01", "311Z", "<ASSEMBLE> MyMusicTaste Fansign"],
        ["Binary01", "312Z", "<ASSEMBLE> MyMusicTaste Fansign"],
        ["Binary01", "350Z", "LOVElution <ↀ> MyMusicTaste Fansign"],
        ["Atom01", "307Z", "<ACCESS> MyMusicTaste Fansign #1"],
        ["Atom01", "310Z", "<ACCESS> MyMusicTaste Fansign #2"],
        ["Atom01", "312Z", "<ACCESS> MyMusicTaste Fansign #3"],
        ["Atom01", "327Z", "<ACCESS> MyMusicTaste Fansign #3"],
      ],
      winner: [
        ["Atom01", "311Z", "<ACCESS> MyMusicTaste Video Call"],
        ["Atom01", "212Z", "MyMusicTaste Objekt Fansign"],
      ],
    },
  },
  "withmuu": {
    idntt: {
      pool: [
        ["Autumn25", "202Z", "<unevermet> Withmuu"],
      ],
      winner: [
      ],
    },
    triples: {
      pool: [
        ["Binary02", "316Z", "msnz <Beyond Beauty> Withmuu"],
        ["Atom02", "348Z", "<ASSEMBLE25> Withmuu"],
        ["Ever01", "352Z", "Visionary Vision <Performante> Withmuu"],
      ],
      winner: [
        ["Atom01", "316Z", "<ACCESS> Withmuu Fansign"],
      ],
    },
  },
  "everline": {
    idntt: {
      pool: [
        ["Autumn25", "214Z", "<unevermet> Everline"],
      ],
      winner: [
      ],
    },
    triples: {
      pool: [
        ["Binary01", "345Z", "<Acid Eyes> Everline Fansign"],
        ["Divine01", "317Z", "<ASSEMBLE24> Everline"],
        ["Divine02", "307Z", "<LOVE&POP> pt.1 Everline"],
        ["Binary02", "334Z", "msnz <Beyond Beauty> Everline"],
        ["Atom02", "322Z", "<ASSEMBLE25> Everline #1"],
        ["Atom02", "374Z", "<ASSEMBLE25> Everline #2"],
        ["Ever01", "316Z", "Visionary Vision <Performante> Everline"],
        ["Ever01", "355Z", "Visionary Vision <Performante> Everline"],
      ],
      winner: [
      ],
    },
  },
  "hellolive": {
    triples: {
      pool: [
        ["Binary01", "317Z", "<ASSEMBLE> hellolive Video Call"],
      ],
      winner: [
      ],
    },
  },
  "ktown4u": {
    triples: {
      pool: [
        ["Binary01", "343Z", "<Acid Eyes> Ktown4u Fansign"],
      ],
      winner: [
        ["Atom01", "306Z", "<ACCESS> Ktown4u Fansign"],
        ["Atom01", "313Z", "<ACCESS> Ktown4u Fansign"],
        ["Atom01", "324Z", "<ACCESS> Ktown4u Fansign"],
      ],
    },
  },
  "jump-up": {
    artms: {
      pool: [
        ["Divine01", "321Z", "<Club Icarus> Jump Up #1"],
        ["Divine01", "325Z", "<Club Icarus> Jump Up #2"],
      ],
      winner: [
      ],
    },
    idntt: {
      pool: [
        ["Summer26", "225Z", "<itsnotover> Jump Up #1"],
        ["Summer26", "218Z", "<itsnotover> Jump Up #2"],
        ["Summer25", "219Z", "<unevermet> Jump Up"],
        ["Winter26", "216Z", "<yesweare> Jump Up"],
      ],
      winner: [
      ],
    },
    triples: {
      pool: [
        ["Cream02", "314Z", "<LOVE&POP> pt.1 Jump Up #1"],
        ["Cream02", "321Z", "<LOVE&POP> pt.1 Jump Up #2"],
        ["Cream02", "341Z", "<LOVE&POP> pt.1 Jump Up #3"],
        ["Binary02", "359Z", "msnz <Beyond Beauty> Jump Up #3"],
        ["Atom02", "343Z", "<ASSEMBLE25> Jump Up"],
        ["Binary02", "322Z", "msnz <Beyond Beauty> Jump Up #1"],
        ["Binary02", "330Z", "msnz <Beyond Beauty> Jump Up #2"],
      ],
      winner: [
      ],
    },
  },
};

type ApolloEntry = { season: string; no: string; event: string };
const apolloEntries = (
  platformId: string, artist: string, kind: "pool" | "winner",
): ApolloEntry[] => (APOLLO_FANSIGN[platformId]?.[artist]?.[kind] ?? [])
  .map(([season, no, event]) => ({ season, no, event }));

async function catalogRowsFor(
  db: Db, artist: string, member: string, entries: ApolloEntry[],
): Promise<CatalogRow[]> {
  if (!entries.length) return [];
  const wanted = new Set(entries.map((e) => `${e.season}|${e.no}`));
  const rows = await db.select().from(schema.catalog)
    .where(and(eq(schema.catalog.artist, artist),
      eq(schema.catalog.member, member)));
  return rows.filter((r) => wanted.has(`${r.season}|${r.collectionNo}`))
    .sort((a, b) => b.catalogCreatedAt - a.catalogCreatedAt);
}

/** 回退卡池：该成员最新赛季的 Double（女团）/ Event（idntt）Z 编号卡 */
async function fansignFallbackPool(
  db: Db, artist: string, member: string,
): Promise<CatalogRow[]> {
  const cls = artist === "idntt" ? "Event" : "Double";
  const rows = (await db.select().from(schema.catalog)
    .where(and(eq(schema.catalog.artist, artist),
      eq(schema.catalog.class, cls), eq(schema.catalog.member, member))))
    .filter((r) => r.collectionNo.endsWith("Z"))
    .sort((a, b) => b.catalogCreatedAt - a.catalogCreatedAt);
  const season = rows[0]?.season;
  return season ? rows.filter((r) => r.season === season) : [];
}

/** 签售卡池：优先 Apollo 记录的该平台签售/Drop 卡（赛季+编号精确匹配
 * 目录卡面）；该成员无记录时回退当前赛季 Double/Event Z 并标记。 */
async function fansignPool(
  db: Db, artist: string, member: string, platformId: string,
): Promise<{ rows: CatalogRow[]; apollo: boolean }> {
  const rows = await catalogRowsFor(
    db, artist, member, apolloEntries(platformId, artist, "pool"));
  if (rows.length) return { rows, apollo: true };
  return { rows: await fansignFallbackPool(db, artist, member), apollo: false };
}

/** 中选额外卡：Apollo 记录的该平台中选卡；无记录时从应募卡池再给一张
 * （现实中选特典以签名纸/拍立得为主，模拟器额外给一张同池 Objekt）。 */
async function fansignWinnerCard(
  db: Db, artist: string, member: string, platformId: string,
  pool: CatalogRow[],
): Promise<CatalogRow | null> {
  const winners = await catalogRowsFor(
    db, artist, member, apolloEntries(platformId, artist, "winner"));
  const rows = winners.length ? winners : pool;
  if (!rows.length) return null;
  return rows[Math.floor(Math.random() * rows.length)] ?? null;
}

function apolloPoolLine(platform: FansignPlatform, artist: string): string {
  const entries = apolloEntries(platform.id, artist, "pool");
  const cls = artist === "idntt" ? "Event" : "Double";
  if (!entries.length) {
    return `※ 模拟器内：Apollo 未收录 ${platform.name} 的${artist === "idntt" ? " idntt" : artist === "artms" ? " ARTMS" : " tripleS"}签售活动卡，本场每购买 1 张随机发放 1 张所选成员当前赛季 ${cls} Z 编号 Objekt 至 Collect，落选一样给予。`;
  }
  const list = entries.map((e) => `${e.season} ${e.no}`).join("、");
  const events = [...new Set(entries.map((e) => e.event))].join(" / ");
  return `※ 模拟器内：应募 Objekt 按 Apollo 记录的 ${platform.name} 签售/Drop 卡发放——${list}（${events}）。每购买 1 张随机发放 1 张所选成员上述编号 Objekt 至 Collect，落选一样给予；所选成员无 Apollo 记录时以其当前赛季 ${cls} Z 编号模拟。`;
}
function apolloWinnerLine(platform: FansignPlatform, artist: string): string {
  const entries = apolloEntries(platform.id, artist, "winner");
  if (!entries.length) {
    return "※ 模拟器内：Apollo 无该平台中选专属 Objekt 记录（现实中选特典以签名纸/签名拍立得为主），中选额外发放 1 张同池 Objekt 至 Collect，并可进入模拟视频签售聊天。";
  }
  const list = entries.map((e) => `${e.season} ${e.no}`).join("、");
  return `※ 模拟器内：中选额外发放 1 张 Apollo 记录的 ${platform.name} 中选卡（${list}）至 Collect，并可进入模拟视频签售聊天；所选成员无中选卡记录时额外发放 1 张同池 Objekt。`;
}

/** 模拟单价（韩元/张 Objekt Music Album）：只用于下单页算总价，
 * 模拟付款不真实扣费；各平台真实售价以其商品页为准。 */
const FANSIGN_UNIT_PRICE_KRW = 15000;
const FANSIGN_PAYMENT_METHODS = ["信用卡", "KakaoPay", "PayPal"] as const;

const fansignEntrySummary = z.object({
  id: z.number(), artist: z.string(), platform: z.string(),
  platformName: z.string(), member: z.string(), quantity: z.number(),
  won: z.boolean(), callStatus: z.string(), createdAt: z.number(),
  channel: z.string(), callTime: z.string(), eventLabel: z.string(),
  announceWhere: z.string(), announceLabel: z.string(),
  status: z.string(), orderNo: z.string(), album: z.string(),
  applicantName: z.string(), contact: z.string(), callAccount: z.string(),
  paymentMethod: z.string(), unitPriceKrw: z.number(),
  totalPriceKrw: z.number(), winPct: z.number(),
});
function summarizeFansignEntry(row: typeof schema.fansignEntries.$inferSelect) {
  const platform = fansignPlatform(row.platform);
  const announced = row.status === "announced";
  return {
    id: row.id, artist: row.artist, platform: row.platform,
    platformName: platform?.name ?? row.platform,
    member: row.member, quantity: row.quantity,
    // 待公布时不揭晓中选结果，和粉丝等公布一样
    won: announced && row.won === 1,
    callStatus: row.callStatus, createdAt: row.createdAt,
    channel: platform?.channel ?? "KakaoTalk",
    callTime: platform?.callTime ?? "指定时间内进行",
    eventLabel: platform
      ? fmtKstShort(fansignSchedule(platform, row.createdAt).eventAt) : "",
    announceWhere: platform?.announceWhere ?? "",
    announceLabel: platform
      ? fmtKstShort(fansignSchedule(platform, row.createdAt).announceAt) : "",
    status: row.status,
    orderNo: row.orderNo || `FS-${row.id}`,
    album: FANSIGN_ALBUM[row.artist] ?? "(Objekt Music Album)",
    applicantName: row.applicantName, contact: row.contact,
    callAccount: row.callAccount, paymentMethod: row.paymentMethod,
    unitPriceKrw: row.unitPriceKrw, totalPriceKrw: row.totalPriceKrw,
    winPct: platform ? fansignWinPct(platform.rate, row.quantity) : 0,
  };
}
async function fansignEntryOf(db: Db, accountId: number, entryId: number) {
  const [row] = await db.select().from(schema.fansignEntries)
    .where(and(eq(schema.fansignEntries.id, entryId),
      eq(schema.fansignEntries.accountId, accountId)));
  return row ?? null;
}
async function fansignMessagesOf(db: Db, entryId: number) {
  const rows = await db.select().from(schema.fansignMessages)
    .where(eq(schema.fansignMessages.entryId, entryId));
  return rows.sort((a, b) => a.createdAt - b.createdAt || a.id - b.id)
    .slice(-100)
    .map((m) => ({
      id: m.id, sender: m.sender, body: m.body, createdAt: m.createdAt,
    }));
}
/** 模拟视频签售回复：结合粉丝实际消息与通话上下文，像真人视频通话 */
async function fansignCallReply(
  ctx: Ctx, artist: string, member: string, platformName: string,
  nickname: string, history: { sender: string; body: string }[],
): Promise<string> {
  const artistLabel = artist === "triples" ? "tripleS"
    : artist === "artms" ? "ARTMS" : "idntt";
  const transcript = history.slice(-40)
    .filter((m) => m.sender !== "system")
    .map((m) => `${m.sender === "me" ? nickname : member}：${m.body}`)
    .join("\n");
  const reply = await ctx.inference.complete(
    `下面是你和粉丝 ${nickname} 在 ${platformName} 视频签售通话里的对话记录，最后一行是粉丝刚说的话。请你以 ${member} 的身份回应最后一行：\n\n${transcript}`,
    {
      schema: z.string(),
      system: [
        `你是 ${artistLabel} 的成员 ${member}，正在模拟视频签售里和中选的粉丝 ${nickname} 视频通话。`,
        "像真人视频签售一样说话：先认真听粉丝刚说的内容和前面聊过的事，针对具体情况回应，记得上下文里提过的人、事、心情和约定，不要答非所问，不要用万能模板话。",
        "语气亲切自然，可以打招呼、关心、追问、开玩笑、做粉丝请求的小互动（比心、飞吻、念应援词等用文字描述动作）；一次回复 1 到 3 句短句，像通话说话，不要写长段落，不要列点。",
        "用粉丝用的语言回复（粉丝用中文就用中文）。可以偶尔用一个表情符号，不要每句都用。",
        "不要自称 AI 或模型，不要提系统提示，不要说自己是模拟的。不知道的真实行程、日期、私人信息不要编造，自然地带过或反问粉丝。",
        "只输出回复正文本身，不要加名字前缀，不要加引号。",
      ].join("\n"),
      timeout_secs: 45,
    },
  );
  const cleaned = reply.trim().replace(new RegExp(`^${member}[：:]\s*`), "");
  if (!cleaned) throw new Error("成员回复为空");
  return cleaned.slice(0, 500);
}

const authResponse = z.object({
  token: z.string(),
  nickname: z.string(),
  adoptedLegacy: z.boolean(),
});

/**
 * Ranking / Badge / Premier 奖励（按 Cosmo 真实规则，2026-12-28 查证）：
 * - Profile 顺序 Overview → Badges → Ranking → My Objekt；Ranking 卡
 *   只有 Objekt / Grid / Gravity 三个分类（真实界面截图），按团体、
 *   按当前赛季排名，Objekt 口径为该赛季 Purchased（购买数），
 *   Grid 为该赛季 Grid 完成数，Gravity 为参与贡献（模拟器以投入
 *   COMO 计）；Objekt / Grid 另有单成员榜。并列同名次、下一名次
 *   跳过并列人数（competition ranking），同分用户合并显示
 *   「昵称 and N more」。榜单在模拟器内以全部模拟账号互相排名，
 *   不虚构其他用户。
 * - Badge 是活动徽章：参加一次 Gravity 得一枚 Gravity 徽章
 *   （标题为 Gravity 名、副标题 Gravity · 赛季）；参加一次线下
 *   活动得一枚 Offline 徽章（Offline · 赛季、活动名、日期/主办）。
 *   模拟器内线下活动对应签售中选公布（参加签售），不自创其他徽章种类。
 * - Premier 奖励：某赛季 Objekt / Gravity / Grid 榜前 10
 *   （Objekt/Grid 全成员榜或任一单成员榜均可）、Offline Badge 榜
 *   前 50，在下一赛季开始时赠予下一赛季 Premier Class Objekt
 *   （tripleS 402Z / ARTMS 401Z，每月 +2 COMO）；idntt 无 Premier
 *   Type、无此奖励。已结束的过去赛季在打开 Profile 时结算补发，
 *   当前赛季达名次显示待下一赛季发放，不提前发。
 */
type RankCategory = "objekt" | "grid" | "gravity" | "offline";
const RANK_CATEGORY_LABEL: Record<RankCategory, string> = {
  objekt: "Objekt", grid: "Grid", gravity: "Gravity", offline: "Offline Badge",
};
const RANK_THRESHOLD: Record<RankCategory, number> = {
  objekt: 10, grid: 10, gravity: 10, offline: 50,
};

interface RankRow {
  rank: number; nickname: string; others: number;
  value: number; isMe: boolean; avatarColor: string;
  avatarUrl: string | null; avatarSlug: string | null;
  avatarCrop: AvatarCrop | null;
}
interface RankBoard {
  member: string | null; rank: number | null; value: number;
  /** TOP 10（并列合并行） */
  rows: RankRow[];
  /** 上榜总人数（数值 > 0），算「上位 %」用 */
  total: number;
  /** 高于我的排名：我上一名；我未上榜时为榜单最后一名（照 Cosmo 截图） */
  above: RankRow | null;
  /** 低于我的排名：我下一名；未上榜或已是最后一名时为 null */
  below: RankRow | null;
}

function boardFromValues(
  values: Map<number, number>,
  accounts: Map<number, {
    nickname: string; avatarColor: string; avatarUrl?: string | null;
    avatarSlug?: string | null; avatarCrop?: AvatarCrop | null;
  }>,
  meId: number, member: string | null,
): RankBoard {
  const entries = [...values.entries()]
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1]
      || (accounts.get(a[0])?.nickname ?? "").localeCompare(accounts.get(b[0])?.nickname ?? ""));
  const groups: { value: number; ids: number[] }[] = [];
  for (const [id, v] of entries) {
    const last = groups[groups.length - 1];
    if (last && last.value === v) last.ids.push(id);
    else groups.push({ value: v, ids: [id] });
  }
  let rankCursor = 1;
  const groupRows = groups.map((g) => {
    const rank = rankCursor;
    rankCursor += g.ids.length;
    const repId = g.ids.includes(meId) ? meId : (g.ids[0] ?? meId);
    const rep = accounts.get(repId);
    return {
      rank,
      nickname: rep?.nickname ?? "模拟用户",
      others: g.ids.length - 1,
      value: g.value,
      isMe: g.ids.includes(meId),
      avatarColor: rep?.avatarColor ?? "#8B3DFF",
      avatarUrl: rep?.avatarUrl ?? null,
      avatarSlug: rep?.avatarSlug ?? null,
      avatarCrop: rep?.avatarCrop ?? null,
    };
  });
  const myIdx = groupRows.findIndex((r) => r.isMe);
  return {
    member,
    rank: myIdx >= 0 ? (groupRows[myIdx]?.rank ?? null) : null,
    value: values.get(meId) ?? 0,
    rows: groupRows.slice(0, 10),
    total: entries.length,
    above: myIdx > 0
      ? (groupRows[myIdx - 1] ?? null)
      : myIdx === -1
        ? (groupRows[groupRows.length - 1] ?? null)
        : null,
    below: myIdx >= 0 ? (groupRows[myIdx + 1] ?? null) : null,
  };
}

interface RankingValues {
  objektAll: Map<number, number>;
  objektByMember: Map<string, Map<number, number>>;
  gridAll: Map<number, number>;
  gridByMember: Map<string, Map<number, number>>;
  gravity: Map<number, number>;
  offline: Map<number, number>;
}

function addValue(map: Map<number, number>, accountId: number, n: number) {
  map.set(accountId, (map.get(accountId) ?? 0) + n);
}
function addMemberValue(
  byMember: Map<string, Map<number, number>>,
  member: string, accountId: number, n: number,
) {
  const map = byMember.get(member) ?? new Map<number, number>();
  addValue(map, accountId, n);
  byMember.set(member, map);
}

/** 某团体某赛季各榜单的全部模拟账号数值（口径见上方注释） */
async function rankingValues(
  db: Db, artist: string, season: string, current: string | null,
): Promise<RankingValues> {
  const out: RankingValues = {
    objektAll: new Map(), objektByMember: new Map(),
    gridAll: new Map(), gridByMember: new Map(),
    gravity: new Map(), offline: new Map(),
  };
  // Objekt：该赛季 Purchased（Shop 购买 + 签售购买；Grid 奖励/Welcome/
  // Premier 赠予/Pass+/Spin/收件箱不计，与真实榜单 Purchased 口径一致）
  const purchases = await db.all<{
    accountId: number; member: string; class: string; source: string; n: number;
  }>(sql`
    SELECT o.account_id AS accountId, c.member AS member, c.class AS class,
      o.source AS source, COUNT(*) AS n
    FROM owned o JOIN catalog c ON c.slug = o.slug
    WHERE c.artist = ${artist} AND c.season = ${season}
    GROUP BY o.account_id, c.member, c.class, o.source`);
  for (const p of purchases) {
    const purchased = isPurchaseSource(p.source) || p.source.startsWith("签售 ·");
    if (!purchased) continue;
    if (["Premier", "Unit", "Welcome", "Zero", "Special"].includes(p.class)) continue;
    addValue(out.objektAll, p.accountId, p.n);
    addMemberValue(out.objektByMember, p.member, p.accountId, p.n);
  }
  // Grid：该赛季单人 Grid 完成数（Unit Grid 奖励是 Unit，不计入 Grid 榜）
  const claims = await db.select().from(schema.gridClaims)
    .where(and(eq(schema.gridClaims.artist, artist),
      eq(schema.gridClaims.season, season)));
  for (const g of claims) {
    if (g.edition === "unit") continue;
    addValue(out.gridAll, g.accountId, 1);
    addMemberValue(out.gridByMember, g.member, g.accountId, 1);
  }
  // Gravity：该赛季参与贡献（投入 COMO 总数，按投票时记录的赛季归属；
  // 无赛季的旧记录只计入当前赛季榜）
  const votes = await db.all<{ accountId: number; como: number }>(sql`
    SELECT v.account_id AS accountId, SUM(v.como) AS como
    FROM gravity_votes v JOIN gravity_polls p ON p.id = v.poll_id
    WHERE p.artist = ${artist}
      AND (v.season = ${season}
        OR (v.season IS NULL AND ${season} = ${current}))
    GROUP BY v.account_id`);
  for (const v of votes) addValue(out.gravity, v.accountId, v.como);
  // Offline Badge：该赛季线下活动徽章数（模拟器内为签售中选公布参加）
  const entries = await db.select().from(schema.fansignEntries)
    .where(eq(schema.fansignEntries.artist, artist));
  const specialMap = await catalogBySlugs(
    db, entries.map((e) => e.specialSlug).filter((s): s is string => Boolean(s)));
  for (const e of entries) {
    if (e.won !== 1 || e.status !== "announced") continue;
    const badgeSeason = (e.specialSlug
      ? specialMap.get(e.specialSlug)?.season : undefined) ?? current;
    if (badgeSeason !== season) continue;
    addValue(out.offline, e.accountId, 1);
  }
  return out;
}

/** 某榜单类别下我的最好名次（Objekt/Grid 比较全成员榜与各单成员榜） */
function bestBoard(
  category: RankCategory, values: RankingValues,
  accounts: Map<number, {
    nickname: string; avatarColor: string; avatarUrl?: string | null;
    avatarSlug?: string | null; avatarCrop?: AvatarCrop | null;
  }>,
  meId: number, members: string[],
): RankBoard {
  if (category === "gravity") return boardFromValues(values.gravity, accounts, meId, null);
  if (category === "offline") return boardFromValues(values.offline, accounts, meId, null);
  const all = category === "objekt" ? values.objektAll : values.gridAll;
  const byMember = category === "objekt" ? values.objektByMember : values.gridByMember;
  let best = boardFromValues(all, accounts, meId, null);
  for (const member of members) {
    const board = boardFromValues(byMember.get(member) ?? new Map(), accounts, meId, member);
    if (board.rank !== null
      && (best.rank === null || board.rank < best.rank
        || (board.rank === best.rank && board.value > best.value))) {
      best = board;
    }
  }
  return best;
}

export const Actions = {
  authState: defineAction({
    description: "查看当前模拟账号登录状态（token 由客户端保存）。",
    request: z.object({ token: tokenField }),
    response: z.object({
      authenticated: z.boolean(),
      nickname: z.string().nullable(),
      username: z.string().nullable(),
      isGuest: z.boolean(),
    }),
    async handler(ctx, args) {
      const acct = await accountByToken(ctx, args.token);
      return {
        authenticated: Boolean(acct),
        nickname: acct?.nickname ?? null,
        username: acct?.username ?? null,
        isGuest: acct?.isGuest === 1,
      };
    },
  }),

  register: defineAction({
    description: "注册模拟账号（不是真实 Cosmo 登录，密码加盐哈希保存）。首次注册会接管旧版模拟进度。",
    request: z.object({
      username: z.string().trim().min(3, "用户名至少 3 个字符").max(24)
        .regex(/^[A-Za-z0-9_]+$/, "用户名只能用字母、数字和下划线"),
      password: z.string().min(6, "密码至少 6 位").max(64),
      nickname: z.string().trim().max(24).optional(),
    }),
    response: authResponse,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const existing = (await db.select().from(schema.account)
        .where(eq(schema.account.username, args.username)))[0];
      if (existing) throw new Error("这个用户名已经被注册了，换一个或直接登录");
      const salt = randomHex(16);
      const passwordHash = await hashPassword(salt, args.password);
      const legacy = await legacyAccount(db);
      let acct: AccountRow;
      let adoptedLegacy = false;
      if (legacy) {
        await db.update(schema.account).set({
          username: args.username, passwordHash, salt,
          nickname: args.nickname?.trim() || legacy.nickname,
        }).where(eq(schema.account.id, legacy.id));
        acct = { ...legacy, username: args.username };
        adoptedLegacy = true;
      } else {
        acct = await newAccount(ctx, {
          nickname: args.nickname?.trim() || args.username,
          username: args.username, passwordHash, salt, isGuest: 0,
        });
      }
      const token = await createSession(ctx, acct.id);
      ctx.invalidateQueries();
      return { token, nickname: acct.nickname, adoptedLegacy };
    },
  }),

  login: defineAction({
    description: "登录模拟账号（不是真实 Cosmo 登录）。",
    request: z.object({
      username: z.string().trim().min(1, "填一下用户名").max(24),
      password: z.string().min(1, "填一下密码").max(64),
    }),
    response: authResponse,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = (await db.select().from(schema.account)
        .where(eq(schema.account.username, args.username)))[0];
      if (!acct || !acct.passwordHash || !acct.salt) {
        throw new Error("用户名或密码不对");
      }
      const hash = await hashPassword(acct.salt, args.password);
      if (hash !== acct.passwordHash) throw new Error("用户名或密码不对");
      const token = await createSession(ctx, acct.id);
      ctx.invalidateQueries();
      return { token, nickname: acct.nickname, adoptedLegacy: false };
    },
  }),

  quickEnter: defineAction({
    description: "填昵称快速进入模拟器（游客模拟账号）。首次快速进入会接管旧版模拟进度。",
    request: z.object({
      nickname: z.string().trim().min(1, "填一下昵称").max(24),
    }),
    response: authResponse,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const legacy = await legacyAccount(db);
      let acct: AccountRow;
      let adoptedLegacy = false;
      if (legacy) {
        await db.update(schema.account)
          .set({ isGuest: 1, nickname: args.nickname })
          .where(eq(schema.account.id, legacy.id));
        acct = { ...legacy, nickname: args.nickname, isGuest: 1 };
        adoptedLegacy = true;
      } else {
        acct = await newAccount(ctx, {
          nickname: args.nickname, username: null,
          passwordHash: null, salt: null, isGuest: 1,
        });
      }
      const token = await createSession(ctx, acct.id);
      ctx.invalidateQueries();
      return { token, nickname: acct.nickname, adoptedLegacy };
    },
  }),

  logout: defineAction({
    description: "退出当前模拟账号登录。",
    request: z.object({ token: tokenField }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      if (args.token) {
        await db.delete(schema.sessions).where(eq(schema.sessions.token, args.token));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getState: defineAction({
    description: "读取当前模拟账号、关注状态、三个团体各自的收藏、COMO 统计、各自独立的用户头像与 Pass/Pass+ 订阅状态、上次进入的团体和卡目录状态；打开时自动领取已到当月 15 号发放日的 Pass+ 专属卡并补领错过月份。Shop 无限购买，Spin 不需要票数。",
    request: z.object({ token: tokenField }),
    response: z.object({
      nickname: z.string(),
      username: z.string().nullable(),
      isGuest: z.boolean(),
      bio: z.string().nullable(),
      ownedCount: z.number(),
      catalogCount: z.number(),
      catalogWithThumb: z.number(),
      catalogWithFront: z.number(),
      catalogWithBack: z.number(),
      cachedThumbs: z.number(),
      catalogSyncedAt: z.string().nullable(),
      lastArtist: z.string().nullable(),
      shopUnread: z.number(),
      // 已到发放日但目录还没同步到专属套装、等待同步补领的 Pass+ 张数
      passPendingDue: z.number(),
      passGrantedNow: z.number(),
      follows: z.array(z.object({
        artist: z.string(), member: z.string(), followedAt: z.number(),
      })),
      artists: z.array(z.object({
        artist: z.string(),
        ownedCount: z.number(),
        uniqueCount: z.number(),
        unclaimedCount: z.number(),
        inboxPending: z.number(),
        catalogCount: z.number(),
        como: z.number(),
        currentSeason: z.string().nullable(),
        gridCompleted: z.number(),
        members: z.array(z.string()),
        // 该团体独立的用户头像（不与另外两个团体共用/同步）
        avatarColor: z.string(),
        avatarUrl: z.string().nullable(),
        avatarSlug: z.string().nullable(),
        avatarCrop: avatarCropField.nullable(),
        // 该团体 Pass/Pass+ 订阅（模拟不扣费）：plan pass/passplus，tier 0=全员
        passPlan: z.string().nullable(),
        passTier: z.number().nullable(),
        passMemberCount: z.number(),
        passNextIssueAt: z.number().nullable(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      await ensureSeed(ctx);
      await ensureComoMigration(ctx, acct);
      await processMonthlyComo(ctx, acct.id);
      // 每月 15 号打开模拟器自动领取 Pass+ 专属卡，错过月份补领、不重复
      const passResult = await processPassPlus(ctx, acct.id);
      await ensureGravity(ctx);
      const ownedRows = await db.select().from(schema.owned)
        .where(eq(schema.owned.accountId, acct.id));
      const inbox = await db.select().from(schema.transfers)
        .where(and(eq(schema.transfers.accountId, acct.id),
          eq(schema.transfers.direction, "in"),
          eq(schema.transfers.status, "pending")));
      const catalogCount = (await db.get<{ n: number }>(sql`SELECT COUNT(*) AS n FROM catalog WHERE slug NOT LIKE 'passplus-logo-%'`))?.n ?? 0;
      const imgStats = await db.get<{ thumb: number; front: number; back: number }>(sql`
        SELECT
          SUM(CASE WHEN thumb_url <> '' THEN 1 ELSE 0 END) AS thumb,
          SUM(CASE WHEN front_url <> '' THEN 1 ELSE 0 END) AS front,
          SUM(CASE WHEN back_url <> '' THEN 1 ELSE 0 END) AS back
        FROM catalog`);
      const cachedThumbs = (await db.get<{ n: number }>(
        sql`SELECT COUNT(*) AS n FROM image_cache WHERE thumb_key IS NOT NULL`,
      ))?.n ?? 0;
      const syncedAt = await getMeta(db, "catalog_synced_at");
      const fresh = (await db.select().from(schema.account)
        .where(eq(schema.account.id, acct.id)))[0] ?? acct;
      const catMap = await catalogBySlugs(db, [
        ...ownedRows.map((r) => r.slug), ...inbox.map((r) => r.slug),
      ]);
      const memberRows = await db.all<{ artist: string; member: string }>(
        sql`SELECT DISTINCT artist, member FROM catalog ORDER BY member`,
      );
      const catalogByArtist = await db.all<{ artist: string; n: number }>(
        sql`SELECT artist, COUNT(*) AS n FROM catalog WHERE slug NOT LIKE 'passplus-logo-%' GROUP BY artist`,
      );
      const balances = await db.select().from(schema.comoBalances)
        .where(eq(schema.comoBalances.accountId, acct.id));
      const gridClaims = await db.select().from(schema.gridClaims)
        .where(eq(schema.gridClaims.accountId, acct.id));
      const passSubs = await db.select().from(schema.passSubscriptions)
        .where(eq(schema.passSubscriptions.accountId, acct.id));
      const passPending = await db.select().from(schema.passEntitlements)
        .where(and(eq(schema.passEntitlements.accountId, acct.id),
          eq(schema.passEntitlements.status, "pending")));
      const currentSeasons = new Map<string, string | null>();
      for (const artist of ARTISTS) {
        currentSeasons.set(artist, await currentSeason(db, artist));
      }
      // 用户头像按团体独立：每团读自己那一行，互不共用
      const avatarRows = await ensureArtistAvatars(db, fresh);
      const artists = await Promise.all(ARTISTS.map(async (artist) => {
        const mine = ownedRows.filter((r) => catMap.get(r.slug)?.artist === artist);
        const avatarRow = avatarRows.find((r) => r.artist === artist) ?? null;
        return {
          artist,
          ownedCount: mine.length,
          uniqueCount: new Set(mine.map((r) => r.slug)).size,
          unclaimedCount: mine.filter((r) => r.claimed === 0).length,
          inboxPending: inbox.filter((r) => catMap.get(r.slug)?.artist === artist).length,
          catalogCount: catalogByArtist.find((r) => r.artist === artist)?.n ?? 0,
          como: balances.find((b) => b.artist === artist)?.balance ?? 0,
          currentSeason: currentSeasons.get(artist) ?? null,
          gridCompleted: gridClaims.filter((g) => g.artist === artist).length,
          members: memberRows.filter((r) => r.artist === artist).map((r) => r.member),
          avatarColor: avatarRow?.avatarColor ?? fresh.avatarColor,
          avatarUrl: await resolveAvatarUrl(ctx, avatarRow),
          avatarSlug: avatarRow?.avatarSlug ?? null,
          avatarCrop: parseAvatarCrop(avatarRow?.avatarCrop ?? null),
          passPlan: passSubs.find((p) => p.artist === artist && p.status === "active")?.plan ?? null,
          passTier: passSubs.find((p) => p.artist === artist && p.status === "active")?.tier ?? null,
          passMemberCount: parsePassMembers(
            passSubs.find((p) => p.artist === artist && p.status === "active")?.members ?? "[]",
          ).length,
          passNextIssueAt: passPending
            .filter((e) => e.artist === artist)
            .sort((a, b) => a.issueAt - b.issueAt)[0]?.issueAt ?? null,
        };
      }));
      const followRows = await db.select().from(schema.follows)
        .where(eq(schema.follows.accountId, acct.id));
      return {
        nickname: fresh.nickname,
        username: fresh.username,
        isGuest: fresh.isGuest === 1,
        bio: fresh.bio ?? null,
        ownedCount: ownedRows.length,
        catalogCount,
        catalogWithThumb: imgStats?.thumb ?? 0,
        catalogWithFront: imgStats?.front ?? 0,
        catalogWithBack: imgStats?.back ?? 0,
        cachedThumbs,
        catalogSyncedAt: syncedAt ? new Date(Number(syncedAt)).toISOString() : null,
        lastArtist: fresh.lastArtist && (ARTISTS as readonly string[]).includes(fresh.lastArtist)
          ? fresh.lastArtist : null,
        shopUnread: await shopUnreadCount(db, acct.id),
        passPendingDue: passResult.pendingDue,
        passGrantedNow: passResult.granted,
        follows: followRows.map((f) => ({
          artist: f.artist, member: f.member, followedAt: f.followedAt,
        })),
        artists,
      };
    },
  }),

  setLastArtist: defineAction({
    description: "记住当前账号上次进入的团体。",
    request: z.object({ token: tokenField, artist: z.enum(ARTISTS) }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      await db.update(schema.account).set({ lastArtist: args.artist })
        .where(eq(schema.account.id, acct.id));
      return { ok: true };
    },
  }),

  welcomeOptions: defineAction({
    description: "某团体可选成员（公开顺序，含 idntt SunJae/DoHyung/GyeongRyul/JiHoo）与各自最新可用赛季的 Welcome Objekt 预览（Objekt.top 目录真实卡面；目录暂无 Welcome 卡的成员以其最新赛季 Event 卡为代表卡）。",
    request: z.object({ token: tokenField, artist: z.enum(ARTISTS) }),
    response: z.object({
      options: z.array(z.object({ member: z.string(), card: cardSummary })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireAccount(ctx, args.token);
      const rows = await welcomeOptions(db, args.artist);
      for (let i = 0; i < rows.length; i += 6) {
        await Promise.all(rows.slice(i, i + 6).map((r) => cacheImage(ctx, r, "thumb")));
      }
      const thumbs = await thumbUrlMap(ctx, rows.map((r) => r.slug));
      return {
        options: rows.map((r) => ({
          member: r.member,
          card: summarize(r, thumbs.get(r.slug) ?? null),
        })),
      };
    },
  }),

  followArtist: defineAction({
    description: "关注一个团体并领取 Welcome Objekt：第一个团体可选成员（idntt 含 SunJae/DoHyung/GyeongRyul/JiHoo，目录暂无其 Welcome 卡则发放其最新赛季 Event 卡，COMO 按该卡 Type 发放），之后关注其他团体随机成员；每团体只发一次。",
    request: z.object({
      token: tokenField,
      artist: z.enum(ARTISTS),
      member: z.string().trim().max(60).optional(),
    }),
    response: z.object({
      artist: z.string(),
      member: z.string(),
      alreadyFollowed: z.boolean(),
      card: cardSummary.nullable(),
      serial: z.string().nullable(),
      comoGranted: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      await ensureComoMigration(ctx, acct);
      const existing = (await db.select().from(schema.follows)
        .where(and(eq(schema.follows.accountId, acct.id),
          eq(schema.follows.artist, args.artist))))[0];
      if (existing) {
        const row = (await db.select().from(schema.catalog)
          .where(eq(schema.catalog.slug, existing.welcomeSlug)))[0];
        const thumbs = row ? await thumbUrlMap(ctx, [row.slug]) : new Map();
        return {
          artist: args.artist, member: existing.member, alreadyFollowed: true,
          card: row ? summarize(row, thumbs.get(row.slug) ?? null) : null,
          serial: null, comoGranted: 0,
        };
      }
      const options = await welcomeOptions(db, args.artist);
      if (!options.length) throw new Error("卡目录还没同步，先同步卡目录再关注");
      const followCount = (await db.select().from(schema.follows)
        .where(eq(schema.follows.accountId, acct.id))).length;
      let chosen: CatalogRow | undefined;
      if (followCount === 0) {
        if (!args.member) throw new Error("先选择一名成员领取 Welcome Objekt");
        chosen = options.find((o) => o.member === args.member);
        if (!chosen) throw new Error("这个成员没有可用的 Welcome Objekt，换一位试试");
      } else {
        chosen = options[Math.floor(Math.random() * options.length)];
      }
      if (!chosen) throw new Error("Welcome Objekt 发放失败，请重试");
      const { inserted, comoGranted } = await grantCards(
        ctx, acct.id, [chosen], "Welcome Objekt", true,
      );
      await db.insert(schema.follows).values({
        accountId: acct.id, artist: args.artist, member: chosen.member,
        welcomeSlug: chosen.slug, followedAt: Date.now(),
      });
      const thumbs = await thumbUrlMap(ctx, [chosen.slug]);
      ctx.invalidateQueries();
      return {
        artist: args.artist, member: chosen.member, alreadyFollowed: false,
        card: summarize(chosen, thumbs.get(chosen.slug) ?? null),
        serial: inserted[0]?.serial ?? null, comoGranted,
      };
    },
  }),

  syncCatalog: defineAction({
    description: "从 Objekt.top 公开卡目录同步 tripleS、ARTMS、idntt 全部卡面资料到模拟器（含 idntt SunJae/DoHyung/GyeongRyul/JiHoo 的全部 Objekt：正反面卡图、赛季、编号、Type）；同步后立即识别当月 Pass+ 专属套装并补领已到 15 号的订阅卡。",
    request: z.object({ token: tokenField }),
    response: z.object({
      total: z.number(), perArtist: z.record(z.string(), z.number()),
      withThumb: z.number(), withFront: z.number(), withBack: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const perArtist: Record<string, number> = {};
      let total = 0;
      let withThumb = 0;
      let withFront = 0;
      let withBack = 0;
      for (const artist of ARTISTS) {
        let res: Response | null = null;
        for (let attempt = 0; attempt < 3 && !res?.ok; attempt++) {
          try {
            res = await fetch(
              `https://objekt.top/api/v1/collections?artist=${artist}&originals=false&ids=false`,
            );
          } catch { res = null; }
          if (!res?.ok && attempt < 2) await new Promise((r) => setTimeout(r, 600));
        }
        if (!res?.ok) throw new Error(`Objekt.top 卡目录读取失败（${artist}，HTTP ${res?.status ?? "网络错误"}）`);
        const data = (await res.json()) as {
          collections: {
            slug: string; collectionId: string; season: string; member: string;
            members?: string[];
            artist: string; collectionNo: string; class: string;
            thumbnailImage: string; frontImage: string; backImage: string;
            backgroundColor: string; textColor: string; createdAt?: string;
          }[];
        };
        const rows = data.collections.map((c) => ({
          slug: c.slug, collectionId: c.collectionId, season: c.season, member: c.member,
          members: JSON.stringify(c.members ?? [c.member]),
          artist: c.artist, collectionNo: c.collectionNo, class: c.class,
          thumbUrl: c.thumbnailImage ?? "", frontUrl: c.frontImage ?? "", backUrl: c.backImage ?? "",
          bgColor: c.backgroundColor ?? "#222222", textColor: c.textColor ?? "#ffffff",
          catalogCreatedAt: c.createdAt ? Date.parse(c.createdAt) || 0 : 0,
        }));
        for (let i = 0; i < rows.length; i += 400) {
          const chunk = rows.slice(i, i + 400);
          if (!chunk.length) continue;
          await db.insert(schema.catalog).values(chunk).onConflictDoUpdate({
            target: schema.catalog.slug,
            set: {
              collectionId: sql`excluded.collection_id`, season: sql`excluded.season`,
              member: sql`excluded.member`, members: sql`excluded.members`,
              artist: sql`excluded.artist`,
              collectionNo: sql`excluded.collection_no`, class: sql`excluded.class`,
              thumbUrl: sql`excluded.thumb_url`, frontUrl: sql`excluded.front_url`,
              backUrl: sql`excluded.back_url`, bgColor: sql`excluded.bg_color`,
              textColor: sql`excluded.text_color`,
              catalogCreatedAt: sql`excluded.catalog_created_at`,
            },
          });
        }
        perArtist[artist] = rows.length;
        total += rows.length;
        withThumb += rows.filter((r) => r.thumbUrl).length;
        withFront += rows.filter((r) => r.frontUrl).length;
        withBack += rows.filter((r) => r.backUrl).length;
      }
      await setMeta(db, "catalog_synced_at", String(Date.now()));
      await ensureSeed(ctx);
      const acct = await accountByToken(ctx, args.token);
      if (acct) await processPassPlus(ctx, acct.id);
      ctx.invalidateQueries();
      return { total, perArtist, withThumb, withFront, withBack };
    },
  }),

  listCollection: defineAction({
    description: "列出当前团体页的虚拟收藏（只含该团体），可按成员/赛季/Class/可传送/搜索/排序筛选，同卡合并显示重复数量。",
    request: z.object({
      token: tokenField,
      artist: z.enum(ARTISTS),
      member: z.string().default("all"),
      season: z.string().default("all"),
      class: z.string().default("all"),
      transferableOnly: z.boolean().default(false),
      unclaimedOnly: z.boolean().default(false),
      search: z.string().max(60).default(""),
      sort: z.enum(["recent", "cardNo", "member", "rarity"]).default("recent"),
    }),
    response: z.object({
      groups: z.array(z.object({
        card: cardSummary,
        count: z.number(),
        unclaimed: z.number(),
        sendable: z.number(),
        gridLocked: z.number(),
        zType: z.number(),
        unitLocked: z.number(),
        reprint: z.number(),
        newCount: z.number(),
        latestAt: z.number(),
        copies: z.array(z.object({
          ownedId: z.number(), serial: z.string(), claimed: z.boolean(),
          gridLocked: z.boolean(), zType: z.number(), reprint: z.boolean(),
          isNew: z.boolean(),
        })),
      })),
      facets: z.object({
        members: z.array(z.string()),
        seasons: z.array(z.string()),
        classes: z.array(z.string()),
      }),
      totalOwned: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const ownedRows = await db.select().from(schema.owned)
        .where(eq(schema.owned.accountId, acct.id));
      const catMap = await catalogBySlugs(db, ownedRows.map((r) => r.slug));
      const thumbs = await thumbUrlMap(ctx, ownedRows.map((r) => r.slug));

      const members = new Set<string>();
      const seasons = new Set<string>();
      const classes = new Set<string>();
      let totalOwned = 0;
      for (const r of ownedRows) {
        const c = catMap.get(r.slug);
        if (!c || c.artist !== args.artist) continue;
        totalOwned += 1;
        members.add(c.member); seasons.add(c.season); classes.add(c.class);
      }

      const q = args.search.trim().toLowerCase();
      const now = Date.now();
      const grouped = new Map<string, {
        card: ReturnType<typeof summarize>; count: number; unclaimed: number;
        sendable: number; gridLocked: number; zType: number;
        unitLocked: number; reprint: number; newCount: number; latestAt: number;
        copies: { ownedId: number; serial: string; claimed: boolean; gridLocked: boolean; zType: number; reprint: boolean; isNew: boolean }[];
      }>();
      for (const r of ownedRows) {
        const c = catMap.get(r.slug);
        if (!c || c.artist !== args.artist) continue;
        if (args.member !== "all" && c.member !== args.member) continue;
        if (args.season !== "all" && c.season !== args.season) continue;
        if (args.class !== "all" && c.class !== args.class) continue;
        if (args.transferableOnly && isNonTransferable(c)) continue;
        if (q && !`${c.collectionId} ${c.member} ${c.season} ${c.class}`.toLowerCase().includes(q)) continue;
        const g = grouped.get(r.slug) ?? {
          card: summarize(c, thumbs.get(r.slug) ?? null),
          count: 0, unclaimed: 0, sendable: 0, gridLocked: 0, zType: 0, unitLocked: 0,
          reprint: 0, newCount: 0, latestAt: 0,
          copies: [],
        };
        g.count += 1;
        if (isReprintSource(r.source)) g.reprint += 1;
        // 叠摞 New：重复卡中只要有 24 小时内新购的就显示
        const isNew = isNewPurchase(r.source, r.obtainedAt, now);
        if (isNew) g.newCount += 1;
        g.copies.push({
          ownedId: r.id, serial: r.serial, claimed: r.claimed === 1,
          gridLocked: r.gridLocked === 1, zType: r.zType,
          reprint: isReprintSource(r.source),
          isNew,
        });
        if (r.claimed === 0) g.unclaimed += 1;
        if (r.gridLocked === 1) g.gridLocked += 1;
        if (r.zType === 1) g.zType += 1;
        if (r.claimed === 1 && r.gridLocked === 0
          && !isNonTransferable(c)) {
          g.sendable += 1;
        }
        g.latestAt = Math.max(g.latestAt, r.obtainedAt);
        grouped.set(r.slug, g);
      }
      let groups = [...grouped.values()];
      for (const g of groups) {
        g.copies.sort((a, b) => a.serial.localeCompare(b.serial, undefined, { numeric: true }));
      }
      if (args.unclaimedOnly) groups = groups.filter((g) => g.unclaimed > 0);
      const rarityRank = (cls: string) => -(CLASS_WEIGHTS[cls] ?? 99);
      groups.sort((a, b) => {
        if (args.sort === "cardNo") return a.card.collectionId.localeCompare(b.card.collectionId);
        if (args.sort === "member") return a.card.member.localeCompare(b.card.member) || a.card.collectionId.localeCompare(b.card.collectionId);
        if (args.sort === "rarity") return rarityRank(b.card.class) - rarityRank(a.card.class) || b.latestAt - a.latestAt;
        return b.latestAt - a.latestAt;
      });
      return {
        groups: groups.slice(0, 400),
        facets: {
          members: [...members].sort(),
          seasons: [...seasons].sort(),
          classes: [...classes].sort(),
        },
        totalOwned,
      };
    },
  }),

  collectionAlbum: defineAction({
    description: "收集度卡册：当前团体成员（公开顺序）与各自总收集度，选中成员按全部季节（最新在前）列出每季已收集种类/总种类、百分比与该季全部卡面（已拥有带数量，未拥有也显示卡面）。",
    request: z.object({
      token: tokenField,
      artist: z.enum(ARTISTS),
      member: z.string().trim().max(60).optional(),
    }),
    response: z.object({
      members: z.array(z.object({
        member: z.string(),
        ownedKinds: z.number(),
        totalKinds: z.number(),
        percent: z.number(),
      })),
      selectedMember: z.string(),
      totalOwnedKinds: z.number(),
      totalKinds: z.number(),
      percent: z.number(),
      seasons: z.array(z.object({
        season: z.string(),
        ownedKinds: z.number(),
        totalKinds: z.number(),
        percent: z.number(),
        cards: z.array(z.object({
          card: cardSummary,
          count: z.number(),
          unclaimed: z.number(),
        })),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const pct = (owned: number, total: number) =>
        total > 0 ? Math.round((owned / total) * 1000) / 10 : 0;

      // 当前团体成员按公开顺序排（现役名单以最新 Welcome 赛季为准）
      const roster = await currentRoster(db, args.artist);
      const order = MEMBER_ORDER[args.artist] ?? [];
      const orderedMembers = roster.size
        ? [
            ...order.filter((m) => roster.has(m)),
            ...[...roster].filter((m) => !order.includes(m)).sort(),
          ]
        : [...order];
      const memberSet = new Set(orderedMembers);
      const selectedMember = args.member && memberSet.has(args.member)
        ? args.member
        : orderedMembers[0] ?? "";

      // 自己拥有的每种卡张数（含未领取，与 Collect 口径一致）
      const ownedRows = await db.select().from(schema.owned)
        .where(eq(schema.owned.accountId, acct.id));
      const ownedBySlug = new Map<string, { count: number; unclaimed: number }>();
      for (const r of ownedRows) {
        const cur = ownedBySlug.get(r.slug) ?? { count: 0, unclaimed: 0 };
        cur.count += 1;
        if (r.claimed === 0) cur.unclaimed += 1;
        ownedBySlug.set(r.slug, cur);
      }

      // 该团体全部目录卡：单人卡归该成员，Unit 组合卡归两位成员各自的卡册
      // 自制 Pass+ 团体标志卡不计入收集度卡册种类
      const catalogRows = (await db.select().from(schema.catalog)
        .where(eq(schema.catalog.artist, args.artist)))
        .filter((r) => !isPassPlusLogoSlug(r.slug));
      const ownersOf = (row: CatalogRow): string[] => {
        const pair = row.class === "Unit" ? unitMembers(row) : null;
        return pair ? [...pair] : [row.member];
      };
      const totals = new Map<string, { owned: number; total: number }>(
        orderedMembers.map((m) => [m, { owned: 0, total: 0 }]),
      );
      const selectedRows: CatalogRow[] = [];
      for (const row of catalogRows) {
        const owners = ownersOf(row);
        const owned = (ownedBySlug.get(row.slug)?.count ?? 0) > 0;
        for (const owner of owners) {
          const t = totals.get(owner);
          if (!t) continue;
          t.total += 1;
          if (owned) t.owned += 1;
        }
        if (selectedMember && owners.includes(selectedMember)) {
          selectedRows.push(row);
        }
      }

      // 成员头像由客户端用 Objekt.top 成员头像照显示（memberAvatars.ts），
      // 不再用 Welcome 卡面裁切冒充，服务端不返回头像卡
      const members = orderedMembers.map((m) => {
        const t = totals.get(m) ?? { owned: 0, total: 0 };
        return {
          member: m,
          ownedKinds: t.owned,
          totalKinds: t.total,
          percent: pct(t.owned, t.total),
        };
      });

      // 选中成员全部季节分段，最新季节在前；季内按卡号排（同号再按 Class）
      const cardThumbs = await cachedThumbUrlMap(
        ctx, selectedRows.map((r) => r.slug),
      );
      const noValue = (no: string) => {
        const n = parseInt(no, 10);
        return Number.isFinite(n) ? n : 9999;
      };
      const bySeason = new Map<string, CatalogRow[]>();
      for (const row of selectedRows) {
        const list = bySeason.get(row.season) ?? [];
        list.push(row);
        bySeason.set(row.season, list);
      }
      const seasons = sortSeasonsDesc([...bySeason.keys()]).map((season) => {
        const rows = (bySeason.get(season) ?? []).sort((a, b) =>
          noValue(a.collectionNo) - noValue(b.collectionNo)
          || a.collectionNo.localeCompare(b.collectionNo)
          || a.class.localeCompare(b.class)
          || a.collectionId.localeCompare(b.collectionId));
        const cards = rows.map((row) => {
          const owned = ownedBySlug.get(row.slug);
          return {
            card: summarize(row, cardThumbs.get(row.slug) ?? null),
            count: owned?.count ?? 0,
            unclaimed: owned?.unclaimed ?? 0,
          };
        });
        const ownedKinds = cards.filter((c) => c.count > 0).length;
        return {
          season,
          ownedKinds,
          totalKinds: cards.length,
          percent: pct(ownedKinds, cards.length),
          cards,
        };
      });
      const selectedTotals = totals.get(selectedMember) ?? { owned: 0, total: 0 };
      return {
        members,
        selectedMember,
        totalOwnedKinds: selectedTotals.owned,
        totalKinds: selectedTotals.total,
        percent: pct(selectedTotals.owned, selectedTotals.total),
        seasons,
      };
    },
  }),

  recentCards: defineAction({
    description: "团体首页用：该团体最近获得与未领取的卡，重复卡叠成一摞并给出数量。",
    request: z.object({ token: tokenField, artist: z.enum(ARTISTS) }),
    response: z.object({
      recent: z.array(z.object({
        card: cardSummary, count: z.number(), unclaimed: z.number(),
      })),
      unclaimed: z.array(z.object({ card: cardSummary, count: z.number() })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const rows = await db.select().from(schema.owned)
        .where(eq(schema.owned.accountId, acct.id))
        .orderBy(desc(schema.owned.id));
      const catMap = await catalogBySlugs(db, rows.map((r) => r.slug));
      const mine = rows.filter((r) => catMap.get(r.slug)?.artist === args.artist);
      const thumbs = await thumbUrlMap(ctx, mine.map((r) => r.slug));
      // 重复卡叠摞：同 slug 合并，count 为该卡种总数，顺序按最近获得
      const stacks = new Map<string, {
        card: ReturnType<typeof summarize>; count: number; unclaimed: number;
      }>();
      for (const r of mine) {
        const c = catMap.get(r.slug);
        if (!c) continue;
        const s = stacks.get(r.slug) ?? {
          card: summarize(c, thumbs.get(r.slug) ?? null), count: 0, unclaimed: 0,
        };
        s.count += 1;
        if (r.claimed === 0) s.unclaimed += 1;
        stacks.set(r.slug, s);
      }
      const all = [...stacks.values()];
      return {
        recent: all.slice(0, 12),
        unclaimed: all.filter((s) => s.unclaimed > 0).slice(0, 12)
          .map((s) => ({ card: s.card, count: s.unclaimed })),
      };
    },
  }),

  cardImage: defineAction({
    description: "确保一张卡的卡面图已缓存到应用存储并返回新鲜地址（kind 可选 thumb 缩略图或 front 正面大图，imageUrl 为所选图）；缺图或破图时从 Objekt.top 重新下载（重试并换备用地址）修复。客户端不要给返回地址拼任何参数。",
    request: z.object({
      token: tokenField, slug: z.string().min(1).max(200),
      repair: z.boolean().default(false),
      kind: z.enum(["thumb", "front"]).default("thumb"),
    }),
    response: z.object({
      thumbUrl: z.string().nullable(),
      imageUrl: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireAccount(ctx, args.token);
      const row = (await db.select().from(schema.catalog)
        .where(eq(schema.catalog.slug, args.slug)))[0];
      if (!row) return { thumbUrl: null, imageUrl: null };
      const imageUrl = await cacheImage(ctx, row, args.kind, { repair: args.repair });
      return { thumbUrl: args.kind === "thumb" ? imageUrl : null, imageUrl };
    },
  }),

  cardDetail: defineAction({
    description: "一张卡的详情：正反面卡图（按需缓存；源站未提供卡背时返回同成员已有卡背的签名图供客户端按同系列样式自制卡背）、拥有的每一张序列号、领取与 Grid 锁定状态、COMO 规则。",
    request: z.object({ token: tokenField, slug: z.string().min(1).max(200) }),
    response: z.object({
      card: cardSummary,
      frontUrl: z.string().nullable(),
      backUrl: z.string().nullable(),
      /** 自制卡背签名：同成员已有卡背图（客户端裁签名区），Unit 两位成员各一 */
      backSignatures: z.array(z.object({
        url: z.string(), bgColor: z.string(),
      })),
      copies: z.array(z.object({
        ownedId: z.number(), serial: z.string(), claimed: z.boolean(),
        gridLocked: z.boolean(), zType: z.number(), source: z.string(), obtainedAt: z.number(),
        isNew: z.boolean(),
        nextComoAt: z.number().nullable(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const row = (await db.select().from(schema.catalog).where(eq(schema.catalog.slug, args.slug)))[0];
      if (!row) throw new Error("卡目录里没有这张卡");
      const [frontUrl, backUrl, thumb] = await Promise.all([
        cacheImage(ctx, row, "front"),
        row.backUrl ? cacheImage(ctx, row, "back") : Promise.resolve(null),
        cacheImage(ctx, row, "thumb"),
      ]);
      const copies = await db.select().from(schema.owned)
        .where(and(eq(schema.owned.accountId, acct.id), eq(schema.owned.slug, args.slug)))
        .orderBy(desc(schema.owned.id));
      const monthly = comoRule(row.class).monthly;
      // 源站没给卡背（或卡背图下载失败）：客户端按同系列已有卡背样式自制，
      // 签名借同成员已有卡背的签名区
      const backSignatures = backUrl || isPassPlusLogoSlug(row.slug)
        ? [] : await signatureDonors(ctx, row);
      return {
        card: summarize(row, thumb),
        frontUrl,
        backUrl,
        backSignatures,
        copies: copies.map((c) => ({
          ownedId: c.id, serial: c.serial, claimed: c.claimed === 1,
          gridLocked: c.gridLocked === 1, zType: c.zType, source: c.source, obtainedAt: c.obtainedAt,
          isNew: isNewPurchase(c.source, c.obtainedAt, Date.now()),
          nextComoAt: monthly > 0
            ? addMonths(c.obtainedAt, Math.max(1, c.comoMonthsGranted)) : null,
        })),
      };
    },
  }),

  receiveAll: defineAction({
    description: "领取当前团体全部未领取的 Reward Objekt（Receive all，只影响该团体；只有 Ranking 奖励需要领取，其他来源都直接进 Collect）。",
    request: z.object({ token: tokenField, artist: z.enum(ARTISTS) }),
    response: z.object({ received: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const rows = await db.select().from(schema.owned)
        .where(and(eq(schema.owned.accountId, acct.id), eq(schema.owned.claimed, 0)));
      const catMap = await catalogBySlugs(db, rows.map((r) => r.slug));
      const mine = rows.filter((r) => catMap.get(r.slug)?.artist === args.artist);
      for (const r of mine) {
        await db.update(schema.owned).set({ claimed: 1 })
          .where(eq(schema.owned.id, r.id));
      }
      ctx.invalidateQueries();
      return { received: mine.length };
    },
  }),

  receiveOne: defineAction({
    description: "领取一张未领取的 Reward Objekt（只有 Ranking 奖励需要领取）。",
    request: z.object({ token: tokenField, ownedId: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      await db.update(schema.owned).set({ claimed: 1 })
        .where(and(eq(schema.owned.id, args.ownedId),
          eq(schema.owned.accountId, acct.id)));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  shopInfo: defineAction({
    description: "Shop 页数据：可切换赛季列表与所选赛季常规池/单人池（女团 First / 男团 Basic，默认当前 Season，可切之前赛季）、特别售卖通知与活动日历（Premier Class 与 Unit Objekt 都不在 Shop 售卖，不进特别售卖轮换）、未读数；含年度活动（每年12月28日00:00至次年1月1日23:00上海时间；三团均为 Presint 01 SeaSon 单成员随机包，tripleS 为五个01赛季 Double Class 混池，ARTMS/idntt 为所有季节官方公开在 Cosmo Shop 售卖的 Double/Event 线上 Z 编号混池，每位成员 types 与赛季分布，成员池按公开顺序排）的开启状态与下次开启时间；tripleS 另含 ByteS 官方娃娃 New 卡池：按 msnz 分队（moon/sun/neptune/zenith）的盲盒（随机该分队成员 Cream02 355A）与按成员选购的钥匙扣（买哪位成员给哪位成员 Cream02 356A）。",
    request: z.object({
      token: tokenField, artist: z.enum(ARTISTS),
      season: z.string().max(30).optional(),
    }),
    response: z.object({
      seasons: z.array(z.string()),
      season: z.string().nullable(),
      currentSeason: z.string().nullable(),
      shopClass: z.string(),
      poolCount: z.number(),
      preview: z.array(cardSummary),
      memberPools: z.array(z.object({
        member: z.string(), poolCount: z.number(), giftNo: z.string().nullable(),
        preview: cardSummary.nullable(),
      })),
      unread: z.number(),
      annual: z.object({
        live: z.boolean(),
        startsAt: z.number(), endsAt: z.number(), nextStartsAt: z.number(),
        season: z.string().nullable(),
        classes: z.array(z.string()),
        poolCount: z.number(),
        memberPools: z.array(z.object({
          member: z.string(), poolCount: z.number(),
          doubleCount: z.number(), eventCount: z.number(),
          seasonBreakdown: z.array(z.object({
            season: z.string(), count: z.number(),
          })),
          preview: cardSummary.nullable(),
        })),
      }),
      events: z.array(z.object({
        id: z.string(), artist: z.string(), date: z.string(),
        announceDate: z.string(), class: z.string(), status: z.string(),
        season: z.string().nullable(), preview: cardSummary.nullable(),
      })),
      bytes: z.object({
        blindUnits: z.array(z.object({
          unit: z.string(), label: z.string(),
          members: z.array(z.string()),
          previews: z.array(cardSummary),
        })),
        keyring: z.array(z.object({
          member: z.string(), preview: cardSummary.nullable(),
        })),
      }),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const seasons = await shopSeasons(db, args.artist);
      const current = seasons[0] ?? null;
      const season = (args.season && seasons.includes(args.season))
        ? args.season : current;
      const cls = shopClass(args.artist);
      let poolCount = 0;
      let previewRows: CatalogRow[] = [];
      const memberPoolRows: { member: string; poolCount: number; giftNo: string | null; preview: CatalogRow | null }[] = [];
      const roster = await currentRoster(db, args.artist);
      if (season) {
        const pool = (await db.select().from(schema.catalog)
          .where(and(eq(schema.catalog.artist, args.artist),
            eq(schema.catalog.season, season), eq(schema.catalog.class, cls))))
          .filter((r) => isCurrentMemberCard(r, roster));
        poolCount = pool.length;
        const byMember = new Map<string, CatalogRow[]>();
        for (const r of pool) {
          const list = byMember.get(r.member) ?? [];
          list.push(r);
          byMember.set(r.member, list);
        }
        previewRows = [...byMember.values()].map((list) => list[0]).filter(
          (r): r is CatalogRow => Boolean(r),
        ).slice(0, 8);
        // 成员分块池：女团单人 FCO 池 / 男团单人 BTO 池，一块一个成员
        const premierRows = args.artist !== "idntt"
          ? await db.select().from(schema.catalog)
            .where(and(eq(schema.catalog.artist, args.artist),
              eq(schema.catalog.season, season),
              eq(schema.catalog.class, "Premier")))
          : [];
        const giftNoByMember = new Map<string, string>();
        for (const member of byMember.keys()) {
          const gift = pickPremierGift(
            premierRows.filter((r) => r.member === member), args.artist);
          if (gift) giftNoByMember.set(member, gift.collectionNo);
        }
        // 目录暂无 Basic 卡的现役成员（idntt SunJae 等四位）也进成员头像排：
        // poolCount 0、预览用其最新赛季 Event 卡，界面说明暂无 BTO 单人池，
        // 其 Event 卡在年度混池 / 节日池购买。不虚构 Basic 卡。
        for (const member of EXTRA_ROSTER_MEMBERS[args.artist] ?? []) {
          if (byMember.has(member)) continue;
          memberPoolRows.push({
            member, poolCount: 0, giftNo: null,
            preview: await memberFallbackCard(db, args.artist, member),
          });
        }
        // 成员池按成员公开顺序排（tripleS S1→S24、ARTMS 公开顺序、idntt id1→id24）
        for (const [member, list] of [...byMember.entries()].sort(
          (a, b) => memberOrderCompare(args.artist, a[0], b[0]),
        )) {
          const preview = list[0];
          if (!preview) continue;
          memberPoolRows.push({
            member, poolCount: list.length,
            giftNo: giftNoByMember.get(member) ?? null, preview,
          });
        }
        memberPoolRows.sort(
          (a, b) => memberOrderCompare(args.artist, a.member, b.member),
        );
      }
      const events = saleEvents().filter((e) => e.status !== "ended");
      const eventSeasons = new Map<string, string | null>();
      for (const a of ARTISTS) eventSeasons.set(a, await currentSeason(db, a));
      const eventPreview = new Map<string, CatalogRow | null>();
      for (const e of events.slice(0, 12)) {
        const s = eventSeasons.get(e.artist);
        if (!s) { eventPreview.set(e.id, null); continue; }
        const eventRoster = await currentRoster(db, e.artist);
        const rows = (await db.select().from(schema.catalog)
          .where(and(eq(schema.catalog.artist, e.artist),
            eq(schema.catalog.season, s), eq(schema.catalog.class, e.class))))
          .filter((r) => isOfficialCosmoShopObjekt(r)
            && isCurrentMemberCard(r, eventRoster));
        if (!rows.length) { eventPreview.set(e.id, null); continue; }
        if (e.class === "Double" || e.class === "Event") {
          // 特别售卖通知预览优先展示最近官方公开售卖的线上 Z 编号卡
          rows.sort((a, b) => b.catalogCreatedAt - a.catalogCreatedAt
            || b.collectionNo.localeCompare(a.collectionNo)
            || a.member.localeCompare(b.member));
          eventPreview.set(e.id, rows[0] ?? null);
          continue;
        }
        let hash = 0;
        for (const ch of e.id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
        eventPreview.set(e.id, rows[hash % rows.length] ?? null);
      }
      // 年度活动：所有季节 Double/Event 官方售卖线上卡，单成员混池（一块一个成员）
      const annualWindow = annualEventWindow();
      const annual = await annualPoolRows(db, args.artist);
      const annualByMember = new Map<string, CatalogRow[]>();
      for (const r of annual.rows) {
        const list = annualByMember.get(r.member) ?? [];
        list.push(r);
        annualByMember.set(r.member, list);
      }
      const annualMemberPools = [...annualByMember.entries()]
        // 年度商品按成员公开顺序排（tripleS S1→S24、ARTMS 公开顺序、idntt id1 起）
        .sort((a, b) => memberOrderCompare(args.artist, a[0], b[0]))
        .flatMap(([member, list]) => {
          const preview = list[0];
          if (!preview) return [];
          const bySeason = new Map<string, number>();
          for (const r of list) bySeason.set(r.season, (bySeason.get(r.season) ?? 0) + 1);
          const seasonBreakdown = [...bySeason.entries()]
            .map(([season, count]) => ({ season, count }))
            .sort((a, b) => {
              const ia = REPRINT_SEASONS.indexOf(a.season as typeof REPRINT_SEASONS[number]);
              const ib = REPRINT_SEASONS.indexOf(b.season as typeof REPRINT_SEASONS[number]);
              if (ia !== -1 || ib !== -1) {
                return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
              }
              return seasonScore(a.season) - seasonScore(b.season);
            });
          return [{
            member,
            poolCount: list.length,
            doubleCount: list.filter((r) => r.class === "Double").length,
            eventCount: list.filter((r) => r.class === "Event").length,
            seasonBreakdown,
            preview,
          }];
        });
      // ByteS New 卡池（仅 tripleS）：盲盒按 msnz 分队出 Cream02 355A，
      // 钥匙扣按成员给 Cream02 356A；预览卡面来自目录实际卡
      const bytesBlindRows = args.artist === "triples"
        ? await bytesRows(db, "355A") : [];
      const bytesKeyringRows = args.artist === "triples"
        ? await bytesRows(db, "356A") : [];
      const blindByMember = new Map(bytesBlindRows.map((r) => [r.member, r]));
      const bytesBlindUnits = MSNZ_UNITS.map((u) => ({
        unit: u.id as string,
        label: u.label as string,
        members: [...u.members],
        previewRows: u.members
          .map((m) => blindByMember.get(m))
          .filter((r): r is CatalogRow => Boolean(r)),
      })).filter((u) => u.previewRows.length > 0);
      const bytesKeyring = [...bytesKeyringRows]
        .sort((a, b) => memberOrderCompare("triples", a.member, b.member));
      const allPreview = [...previewRows,
        ...memberPoolRows.map((m) => m.preview)
          .filter((r): r is CatalogRow => Boolean(r)),
        ...annualMemberPools.map((m) => m.preview),
        ...bytesBlindUnits.flatMap((u) => u.previewRows),
        ...bytesKeyring,
        ...[...eventPreview.values()].filter((r): r is CatalogRow => Boolean(r))];
      for (let i = 0; i < allPreview.length; i += 6) {
        await Promise.all(allPreview.slice(i, i + 6).map((r) => cacheImage(ctx, r, "thumb")));
      }
      const thumbs = await thumbUrlMap(ctx, allPreview.map((r) => r.slug));
      return {
        seasons,
        season,
        currentSeason: current,
        shopClass: cls,
        poolCount,
        preview: previewRows.map((r) => summarize(r, thumbs.get(r.slug) ?? null)),
        memberPools: memberPoolRows.map((m) => ({
          member: m.member, poolCount: m.poolCount, giftNo: m.giftNo,
          preview: m.preview
            ? summarize(m.preview, thumbs.get(m.preview.slug) ?? null)
            : null,
        })),
        unread: await shopUnreadCount(db, acct.id),
        annual: {
          live: annualWindow.live,
          startsAt: annualWindow.startsAt,
          endsAt: annualWindow.endsAt,
          nextStartsAt: annualWindow.nextStartsAt,
          season: annual.season,
          classes: [...new Set(annual.rows.map((r) => r.class))],
          poolCount: annual.rows.length,
          memberPools: annualMemberPools.map((m) => ({
            member: m.member, poolCount: m.poolCount,
            doubleCount: m.doubleCount, eventCount: m.eventCount,
            seasonBreakdown: m.seasonBreakdown,
            preview: summarize(m.preview, thumbs.get(m.preview.slug) ?? null),
          })),
        },
        events: events.map((e) => {
          const row = eventPreview.get(e.id) ?? null;
          return {
            id: e.id, artist: e.artist, date: e.date,
            announceDate: e.announceDate, class: e.class, status: e.status,
            season: eventSeasons.get(e.artist) ?? null,
            preview: row ? summarize(row, thumbs.get(row.slug) ?? null) : null,
          };
        }),
        bytes: {
          blindUnits: bytesBlindUnits.map((u) => ({
            unit: u.unit, label: u.label, members: u.members,
            previews: u.previewRows.map(
              (r) => summarize(r, thumbs.get(r.slug) ?? null),
            ),
          })),
          keyring: bytesKeyring.map((r) => ({
            member: r.member,
            preview: summarize(r, thumbs.get(r.slug) ?? null),
          })),
        },
      };
    },
  }),

  markShopRead: defineAction({
    description: "把 Shop 特别售卖通知标记为已读（清掉红点）。",
    request: z.object({ token: tokenField }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      await setMeta(db, `shop_notif_read:${acct.id}`, shanghaiToday().key);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  drawPack: defineAction({
    description: "Shop 无限购买（不扣 Points、不扣费）：所有池子购买数量按 Cosmo 网页版档位 1/4/8/15/25/40（Purchase N item(s)，不再只有单抽/五连/十连，也不用 1–100 下拉），quantity 传档位数字、省略为 1。全团常规池与成员分块池（女团单人 FCO / 男团单人 BTO，一块一个成员）只出所选赛季（默认当前 Season，可切之前赛季）的 First（女团）/ Basic（男团）；女团单人池每张独立 5% 额外赠予该成员所选赛季 Premier（tripleS 为 402Z，ARTMS 目录 Premier 为 401Z、同样 5% 赠予，买 N 张就独立判定 N 次）；Premier Class 与 Unit Objekt 都不在 Shop 售卖、任何池子不能直接买到 Premier/Unit（单人池 5% 赠予 Premier 与 Spin 出 Premier 保留；Unit 只能 Unit Grid 合成，男团 Spin UTO 保留）；特殊池只在特别售卖日开放且仍按当前 Season；特别售卖池中的 Double/Event 只包含官方公开在 Cosmo Shop 售卖的线上 Z 编号，其他活动/线下 A 编号不包含；年度活动池每年12月28日00:00至次年1月1日23:00（上海时间）开放，三团均为 Presint 01 SeaSon--成员名 单成员随机包（tripleS 五个01赛季 Double Class 混池，ARTMS/idntt 所有季节 Double/Event 混池；不能选具体卡/编号/赛季，显示价 USD 4.09/包但模拟器不扣费，卡带 RS/Reprint 标记）。买到的 Objekt 直接进入 Collect，不进未领取区、不需要 Receive all。tripleS ByteS 官方娃娃 New 卡池：pool=bytesBlind 选 msnz 分队（unit=moon/sun/neptune/zenith）盲盒，随机出该分队 6 位成员之一的 Cream02 355A（Double，+2 COMO）；pool=bytesKeyring 按成员选购钥匙扣，买哪位成员就给哪位成员的 Cream02 356A、不随机。两者无限购买、直接进 Collect、带 New 标志 24 小时。",
    request: z.object({
      token: tokenField,
      artist: z.enum(ARTISTS),
      pool: z.enum(["regular", "special", "member", "annual", "bytesBlind", "bytesKeyring"]).default("regular"),
      member: z.string().min(1).max(60).optional(),
      unit: z.enum(["moon", "sun", "neptune", "zenith"]).optional(),
      season: z.string().max(30).optional(),
      quantity: z.number().int().min(1).max(40).optional(),
    }),
    response: z.object({
      cards: z.array(z.object({ ownedId: z.number(), serial: z.string(), card: cardSummary })),
      gifts: z.array(z.object({ ownedId: z.number(), serial: z.string(), card: cardSummary })),
      comoGranted: z.number(),
      season: z.string(),
      poolClass: z.string(),
      pool: z.string(),
      member: z.string().nullable(),
      unit: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      await ensureComoMigration(ctx, acct);
      // 所有池子统一数量档位（Cosmo 网页版）：1/4/8/15/25/40
      const buyCount = args.quantity ?? 1;
      if (!SHOP_QUANTITIES.includes(buyCount)) {
        throw new Error(`购买数量只能选 ${SHOP_QUANTITIES.join("、")}（Purchase N item(s)）`);
      }
      const seasons = await shopSeasons(db, args.artist);
      const current = seasons[0] ?? null;
      if (!current) throw new Error("卡目录还没同步，先同步卡目录");
      // 常规池/单人池按所选赛季（可买之前赛季）；特别售卖与年度活动仍按当前 Season
      let season = current;
      if (args.pool !== "special" && args.pool !== "annual"
        && args.pool !== "bytesBlind" && args.pool !== "bytesKeyring"
        && args.season) {
        if (!seasons.includes(args.season)) {
          throw new Error(`${args.season} 赛季没有可购买的 ${shopClass(args.artist)} 卡，换个赛季试试`);
        }
        season = args.season;
      }
      let poolClass = shopClass(args.artist);
      if (args.pool === "special") {
        const live = saleEvents().find(
          (e) => e.artist === args.artist && e.status === "live",
        );
        if (!live) {
          throw new Error("今天没有该团体的特别售卖，特殊池未开放（看 Shop 售卖通知与活动日历）");
        }
        poolClass = live.class;
      }
      let rows: CatalogRow[];
      const giftRows: CatalogRow[] = [];
      const roster = await currentRoster(db, args.artist);
      if (args.pool === "bytesBlind" || args.pool === "bytesKeyring") {
        // ByteS 官方娃娃 New 卡池（仅 tripleS，Cream02 Double，+2 COMO/张）
        if (args.artist !== "triples") {
          throw new Error("ByteS 官方娃娃卡池只有 tripleS 有");
        }
        season = "Cream02";
        poolClass = "Double";
        if (args.pool === "bytesBlind") {
          const unit = MSNZ_UNITS.find((u) => u.id === args.unit);
          if (!unit) throw new Error("先选择 msnz 分队盲盒（moon / sun / neptune / zenith）");
          const unitPool = (await bytesRows(db, "355A"))
            .filter((r) => (unit.members as readonly string[]).includes(r.member));
          if (!unitPool.length) {
            throw new Error(`${unit.label} 分队盲盒池子为空，先同步卡目录`);
          }
          rows = [];
          for (let i = 0; i < buyCount; i++) {
            const pick = unitPool[Math.floor(Math.random() * unitPool.length)];
            if (pick) rows.push(pick);
          }
        } else {
          if (!args.member) throw new Error("先选择要购买哪位成员的钥匙扣");
          if (roster.size && !roster.has(args.member)) {
            throw new Error(`${args.member} 不是 tripleS 现役成员，没有该成员的钥匙扣`);
          }
          const card = (await bytesRows(db, "356A"))
            .find((r) => r.member === args.member);
          if (!card) {
            throw new Error(`目录里没有 ${args.member} 的 Cream02 356A，先同步卡目录`);
          }
          // 买哪位成员的钥匙扣就给哪位成员的 356A，不随机
          rows = Array.from({ length: buyCount }, () => card);
        }
      } else if (args.pool === "annual") {
        const window = annualEventWindow();
        if (!window.live) {
          const next = new Intl.DateTimeFormat("zh-CN", {
            timeZone: "Asia/Shanghai", year: "numeric", month: "long",
            day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
          }).format(new Date(window.nextStartsAt));
          throw new Error(`年度活动还没开启，下次开启：${next}（每年12月28日00:00至次年1月1日23:00）`);
        }
        if (!args.member) throw new Error("先选择成员（年度活动是单成员混池）");
        if (roster.size && !roster.has(args.member)) {
          throw new Error(`${args.member} 不是 ${args.artist} 现役成员，年度活动里没有该成员的池子`);
        }
        const annual = await annualPoolRows(db, args.artist);
        season = annual.season ?? current;
        const memberPool = annual.rows.filter((r) => r.member === args.member);
        if (!memberPool.length) {
          throw new Error(`${reprintPackName(args.member)} 池子为空，先同步卡目录`);
        }
        poolClass = [...new Set(memberPool.map((r) => r.class))].join("/");
        // 年度 Presint 包与所有池子同一数量档位（1/4/8/15/25/40），无购物车、直接购买
        rows = [];
        for (let i = 0; i < buyCount; i++) {
          const pick = memberPool[Math.floor(Math.random() * memberPool.length)];
          if (pick) rows.push(pick);
        }
      } else if (args.pool === "member") {
        if (!args.member) throw new Error("先选择成员");
        if (roster.size && !roster.has(args.member)) {
          throw new Error(`${args.member} 不是 ${args.artist} 现役成员，Shop 里没有该成员的池子`);
        }
        const memberPool = (await db.select().from(schema.catalog)
          .where(and(eq(schema.catalog.artist, args.artist),
            eq(schema.catalog.season, season),
            eq(schema.catalog.class, poolClass),
            eq(schema.catalog.member, args.member))))
          .filter((r) => isCurrentMemberCard(r, roster));
        if (!memberPool.length) {
          throw new Error(`${season} 赛季没有 ${args.member} 的 ${poolClass} 卡`);
        }
        rows = [];
        for (let i = 0; i < buyCount; i++) {
          const pick = memberPool[Math.floor(Math.random() * memberPool.length)];
          if (pick) rows.push(pick);
        }
        // 女团单人池赠予：每张独立 5%（1/20）额外赠予同成员同赛季 Premier
        //（tripleS 402Z；ARTMS 目录 Premier 为 401Z，与 tripleS 一致同样赠予；男团 BTO 池无赠予）
        const premierGift = args.artist === "idntt" ? undefined
          : pickPremierGift(await db.select().from(schema.catalog)
            .where(and(eq(schema.catalog.artist, args.artist),
              eq(schema.catalog.season, season),
              eq(schema.catalog.member, args.member),
              eq(schema.catalog.class, "Premier"))), args.artist);
        if (premierGift) {
          for (let i = 0; i < rows.length; i++) {
            if (Math.random() < 0.05) giftRows.push(premierGift);
          }
        }
      } else {
        // 全团随机池只出现现役成员；节日特别池单独成池，只出该节日 Class 的卡，不与常规 FCO/BTO 混池。
        // Double / Event 只包含官方公开在 Cosmo Shop 售卖的线上 Z 编号，
        // 其他活动/线下 A 编号不进入 Shop。
        const pool = (await db.select().from(schema.catalog)
          .where(and(eq(schema.catalog.artist, args.artist),
            eq(schema.catalog.season, season),
            eq(schema.catalog.class, poolClass))))
          .filter((r) => isOfficialCosmoShopObjekt(r)
            && isCurrentMemberCard(r, roster));
        rows = [];
        for (let i = 0; i < buyCount && pool.length; i++) {
          const pick = pool[Math.floor(Math.random() * pool.length)];
          if (pick) rows.push(pick);
        }
      }
      if (!rows.length) {
        throw new Error(args.pool === "special"
          ? `${season} 赛季没有官方公开在 Cosmo Shop 售卖的 ${poolClass} 线上卡，特殊池暂时无卡`
          : `${season} 赛季 ${poolClass} 卡池为空，先同步卡目录`);
      }
      const allRows = [...rows, ...giftRows];
      // Shop 买到的 Objekt 直接进入 Collect（已领取），不走未领取 / Receive all
      const { inserted, comoGranted } = await grantCards(
        ctx, acct.id, allRows,
        args.pool === "special" ? "特别售卖"
          : args.pool === "bytesBlind" ? "ByteS 盲盒"
          : args.pool === "bytesKeyring" ? "ByteS 钥匙扣"
          : args.pool === "annual"
            ? (args.member
              ? `${reprintPackName(args.member)} · RS/Reprint`
              : "年度活动")
          : args.pool === "member" ? "单人池" : "Shop 开包",
        true,
      );
      const thumbs = await thumbUrlMap(ctx, allRows.map((r) => r.slug));
      ctx.invalidateQueries();
      const toResult = (g: (typeof inserted)[number], row: CatalogRow | undefined) => {
        if (!row) throw new Error("抽卡结果异常");
        return { ownedId: g.id, serial: g.serial, card: summarize(row, thumbs.get(row.slug) ?? null) };
      };
      return {
        cards: inserted.slice(0, rows.length).map((g, i) => toResult(g, rows[i])),
        gifts: inserted.slice(rows.length).map((g, i) => toResult(g, giftRows[i])),
        comoGranted,
        season,
        poolClass,
        pool: args.pool,
        member: args.pool === "member" || args.pool === "annual"
          || args.pool === "bytesKeyring"
          ? (args.member ?? null) : null,
        unit: args.pool === "bytesBlind" ? (args.unit ?? null) : null,
      };
    },
  }),

  gridOverview: defineAction({
    description: "Grid 页总览：已完成 Grid 总数、赛季列表、该赛季 Edition/Grid/Unit Grid 卡与获得数（女团 1st/2nd/3rd Edition，男团 Grid + Unit Grid；tripleS Atom01 奖励编号特殊：1st 201Z/202Z、2nd 216Z/217Z、3rd 218Z/219Z）。",
    request: z.object({
      token: tokenField, artist: z.enum(ARTISTS),
      season: z.string().max(30).optional(),
    }),
    response: z.object({
      seasons: z.array(z.string()),
      season: z.string().nullable(),
      completedTotal: z.number(),
      editions: z.array(z.object({
        id: z.string(), label: z.string(), rangeLabel: z.string(),
        rewardClass: z.string(), obtained: z.number(),
        available: z.boolean(), memberCount: z.number(), readyCount: z.number(),
      })),
      members: z.array(z.object({
        member: z.string(), fcoCount: z.number(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const seasons = await artistSeasons(db, args.artist);
      const season = (args.season && seasons.includes(args.season))
        ? args.season : (await currentSeason(db, args.artist)) ?? seasons[0] ?? null;
      const claims = await db.select().from(schema.gridClaims)
        .where(and(eq(schema.gridClaims.accountId, acct.id),
          eq(schema.gridClaims.artist, args.artist)));
      const editions: {
        id: string; label: string; rangeLabel: string; rewardClass: string;
        obtained: number; available: boolean; memberCount: number; readyCount: number;
      }[] = [];
      if (season) {
        const ownedRows = await db.select().from(schema.owned)
          .where(and(eq(schema.owned.accountId, acct.id),
            eq(schema.owned.claimed, 1), eq(schema.owned.gridLocked, 0)));
        const catMap = await catalogBySlugs(db, ownedRows.map((r) => r.slug));
        const mine = ownedRows.flatMap((r) => {
          const c = catMap.get(r.slug);
          return c && c.artist === args.artist && c.season === season ? [c] : [];
        });
        const obtainedOf = (edition: string) =>
          claims.filter((c) => c.season === season && c.edition === edition).length;

        if (args.artist === "idntt") {
          const members = await db.all<{ member: string }>(
            sql`SELECT DISTINCT member FROM catalog WHERE artist = ${args.artist} AND season = ${season} AND class = 'Basic'`,
          );
          // 可重复合成：readyCount 按可完成套数算（每号未锁定张数的最小值求和）
          const countByMemberNo = new Map<string, number>();
          for (const c of mine) {
            if (c.class !== "Basic" || !GRID_NOS.includes(c.collectionNo)) continue;
            const key = `${c.member}|${c.collectionNo}`;
            countByMemberNo.set(key, (countByMemberNo.get(key) ?? 0) + 1);
          }
          let readySets = 0;
          for (const m of members) {
            readySets += Math.min(...GRID_NOS.map(
              (no) => countByMemberNo.get(`${m.member}|${no}`) ?? 0,
            ));
          }
          editions.push({
            id: "grid", label: "Grid", rangeLabel: rangeLabel(GRID_NOS),
            rewardClass: "Special", obtained: obtainedOf("grid"),
            available: members.length > 0, memberCount: members.length,
            readyCount: readySets,
          });
        } else {
          for (const ed of FEMALE_EDITIONS) {
            const rows = await db.all<{ member: string; collection_no: string }>(
              sql`SELECT DISTINCT member, collection_no FROM catalog WHERE artist = ${args.artist} AND season = ${season} AND class = 'First' AND collection_no IN (${sql.join(ed.nos.map((n) => sql`${n}`), sql`, `)})`,
            );
            const members = new Set(rows.map((r) => r.member));
            const countByMemberNo = new Map<string, number>();
            for (const c of mine) {
              if (c.class !== "First" || !(ed.nos as readonly string[]).includes(c.collectionNo)) continue;
              const key = `${c.member}|${c.collectionNo}`;
              countByMemberNo.set(key, (countByMemberNo.get(key) ?? 0) + 1);
            }
            let readyCount = 0;
            for (const m of members) {
              readyCount += Math.min(...ed.nos.map(
                (no) => countByMemberNo.get(`${m}|${no}`) ?? 0,
              ));
            }
            editions.push({
              id: ed.id, label: ed.label, rangeLabel: rangeLabel(ed.nos),
              rewardClass: "Special", obtained: obtainedOf(ed.id),
              available: rows.length > 0, memberCount: members.size, readyCount,
            });
          }
        }

        // Unit Grid：目录里有 Unit 卡的团体才显示（ARTMS 无 Unit，不显示）；
        // tripleS 只有 Cream02 及之后赛季才显示入口，之前赛季不显示
        const unitAny = await db.get<{ n: number }>(
          sql`SELECT COUNT(*) AS n FROM catalog WHERE artist = ${args.artist} AND class = 'Unit'`,
        );
        if (unitAny && unitAny.n > 0 && unitGridOpen(args.artist, season)) {
          const unitSeason = await db.get<{ n: number }>(
            sql`SELECT COUNT(*) AS n FROM catalog WHERE artist = ${args.artist} AND season = ${season} AND class = 'Unit'`,
          );
          // 材料编号组按各团 Special 编号；可合成数按同一组编号双方集齐计算
          const specialNosRows = await db.all<{ collection_no: string }>(
            sql`SELECT DISTINCT collection_no FROM catalog WHERE artist = ${args.artist} AND season = ${season} AND class = 'Special'`,
          );
          const pairs = specialPairsFromNos(specialNosRows.map((r) => r.collection_no));
          const nosByMember = new Map<string, Set<string>>();
          for (const c of mine) {
            if (c.class !== "Special") continue;
            const set = nosByMember.get(c.member) ?? new Set<string>();
            set.add(c.collectionNo);
            nosByMember.set(c.member, set);
          }
          const qualified = (member: string, nos: readonly string[]) =>
            nos.every((no) => nosByMember.get(member)?.has(no));
          let unitReady = 0;
          if (unitMode(args.artist, season) === "fixed") {
            const unitRows = await db.select().from(schema.catalog)
              .where(and(eq(schema.catalog.artist, args.artist),
                eq(schema.catalog.season, season),
                eq(schema.catalog.class, "Unit")));
            const seen = new Set<string>();
            for (const r of unitRows) {
              if (seen.has(r.member)) continue;
              seen.add(r.member);
              const pair = unitMembers(r);
              if (pair && pairs.some((pr) => pair.every((m) => qualified(m, pr.nos)))) {
                unitReady += 1;
              }
            }
          } else {
            for (const pr of pairs) {
              const n = [...nosByMember.keys()]
                .filter((m) => qualified(m, pr.nos)).length;
              unitReady += (n * (n - 1)) / 2;
            }
          }
          editions.push({
            id: "unit", label: "Unit Grid",
            rangeLabel: pairs.length
              ? pairs.map((pr) => pr.label.replace(" / ", "-")).join(" · ")
              : "Special ×2",
            rewardClass: "Unit", obtained: obtainedOf("unit"),
            available: Boolean(unitSeason && unitSeason.n > 0),
            memberCount: unitSeason?.n ?? 0, readyCount: unitReady,
          });
        }
      }
      // 成员横排：按当前赛季拥有的 FCO（女团 First）/ BTO（男团 Basic）卡数从多到少
      let members: { member: string; fcoCount: number }[] = [];
      if (season) {
        const poolClass = args.artist === "idntt" ? "Basic" : "First";
        const catalogMembers = await db.all<{ member: string }>(
          sql`SELECT DISTINCT member FROM catalog WHERE artist = ${args.artist} AND season = ${season} AND class = ${poolClass}`,
        );
        const allOwned = await db.select().from(schema.owned)
          .where(eq(schema.owned.accountId, acct.id));
        const allCat = await catalogBySlugs(db, allOwned.map((r) => r.slug));
        const counts = new Map<string, number>();
        for (const row of allOwned) {
          const c = allCat.get(row.slug);
          if (c && c.artist === args.artist && c.season === season
            && c.class === poolClass) {
            counts.set(c.member, (counts.get(c.member) ?? 0) + 1);
          }
        }
        // 目录暂无 Basic 卡的现役成员（idntt SunJae 等四位）也进成员排，
        // BTO 0 张排在后面，点开 Grid 详情看说明
        const memberNames = new Set(catalogMembers.map((r) => r.member));
        for (const member of EXTRA_ROSTER_MEMBERS[args.artist] ?? []) {
          memberNames.add(member);
        }
        members = [...memberNames]
          .map((member) => ({ member, fcoCount: counts.get(member) ?? 0 }))
          .sort((a, b) => b.fcoCount - a.fcoCount
            || memberOrderCompare(args.artist, a.member, b.member));
      }
      return {
        seasons, season,
        completedTotal: claims.length,
        editions, members,
      };
    },
  }),

  gridDetail: defineAction({
    description: "Grid 详情：Edition/Grid 看每位成员集齐进度；Unit Grid 固定组合赛季看配对，任选赛季看可选成员与候选 Unit 卡。",
    request: z.object({
      token: tokenField, artist: z.enum(ARTISTS),
      season: z.string().min(1).max(30),
      edition: z.enum(["1st", "2nd", "3rd", "grid", "unit"]),
    }),
    response: z.object({
      members: z.array(z.object({
        member: z.string(), ownedCount: z.number(), total: z.number(),
        ready: z.boolean(), claimedCount: z.number(), fcoCount: z.number(),
        cards: z.array(z.object({
          no: z.string(), card: cardSummary.nullable(),
          owned: z.boolean(), locked: z.boolean(), count: z.number(),
          copies: z.array(z.object({
            ownedId: z.number(), serial: z.string(), locked: z.boolean(),
          })),
        })),
        rewardCards: z.array(z.object({
          no: z.string(), card: cardSummary.nullable(),
        })),
      })),
      combos: z.array(z.object({
        combo: z.string(), members: z.array(z.string()),
        resultCard: cardSummary, ready: z.boolean(), obtained: z.number(),
        inputs: z.array(z.object({
          member: z.string(), ownedCount: z.number(), ready: z.boolean(),
          card: cardSummary.nullable(),
          copies: z.array(z.object({
            ownedId: z.number(), serial: z.string(), collectionId: z.string(),
          })),
          specials: z.array(specialStack),
        })),
      })),
      needsSync: z.boolean(),
      unitMode: z.string(),
      unitMembersList: z.array(z.object({
        member: z.string(), ownedCount: z.number(), ready: z.boolean(),
        card: cardSummary.nullable(),
        copies: z.array(z.object({
          ownedId: z.number(), serial: z.string(), collectionId: z.string(),
        })),
        specials: z.array(specialStack),
      })),
      specialPairs: z.array(z.object({
        nos: z.array(z.string()), label: z.string(),
      })),
      unitCards: z.array(z.object({
        combo: z.string(), members: z.array(z.string()), card: cardSummary,
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const claims = await db.select().from(schema.gridClaims)
        .where(and(eq(schema.gridClaims.accountId, acct.id),
          eq(schema.gridClaims.artist, args.artist),
          eq(schema.gridClaims.season, args.season),
          eq(schema.gridClaims.edition, args.edition)));
      const ownedRows = await db.select().from(schema.owned)
        .where(and(eq(schema.owned.accountId, acct.id), eq(schema.owned.claimed, 1)));
      const catMap = await catalogBySlugs(db, ownedRows.map((r) => r.slug));
      const mine = ownedRows.flatMap((r) => {
        const c = catMap.get(r.slug);
        return c && c.artist === args.artist && c.season === args.season
          ? [{ row: r, card: c }] : [];
      });

      if (args.edition === "unit") {
        // tripleS Cream02 之前赛季没有 Unit Grid：详情直接返回空，不给候选与组合
        if (!unitGridOpen(args.artist, args.season)) {
          return {
            members: [], combos: [], needsSync: false,
            unitMode: unitMode(args.artist, args.season),
            unitMembersList: [], specialPairs: [], unitCards: [],
          };
        }
        const unitRows = await db.select().from(schema.catalog)
          .where(and(eq(schema.catalog.artist, args.artist),
            eq(schema.catalog.season, args.season),
            eq(schema.catalog.class, "Unit")));
        // 同一组合多张（601A/602Z、401Z/402A）时优先 Z 数字版
        const byCombo = new Map<string, CatalogRow>();
        for (const r of unitRows) {
          const prev = byCombo.get(r.member);
          if (!prev || (r.collectionNo.endsWith("Z") && !prev.collectionNo.endsWith("Z"))) {
            byCombo.set(r.member, r);
          }
        }
        // 该赛季 Special 目录：材料编号组按各团 Special 编号（idntt 301/302，女团 201/202、203/204、205/206）
        const specialCatalog = await db.select().from(schema.catalog)
          .where(and(eq(schema.catalog.artist, args.artist),
            eq(schema.catalog.season, args.season),
            eq(schema.catalog.class, "Special")));
        const specialPairs = specialPairsFromNos(specialCatalog.map((r) => r.collectionNo));
        const pairNos = new Set(specialPairs.flatMap((pr) => pr.nos));
        // 候选 Special（含未领取/已锁定，界面标注状态；可用 = 已领取且未锁定）
        const allOwned = await db.select().from(schema.owned)
          .where(eq(schema.owned.accountId, acct.id));
        const allCat = await catalogBySlugs(db, allOwned.map((r) => r.slug));
        const now = Date.now();
        interface SpecialCopy {
          ownedId: number; serial: string;
          claimed: boolean; locked: boolean; isNew: boolean;
        }
        const stacksByMember = new Map<string, Map<string, {
          card: CatalogRow; copies: SpecialCopy[];
        }>>();
        const usableNosByMember = new Map<string, Set<string>>();
        for (const row of allOwned) {
          const card = allCat.get(row.slug);
          if (!card || card.artist !== args.artist || card.season !== args.season
            || card.class !== "Special" || !pairNos.has(card.collectionNo)) continue;
          const bySlug = stacksByMember.get(card.member) ?? new Map();
          const stack = bySlug.get(card.slug) ?? { card, copies: [] };
          stack.copies.push({
            ownedId: row.id, serial: row.serial,
            claimed: row.claimed === 1, locked: row.gridLocked === 1,
            isNew: row.claimed === 0 || now - row.obtainedAt < 7 * 24 * 3600 * 1000,
          });
          bySlug.set(card.slug, stack);
          stacksByMember.set(card.member, bySlug);
          if (row.claimed === 1 && row.gridLocked === 0) {
            const set = usableNosByMember.get(card.member) ?? new Set<string>();
            set.add(card.collectionNo);
            usableNosByMember.set(card.member, set);
          }
        }
        const memberReady = (member: string) => specialPairs.some((pr) =>
          pr.nos.every((no) => usableNosByMember.get(member)?.has(no)));
        const combosRaw = [...byCombo.values()].map((unit) => {
          const pair = unitMembers(unit);
          return { unit, pair };
        });
        const needsSync = combosRaw.length > 0 && combosRaw.every((c) => !c.pair);
        const specialPreview = new Map<string, CatalogRow>();
        for (const r of specialCatalog) {
          if (!specialPreview.has(r.member)) specialPreview.set(r.member, r);
        }
        // 目录暂无 Special 卡的现役成员（idntt SunJae 等四位）也进
        // Unit Grid 成员名单/筛选，预览用其最新赛季 Event 卡、无材料可选
        for (const member of EXTRA_ROSTER_MEMBERS[args.artist] ?? []) {
          if (specialPreview.has(member)) continue;
          const fallback = await memberFallbackCard(db, args.artist, member);
          if (fallback) specialPreview.set(member, fallback);
        }
        const thumbSlugs = [
          ...combosRaw.map((c) => c.unit.slug),
          ...[...stacksByMember.values()].flatMap((m) => [...m.keys()]),
          ...[...specialPreview.values()].map((r) => r.slug),
        ];
        const thumbs = await thumbUrlMap(ctx, thumbSlugs);
        const stacksOf = (member: string) =>
          [...(stacksByMember.get(member)?.values() ?? [])]
            .map(({ card, copies }) => ({
              card: summarize(card, thumbs.get(card.slug) ?? null),
              count: copies.length,
              usableCount: copies.filter((c) => c.claimed && !c.locked).length,
              copies: [...copies].sort((a, b) =>
                Number(b.claimed && !b.locked) - Number(a.claimed && !a.locked)
                || a.serial.localeCompare(b.serial, undefined, { numeric: true })),
            }))
            .sort((a, b) => a.card.collectionNo.localeCompare(b.card.collectionNo));
        const usableCopiesOf = (member: string) =>
          stacksOf(member).flatMap((st) => st.copies
            .filter((c) => c.claimed && !c.locked)
            .map((c) => ({
              ownedId: c.ownedId, serial: c.serial,
              collectionId: st.card.collectionId,
            })));
        const unitMembersList = [...specialPreview.entries()]
          .map(([member, preview]) => {
            const specials = stacksOf(member);
            const ownedCount = specials.reduce((n, st) => n + st.usableCount, 0);
            const card = specials[0]?.card
              ?? summarize(preview, thumbs.get(preview.slug) ?? null);
            return {
              member, ownedCount, ready: memberReady(member), card,
              copies: usableCopiesOf(member), specials,
            };
          })
          .sort((a, b) => Number(b.ready) - Number(a.ready)
            || b.ownedCount - a.ownedCount
            || memberOrderCompare(args.artist, a.member, b.member));
        const unitCards = combosRaw
          .filter((c) => c.pair)
          .map(({ unit, pair }) => ({
            combo: unit.member,
            members: [...(pair as [string, string])],
            card: summarize(unit, thumbs.get(unit.slug) ?? null),
          }));
        const combos = combosRaw
          .filter((c) => c.pair)
          .map(({ unit, pair }) => {
            const members = pair as [string, string];
            const inputs = members.map((member) => {
              const specials = stacksOf(member);
              return {
                member,
                ownedCount: specials.reduce((n, st) => n + st.usableCount, 0),
                ready: memberReady(member),
                card: specials[0]?.card ?? null,
                copies: usableCopiesOf(member),
                specials,
              };
            });
            // 两位成员要用同一组编号：存在一组双方都集齐才算可合成
            const ready = specialPairs.some((pr) => members.every((member) =>
              pr.nos.every((no) => usableNosByMember.get(member)?.has(no))));
            return {
              combo: unit.member,
              members: [...members],
              resultCard: summarize(unit, thumbs.get(unit.slug) ?? null),
              ready,
              obtained: claims.filter((c) => c.member === unit.member).length,
              inputs,
            };
          })
          .sort((a, b) => Number(b.ready) - Number(a.ready)
            || a.members.join().localeCompare(b.members.join()));
        return {
          members: [], combos, needsSync,
          unitMode: unitMode(args.artist, args.season),
          unitMembersList, unitCards,
          specialPairs: specialPairs.map((pr) => ({ nos: [...pr.nos], label: pr.label })),
        };
      }

      const isMale = args.artist === "idntt";
      const editionDef = FEMALE_EDITIONS.find((e) => e.id === args.edition);
      const nos: readonly string[] = isMale ? GRID_NOS : (editionDef?.nos ?? GRID_NOS);
      const inputClass = isMale ? "Basic" : "First";
      const catalogCards = await db.select().from(schema.catalog)
        .where(and(eq(schema.catalog.artist, args.artist),
          eq(schema.catalog.season, args.season),
          eq(schema.catalog.class, inputClass),
          inArray(schema.catalog.collectionNo, [...nos])));
      // 目录暂无 Basic 卡的现役成员（idntt SunJae 等四位）也列出，
      // 槽位为空、界面说明暂不能 Grid
      const membersList = [...new Set([
        ...catalogCards.map((c) => c.member),
        ...(EXTRA_ROSTER_MEMBERS[args.artist] ?? []),
      ])].sort((a, b) => memberOrderCompare(args.artist, a, b));
      const rewardNos: readonly string[] = isMale
        ? ["301Z", "302Z"]
        : (femaleRewardNos(args.artist, args.season, args.edition)
          ?? ["201Z", "202Z"]);
      const rewardCatalog = await db.select().from(schema.catalog)
        .where(and(eq(schema.catalog.artist, args.artist),
          eq(schema.catalog.season, args.season),
          eq(schema.catalog.class, "Special"),
          inArray(schema.catalog.collectionNo, [...rewardNos])));
      const thumbs = await thumbUrlMap(ctx, [
        ...catalogCards.map((c) => c.slug),
        ...rewardCatalog.map((c) => c.slug),
      ]);
      const allOwnedRows = await db.select().from(schema.owned)
        .where(eq(schema.owned.accountId, acct.id));
      const allCatMap = await catalogBySlugs(db, allOwnedRows.map((r) => r.slug));
      const fcoCounts = new Map<string, number>();
      for (const row of allOwnedRows) {
        const c = allCatMap.get(row.slug);
        if (c && c.artist === args.artist && c.season === args.season
          && c.class === inputClass) {
          fcoCounts.set(c.member, (fcoCounts.get(c.member) ?? 0) + 1);
        }
      }
      const members = membersList.map((member) => {
        const cards = nos.map((no) => {
          const row = catalogCards.find((c) => c.member === member && c.collectionNo === no);
          const copies = mine.filter(
            (m) => m.card.member === member && m.card.collectionNo === no
              && m.card.class === inputClass,
          );
          const unlocked = copies.some((m) => m.row.gridLocked === 0);
          return {
            no,
            card: row ? summarize(row, thumbs.get(row.slug) ?? null) : null,
            owned: unlocked,
            locked: !unlocked && copies.length > 0,
            count: copies.filter((m) => m.row.gridLocked === 0).length,
            copies: copies.map((m) => ({
              ownedId: m.row.id, serial: m.row.serial,
              locked: m.row.gridLocked === 1,
            })),
          };
        });
        const ownedCount = cards.filter((c) => c.owned).length;
        return {
          member, ownedCount, total: nos.length,
          ready: ownedCount >= nos.length,
          fcoCount: fcoCounts.get(member) ?? 0,
          claimedCount: claims.filter((c) => c.member === member).length,
          cards,
          rewardCards: rewardNos.map((no) => {
            const row = rewardCatalog.find(
              (c) => c.member === member && c.collectionNo === no,
            );
            return {
              no,
              card: row ? summarize(row, thumbs.get(row.slug) ?? null) : null,
            };
          }),
        };
      }).sort((a, b) => b.fcoCount - a.fcoCount
        || Number(b.ready) - Number(a.ready)
        || b.ownedCount - a.ownedCount
        || memberOrderCompare(args.artist, a.member, b.member));
      return {
        members, combos: [], needsSync: false,
        unitMode: unitMode(args.artist, args.season),
        unitMembersList: [], unitCards: [], specialPairs: [],
      };
    },
  }),

  gridClaim: defineAction({
    description: "完成 Grid 领取奖励：Edition/Grid 集齐后得 Special（每月 +1 COMO；tripleS Atom01 奖励为 1st 201Z/202Z、2nd 216Z/217Z、3rd 218Z/219Z，不套 203Z–206Z）；Unit Grid 两位成员各放入同一组编号的两张 Special（idntt 301+302，女团 201+202/203+204/205+206，共 4 张）合成 Unit（+4 COMO）。Unit 不随机：用哪两位成员合成，得到的就是这两位成员的那张 Unit。参与卡锁定不可传送，可重复合成。",
    request: z.object({
      token: tokenField, artist: z.enum(ARTISTS),
      member: z.string().min(1).max(80), season: z.string().min(1).max(30),
      edition: z.enum(["1st", "2nd", "3rd", "grid", "unit"]),
      memberB: z.string().min(1).max(80).optional(),
      ownedIds: z.array(z.number().int().positive()).max(20).optional(),
      specialNos: z.array(z.string().min(1).max(10)).max(2).optional(),
    }),
    response: z.object({
      rewardCard: cardSummary,
      serial: z.string(),
      comoGranted: z.number(),
      locked: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      await ensureComoMigration(ctx, acct);
      const ownedRows = await db.select().from(schema.owned)
        .where(and(eq(schema.owned.accountId, acct.id),
          eq(schema.owned.claimed, 1), eq(schema.owned.gridLocked, 0)));
      const catMap = await catalogBySlugs(db, ownedRows.map((r) => r.slug));
      const mine = ownedRows.flatMap((r) => {
        const c = catMap.get(r.slug);
        return c && c.artist === args.artist && c.season === args.season
          ? [{ row: r, card: c }] : [];
      });

      let reward: CatalogRow | undefined;
      const lockIds: number[] = [];

      let claimMember = args.member;
      if (args.edition === "unit") {
        if (!unitGridOpen(args.artist, args.season)) {
          throw new Error(
            `${args.season} 赛季没有 Unit Grid（tripleS 从 Cream02 开始 Grid 才有 Unit Grid）`,
          );
        }
        const mode = unitMode(args.artist, args.season);
        const unitRowsAll = await db.select().from(schema.catalog)
          .where(and(eq(schema.catalog.artist, args.artist),
            eq(schema.catalog.season, args.season),
            eq(schema.catalog.class, "Unit")));
        if (!unitRowsAll.length) {
          throw new Error(`${args.season} 赛季暂无 Unit Grid（目录里没有 Unit 卡）`);
        }
        // 同一组合多张时优先 Z 数字版
        const byCombo = new Map<string, CatalogRow>();
        for (const r of unitRowsAll) {
          const prev = byCombo.get(r.member);
          if (!prev || (r.collectionNo.endsWith("Z") && !prev.collectionNo.endsWith("Z"))) {
            byCombo.set(r.member, r);
          }
        }
        const unitPool = [...byCombo.values()];
        let pair: [string, string];
        if (mode === "fixed") {
          reward = byCombo.get(args.member);
          if (!reward) throw new Error("目录里没有这个固定组合的 Unit 卡");
          const parsed = unitMembers(reward);
          if (!parsed) throw new Error("卡目录还没同步组合成员，先在 Profile 同步最新卡目录");
          pair = parsed;
        } else {
          if (!args.memberB) throw new Error("任选两位不同成员合成");
          if (args.memberB === args.member) throw new Error("要选两位不同成员");
          pair = [args.member, args.memberB];
          // Unit 不随机：结果正是这两位成员的那张 Unit（成员集合完全一致）
          reward = unitPool.find((r) => {
            const members = unitMembers(r);
            return members && members.includes(pair[0]) && members.includes(pair[1]);
          });
          if (!reward) {
            throw new Error(
              `${args.season} 赛季没有 ${pair[0]} × ${pair[1]} 的 Unit Objekt，换一对有 Unit 的成员合成`,
            );
          }
          claimMember = reward.member;
        }
        // 材料：两位成员各放入同一组编号的两张 Special（共 4 张），编号按各团 Special 编号
        const specialCatalog = await db.select().from(schema.catalog)
          .where(and(eq(schema.catalog.artist, args.artist),
            eq(schema.catalog.season, args.season),
            eq(schema.catalog.class, "Special")));
        const pairs = specialPairsFromNos(specialCatalog.map((r) => r.collectionNo));
        if (!pairs.length) throw new Error(`${args.season} 赛季目录里没有成对的 Special 编号，无法 Unit Grid`);
        const preferred = new Set(args.ownedIds ?? []);
        const hasUsable = (member: string, no: string) => mine.some(
          (m) => m.card.class === "Special" && m.card.member === member
            && m.card.collectionNo === no,
        );
        let chosenPair = args.specialNos?.length === 2
          ? pairs.find((pr) => pr.nos[0] === args.specialNos?.[0]
            && pr.nos[1] === args.specialNos?.[1])
          : undefined;
        if (args.specialNos?.length === 2 && !chosenPair) {
          throw new Error(`编号组 ${args.specialNos.join(" / ")} 不是 ${args.season} 的 Special 编号组（${pairs.map((pr) => pr.label).join("、")}）`);
        }
        chosenPair ??= pairs.find((pr) => pair.every((member) =>
          pr.nos.every((no) => hasUsable(member, no))));
        if (!chosenPair) {
          const label = pairs.map((pr) => pr.label).join(" 或 ");
          throw new Error(`还缺材料：两位成员各要放入同一组编号的两张 Special（${label}，共 4 张，已领取且未锁定）`);
        }
        for (const member of pair) {
          for (const no of chosenPair.nos) {
            const input = mine.find(
              (m) => preferred.has(m.row.id) && !lockIds.includes(m.row.id)
                && m.card.class === "Special" && m.card.member === member
                && m.card.collectionNo === no,
            ) ?? mine.find(
              (m) => !lockIds.includes(m.row.id)
                && m.card.class === "Special" && m.card.member === member
                && m.card.collectionNo === no,
            );
            if (!input) {
              throw new Error(`还缺 ${member} 的 ${no.replace(/Z$/, "")} Special ${args.artist === "idntt" ? "Type" : "Class"} Objekt（${args.season}，已领取且未锁定）`);
            }
            lockIds.push(input.row.id);
          }
        }
      } else {
        const isMale = args.artist === "idntt";
        const editionDef = FEMALE_EDITIONS.find((e) => e.id === args.edition);
        const nos: readonly string[] = isMale ? GRID_NOS : (editionDef?.nos ?? GRID_NOS);
        const inputClass = isMale ? "Basic" : "First";
        const preferred = new Set(args.ownedIds ?? []);
        for (const no of nos) {
          const input = mine.find(
            (m) => preferred.has(m.row.id)
              && m.card.class === inputClass && m.card.member === args.member
              && m.card.collectionNo === no,
          ) ?? mine.find(
            (m) => m.card.class === inputClass && m.card.member === args.member
              && m.card.collectionNo === no,
          );
          if (!input) {
            throw new Error(`还没集齐：缺 ${args.member} ${no}（已领取且未锁定的 ${inputClass} 卡）`);
          }
          lockIds.push(input.row.id);
        }
        const rewardNos: readonly string[] = isMale
          ? ["301Z", "302Z"]
          : (femaleRewardNos(args.artist, args.season, args.edition)
            ?? ["201Z", "202Z", "203Z", "204Z"]);
        const specials = await db.select().from(schema.catalog)
          .where(and(eq(schema.catalog.artist, args.artist),
            eq(schema.catalog.member, args.member),
            eq(schema.catalog.season, args.season),
            eq(schema.catalog.class, "Special")));
        const inRange = specials.filter((s) => rewardNos.includes(s.collectionNo));
        // tripleS Atom01 奖励编号特殊，只发 201/202、216/217、218/219，
        // 目录缺该编号时报错，绝不回退到 203Z–206Z 或其他 Special
        const atom01Strict = args.artist === "triples" && args.season === "Atom01";
        const pool = inRange.length ? inRange : (atom01Strict ? [] : specials);
        reward = pool[Math.floor(Math.random() * pool.length)];
        if (!reward && !atom01Strict) {
          const seasonSpecials = await db.select().from(schema.catalog)
            .where(and(eq(schema.catalog.artist, args.artist),
              eq(schema.catalog.season, args.season),
              eq(schema.catalog.class, "Special")));
          reward = seasonSpecials[Math.floor(Math.random() * seasonSpecials.length)];
        }
        if (!reward) throw new Error("卡目录里没有可发放的 Special 奖励卡");
      }

      await db.insert(schema.gridClaims).values({
        accountId: acct.id, artist: args.artist, member: claimMember,
        season: args.season, edition: args.edition, como: 0, claimedAt: Date.now(),
      });
      const locked = await lockOwnedCards(ctx, lockIds);
      // Grid / Unit 合成卡直接进 Collect，不进未领取紫框（只有 Reward 需要领取）
      const { inserted, comoGranted } = await grantCards(
        ctx, acct.id, [reward],
        args.edition === "unit" ? "Unit Grid 合成" : "Grid 奖励", true,
        // Grid Special 为 Z-Type（合成前可传送）；合成的 Unit 可以传送
        { zType: args.edition === "unit" ? 0 : 1 },
      );
      const thumbs = await thumbUrlMap(ctx, [reward.slug]);
      ctx.invalidateQueries();
      return {
        rewardCard: summarize(reward, thumbs.get(reward.slug) ?? null),
        serial: inserted[0]?.serial ?? "",
        comoGranted,
        locked,
      };
    },
  }),

  spinCandidates: defineAction({
    description: "Spin 可投入的卡：当前团体、指定赛季、已领取、可传送且未被 Grid 锁定的 Objekt；附该赛季 Spin 概率。",
    request: z.object({
      token: tokenField, artist: z.enum(ARTISTS),
      season: z.string().max(30).optional(),
    }),
    response: z.object({
      seasons: z.array(z.string()),
      season: z.string().nullable(),
      odds: z.array(z.object({ class: z.string(), pct: z.number() })),
      failPct: z.number(),
      candidates: z.array(z.object({
        ownedId: z.number(), serial: z.string(), card: cardSummary,
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const seasons = await artistSeasons(db, args.artist);
      const season = (args.season && seasons.includes(args.season))
        ? args.season : (await currentSeason(db, args.artist)) ?? seasons[0] ?? null;
      const rows = await db.select().from(schema.owned)
        .where(and(eq(schema.owned.accountId, acct.id),
          eq(schema.owned.claimed, 1), eq(schema.owned.gridLocked, 0)))
        .orderBy(desc(schema.owned.id)).limit(400);
      const catMap = await catalogBySlugs(db, rows.map((r) => r.slug));
      const mine = rows.filter((r) => {
        const c = catMap.get(r.slug);
        return c && c.artist === args.artist && c.season === season
          && !isNonTransferable(c);
      });
      const thumbs = await thumbUrlMap(ctx, mine.map((r) => r.slug));
      const odds = season ? await resolveSpinOdds(db, args.artist, season)
        : { entries: [], failPct: 0 };
      return {
        seasons, season,
        odds: odds.entries, failPct: odds.failPct,
        candidates: mine.slice(0, 200).flatMap((r) => {
          const c = catMap.get(r.slug);
          return c ? [{
            ownedId: r.id, serial: r.serial,
            card: summarize(c, thumbs.get(r.slug) ?? null),
          }] : [];
        }),
      };
    },
  }),

  spin: defineAction({
    description: "Spin（不需要票数）：投入一张该赛季可传送 Objekt，16 格预先按该赛季概率生成卡/Fail，选一格确认揭晓所选格（成功得该格卡并按 Class 发 COMO，卡直接进入 Collect 不需要 Receive all，Fail 碎卡）；Spin 池构成：女团只有 FCO、SCO（Grid 合成 Special，一般 201Z–206Z；tripleS Atom01 为 201Z/202Z/216Z/217Z/218Z/219Z，不套 203Z–206Z）、PCO（同团体同赛季 Premier 402Z）、Fail，男团只有 BTO、STO（Grid 合成 301Z/302Z）、UTO、Fail，其他 Class/Type（Double/Motion/Event 等）不进池；tripleS Divine01 有 2% 出 SCO 207Z/208Z/209Z/210Z；返回全部 16 格供全部查看，未选格不发放。",
    request: z.object({
      token: tokenField,
      ownedId: z.number().int().positive(),
      cell: z.number().int().min(0).max(15),
    }),
    response: z.object({
      success: z.boolean(),
      outcome: z.string(),
      cell: z.number(),
      season: z.string(),
      odds: z.array(z.object({ class: z.string(), pct: z.number() })),
      failPct: z.number(),
      inCard: cardSummary,
      outCard: cardSummary.nullable(),
      outSerial: z.string().nullable(),
      comoGranted: z.number(),
      board: z.array(z.object({
        cell: z.number(), outcome: z.string(), card: cardSummary.nullable(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      await ensureComoMigration(ctx, acct);
      const ownedRow = (await db.select().from(schema.owned)
        .where(and(eq(schema.owned.id, args.ownedId),
          eq(schema.owned.accountId, acct.id))))[0];
      if (!ownedRow) throw new Error("这张卡不在收藏里");
      if (ownedRow.claimed === 0) throw new Error("未领取的卡不能 Spin，先领取");
      if (ownedRow.gridLocked === 1) throw new Error("这张卡已用于 Grid 并锁定，不可 Spin");
      const inRow = (await db.select().from(schema.catalog)
        .where(eq(schema.catalog.slug, ownedRow.slug)))[0];
      if (!inRow) throw new Error("卡资料缺失");
      if (isNonTransferable(inRow)) {
        throw new Error(`${inRow.class} 类不可传送，也不能 Spin`);
      }
      // 按目录实际卡池校准概率（PCO 只限 402Z；Divine01 207Z–210Z 单独 2% 池）
      const odds = await resolveSpinOdds(db, inRow.artist, inRow.season);
      const available = odds.entries;
      const total = available.reduce((s, e) => s + e.pct, 0) + odds.failPct;
      // 本局 16 格预先生成：每格按该赛季概率抽 Class/Fail 并定好卡面；
      // 所选格决定实际结果，未选格只展示、不发放
      const pools = new Map<string, CatalogRow[]>();
      for (const entry of available) {
        pools.set(entry.class, await spinPool(db, inRow.artist, inRow.season, entry));
      }
      const boardRaw: { cell: number; outcome: string; row: CatalogRow | null }[] = [];
      for (let cell = 0; cell < 16; cell++) {
        let roll = Math.random() * total;
        let cellOutcome = "Fail";
        for (const entry of available) {
          roll -= entry.pct;
          if (roll <= 0) { cellOutcome = entry.class; break; }
        }
        const pool = pools.get(cellOutcome) ?? [];
        const row = cellOutcome === "Fail" || !pool.length
          ? null : (pool[Math.floor(Math.random() * pool.length)] ?? null);
        boardRaw.push({ cell, outcome: row ? cellOutcome : "Fail", row });
      }
      const chosenCell = boardRaw[args.cell] ?? { cell: args.cell, outcome: "Fail", row: null };
      let outcome = chosenCell.outcome;
      const success = outcome !== "Fail" && Boolean(chosenCell.row);

      await db.delete(schema.owned).where(eq(schema.owned.id, args.ownedId));

      let outRow: CatalogRow | null = null;
      let outSerial: string | null = null;
      let comoGranted = 0;
      if (success && chosenCell.row) {
        outRow = chosenCell.row;
        // Spin 得到的 Objekt 直接进入 Collect（已领取），不走未领取 / Receive all
        const granted = await grantCards(ctx, acct.id, [outRow], "Spin 成功", true);
        outSerial = granted.inserted[0]?.serial ?? null;
        comoGranted = granted.comoGranted;
      } else {
        outcome = "Fail";
      }
      await db.insert(schema.spinHistory).values({
        accountId: acct.id,
        slugIn: inRow.slug, collectionIdIn: inRow.collectionId, classIn: inRow.class,
        success: outRow ? 1 : 0,
        slugOut: outRow?.slug ?? null, collectionIdOut: outRow?.collectionId ?? null,
        createdAt: Date.now(),
      });
      const boardRows = boardRaw.flatMap((b) => (b.row ? [b.row] : []));
      for (let i = 0; i < boardRows.length; i += 6) {
        await Promise.all(boardRows.slice(i, i + 6).map((r) => cacheImage(ctx, r, "thumb")));
      }
      const thumbs = await thumbUrlMap(ctx, [
        inRow.slug, ...boardRows.map((r) => r.slug),
      ]);
      ctx.invalidateQueries();
      return {
        success: Boolean(outRow),
        outcome,
        cell: args.cell,
        season: inRow.season,
        odds: odds.entries,
        failPct: odds.failPct,
        inCard: summarize(inRow, thumbs.get(inRow.slug) ?? null),
        outCard: outRow ? summarize(outRow, thumbs.get(outRow.slug) ?? null) : null,
        outSerial,
        comoGranted,
        board: boardRaw.map((b) => ({
          cell: b.cell,
          outcome: b.outcome,
          card: b.row ? summarize(b.row, thumbs.get(b.row.slug) ?? null) : null,
        })),
      };
    },
  }),

  spinHistory: defineAction({
    description: "当前团体 Spin 历史记录与成功率统计。",
    request: z.object({ token: tokenField, artist: z.enum(ARTISTS) }),
    response: z.object({
      total: z.number(), wins: z.number(),
      history: z.array(z.object({
        id: z.number(), collectionIdIn: z.string(), classIn: z.string(),
        success: z.boolean(), collectionIdOut: z.string().nullable(), createdAt: z.number(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const rows = await db.select().from(schema.spinHistory)
        .where(eq(schema.spinHistory.accountId, acct.id))
        .orderBy(desc(schema.spinHistory.id)).limit(300);
      const catMap = await catalogBySlugs(db, rows.map((r) => r.slugIn));
      const mine = rows.filter((r) => catMap.get(r.slugIn)?.artist === args.artist);
      return {
        total: mine.length,
        wins: mine.filter((r) => r.success === 1).length,
        history: mine.slice(0, 50).map((r) => ({
          id: r.id, collectionIdIn: r.collectionIdIn, classIn: r.classIn,
          success: r.success === 1, collectionIdOut: r.collectionIdOut, createdAt: r.createdAt,
        })),
      };
    },
  }),

  sendCards: defineAction({
    description: "多选模拟传送当前团体的卡给一个虚拟昵称；已获得的 COMO 保留，接收者不重复获得一次性 COMO。",
    request: z.object({
      token: tokenField,
      artist: z.enum(ARTISTS),
      ownedIds: z.array(z.number().int().positive()).min(1).max(50),
      nickname: z.string().trim().min(1, "填一下接收者昵称").max(30),
    }),
    response: z.object({ sent: z.number(), nickname: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const rows = await db.select().from(schema.owned)
        .where(and(inArray(schema.owned.id, args.ownedIds),
          eq(schema.owned.accountId, acct.id)));
      if (rows.length !== args.ownedIds.length) throw new Error("有卡已经不在收藏里了，刷新后再试");
      const catMap = await catalogBySlugs(db, rows.map((r) => r.slug));
      for (const r of rows) {
        const c = catMap.get(r.slug);
        if (!c) throw new Error("卡资料缺失");
        if (c.artist !== args.artist) throw new Error("只能传送当前团体的卡");
        if (r.claimed === 0) throw new Error(`「${c.collectionId}」还没领取，不能传送`);
        if (r.gridLocked === 1) throw new Error(`「${c.collectionId}」已用于 Grid 并锁定，不可传送`);
        if (isNonTransferable(c)) throw new Error(`「${c.collectionId}」是 ${c.class} 类，不可传送`);
      }
      for (const r of rows) {
        const c = catMap.get(r.slug);
        if (!c) continue;
        await db.delete(schema.owned).where(eq(schema.owned.id, r.id));
        await db.insert(schema.transfers).values({
          accountId: acct.id,
          direction: "out", nickname: args.nickname, slug: r.slug,
          collectionId: c.collectionId, status: "sent",
          serialNo: r.serialNo, zType: r.zType, createdAt: Date.now(),
        });
      }
      ctx.invalidateQueries();
      return { sent: rows.length, nickname: args.nickname };
    },
  }),

  inboxList: defineAction({
    description: "当前团体收件箱：待领取的赠卡（无系统预置赠卡）。",
    request: z.object({ token: tokenField, artist: z.enum(ARTISTS) }),
    response: z.object({
      items: z.array(z.object({
        id: z.number(), nickname: z.string(), createdAt: z.number(),
        serial: z.string(), card: cardSummary,
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const rows = await db.select().from(schema.transfers)
        .where(and(eq(schema.transfers.accountId, acct.id),
          eq(schema.transfers.direction, "in"),
          eq(schema.transfers.status, "pending")))
        .orderBy(desc(schema.transfers.id));
      const catMap = await catalogBySlugs(db, rows.map((r) => r.slug));
      const mine = rows.filter((r) => catMap.get(r.slug)?.artist === args.artist);
      const thumbs = await thumbUrlMap(ctx, mine.map((r) => r.slug));
      return {
        items: mine.flatMap((r) => {
          const c = catMap.get(r.slug);
          return c ? [{ id: r.id, nickname: r.nickname, createdAt: r.createdAt, serial: formatSerial(r.serialNo, r.zType), card: summarize(c, thumbs.get(r.slug) ?? null) }] : [];
        }),
      };
    },
  }),

  claimInbox: defineAction({
    description: "领取收件箱里的一张赠卡；已铸造卡转入不重复发放一次性 COMO。",
    request: z.object({ token: tokenField, transferId: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const row = (await db.select().from(schema.transfers)
        .where(and(eq(schema.transfers.id, args.transferId),
          eq(schema.transfers.accountId, acct.id))))[0];
      if (!row || row.direction !== "in" || row.status !== "pending") throw new Error("这张赠卡已经领取过了");
      const cat = (await db.select().from(schema.catalog).where(eq(schema.catalog.slug, row.slug)))[0];
      if (!cat) throw new Error("卡资料缺失");
      await db.update(schema.transfers).set({ status: "claimed" }).where(eq(schema.transfers.id, args.transferId));
      await grantCards(ctx, acct.id, [cat], `收件箱 · ${row.nickname}`, true, { como: false, serialNo: row.serialNo, zType: row.zType });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  claimAllInbox: defineAction({
    description: "一键领取当前团体收件箱全部赠卡。",
    request: z.object({ token: tokenField, artist: z.enum(ARTISTS) }),
    response: z.object({ claimed: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const rows = await db.select().from(schema.transfers)
        .where(and(eq(schema.transfers.accountId, acct.id),
          eq(schema.transfers.direction, "in"),
          eq(schema.transfers.status, "pending")));
      const catMap = await catalogBySlugs(db, rows.map((r) => r.slug));
      let claimed = 0;
      for (const r of rows) {
        const cat = catMap.get(r.slug);
        if (!cat || cat.artist !== args.artist) continue;
        await db.update(schema.transfers).set({ status: "claimed" }).where(eq(schema.transfers.id, r.id));
        await grantCards(ctx, acct.id, [cat], `收件箱 · ${r.nickname}`, true, { como: false, serialNo: r.serialNo, zType: r.zType });
        claimed += 1;
      }
      ctx.invalidateQueries();
      return { claimed };
    },
  }),

  transferHistory: defineAction({
    description: "当前团体传送记录：送出与收到的模拟传送历史。",
    request: z.object({ token: tokenField, artist: z.enum(ARTISTS) }),
    response: z.object({
      items: z.array(z.object({
        id: z.number(), direction: z.string(), nickname: z.string(),
        collectionId: z.string(), status: z.string(), createdAt: z.number(),
        serial: z.string(),
        card: cardSummary.nullable(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const rows = await db.select().from(schema.transfers)
        .where(eq(schema.transfers.accountId, acct.id))
        .orderBy(desc(schema.transfers.id)).limit(300);
      const catMap = await catalogBySlugs(db, rows.map((r) => r.slug));
      const mine = rows.filter((r) => catMap.get(r.slug)?.artist === args.artist).slice(0, 80);
      const thumbs = await thumbUrlMap(ctx, mine.map((r) => r.slug));
      return {
        items: mine.map((r) => {
          const c = catMap.get(r.slug);
          return {
            id: r.id, direction: r.direction, nickname: r.nickname,
            collectionId: r.collectionId, status: r.status, createdAt: r.createdAt,
            serial: formatSerial(r.serialNo, r.zType),
            card: c ? summarize(c, thumbs.get(r.slug) ?? null) : null,
          };
        }),
      };
    },
  }),

  gravityList: defineAction({
    description: "当前团体模拟 Gravity 投票列表：虚拟票数、我的投票与截止时间。",
    request: z.object({ token: tokenField, artist: z.enum(ARTISTS) }),
    response: z.object({
      polls: z.array(z.object({
        id: z.number(), title: z.string(), artist: z.string(), endsAt: z.number(),
        options: z.array(z.object({ label: z.string(), votes: z.number(), myVotes: z.number() })),
        totalVotes: z.number(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      await ensureGravity(ctx);
      const polls = (await db.select().from(schema.gravityPolls)
        .where(eq(schema.gravityPolls.artist, args.artist))
        .orderBy(schema.gravityPolls.id));
      const votes = await db.select().from(schema.gravityVotes)
        .where(eq(schema.gravityVotes.accountId, acct.id));
      const now = Date.now();
      return {
        polls: polls.map((poll) => {
          const parsed = JSON.parse(poll.options) as { label: string; base: number }[];
          const hours = Math.max(0, (now - poll.createdAt) / 3600000);
          const options = parsed.map((o, idx) => {
            const rate = 18 + ((poll.id * 37 + idx * 53) % 70);
            const drift = Math.floor(hours * rate);
            const myVotes = votes
              .filter((v) => v.pollId === poll.id && v.optionIdx === idx
                && v.createdAt >= poll.createdAt)
              .reduce((s, v) => s + v.como, 0);
            return { label: o.label, votes: o.base + drift + myVotes, myVotes };
          });
          return {
            id: poll.id, title: poll.title, artist: poll.artist, endsAt: poll.endsAt,
            options, totalVotes: options.reduce((s, o) => s + o.votes, 0),
          };
        }),
      };
    },
  }),

  gravityVote: defineAction({
    description: "用对应团体的 COMO 给模拟 Gravity 选项投票（1 COMO = 1 票，各团体 COMO 互不通用）。",
    request: z.object({
      token: tokenField,
      pollId: z.number().int().positive(),
      optionIdx: z.number().int().min(0).max(9),
      como: z.number().int().min(1).max(500),
    }),
    response: z.object({ comoLeft: z.number(), artist: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      await ensureComoMigration(ctx, acct);
      await processMonthlyComo(ctx, acct.id);
      const poll = (await db.select().from(schema.gravityPolls)
        .where(eq(schema.gravityPolls.id, args.pollId)))[0];
      if (!poll) throw new Error("投票不存在");
      if (poll.endsAt <= Date.now()) throw new Error("这一轮模拟投票已经结束了");
      const balance = await comoBalance(db, acct.id, poll.artist);
      if (balance < args.como) {
        throw new Error(`该团体 COMO 不足：需要 ${args.como}，当前 ${balance}。抽卡获得 Objekt 可按 Class 规则得 COMO`);
      }
      await addArtistComo(ctx, acct.id, poll.artist, -args.como, "Gravity 模拟投票");
      await db.insert(schema.gravityVotes).values({
        accountId: acct.id,
        pollId: args.pollId, optionIdx: args.optionIdx, como: args.como, createdAt: Date.now(),
        // 记录投票所属赛季，Gravity Ranking 按赛季结算 Premier 奖励
        season: await currentSeason(db, poll.artist),
      });
      ctx.invalidateQueries();
      return { comoLeft: await comoBalance(db, acct.id, poll.artist), artist: poll.artist };
    },
  }),

  updateProfile: defineAction({
    description: "修改模拟账号昵称；传 artist 时只改该团体独立头像的底色，不影响其他团体。",
    request: z.object({
      token: tokenField,
      nickname: z.string().trim().min(1, "昵称不能为空").max(24),
      avatarColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
      artist: z.enum(ARTISTS).optional(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      await db.update(schema.account)
        .set({ nickname: args.nickname })
        .where(eq(schema.account.id, acct.id));
      if (args.artist) {
        await upsertArtistAvatar(db, acct, args.artist, { avatarColor: args.avatarColor });
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  uploadAvatar: defineAction({
    description: "上传某个团体独立的用户头像图片，存入应用存储，只改该团体、不影响其他团体。",
    request: z.object({
      token: tokenField,
      artist: z.enum(ARTISTS),
      dataBase64: z.string().min(1).max(4_000_000),
      mimeType: z.string().max(60),
    }),
    response: z.object({ avatarUrl: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      if (!["image/jpeg", "image/png", "image/webp"].includes(args.mimeType)) {
        throw new Error("只支持 JPG / PNG / WebP 图片");
      }
      const bytes = Uint8Array.from(atob(args.dataBase64), (ch) => ch.charCodeAt(0));
      const key = `avatar/${acct.id}/${args.artist}/${Date.now()}`;
      await ctx.blobs.put(key, bytes, { contentType: args.mimeType });
      await upsertArtistAvatar(db, acct, args.artist, {
        avatarBlobKey: key, avatarSlug: null, avatarCrop: null,
      });
      ctx.invalidateQueries();
      return { avatarUrl: await ctx.blobs.getUrl(key) };
    },
  }),

  avatarOptions: defineAction({
    description: "头像可选的 Objekt：当前账号实际拥有的卡（同卡合并计数），可按团体与关键词筛选，按最近获得排序。",
    request: z.object({
      token: tokenField,
      artist: z.enum(["all", ...ARTISTS]).default("all"),
      search: z.string().max(60).default(""),
    }),
    response: z.object({
      cards: z.array(z.object({
        card: cardSummary, count: z.number(), latestAt: z.number(),
      })),
      totalUnique: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const ownedRows = await db.select().from(schema.owned)
        .where(eq(schema.owned.accountId, acct.id));
      const catMap = await catalogBySlugs(db, ownedRows.map((r) => r.slug));
      const q = args.search.trim().toLowerCase();
      const grouped = new Map<string, { row: CatalogRow; count: number; latestAt: number }>();
      for (const r of ownedRows) {
        const c = catMap.get(r.slug);
        if (!c) continue;
        if (args.artist !== "all" && c.artist !== args.artist) continue;
        if (q && !`${c.collectionId} ${c.member} ${c.season} ${c.class} ${c.artist}`
          .toLowerCase().includes(q)) continue;
        const g = grouped.get(r.slug) ?? { row: c, count: 0, latestAt: 0 };
        g.count += 1;
        g.latestAt = Math.max(g.latestAt, r.obtainedAt);
        grouped.set(r.slug, g);
      }
      const sorted = [...grouped.values()]
        .sort((a, b) => b.latestAt - a.latestAt || a.row.collectionId.localeCompare(b.row.collectionId));
      const page = sorted.slice(0, 400);
      const thumbs = await thumbUrlMap(ctx, page.map((g) => g.row.slug));
      return {
        cards: page.map((g) => ({
          card: summarize(g.row, thumbs.get(g.row.slug) ?? null),
          count: g.count,
          latestAt: g.latestAt,
        })),
        totalUnique: sorted.length,
      };
    },
  }),

  setAvatarObjekt: defineAction({
    description: "把当前账号拥有的一张 Objekt 卡面设为指定团体独立的用户头像并保存，只改该团体、不影响其他团体；slug 传 null 只把该团体恢复昵称首字头像。只能选自己拥有的卡。",
    request: z.object({
      token: tokenField,
      artist: z.enum(ARTISTS),
      slug: z.string().min(1).max(200).nullable(),
    }),
    response: z.object({
      avatarUrl: z.string().nullable(),
      avatarSlug: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      if (!args.slug) {
        await upsertArtistAvatar(db, acct, args.artist, {
          avatarSlug: null, avatarBlobKey: null, avatarCrop: null,
        });
        ctx.invalidateQueries();
        return { avatarUrl: null, avatarSlug: null };
      }
      const ownedRow = (await db.select().from(schema.owned)
        .where(and(eq(schema.owned.accountId, acct.id),
          eq(schema.owned.slug, args.slug))))[0];
      if (!ownedRow) throw new Error("这张 Objekt 不在你的收藏里，换一张拥有的卡");
      const row = (await db.select().from(schema.catalog)
        .where(eq(schema.catalog.slug, args.slug)))[0];
      if (!row) throw new Error("卡目录里没有这张卡");
      const avatarUrl = await cacheImage(ctx, row, "thumb");
      if (!avatarUrl) throw new Error("这张卡的卡图暂时取不到，换一张试试");
      await upsertArtistAvatar(db, acct, args.artist, {
        avatarSlug: args.slug, avatarBlobKey: null, avatarCrop: null,
      });
      ctx.invalidateQueries();
      return { avatarUrl, avatarSlug: args.slug };
    },
  }),

  saveAvatarCrop: defineAction({
    description: "保存指定团体独立用户头像的裁剪：用户选一张拥有的 Objekt 后放大缩小（等比，不拉伸）、拖动位置，确认后只保存裁剪框在原图中的位置参数，显示时按原图比例等比缩放，只改该团体、不影响其他团体；调整该团体已有头像时可不传 slug。",
    request: z.object({
      token: tokenField,
      artist: z.enum(ARTISTS),
      slug: z.string().min(1).max(200).nullable().optional(),
      crop: avatarCropField,
    }),
    response: z.object({
      avatarUrl: z.string().nullable(),
      avatarSlug: z.string().nullable(),
      avatarCrop: avatarCropField,
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const crop: AvatarCrop = {
        x: Math.min(Math.max(args.crop.x, 0), 1 - args.crop.sw),
        y: Math.min(Math.max(args.crop.y, 0), 1 - args.crop.sh),
        sw: args.crop.sw,
        sh: args.crop.sh,
      };
      if (args.slug) {
        const ownedRow = (await db.select().from(schema.owned)
          .where(and(eq(schema.owned.accountId, acct.id),
            eq(schema.owned.slug, args.slug))))[0];
        if (!ownedRow) throw new Error("这张 Objekt 不在你的收藏里，换一张拥有的卡");
        const row = (await db.select().from(schema.catalog)
          .where(eq(schema.catalog.slug, args.slug)))[0];
        if (!row) throw new Error("卡目录里没有这张卡");
        const avatarUrl = await cacheImage(ctx, row, "thumb");
        if (!avatarUrl) throw new Error("这张卡的卡图暂时取不到，换一张试试");
        await upsertArtistAvatar(db, acct, args.artist, {
          avatarSlug: args.slug, avatarBlobKey: null, avatarCrop: JSON.stringify(crop),
        });
        ctx.invalidateQueries();
        return { avatarUrl, avatarSlug: args.slug, avatarCrop: crop };
      }
      // 调整该团体已有头像：只更新裁剪参数，保留原来的卡 / 图片
      const current = await artistAvatarRow(db, acct, args.artist);
      if (!current?.avatarSlug && !current?.avatarBlobKey) {
        throw new Error("这个团体还没有头像，先选一张拥有的 Objekt");
      }
      await upsertArtistAvatar(db, acct, args.artist, {
        avatarCrop: JSON.stringify(crop),
      });
      ctx.invalidateQueries();
      const avatarUrl = await resolveAvatarUrl(ctx, {
        ...current, avatarCrop: JSON.stringify(crop),
      });
      return { avatarUrl, avatarSlug: current.avatarSlug, avatarCrop: crop };
    },
  }),

  ledgerList: defineAction({
    description: "该团体 COMO 账单明细。",
    request: z.object({
      token: tokenField,
      artist: z.enum(ARTISTS),
    }),
    response: z.object({
      balance: z.number(),
      items: z.array(z.object({
        id: z.number(), delta: z.number(), reason: z.string(), createdAt: z.number(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      await ensureComoMigration(ctx, acct);
      await processMonthlyComo(ctx, acct.id);
      const rows = await db.select().from(schema.comoLedger)
        .where(and(eq(schema.comoLedger.accountId, acct.id),
          eq(schema.comoLedger.artist, args.artist)))
        .orderBy(desc(schema.comoLedger.id)).limit(80);
      return {
        balance: await comoBalance(db, acct.id, args.artist),
        items: rows.map((r) => ({
          id: r.id, delta: r.delta, reason: r.reason, createdAt: r.createdAt,
        })),
      };
    },
  }),

  comoSchedule: defineAction({
    description: "当前团体每张 Special/Premier 的月度 COMO 与下次发放日。",
    request: z.object({ token: tokenField, artist: z.enum(ARTISTS) }),
    response: z.object({
      items: z.array(z.object({
        ownedId: z.number(), serial: z.string(), collectionId: z.string(),
        class: z.string(), monthly: z.number(), mintedAt: z.number(),
        nextAt: z.number(), claimed: z.boolean(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      await processMonthlyComo(ctx, acct.id);
      const rows = await db.select().from(schema.owned)
        .where(eq(schema.owned.accountId, acct.id))
        .orderBy(desc(schema.owned.id));
      const catMap = await catalogBySlugs(db, rows.map((r) => r.slug));
      const items = rows.flatMap((r) => {
        const c = catMap.get(r.slug);
        if (!c || c.artist !== args.artist) return [];
        const monthly = comoRule(c.class).monthly;
        if (!monthly) return [];
        return [{
          ownedId: r.id, serial: r.serial, collectionId: c.collectionId,
          class: c.class, monthly, mintedAt: r.obtainedAt,
          nextAt: addMonths(r.obtainedAt, Math.max(1, r.comoMonthsGranted)),
          claimed: r.claimed === 1,
        }];
      });
      items.sort((a, b) => a.nextAt - b.nextAt);
      return { items };
    },
  }),

  spinOdds: defineAction({
    description: "Spin 概率资讯：该团体每个赛季的概率（女团池只有 FCO/SCO（Grid 合成 Special，一般 201Z–206Z；tripleS Atom01 为 201Z/202Z/216Z/217Z/218Z/219Z）/PCO 402Z/Fail，男团只有 BTO/STO（Grid 合成 301Z/302Z）/UTO/Fail，其他 Class/Type 不进池；PCO 只出 Premier 402Z 且为 3%，目录无 402Z 的赛季不显示 PCO、概率并回 FCO；tripleS Divine01 另有 2% 出 SCO 207Z/208Z/209Z/210Z，FCO 相应减少，Fail 不变，总和 100%）。",
    request: z.object({ token: tokenField, artist: z.enum(ARTISTS) }),
    response: z.object({
      rows: z.array(z.object({
        season: z.string(),
        entries: z.array(z.object({ class: z.string(), pct: z.number() })),
        failPct: z.number(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireAccount(ctx, args.token);
      const rows = await db.all<{ season: string }>(
        sql`SELECT DISTINCT season FROM catalog WHERE artist = ${args.artist} AND class = ${shopClass(args.artist)}`,
      );
      const seasons = sortSeasonsDesc(rows.map((r) => r.season)).reverse();
      const out = [];
      for (const season of seasons) {
        const odds = await resolveSpinOdds(db, args.artist, season);
        out.push({
          season,
          entries: odds.entries.map((e) => ({ class: e.class, pct: e.pct })),
          failPct: odds.failPct,
        });
      }
      return { rows: out };
    },
  }),

  passInfo: defineAction({
    description: "查看该团体 Pass/Pass+ 订阅（模拟不扣费）：Pass 只有成员专属频道聊天，Pass+ 聊天加每月每位订阅成员一张专属 Double Objekt（idntt 为 Event），每月当月 15 号自动发放进 Collect（15 号前订阅当月 15 号领，15 号后订阅下月 15 号领）并补领错过月份。含档位 1/2/4/8/全员、现役成员名单、待发放与已领取记录、最近一期专属套装预览；没有 Pass+ 专属卡面时自制团体标志卡发放（卡边与卡背为该成员应援色）。",
    request: z.object({ token: tokenField, artist: z.enum(ARTISTS) }),
    response: z.object({
      artist: z.string(),
      roster: z.array(z.string()),
      tiers: z.array(z.number()),
      subscription: z.object({
        plan: z.string(), tier: z.number(), members: z.array(z.string()),
        status: z.string(), startedAt: z.number(),
        cancelledAt: z.number().nullable(),
      }).nullable(),
      currentMonth: z.string(),
      nextIssueAt: z.number().nullable(),
      pendingDue: z.number(),
      grantedNow: z.number(),
      pending: z.array(z.object({
        member: z.string(), subMonth: z.string(), issueAt: z.number(),
        due: z.boolean(),
      })),
      history: z.array(z.object({
        member: z.string(), subMonth: z.string(), issueAt: z.number(),
        grantedAt: z.number().nullable(), card: cardSummary.nullable(),
        isNew: z.boolean(),
      })),
      latestSet: z.object({
        subMonth: z.string(), season: z.string(), collectionNo: z.string(),
        kind: z.string(), cards: z.array(cardSummary),
      }).nullable(),
      channels: z.array(z.object({
        member: z.string(), subscribed: z.boolean(),
        lastBody: z.string().nullable(), lastAt: z.number().nullable(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const now = Date.now();
      const passResult = await processPassPlus(ctx, acct.id, now);
      const rosterSet = await currentRoster(db, args.artist);
      const roster = [...rosterSet].sort(
        (a, b) => memberOrderCompare(args.artist, a, b),
      );
      const tiers = PASS_TIERS.filter((t) => t === 0 || t <= roster.length);
      const sub = await passSubscriptionOf(db, acct.id, args.artist);
      const subscribedMembers = sub && sub.status === "active"
        ? parsePassMembers(sub.members) : [];
      const ents = (await db.select().from(schema.passEntitlements)
        .where(and(eq(schema.passEntitlements.accountId, acct.id),
          eq(schema.passEntitlements.artist, args.artist))))
        .sort((a, b) => b.issueAt - a.issueAt
          || memberOrderCompare(args.artist, a.member, b.member));
      const pending = ents.filter((e) => e.status === "pending")
        .sort((a, b) => a.issueAt - b.issueAt
          || memberOrderCompare(args.artist, a.member, b.member));
      const granted = ents.filter((e) => e.status === "granted").slice(0, 72);
      const catMap = await catalogBySlugs(db,
        granted.map((e) => e.slug).filter((s): s is string => Boolean(s)));
      const thumbs = await thumbUrlMap(ctx, [...catMap.keys()]);
      // 最近一期已识别的 Pass+ 专属套装（已确认编号或 15 号上架套装）
      let latestSet: {
        subMonth: string; season: string; collectionNo: string;
        kind: string; cards: ReturnType<typeof summarize>[];
      } | null = null;
      const firstBack = Number(shanghaiDateKey(now).slice(8, 10)) >= 15 ? 0 : 1;
      for (let back = firstBack; back <= firstBack + 14 && !latestSet; back++) {
        const subMonth = addMonthsToKey(monthKeyOf(now), -back);
        const set = await resolvePassPlusSet(db, args.artist, subMonth);
        if (!set) continue;
        const previewMembers = (subscribedMembers.length
          ? subscribedMembers : roster.slice(0, 8))
          .filter((m) => set.rowsByMember.has(m));
        const previewRows = previewMembers
          .map((m) => set.rowsByMember.get(m))
          .filter((r): r is CatalogRow => Boolean(r));
        const previewThumbs = await thumbUrlMap(ctx, previewRows.map((r) => r.slug));
        latestSet = {
          subMonth, season: set.season, collectionNo: set.collectionNo,
          kind: set.kind,
          cards: previewRows.map((r) => summarize(r, previewThumbs.get(r.slug) ?? null)),
        };
      }
      const messages = await db.select().from(schema.passMessages)
        .where(and(eq(schema.passMessages.accountId, acct.id),
          eq(schema.passMessages.artist, args.artist)));
      const channels = roster.map((member) => {
        const mine = messages.filter((m) => m.member === member)
          .sort((a, b) => b.createdAt - a.createdAt || b.id - a.id);
        return {
          member,
          subscribed: subscribedMembers.includes(member),
          lastBody: mine[0]?.body ?? null,
          lastAt: mine[0]?.createdAt ?? null,
        };
      });
      return {
        artist: args.artist,
        roster,
        tiers: [...tiers],
        subscription: sub ? {
          plan: sub.plan, tier: sub.tier,
          members: parsePassMembers(sub.members),
          status: sub.status, startedAt: sub.startedAt,
          cancelledAt: sub.cancelledAt,
        } : null,
        currentMonth: monthKeyOf(now),
        nextIssueAt: pending[0]?.issueAt
          ?? (sub && sub.status === "active" && sub.plan === "passplus"
            ? nextIssueAt(now) : null),
        pendingDue: pending.filter((e) => e.issueAt <= now).length,
        grantedNow: passResult.granted,
        pending: pending.map((e) => ({
          member: e.member, subMonth: e.subMonth, issueAt: e.issueAt,
          due: e.issueAt <= now,
        })),
        history: granted.map((e) => {
          const row = e.slug ? catMap.get(e.slug) : undefined;
          return {
            member: e.member, subMonth: e.subMonth, issueAt: e.issueAt,
            grantedAt: e.grantedAt,
            card: row ? summarize(row, thumbs.get(row.slug) ?? null) : null,
            isNew: e.grantedAt !== null
              && now - e.grantedAt >= 0 && now - e.grantedAt < NEW_BADGE_MS,
          };
        }),
        latestSet,
        channels,
      };
    },
  }),

  subscribePass: defineAction({
    description: "订阅或更换该团体 Pass/Pass+（模拟不扣费）：选档位 1/2/4/8/全员与成员。Pass 只有成员专属频道聊天；Pass+ 每位订阅成员每月一张专属 Double Objekt（idntt 为 Event），每月当月 15 号自动发放进 Collect（15 号前订阅当月 15 号领，15 号后订阅下月 15 号领）。换成员后本期按新名单发放，已生成权益的卡不取消；没有专属卡面时发自制团体标志卡（应援色卡边与卡背）。",
    request: z.object({
      token: tokenField,
      artist: z.enum(ARTISTS),
      plan: z.enum(["pass", "passplus"]),
      tier: z.number().int(),
      members: z.array(z.string().max(40)).max(30),
    }),
    response: z.object({
      ok: z.boolean(), plan: z.string(), tier: z.number(),
      members: z.array(z.string()), nextIssueAt: z.number().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const now = Date.now();
      await processPassPlus(ctx, acct.id, now);
      const rosterSet = await currentRoster(db, args.artist);
      const roster = [...rosterSet].sort(
        (a, b) => memberOrderCompare(args.artist, a, b),
      );
      if (!roster.length) throw new Error("卡目录还没同步，先同步卡目录再订阅");
      const tiers = PASS_TIERS.filter((t) => t === 0 || t <= roster.length);
      if (!(tiers as readonly number[]).includes(args.tier)) {
        throw new Error("这个团体没有这个档位，请重新选择");
      }
      const members = args.tier === 0
        ? roster
        : [...new Set(args.members)].filter((m) => rosterSet.has(m))
          .sort((a, b) => memberOrderCompare(args.artist, a, b));
      if (members.length !== (args.tier === 0 ? roster.length : args.tier)) {
        throw new Error(args.tier === 0
          ? "全员档需要全部现役成员"
          : `这个档位要选 ${args.tier} 位成员，现在选了 ${members.length} 位`);
      }
      const existing = await passSubscriptionOf(db, acct.id, args.artist);
      const wasActivePassPlus = existing?.status === "active"
        && existing.plan === "passplus";
      const startedAt = args.plan === "passplus" && !wasActivePassPlus
        ? now : existing?.startedAt ?? now;
      await db.insert(schema.passSubscriptions).values({
        accountId: acct.id, artist: args.artist, plan: args.plan,
        tier: args.tier, members: JSON.stringify(members),
        status: "active", startedAt, cancelledAt: null,
        lastAccruedMonth: wasActivePassPlus ? existing?.lastAccruedMonth ?? null : null,
        updatedAt: now,
      }).onConflictDoUpdate({
        target: [schema.passSubscriptions.accountId, schema.passSubscriptions.artist],
        set: {
          plan: args.plan, tier: args.tier,
          members: JSON.stringify(members), status: "active",
          startedAt, cancelledAt: null,
          lastAccruedMonth: wasActivePassPlus
            ? existing?.lastAccruedMonth ?? null : null,
          updatedAt: now,
        },
      });
      if (args.plan === "passplus") {
        await syncNextIssueEntitlements(db, acct.id, args.artist, members, now);
        await accruePassEntitlements(db, acct.id, now);
      }
      ctx.invalidateQueries();
      return {
        ok: true, plan: args.plan, tier: args.tier, members,
        nextIssueAt: args.plan === "passplus"
          ? nextIssueAt(now) : null,
      };
    },
  }),

  cancelPass: defineAction({
    description: "取消该团体 Pass/Pass+ 自动续订（模拟不扣费）：频道聊天关闭；已生成权益的本期 Pass+ 专属卡仍在最近一个 15 号照常发放进 Collect，之后月份不再发放。",
    request: z.object({ token: tokenField, artist: z.enum(ARTISTS) }),
    response: z.object({ ok: z.boolean(), pendingCount: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const now = Date.now();
      await processPassPlus(ctx, acct.id, now);
      const existing = await passSubscriptionOf(db, acct.id, args.artist);
      if (!existing || existing.status !== "active") {
        throw new Error("这个团体现在没有生效中的订阅");
      }
      await db.update(schema.passSubscriptions).set({
        status: "cancelled", cancelledAt: now, updatedAt: now,
      }).where(and(eq(schema.passSubscriptions.accountId, acct.id),
        eq(schema.passSubscriptions.artist, args.artist)));
      const pending = await db.select().from(schema.passEntitlements)
        .where(and(eq(schema.passEntitlements.accountId, acct.id),
          eq(schema.passEntitlements.artist, args.artist),
          eq(schema.passEntitlements.status, "pending")));
      ctx.invalidateQueries();
      return { ok: true, pendingCount: pending.length };
    },
  }),

  passChannel: defineAction({
    description: "打开某位成员的 Pass/Pass+ 专属频道（模拟频道）：只有订阅了该成员才能聊天，未订阅显示锁定。返回频道消息记录。",
    request: z.object({
      token: tokenField, artist: z.enum(ARTISTS), member: z.string().max(40),
    }),
    response: z.object({
      subscribed: z.boolean(), plan: z.string().nullable(),
      messages: z.array(z.object({
        id: z.number(), sender: z.string(), body: z.string(),
        createdAt: z.number(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const sub = await passSubscriptionOf(db, acct.id, args.artist);
      const subscribed = Boolean(sub && sub.status === "active"
        && parsePassMembers(sub.members).includes(args.member));
      if (!subscribed) {
        return { subscribed: false, plan: null, messages: [] };
      }
      let messages = await db.select().from(schema.passMessages)
        .where(and(eq(schema.passMessages.accountId, acct.id),
          eq(schema.passMessages.artist, args.artist),
          eq(schema.passMessages.member, args.member)));
      if (!messages.length) {
        const now = Date.now();
        await db.insert(schema.passMessages).values([
          {
            accountId: acct.id, artist: args.artist, member: args.member,
            sender: "system",
            body: `已进入 ${args.member} 专属频道（模拟）· ${sub?.plan === "passplus" ? "Pass+" : "Pass"} 订阅中`,
            createdAt: now,
          },
          {
            accountId: acct.id, artist: args.artist, member: args.member,
            sender: "member",
            body: `你好呀，我是 ${args.member}，谢谢你订阅我的频道 💜`,
            createdAt: now + 1,
          },
        ]);
        messages = await db.select().from(schema.passMessages)
          .where(and(eq(schema.passMessages.accountId, acct.id),
            eq(schema.passMessages.artist, args.artist),
            eq(schema.passMessages.member, args.member)));
      }
      return {
        subscribed: true, plan: sub?.plan ?? null,
        messages: messages
          .sort((a, b) => a.createdAt - b.createdAt || a.id - b.id)
          .slice(-100)
          .map((m) => ({
            id: m.id, sender: m.sender, body: m.body, createdAt: m.createdAt,
          })),
      };
    },
  }),

  sendPassMessage: defineAction({
    description: "在已订阅成员的 Pass/Pass+ 专属频道发消息（模拟频道）：成员结合用户消息的实际情况和同一频道聊天上下文自然回复，像真人聊天，上下文按成员持久保存。未订阅该成员不能发送。",
    request: z.object({
      token: tokenField, artist: z.enum(ARTISTS), member: z.string().max(40),
      body: z.string().trim().min(1, "先写点什么再发送").max(200, "消息最多 200 字"),
    }),
    response: z.object({
      messages: z.array(z.object({
        id: z.number(), sender: z.string(), body: z.string(),
        createdAt: z.number(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const sub = await passSubscriptionOf(db, acct.id, args.artist);
      const subscribed = Boolean(sub && sub.status === "active"
        && parsePassMembers(sub.members).includes(args.member));
      if (!subscribed) throw new Error(`先订阅 ${args.member} 的 Pass/Pass+ 才能进频道聊天`);
      const now = Date.now();
      const existing = await db.select().from(schema.passMessages)
        .where(and(eq(schema.passMessages.accountId, acct.id),
          eq(schema.passMessages.artist, args.artist),
          eq(schema.passMessages.member, args.member)));
      if (!existing.length) {
        await db.insert(schema.passMessages).values([
          {
            accountId: acct.id, artist: args.artist, member: args.member,
            sender: "system",
            body: `已进入 ${args.member} 专属频道（模拟）· ${sub?.plan === "passplus" ? "Pass+" : "Pass"} 订阅中`,
            createdAt: now - 2,
          },
          {
            accountId: acct.id, artist: args.artist, member: args.member,
            sender: "member",
            body: `你好呀，我是 ${args.member}，谢谢你订阅我的频道 💜`,
            createdAt: now - 1,
          },
        ]);
      }
      await db.insert(schema.passMessages).values({
        accountId: acct.id, artist: args.artist, member: args.member,
        sender: "me", body: args.body, createdAt: now,
      });
      const history = [...existing]
        .sort((a, b) => a.createdAt - b.createdAt || a.id - b.id)
        .map((m) => ({ sender: m.sender, body: m.body }));
      history.push({ sender: "me", body: args.body });
      let replyBody: string;
      try {
        replyBody = await passChannelReply(
          ctx, args.artist, args.member, acct.nickname, history,
        );
      } catch {
        throw new Error("消息已发送，但成员回复失败，稍后再发一条试试");
      }
      await db.insert(schema.passMessages).values({
        accountId: acct.id, artist: args.artist, member: args.member,
        sender: "member", body: replyBody, createdAt: Date.now(),
      });
      const messages = await db.select().from(schema.passMessages)
        .where(and(eq(schema.passMessages.accountId, acct.id),
          eq(schema.passMessages.artist, args.artist),
          eq(schema.passMessages.member, args.member)));
      ctx.invalidateQueries();
      return {
        messages: messages
          .sort((a, b) => a.createdAt - b.createdAt || a.id - b.id)
          .slice(-100)
          .map((m) => ({
            id: m.id, sender: m.sender, body: m.body, createdAt: m.createdAt,
          })),
      };
    },
  }),


  fansignInfo: defineAction({
    description: "电子卡签售（模拟，三团可玩，按粉丝真实购买流程）：列出给 tripleS 开过电子卡签售的平台（Dear My Muse、My Music Taste、Makestar、Withmuu、Everline、HelloLive、b.stage+、Apple Music、Ktown4u、Jump Up）商品页，每个平台附按该平台真实公告格式生成的完整公告，及 Apollo（apollo.cafe）实际记录的该平台签售/Drop 卡池（赛季+编号+活动名，女团 Double Z / idntt Event Z）、每位成员版本的卡池、模拟单价与订单历史。粉丝进商品页选成员版本/数量（买几张=几次应募），填应募信息后模拟付款下单，再等中选公布；落选 Objekt 一样进 Collect，中选额外一张 Apollo 中选卡（无记录时同池卡）并解锁模拟视频签售聊天。",
    request: z.object({ token: tokenField, artist: z.enum(ARTISTS) }),
    response: z.object({
      artist: z.string(),
      roster: z.array(z.string()),
      quantities: z.array(z.number()),
      nickname: z.string(),
      album: z.string(),
      unitPriceKrw: z.number(),
      paymentMethods: z.array(z.string()),
      platforms: z.array(z.object({
        id: z.string(), name: z.string(), kind: z.string(),
        slots: z.number(), ratePct: z.number(), preview: cardSummary.nullable(),
        apolloPool: z.array(z.object({
          season: z.string(), no: z.string(), event: z.string(),
        })),
        apolloWinner: z.array(z.object({
          season: z.string(), no: z.string(), event: z.string(),
        })),
        memberPools: z.array(z.object({
          member: z.string(), count: z.number(), apollo: z.boolean(),
          cards: z.array(z.string()),
        })),
        notice: z.object({
          title: z.string(), intro: z.array(z.string()),
          sections: z.array(z.object({
            heading: z.string(), lines: z.array(z.string()),
          })),
          salesPeriod: z.string(), announceAt: z.string(),
          eventAt: z.string(), channel: z.string(), callTime: z.string(),
        }),
      })),
      history: z.array(fansignEntrySummary),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const rosterSet = await currentRoster(db, args.artist);
      const roster = [...rosterSet].sort(
        (a, b) => memberOrderCompare(args.artist, a, b),
      );
      const platformPools = await Promise.all(FANSIGN_PLATFORMS.map(async (p) => {
        const memberPools = await Promise.all(roster.map(async (member) => {
          const pool = await fansignPool(db, args.artist, member, p.id);
          return {
            member, count: pool.rows.length, apollo: pool.apollo,
            cards: pool.rows.map((r) => `${r.season} ${r.collectionNo}`),
            previewRow: pool.rows[0] ?? null,
          };
        }));
        return { memberPools };
      }));
      const previews = platformPools.map(({ memberPools }) =>
        memberPools.find((m) => m.previewRow)?.previewRow ?? null);
      const thumbs = await thumbUrlMap(ctx,
        previews.filter((r): r is CatalogRow => Boolean(r)).map((r) => r.slug));
      const history = (await db.select().from(schema.fansignEntries)
        .where(and(eq(schema.fansignEntries.accountId, acct.id),
          eq(schema.fansignEntries.artist, args.artist))))
        .sort((a, b) => b.createdAt - a.createdAt || b.id - a.id)
        .slice(0, 30).map(summarizeFansignEntry);
      return {
        artist: args.artist, roster,
        quantities: [...SHOP_QUANTITIES],
        nickname: acct.nickname,
        album: FANSIGN_ALBUM[args.artist] ?? "(Objekt Music Album)",
        unitPriceKrw: FANSIGN_UNIT_PRICE_KRW,
        paymentMethods: [...FANSIGN_PAYMENT_METHODS],
        platforms: FANSIGN_PLATFORMS.map((p, i) => {
          const preview = previews[i] ?? null;
          return {
            id: p.id, name: p.name, kind: p.kind, slots: p.slots,
            ratePct: Math.round(p.rate * 1000) / 10,
            preview: preview
              ? summarize(preview, thumbs.get(preview.slug) ?? null) : null,
            apolloPool: apolloEntries(p.id, args.artist, "pool"),
            apolloWinner: apolloEntries(p.id, args.artist, "winner"),
            memberPools: (platformPools[i]?.memberPools ?? []).map(
              ({ member, count, apollo, cards }) => ({ member, count, apollo, cards })),
            notice: fansignNotice(p, args.artist, roster, Date.now()),
          };
        }),
        history,
      };
    },
  }),

  enterFansign: defineAction({
    description: "电子卡签售下单（模拟付款，不真实扣费、不收集卡号）：在平台商品页选成员版本与购买数量（1/4/8/15/25/40，买几张=几次应募，数量越多中选率越高），填应募信息（姓名/联系方式/通话账号）与付款方式后下单。每张给一张 Apollo 记录的该平台签售/Drop 卡（该成员无记录时当前赛季 Double/Event Z）直接进 Collect，落选一样给予；订单先是待公布状态，中选结果等公布时才揭晓。",
    request: z.object({
      token: tokenField, artist: z.enum(ARTISTS),
      platform: z.string().min(1).max(40),
      member: z.string().min(1).max(40),
      quantity: z.number().int().min(1).max(40),
      applicantName: z.string().trim().min(1, "请填写应募者姓名").max(40),
      contact: z.string().trim().min(3, "请填写联系方式（邮箱或电话）").max(80),
      callAccount: z.string().trim().min(1, "请填写通话账号 ID").max(80),
      paymentMethod: z.enum(FANSIGN_PAYMENT_METHODS),
    }),
    response: z.object({
      entry: fansignEntrySummary,
      winPct: z.number(), comoGranted: z.number(),
      cards: z.array(z.object({ card: cardSummary, serial: z.string() })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const platform = fansignPlatform(args.platform);
      if (!platform) throw new Error("这个签售平台不存在，换一个平台试试");
      if (!SHOP_QUANTITIES.includes(args.quantity)) {
        throw new Error("购买数量只能选 1 / 4 / 8 / 15 / 25 / 40");
      }
      const roster = await currentRoster(db, args.artist);
      if (roster.size && !roster.has(args.member)) {
        throw new Error(`${args.member} 不是当前团体现役成员`);
      }
      const { rows: pool } = await fansignPool(
        db, args.artist, args.member, platform.id);
      if (!pool.length) {
        throw new Error(`${args.member} 暂无签售活动卡，换一位成员试试`);
      }
      const drawn = Array.from({ length: args.quantity },
        () => pool[Math.floor(Math.random() * pool.length)] as CatalogRow);
      // 每张 = 一次应募，独立抽选；结果先存下，公布时才揭晓
      const won = Math.random() < 1 - Math.pow(1 - platform.rate, args.quantity);
      const granted = await grantCards(ctx, acct.id, drawn,
        `签售 · ${platform.name}`, true);
      const now = Date.now();
      const [entry] = await db.insert(schema.fansignEntries).values({
        accountId: acct.id, artist: args.artist, platform: platform.id,
        member: args.member, quantity: args.quantity,
        won: won ? 1 : 0, specialSlug: null, callStatus: "open",
        createdAt: now,
        applicantName: args.applicantName, contact: args.contact,
        callAccount: args.callAccount,
        orderNo: `FS${now.toString(36).toUpperCase()}${Math.floor(Math.random() * 900 + 100)}`,
        paymentMethod: args.paymentMethod,
        unitPriceKrw: FANSIGN_UNIT_PRICE_KRW,
        totalPriceKrw: FANSIGN_UNIT_PRICE_KRW * args.quantity,
        status: "pending", revealedAt: null,
      }).returning();
      if (!entry) throw new Error("订单保存失败，请重试");
      const thumbs = await thumbUrlMap(ctx, drawn.map((r) => r.slug));
      ctx.invalidateQueries();
      return {
        entry: summarizeFansignEntry(entry),
        winPct: fansignWinPct(platform.rate, args.quantity),
        comoGranted: granted.comoGranted,
        cards: drawn.map((row, i) => ({
          card: summarize(row, thumbs.get(row.slug) ?? null),
          serial: granted.inserted[i]?.serial ?? "",
        })),
      };
    },
  }),

  revealFansign: defineAction({
    description: "查看电子卡签售中选公布（模拟到公布时间）：揭晓待公布订单是否中选；中选额外发放一张 Apollo 中选卡（无记录时同池卡）进 Collect 并解锁模拟视频签售聊天，落选的 Objekt 下单时已全部给予。已公布的订单可重复查看结果。",
    request: z.object({
      token: tokenField, entryId: z.number().int().positive(),
    }),
    response: z.object({
      entry: fansignEntrySummary,
      won: z.boolean(), winPct: z.number(), comoGranted: z.number(),
      specialCard: z.object({ card: cardSummary, serial: z.string() }).nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const entry = await fansignEntryOf(db, acct.id, args.entryId);
      if (!entry) throw new Error("这笔签售订单不存在");
      const platform = fansignPlatform(entry.platform);
      const won = entry.won === 1;
      let comoGranted = 0;
      let specialSlug = entry.specialSlug;
      let specialSerial = "";
      if (won && !specialSlug) {
        const { rows: pool } = await fansignPool(
          db, entry.artist, entry.member, entry.platform);
        const specialRow = await fansignWinnerCard(
          db, entry.artist, entry.member, entry.platform, pool);
        if (specialRow) {
          const g = await grantCards(ctx, acct.id, [specialRow],
            `签售中选 · ${platform?.name ?? entry.platform}`, true);
          comoGranted = g.comoGranted;
          specialSlug = specialRow.slug;
          specialSerial = g.inserted[0]?.serial ?? "";
        }
      }
      const updated = {
        ...entry, status: "announced",
        revealedAt: entry.revealedAt ?? Date.now(), specialSlug,
      };
      if (entry.status !== "announced" || specialSlug !== entry.specialSlug) {
        await db.update(schema.fansignEntries).set({
          status: "announced", revealedAt: updated.revealedAt, specialSlug,
        }).where(eq(schema.fansignEntries.id, entry.id));
      }
      let special: { card: ReturnType<typeof summarize>; serial: string } | null = null;
      if (specialSlug) {
        const [row] = await db.select().from(schema.catalog)
          .where(eq(schema.catalog.slug, specialSlug));
        if (row) {
          const thumbs = await thumbUrlMap(ctx, [row.slug]);
          special = {
            card: summarize(row, thumbs.get(row.slug) ?? null),
            serial: specialSerial,
          };
        }
      }
      ctx.invalidateQueries();
      return {
        entry: summarizeFansignEntry(updated),
        won,
        winPct: platform ? fansignWinPct(platform.rate, entry.quantity) : 0,
        comoGranted, specialCard: special,
      };
    },
  }),

  fansignChat: defineAction({
    description: "打开中选记录的模拟视频签售聊天：只有中选的报名能进，返回通话消息记录；落选记录不能聊天。",
    request: z.object({
      token: tokenField, entryId: z.number().int().positive(),
    }),
    response: z.object({
      entry: fansignEntrySummary,
      messages: z.array(z.object({
        id: z.number(), sender: z.string(), body: z.string(),
        createdAt: z.number(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const entry = await fansignEntryOf(db, acct.id, args.entryId);
      if (!entry) throw new Error("这条签售报名记录不存在");
      if (entry.status !== "announced") throw new Error("还没到中选公布时间，先查看公布结果");
      if (entry.won !== 1) throw new Error("这次落选了，没有视频签售通话；Objekt 已经进 Collect 了");
      let messages = await fansignMessagesOf(db, entry.id);
      if (!messages.length) {
        const now = Date.now();
        const platformName = fansignPlatform(entry.platform)?.name ?? entry.platform;
        await db.insert(schema.fansignMessages).values([
          {
            entryId: entry.id, accountId: acct.id, sender: "system",
            body: `${platformName} 视频签售已接通（模拟）· ${entry.member}`,
            createdAt: now,
          },
          {
            entryId: entry.id, accountId: acct.id, sender: "member",
            body: `你好呀 ${acct.nickname}！我是 ${entry.member}，恭喜中选 🎉 今天想聊什么？`,
            createdAt: now + 1,
          },
        ]);
        messages = await fansignMessagesOf(db, entry.id);
      }
      return { entry: summarizeFansignEntry(entry), messages };
    },
  }),

  sendFansignMessage: defineAction({
    description: "在中选的模拟视频签售通话里说话：成员结合你实际说的内容和通话上下文自然回复，像真人视频通话；通话已结束时先重新接通才能发送。",
    request: z.object({
      token: tokenField, entryId: z.number().int().positive(),
      body: z.string().trim().min(1, "先说点什么再发送").max(200, "消息最多 200 字"),
    }),
    response: z.object({
      messages: z.array(z.object({
        id: z.number(), sender: z.string(), body: z.string(),
        createdAt: z.number(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const entry = await fansignEntryOf(db, acct.id, args.entryId);
      if (!entry) throw new Error("这条签售报名记录不存在");
      if (entry.status !== "announced" || entry.won !== 1) throw new Error("这次落选了，没有视频签售通话");
      if (entry.callStatus !== "open") {
        throw new Error("通话已结束，点重新接通再继续聊");
      }
      const existing = await fansignMessagesOf(db, entry.id);
      await db.insert(schema.fansignMessages).values({
        entryId: entry.id, accountId: acct.id, sender: "me",
        body: args.body, createdAt: Date.now(),
      });
      const history = existing.map((m) => ({ sender: m.sender, body: m.body }));
      history.push({ sender: "me", body: args.body });
      let replyBody: string;
      try {
        replyBody = await fansignCallReply(ctx, entry.artist, entry.member,
          fansignPlatform(entry.platform)?.name ?? entry.platform,
          acct.nickname, history);
      } catch {
        throw new Error("消息已发送，但成员回复失败，稍后再发一条试试");
      }
      await db.insert(schema.fansignMessages).values({
        entryId: entry.id, accountId: acct.id, sender: "member",
        body: replyBody, createdAt: Date.now(),
      });
      ctx.invalidateQueries();
      return { messages: await fansignMessagesOf(db, entry.id) };
    },
  }),

  setFansignCall: defineAction({
    description: "结束或重新接通中选记录的模拟视频签售通话；结束後可查看记录，重新接通可继续聊天。",
    request: z.object({
      token: tokenField, entryId: z.number().int().positive(),
      open: z.boolean(),
    }),
    response: z.object({
      entry: fansignEntrySummary,
      messages: z.array(z.object({
        id: z.number(), sender: z.string(), body: z.string(),
        createdAt: z.number(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const entry = await fansignEntryOf(db, acct.id, args.entryId);
      if (!entry) throw new Error("这条签售报名记录不存在");
      if (entry.status !== "announced" || entry.won !== 1) throw new Error("这次落选了，没有视频签售通话");
      const callStatus = args.open ? "open" : "done";
      if (entry.callStatus !== callStatus) {
        await db.update(schema.fansignEntries).set({ callStatus })
          .where(eq(schema.fansignEntries.id, entry.id));
        await db.insert(schema.fansignMessages).values({
          entryId: entry.id, accountId: acct.id, sender: "system",
          body: args.open ? "已重新接通视频签售（模拟）" : "通话已结束，谢谢参加签售 💜",
          createdAt: Date.now(),
        });
      }
      ctx.invalidateQueries();
      return {
        entry: summarizeFansignEntry({ ...entry, callStatus }),
        messages: await fansignMessagesOf(db, entry.id),
      };
    },
  }),

  rankingInfo: defineAction({
    description: "Profile 的 Overview / Badges / Ranking（按 Cosmo 真实规则）：Overview 五项计数（Objekt Collection / Completed Grid / Joined Gravity / Joined Live / Attended Offline Event）；Badges 含活动徽章（参加 Gravity 得 Gravity 徽章、签售中选公布参加得 Offline 徽章）与排名徽章（已结束赛季 Objekt/Grid/Gravity 前 10、Offline 前 50，如 S9 Grid Top10）；Ranking 按团体当前赛季分 Objekt（Purchased 购买数）/ Grid（完成数）/ Gravity（投入 COMO）三榜，Objekt/Grid 含全成员榜与单成员榜，并列同名次合并显示，在全部模拟账号中排名。Premier 奖励：Objekt/Gravity/Grid 榜前 10、Offline Badge 榜前 50 于下一赛季开始赠予下一赛季 Premier（tripleS 402Z / ARTMS 401Z；idntt 无 Premier 无此奖励），已结束赛季打开时结算补发进未领取，当前赛季只显示资格待发放。",
    request: z.object({ token: tokenField, artist: z.enum(ARTISTS) }),
    response: z.object({
      artist: z.string(),
      season: z.string().nullable(),
      asOf: z.number(),
      overview: z.object({
        objektCollection: z.number(), completedGrid: z.number(),
        joinedGravity: z.number(), joinedLive: z.number(),
        attendedOffline: z.number(),
      }),
      badges: z.array(z.object({
        id: z.string(), kind: z.string(), title: z.string(),
        subtitle: z.string(),
        season: z.string(), date: z.number(), host: z.string().nullable(),
        rank: z.number().nullable(),
      })),
      members: z.array(z.string()),
      boards: z.object({
        objekt: z.array(rankBoardField),
        grid: z.array(rankBoardField),
        gravity: rankBoardField,
      }),
      eligibility: z.array(z.object({
        category: z.string(), label: z.string(), threshold: z.number(),
        rank: z.number().nullable(), value: z.number(),
        member: z.string().nullable(), qualified: z.boolean(),
      })),
      rewards: z.array(z.object({
        season: z.string(), category: z.string(), label: z.string(),
        member: z.string().nullable(), rank: z.number(), value: z.number(),
        rewardSeason: z.string(), grantedAt: z.number(),
        card: cardSummary, serial: z.string(),
      })),
      grantedNow: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const artist = args.artist;
      const current = await currentSeason(db, artist);
      const seasonsDesc = await artistSeasons(db, artist);
      const members = MEMBER_ORDER[artist] ?? [];

      // 全部模拟账号（榜单对手就是模拟器里的其他账号，不虚构用户）
      const accountRows = await db.select().from(schema.account);
      const avatarRows = await db.select().from(schema.artistAvatars)
        .where(eq(schema.artistAvatars.artist, artist));
      const accounts = new Map<number, {
        nickname: string; avatarColor: string; avatarUrl: string | null;
        avatarSlug: string | null; avatarCrop: AvatarCrop | null;
      }>();
      for (const a of accountRows) {
        const row = avatarRows.find((r) => r.accountId === a.id) ?? null;
        accounts.set(a.id, {
          nickname: a.nickname,
          avatarColor: row?.avatarColor ?? a.avatarColor,
          avatarUrl: await resolveAvatarUrl(ctx, row),
          avatarSlug: row?.avatarSlug ?? null,
          avatarCrop: parseAvatarCrop(row?.avatarCrop ?? null),
        });
      }
      // 已结束赛季的榜单数值：结算 Premier 与生成排名徽章共用
      const seasonsAsc = [...seasonsDesc].reverse();
      const currentIdx = current ? seasonsAsc.indexOf(current) : -1;
      const pastSeasons = currentIdx > 0 ? seasonsAsc.slice(0, currentIdx) : [];
      const pastValues = new Map<string, RankingValues>();
      for (const season of pastSeasons) {
        pastValues.set(season, await rankingValues(db, artist, season, current));
      }

      // ---- 已结束赛季结算：达名次赠予下一赛季 Premier（idntt 无此奖励） ----
      let grantedNow = 0;
      if (artist !== "idntt" && current) {
        const existing = await db.select().from(schema.rankingRewards)
          .where(and(eq(schema.rankingRewards.accountId, acct.id),
            eq(schema.rankingRewards.artist, artist)));
        const follow = (await db.select().from(schema.follows)
          .where(and(eq(schema.follows.accountId, acct.id),
            eq(schema.follows.artist, artist))))[0];
        for (let i = 0; i < currentIdx; i += 1) {
          const season = seasonsAsc[i] as string;
          const rewardSeason = seasonsAsc[i + 1] as string;
          const pending = (["objekt", "gravity", "grid", "offline"] as RankCategory[])
            .filter((c) => !existing.some(
              (r) => r.season === season && r.category === c));
          if (!pending.length) continue;
          const values = pastValues.get(season);
          if (!values) continue;
          for (const category of pending) {
            const best = bestBoard(category, values, accounts, acct.id, members);
            if (best.rank === null || best.rank > RANK_THRESHOLD[category]
              || best.value <= 0) continue;
            const premierRows = await db.select().from(schema.catalog)
              .where(and(eq(schema.catalog.artist, artist),
                eq(schema.catalog.season, rewardSeason),
                eq(schema.catalog.class, "Premier")));
            if (!premierRows.length) continue;
            const wantMember = best.member ?? follow?.member ?? null;
            const card = pickPremierGift(
              premierRows.filter((r) => r.member === wantMember), artist)
              ?? pickPremierGift(premierRows, artist);
            if (!card) continue;
            const granted = await grantCards(ctx, acct.id, [card],
              `Ranking 奖励 · ${season} ${RANK_CATEGORY_LABEL[category]} Top${RANK_THRESHOLD[category]}`,
              false);
            await db.insert(schema.rankingRewards).values({
              accountId: acct.id, artist, season, category,
              member: best.member, rank: best.rank, value: best.value,
              rewardSeason, rewardSlug: card.slug,
              ownedId: granted.inserted[0]?.id ?? null,
              grantedAt: Date.now(),
            }).onConflictDoNothing();
            grantedNow += 1;
          }
        }
        if (grantedNow > 0) ctx.invalidateQueries();
      }

      // ---- 当前赛季榜单 ----
      const values = current
        ? await rankingValues(db, artist, current, current)
        : {
          objektAll: new Map(), objektByMember: new Map(),
          gridAll: new Map(), gridByMember: new Map(),
          gravity: new Map(), offline: new Map(),
        };
      const boardsOf = (category: "objekt" | "grid") => {
        const all = category === "objekt" ? values.objektAll : values.gridAll;
        const byMember = category === "objekt"
          ? values.objektByMember : values.gridByMember;
        return [
          boardFromValues(all, accounts, acct.id, null),
          ...members.map((m) => boardFromValues(
            byMember.get(m) ?? new Map(), accounts, acct.id, m)),
        ];
      };
      const eligibility = (["objekt", "gravity", "grid", "offline"] as RankCategory[])
        .map((category) => {
          const best = bestBoard(category, values, accounts, acct.id, members);
          return {
            category, label: RANK_CATEGORY_LABEL[category],
            threshold: RANK_THRESHOLD[category],
            rank: best.rank, value: best.value, member: best.member,
            qualified: best.rank !== null
              && best.rank <= RANK_THRESHOLD[category] && best.value > 0,
          };
        });

      // ---- Overview + Badges（我的活动） ----
      const ownedCount = (await db.get<{ n: number }>(sql`
        SELECT COUNT(*) AS n FROM owned o JOIN catalog c ON c.slug = o.slug
        WHERE o.account_id = ${acct.id} AND c.artist = ${artist}`))?.n ?? 0;
      const myClaims = await db.select().from(schema.gridClaims)
        .where(and(eq(schema.gridClaims.accountId, acct.id),
          eq(schema.gridClaims.artist, artist)));
      const myVotes = await db.all<{
        pollId: number; title: string; firstAt: number;
      }>(sql`
        SELECT v.poll_id AS pollId, p.title AS title,
          MIN(v.created_at) AS firstAt
        FROM gravity_votes v JOIN gravity_polls p ON p.id = v.poll_id
        WHERE v.account_id = ${acct.id} AND p.artist = ${artist}
        GROUP BY v.poll_id, p.title`);
      const myEntries = await db.select().from(schema.fansignEntries)
        .where(and(eq(schema.fansignEntries.accountId, acct.id),
          eq(schema.fansignEntries.artist, artist)));
      const specialMap = await catalogBySlugs(db,
        myEntries.map((e) => e.specialSlug).filter((s): s is string => Boolean(s)));
      const offlineBadges = myEntries
        .filter((e) => e.won === 1 && e.status === "announced")
        .map((e) => {
          const season = (e.specialSlug
            ? specialMap.get(e.specialSlug)?.season : undefined)
            ?? current ?? "";
          return {
            id: `offline-${e.id}`, kind: "offline",
            title: `${e.member} Fan Sign`,
            subtitle: `Offline · ${season}`,
            season,
            date: e.revealedAt ?? e.createdAt,
            host: fansignPlatform(e.platform)?.name ?? e.platform,
            rank: null as number | null,
          };
        });
      // 排名徽章（照 Cosmo 截图「S9 Grid Top10 / Grid · Cream02」）：
      // 已结束赛季 Objekt/Grid/Gravity 前 10、Offline 前 50 各一枚，
      // 单成员榜达名次时标题带成员编号（tripleS S{n}、idntt id{n}）。
      const memberCode = (member: string | null) => {
        if (!member) return "";
        const idx = members.indexOf(member);
        if (idx < 0) return member;
        if (artist === "triples") return `S${idx + 1}`;
        if (artist === "idntt") return `id${idx + 1}`;
        return member;
      };
      const rankingBadges = pastSeasons.flatMap((season, seasonIdx) => {
        const seasonValues = pastValues.get(season);
        if (!seasonValues) return [];
        return (["objekt", "grid", "gravity", "offline"] as RankCategory[])
          .flatMap((category) => {
            const best = bestBoard(category, seasonValues, accounts, acct.id, members);
            if (best.rank === null || best.rank > RANK_THRESHOLD[category]
              || best.value <= 0) return [];
            const code = memberCode(best.member);
            return [{
              id: `ranking-${season}-${category}`, kind: "ranking",
              title: `${code ? `${code} ` : ""}${RANK_CATEGORY_LABEL[category]} Top${RANK_THRESHOLD[category]}`,
              subtitle: `${RANK_CATEGORY_LABEL[category]} · ${season}`,
              season,
              // 无真实发放日：以赛季序作排序键，越新的赛季越靠前
              date: seasonIdx + 1,
              host: null as string | null,
              rank: best.rank as number | null,
            }];
          });
      });
      const badges = [
        ...myVotes.map((v) => ({
          id: `gravity-${v.pollId}`, kind: "gravity", title: v.title,
          subtitle: `Gravity · ${current ?? ""}`,
          season: current ?? "", date: v.firstAt, host: null as string | null,
          rank: null as number | null,
        })),
        ...offlineBadges,
        ...rankingBadges,
      ].sort((a, b) => {
        // 排名徽章 date 是赛季序小数字，活动徽章是真实时间戳：
        // 活动徽章按时间在前，排名徽章按赛季新旧在后
        const aRank = a.kind === "ranking" ? 1 : 0;
        const bRank = b.kind === "ranking" ? 1 : 0;
        return aRank - bRank || b.date - a.date;
      });

      // ---- 已发放奖励记录 ----
      const rewardRows = await db.select().from(schema.rankingRewards)
        .where(and(eq(schema.rankingRewards.accountId, acct.id),
          eq(schema.rankingRewards.artist, artist)))
        .orderBy(desc(schema.rankingRewards.grantedAt));
      const rewardCards = await catalogBySlugs(
        db, rewardRows.map((r) => r.rewardSlug));
      const rewardThumbs = await thumbUrlMap(
        ctx, rewardRows.map((r) => r.rewardSlug));
      const ownedSerials = new Map<number, string>();
      if (rewardRows.length) {
        const ownedRows = await db.select().from(schema.owned)
          .where(eq(schema.owned.accountId, acct.id));
        for (const o of ownedRows) ownedSerials.set(o.id, o.serial);
      }
      const rewards = rewardRows.flatMap((r) => {
        const card = rewardCards.get(r.rewardSlug);
        if (!card) return [];
        return [{
          season: r.season, category: r.category,
          label: RANK_CATEGORY_LABEL[r.category as RankCategory] ?? r.category,
          member: r.member, rank: r.rank, value: r.value,
          rewardSeason: r.rewardSeason, grantedAt: r.grantedAt,
          card: summarize(card, rewardThumbs.get(card.slug) ?? null),
          serial: r.ownedId ? (ownedSerials.get(r.ownedId) ?? "") : "",
        }];
      });

      return {
        artist, season: current, asOf: Date.now(),
        overview: {
          objektCollection: ownedCount,
          completedGrid: myClaims.length,
          joinedGravity: myVotes.length,
          joinedLive: 0,
          attendedOffline: offlineBadges.length,
        },
        badges, members,
        boards: {
          objekt: boardsOf("objekt"),
          grid: boardsOf("grid"),
          gravity: boardFromValues(values.gravity, accounts, acct.id, null),
        },
        eligibility, rewards, grantedNow,
      };
    },
  }),

  profileInfo: defineAction({
    description: "Profile 页数据（照 Cosmo 截图布局）：个人简介、连续登录天数、收藏的 Objekt（每团体最多 12 张）、拥有的 Objekt 按艺人/季度/等级/线上线下的分布。打开时按上海日期更新连续登录。",
    request: z.object({ token: tokenField, artist: z.enum(ARTISTS) }),
    response: z.object({
      bio: z.string().nullable(),
      loginStreak: z.number(),
      favorites: z.array(cardSummary),
      breakdown: z.object({
        member: z.array(z.object({ label: z.string(), count: z.number() })),
        season: z.array(z.object({ label: z.string(), count: z.number() })),
        class: z.array(z.object({ label: z.string(), count: z.number() })),
        online: z.array(z.object({ label: z.string(), count: z.number() })),
      }),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      // 连续登录（上海日期）：昨天来过 +1，今天已记不变，断了回到 1
      const dayOf = (ms: number) => new Date(ms + 8 * 3600_000)
        .toISOString().slice(0, 10);
      const today = dayOf(Date.now());
      const yesterday = dayOf(Date.now() - 86400_000);
      const streakKey = `login_streak:${acct.id}`;
      let streak = 1;
      try {
        const saved = JSON.parse(await getMeta(db, streakKey) ?? "null") as
          { day?: string; streak?: number } | null;
        if (saved?.day === today) streak = Math.max(1, saved.streak ?? 1);
        else if (saved?.day === yesterday) streak = (saved.streak ?? 1) + 1;
      } catch { streak = 1; }
      await setMeta(db, streakKey, JSON.stringify({ day: today, streak }));

      const favRows = await db.select().from(schema.profileFavorites)
        .where(and(eq(schema.profileFavorites.accountId, acct.id),
          eq(schema.profileFavorites.artist, args.artist)))
        .orderBy(schema.profileFavorites.position);
      const favCards = await catalogBySlugs(db, favRows.map((r) => r.slug));
      const favThumbs = await thumbUrlMap(ctx, favRows.map((r) => r.slug));
      const favorites = favRows.flatMap((r) => {
        const card = favCards.get(r.slug);
        return card ? [summarize(card, favThumbs.get(r.slug) ?? null)] : [];
      });

      const dist = async (expr: string) => {
        const rows = await db.all<{ label: string; n: number }>(sql`
          SELECT ${sql.raw(expr)} AS label, COUNT(*) AS n
          FROM owned o JOIN catalog c ON c.slug = o.slug
          WHERE o.account_id = ${acct.id} AND c.artist = ${args.artist}
          GROUP BY label ORDER BY n DESC, label ASC`);
        return rows.map((r) => ({ label: r.label, count: r.n }));
      };
      const member = (await dist("c.member"))
        .sort((a, b) => b.count - a.count
          || memberOrderCompare(args.artist, a.label, b.label));
      const season = await dist("c.season");
      const classDist = await dist("c.class");
      // 线上 Z 编号 / 线下 A·U 编号（与 Shop 线上判定同一口径）
      const onlineRows = await db.all<{ label: string; n: number }>(sql`
        SELECT CASE WHEN c.collection_no LIKE '%Z' THEN '线上' ELSE '线下' END AS label,
          COUNT(*) AS n
        FROM owned o JOIN catalog c ON c.slug = o.slug
        WHERE o.account_id = ${acct.id} AND c.artist = ${args.artist}
        GROUP BY label ORDER BY n DESC`);
      return {
        bio: acct.bio ?? null,
        loginStreak: streak,
        favorites,
        breakdown: {
          member, season, class: classDist,
          online: onlineRows.map((r) => ({ label: r.label, count: r.n })),
        },
      };
    },
  }),

  updateBio: defineAction({
    description: "修改 Profile 个人简介（最多 100 字，清空则回到「请填写个人简介。」）。",
    request: z.object({
      token: tokenField,
      bio: z.string().trim().max(100, "个人简介最多 100 字"),
    }),
    response: z.object({ bio: z.string().nullable() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const bio = args.bio ? args.bio : null;
      await db.update(schema.account).set({ bio })
        .where(eq(schema.account.id, acct.id));
      ctx.invalidateQueries();
      return { bio };
    },
  }),

  setFavorites: defineAction({
    description: "设置某团体 Profile「收藏的 Objekt」：从自己拥有的卡里选最多 12 张，按选择顺序展示，折叠时显示前 3 张。",
    request: z.object({
      token: tokenField, artist: z.enum(ARTISTS),
      slugs: z.array(z.string().max(200)).max(12, "收藏的 Objekt 最多 12 张"),
    }),
    response: z.object({ ok: z.boolean(), count: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const slugs = [...new Set(args.slugs)];
      if (slugs.length) {
        const ownedRows = await db.select().from(schema.owned)
          .where(eq(schema.owned.accountId, acct.id));
        const ownedSlugs = new Set(ownedRows.map((r) => r.slug));
        const cards = await catalogBySlugs(db, slugs);
        for (const slug of slugs) {
          if (!ownedSlugs.has(slug) || cards.get(slug)?.artist !== args.artist) {
            throw new Error("收藏的 Objekt 只能选自己拥有的这个团体的卡");
          }
        }
      }
      await db.delete(schema.profileFavorites)
        .where(and(eq(schema.profileFavorites.accountId, acct.id),
          eq(schema.profileFavorites.artist, args.artist)));
      if (slugs.length) {
        await db.insert(schema.profileFavorites).values(
          slugs.map((slug, i) => ({
            accountId: acct.id, artist: args.artist, slug, position: i,
          })));
      }
      ctx.invalidateQueries();
      return { ok: true, count: slugs.length };
    },
  }),

  searchProfiles: defineAction({
    description: "搜索他人的资料：在模拟器账号里按昵称/用户名搜索（不含自己），返回对方简介与当前团体收藏张数。",
    request: z.object({
      token: tokenField, artist: z.enum(ARTISTS),
      query: z.string().trim().min(1).max(40),
    }),
    response: z.object({
      results: z.array(z.object({
        nickname: z.string(), username: z.string().nullable(),
        bio: z.string().nullable(), avatarColor: z.string(),
        avatarUrl: z.string().nullable(), ownedCount: z.number(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      const q = args.query.toLowerCase();
      const all = await db.select().from(schema.account);
      const matched = all
        .filter((a) => a.id !== acct.id
          && (a.nickname.toLowerCase().includes(q)
            || (a.username ?? "").toLowerCase().includes(q)))
        .slice(0, 10);
      const avatarRows = await db.select().from(schema.artistAvatars)
        .where(eq(schema.artistAvatars.artist, args.artist));
      const results = [];
      for (const a of matched) {
        const row = avatarRows.find((r) => r.accountId === a.id) ?? null;
        const ownedCount = (await db.get<{ n: number }>(sql`
          SELECT COUNT(*) AS n FROM owned o JOIN catalog c ON c.slug = o.slug
          WHERE o.account_id = ${a.id} AND c.artist = ${args.artist}`))?.n ?? 0;
        results.push({
          nickname: a.nickname, username: a.username, bio: a.bio ?? null,
          avatarColor: row?.avatarColor ?? a.avatarColor,
          avatarUrl: await resolveAvatarUrl(ctx, row),
          ownedCount,
        });
      }
      return { results };
    },
  }),

  resetSimulator: defineAction({
    description: "清除当前模拟账号全部数据回到初始：清空收藏、COMO 与账单、关注与各团头像、Grid、Spin/传送记录、Pass/Pass+ 订阅与聊天、签售报名与记录，无初始 Objekt；账号与昵称保留，清除后重新选关注团体领 Welcome。",
    request: z.object({ token: tokenField }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const acct = await requireAccount(ctx, args.token);
      await db.delete(schema.owned).where(eq(schema.owned.accountId, acct.id));
      await db.delete(schema.transfers).where(eq(schema.transfers.accountId, acct.id));
      await db.delete(schema.spinHistory).where(eq(schema.spinHistory.accountId, acct.id));
      await db.delete(schema.gridClaims).where(eq(schema.gridClaims.accountId, acct.id));
      await db.delete(schema.gravityVotes).where(eq(schema.gravityVotes.accountId, acct.id));
      await db.delete(schema.comoLedger).where(eq(schema.comoLedger.accountId, acct.id));
      await db.delete(schema.comoBalances).where(eq(schema.comoBalances.accountId, acct.id));
      await db.delete(schema.follows).where(eq(schema.follows.accountId, acct.id));
      await db.delete(schema.artistAvatars)
        .where(eq(schema.artistAvatars.accountId, acct.id));
      await db.delete(schema.passSubscriptions)
        .where(eq(schema.passSubscriptions.accountId, acct.id));
      await db.delete(schema.passEntitlements)
        .where(eq(schema.passEntitlements.accountId, acct.id));
      await db.delete(schema.passMessages)
        .where(eq(schema.passMessages.accountId, acct.id));
      await db.delete(schema.fansignMessages)
        .where(eq(schema.fansignMessages.accountId, acct.id));
      await db.delete(schema.fansignEntries)
        .where(eq(schema.fansignEntries.accountId, acct.id));
      await db.delete(schema.rankingRewards)
        .where(eq(schema.rankingRewards.accountId, acct.id));
      await db.delete(schema.profileFavorites)
        .where(eq(schema.profileFavorites.accountId, acct.id));
      // 账号专属的 Shop 通知已读标记也清掉；卡目录/图片缓存等全局数据保留
      await db.delete(schema.meta)
        .where(eq(schema.meta.key, `shop_notif_read:${acct.id}`));
      await db.delete(schema.meta)
        .where(eq(schema.meta.key, `login_streak:${acct.id}`));
      await db.update(schema.account).set({
        como: 0, points: 0, spinTickets: 0, bio: null,
        lastArtist: null, comoMigrated: 1, lastGiftAt: Date.now(),
        avatarColor: "#8B3DFF",
        avatarBlobKey: null, avatarSlug: null, avatarCrop: null,
      }).where(eq(schema.account.id, acct.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;
