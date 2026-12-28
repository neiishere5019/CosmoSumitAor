import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Bell, CalendarDays, ChevronDown, ChevronLeft, Coins,
  Infinity as InfinityIcon, Shuffle, Sparkles, Users, X,
} from "lucide-react";
import { api, type ApiResponse } from "./api";
import {
  ARTIST_LABEL, ARTIST_THEME, CardFace, ErrorNote, MemberAvatar, SectionTitle,
  comoText, useInvalidateAll, useNav, type Artist,
} from "./ui";
import { SeasonSheet } from "./Grid";

type DrawResult = ApiResponse<typeof api, "drawPack">;
type ShopData = ApiResponse<typeof api, "shopInfo">;
type AnnualPool = ShopData["annual"]["memberPools"][number];

/** 年度活动混池照 reprint 商店：单成员随机包、USD 4.09/包 */
const REPRINT_PRICE = 4.09;
const reprintName = (member: string) => `Presint 01 SeaSon--${member}`;
const fmtUSD = (n: number) => `USD ${n.toFixed(2)}`;

/** Shop 所有池子的购买数量档位（按 Cosmo 网页版）：先选数量档位，
 * 再点 Purchase N item(s)。无限购买、不扣费，单人 FCO 池
 * 5% Premier 赠予每张独立判定。Premier 与 Unit 都不在 Shop 售卖。 */
const SHOP_QUANTITIES = [1, 4, 8, 15, 25, 40];

/** Shop 分类标签：点哪个只显示哪个，不再全部堆在一页。
 * ByteS 是 tripleS 官方娃娃，只有 tripleS 有这个标签。 */
type ShopTab = "regular" | "annual" | "festival" | "bytes";
const SHOP_TABS: { key: ShopTab; label: string }[] = [
  { key: "regular", label: "常规" },
  { key: "annual", label: "年度混池" },
  { key: "festival", label: "节日" },
  { key: "bytes", label: "ByteS" },
];

/** 数量档位选择：1 / 4 / 8 / 15 / 25 / 40 一排，选中高亮。 */
function QuantityChips({ value, onChange, ariaLabel }: {
  value: number;
  onChange: (quantity: number) => void;
  ariaLabel: string;
}) {
  return (
    <div className="grid grid-cols-6 gap-1.5" role="group" aria-label={ariaLabel}>
      {SHOP_QUANTITIES.map((q) => (
        <button key={q} type="button"
          aria-label={`数量 ${q}`}
          aria-pressed={value === q}
          onClick={() => onChange(q)}
          className={`rounded-full py-2 text-sm font-bold active:scale-[0.98] transition-transform ${
            value === q
              ? "bg-[var(--accent)] text-white"
              : "bg-[var(--surface2)] text-[var(--dim)]"
          }`}>
          {q}
        </button>
      ))}
    </div>
  );
}

