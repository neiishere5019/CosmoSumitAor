import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpenCheck } from "lucide-react";
import { api, type ApiResponse } from "./api";
import {
  ARTIST_LABEL, CardFace, ErrorNote, MemberAvatar, useNav,
  type Artist,
} from "./ui";

type Album = ApiResponse<typeof api, "collectionAlbum">;
type AlbumCard = Album["seasons"][number]["cards"][number];

function ProgressBar({ percent }: { percent: number }) {
  const full = percent >= 100;
  return (
    <div
      className="h-1.5 overflow-hidden rounded-full bg-[var(--surface2)]"
      role="progressbar"
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={`收集度 ${percent}%`}
    >
      <div
        className={`h-full rounded-full transition-[width] duration-500 ${
          full ? "bg-[var(--gold)]" : "bg-[var(--accent)]"
        }`}
        style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
      />
    </div>
  );
}

/**
 * 卡册里的一张卡：滚到附近才挂载卡面并懒加载卡图
 * （一位成员全部季节几百种卡，未拥有的大多没缓存过，
 * 一次全请求会把页面拖垮）。未拥有变暗灰显但看得到卡面，
 * 已拥有正常显示并带数量 ×N，点卡看详情。
 */
function AlbumCardTile({ item }: { item: AlbumCard }) {
  const nav = useNav();
  const ref = useRef<HTMLButtonElement>(null);
  const [near, setNear] = useState(false);
  const { card, count, unclaimed } = item;
  const owned = count > 0;

  useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    if (typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          io.disconnect();
        }
      },
      { rootMargin: "700px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [near]);

  return (
    <button
      ref={ref}
      type="button"
      aria-label={`${card.collectionId}，${owned ? `已拥有 ×${count}` : "未拥有"}，点开看详情`}
      onClick={() => nav.openDetail(card.slug)}
      className="relative block w-full text-left active:scale-[0.98] transition-transform"
    >
      <div
        className={`relative rounded-[10px] ${
          owned ? "" : "ring-1 ring-white/10"
        }`}
      >
        {near ? (
          <div className={owned ? "" : "opacity-55 saturate-[0.3]"}>
            <CardFace card={card} unclaimed={unclaimed > 0} />
          </div>
        ) : (
          <div
            aria-hidden="true"
            className={`flex aspect-[55/85] w-full items-end justify-center overflow-hidden rounded-[10px] pb-2 ${
              owned ? "" : "opacity-55 saturate-[0.3]"
            }`}
            style={{ background: card.bgColor, color: card.textColor }}
          >
            <span className="text-[10px] font-semibold opacity-70">
              {card.collectionNo}
            </span>
          </div>
        )}
        {owned && (
          <span className="absolute -right-1 -top-1 rounded-full bg-[var(--gold)] px-1.5 py-0.5 text-[10px] font-bold leading-none text-black">
            ×{count}
          </span>
        )}
        {unclaimed > 0 && (
          <span className="absolute -left-1 -top-1 rounded-full bg-[var(--accent)] px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
            未领{unclaimed > 1 ? ` ×${unclaimed}` : ""}
          </span>
        )}
      </div>
      <span
        className={`mt-1 block truncate text-center text-[10px] leading-tight ${
          owned ? "text-[var(--dim)]" : "text-[var(--dim)] opacity-60"
        }`}
      >
        {card.collectionNo} · {card.class}
      </span>
    </button>
  );
}

/**
 * 收集度卡册：顶部一排当前团体成员头像（公开顺序，横向滑动），
 * 点成员头像看该成员全部季节的收集度与卡面；
 * 下方按季节分段（最新在前），每季收集度 + 进度条 + 全部卡面网格。
 */
