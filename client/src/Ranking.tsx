import { asset2 as triplesLogo, asset0 as artmsLogo, asset1 as idnttLogo } from "./assets";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronDown, ChevronLeft, ChevronRight, Crown, Info, Lock, Trophy, X,
} from "lucide-react";
import { api, type ApiResponse } from "./api";
import {
  ARTIST_LABEL, CardFace, MemberAvatar, UserAvatar, useNav,
  type Artist, type UserAvatarData,
} from "./ui";
import { memberColor } from "./memberAvatars";

/**
 * Profile 的 Overview / 徽章 / 排名 / 拥有的 Objekt 与排名详情页、
 * 徽章全部页：布局照用户提供的 Cosmo 截图（2026-12-28）——
 * 每节上方紫色渐变「仅自己可见」分隔带；徽章卡代表徽章 + 另拥有
 * N 枚；排名卡基准时间 + Objekt/Grid/Gravity 胶囊 + 上一名与我的
 * 排名；拥有的 Objekt 左列表右环形图。数据全部用模拟器自身：
 * 榜单在全部模拟账号中排名，不抄截图里的个人数据与他人昵称。
 * Premier 奖励规则不变：Objekt/Gravity/Grid 前 10、Offline 前 50
 * 下一赛季发 Premier，idntt 无 Premier。
 */

type RankingData = ApiResponse<typeof api, "rankingInfo">;
type Badge = RankingData["badges"][number];
type Board = RankingData["boards"]["gravity"];
type RankRow = Board["rows"][number];
type Category = "objekt" | "grid" | "gravity";

const CATEGORY_LABEL: Record<Category, string> = {
  objekt: "Objekt", grid: "Grid", gravity: "Gravity",
};
const GROUP_LOGOS: Record<Artist, string> = {
  triples: triplesLogo, artms: artmsLogo, idntt: idnttLogo,
};

/** 以2026.12.28 15:36为基准 */
function fmtBasis(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `以${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}为基准`;
}

function fmtDate(ms: number): string {
  return new Date(ms).toLocaleDateString("zh-CN", {
    year: "numeric", month: "short", day: "numeric",
  });
}

/** 排名卡数值行：购买1张 / 完成3次 / 投入N COMO */
function valueText(category: Category, value: number): string {
  if (category === "objekt") return `购买${value.toLocaleString()}张`;
  if (category === "grid") return `完成${value.toLocaleString()}次`;
  return `投入${value.toLocaleString()} COMO`;
}

/** 我的排名卡数值行：Objekt购买量: 0张 / 完成Grid次数: 3次 */
function myValueText(category: Category, value: number): string {
  if (category === "objekt") return `Objekt购买量: ${value.toLocaleString()}张`;
  if (category === "grid") return `完成Grid次数: ${value.toLocaleString()}次`;
  return `Gravity投入COMO: ${value.toLocaleString()}`;
}

function rankText(rank: number | null): string {
  return rank === null ? "第-名" : `第${rank.toLocaleString()}名`;
}

/** 仅自己可见紫色渐变分隔带（照截图，每节上方一条，满宽出血） */
export function PrivateDivider() {
  return (
    <div aria-hidden="true" className="-mx-4 mt-7 px-4 pb-3 pt-4"
      style={{
        background: "linear-gradient(180deg, rgba(88,28,180,0.55) 0%, rgba(58,16,120,0.28) 55%, rgba(0,0,0,0) 100%)",
        borderTop: "2px solid rgba(124,61,255,0.55)",
      }}>
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[rgba(124,61,255,0.45)] px-3 py-1 text-[13px] font-semibold text-[#d9c6ff]">
        <Lock size={13} /> 仅自己可见
      </span>
    </div>
  );
}

function SectionHead({ title, onMore, moreLabel }: {
  title: string; onMore?: () => void; moreLabel?: string;
}) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 className="text-[22px] font-black leading-tight">{title}</h2>
      {onMore && (
        <button type="button" onClick={onMore} aria-label={moreLabel ?? `查看全部${title}`}
          className="flex shrink-0 items-center gap-0.5 text-[15px] font-medium text-[var(--dim)] active:scale-[0.97] transition-transform">
          查看全部 <ChevronRight size={18} />
        </button>
      )}
    </div>
  );
}

/** 榜单行头像数据：跟随该账号当前团体 Profile 头像（卡面/裁剪缩放同步） */
function rowAvatar(row: RankRow): UserAvatarData {
  return {
    avatarColor: row.avatarColor, avatarUrl: row.avatarUrl,
    avatarSlug: row.avatarSlug, avatarCrop: row.avatarCrop,
  };
}

/** 徽章图：排名徽章为六边形盾（照截图 S9 Grid Top10），
 * Gravity 菱形、Offline 圆形银章。 */
