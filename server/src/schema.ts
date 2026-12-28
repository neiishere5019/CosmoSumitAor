import { integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const account = sqliteTable("account", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  nickname: text("nickname").notNull(),
  avatarColor: text("avatar_color").notNull(),
  avatarBlobKey: text("avatar_blob_key"),
  avatarSlug: text("avatar_slug"),
  avatarCrop: text("avatar_crop"),
  como: integer("como").notNull(),
  points: integer("points").notNull(),
  spinTickets: integer("spin_tickets").notNull(),
  lastGiftAt: integer("last_gift_at").notNull(),
  createdAt: integer("created_at").notNull(),
  username: text("username"),
  passwordHash: text("password_hash"),
  salt: text("salt"),
  isGuest: integer("is_guest").notNull(),
  lastArtist: text("last_artist"),
  comoMigrated: integer("como_migrated").notNull(),
  /** Profile 个人简介（Cosmo「请填写个人简介。」），空 = 未填写 */
  bio: text("bio"),
});

/** Profile「收藏的 Objekt」：每团体最多 12 张，按 position 顺序展示，
 * 折叠时只显示前 3 张（照 Cosmo 截图），展开全文显示全部。 */
export const profileFavorites = sqliteTable("profile_favorites", {
  accountId: integer("account_id").notNull(),
  artist: text("artist").notNull(),
  slug: text("slug").notNull(),
  position: integer("position").notNull(),
}, (t) => [primaryKey({ columns: [t.accountId, t.artist, t.slug] })]);

/** 用户头像按团体独立保存：tripleS / ARTMS / idntt 各一份，互不同步。
 * account 表上的 avatar_* 是旧版全团体共用头像，只作迁移来源，不再写入。 */
export const artistAvatars = sqliteTable("artist_avatars", {
  accountId: integer("account_id").notNull(),
  artist: text("artist").notNull(),
  avatarColor: text("avatar_color").notNull(),
  avatarBlobKey: text("avatar_blob_key"),
  avatarSlug: text("avatar_slug"),
  avatarCrop: text("avatar_crop"),
}, (t) => [primaryKey({ columns: [t.accountId, t.artist] })]);

export const sessions = sqliteTable("sessions", {
  token: text("token").primaryKey(),
  accountId: integer("account_id").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const follows = sqliteTable("follows", {
  accountId: integer("account_id").notNull(),
  artist: text("artist").notNull(),
  member: text("member").notNull(),
  welcomeSlug: text("welcome_slug").notNull(),
  followedAt: integer("followed_at").notNull(),
}, (t) => [primaryKey({ columns: [t.accountId, t.artist] })]);

export const catalog = sqliteTable("catalog", {
  slug: text("slug").primaryKey(),
  collectionId: text("collection_id").notNull(),
  season: text("season").notNull(),
  member: text("member").notNull(),
  members: text("members").notNull(),
  artist: text("artist").notNull(),
  collectionNo: text("collection_no").notNull(),
  class: text("class").notNull(),
  thumbUrl: text("thumb_url").notNull(),
  frontUrl: text("front_url").notNull(),
  backUrl: text("back_url").notNull(),
  bgColor: text("bg_color").notNull(),
  textColor: text("text_color").notNull(),
  catalogCreatedAt: integer("catalog_created_at").notNull(),
});

export const owned = sqliteTable("owned", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  slug: text("slug").notNull(),
  serial: text("serial").notNull(),
  claimed: integer("claimed").notNull(),
  source: text("source").notNull(),
  obtainedAt: integer("obtained_at").notNull(),
  comoGranted: integer("como_granted").notNull(),
  comoMonthsGranted: integer("como_months_granted").notNull(),
  gridLocked: integer("grid_locked").notNull(),
  zType: integer("z_type").notNull(),
  serialNo: integer("serial_no").notNull(),
  accountId: integer("account_id").notNull(),
});

export const imageCache = sqliteTable("image_cache", {
  slug: text("slug").primaryKey(),
  thumbKey: text("thumb_key"),
  frontKey: text("front_key"),
  backKey: text("back_key"),
});

export const transfers = sqliteTable("transfers", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  direction: text("direction").notNull(),
  nickname: text("nickname").notNull(),
  slug: text("slug").notNull(),
  collectionId: text("collection_id").notNull(),
  status: text("status").notNull(),
  serialNo: integer("serial_no").notNull(),
  zType: integer("z_type").notNull(),
  createdAt: integer("created_at").notNull(),
  accountId: integer("account_id").notNull(),
});