export function CollectionAlbum({ artist }: { artist: Artist }) {
  const [member, setMember] = useState<string | null>(null);
  const album = useQuery({
    queryKey: ["collectionAlbum", artist, member],
    queryFn: () => api.collectionAlbum({
      artist,
      ...(member ? { member } : {}),
    }),
    placeholderData: (prev) => prev,
  });
  const data = album.data;
  const selected = data?.selectedMember ?? member ?? "";

  if (album.isPending && !data) {
    return (
      <p className="py-16 text-center text-sm text-[var(--dim)]">
        加载 {ARTIST_LABEL[artist]} 收集度卡册…
      </p>
    );
  }
  if (!data) {
    return (
      <div className="py-16 text-center">
        <ErrorNote text="收集度卡册加载失败。" />
        <button
          type="button"
          onClick={() => album.refetch()}
          className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 font-semibold text-white"
        >
          重新加载
        </button>
      </div>
    );
  }

  return (
    <div>
      {/* 成员头像排：横向滑动，吸在团体顶栏下方，滚到下面也能换成员 */}
      <div className="sticky top-[60px] z-30 -mx-4 bg-[rgba(0,0,0,0.94)] px-4 pb-2 pt-1 backdrop-blur">
        <div
          className="scrollbar-none -mx-1 flex gap-1 overflow-x-auto px-1"
          role="listbox"
          aria-label={`${ARTIST_LABEL[artist]} 成员，点头像看收集度`}
        >
          {data.members.map((m) => {
            const active = m.member === selected;
            return (
              <button
                key={m.member}
                type="button"
                role="option"
                aria-selected={active}
                aria-label={`看 ${m.member} 的收集度卡册，已收集 ${m.ownedKinds}/${m.totalKinds} 种，${m.percent}%`}
                onClick={() => setMember(m.member)}
                className="flex w-[68px] shrink-0 flex-col items-center gap-1 rounded-2xl px-1 py-1.5 active:scale-[0.97] transition-transform"
              >
                <MemberAvatar
                  artist={artist}
                  member={m.member}
                  size={56}
                  className={
                    active
                      ? "ring-[3px] ring-[var(--accent)] ring-offset-2 ring-offset-black"
                      : "opacity-75 ring-1 ring-white/15"
                  }
                />
                <span
                  className={`w-full truncate text-center text-xs leading-tight ${
                    active ? "font-bold text-[var(--text)]" : "text-[var(--dim)]"
                  }`}
                >
                  {m.member}
                </span>
                <span
                  className={`text-[10px] leading-none ${
                    m.percent >= 100
                      ? "font-bold text-[var(--gold)]"
                      : "text-[var(--dim)]"
                  }`}
                >
                  {m.percent}%
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 选中成员全部季节总收集度 */}
      <div className="mt-2 rounded-3xl bg-[var(--surface)] p-4">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="flex min-w-0 items-center gap-2 text-lg font-bold">
            <MemberAvatar artist={artist} member={selected} size={36} />
            <BookOpenCheck size={19} className="shrink-0 text-[var(--accent)]" />
            <span className="truncate">{selected}</span>
            <span className="shrink-0 text-sm font-medium text-[var(--dim)]">
              全部季节
            </span>
          </h2>
          <p className="shrink-0 text-sm">
            <span className="font-bold">{data.totalOwnedKinds}</span>
            <span className="text-[var(--dim)]"> / {data.totalKinds} 种 · </span>
            <span
              className={`font-bold ${
                data.percent >= 100 ? "text-[var(--gold)]" : "text-[var(--accent)]"
              }`}
            >
              {data.percent}%
            </span>
          </p>
        </div>
        <div className="mt-2.5">
          <ProgressBar percent={data.percent} />
        </div>
        <p className="mt-2 text-xs text-[var(--dim)]">
          已拥有正常显示带数量 ×N，未拥有变暗灰显，点任意卡面看详情。
          {album.isFetching && member !== null && member !== data.selectedMember
            ? " 正在切换成员…"
            : ""}
        </p>
      </div>

      {data.seasons.length === 0 && (
        <p className="py-12 text-center text-sm text-[var(--dim)]">
          {selected} 在卡目录里还没有 Objekt，先在「我的」同步卡目录。
        </p>
      )}

      {data.seasons.map((s) => (
        <section key={s.season} aria-label={`${selected} ${s.season} 收集度`} className="mt-6">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-[17px] font-bold">{s.season}</h3>
            <p className="shrink-0 text-sm">
              <span className="font-bold">{s.ownedKinds}</span>
              <span className="text-[var(--dim)]"> / {s.totalKinds} 种 · </span>
              <span
                className={`font-bold ${
                  s.percent >= 100 ? "text-[var(--gold)]" : "text-[var(--accent)]"
                }`}
              >
                {s.percent}%
              </span>
            </p>
          </div>
          <div className="mt-1.5">
            <ProgressBar percent={s.percent} />
          </div>
          <div className="mt-3 grid grid-cols-5 gap-2">
            {s.cards.map((item) => (
              <AlbumCardTile key={item.card.slug} item={item} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
