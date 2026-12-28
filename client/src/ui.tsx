import { asset2 as triplesLogo, asset0 as artmsLogo, asset1 as idnttLogo } from "./assets";
import { createContext, useContext, useEffect, useRef, useState, type CSSProperties } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X, RotateCw, Lock, Coins, Sparkles, ChevronLeft } from "lucide-react";
import { api, type ApiResponse } from "./api";
import { memberAvatarUrl } from "./memberAvatars";

export type CardSummary = ApiResponse<typeof api, "recentCards">["recent"][number]["card"];
export type Tab = "profile" | "collect" | "grid" | "play";
export type Sub = "shop" | "spin" | "gravity" | "send" | "inbox" | "history" | "ledger" | "pass" | "fansign" | "ranking" | "badges" | null;
export type Artist = "triples" | "artms" | "idntt";
export const ARTISTS: Artist[] = ["triples", "artms", "idntt"];

/** tripleS 从 Cream02 开始 Grid 才有 Unit Grid，之前赛季没有 */
export function unitGridOpen(artist: string, season: string): boolean {
  if (artist !== "triples") return true;
  const order: Record<string, number> = { atom: 0, binary: 1, cream: 2, divine: 3, ever: 4 };
  const score = (s: string) => {
    const m = s.toLowerCase().match(/^([a-z]+)(\d+)$/);
    return m ? Number(m[2]) * 10 + (order[m[1] ?? ""] ?? 0) : 0;
  };
  return score(season) >= score("Cream02");
}

export interface Nav {
  go: (tab: Tab, sub?: Sub) => void;
  openDetail: (slug: string) => void;
  /** 传送叠摞中选定的具体一张（序列号），去 Play 的传送页 */
  sendCopy: (artist: Artist, ownedId: number) => void;
  /** Spin 叠摞中选定的具体一张（序列号） */
  spinCopy: (artist: Artist, ownedId: number, season: string) => void;
  artist: Artist;
  enterArtist: (artist: Artist) => void;
  goGroups: () => void;
}
export const NavContext = createContext<Nav>({
  go: () => {},
  openDetail: () => {},
  sendCopy: () => {},
  spinCopy: () => {},
  artist: "triples",
  enterArtist: () => {},
  goGroups: () => {},
});

/** 重复卡叠摞分组：同 slug（同团体/赛季/成员/编号/Class）合并，保留首次出现顺序 */
export function groupBySlug<T extends { card: CardSummary }>(
  items: T[],
): { card: CardSummary; items: T[] }[] {
  const map = new Map<string, { card: CardSummary; items: T[] }>();
  for (const item of items) {
    const g = map.get(item.card.slug) ?? { card: item.card, items: [] };
    g.items.push(item);
    map.set(item.card.slug, g);
  }
  return [...map.values()];
}

export interface StackCopy {
  ownedId: number;
  serial: string;
  note?: string;
  disabled?: boolean;
  selected?: boolean;
  actionLabel: string;
}