export const serialCounters = sqliteTable("serial_counters", {
  slug: text("slug").primaryKey(),
  minted: integer("minted").notNull(),
});

export const spinHistory = sqliteTable("spin_history", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  slugIn: text("slug_in").notNull(),
  collectionIdIn: text("collection_id_in").notNull(),
  classIn: text("class_in").notNull(),
  success: integer("success").notNull(),
  slugOut: text("slug_out"),
  collectionIdOut: text("collection_id_out"),
  createdAt: integer("created_at").notNull(),
  accountId: integer("account_id").notNull(),
});

export const gridClaims = sqliteTable("grid_claims", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id").notNull(),
  artist: text("artist").notNull(),
  member: text("member").notNull(),
  season: text("season").notNull(),
  edition: text("edition").notNull(),
  como: integer("como").notNull(),
  claimedAt: integer("claimed_at").notNull(),
});

export const gravityPolls = sqliteTable("gravity_polls", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  artist: text("artist").notNull(),
  options: text("options").notNull(),
  endsAt: integer("ends_at").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const gravityVotes = sqliteTable("gravity_votes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  pollId: integer("poll_id").notNull(),
  optionIdx: integer("option_idx").notNull(),
  como: integer("como").notNull(),
  createdAt: integer("created_at").notNull(),
  accountId: integer("account_id").notNull(),
  // 投票时所属赛季：Gravity Ranking 按赛季结算 Premier 奖励；
  // 旧记录无赛季（null）只计入当前赛季榜
  season: text("season"),
});

export const comoLedger = sqliteTable("como_ledger", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  delta: integer("delta").notNull(),
  reason: text("reason").notNull(),
  createdAt: integer("created_at").notNull(),
  artist: text("artist").notNull(),
  accountId: integer("account_id").notNull(),
});

export const comoBalances = sqliteTable("como_balances", {
  accountId: integer("account_id").notNull(),
  artist: text("artist").notNull(),
  balance: integer("balance").notNull(),
}, (t) => [primaryKey({ columns: [t.accountId, t.artist] })]);

export const meta = sqliteTable("meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

/**
 * Pass / Pass+ 订阅（模拟，不扣费）：每个团体一份独立订阅。
 * plan: pass（只有成员专属频道聊天）/ passplus（聊天 + 每月每位订阅成员
 * 一张专属 Double Objekt，idntt 为 Event，每月当月 15 号发放）。
 * tier: 1 / 2 / 4 / 8 / 0（0 = 全员）；members 为所选成员 JSON 数组。
 * lastAccruedMonth: Pass+ 已生成权益的最后一个发放月（YYYY-MM，上海时间），
 * 打开模拟器时按它补齐错过月份的权益，不重复生成。
 */
export const passSubscriptions = sqliteTable("pass_subscriptions", {
  accountId: integer("account_id").notNull(),
  artist: text("artist").notNull(),
  plan: text("plan").notNull(),
  tier: integer("tier").notNull(),
  members: text("members").notNull(),
  status: text("status").notNull(),
  startedAt: integer("started_at").notNull(),
  cancelledAt: integer("cancelled_at"),
  lastAccruedMonth: text("last_accrued_month"),
  updatedAt: integer("updated_at").notNull(),
}, (t) => [primaryKey({ columns: [t.accountId, t.artist] })]);

/**
 * Pass+ 每月权益：一行 = 某发放月某位成员的一张专属卡（subMonth 为发放月）。
 * issueAt 为当月 15 号 00:00（上海时间）；到日打开模拟器自动发放进
 * Collect（claimed=1，带 New 标志），status pending → granted；
 * 唯一索引保证同月同成员不重复发放，错过月份自动补领。
 */
export const passEntitlements = sqliteTable("pass_entitlements", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id").notNull(),
  artist: text("artist").notNull(),
  member: text("member").notNull(),
  subMonth: text("sub_month").notNull(),
  issueAt: integer("issue_at").notNull(),
  status: text("status").notNull(),
  slug: text("slug"),
  ownedId: integer("owned_id"),
  grantedAt: integer("granted_at"),
  createdAt: integer("created_at").notNull(),
}, (t) => [uniqueIndex("pass_entitlements_unique")
  .on(t.accountId, t.artist, t.member, t.subMonth)]);