function BadgeIcon({ badge, size = 96 }: { badge: Badge; size?: number }) {
  if (badge.kind === "ranking") {
    const top = badge.title.match(/Top(\d+)/)?.[1] ?? "10";
    const cat = badge.subtitle.split(" · ")[0] ?? "";
    return (
      <span aria-hidden="true" className="relative block shrink-0 overflow-hidden"
        style={{
          width: size, height: size * 1.08,
          clipPath: "polygon(50% 0%, 100% 22%, 100% 72%, 50% 100%, 0% 72%, 0% 22%)",
          background: "linear-gradient(160deg, #e9e2f7 0%, #cdbcf0 45%, #a78fe0 100%)",
        }}>
        <span className="absolute inset-x-0 top-0 flex items-end justify-center gap-1 bg-[#17130f] pb-[6%] pt-[13%] text-[#d8c690]">
          <span className="font-black uppercase leading-none"
            style={{ fontSize: Math.max(7, size * 0.11) }}>{cat}</span>
          <span className="font-black leading-none"
            style={{ fontSize: Math.max(14, size * 0.34) }}>{top}</span>
        </span>
        <span className="absolute rounded-full"
          style={{
            width: size * 0.46, height: size * 0.46, left: "27%", top: "46%",
            background: "radial-gradient(circle at 35% 32%, #8f7be8 0%, #4b3bb8 70%)",
          }} />
        <span className="absolute rounded-full border-2 border-[#6d5bb5]/70"
          style={{
            width: size * 0.52, height: size * 0.52, left: "42%", top: "40%",
          }} />
        <span className="absolute inset-x-0 bottom-[7%] text-center font-bold text-[#4a3d75]"
          style={{ fontSize: Math.max(7, size * 0.1) }}>
          {badge.season}
        </span>
      </span>
    );
  }
  if (badge.kind === "offline") {
    return (
      <span aria-hidden="true"
        className="flex shrink-0 items-center justify-center rounded-full text-center font-black text-[#3a3f47]"
        style={{
          width: size, height: size, fontSize: Math.max(8, size * 0.15),
          background: "radial-gradient(circle at 32% 28%, #ffffff 0%, #cfd4dc 38%, #8f97a3 72%, #c7ccd4 100%)",
          boxShadow: "inset 0 0 0 3px rgba(255,255,255,0.65), inset 0 0 0 6px rgba(90,98,110,0.35)",
        }}>
        FAN
        <br />
        SIGNING
      </span>
    );
  }
  return (
    <span aria-hidden="true"
      className="flex shrink-0 rotate-45 items-center justify-center rounded-[22%] bg-gradient-to-br from-[#3b4a8f] to-[#10131f] ring-1 ring-white/25"
      style={{ width: size * 0.76, height: size * 0.76, margin: size * 0.12 }}>
      <span className="-rotate-45 text-center font-black leading-tight text-white"
        style={{ fontSize: Math.max(7, size * 0.13) }}>
        EVENT
        <br />
        GRAVITY
      </span>
    </span>
  );
}

function BadgeDetail({ badge, artist, onClose }: {
  badge: Badge; artist: Artist; onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-[90] flex items-start justify-center bg-black/80 px-3 pt-[max(1rem,4dvh)]"
      role="dialog" aria-modal="true" aria-label={`徽章详情 ${badge.title}`}>
      <div className="sheet-up w-full max-w-sm rounded-3xl bg-black p-5 ring-1 ring-white/15">
        <div className="flex items-start justify-between gap-3">
          <p className="text-sm font-bold text-[var(--dim)]">{badge.subtitle}</p>
          <button type="button" aria-label="关闭徽章详情" onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--surface2)]">
            <X size={18} />
          </button>
        </div>
        <h2 className="mt-1 text-lg font-black leading-snug">{badge.title}</h2>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {badge.rank !== null && (
            <span className="rounded-full bg-[var(--surface2)] px-3 py-1 text-xs font-semibold">
              {rankText(badge.rank)}
            </span>
          )}
          {badge.kind !== "ranking" && (
            <span className="rounded-full bg-[var(--surface2)] px-3 py-1 text-xs font-semibold">
              {fmtDate(badge.date)}
            </span>
          )}
          {badge.host && (
            <span className="rounded-full bg-[var(--surface2)] px-3 py-1 text-xs font-semibold">
              {badge.host}
            </span>
          )}
        </div>
        <div className="my-6 flex justify-center">
          <BadgeIcon badge={badge} size={168} />
        </div>
        <div className="flex items-center justify-between text-sm font-black text-[var(--dim)]">
          <span>cosmo</span>
          <span>{ARTIST_LABEL[artist]}</span>
        </div>
      </div>
    </div>
  );
}

function useRanking(artist: Artist) {
  return useQuery({
    queryKey: ["ranking", artist],
    queryFn: () => api.rankingInfo({ artist }),
  });
}

function boardOf(data: RankingData, category: Category, member: string | null): Board {
  if (category === "gravity") return data.boards.gravity;
  return data.boards[category].find((b) => b.member === member)
    ?? (data.boards[category][0] as Board);
}

const DONUT_COLORS = [
  "#ffc24b", "#7c3dff", "#3dd68c", "#4da3ff", "#ff7ab8", "#ff8a3d",
  "#2dd4bf", "#b07dff", "#8f97a3",
];

/** 拥有的 Objekt 环形图（照截图：右侧大环，占比着色；
 * 艺人分布时分段用成员代表色，与头像边框、数量数字同色） */