/** 展开一摞重复卡：逐张序列号，可选具体一张 */
export function StackSheet({ card, copies, title, onPick, onClose, onViewCard }: {
  card: CardSummary;
  copies: StackCopy[];
  title: string;
  onPick: (ownedId: number) => void;
  onClose: () => void;
  onViewCard?: () => void;
}) {
  return (
    <div className="fixed inset-0 z-[90] flex items-start justify-center bg-black/60 px-3 pt-[max(1rem,4dvh)]" role="dialog" aria-modal="true"
      aria-label={`${card.collectionId} 叠摞展开`}>
      <button type="button" aria-label="关闭叠摞展开" className="absolute inset-0" onClick={onClose} />
      <div className="sheet-up relative max-h-[86dvh] w-full max-w-lg overflow-y-auto rounded-3xl bg-[#23272e] p-5 pb-5 shadow-2xl">
        <div className="mx-auto mb-4 h-1.5 w-14 rounded-full bg-white/25" aria-hidden="true" />
        <div className="flex items-center gap-3">
          <div className="w-12 shrink-0"><CardFace card={card} /></div>
          <div className="min-w-0 flex-1">
            <h2 className="truncate font-bold">{card.collectionId}</h2>
            <p className="text-sm text-[var(--dim)]">
              {title} · 共 {copies.length} 张叠在一起，选具体一张序列号
            </p>
          </div>
          {onViewCard && (
            <button type="button" onClick={onViewCard}
              className="shrink-0 rounded-full bg-[var(--surface2)] px-3.5 py-2 text-sm font-semibold">
              看卡面
            </button>
          )}
        </div>
        <ul className="mt-4 space-y-2">
          {copies.map((c) => (
            <li key={c.ownedId}
              className={`flex items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5 ${
                c.selected ? "bg-[rgba(255,194,75,0.16)] ring-1 ring-[var(--gold)]" : "bg-[var(--surface2)]"
              }`}>
              <div className="min-w-0">
                <span className="font-mono text-sm font-semibold">{c.serial}</span>
                {c.note && <span className="block truncate text-xs text-[var(--dim)]">{c.note}</span>}
              </div>
              <button type="button" disabled={c.disabled}
                aria-label={`${c.actionLabel} ${card.collectionId} ${c.serial}`}
                aria-pressed={c.selected}
                onClick={() => onPick(c.ownedId)}
                className={`shrink-0 rounded-full px-4 py-2 text-sm font-semibold disabled:opacity-40 ${
                  c.selected ? "bg-[var(--gold)] text-black" : "bg-[var(--accent)] text-white"
                }`}>
                {c.selected ? "已选 ✓" : c.actionLabel}
              </button>
            </li>
          ))}
        </ul>
        <div className="sticky bottom-0 mt-4 bg-[#23272e] pb-1 pt-2">
          <button type="button" onClick={onClose}
            className="w-full rounded-2xl bg-[var(--surface2)] py-3 font-semibold">
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
export const useNav = () => useContext(NavContext);

/** 内容区是内部滚动容器，换页时滚回顶部 */
export function scrollAppTop() {
  document.getElementById("app-scroll")?.scrollTo(0, 0);
  window.scrollTo(0, 0);
}

/** 每个界面左上角的明显返回按钮（药丸形，带文字） */
export function BackButton({ label = "返回", onClick }: {
  label?: string; onClick: () => void;
}) {
  return (
    <button type="button" onClick={onClick} aria-label={label}
      className="mb-3 inline-flex items-center gap-0.5 rounded-full border border-[var(--border)] bg-[var(--surface2)] py-2 pl-2 pr-3.5 text-[15px] font-semibold text-[var(--text)] active:scale-[0.97] transition-transform">
      <ChevronLeft size={20} /> {label}
    </button>
  );
}

/**
 * 成员头像：Objekt.top 公开艺人接口的成员 profileImageUrl 头像照
 * （见 memberAvatars.ts），全站统一用它，不用卡面裁切冒充。
 * 卡册顶部、Grid 成员排、Shop 成员池、选成员等所有成员头像处共用。
 */
export function MemberAvatar({ artist, member, size = 40, className = "" }: {
  artist: string; member: string; size?: number; className?: string;
}) {
  const url = memberAvatarUrl(artist, member);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  if (url && !failed) {
    return (
      <img src={url} alt={`${member} 头像`} loading="lazy" draggable={false}
        onError={() => setFailed(true)}
        className={`shrink-0 rounded-full object-cover ${className}`}
        style={{ width: size, height: size }} />
    );
  }
  return (
    <span aria-hidden="true"
      className={`flex shrink-0 items-center justify-center rounded-full bg-[var(--surface2)] font-black text-[var(--dim)] ${className}`}
      style={{ width: size, height: size, fontSize: Math.max(10, size * 0.42) }}>
      {member.slice(0, 1)}
    </span>
  );
}

/**
 * 用户头像（按团体独立）：Profile 头部、排名卡、排名详情、TOP 10
 * 共用同一组件与同一份当前团体头像数据——选 Objekt 卡面、裁剪框
 * 缩放/位置、上传图、颜色都同步，换头像后各处立即跟着变。
 */
export interface UserAvatarData {
  avatarColor: string;
  avatarUrl: string | null;
  avatarSlug: string | null;
  avatarCrop: { x: number; y: number; sw: number; sh: number } | null;
}

export function UserAvatar({ nickname, avatar, size = 52 }: {
  nickname: string; avatar: UserAvatarData; size?: number;
}) {
  // 头像地址过期/失效时向服务端要新鲜地址（修复图、正图依次兜底），不拼参数破坏签名
  const [src, setSrc] = useState<string | null>(avatar.avatarUrl);
  const stage = useRef(0);
  useEffect(() => { setSrc(avatar.avatarUrl); stage.current = 0; }, [avatar.avatarUrl]);
  const onImgError = () => {
    const slug = avatar.avatarSlug;
    if (!slug) { setSrc(null); return; }
    // 每一级拿到空地址或请求失败都自动推进下一级，不停在破图上
    const advance = (step: number) => {
      if (step >= 3) { setSrc(null); return; }
      stage.current = step + 1;
      const req = step === 0
        ? api.cardImage({ slug })
        : step === 1
          ? api.cardImage({ slug, repair: true })
          : api.cardImage({ slug, kind: "front" });
      req.then((r) => {
        const url = r.imageUrl ?? r.thumbUrl;
        if (url) { setSrc(null); window.setTimeout(() => setSrc(url), 30); }
        else advance(step + 1);
      }).catch(() => advance(step + 1));
    };
    advance(stage.current);
  };
  if (src && avatar.avatarCrop) {
    // 按保存的裁剪框显示：只定宽度、高度自动，图片等比缩放不拉伸变形
    const c = avatar.avatarCrop;
    return (
      <span className="relative block shrink-0 overflow-hidden rounded-full"
        style={{ width: size, height: size, background: avatar.avatarColor }}>
        <img src={src} alt={`${nickname} 的头像`} onError={onImgError} draggable={false}
          className="absolute max-w-none"
          style={{
            width: `${100 / c.sw}%`,
            height: "auto",
            maxWidth: "none",
            left: `${(-c.x / c.sw) * 100}%`,
            top: `${(-c.y / c.sh) * 100}%`,
          }} />
      </span>
    );
  }
  if (src) {
    return <img src={src} alt={`${nickname} 的头像`} onError={onImgError} draggable={false}
      className="shrink-0 rounded-full object-cover"
      style={{ width: size, height: size, objectPosition: "50% 18%" }} />;
  }
  return (
    <span className="flex shrink-0 items-center justify-center rounded-full font-bold text-white"
      style={{ width: size, height: size, background: avatar.avatarColor, fontSize: size * 0.42 }}
      aria-hidden="true">
      {nickname.slice(0, 1).toUpperCase()}
    </span>
  );
}

export const ARTIST_LABEL: Record<string, string> = {
  triples: "tripleS",
  artms: "ARTMS",
  idntt: "idntt",
};

export const ARTIST_THEME: Record<Artist, {
  accent: string; soft: string; tagline: string; comoName: string;
}> = {
  triples: {
    accent: "#8B3DFF", soft: "rgba(139,61,255,0.16)",
    tagline: "24 位成员的 Dimension 与 Gravity", comoName: "tripleS COMO",
  },
  artms: {
    accent: "#2DD4BF", soft: "rgba(45,212,191,0.14)",
    tagline: "Ourii 的月光与舞台", comoName: "ARTMS COMO",
  },
  idntt: {
    accent: "#FF8A3D", soft: "rgba(255,138,61,0.15)",
    tagline: "unevermet 的新篇章", comoName: "idntt COMO",
  },
};

export function artistStyle(_artist: Artist): CSSProperties {
  // 按 Cosmo 截图：黑底 + 紫色主按钮，三团体统一；团体色只用于标签与边框
  return { "--accent": "#7c3dff" } as CSSProperties;
}

export function fmtTime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fmtDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

export function useInvalidateAll() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries();
}

export function comoText(card: CardSummary): string {
  if (card.comoMonthly > 0) return `每月 +${card.comoMonthly} COMO`;
  if (card.comoOnce > 0) return `铸造 +${card.comoOnce} COMO`;
  return "0 COMO";
}

/** 卡图加载失败自动修复：先换地址重试，再请服务端重新下载缓存，最后才占位 */
function useCardImage(slug: string, initial: string | null) {
  const [src, setSrc] = useState<string | null>(initial);
  const stage = useRef(0);
  useEffect(() => {
    setSrc(initial);
    stage.current = 0;
    if (!initial) {
      let alive = true;
      api.cardImage({ slug })
        .then((r) => { if (alive && r.thumbUrl) setSrc(r.thumbUrl); })
        .catch(() => {});
      return () => { alive = false; };
    }
  }, [slug, initial]);
  const onError = () => {
    // 地址可能已过期：向服务端要新鲜地址，绝不拼 ?retry=/?fixed= 参数（会破坏签名必失败）。
    // 新地址与旧地址相同时先清空再赋值，强制浏览器重新请求。
    const swap = (url: string | null) => {
      if (!url) return false;
      setSrc(null);
      window.setTimeout(() => setSrc(url), 30);
      return true;
    };
    // 每一级拿到空地址或请求失败都自动推进下一级，最后落到占位图
    const advance = (step: number) => {
      if (step >= 3) { setSrc(null); return; }
      stage.current = step + 1;
      const req = step === 0
        ? api.cardImage({ slug })
        : step === 1
          ? api.cardImage({ slug, repair: true })
          : api.cardImage({ slug, kind: "front" });
      req.then((r) => {
        if (!swap(r.imageUrl ?? r.thumbUrl)) advance(step + 1);
      }).catch(() => advance(step + 1));
    };
    advance(stage.current);
  };
  return { src, onError };
}


/** Pass+ 自制团体标志卡：没有专属卡面时发放，卡面为团体标志，
 * 卡边（正面外框）与卡背都是该成员应援色（card.bgColor）。 */
export const isPassPlusLogoCard = (card: { slug: string }) =>
  card.slug.startsWith("passplus-logo-");
const GROUP_LOGOS: Record<string, string> = {
  triples: triplesLogo, artms: artmsLogo, idntt: idnttLogo,
};
export function PassPlusLogoFace({ card, dimmed = false }: {
  card: CardSummary; dimmed?: boolean;
}) {
  const month = card.collectionNo.match(/^P(\d{4})(\d{2})$/);
  const monthLabel = month ? `${month[1]}.${month[2]}` : "";
  return (
    <div className="flex h-full w-full flex-col"
      style={{
        background: card.bgColor, color: card.textColor,
        padding: "6cqw 6cqw 5cqw", containerType: "inline-size",
      }}
      role="img"
      aria-label={`${card.collectionId}，团体标志卡面，卡边为 ${card.member} 应援色`}>
      <div className="min-h-0 flex-1 overflow-hidden bg-black"
        style={{ borderRadius: "4cqw" }}>
        <img src={GROUP_LOGOS[card.artist] ?? triplesLogo}
          alt={`${ARTIST_LABEL[card.artist] ?? card.artist} 团体标志`}
          className={`h-full w-full object-cover ${dimmed ? "opacity-35 grayscale" : ""}`}
          loading="lazy" draggable={false} />
      </div>
      <div className="text-center" style={{ paddingTop: "4.5cqw" }}>
        <div style={{ fontSize: "10cqw", fontWeight: 900, lineHeight: 1.05 }}>
          {card.member}
        </div>
        <div style={{ fontSize: "6.5cqw", fontWeight: 700, lineHeight: 1.25, opacity: 0.85 }}>
          Pass+{monthLabel ? ` · ${monthLabel}` : ""}
        </div>
      </div>
    </div>
  );
}

/** 一张 Objekt 卡面（真实卡图，来自 Objekt.top 公开卡目录并已缓存到应用存储） */
export function CardFace({
  card,
  unclaimed = false,
  dimmed = false,
  placeholder = "卡图加载中…",
}: {
  card: CardSummary;
  unclaimed?: boolean;
  dimmed?: boolean;
  placeholder?: string;
}) {
  const { src, onError } = useCardImage(card.slug, card.thumbUrl);
  return (
    <div
      className={`relative aspect-[55/85] w-full overflow-hidden rounded-[10px] ${
        unclaimed ? "unclaimed-frame" : ""
      }`}
      style={{ background: card.bgColor, containerType: "inline-size" }}
    >
      {isPassPlusLogoCard(card) ? (
        <PassPlusLogoFace card={card} dimmed={dimmed} />
      ) : src ? (
        <img
          src={src}
          alt={card.collectionId}
          className={`h-full w-full object-cover ${dimmed ? "opacity-35 grayscale" : ""}`}
          loading="lazy"
          draggable={false}
          onError={onError}
        />
      ) : (
        <div
          className="flex h-full w-full flex-col items-center justify-center gap-1 p-2 text-center"
          style={{ color: card.textColor }}
        >
          <span className="text-[11px] font-semibold leading-tight">{card.collectionId}</span>
          <span className="text-[10px] opacity-70">{placeholder}</span>
        </div>
      )}
      <span className="absolute bottom-1 left-1 rounded bg-black/55 px-1 py-px text-[9px] font-medium leading-none text-white/90">
        模拟
      </span>
      {!card.transferable && (
        <span className="absolute right-1 top-1 flex items-center gap-0.5 rounded bg-black/55 px-1 py-0.5 text-[9px] leading-none text-white/90">
          <Lock size={9} />不可传送
        </span>
      )}
    </div>
  );
}

export function CardTile({
  card,
  count,
  unclaimed = 0,
  gridLocked = 0,
  zType = 0,
  unitLocked = 0,
  reprint = 0,
  newCount = 0,
  selected,
  selectMode = false,
  compact = false,
  onToggleSelect,
}: {
  card: CardSummary;
  count?: number;
  unclaimed?: number;
  gridLocked?: number;
  zType?: number;
  unitLocked?: number;
  /** 这摞里带 RS/Reprint 标记的张数（Presint 01 SeaSon 包买到的卡） */
  reprint?: number;
  /** 这摞里 24 小时内新购的张数（>0 显示 New 标志，满 24 小时自动消失） */
  newCount?: number;
  selected?: boolean;
  selectMode?: boolean;
  /** Collect 一行 7 张的小卡：只留卡面与 ×N 等小角标，不显示卡名行 */
  compact?: boolean;
  onToggleSelect?: () => void;
}) {
  const nav = useNav();
  const stacked = (count ?? 1) > 1;
  return (
    <button
      type="button"
      aria-label={`${stacked ? `${card.collectionId}，共 ${count} 张叠在一起` : card.collectionId}${newCount > 0 ? `，其中 ${newCount} 张是 24 小时内新购的 New` : ""}`}
      aria-pressed={selectMode ? Boolean(selected) : undefined}
      onClick={() => (selectMode ? onToggleSelect?.() : nav.openDetail(card.slug))}
      className="relative block w-full text-left active:scale-[0.98] transition-transform"
    >
      <div className={`relative ${selected ? "rounded-[10px] ring-2 ring-[var(--gold)] ring-offset-2 ring-offset-[var(--bg)]" : ""}`}>
        {stacked && (
          <>
            <span aria-hidden="true"
              className={`absolute inset-0 rounded-[10px] bg-[var(--surface2)] ring-1 ring-white/15 ${
                compact ? "translate-x-[3px] translate-y-[3px] rotate-[2deg]" : "translate-x-[5px] translate-y-[5px] rotate-[2.5deg]"
              }`} />
            <span aria-hidden="true"
              className={`absolute inset-0 rounded-[10px] bg-[var(--surface)] ring-1 ring-white/20 ${
                compact ? "translate-x-[1.5px] translate-y-[1.5px] rotate-[1deg]" : "translate-x-[2.5px] translate-y-[2.5px] rotate-[1.2deg]"
              }`} />
          </>
        )}
        <div className="relative">
          <CardFace card={card} unclaimed={unclaimed > 0} />
        </div>
      </div>
      {count !== undefined && count > 1 && (
        <span className={`absolute -right-1 -top-1 rounded-full bg-[var(--gold)] font-bold leading-none text-black ${
          compact ? "px-1 py-0.5 text-[9px]" : "px-1.5 py-0.5 text-[10px]"
        }`}>
          ×{count}
        </span>
      )}
      {unclaimed > 0 && (
        <span className={`absolute -left-1 -top-1 rounded-full bg-[var(--accent)] font-bold leading-none text-white ${
          compact ? "px-1 py-0.5 text-[8px]" : "px-1.5 py-0.5 text-[10px]"
        }`}>
          {compact ? "未领" : `未领取${unclaimed > 1 ? ` ×${unclaimed}` : ""}`}
        </span>
      )}
      {gridLocked > 0 && unclaimed === 0 && (
        <span className={`absolute -left-1 -top-1 flex items-center gap-0.5 rounded-full bg-black/70 font-bold leading-none text-white ${
          compact ? "px-1 py-0.5 text-[8px]" : "px-1.5 py-0.5 text-[10px]"
        }`}>
          <Lock size={9} />{compact ? "" : unitLocked > 0 ? "已用于 Unit Grid" : "Grid 锁定"}{!compact && gridLocked > 1 ? ` ×${gridLocked}` : ""}
        </span>
      )}
      {zType > 0 && unclaimed === 0 && gridLocked === 0 && (
        <span className={`absolute -left-1 -top-1 rounded-full bg-[rgba(124,61,255,0.85)] font-bold leading-none text-white ${
          compact ? "px-1 py-0.5 text-[8px]" : "px-1.5 py-0.5 text-[10px]"
        }`}>
          {compact ? "Z" : `Z-Type${zType > 1 ? ` ×${zType}` : ""}`}
        </span>
      )}
      {reprint > 0 && (
        <span aria-label={`RS Reprint 标记 ${reprint} 张`}
          className={`absolute bottom-1 left-1 rounded bg-[var(--accent)] font-bold leading-none text-white shadow ${
            compact ? "px-1 py-0.5 text-[8px]" : "px-1.5 py-0.5 text-[10px]"
          }`}>
          RS{!compact && reprint > 1 ? ` ×${reprint}` : ""}
        </span>
      )}
      {newCount > 0 && (
        <span aria-hidden="true"
          className={`absolute bottom-1 rounded bg-[#ff2d55] font-black leading-none text-white shadow ${
            selectMode ? "right-9" : "right-1"
          } ${compact ? "px-1 py-0.5 text-[8px]" : "px-1.5 py-0.5 text-[10px]"}`}>
          New
        </span>
      )}
      {selectMode && (
        <span
          className={`absolute bottom-1.5 right-1.5 flex h-6 w-6 items-center justify-center rounded-full border-2 text-xs font-bold ${
            selected
              ? "border-[var(--gold)] bg-[var(--gold)] text-black"
              : "border-white/70 bg-black/45 text-transparent"
          }`}
        >
          ✓
        </span>
      )}
      {!compact && (
        <span className="mt-1 block truncate text-[11px] leading-tight text-[var(--dim)]">
          {card.collectionId}
        </span>
      )}
    </button>
  );
}

export function SectionTitle({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="mb-2.5 mt-6 flex items-center justify-between">
      <h2 className="text-[15px] font-semibold">{children}</h2>
      {right}
    </div>
  );
}

export function ErrorNote({ text }: { text: string }) {
  if (!text) return null;
  return (
    <p role="alert" className="mt-2 rounded-lg bg-[rgba(255,90,90,0.12)] px-3 py-2 text-sm text-[var(--red)]">
      {text}
    </p>
  );
}

/** COMO 规则说明（官方 Class 规则 + 来源） */
export function ComoRules({ artist }: { artist: Artist }) {
  const rows: [string, string][] = [
    ["Welcome", "铸造时 +1"],
    ["First / Basic", "铸造时 +1"],
    ["Double", "铸造时 +2"],
    ["Event", "铸造时 +2"],
    ["Motion", "铸造时 +3"],
    ["Unit", "铸造时 +4"],
    ["Zero", "0"],
    ["Special", "每月 +1（铸造当天起，每月同日）"],
    ["Premier", "每月 +2（铸造当天起，每月同日）"],
  ];
  return (
    <div className="rounded-2xl bg-[var(--surface)] p-4 text-sm leading-relaxed">
      <p className="flex items-center gap-1.5 font-semibold">
        <Coins size={16} className="text-[var(--gold)]" />
        {ARTIST_THEME[artist].comoName} 规则
      </p>
      <p className="mt-1 text-[var(--dim)]">
        COMO 按团体分别计算、互不通用，只用于 {ARTIST_LABEL[artist]} 的 Gravity，
        1 COMO = 1 票。Shop 可无限购买、不扣 Points，Spin 不需要票数，也不花 COMO。无初始 COMO，
        关注团体领取 Welcome Objekt 得 +1，之后靠新铸造 Objekt 按 Class 获得。
      </p>
      <ul className="mt-3 space-y-1">
        {rows.map(([cls, rule]) => (
          <li key={cls} className="flex items-center justify-between gap-3">
            <span>{cls} Class</span>
            <span className="text-right font-medium text-[var(--gold)]">{rule}</span>
          </li>
        ))}
      </ul>
      <ul className="mt-3 list-disc space-y-1 pl-5 text-[var(--dim)]">
        <li>已铸造卡传送后，接收者不重复获得一次性 COMO；发送者已获得的保留。Special / Premier 之后每月的 COMO 跟随当前持有者。</li>
        <li>Grid 本身不额外发 COMO；奖励 Special 每月 +1，参与 Grid 的 First / Basic 卡变为不可传送（也不可 Spin）。</li>
        <li>Spin 成功的新卡按其 Class 发放；碎掉的卡停止未来每月发放。</li>
      </ul>
      <p className="mt-3 text-xs leading-relaxed text-[var(--dim)]">
        规则来源：Cosmo 官方应用说明（每个团体有各自的 Como）与公开 Class / COMO
        规则整理；idntt 的 Basic / Event 按公开资料映射为 +1 / +2。
        <br />
        <a className="text-[var(--accent)] underline" target="_blank" rel="noreferrer"
          href="https://play.google.com/store/apps/details?id=com.modhaus.cosmo&pcampaignid=web_share">
          Cosmo: the Gate 官方应用页
        </a>
        {" · "}
        <a className="text-[var(--accent)] underline" target="_blank" rel="noreferrer"
          href="https://triples.miraheze.org/wiki/Objekt">
          Objekt Class / COMO 规则整理
        </a>
        {" · "}
        <a className="text-[var(--accent)] underline" target="_blank" rel="noreferrer"
          href="https://kprofiles.com/idntt-objekts-information-and-facts/">
          idntt Objekt Type / COMO 资料
        </a>
      </p>
    </div>
  );
}

/** Welcome Objekt 领取揭晓 */
export function WelcomeReveal({
  artist, member, card, serial, comoGranted, onDone,
}: {
  artist: Artist;
  member: string;
  card: CardSummary;
  serial: string | null;
  comoGranted: number;
  onDone: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/85 px-5 pb-10 pt-[max(1rem,4dvh)]" role="dialog" aria-modal="true" aria-label="Welcome Objekt 领取揭晓">
      <div className="mx-auto max-w-md text-center">
        <h2 className="flex items-center justify-center gap-2 text-xl font-bold">
          <Sparkles className="text-[var(--gold)]" />
          {ARTIST_LABEL[artist]} Welcome Objekt
        </h2>
        <p className="mt-2 flex items-center justify-center gap-2 text-sm text-[var(--dim)]">
          <MemberAvatar artist={artist} member={member} size={32} />
          <span className="text-left">
            已关注 {ARTIST_LABEL[artist]} · {member} 的 {card.class} Objekt
          </span>
        </p>
        <div className="reveal-pop mx-auto mt-6 w-52">
          <CardFace card={card} />
        </div>
        <p className="mt-3 font-semibold">{card.collectionId}</p>
        <p className="mt-0.5 text-sm text-[var(--dim)]">
          {card.season} · {card.class} {artist === "idntt" ? "Type" : "Class"} · {card.class === "Welcome" ? "不可传送" : "可传送"}
          {serial ? ` · ${serial}` : ""}
        </p>
        <p className="mx-auto mt-4 flex w-fit items-center gap-1.5 rounded-full bg-[rgba(255,194,75,0.15)] px-4 py-2 font-bold text-[var(--gold)]">
          <Coins size={16} /> +{comoGranted} {ARTIST_THEME[artist].comoName}
        </p>
        <div className="sticky bottom-3 z-30 mt-6 rounded-[28px] bg-[rgba(0,0,0,0.88)] p-1.5 shadow-2xl backdrop-blur">
          <button type="button" onClick={onDone}
            className="w-full rounded-full bg-[var(--accent)] py-3.5 font-bold text-white">
            进入 {ARTIST_LABEL[artist]} 页面
          </button>
        </div>
      </div>
    </div>
  );
}

/** 详情大图：加载失败自动重试一次，再换备用图地址；彻底失败时回调 onFail */
function RetryImg({ src, fallback, alt, onFail }: {
  src: string; fallback?: string; alt: string; onFail?: () => void;
}) {
  const [cur, setCur] = useState(src);
  const stage = useRef(0);
  useEffect(() => { setCur(src); stage.current = 0; }, [src]);
  return (
    <img src={cur} alt={alt} className="h-full w-full object-cover" draggable={false}
      onError={() => {
        // 不拼参数（破坏签名）：先换备用图，再清空重设原地址强制重新请求
        if (stage.current === 0 && fallback && fallback !== src) {
          stage.current = 1;
          setCur(fallback);
        } else if (stage.current <= 1) {
          stage.current = 2;
          setCur("");
          window.setTimeout(() => setCur(src), 30);
        } else {
          onFail?.();
        }
      }} />
  );
}

function hexLuminance(hex: string): number {
  const m = hex.replace("#", "").match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return 0.5;
  const [r = 0, g = 0, b = 0] = [m[1], m[2], m[3]].map((v) => parseInt(v ?? "0", 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * 自制卡背：源站未提供卡背的卡，按同团体/同赛季/同 Class 已有卡背的样式
 * 模仿制作——白边框、底色与卡边颜色、字颜色都用本卡目录的 bgColor/textColor
 * （与同系列已有卡背一致；Special/Unit 的浅色底按原卡背做全息渐变），
 * NAME/CLASS（idntt 为 TYPE）/SEASON 排版、右侧竖排成员名与团体名、
 * 白框里的编号与序列号都照原卡背位置。签名借同成员已有卡背的签名区裁切
 * （服务端 backSignatures），底色不同时用混合模式+边缘羽化融入本卡底色。
 */
export function ImitatedBack({ card, serial, copyCount, signatures }: {
  card: CardSummary;
  serial: string | null;
  copyCount: number;
  signatures: { url: string; bgColor: string }[];
}) {
  const seasonMatch = card.season.match(/^([A-Za-z]+)(\d+)$/);
  const seasonName = seasonMatch?.[1] ?? card.season;
  const seasonNo = seasonMatch?.[2] ?? "";
  const member = card.member.replace(/ x /g, " X ");
  const isHolo = (card.class === "Special" || card.class === "Unit")
    && hexLuminance(card.bgColor) > 0.8;
  const fieldBg = isHolo
    ? "linear-gradient(135deg,#f7f7fa 0%,#dfe9f5 24%,#f3e2ee 44%,#e0f0e4 64%,#fdf3d8 84%,#eef0f4 100%)"
    : card.bgColor;
  const valueSize = member.length > 11 ? "8cqw" : "10.5cqw";
  const sigStyle = (sig: { url: string; bgColor: string }, stacked: boolean): CSSProperties => {
    const sameBg = sig.bgColor.toLowerCase() === card.bgColor.toLowerCase();
    return {
      backgroundImage: `url(${sig.url})`,
      backgroundRepeat: "no-repeat",
      // 裁同成员卡背的签名区（约 x 6%–46%、y 60%–77%）
      backgroundSize: stacked ? "200% auto" : "250% auto",
      backgroundPosition: stacked ? "8% 72%" : "10% 73%",
      mixBlendMode: sameBg ? "normal"
        : hexLuminance(sig.bgColor) > 0.55 ? "multiply" : "screen",
      maskImage: "radial-gradient(ellipse 92% 92% at 50% 50%, black 58%, transparent 82%)",
      WebkitMaskImage: "radial-gradient(ellipse 92% 92% at 50% 50%, black 58%, transparent 82%)",
    };
  };
  const row = (label: string, value: React.ReactNode, size = "10.5cqw") => (
    <div style={{ marginTop: "5.5cqw" }}>
      <div style={{ fontSize: "2.7cqw", letterSpacing: "0.14em", fontWeight: 600 }}>{label}</div>
      <div style={{
        fontSize: size, lineHeight: 1.08, fontWeight: 800, letterSpacing: "-0.01em",
        borderBottom: "0.45cqw solid currentColor", paddingBottom: "1.6cqw",
        whiteSpace: "nowrap", overflow: "hidden",
      }}>{value}</div>
    </div>
  );
  const isLogo = isPassPlusLogoCard(card);
  return (
    <div className="h-full w-full"
      style={{
        // 自制团体标志卡：卡背整面都是该成员应援色（外框不留白边）
        background: isLogo ? card.bgColor : "#ffffff",
        padding: "4%", containerType: "inline-size", textAlign: "left",
      }}
      role="img" aria-label={isLogo
        ? `${card.collectionId} 背面，整面为 ${card.member} 应援色`
        : `${card.collectionId} 背面（按同系列卡背样式自制）`}>
      <div className="relative h-full w-full overflow-hidden"
        style={{
          background: fieldBg, color: card.textColor, borderRadius: "4.5cqw",
          ...(isLogo ? { boxShadow: `inset 0 0 0 0.5cqw ${card.textColor}55` } : {}),
        }}>
        {/* 右侧竖排成员名（上）与团体名（下），照原卡背 */}
        <div style={{
          position: "absolute", right: "2.2cqw", top: "5cqw", writingMode: "vertical-rl",
          fontSize: "4.4cqw", fontWeight: 700, letterSpacing: "0.04em",
        }}>{member}</div>
        <div style={{
          position: "absolute", right: "2.2cqw", bottom: "5cqw", writingMode: "vertical-rl",
          transform: "rotate(180deg)", fontSize: "4.4cqw", fontWeight: 800, fontStyle: "italic",
        }}>{ARTIST_LABEL[card.artist] ?? card.artist}</div>

        <div style={{ position: "absolute", left: "6.5cqw", top: "5.5cqw", width: "76cqw" }}>
          <div style={{ fontSize: "6.2cqw", fontWeight: 900, fontStyle: "italic", letterSpacing: "-0.02em", lineHeight: 1 }}>
            {ARTIST_LABEL[card.artist] ?? card.artist}
          </div>
          <div style={{ marginTop: "4.5cqw" }}>
            {row(card.class === "Unit" ? "UNIT" : "NAME", member, valueSize)}
            {row(card.artist === "idntt" ? "TYPE" : "CLASS", card.class)}
            {row("SEASON", (
              <>
                {seasonName}
                {seasonNo && (
                  <span style={{
                    color: "transparent", marginLeft: "0.6cqw",
                    WebkitTextStroke: `0.35cqw ${card.textColor}`, opacity: 0.55,
                  }}>{seasonNo}</span>
                )}
              </>
            ))}
          </div>
          {/* 签名区 + 白框（编号/序列号） */}
          <div className="flex items-stretch" style={{ marginTop: "7cqw", height: "23cqw", gap: "3cqw" }}>
            <div className="relative min-w-0 flex-1">
              {signatures.length === 1 && signatures[0] && (
                <div className="absolute inset-0" style={sigStyle(signatures[0], false)} />
              )}
              {signatures.length > 1 && (
                <div className="absolute inset-0 flex flex-col">
                  {signatures.slice(0, 2).map((sig, i) => (
                    <div key={i} className="relative min-h-0 flex-1" style={sigStyle(sig, true)} />
                  ))}
                </div>
              )}
            </div>
            <div className="flex shrink-0 flex-col items-center justify-center bg-white text-center"
              style={{ width: "30cqw", color: "#333" }}>
              <span style={{ fontSize: "5.2cqw", fontWeight: 800, lineHeight: 1.1 }}>{card.collectionNo}</span>
              <span className="font-mono" style={{ fontSize: "3.6cqw", lineHeight: 1.3 }}>
                {serial ?? "#-----"}
              </span>
              {copyCount > 1 && (
                <span style={{ fontSize: "3cqw", opacity: 0.65 }}>共 {copyCount} 张</span>
              )}
            </div>
          </div>
        </div>

        <div style={{
          position: "absolute", left: "6.5cqw", bottom: "5.5cqw",
          fontSize: "2.3cqw", opacity: 0.85, whiteSpace: "nowrap",
        }}>
          {isLogo ? "Pass+ 自制团体标志卡 · 模拟" : "℗&© MODHAUS. All Rights Reserved."}
        </div>
      </div>
    </div>
  );
}

/** 卡详情：正反面翻转、序列号、领取、COMO 与下次发放日 */
export function CardDetailModal({ slug, onClose }: { slug: string; onClose: () => void }) {
  const nav = useNav();
  const [flipped, setFlipped] = useState(false);
  const [backFailed, setBackFailed] = useState(false);
  useEffect(() => { setBackFailed(false); setFlipped(false); }, [slug]);
  const [error, setError] = useState("");
  const invalidate = useInvalidateAll();
  const detail = useQuery({
    queryKey: ["cardDetail", slug],
    queryFn: () => api.cardDetail({ slug }),
  });
  const receive = useMutation({
    mutationFn: (ownedId: number) => api.receiveOne({ ownedId }),
    onSuccess: () => { setError(""); invalidate(); },
    onError: (e) => setError(e instanceof Error ? e.message : "领取失败"),
  });
  const d = detail.data;
  const hasNew = (d?.copies ?? []).some((c) => c.isNew);
  const refetchDetail = detail.refetch;
  // New 标志满 24 小时自动消失：详情开着时每分钟刷新一次
  useEffect(() => {
    if (!hasNew) return;
    const t = window.setInterval(() => { void refetchDetail(); }, 60_000);
    return () => window.clearInterval(t);
  }, [hasNew, refetchDetail]);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 px-3 pt-[max(1rem,3dvh)]" role="dialog" aria-modal="true" aria-label="卡片详情">
      <div className="sheet-up max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-3xl bg-[var(--surface)] p-5 pb-6 shadow-2xl">
        <div className="sticky -top-5 z-20 -mx-5 mb-3 flex items-start gap-2 bg-[var(--surface)] px-5 pb-2 pt-5">
          <button type="button" aria-label="返回上一页" onClick={onClose}
            className="flex shrink-0 items-center gap-0.5 rounded-full border border-[var(--border)] bg-[var(--surface2)] py-2 pl-2 pr-3 text-sm font-semibold active:scale-[0.97] transition-transform">
            <ChevronLeft size={18} /> 返回
          </button>
          <div className="min-w-0 flex-1">
            <h3 className="text-lg font-bold leading-tight">{d?.card.collectionId ?? "加载中…"}</h3>
            {d && (
              <p className="mt-1 flex items-center gap-1.5 text-sm text-[var(--dim)]">
                {memberAvatarUrl(d.card.artist, d.card.member) && (
                  <MemberAvatar artist={d.card.artist} member={d.card.member} size={22} />
                )}
                <span>
                  {ARTIST_LABEL[d.card.artist] ?? d.card.artist} · {d.card.member} · {d.card.season} · {d.card.class} Class
                </span>
              </p>
            )}
          </div>
          <button type="button" aria-label="关闭详情" onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--surface2)]">
            <X size={18} />
          </button>
        </div>

        {detail.isPending && <p className="py-16 text-center text-[var(--dim)]">正在缓存正反面卡图…</p>}
        {detail.error && <ErrorNote text="卡详情加载失败，关掉重试一次。" />}
        {d && (
          <>
            <button
              type="button"
              aria-label={flipped ? "翻回正面" : "翻到背面"}
              onClick={() => setFlipped((f) => !f)}
              className="flip-scene mx-auto block w-[min(72vw,300px)]"
            >
              <div className={`flip-inner aspect-[55/85] ${flipped ? "flipped" : ""}`}>
                <div className="flip-face" style={{ background: d.card.bgColor, containerType: "inline-size" }}>
                  {isPassPlusLogoCard(d.card) ? (
                    <PassPlusLogoFace card={d.card} />
                  ) : d.frontUrl || d.card.thumbUrl ? (
                    <RetryImg src={d.frontUrl ?? d.card.thumbUrl ?? ""}
                      fallback={d.card.thumbUrl ?? undefined}
                      alt={`${d.card.collectionId} 正面`} />
                  ) : (
                    <div className="flex h-full items-center justify-center text-sm" style={{ color: d.card.textColor }}>
                      卡图缓存失败
                    </div>
                  )}
                  {d.copies.some((c) => c.source.startsWith("Presint 01 SeaSon--")) && (
                    <span className="absolute left-2 top-2 rounded bg-[var(--accent)] px-2 py-1 text-xs font-bold leading-none text-white shadow">
                      RS
                    </span>
                  )}
                  {hasNew && (
                    <span className="absolute right-2 top-2 rounded bg-[#ff2d55] px-2 py-1 text-xs font-black leading-none text-white shadow">
                      New
                    </span>
                  )}
                  <span className="absolute bottom-2 left-2 rounded bg-black/55 px-1.5 py-0.5 text-[10px] text-white/90">模拟</span>
                </div>
                <div className="flip-face flip-back" style={{ background: d.card.bgColor }}>
                  {hasNew && (
                    <span className="absolute right-2 top-2 z-10 rounded bg-[#ff2d55] px-2 py-1 text-xs font-black leading-none text-white shadow">
                      New
                    </span>
                  )}
                  {d.backUrl && !backFailed ? (
                    <RetryImg src={d.backUrl} alt={`${d.card.collectionId} 背面`}
                      onFail={() => setBackFailed(true)} />
                  ) : (
                    /* 源站没给卡背（或卡背图加载失败）：按同系列已有卡背样式自制 */
                    <ImitatedBack card={d.card}
                      serial={d.copies[0]?.serial ?? null}
                      copyCount={d.copies.length}
                      signatures={d.backSignatures} />
                  )}
                  <span className="absolute bottom-2 left-2 rounded bg-black/55 px-1.5 py-0.5 text-[10px] text-white/90">模拟</span>
                </div>
              </div>
            </button>
            <p className="mt-2 flex items-center justify-center gap-1 text-xs text-[var(--dim)]">
              <RotateCw size={12} /> 点卡片翻转{flipped ? "（背面）" : "（正面）"}
            </p>

            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <div><dt className="text-[var(--dim)]">卡号</dt><dd className="font-mono">{d.card.collectionNo}</dd></div>
              <div><dt className="text-[var(--dim)]">可传送</dt><dd>{d.card.transferable ? "可以" : "不可以"}</dd></div>
              <div>
                <dt className="text-[var(--dim)]">拥有</dt>
                <dd>{d.copies.length} 张{d.copies.length > 1 ? "（叠成一摞，下方逐张序列号）" : ""}</dd>
              </div>
              <div>
                <dt className="text-[var(--dim)]">COMO</dt>
                <dd className="font-medium text-[var(--gold)]">{comoText(d.card)}</dd>
              </div>
              <div>
                <dt className="text-[var(--dim)]">卡面来源</dt>
                <dd>{isPassPlusLogoCard(d.card)
                  ? "自制团体标志卡（无 Pass+ 专属卡面时发放，卡边与卡背为成员应援色）"
                  : d.backUrl && !backFailed
                    ? "Objekt.top 公开卡目录"
                    : "正面 Objekt.top · 背面按同系列卡背自制"}</dd>
              </div>
            </dl>

            {d.copies.length > 0 && ["First", "Basic", "Special"].includes(d.card.class) && (
              <button type="button"
                aria-label={`去 ${ARTIST_LABEL[d.card.artist] ?? d.card.artist} Grid 使用 ${d.card.collectionId}`}
                onClick={() => { onClose(); nav.enterArtist(d.card.artist as Artist); nav.go("grid"); }}
                className="mt-4 w-full rounded-full bg-[var(--surface2)] py-2.5 text-sm font-semibold">
                {d.card.class === "Special" && unitGridOpen(d.card.artist, d.card.season)
                  ? "去 Unit Grid 用这摞 Special 合成（可逐张选序列号）"
                  : d.card.class === "Special"
                    ? `去 Grid 查看（${d.card.season} 赛季没有 Unit Grid）`
                    : "去 Grid 用这摞卡集齐（可逐张选序列号）"}
              </button>
            )}
            {d.copies.length > 0 && (
              <div className="mt-4">
                <h4 className="mb-2 text-sm font-semibold">我的序列号（共 {d.copies.length} 张）</h4>
                <ul className="space-y-2">
                  {d.copies.map((c) => (
                    <li key={c.ownedId} className="flex items-center justify-between gap-2 rounded-xl bg-[var(--surface2)] px-3 py-2 text-sm">
                      <div className="min-w-0">
                        <span className="font-mono text-[13px]">{c.serial}</span>
                        {c.isNew && (
                          <span className="ml-1.5 rounded bg-[#ff2d55] px-1.5 py-0.5 align-middle text-[10px] font-black leading-none text-white">
                            New
                          </span>
                        )}
                        <span className="block truncate text-xs text-[var(--dim)]">
                          {c.source} · {fmtTime(c.obtainedAt)}
                          {c.zType === 1 && !c.gridLocked ? " · Z-Type（Grid Special，可传送）" : ""}
                          {c.gridLocked
                            ? c.zType === 1
                              ? " · 已用于 Unit Grid，锁定不能传送"
                              : " · Grid 锁定不可传送"
                            : ""}
                          {c.nextComoAt ? ` · 下次 COMO ${fmtDate(c.nextComoAt)}` : ""}
                        </span>
                      </div>
                      {c.claimed ? (
                        <span className="flex shrink-0 flex-col items-end gap-1.5">
                          <span className="text-xs text-[var(--green)]">已领取</span>
                          {d.card.transferable && !c.gridLocked && (
                            <span className="flex gap-1.5">
                              <button type="button"
                                aria-label={`传送 ${d.card.collectionId} ${c.serial}`}
                                onClick={() => nav.sendCopy(d.card.artist as Artist, c.ownedId)}
                                className="rounded-full bg-[var(--surface)] px-2.5 py-1 text-[11px] font-semibold">
                                传送这张
                              </button>
                              {!isPassPlusLogoCard(d.card) && (
                              <button type="button"
                                aria-label={`Spin ${d.card.collectionId} ${c.serial}`}
                                onClick={() => nav.spinCopy(d.card.artist as Artist, c.ownedId, d.card.season)}
                                className="rounded-full bg-[var(--surface)] px-2.5 py-1 text-[11px] font-semibold">
                                Spin 这张
                              </button>
                              )}
                            </span>
                          )}
                        </span>
                      ) : (
                        <button type="button" disabled={receive.isPending}
                          onClick={() => receive.mutate(c.ownedId)}
                          className="shrink-0 rounded-full bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
                          领取
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <ErrorNote text={error} />
          </>
        )}
      </div>
    </div>
  );
}