/** Pass / Pass+ 成员专属频道消息（模拟频道）：sender me / member / system */
export const passMessages = sqliteTable("pass_messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id").notNull(),
  artist: text("artist").notNull(),
  member: text("member").notNull(),
  sender: text("sender").notNull(),
  body: text("body").notNull(),
  createdAt: integer("created_at").notNull(),
});

/**
 * 电子卡签售订单（模拟，按粉丝真实购买流程）：进平台商品页选成员
 * 版本/数量（买几张 = 几次应募）→ 填应募信息（姓名/联系方式/
 * 通话账号）→ 模拟付款下单 → 等中选公布。每张购买给一张 Apollo
 * 记录的该平台签售卡进 Collect（落选也给）；status pending（待公布）
 * → announced（已公布），公布时才揭晓中选并给中选卡 + 视频签售。
 * platform 为平台 id（Dear My Muse / My Music Taste 等），
 * callStatus: open（可聊天）/ done（已结束通话，可重新接通）。
 * 价格为模拟单价（韩元），不真实扣费，不收集卡号/证件号。
 */
export const fansignEntries = sqliteTable("fansign_entries", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id").notNull(),
  artist: text("artist").notNull(),
  platform: text("platform").notNull(),
  member: text("member").notNull(),
  quantity: integer("quantity").notNull(),
  won: integer("won").notNull(),
  specialSlug: text("special_slug"),
  callStatus: text("call_status").notNull(),
  createdAt: integer("created_at").notNull(),
  applicantName: text("applicant_name").notNull(),
  contact: text("contact").notNull(),
  callAccount: text("call_account").notNull(),
  orderNo: text("order_no").notNull(),
  paymentMethod: text("payment_method").notNull(),
  unitPriceKrw: integer("unit_price_krw").notNull(),
  totalPriceKrw: integer("total_price_krw").notNull(),
  status: text("status").notNull(),
  revealedAt: integer("revealed_at"),
});

/**
 * Ranking 赛季结算奖励（按 Cosmo 真实规则）：某赛季 Objekt / Gravity /
 * Grid 榜前 10、Offline Badge 榜前 50，在下一赛季开始时赠予下一赛季
 * Premier Class Objekt（tripleS 402Z / ARTMS 401Z；idntt 无 Premier
 * Type、无此奖励）。一行 = 一个已结算赛季的一个榜单类别已发放奖励，
 * 唯一索引保证不重复发放；season 为结算的赛季，rewardSeason 为
 * Premier 卡所属的下一赛季。
 */
export const rankingRewards = sqliteTable("ranking_rewards", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id").notNull(),
  artist: text("artist").notNull(),
  season: text("season").notNull(),
  category: text("category").notNull(),
  member: text("member"),
  rank: integer("rank").notNull(),
  value: integer("value").notNull(),
  rewardSeason: text("reward_season").notNull(),
  rewardSlug: text("reward_slug").notNull(),
  ownedId: integer("owned_id"),
  grantedAt: integer("granted_at").notNull(),
}, (t) => [uniqueIndex("ranking_rewards_unique")
  .on(t.accountId, t.artist, t.season, t.category)]);

/** 中选后的模拟视频签售聊天消息：sender me / member / system */
export const fansignMessages = sqliteTable("fansign_messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  entryId: integer("entry_id").notNull(),
  accountId: integer("account_id").notNull(),
  sender: text("sender").notNull(),
  body: text("body").notNull(),
  createdAt: integer("created_at").notNull(),
});