function Donut({ items }: { items: { label: string; count: number; color: string }[] }) {
  const total = items.reduce((s, i) => s + i.count, 0);
  const r = 52;
  const c = 2 * Math.PI * r;
  let acc = 0;
  return (
    <svg viewBox="0 0 140 140" className="h-36 w-36 shrink-0 sm:h-44 sm:w-44"
      role="img" aria-label={`拥有的 Objekt 分布环形图，共 ${total} 张`}>
      <circle cx="70" cy="70" r={r} fill="none" stroke="#2a2d33" strokeWidth="30" />
      {total > 0 && items.map((item) => {
        const frac = item.count / total;
        const dash = Math.max(0, frac * c - (items.length > 1 ? 2 : 0));
        const offset = -acc * c;
        acc += frac;
        return (
          <circle key={item.label} cx="70" cy="70" r={r} fill="none"
            stroke={item.color} strokeWidth="30"
            strokeDasharray={`${dash} ${c - dash}`}
            strokeDashoffset={offset}
            transform="rotate(-90 70 70)" />
        );
      })}
    </svg>
  );
}

type BreakdownTab = "member" | "season" | "class" | "online";
const BREAKDOWN_LABEL: Record<BreakdownTab, string> = {
  member: "艺人", season: "季度", class: "等级", online: "线上/线下",
};