/** 成员头像横排：横向滑动，点头像选人（与收集度卡册同一排法）。 */
function MemberRow({ artist, members, selected, onSelect, ariaLabel }: {
  artist: Artist;
  members: string[];
  selected: string | undefined;
  onSelect: (member: string) => void;
  ariaLabel: string;
}) {
  return (
    <div
      className="scrollbar-none -mx-1 flex gap-1 overflow-x-auto px-1"
      role="listbox"
      aria-label={ariaLabel}
    >
      {members.map((member) => {
        const active = member === selected;
        return (
          <button
            key={member}
            type="button"
            role="option"
            aria-selected={active}
            aria-label={`选 ${member}`}
            onClick={() => onSelect(member)}
            className="flex w-[64px] shrink-0 flex-col items-center gap-1 rounded-2xl px-1 py-1 active:scale-[0.97] transition-transform"
          >
            <MemberAvatar
              artist={artist}
              member={member}
              size={48}
              className={
                active
                  ? "ring-[3px] ring-[var(--accent)] ring-offset-2 ring-offset-black"
                  : "opacity-75 ring-1 ring-white/15"
              }
            />
            <span
              className={`w-full truncate text-center text-[11px] leading-tight ${
                active ? "font-bold text-[var(--text)]" : "text-[var(--dim)]"
              }`}
            >
              {member}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function fmtDay(key: string): string {
  const [y = 2026, m = 1, d = 1] = key.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const week = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][date.getUTCDay()];
  return `${m}月${d}日（${week}）`;
}

function classLabel(artist: Artist, cls: string): string {
  if (artist === "idntt") return `${cls} Type Objekt`;
  return `${cls} Class Objekt`;
}

/** 上海时间格式化（年度活动 12.28 00:00 – 1.1 23:00） */
function fmtShanghai(ms: number): string {
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "long", day: "numeric",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(new Date(ms));
}

export function ShopPage({ artist }: { artist: Artist }) {
  const [result, setResult] = useState<DrawResult | null>(null);
  const [error, setError] = useState("");
  const [season, setSeason] = useState<string | undefined>(undefined);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [tab, setTab] = useState<ShopTab>("regular");
  // 常规页：头像排选中的成员 + 选好的数量档位（成员池与全团随机共用数量）
  const [selectedMember, setSelectedMember] = useState<string | null>(null);
  const [regularQty, setRegularQty] = useState(1);
  const [specialQty, setSpecialQty] = useState(1);
  // ByteS 页：盲盒选分队、钥匙扣头像排选成员，各自的数量档位
  const [bytesUnit, setBytesUnit] = useState<string | null>(null);
  const [bytesBlindQty, setBytesBlindQty] = useState(1);
  const [keyringMember, setKeyringMember] = useState<string | null>(null);
  const [keyringQty, setKeyringQty] = useState(1);
  // 年度混池商品详情
  const [reprintMember, setReprintMember] = useState<string | null>(null);
  const [quantity, setQuantity] = useState(1);
  const invalidate = useInvalidateAll();
  const nav = useNav();

  useEffect(() => {
    setSeason(undefined);
    setTab("regular");
    setSelectedMember(null);
    setRegularQty(1);
    setSpecialQty(1);
    setBytesUnit(null);
    setBytesBlindQty(1);
    setKeyringMember(null);
    setKeyringQty(1);
    setReprintMember(null);
    setQuantity(1);
  }, [artist]);

  const shop = useQuery({
    queryKey: ["shop", artist, season],
    queryFn: () => api.shopInfo({ artist, season }),
  });
  const markRead = useMutation({
    mutationFn: () => api.markShopRead({}),
    onSuccess: () => invalidate(),
    onError: () => {},
  });
  const readTried = useRef(false);
  useEffect(() => {
    if (shop.data && shop.data.unread > 0 && !readTried.current) {
      readTried.current = true;
      markRead.mutate();
    }
  }, [shop.data, markRead]);

  const draw = useMutation({
    mutationFn: (args: {
      pool: "regular" | "special" | "member" | "annual" | "bytesBlind" | "bytesKeyring";
      member?: string;
      unit?: "moon" | "sun" | "neptune" | "zenith";
      quantity: number;
    }) => api.drawPack({
      artist, pool: args.pool, member: args.member,
      unit: args.unit,
      quantity: args.quantity,
      season: args.pool === "regular" || args.pool === "member" ? season : undefined,
    }),
    onSuccess: (data) => { setError(""); setResult(data); invalidate(); },
    onError: (e) => setError(e instanceof Error ? e.message : "开包失败"),
  });

  const data = shop.data;
  const reprintPool: AnnualPool | undefined =
    data?.annual.memberPools.find((m) => m.member === reprintMember);
  const liveEvent = data?.events.find((e) => e.artist === artist && e.status === "live");
  const notices = (data?.events ?? []).filter(
    (e) => e.status === "live" || e.announceDate <= new Date().toISOString().slice(0, 10),
  );
  const annualClass = artist === "idntt" ? "Event" : "Double";
  const poolShort = artist === "idntt" ? "BTO" : "FCO";
  const tabs = SHOP_TABS.filter((t) => t.key !== "bytes" || artist === "triples");
  // 常规页只显示所选成员的池子（+ 全团随机）；切赛季后所选成员不在新赛季
  // 池子里时，落到该赛季第一个成员，头像排高亮与购买按钮始终一致。
  const selectedPool = data?.memberPools.find((m) => m.member === selectedMember)
    ?? data?.memberPools[0];
  const blindUnit = data?.bytes.blindUnits.find((u) => u.unit === bytesUnit)
    ?? data?.bytes.blindUnits[0];
  const keyring = data?.bytes.keyring.find((k) => k.member === keyringMember)
    ?? data?.bytes.keyring[0];

  const switchTab = (next: ShopTab) => {
    setTab(next);
    setError("");
    document.getElementById("app-scroll")?.scrollTo({ top: 0 });
  };

  return (
    <div>
      {/* 顶部：标题 + 赛季选择（赛季只影响常规池，可切之前赛季买 FCO/BTO） */}
      <div className="flex items-center justify-between gap-2">
        <h1 className="min-w-0 truncate text-xl font-bold">Shop · {ARTIST_LABEL[artist]}</h1>
        <button type="button" disabled={!data}
          aria-label={`选择 Shop 赛季，当前 ${data?.season ?? "加载中"}，点开可切换之前赛季`}
          onClick={() => setSheetOpen(true)}
          className="flex shrink-0 items-center gap-1 rounded-full bg-[var(--surface)] px-3.5 py-2 font-bold disabled:opacity-50">
          赛季 {data?.season ?? "加载中…"} <ChevronDown size={17} className="text-[var(--dim)]" />
        </button>
      </div>
      {data && data.season !== data.currentSeason && (
        <p className="mt-1 text-[13px] leading-relaxed text-[var(--dim)]">
          常规池已切到之前赛季 {data.season}（当前 Season 是 {data.currentSeason}）
        </p>
      )}

      {/* 分类标签：常规 / 年度混池 / 节日 / ByteS，吸在团体顶栏下方 */}
      <div className="sticky top-[60px] z-30 -mx-4 bg-[rgba(0,0,0,0.94)] px-4 pb-1.5 pt-2 backdrop-blur">
        <div className="grid grid-flow-col auto-cols-fr gap-1 rounded-full bg-[var(--surface)] p-1"
          role="tablist" aria-label="Shop 分类">
          {tabs.map((t) => {
            const active = tab === t.key;
            const badge = t.key === "annual" && data?.annual.live
              ? "售卖中"
              : t.key === "festival" && liveEvent
                ? "今天开放"
                : t.key === "bytes"
                  ? "New"
                  : null;
            return (
              <button key={t.key} type="button" role="tab" aria-selected={active}
                aria-label={`Shop ${t.label}${badge ? `，${badge}` : ""}`}
                onClick={() => switchTab(t.key)}
                className={`relative flex items-center justify-center gap-1 whitespace-nowrap rounded-full px-1 py-2.5 text-sm font-bold active:scale-[0.98] transition-transform ${
                  active ? "bg-[var(--accent)] text-white" : "text-[var(--dim)]"
                }`}>
                {t.label}
                {badge === "New" ? (
                  <span className={`rounded-full px-1.5 py-px text-[9px] font-bold leading-tight ${
                    active ? "bg-white/25 text-white" : "bg-[#ff2d55] text-white"
                  }`}>
                    New
                  </span>
                ) : badge ? (
                  <span aria-hidden="true"
                    className="h-2 w-2 shrink-0 rounded-full bg-[#ff2d55]" />
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      <ErrorNote text={error} />
      {shop.isPending && <p className="py-10 text-center text-[var(--dim)]">加载 Shop…</p>}

      {data && tab === "regular" && (
        <>
          {/* 成员头像横排选人：点谁只显示谁的池子 */}
          {data.memberPools.length > 0 && (
            <MemberRow
              artist={artist}
              members={data.memberPools.map((m) => m.member)}
              selected={selectedPool?.member}
              onSelect={setSelectedMember}
              ariaLabel={`${ARTIST_LABEL[artist]} 成员，点头像选人买 ${data.season} ${poolShort}`}
            />
          )}

          {/* 所选成员池 */}
          {selectedPool && (
            <section
              aria-label={`${selectedPool.member} ${data.season} ${poolShort} 成员池，共 ${selectedPool.poolCount} 张`}
              className="mt-2 flex gap-3 rounded-3xl bg-[var(--surface)] p-3">
              {selectedPool.preview ? (
                <button type="button" aria-label={selectedPool.preview.collectionId}
                  onClick={() => selectedPool.preview && nav.openDetail(selectedPool.preview.slug)}
                  className="w-14 shrink-0">
                  <CardFace card={selectedPool.preview} />
                </button>
              ) : (
                <span className="flex aspect-[55/85] w-14 shrink-0 items-center justify-center rounded-[10px] bg-[var(--surface2)] text-xs">
                  {selectedPool.member}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 font-bold">
                  <MemberAvatar artist={artist} member={selectedPool.member} size={30} />
                  <span className="truncate">{selectedPool.member}</span>
                  <span className="shrink-0 rounded-full bg-[var(--surface2)] px-2 py-0.5 text-[11px] font-semibold text-[var(--dim)]">
                    单人池
                  </span>
                </p>
                <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">
                  {selectedPool.poolCount > 0
                    ? `${data.season} ${poolShort} 单人池 · 共 ${selectedPool.poolCount} 张，只抽 ${selectedPool.member}。`
                    : `${selectedPool.member} 在目录里暂无 ${poolShort} 卡，${data.season} 暂无单人池；他的 Event 卡可在「年度混池」和节日池购买，收集度卡册里也能看到。`}
                </p>
                {selectedPool.giftNo && (
                  <p className="mt-1 text-[13px] leading-relaxed text-[var(--gold)]">
                    每张独立 5% 赠 Premier {selectedPool.giftNo}，买 N 张判定 N 次。
                  </p>
                )}
              </div>
            </section>
          )}

          {/* 全团随机池 */}
          <section
            aria-label={`全团随机池，${data.season} ${classLabel(artist, data.shopClass)}，共 ${data.poolCount} 张`}
            className="mt-3 flex gap-3 rounded-3xl bg-[var(--surface)] p-3">
            {data.preview.length > 0 ? (
              <div className="grid w-14 shrink-0 grid-cols-2 gap-1">
                {data.preview.slice(0, 4).map((card) => (
                  <button key={card.slug} type="button" aria-label={card.collectionId}
                    onClick={() => nav.openDetail(card.slug)} className="text-left">
                    <CardFace card={card} />
                  </button>
                ))}
              </div>
            ) : (
              <span className="flex aspect-[55/85] w-14 shrink-0 items-center justify-center rounded-[10px] bg-[var(--surface2)] text-xs">
                全团
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 font-bold">
                <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-[var(--surface2)]">
                  <Users size={16} className="text-[var(--accent)]" />
                </span>
                <span className="truncate">全团随机</span>
                <span className="shrink-0 rounded-full bg-[var(--surface2)] px-2 py-0.5 text-[11px] font-semibold text-[var(--dim)]">
                  随机池
                </span>
              </p>
              <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">
                {data.season} {poolShort} · 共 {data.poolCount} 张，成员与卡号随机，
                只出所选赛季，不混其他赛季
                {artist === "idntt" ? "与 Event/Special/Motion" : "与 Special/Double/Motion"}。
              </p>
            </div>
          </section>

          <p className="mt-2.5 flex items-center justify-center gap-1 text-center text-xs text-[var(--dim)]">
            <InfinityIcon size={13} className="shrink-0 text-[var(--gold)]" />
            无限购买、不扣费
            {artist === "idntt"
              ? " · Unit 不在 Shop 售卖，只能合成（Spin UTO 除外）"
              : " · Premier 不在 Shop 售卖，Unit 只能合成"}
          </p>

          {/* 数量档位 + Purchase：吸在可见区底部，按钮不用滚就能看到点到 */}
          <div className="sticky bottom-2 z-30 mt-2.5 rounded-3xl border border-[var(--border)] bg-[#101116] p-2.5 shadow-2xl backdrop-blur">
            <div className="flex items-center gap-2">
              <span className="shrink-0 text-sm font-semibold">数量</span>
              <div className="min-w-0 flex-1">
                <QuantityChips value={regularQty} onChange={setRegularQty}
                  ariaLabel="常规池购买数量，1 / 4 / 8 / 15 / 25 / 40" />
              </div>
            </div>
            <div className={`mt-2 grid gap-2 ${selectedPool ? "grid-cols-2" : "grid-cols-1"}`}>
              {selectedPool && (
                <button type="button"
                  disabled={draw.isPending || shop.isFetching || selectedPool.poolCount === 0}
                  aria-label={selectedPool.poolCount === 0
                    ? `${selectedPool.member} 暂无 ${poolShort} 单人池，不能购买`
                    : `Purchase ${regularQty} item(s)，无限购买 ${selectedPool.member} ${data.season} ${poolShort} 单人池`}
                  onClick={() => draw.mutate({
                    pool: "member", member: selectedPool.member, quantity: regularQty,
                  })}
                  className="rounded-full bg-[var(--accent)] px-2 py-2 font-bold leading-tight text-white disabled:opacity-45 active:scale-[0.98] transition-transform">
                  <span className="block whitespace-nowrap text-[13px]">
                    {selectedPool.poolCount === 0
                      ? "暂无单人池"
                      : draw.isPending ? "开包中…" : `Purchase ${regularQty} item(s)`}
                  </span>
                  <span className="block truncate text-[11px] font-semibold text-white/80">
                    {selectedPool.member} 单人池
                  </span>
                </button>
              )}
              <button type="button"
                disabled={draw.isPending || shop.isFetching}
                aria-label={`Purchase ${regularQty} item(s)，无限购买 ${ARTIST_LABEL[artist]} ${data.season} 全团随机池`}
                onClick={() => draw.mutate({ pool: "regular", quantity: regularQty })}
                className="rounded-full bg-[var(--surface2)] px-2 py-2 font-bold leading-tight text-[var(--text)] disabled:opacity-45 active:scale-[0.98] transition-transform">
                <span className="block whitespace-nowrap text-[13px]">
                  {draw.isPending ? "开包中…" : `Purchase ${regularQty} item(s)`}
                </span>
                <span className="flex items-center justify-center gap-1 text-[11px] font-semibold text-[var(--dim)]">
                  <Shuffle size={11} /> 全团随机
                </span>
              </button>
            </div>
          </div>
        </>
      )}

      {data && tab === "annual" && (
        <>
          <SectionTitle>
            <span className="flex items-center gap-1.5">
              <Sparkles size={16} className="text-[var(--gold)]" />
              年度活动 · Presint 01 SeaSon {annualClass}
              {data.annual.live ? (
                <span className="rounded-full bg-[#ff2d55] px-2 py-0.5 text-[11px] font-bold text-white">
                  售卖中
                </span>
              ) : (
                <span className="rounded-full bg-[var(--surface2)] px-2 py-0.5 text-[11px] font-bold text-[var(--dim)]">
                  未开启
                </span>
              )}
            </span>
          </SectionTitle>
          <p className="-mt-1 mb-3 text-sm leading-relaxed text-[var(--dim)]">
            12月28日00:00 – 1月1日23:00（上海时间）售卖：
            {artist === "triples"
              ? "五个01赛季 Double 混池"
              : `所有季节官方售卖过的 ${annualClass}（线上 Z 编号）混池`}
            ，共 {data.annual.poolCount} types，每位成员一包单成员随机包，
            {fmtUSD(REPRINT_PRICE)}/包，带 RS 标记直接进 Collect。
            点商品进详情选数量购买，无限购买、不扣费。
            {data.annual.live
              ? ` 本次至 ${fmtShanghai(data.annual.endsAt)} 结束。`
              : ` 下次开启：${fmtShanghai(data.annual.nextStartsAt)}。`}
          </p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {data.annual.memberPools.map((m) => (
                <button key={m.member} type="button"
                  aria-label={`查看 ${reprintName(m.member)}，${m.poolCount} types，${fmtUSD(REPRINT_PRICE)}${data.annual.live ? "，售卖中" : "，未开启"}`}
                  onClick={() => {
                    setError("");
                    setQuantity(1);
                    setReprintMember(m.member);
                  }}
                  className="rounded-3xl bg-[var(--surface)] p-3 text-left active:scale-[0.99] transition-transform">
                  <span className="relative mx-auto block w-24">
                    {m.preview ? (
                      <CardFace card={m.preview} />
                    ) : (
                      <span className="flex aspect-[55/85] w-24 items-center justify-center rounded-[10px] bg-[var(--surface2)] text-xs">
                        {m.member}
                      </span>
                    )}
                    <span className="absolute left-1 top-1 rounded bg-[var(--accent)] px-1.5 py-0.5 text-[10px] font-bold leading-none text-white shadow">
                      RS
                    </span>
                    {!data.annual.live && (
                      <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                        未开启
                      </span>
                    )}
                  </span>
                  <span className="mt-2.5 flex items-center gap-2 text-sm font-bold leading-snug">
                    <MemberAvatar artist={artist} member={m.member} size={32} />
                    <span className="min-w-0">{reprintName(m.member)}</span>
                  </span>
                  <span className="mt-1 block text-xs text-[var(--dim)]">
                    {m.poolCount} types · {classLabel(artist, annualClass)}
                  </span>
                  <span className="mt-0.5 flex items-baseline justify-between gap-2">
                    <span className="font-bold text-[var(--gold)]">{fmtUSD(REPRINT_PRICE)}</span>
                    <span className="text-[11px] text-[var(--dim)]">12.28 – 1.1</span>
                  </span>
                </button>
              ))}
          </div>
          {data.annual.memberPools.length === 0 && (
            <p className="rounded-2xl bg-[var(--surface)] p-4 text-sm text-[var(--dim)]">
              Presint 01 SeaSon {annualClass} 池子为空，先同步卡目录。
            </p>
          )}
        </>
      )}

      {data && tab === "festival" && (
        <>
          <SectionTitle>
            <span className="flex items-center gap-1.5">
              <Sparkles size={16} className="text-[var(--gold)]" /> 节日特别池（单独成池）
            </span>
          </SectionTitle>
          <div className="rounded-2xl bg-[var(--surface)] p-4">
            {liveEvent ? (
              <>
                <p className="font-semibold">
                  今天限时：{liveEvent.season} {classLabel(artist, liveEvent.class)}
                </p>
                <p className="mt-0.5 text-sm leading-relaxed text-[var(--dim)]">
                  节日池单独成池，今天只售卖该节日推出的 {liveEvent.season} {liveEvent.class} 卡，不与常规 {poolShort} 混池，
                  过了今天关闭。COMO 按 {liveEvent.class} 规则发放。
                  {(liveEvent.class === "Double" || liveEvent.class === "Event") && (
                    <>只包含官方公开在 Cosmo Shop 售卖的线上 Z 编号，其他活动/线下 A 编号不包含。</>
                  )}
                </p>
                <div className="mt-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold">数量</span>
                    <span className="flex items-center gap-1 text-xs text-[var(--dim)]">
                      <InfinityIcon size={13} className="text-[var(--gold)]" />
                      无限购买、不扣费 · 1 / 4 / 8 / 15 / 25 / 40
                    </span>
                  </div>
                  <QuantityChips value={specialQty} onChange={setSpecialQty}
                    ariaLabel="节日特别池购买数量" />
                  <button type="button" disabled={draw.isPending}
                    aria-label={`Purchase ${specialQty} item(s)，无限购买${ARTIST_LABEL[artist]}特别售卖`}
                    onClick={() => draw.mutate({ pool: "special", quantity: specialQty })}
                    className="mt-2.5 w-full rounded-full bg-[var(--accent)] py-3 font-bold text-white disabled:opacity-45 active:scale-[0.99] transition-transform">
                    {draw.isPending ? "开包中，正在缓存卡图…" : `Purchase ${specialQty} item(s)`}
                  </button>
                </div>
              </>
            ) : (
              <p className="text-sm leading-relaxed text-[var(--dim)]">
                今天 {ARTIST_LABEL[artist]} 没有特别售卖。特殊卡只在特别日子限时开放，
                日期看下方活动日历，会提前 3 天发售卖通知。
              </p>
            )}
          </div>

          <SectionTitle>
            <span className="flex items-center gap-1.5">
              <Bell size={16} className="text-[var(--gold)]" /> 售卖通知
              {data.unread > 0 && (
                <span className="rounded-full bg-[#ff2d55] px-1.5 py-px text-[10px] font-bold text-white">
                  {data.unread} 条新通知
                </span>
              )}
            </span>
          </SectionTitle>
          <div className="rounded-2xl bg-[var(--surface)] p-4">
            {notices.length === 0 && (
              <p className="text-sm text-[var(--dim)]">
                近期没有特别售卖通知。特殊卡只在特别日子限时售卖，会提前 3 天在这里发通知；
                年度混池在「年度混池」标签里。
              </p>
            )}
            <ul className="space-y-3">
              {notices.map((e) => (
                <li key={e.id} className="flex items-center gap-3">
                  {e.preview ? (
                    <button type="button" aria-label={e.preview.collectionId}
                      onClick={() => e.preview && nav.openDetail(e.preview.slug)}
                      className="w-11 shrink-0">
                      <CardFace card={e.preview} />
                    </button>
                  ) : (
                    <span className="flex aspect-[55/85] w-11 shrink-0 items-center justify-center rounded-[10px] bg-[var(--surface2)] text-[10px] text-[var(--dim)]">
                      {e.class}
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">
                      {ARTIST_LABEL[e.artist] ?? e.artist} {e.season ?? ""}{" "}
                      {classLabel(e.artist as Artist, e.class)} 特别售卖
                    </p>
                    <p className="text-xs text-[var(--dim)]">
                      {e.status === "live"
                        ? `今天 ${fmtDay(e.date)} 限时开放，特殊池只出 ${e.class}`
                        : `${fmtDay(e.date)} 开放（${e.announceDate} 发布通知）`}
                    </p>
                  </div>
                  {e.status === "live" && (
                    <span className="shrink-0 rounded-full bg-[#ff2d55] px-2 py-0.5 text-[11px] font-bold text-white">
                      售卖中
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>

          <SectionTitle>
            <span className="flex items-center gap-1.5">
              <CalendarDays size={16} className="text-[var(--accent)]" /> 活动日历
            </span>
          </SectionTitle>
          <div className="rounded-2xl bg-[var(--surface)] px-4 py-1">
            {data.events.map((e) => (
              <div key={e.id}
                className="flex items-center gap-3 border-b border-[var(--border)] py-3 last:border-0">
                {e.preview ? (
                  <button type="button" aria-label={e.preview.collectionId}
                    onClick={() => e.preview && nav.openDetail(e.preview.slug)}
                    className="w-9 shrink-0">
                    <CardFace card={e.preview} />
                  </button>
                ) : (
                  <span className="flex aspect-[55/85] w-9 shrink-0 items-center justify-center rounded-[8px] bg-[var(--surface2)] text-[9px] text-[var(--dim)]">
                    {e.class}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {fmtDay(e.date)} · {ARTIST_LABEL[e.artist] ?? e.artist}
                  </p>
                  <p className="truncate text-xs text-[var(--dim)]">
                    {e.season ?? ""} {classLabel(e.artist as Artist, e.class)}
                    {e.preview ? ` · 如 ${e.preview.collectionId}` : ""}
                  </p>
                </div>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                  e.status === "live"
                    ? "bg-[#ff2d55] text-white"
                    : "bg-[var(--surface2)] text-[var(--dim)]"
                }`}>
                  {e.status === "live" ? "今天开放" : "预告"}
                </span>
              </div>
            ))}
            {data.events.length === 0 && (
              <p className="py-4 text-sm text-[var(--dim)]">
                近期没有特别售卖安排。
              </p>
            )}
          </div>
        </>
      )}

      {data && tab === "bytes" && artist === "triples" && (
        <>
          <SectionTitle>
            <span className="flex items-center gap-1.5">
              <Sparkles size={16} className="text-[var(--gold)]" />
              New 卡池 · tripleS 官方娃娃 ByteS
              <span className="rounded-full bg-[#ff2d55] px-2 py-0.5 text-[11px] font-bold text-white">
                New
              </span>
            </span>
          </SectionTitle>
          <p className="-mt-1 mb-3 text-sm leading-relaxed text-[var(--dim)]">
            盲盒按 msnz 分队随机出 Cream02 355A（每位 1/6）；
            钥匙扣按成员选购，给该成员 Cream02 356A，不随机。
            无限购买、直接进 Collect，带 New 标志 24 小时，每张 +2 COMO。
          </p>

          {data.bytes.blindUnits.length > 0 && blindUnit && (
            <>
              <h3 className="mb-2 font-bold">ByteS 盲盒 · Cream02 355A（按 msnz 分队）</h3>
              <div className="grid grid-flow-col auto-cols-fr gap-1.5" role="group"
                aria-label="选择 ByteS 盲盒分队">
                {data.bytes.blindUnits.map((u) => (
                  <button key={u.unit} type="button"
                    aria-label={`选 ${u.label} 分队盲盒`}
                    aria-pressed={blindUnit.unit === u.unit}
                    onClick={() => setBytesUnit(u.unit)}
                    className={`rounded-full px-1 py-2.5 text-sm font-bold active:scale-[0.98] transition-transform ${
                      blindUnit.unit === u.unit
                        ? "bg-[var(--accent)] text-white"
                        : "bg-[var(--surface)] text-[var(--dim)]"
                    }`}>
                    {u.label}
                  </button>
                ))}
              </div>
              <section
                aria-label={`ByteS ${blindUnit.label} 分队盲盒，随机出 ${blindUnit.members.join("、")} 之一的 Cream02 355A`}
                className="mt-3 rounded-3xl bg-[var(--surface)] p-3">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="font-bold">{blindUnit.label} 分队盲盒</p>
                  <span className="shrink-0 text-[11px] text-[var(--dim)]">
                    Cream02 355A · 6 types
                  </span>
                </div>
                <p className="mt-1.5 flex flex-wrap gap-x-2.5 gap-y-1">
                  {blindUnit.members.map((member) => (
                    <span key={member}
                      className="flex items-center gap-1 text-[11px] leading-snug text-[var(--dim)]">
                      <MemberAvatar artist={artist} member={member} size={20} />
                      {member}
                    </span>
                  ))}
                </p>
                <div className="mt-2.5 grid grid-cols-6 gap-1.5">
                  {blindUnit.previews.map((card) => (
                    <button key={card.slug} type="button" aria-label={card.collectionId}
                      onClick={() => nav.openDetail(card.slug)} className="text-left">
                      <CardFace card={card} />
                      <span className="mt-0.5 block truncate text-center text-[9px] text-[var(--dim)]">
                        {card.member}
                      </span>
                    </button>
                  ))}
                </div>
                <div className="mt-3">
                  <QuantityChips value={bytesBlindQty} onChange={setBytesBlindQty}
                    ariaLabel="ByteS 盲盒购买数量" />
                  <button type="button" disabled={draw.isPending}
                    aria-label={`Purchase ${bytesBlindQty} item(s)，无限购买 ByteS ${blindUnit.label} 分队盲盒，随机出该分队成员 Cream02 355A`}
                    onClick={() => draw.mutate({
                      pool: "bytesBlind", quantity: bytesBlindQty,
                      unit: blindUnit.unit as "moon" | "sun" | "neptune" | "zenith",
                    })}
                    className="mt-2.5 w-full rounded-full bg-[var(--accent)] py-3 font-bold text-white disabled:opacity-45 active:scale-[0.99] transition-transform">
                    {draw.isPending ? "开包中…" : `Purchase ${bytesBlindQty} item(s)`}
                  </button>
                </div>
              </section>
            </>
          )}

          {data.bytes.keyring.length > 0 && keyring && (
            <>
              <h3 className="mb-2 mt-5 font-bold">ByteS 钥匙扣 · Cream02 356A（头像选成员）</h3>
              <MemberRow
                artist={artist}
                members={data.bytes.keyring.map((k) => k.member)}
                selected={keyring.member}
                onSelect={setKeyringMember}
                ariaLabel="tripleS 成员，点头像选 ByteS 钥匙扣"
              />
              <section
                aria-label={`${keyring.member} ByteS 钥匙扣，给予 ${keyring.member} 的 Cream02 356A`}
                className="mt-2 flex gap-3 rounded-3xl bg-[var(--surface)] p-3">
                {keyring.preview ? (
                  <button type="button" aria-label={keyring.preview.collectionId}
                    onClick={() => keyring.preview && nav.openDetail(keyring.preview.slug)}
                    className="w-[72px] shrink-0">
                    <CardFace card={keyring.preview} />
                  </button>
                ) : (
                  <span className="flex aspect-[55/85] w-[72px] shrink-0 items-center justify-center rounded-[10px] bg-[var(--surface2)] text-xs">
                    {keyring.member}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 font-bold">
                    <MemberAvatar artist={artist} member={keyring.member} size={30} />
                    <span className="truncate">{keyring.member}</span>
                  </p>
                  <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">
                    ByteS 钥匙扣 · Cream02 356A，买哪位给哪位，不随机。
                  </p>
                  <div className="mt-2.5">
                    <QuantityChips value={keyringQty} onChange={setKeyringQty}
                      ariaLabel="ByteS 钥匙扣购买数量" />
                    <button type="button" disabled={draw.isPending}
                      aria-label={`Purchase ${keyringQty} item(s)，无限购买 ${keyring.member} 的 ByteS 钥匙扣，给予 ${keyring.member} Cream02 356A`}
                      onClick={() => draw.mutate({
                        pool: "bytesKeyring", member: keyring.member, quantity: keyringQty,
                      })}
                      className="mt-2 w-full rounded-full bg-[var(--accent)] py-2.5 font-bold text-white disabled:opacity-45 active:scale-[0.98] transition-transform">
                      {draw.isPending ? "开包中…" : `Purchase ${keyringQty} item(s)`}
                    </button>
                  </div>
                </div>
              </section>
            </>
          )}

          {data.bytes.blindUnits.length === 0 && data.bytes.keyring.length === 0 && (
            <p className="rounded-2xl bg-[var(--surface)] p-4 text-sm text-[var(--dim)]">
              ByteS 卡池为空，先同步卡目录。
            </p>
          )}
        </>
      )}

      {sheetOpen && data?.season && (
        <SeasonSheet artist={artist} seasons={data.seasons} current={data.season}
          onApply={(s) => { setSeason(s); setError(""); }}
          onClose={() => setSheetOpen(false)} />
      )}

      {data && reprintPool && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/85 px-3 pt-[3dvh]"
          role="dialog" aria-modal="true" aria-label={`${reprintName(reprintPool.member)} 商品详情`}>
          <div className="flex max-h-[88dvh] w-full max-w-md flex-col rounded-3xl border border-[var(--border)] bg-[#101116] shadow-2xl sm:max-h-[80dvh]">
            <div className="flex shrink-0 items-center justify-between px-4 pt-4">
              <button type="button" aria-label="返回商品列表"
                onClick={() => setReprintMember(null)}
                className="flex items-center gap-0.5 rounded-full bg-[var(--surface2)] py-1.5 pl-2 pr-3 text-sm font-semibold">
                <ChevronLeft size={17} /> 返回
              </button>
              <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                data.annual.live ? "bg-[#ff2d55] text-white" : "bg-[var(--surface2)] text-[var(--dim)]"
              }`}>
                {data.annual.live ? "售卖中" : "未开启"}
              </span>
              <button type="button" aria-label="关闭商品详情"
                onClick={() => setReprintMember(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--surface2)]">
                <X size={18} />
              </button>
            </div>
            <div className="scrollbar-none min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 pt-3">
              <div className="relative mx-auto w-24">
                {reprintPool.preview ? (
                  <CardFace card={reprintPool.preview} />
                ) : (
                  <span className="flex aspect-[55/85] w-24 items-center justify-center rounded-[10px] bg-[var(--surface2)]">
                    {reprintPool.member}
                  </span>
                )}
                <span className="absolute left-2 top-2 rounded bg-[var(--accent)] px-2 py-1 text-xs font-bold leading-none text-white shadow">
                  RS
                </span>
              </div>
              <h2 className="mt-3 flex items-center justify-center gap-2 text-center text-lg font-bold leading-snug">
                <MemberAvatar artist={artist} member={reprintPool.member} size={36} />
                <span>{reprintName(reprintPool.member)}</span>
              </h2>
              <p className="mt-1 text-center text-sm text-[var(--dim)]">
                {reprintPool.poolCount} types · {classLabel(artist, annualClass)} · {data.annual.season}
              </p>
              <p className="mt-1 text-center text-base font-bold text-[var(--gold)]">
                {fmtUSD(REPRINT_PRICE)}
              </p>

              <div className="sticky bottom-0 -mx-4 mt-3 bg-[#101116] px-4 pb-2 pt-2">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-semibold">数量</span>
                  <span className="text-sm">
                    总价 <span className="font-bold text-[var(--gold)]">
                      {fmtUSD(REPRINT_PRICE * quantity)}
                    </span>
                  </span>
                </div>
                <div className="mt-2">
                  <QuantityChips value={quantity} onChange={setQuantity}
                    ariaLabel="购买数量" />
                </div>
              <button type="button"
                disabled={!data.annual.live || draw.isPending}
                aria-label={data.annual.live
                  ? `Purchase ${quantity} item(s)，${reprintName(reprintPool.member)}，总价 ${fmtUSD(REPRINT_PRICE * quantity)}，模拟器无限购买不扣费`
                  : `${reprintName(reprintPool.member)} 未开启，下次开启 ${fmtShanghai(data.annual.nextStartsAt)}`}
                onClick={() => draw.mutate({
                  pool: "annual",
                  member: reprintPool.member, quantity,
                })}
                className="mt-2.5 w-full rounded-full bg-[var(--accent)] py-3.5 font-bold text-white disabled:bg-[var(--surface2)] disabled:text-[var(--dim)] active:scale-[0.99] transition-transform">
                {draw.isPending
                  ? "购买中，正在缓存卡图…"
                  : data.annual.live
                    ? `Purchase ${quantity} item(s)`
                    : `未开启 · 下次 ${fmtShanghai(data.annual.nextStartsAt)}`}
              </button>
              <p className="mt-2 text-center text-xs text-[var(--dim)]">
                无购物车，直接购买 · 模拟器无限购买、不扣费，价格照商店显示
              </p>
              <ErrorNote text={error} />
              </div>

              <h3 className="mt-5 text-sm font-bold">Purchase Details</h3>
              <dl className="mt-2 space-y-1.5 rounded-2xl bg-[var(--surface)] p-3.5 text-sm">
                <div className="flex justify-between gap-3">
                  <dt className="shrink-0 text-[var(--dim)]">售卖期</dt>
                  <dd className="text-right">
                    每年12月28日00:00 – 次年1月1日23:00（上海时间）
                    <span className="block text-xs text-[var(--dim)]">
                      {data.annual.live
                        ? `本次至 ${fmtShanghai(data.annual.endsAt)} 结束`
                        : `下次开启 ${fmtShanghai(data.annual.nextStartsAt)}`}
                    </span>
                  </dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="shrink-0 text-[var(--dim)]">Contains</dt>
                  <dd className="text-right">1 Objekt / 包（买 {quantity} 包得 {quantity} 张）</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="shrink-0 text-[var(--dim)]">COMO</dt>
                  <dd className="text-right">2 COMO included（每张 {annualClass} +2）</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="shrink-0 text-[var(--dim)]">池子</dt>
                  <dd className="text-right">
                    {artist === "triples"
                      ? "Atom01 / Binary01 / Cream01 / Divine01 / Ever01"
                      : "所有季节官方公开售卖线上 Z 编号"}
                    <span className="block text-xs text-[var(--dim)]">
                      {reprintPool.member} {classLabel(artist, annualClass)} 共 {reprintPool.poolCount} types
                    </span>
                  </dd>
                </div>
              </dl>

              <h3 className="mt-5 text-sm font-bold">Probability Information</h3>
              <div className="mt-2 overflow-hidden rounded-2xl bg-[var(--surface)] text-sm">
                <div className="grid grid-cols-[1fr_auto_auto] gap-3 border-b border-[var(--border)] px-3.5 py-2 text-xs text-[var(--dim)]">
                  <span>赛季</span><span>types</span><span className="w-16 text-right">概率</span>
                </div>
                {reprintPool.seasonBreakdown.map((s) => (
                  <div key={s.season}
                    className="grid grid-cols-[1fr_auto_auto] gap-3 border-b border-[var(--border)] px-3.5 py-2 last:border-0">
                    <span className="font-medium">{s.season} {annualClass}</span>
                    <span>{s.count}</span>
                    <span className="w-16 text-right font-semibold">
                      {reprintPool.poolCount > 0
                        ? `${((s.count / reprintPool.poolCount) * 100).toFixed(2)}%`
                        : "—"}
                    </span>
                  </div>
                ))}
                <p className="px-3.5 py-2 text-xs leading-relaxed text-[var(--dim)]">
                  池内每种等概率，每张约{" "}
                  {reprintPool.poolCount > 0
                    ? `${(100 / reprintPool.poolCount).toFixed(2)}%`
                    : "—"}
                  （1/{reprintPool.poolCount}），赛季概率按该赛季 types 占池子比例计算。
                </p>
              </div>

              <h3 className="mt-5 text-sm font-bold">注意事项</h3>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed text-[var(--dim)]">
                <li>不能选具体卡、编号或赛季，随机出 {reprintPool.member} 池内一张，可能重复。</li>
                <li>买到的卡带 RS/Reprint 标记，直接进入 Collect，不用领取。</li>
                <li>买完留在 Shop，可以继续购买；模拟器无限购买、不扣费。</li>
              </ul>
            </div>
          </div>
        </div>
      )}

      {result && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/85 px-3 pt-[3dvh]" role="dialog" aria-modal="true" aria-label="开包结果">
          <div className="flex max-h-[88dvh] w-full max-w-md flex-col rounded-3xl border border-[var(--border)] bg-[#101116] p-4 shadow-2xl sm:max-h-[90dvh]">
            <h2 className="flex items-center justify-center gap-2 text-center text-lg font-bold">
              <Sparkles className="text-[var(--gold)]" /> {ARTIST_LABEL[artist]} 开包结果
            </h2>
            <p className="mt-1 text-center text-xs leading-relaxed text-[var(--dim)]">
              {result.pool === "annual" && result.member
                ? <>{reprintName(result.member)} · RS/Reprint · {result.season} {classLabel(artist, result.poolClass)}</>
                : result.pool === "bytesBlind"
                ? <>ByteS {result.unit ?? ""} 分队盲盒 · Cream02 355A</>
                : result.pool === "bytesKeyring"
                ? <>{result.member ?? ""} ByteS 钥匙扣 · Cream02 356A</>
                : <>{result.season} {classLabel(artist, result.poolClass)}
                  {result.pool === "special" ? "（特别售卖）"
                    : result.pool === "annual" ? `（年度活动 · ${result.member ?? ""} 单成员混池）`
                    : result.pool === "member" ? `（${result.member ?? ""} 单人池）` : "（常规池）"}</>} ·{" "}
              {result.cards.length + result.gifts.length} 张新卡已直接进入 Collect · 关闭后留在 Shop 继续购买
            </p>
            {result.comoGranted > 0 && (
              <p className="mx-auto mt-2 flex w-fit items-center gap-1.5 rounded-full bg-[rgba(255,194,75,0.15)] px-3.5 py-1 text-sm font-bold text-[var(--gold)]">
                <Coins size={15} /> +{result.comoGranted} {ARTIST_THEME[artist].comoName}
              </p>
            )}
            <div className="scrollbar-none mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain">
              {/* 赠予的 Premier 直接跟在结果卡后面排，不做特别提示 */}
              <div className={`grid gap-2 ${result.cards.length + result.gifts.length === 1 ? "mx-auto w-36 grid-cols-1" : result.cards.length + result.gifts.length > 5 ? "grid-cols-5" : "grid-cols-3"}`}>
                {[...result.cards, ...result.gifts].map((c, i) => (
                  <button key={c.ownedId} type="button" aria-label={c.card.collectionId}
                    onClick={() => nav.openDetail(c.card.slug)}
                    className="reveal-pop text-left" style={{ animationDelay: `${Math.min(i, 24) * 0.05}s` }}>
                    <span className="relative block">
                      <CardFace card={c.card} />
                      {result.pool === "annual" && (
                        <span className="absolute left-1 top-1 rounded bg-[var(--accent)] px-1.5 py-0.5 text-[10px] font-bold leading-none text-white shadow">
                          RS
                        </span>
                      )}
                    </span>
                    <span className="mt-1 block truncate text-[10px] text-white/75">{c.card.collectionId}</span>
                    <span className="block truncate text-[9px] font-semibold text-[var(--gold)]">
                      {c.card.class} · {c.serial} · {comoText(c.card)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-3 shrink-0">
              <button type="button" onClick={() => setResult(null)}
                className="w-full rounded-full bg-[var(--accent)] py-3 font-semibold text-white">
                继续购买
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