export function RankingSection({ artist, nickname, avatar, como }: {
  artist: Artist; nickname: string;
  /** 当前团体 Profile 头像（与头部同一份数据，换头像立即同步到排名卡） */
  avatar: UserAvatarData; como: number;
}) {
  const nav = useNav();
  const [category, setCategory] = useState<Category>("objekt");
  const [breakdownTab, setBreakdownTab] = useState<BreakdownTab>("member");
  const [badgeDetail, setBadgeDetail] = useState<Badge | null>(null);
  const query = useRanking(artist);
  const profile = useQuery({
    queryKey: ["profile", artist],
    queryFn: () => api.profileInfo({ artist }),
  });
  const data = query.data;

  if (query.isPending) {
    return <p className="py-8 text-center text-sm text-[var(--dim)]">加载 Overview / 徽章 / 排名…</p>;
  }
  if (query.error || !data) {
    return (
      <section className="mt-5 rounded-3xl bg-[var(--surface)] p-5 text-center">
        <p className="font-bold">排名加载失败</p>
        <button type="button" onClick={() => query.refetch()}
          className="mt-3 rounded-full bg-[var(--accent)] px-5 py-2.5 font-bold text-white">
          重新加载
        </button>
      </section>
    );
  }

  const board = boardOf(data, category, null);
  const repBadge = data.badges[0];
  const breakdown = profile.data?.breakdown[breakdownTab] ?? [];
  const breakdownTop = breakdown.slice(0, 5);
  const breakdownRest = breakdown.slice(5).reduce((s, i) => s + i.count, 0);
  const donutRaw = breakdownRest > 0
    ? [...breakdownTop, { label: "其他", count: breakdownRest }]
    : breakdownTop;
  // 艺人分布：每位成员用 Objekt.top 头像边框的代表色（primaryColorHex），
  // 头像边框、数量数字、环形图分段同色；「其他」灰色。
  // 季度/等级/线上线下没有成员色，仍用调色板。
  const donutItems = donutRaw.map((item, i) => ({
    ...item,
    color: breakdownTab === "member"
      ? memberColor(artist, item.label)
        ?? (item.label === "其他" ? "#8f97a3" : DONUT_COLORS[i % DONUT_COLORS.length] as string)
      : DONUT_COLORS[i % DONUT_COLORS.length] as string,
  }));

  const rankRow = (row: RankRow, marker: "up" | "down") => (
    <div className="flex items-center gap-3 px-1 py-2">
      <span aria-hidden="true" className="w-4 shrink-0 text-center text-[11px] text-white">
        {marker === "up" ? "▲" : "▼"}
      </span>
      <UserAvatar nickname={row.nickname} avatar={rowAvatar(row)} size={52} />
      <span className="min-w-0 flex-1">
        <span className="block text-[19px] font-black leading-snug">
          {rankText(row.rank)}
        </span>
        <span className="block truncate text-[15px] text-[var(--dim)]">
          除{row.nickname}{row.others > 0 ? ` 等 ${row.others + 1} 人` : ""}
        </span>
        <span className="block text-[15px] text-[var(--dim)]">
          {valueText(category, row.value)}
        </span>
      </span>
    </div>
  );

  return (
    <div>
      {/* Overview */}
      <PrivateDivider />
      <SectionHead title="Overview" />
      <p className="mb-3 text-[15px] text-[var(--dim)]">{fmtBasis(data.asOf)}</p>
      <div className="rounded-[26px] bg-[#17191d] p-5">
        <p className="text-[15px] text-[var(--dim)]">已持有 Objekt</p>
        <p className="mt-1 text-[34px] font-black leading-none text-[#b07dff]">
          {data.overview.objektCollection.toLocaleString()}
        </p>
        <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4">
          <div>
            <dt className="text-[13px] text-[var(--dim)]">已完成 Grid</dt>
            <dd className="text-lg font-black">{data.overview.completedGrid.toLocaleString()}</dd>
          </div>
          <div>
            <dt className="text-[13px] text-[var(--dim)]">参加 Gravity</dt>
            <dd className="text-lg font-black">{data.overview.joinedGravity.toLocaleString()}</dd>
          </div>
          <div>
            <dt className="text-[13px] text-[var(--dim)]">参加 Live</dt>
            <dd className="text-lg font-black">{data.overview.joinedLive.toLocaleString()}</dd>
          </div>
          <div>
            <dt className="text-[13px] text-[var(--dim)]">参加线下活动</dt>
            <dd className="text-lg font-black">{data.overview.attendedOffline.toLocaleString()}</dd>
          </div>
        </dl>
        <button type="button" aria-label={`查看 ${ARTIST_LABEL[artist]} COMO 账单，余额 ${como}`}
          onClick={() => nav.go("profile", "ledger")}
          className="mt-5 flex w-full items-center justify-between rounded-2xl bg-[var(--surface2)] px-4 py-3 text-left active:scale-[0.99] transition-transform">
          <span className="text-[15px] font-semibold text-[var(--dim)]">
            {ARTIST_LABEL[artist]} COMO
          </span>
          <span className="flex items-center gap-1 text-lg font-black">
            {como.toLocaleString()} <ChevronRight size={18} className="text-[var(--dim)]" />
          </span>
        </button>
      </div>

      {/* 徽章 */}
      <PrivateDivider />
      <SectionHead title="徽章"
        onMore={data.badges.length > 0 ? () => nav.go("profile", "badges") : undefined}
        moreLabel={`查看全部 ${data.badges.length} 枚徽章`} />
      {repBadge ? (
        <button type="button" aria-label={`查看徽章 ${repBadge.title}`}
          onClick={() => setBadgeDetail(repBadge)}
          className="flex w-full items-center gap-4 rounded-[26px] bg-[#17191d] p-5 text-left active:scale-[0.99] transition-transform">
          <BadgeIcon badge={repBadge} size={104} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[21px] font-black leading-snug">
              {repBadge.title}
            </span>
            <span className="mt-1 block text-[15px] text-[var(--dim)]">
              {repBadge.subtitle}
            </span>
            {data.badges.length > 1 && (
              <span className="mt-3 block text-[16px] text-[var(--dim)]">
                另拥有 <span className="font-bold text-[#b07dff]">{data.badges.length - 1} 枚</span>徽章
              </span>
            )}
          </span>
        </button>
      ) : (
        <p className="rounded-[26px] bg-[#17191d] p-5 text-[15px] leading-relaxed text-[var(--dim)]">
          还没有徽章。参加一次 Gravity 得一枚 Gravity 徽章；签售中选参加得
          Offline 徽章；赛季排名前 10 得排名徽章。
        </p>
      )}

      {/* 排名 */}
      <PrivateDivider />
      <SectionHead title="排名" onMore={() => nav.go("profile", "ranking")}
        moreLabel={`查看全部 ${ARTIST_LABEL[artist]} 排名`} />
      <div className="rounded-[26px] bg-[#17191d] p-5">
        <p className="text-[15px] text-[var(--dim)]">{fmtBasis(data.asOf)}</p>
        <div className="mt-3 flex flex-wrap gap-2" role="tablist" aria-label="排名分类">
          {(Object.keys(CATEGORY_LABEL) as Category[]).map((c) => (
            <button key={c} type="button" role="tab" aria-selected={category === c}
              aria-label={`${ARTIST_LABEL[artist]} ${CATEGORY_LABEL[c]} 排名`}
              onClick={() => setCategory(c)}
              className={`rounded-full px-5 py-2 text-[16px] font-bold transition-colors ${
                category === c
                  ? "bg-white text-black"
                  : "bg-[#262a31] text-[#c9ccd4] ring-1 ring-white/10"
              }`}>
              {CATEGORY_LABEL[c]}
            </button>
          ))}
        </div>
        <div className="mt-3">
          {board.above && rankRow(board.above, "up")}
          <div className="mt-1 flex items-center gap-3 rounded-[20px] bg-[#262a31] px-4 py-3">
            <span aria-hidden="true" className="w-4 shrink-0 text-center font-black text-white">–</span>
            <UserAvatar nickname={nickname} avatar={avatar} size={52} />
            <span className="min-w-0 flex-1">
              <span className="block text-[19px] font-black leading-snug text-[#b07dff]">
                {rankText(board.rank)}
              </span>
              <span className="block truncate text-[15px] text-[var(--dim)]">
                除{nickname}
              </span>
              <span className="block text-[15px] text-[var(--dim)]">
                {valueText(category, board.value)}
              </span>
            </span>
          </div>
          {!board.above && board.below && rankRow(board.below, "down")}
          {!board.above && !board.below && board.total === 0 && (
            <p className="py-3 text-center text-[15px] text-[var(--dim)]">
              {category === "gravity"
                ? "正在等待新的信息"
                : category === "objekt"
                  ? `本赛季还没有购买 ${ARTIST_LABEL[artist]} Objekt，去 Shop 购买后上榜。`
                  : `本赛季还没有完成 ${ARTIST_LABEL[artist]} Grid，完成 Grid 后上榜。`}
            </p>
          )}
        </div>
      </div>

      {/* 拥有的 Objekt */}
      <PrivateDivider />
      <SectionHead title="拥有的Objekt" onMore={() => nav.go("collect")}
        moreLabel={`查看全部拥有的 ${ARTIST_LABEL[artist]} Objekt`} />
      <div className="rounded-[26px] bg-[#17191d] p-5">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="拥有的 Objekt 分布分类">
          {(Object.keys(BREAKDOWN_LABEL) as BreakdownTab[]).map((t) => (
            <button key={t} type="button" role="tab" aria-selected={breakdownTab === t}
              aria-label={`拥有的 Objekt 按${BREAKDOWN_LABEL[t]}分布`}
              onClick={() => setBreakdownTab(t)}
              className={`rounded-full px-5 py-2 text-[16px] font-bold transition-colors ${
                breakdownTab === t
                  ? "bg-white text-black"
                  : "bg-[#262a31] text-[#c9ccd4] ring-1 ring-white/10"
              }`}>
              {BREAKDOWN_LABEL[t]}
            </button>
          ))}
        </div>
        {donutItems.length > 0 ? (
          <div className="mt-4 flex items-center gap-2">
            <ul className="min-w-0 flex-1 space-y-4">
              {donutItems.map((item, i) => (
                <li key={item.label} className="flex items-center gap-3">
                  {breakdownTab === "member" && item.label !== "其他" ? (
                    <span className="rounded-full"
                      style={{ boxShadow: `0 0 0 2px ${item.color}` }}>
                      <MemberAvatar artist={artist} member={item.label} size={42} />
                    </span>
                  ) : (
                    <span aria-hidden="true" className="h-[42px] w-[42px] shrink-0 rounded-full"
                      style={{
                        background: item.color,
                        boxShadow: "inset 0 0 0 3px rgba(0,0,0,0.25)",
                      }} />
                  )}
                  <span className="min-w-0">
                    <span className="block truncate text-[17px] font-bold leading-snug">
                      {item.label}
                    </span>
                    {breakdownTab === "member" ? (
                      <span className="block text-[16px] font-bold leading-snug"
                        style={{ color: item.color }}>
                        {item.count.toLocaleString()}
                      </span>
                    ) : (
                      <span className={`block text-[16px] leading-snug ${
                        i === 0 ? "font-bold text-[#ffc24b]" : "text-[var(--dim)]"
                      }`}>
                        {item.count.toLocaleString()}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
            <Donut items={donutItems} />
          </div>
        ) : (
          <p className="py-6 text-center text-[15px] text-[var(--dim)]">
            {profile.isPending
              ? "加载拥有的 Objekt…"
              : `还没有 ${ARTIST_LABEL[artist]} Objekt，去 Shop 购买后这里会显示分布。`}
          </p>
        )}
      </div>

      {/* Premier 奖励资格与已发放（规则保留，排在截图各节之后） */}
      <PrivateDivider />
      <SectionHead title="Ranking 奖励 · Premier" />
      {artist === "idntt" ? (
        <p className="rounded-[26px] bg-[#17191d] p-5 text-[15px] leading-relaxed text-[var(--dim)]">
          idntt 没有 Premier Type，Ranking 不发放 Premier 奖励；Objekt / Grid /
          Gravity 榜单与徽章照常累计。
        </p>
      ) : (
        <div className="rounded-[26px] bg-[#17191d] p-5">
          <p className="flex items-start gap-2 text-[15px] leading-relaxed text-[var(--dim)]">
            <Crown size={18} className="mt-0.5 shrink-0 text-[var(--gold)]" />
            <span>
              {data.season} 赛季 Objekt / Gravity / Grid 榜前 10（Objekt、Grid
              全成员榜或任一单成员榜均可）、Offline Badge 榜前 50，赛季结束结算，
              下一赛季开始赠予下一赛季 Premier Class Objekt
              （{artist === "triples" ? "402Z" : "401Z"}，每月 +2 COMO）。
            </span>
          </p>
          <ul className="mt-4 space-y-2">
            {data.eligibility.map((e) => (
              <li key={e.category}
                className="flex items-center gap-3 rounded-2xl bg-[var(--surface2)] px-3.5 py-2.5">
                <Trophy size={18}
                  className={e.qualified ? "text-[var(--gold)]" : "text-[var(--dim)]"} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-bold">
                    {e.label} Top{e.threshold}
                    {e.member ? ` · ${e.member} 单成员榜` : ""}
                  </span>
                  <span className="block text-xs text-[var(--dim)]">
                    {e.rank !== null
                      ? `当前第 ${e.rank} 名 · ${e.value.toLocaleString()}`
                      : "当前未上榜"}
                  </span>
                </span>
                <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-black ${
                  e.qualified
                    ? "bg-[var(--gold)] text-black"
                    : "bg-black/30 text-[var(--dim)]"
                }`}>
                  {e.qualified ? "已达名次 · 待发放" : "未达名次"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {data.rewards.length > 0 && (
        <>
          <div className="mb-3 mt-7">
            <h2 className="text-[22px] font-black leading-tight">已发放的 Ranking 奖励</h2>
          </div>
          <ul className="space-y-2">
            {data.rewards.map((r) => (
              <li key={`${r.season}-${r.category}`}
                className="flex items-center gap-3 rounded-[26px] bg-[#17191d] p-4">
                <button type="button" aria-label={`查看奖励卡 ${r.card.collectionId}`}
                  onClick={() => nav.openDetail(r.card.slug)}
                  className="w-12 shrink-0">
                  <CardFace card={r.card} />
                </button>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold">
                    {r.rewardSeason} Premier · {r.card.member} {r.card.collectionNo}
                  </span>
                  <span className="block text-sm leading-snug text-[var(--dim)]">
                    {r.season} {r.label} 第 {r.rank} 名
                    {r.member ? `（${r.member} 单成员榜）` : ""}赠予
                    {r.serial ? ` · ${r.serial}` : ""}
                  </span>
                  <span className="block text-xs text-[var(--dim)]">
                    {fmtDate(r.grantedAt)} 发放 · 在未领取区 Receive all 领取
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      {badgeDetail && (
        <BadgeDetail badge={badgeDetail} artist={artist}
          onClose={() => setBadgeDetail(null)} />
      )}
    </div>
  );
}

/** 详情页顶部：左返回箭头，右 Shop（照截图，无团体名） */
function DetailHeader({ title, onBack, onShop, shopUnread }: {
  title: string; onBack: () => void; onShop: () => void; shopUnread: number;
}) {
  return (
    <div className="mb-2 flex items-center justify-between gap-2 pt-1">
      <button type="button" aria-label={`返回 Profile，离开${title}`}
        onClick={onBack}
        className="-ml-2 flex h-11 w-11 items-center justify-center rounded-full active:scale-[0.95] transition-transform">
        <ChevronLeft size={30} />
      </button>
      <button type="button" aria-label={`打开 Shop${shopUnread > 0 ? `，${shopUnread} 条售卖通知` : ""}`}
        onClick={onShop}
        className="relative rounded-2xl px-5 py-2.5 font-bold text-black active:scale-[0.97] transition-transform"
        style={{ background: "linear-gradient(120deg,#c9b8ff 0%,#a8d8ff 55%,#ffd6f2 100%)" }}>
        Shop
        {shopUnread > 0 && (
          <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#ff2d55] px-1 text-[11px] font-black text-white">
            N
          </span>
        )}
      </button>
    </div>
  );
}

/** All 点开的艺人底部弹层：三列圆形头像 + 紫色应用按钮（照截图） */
function MemberSheet({ artist, members, picked, onPick, onApply, onClose }: {
  artist: Artist; members: string[]; picked: string | null;
  onPick: (m: string | null) => void; onApply: () => void; onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-center bg-black/60"
      role="dialog" aria-modal="true" aria-label="选择艺人榜单">
      <button type="button" aria-label="关闭艺人选择" className="absolute inset-0"
        onClick={onClose} />
      <div className="sheet-up relative flex max-h-[86dvh] w-full max-w-lg flex-col rounded-t-[28px] bg-[#1d2129] px-5 pb-safe pt-3 shadow-2xl">
        <div className="mx-auto mb-4 h-1.5 w-14 shrink-0 rounded-full bg-white/25" aria-hidden="true" />
        <h2 className="shrink-0 text-[24px] font-black">艺人</h2>
        <div className="scrollbar-none mt-4 min-h-0 flex-1 overflow-y-auto pb-4">
          <div className="grid grid-cols-3 gap-x-3 gap-y-5">
          <button type="button" aria-pressed={picked === null}
            aria-label="选择 All 全成员榜"
            onClick={() => onPick(null)}
            className="flex flex-col items-center gap-2">
            <span className={`block overflow-hidden rounded-full ${
              picked === null ? "ring-[3px] ring-[var(--accent)]" : ""
            }`}>
              <img src={GROUP_LOGOS[artist]} alt={`${ARTIST_LABEL[artist]} 标志`}
                className="h-24 w-24 object-cover" draggable={false} />
            </span>
            <span className={`text-[15px] font-semibold ${
              picked === null ? "text-white" : "text-[var(--dim)]"
            }`}>All</span>
          </button>
          {members.map((m) => (
            <button key={m} type="button" aria-pressed={picked === m}
              aria-label={`选择 ${m} 单成员榜`}
              onClick={() => onPick(m)}
              className="flex flex-col items-center gap-2">
              <span className={`block rounded-full ${
                picked === m ? "ring-[3px] ring-[var(--accent)]" : ""
              }`}>
                <MemberAvatar artist={artist} member={m} size={96} />
              </span>
              <span className={`text-[15px] font-semibold ${
                picked === m ? "text-white" : "text-[var(--dim)]"
              }`}>{m}</span>
            </button>
          ))}
          </div>
        </div>
        <button type="button" onClick={onApply} aria-label="应用艺人榜单选择"
          className="mb-3 w-full shrink-0 rounded-2xl bg-[var(--accent)] py-4 text-[17px] font-bold text-white active:scale-[0.99] transition-transform">
          应用
        </button>
      </div>
    </div>
  );
}

const CATEGORY_INFO: Record<Category, string> = {
  objekt: "Objekt 排名按当前赛季在 Shop 与签售购买的 Objekt 张数累计（Welcome、Grid 奖励、Premier 赠予、Pass+、Spin 与收件箱不计）。All 为全成员榜，也可点 All 切换单成员榜。",
  grid: "Grid 排名按当前赛季完成的单人 Grid 次数累计（Unit Grid 不计）。All 为全成员榜，也可点 All 切换单成员榜。",
  gravity: "Gravity 排名按当前赛季在 Gravity 中投入的 COMO 总数累计。",
};

/** 排名详情页（照截图）：累计显示当前赛季、基准时间、三页签下划线、
 * All 下拉、我的排名卡、TOP 10；Gravity 无数据时「正在等待新的信息」。 */
export function RankingPage({ artist, nickname, avatar, shopUnread }: {
  artist: Artist; nickname: string;
  /** 当前团体 Profile 头像：我的排名卡与 TOP 10 我的行直接用它，换头像立即变 */
  avatar: UserAvatarData; shopUnread: number;
}) {
  const nav = useNav();
  const [category, setCategory] = useState<Category>("objekt");
  const [member, setMember] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const query = useRanking(artist);
  const data = query.data;
  const board = data ? boardOf(data, category, member) : null;
  const gravityEmpty = category === "gravity" && board !== null && board.total === 0;
  const pct = board && board.rank !== null && board.total > 0
    ? ((board.rank / board.total) * 100).toFixed(2)
    : null;

  return (
    <div>
      <DetailHeader title="排名" shopUnread={shopUnread}
        onBack={() => nav.go("profile")}
        onShop={() => nav.go("profile", "shop")} />
      <h1 className="mt-4 text-[34px] font-black leading-tight">排名</h1>
      <p className="mt-1 text-[17px] text-[#c9ccd4]">
        累计显示{data?.season ?? ""}的信息.
      </p>
      {data && (
        <p className="mt-5 flex items-center gap-2 text-[15px] text-[var(--dim)]">
          {fmtBasis(data.asOf)}
          <button type="button" aria-label="排名统计说明" aria-expanded={infoOpen}
            onClick={() => setInfoOpen((v) => !v)}
            className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--dim)]">
            <Info size={17} />
          </button>
        </p>
      )}
      {infoOpen && (
        <p className="mt-2 rounded-2xl bg-[#17191d] p-4 text-[14px] leading-relaxed text-[var(--dim)]">
          {CATEGORY_INFO[category]}
        </p>
      )}

      <div className="mt-4 grid grid-cols-3 border-b border-white/15"
        role="tablist" aria-label="排名分类">
        {(Object.keys(CATEGORY_LABEL) as Category[]).map((c) => (
          <button key={c} type="button" role="tab" aria-selected={category === c}
            aria-label={`${CATEGORY_LABEL[c]} 排名`}
            onClick={() => setCategory(c)}
            className={`relative py-3 text-[18px] font-bold transition-colors ${
              category === c ? "text-white" : "text-[var(--dim)]"
            }`}>
            {CATEGORY_LABEL[c]}
            {category === c && (
              <span aria-hidden="true"
                className="absolute inset-x-3 -bottom-px h-[3px] rounded-full bg-white" />
            )}
          </button>
        ))}
      </div>

      {query.isPending && (
        <p className="py-16 text-center text-[var(--dim)]">加载排名…</p>
      )}
      {query.error && (
        <div className="py-16 text-center">
          <p className="font-bold">排名加载失败</p>
          <button type="button" onClick={() => query.refetch()}
            className="mt-3 rounded-full bg-[var(--accent)] px-5 py-2.5 font-bold text-white">
            重新加载
          </button>
        </div>
      )}

      {data && board && (gravityEmpty ? (
        <p className="py-40 text-center text-[17px] text-[var(--dim)]">
          正在等待新的信息
        </p>
      ) : (
        <>
          {category !== "gravity" && (
            <button type="button"
              aria-label={`选择艺人榜单，当前 ${member ?? "All"}`}
              aria-expanded={sheetOpen}
              onClick={() => { setPicked(member); setSheetOpen(true); }}
              className="mt-4 flex items-center gap-2 rounded-full bg-[#262a31] px-4 py-2 text-[16px] font-semibold ring-1 ring-white/10 active:scale-[0.97] transition-transform">
              {member ?? "All"} <ChevronDown size={18} className="text-[var(--dim)]" />
            </button>
          )}

          <h2 className="mt-6 flex items-center gap-2 text-[20px] font-black">
            我的排名
            <button type="button" aria-label="我的排名说明" aria-expanded={infoOpen}
              onClick={() => setInfoOpen((v) => !v)}
              className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--dim)]">
              <Info size={17} />
            </button>
          </h2>
          <div className="mt-3 overflow-hidden rounded-[26px] bg-[#17191d]">
            <div className="flex items-center gap-4 p-5">
              <UserAvatar nickname={nickname} avatar={avatar} size={56} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[17px] font-semibold">{nickname}</p>
                <p className="mt-2 text-[28px] font-black leading-tight">
                  {rankText(board.rank)} (上位 {pct === null ? "-%" : `${pct}%`})
                </p>
                <p className="mt-1.5 text-[15px] text-[var(--dim)]">
                  {myValueText(category, board.value)}
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 border-t border-white/10">
              <div className="p-5">
                <p className="text-[16px] font-bold">高于我的排名</p>
                <p className="mt-2 text-[19px] font-black text-[#ff2d78]">
                  {board.above ? rankText(board.above.rank) : "第-名"}
                </p>
                <p className="mt-1 text-[15px] text-[var(--dim)]">
                  {board.above ? valueText(category, board.above.value) : "购买-张"}
                </p>
              </div>
              <div className="border-l border-white/10 p-5">
                <p className="text-[16px] font-bold">低于我的排名</p>
                <p className="mt-2 text-[19px] font-black text-[#2d7bff]">
                  {board.below ? rankText(board.below.rank) : "第-名"}
                </p>
                <p className="mt-1 text-[15px] text-[var(--dim)]">
                  {board.below ? valueText(category, board.below.value) : "购买-张"}
                </p>
              </div>
            </div>
          </div>

          <h2 className="mt-8 text-[20px] font-black">TOP 10</h2>
          {board.rows.length > 0 ? (
            <ul className="mt-2">
              {board.rows.map((row) => (
                <li key={`${row.rank}-${row.nickname}`}
                  className={`flex items-center gap-4 rounded-2xl px-2 py-3 ${
                    row.isMe ? "bg-[rgba(124,61,255,0.18)]" : ""
                  }`}>
                  <span className="w-6 shrink-0 text-center text-[17px] font-bold">
                    {row.rank}
                  </span>
                  <UserAvatar nickname={row.nickname} size={52}
                    avatar={row.isMe ? avatar : rowAvatar(row)} />
                  <span className="min-w-0 flex-1 truncate text-[17px] font-semibold">
                    {row.nickname}
                    {row.others > 0 && (
                      <span className="text-[var(--dim)]"> 等 {row.others + 1} 人</span>
                    )}
                  </span>
                  <span className="shrink-0 text-[17px] font-bold">
                    {row.value.toLocaleString()}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-10 text-center text-[15px] text-[var(--dim)]">
              {category === "objekt"
                ? `本赛季还没有购买 ${member ?? ARTIST_LABEL[artist]} Objekt，去 Shop 购买后上榜。`
                : `本赛季还没有完成 ${member ?? ARTIST_LABEL[artist]} Grid，完成 Grid 后上榜。`}
            </p>
          )}
        </>
      ))}

      {sheetOpen && data && (
        <MemberSheet artist={artist} members={data.members} picked={picked}
          onPick={setPicked}
          onApply={() => { setMember(picked); setSheetOpen(false); }}
          onClose={() => setSheetOpen(false)} />
      )}
    </div>
  );
}

/** 徽章全部页：点开看徽章详情 */
export function BadgesPage({ artist, shopUnread }: {
  artist: Artist; shopUnread: number;
}) {
  const nav = useNav();
  const [badgeDetail, setBadgeDetail] = useState<Badge | null>(null);
  const query = useRanking(artist);
  const data = query.data;
  return (
    <div>
      <DetailHeader title="徽章" shopUnread={shopUnread}
        onBack={() => nav.go("profile")}
        onShop={() => nav.go("profile", "shop")} />
      <h1 className="mt-4 text-[34px] font-black leading-tight">徽章</h1>
      <p className="mt-1 text-[16px] text-[var(--dim)]">
        {ARTIST_LABEL[artist]} 共 {data?.badges.length ?? 0} 枚
      </p>
      {query.isPending && (
        <p className="py-16 text-center text-[var(--dim)]">加载徽章…</p>
      )}
      {query.error && (
        <div className="py-16 text-center">
          <p className="font-bold">徽章加载失败</p>
          <button type="button" onClick={() => query.refetch()}
            className="mt-3 rounded-full bg-[var(--accent)] px-5 py-2.5 font-bold text-white">
            重新加载
          </button>
        </div>
      )}
      {data && (data.badges.length > 0 ? (
        <ul className="mt-5 grid grid-cols-2 gap-3">
          {data.badges.map((badge) => (
            <li key={badge.id}>
              <button type="button" aria-label={`查看徽章 ${badge.title}`}
                onClick={() => setBadgeDetail(badge)}
                className="flex w-full flex-col items-center gap-2 rounded-[26px] bg-[#17191d] px-3 py-5 text-center active:scale-[0.98] transition-transform">
                <BadgeIcon badge={badge} size={92} />
                <span className="w-full truncate text-[15px] font-black">
                  {badge.title}
                </span>
                <span className="text-[13px] text-[var(--dim)]">{badge.subtitle}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-5 rounded-[26px] bg-[#17191d] p-5 text-[15px] leading-relaxed text-[var(--dim)]">
          还没有徽章。参加一次 Gravity 得一枚 Gravity 徽章；签售中选参加得
          Offline 徽章；赛季排名前 10 得排名徽章。
        </p>
      ))}
      {badgeDetail && (
        <BadgeDetail badge={badgeDetail} artist={artist}
          onClose={() => setBadgeDetail(null)} />
      )}
    </div>
  );
}
