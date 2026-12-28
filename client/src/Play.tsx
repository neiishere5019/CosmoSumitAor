import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  ChevronLeft, ChevronRight, Coins, Crown, History, Inbox, Info, RefreshCw,
  Send, Ticket, Vote, X,
} from "lucide-react";
import { api, type ApiResponse } from "./api";
import {
  ARTIST_LABEL, ARTIST_THEME, CardFace, ErrorNote, SectionTitle, StackSheet, comoText, groupBySlug,
  useInvalidateAll, useNav, type Artist,
} from "./ui";

export function PlayPage({ artist, inboxPending }: {
  artist: Artist; inboxPending: number;
}) {
  const nav = useNav();
  const entries = [
    {
      label: "Spin", desc: "投入该赛季 Objekt，16 格选一格",
      icon: RefreshCw, action: () => nav.go("play", "spin"), badge: 0,
    },
    {
      label: "Pass / Pass+",
      desc: artist === "idntt"
        ? "成员专属频道聊天，Pass+ 每月 15 号自动领 Event Objekt"
        : "成员专属频道聊天，Pass+ 每月 15 号自动领 Double Objekt",
      icon: Crown, action: () => nav.go("play", "pass"), badge: 0,
    },
    {
      label: "电子卡签售",
      desc: "Dear My Muse / Makestar 等平台报名抽选，落选也给 Objekt",
      icon: Ticket, action: () => nav.go("play", "fansign"), badge: 0,
    },
    {
      label: "Gravity", desc: `用 ${ARTIST_THEME[artist].comoName} 模拟投票`,
      icon: Vote, action: () => nav.go("play", "gravity"), badge: 0,
    },
    {
      label: "模拟传送", desc: "多选卡传送给虚拟昵称",
      icon: Send, action: () => nav.go("play", "send"), badge: 0,
    },
    {
      label: "收件箱", desc: "领取待领取赠卡",
      icon: Inbox, action: () => nav.go("play", "inbox"), badge: inboxPending,
    },
    {
      label: "传送记录", desc: "送出与收到的模拟传送",
      icon: History, action: () => nav.go("play", "history"), badge: 0,
    },
  ];
  return (
    <div>
      <h1 className="text-xl font-bold">Play · {ARTIST_LABEL[artist]}</h1>
      <p className="mt-1 text-sm text-[var(--dim)]">
        以下玩法都只属于 {ARTIST_LABEL[artist]}，全部虚拟模拟。
      </p>
      <div className="mt-4 space-y-2.5">
        {entries.map((entry) => (
          <button key={entry.label} type="button" onClick={entry.action}
            aria-label={`${ARTIST_LABEL[artist]} ${entry.label}`}
            className="flex w-full items-center gap-3 rounded-2xl bg-[var(--surface)] p-4 text-left active:scale-[0.99] transition-transform">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[var(--accent)]"
              style={{ background: ARTIST_THEME[artist].soft }}>
              <entry.icon size={22} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">{entry.label}</span>
              <span className="block truncate text-xs text-[var(--dim)]">{entry.desc}</span>
            </span>
            {entry.badge > 0 && (
              <span className="shrink-0 rounded-full bg-[var(--accent)] px-2 py-0.5 text-xs font-bold text-white">
                {entry.badge}
              </span>
            )}
            <ChevronRight size={18} className="shrink-0 text-[var(--dim)]" />
          </button>
        ))}
      </div>
    </div>
  );
}

type SpinResult = ApiResponse<typeof api, "spin">;
/** Cosmo Spin 顺序：选可传送 Objekt → 确认送出 → 洗牌 → 16 张背面选 1 → 确认揭晓 → 结果全貌 Get / Try again */
type Phase = "pick" | "confirm" | "shuffle" | "cells" | "revealing" | "done";

function oddsText(entries: { class: string; pct: number }[], failPct: number): string {
  return [...entries.map((e) => `${e.class} ${e.pct}%`), `Fail ${failPct}%`].join(" / ");
}

/** 16 格背面朝上的卡背（统一背面，看不出内容） */
function SpinCardBack({ artist }: { artist: Artist }) {
  return (
    <span aria-hidden="true" className="absolute inset-0 block"
      style={{ background: "linear-gradient(155deg,#2b2560 0%,#171433 55%,#221d4e 100%)" }}>
      <span className="absolute inset-[7%] block rounded-[6px] border border-white/25" />
      <span className="absolute inset-0 flex flex-col items-center justify-center gap-1">
        <span className="text-[22px] font-black italic leading-none text-white/85">S</span>
        <span className="text-[8px] font-bold tracking-[0.28em] text-white/50">OBJEKT</span>
      </span>
      <span className="absolute bottom-[9%] left-0 right-0 text-center text-[8px] font-semibold tracking-widest text-white/40">
        {ARTIST_LABEL[artist]}
      </span>
    </span>
  );
}

export function SpinPage({ artist, preselect }: {
  artist: Artist;
  preselect: { ownedId: number; season: string; signal: number } | null;
}) {
  const [season, setSeason] = useState<string | undefined>(undefined);
  const [selected, setSelected] = useState<number | null>(null);
  const [phase, setPhase] = useState<Phase>("pick");
  const [cell, setCell] = useState<number | null>(null);
  const [result, setResult] = useState<SpinResult | null>(null);
  const [error, setError] = useState("");
  const [oddsOpen, setOddsOpen] = useState(false);
  const [stackSlug, setStackSlug] = useState<string | null>(null);
  const invalidate = useInvalidateAll();
  const nav = useNav();
  const timers = useRef<number[]>([]);

  useEffect(() => {
    setSeason(undefined); setSelected(null); setPhase("pick");
    setCell(null); setResult(null); setError(""); setStackSlug(null);
  }, [artist]);
  useEffect(() => {
    if (preselect) {
      setSeason(preselect.season); setSelected(preselect.ownedId);
      setPhase("pick"); setCell(null); setResult(null);
    }
  }, [preselect]);
  useEffect(() => () => { timers.current.forEach((t) => window.clearTimeout(t)); }, []);

  const candidates = useQuery({
    queryKey: ["spinCandidates", artist, season],
    queryFn: () => api.spinCandidates({ artist, season }),
  });
  const spin = useMutation({
    mutationFn: (args: { ownedId: number; cell: number }) => api.spin(args),
    onSuccess: (data) => {
      setError("");
      setResult(data);
      setPhase("revealing");
      const done = window.setTimeout(() => {
        setPhase("done");
        invalidate();
      }, 1100);
      timers.current.push(done);
    },
    onError: (e) => {
      setPhase("cells");
      setError(e instanceof Error ? e.message : "Spin 失败");
    },
  });

  const data = candidates.data;
  const chosen = (data?.candidates ?? []).find((c) => c.ownedId === selected) ?? null;
  const isMale = artist === "idntt";
  const poolNote = isMale
    ? "男团 Spin 池只有 BTO / STO（Grid 合成 301Z / 302Z）/ UTO / Fail，Event / Motion 等不进池"
    : artist === "triples"
      ? "女团 Spin 池只有 FCO / SCO（Grid 合成 Special，一般 201Z–206Z；Atom01 为 201Z / 202Z / 216Z / 217Z / 218Z / 219Z）/ PCO 402Z / Fail，Double / Motion / Unit 等不进池；Binary02 起无 SCO，只有 FCO / PCO 402Z / Fail；Divine01 另有 2% 出 SCO 207Z / 208Z / 209Z / 210Z"
      : "女团 Spin 池只有 FCO / SCO（Grid 合成 201Z–206Z）/ PCO 402Z / Fail，Double / Motion 等不进池；PCO 只会是 402Z（目录无 402Z 的赛季不出 PCO）；Binary02 起无 SCO";

  const reset = () => {
    setPhase("pick"); setSelected(null); setCell(null);
    setResult(null); setError("");
    // 回到 Spin 选卡页顶部，可直接继续选卡 Spin
    document.querySelector(".app-scroll")?.scrollTo({ top: 0 });
  };
  /** 确认送出 → 洗牌动画 → 16 张背面朝上 */
  const confirmSend = () => {
    setError("");
    setPhase("shuffle");
    const t = window.setTimeout(() => { setCell(null); setPhase("cells"); }, 1900);
    timers.current.push(t);
  };
  const stacks = groupBySlug(data?.candidates ?? []);
  const stackGroup = stacks.find((g) => g.card.slug === stackSlug) ?? null;
  const inCard = result?.inCard ?? chosen?.card ?? null;

  return (
    <div>
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold">{ARTIST_LABEL[artist]} Spin</h1>
        <div className="flex items-center gap-2">
          <button type="button" aria-label="Spin 概率资讯" onClick={() => setOddsOpen(true)}
            className="flex items-center gap-1 rounded-full bg-[var(--surface)] px-3 py-1.5 text-sm font-semibold">
            <Info size={15} className="text-[var(--accent)]" /> 概率
          </button>
        </div>
      </div>
      {phase === "pick" && (
        <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
          不需要票数。选一张可传送的 {ARTIST_LABEL[artist]} Objekt 确认送出，
          洗牌后在 16 张背面朝上的卡中选 1 张，确认揭晓。成功得同团体同赛季对应
          Class 新卡，直接进入 Collect 并按 Class 发
          {ARTIST_THEME[artist].comoName}；Fail 投入卡销毁。{poolNote}。
        </p>
      )}
      <ErrorNote text={error} />

      {phase === "pick" && (
        <>
          <SectionTitle>1 · 选择赛季</SectionTitle>
          <div className="flex flex-wrap gap-2">
            {(data?.seasons ?? []).map((s) => {
              const active = (data?.season ?? season) === s;
              return (
                <button key={s} type="button" aria-pressed={active}
                  aria-label={`Spin 赛季 ${s}`}
                  onClick={() => { setSeason(s); setSelected(null); }}
                  className={`rounded-full px-3.5 py-1.5 text-sm font-semibold ${
                    active ? "bg-white text-black" : "bg-[var(--surface)] text-[var(--dim)]"
                  }`}>
                  {s}
                </button>
              );
            })}
          </div>
          {data?.season && (
            <p className="mt-3 rounded-xl bg-[var(--surface)] px-3.5 py-2.5 text-sm">
              <span className="font-semibold">{data.season} 概率：</span>
              {oddsText(data.odds, data.failPct)}
            </p>
          )}

          <SectionTitle>2 · 选一张可传送的 {data?.season ?? ""} Objekt</SectionTitle>
          {candidates.isPending && <p className="py-8 text-center text-[var(--dim)]">加载可 Spin 的卡…</p>}
          {data && data.candidates.length === 0 && (
            <div className="py-8 text-center">
              <p className="text-sm leading-relaxed text-[var(--dim)]">
                没有可投入的 {data.season} 卡。需要已领取、可传送、未被 Grid 锁定的
                {ARTIST_LABEL[artist]} Objekt（Welcome / Zero 不可传送；Event 可传送，官方公告明确不可传送的活动卡除外）。
              </p>
              <button type="button" onClick={() => nav.go("profile", "shop")}
                className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 font-semibold text-white">
                去 Shop 开包
              </button>
            </div>
          )}
          <p className="mb-2 text-xs text-[var(--dim)]">
            重复卡叠成一摞（×N），点开选具体一张序列号投入。不可传送的卡不会出现在这里。
          </p>
          <div className="grid grid-cols-4 gap-2.5">
            {stacks.map((g) => {
              const chosenCopy = g.items.find((c) => c.ownedId === selected);
              const isSelected = Boolean(chosenCopy);
              return (
                <button key={g.card.slug} type="button"
                  aria-label={g.items.length > 1
                    ? `展开 ${g.card.collectionId} 叠摞，共 ${g.items.length} 张，选一张 Spin`
                    : `选择 ${g.card.collectionId} 投入 Spin`}
                  aria-pressed={isSelected}
                  onClick={() => {
                    if (g.items.length > 1) setStackSlug(g.card.slug);
                    else {
                      const only = g.items[0];
                      if (only) setSelected(selected === only.ownedId ? null : only.ownedId);
                    }
                  }}
                  className="relative text-left active:scale-[0.98] transition-transform">
                  <div className={`relative ${isSelected
                    ? "rounded-[10px] ring-2 ring-[var(--gold)] ring-offset-2 ring-offset-[var(--bg)]" : ""}`}>
                    {g.items.length > 1 && (
                      <>
                        <span aria-hidden="true"
                          className="absolute inset-0 translate-x-[5px] translate-y-[5px] rotate-[2.5deg] rounded-[10px] bg-[var(--surface2)] ring-1 ring-white/15" />
                        <span aria-hidden="true"
                          className="absolute inset-0 translate-x-[2.5px] translate-y-[2.5px] rotate-[1.2deg] rounded-[10px] bg-[var(--surface)] ring-1 ring-white/20" />
                      </>
                    )}
                    <div className="relative"><CardFace card={g.card} /></div>
                  </div>
                  {g.items.length > 1 && (
                    <span className="absolute -right-1 -top-1 rounded-full bg-[var(--gold)] px-1.5 py-0.5 text-[10px] font-bold leading-none text-black">
                      ×{g.items.length}
                    </span>
                  )}
                  <span className="mt-1 block truncate text-[11px] text-[var(--dim)]">
                    {g.card.collectionId}
                  </span>
                  <span className="block text-[10px] font-semibold text-[var(--gold)]">
                    {g.card.class}
                    {chosenCopy ? ` · 已选 ${chosenCopy.serial}`
                      : g.items.length === 1 ? ` · ${g.items[0]?.serial ?? ""}` : ` · ${g.items.length} 张可选`}
                  </span>
                </button>
              );
            })}
          </div>
          {stackGroup && (
            <StackSheet
              card={stackGroup.card}
              title="选择投入 Spin 的张"
              copies={stackGroup.items.map((c) => ({
                ownedId: c.ownedId, serial: c.serial,
                selected: selected === c.ownedId,
                note: `${c.card.class} · 送出后成功换新卡，Fail 销毁这一张`,
                actionLabel: "选这张",
              }))}
              onPick={(ownedId) => {
                setSelected(selected === ownedId ? null : ownedId);
                setStackSlug(null);
              }}
              onClose={() => setStackSlug(null)}
              onViewCard={() => { setStackSlug(null); nav.openDetail(stackGroup.card.slug); }}
            />
          )}

          <div className="sticky bottom-3 z-30 mt-5 rounded-[28px] bg-[rgba(0,0,0,0.85)] p-1.5 shadow-2xl backdrop-blur">
            <button type="button" disabled={!chosen}
              onClick={() => { setPhase("confirm"); setError(""); }}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] py-3.5 font-bold text-white disabled:bg-[var(--surface2)] disabled:text-[var(--dim)]">
              <RefreshCw size={17} />
              {chosen ? `下一步：确认送出「${chosen.card.collectionId}」${chosen.serial}` : "先选一张卡"}
            </button>
          </div>
        </>
      )}

      {phase === "confirm" && chosen && (
        <>
          <SectionTitle>3 · 确认送出这张 Objekt</SectionTitle>
          <div className="rounded-2xl bg-[var(--surface)] p-5 text-center">
            <div className="mx-auto w-36">
              <CardFace card={chosen.card} />
            </div>
            <p className="mt-3 font-bold">{chosen.card.collectionId} {chosen.serial}</p>
            <p className="mt-0.5 text-sm text-[var(--dim)]">
              {chosen.card.class} · {data?.season} · 概率{" "}
              {oddsText(data?.odds ?? [], data?.failPct ?? 0)}
            </p>
            <p className="mx-auto mt-3 max-w-sm text-sm leading-relaxed text-[var(--dim)]">
              送出后开始洗牌，在 16 张背面朝上的卡中选 1 张揭晓。
              成功换得同赛季新卡；Fail 这张卡销毁。无需票数。
            </p>
          </div>
          <div className="sticky bottom-3 z-30 mt-5 flex gap-2 rounded-[28px] bg-[rgba(0,0,0,0.85)] p-1.5 shadow-2xl backdrop-blur">
            <button type="button" onClick={() => setPhase("pick")}
              className="rounded-full bg-[var(--surface2)] px-5 py-3.5 font-semibold">
              返回重选
            </button>
            <button type="button" onClick={confirmSend}
              aria-label={`确认送出 ${chosen.card.collectionId} ${chosen.serial} 开始 Spin`}
              className="flex flex-1 items-center justify-center gap-2 rounded-full bg-[var(--accent)] py-3.5 font-bold text-white active:scale-[0.99] transition-transform">
              <Send size={16} /> 确认送出
            </button>
          </div>
        </>
      )}

      {phase === "shuffle" && (
        <div className="py-10 text-center" role="status" aria-label="洗牌中">
          <div className="relative mx-auto h-44 w-32">
            {(["shuffle-a", "shuffle-b", "shuffle-c"] as const).map((cls) => (
              <span key={cls}
                className={`${cls} absolute inset-0 block overflow-hidden rounded-[10px] ring-1 ring-white/25`}>
                <SpinCardBack artist={artist} />
              </span>
            ))}
          </div>
          <p className="mt-6 font-semibold">洗牌中…</p>
          <p className="mt-1 text-sm text-[var(--dim)]">
            已送出 {chosen?.card.collectionId} {chosen?.serial}，正在把 16 张卡洗乱背面朝上。
          </p>
        </div>
      )}

      {(phase === "cells" || phase === "revealing" || phase === "done") && (
        <>
          {phase === "cells" && (
            <button type="button" onClick={reset}
              className="mb-3 flex items-center gap-0.5 text-sm font-medium text-[var(--dim)]">
              <ChevronLeft size={18} /> 放弃本局，重新选卡
            </button>
          )}
          <div className="flex items-center gap-3 rounded-2xl bg-[var(--surface)] p-3.5">
            <div className="w-12 shrink-0">
              {inCard && <CardFace card={inCard} />}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold">{inCard?.collectionId}</p>
              <p className="text-xs text-[var(--dim)]">
                已送出 · {result?.season ?? data?.season} · 概率{" "}
                {oddsText(result?.odds ?? data?.odds ?? [], result?.failPct ?? data?.failPct ?? 0)}
              </p>
            </div>
            <span className="shrink-0 rounded-full bg-[var(--surface2)] px-2.5 py-1 text-xs font-semibold text-[var(--dim)]">
              无需票数
            </span>
          </div>

          <SectionTitle>
            {phase === "cells" ? "4 · 16 张背面朝上，选 1 张"
              : phase === "revealing" ? "揭晓中…" : "5 · Spin 结果 · 16 格全貌"}
          </SectionTitle>
          {/* 16 格缩小居中，结果与按钮不用滚太远就能看到 */}
          <div className="mx-auto grid w-full max-w-[320px] grid-cols-4 gap-2" role="group" aria-label="Spin 16 张背面朝上的卡">
            {Array.from({ length: 16 }, (_, i) => {
              const isChosen = (result ? result.cell : cell) === i;
              const boardCell = result?.board.find((b) => b.cell === i);
              const revealed = phase === "done";
              const cellCard = result?.cell === i ? result.outCard : boardCell?.card ?? null;
              return (
                <button key={i} type="button"
                  aria-label={revealed
                    ? `第 ${i + 1} 张${isChosen ? "，你选的" : ""}：${cellCard ? cellCard.collectionId : "Fail"}`
                    : `第 ${i + 1} 张背面朝上的卡${isChosen ? "，已选" : ""}`}
                  aria-pressed={isChosen}
                  disabled={phase !== "cells"}
                  onClick={() => setCell(i)}
                  className={`spin-back relative aspect-[55/85] overflow-hidden rounded-[10px] ${
                    isChosen && phase !== "done" ? "spin-back-chosen" : ""
                  } ${
                    revealed && isChosen
                      ? result?.success
                        ? "ring-2 ring-[var(--gold)] ring-offset-2 ring-offset-[var(--bg)]"
                        : "ring-2 ring-[var(--red)] ring-offset-2 ring-offset-[var(--bg)]"
                      : revealed
                        ? "opacity-75 ring-1 ring-white/25"
                        : isChosen
                          ? "ring-2 ring-[var(--accent)]"
                          : "ring-1 ring-[var(--border)]"
                  } ${phase === "revealing" && isChosen ? "unclaimed-frame" : ""}`}>
                  {revealed && cellCard ? (
                    <>
                      <CardFace card={cellCard} />
                      <span className={`absolute left-1 top-1 rounded px-1 py-px text-[9px] font-bold leading-none ${
                        isChosen ? "bg-[var(--gold)] text-black" : "bg-black/60 text-white/85"
                      }`}>
                        {isChosen ? "你选的" : boardCell?.outcome}
                      </span>
                    </>
                  ) : revealed ? (
                    <span className="flex h-full flex-col items-center justify-center gap-1 bg-[#2a1215] px-1 text-center">
                      <X size={20} className="text-[var(--red)]" />
                      <span className="text-[11px] font-black tracking-widest text-[var(--red)]">FAIL</span>
                      {isChosen && (
                        <span className="rounded bg-[var(--gold)] px-1 py-px text-[9px] font-bold leading-none text-black">
                          你选的
                        </span>
                      )}
                    </span>
                  ) : (
                    <>
                      <SpinCardBack artist={artist} />
                      {isChosen && phase === "cells" && (
                        <span className="absolute bottom-1.5 left-1/2 -translate-x-1/2 rounded-full bg-[var(--accent)] px-2 py-px text-[10px] font-bold text-white">
                          已选
                        </span>
                      )}
                    </>
                  )}
                </button>
              );
            })}
          </div>

          {phase === "cells" && (
            <div className="sticky bottom-3 z-30 mt-5 rounded-[28px] bg-[rgba(0,0,0,0.85)] p-1.5 shadow-2xl backdrop-blur">
              <button type="button"
                disabled={cell === null || !chosen || spin.isPending}
                onClick={() => {
                  if (chosen && cell !== null) spin.mutate({ ownedId: chosen.ownedId, cell });
                }}
                className="w-full rounded-full bg-[var(--accent)] py-4 text-lg font-black text-white disabled:bg-[var(--surface2)] disabled:text-[var(--dim)]">
                {spin.isPending ? "提交中…"
                  : cell === null ? "先选 1 张卡" : "确认提交，揭晓结果"}
              </button>
            </div>
          )}
          {phase === "revealing" && (
            <p className="mt-5 text-center text-sm text-[var(--dim)]" role="status">
              正在翻开你选的那张…
            </p>
          )}
          {phase === "done" && result && (
            <>
              <p className="mt-3 text-center text-xs leading-relaxed text-[var(--dim)]">
                本局 16 格在洗牌时已按 {result.season} 概率生成，金框「你选的」是所选那张；
                未选格只是展示，不发放。
              </p>
              <div className="float-up mt-3 rounded-2xl bg-[var(--surface)] p-4">
                {result.success && result.outCard ? (
                  <div className="flex items-center gap-3.5">
                    <div className="w-24 shrink-0">
                      <button type="button" aria-label={result.outCard.collectionId}
                        onClick={() => result.outCard && nav.openDetail(result.outCard.slug)}
                        className="reveal-pop block w-full">
                        <CardFace card={result.outCard} />
                      </button>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-[var(--green)]">
                        Spin 成功 · {result.outcome}
                      </p>
                      <p className="mt-0.5 text-sm leading-relaxed text-[var(--dim)]">
                        得到 {result.outCard.collectionId}（{result.outCard.class}），
                        已直接进入 Collect{result.outSerial ? ` · ${result.outSerial}` : ""}
                        {" · "}{comoText(result.outCard)}
                      </p>
                      {result.comoGranted > 0 && (
                        <p className="mt-2 flex w-fit items-center gap-1.5 rounded-full bg-[rgba(255,194,75,0.15)] px-3.5 py-1.5 text-sm font-bold text-[var(--gold)]">
                          <Coins size={15} /> +{result.comoGranted} {ARTIST_THEME[artist].comoName}
                        </p>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="text-center">
                    <p className="text-lg font-bold text-[var(--red)]">Fail，送出的卡已销毁</p>
                    <p className="mt-0.5 text-sm text-[var(--dim)]">
                      {result.inCard.collectionId} 碎掉了。
                    </p>
                  </div>
                )}
              </div>
              {/* Get / Try again 固定操作栏：贴在底部导航上方可见区内，
                  不用滚就能看到点到，不被下方白色区截断 */}
              <div className="sticky bottom-3 z-30 mt-4 flex gap-2 rounded-[28px] bg-[rgba(0,0,0,0.88)] p-1.5 shadow-2xl backdrop-blur">
                {result.success && (
                  <button type="button" onClick={reset}
                    aria-label="Get 收下新卡，留在 Spin 选卡页继续 Spin"
                    className="flex-1 rounded-full bg-[var(--accent)] py-3.5 text-lg font-black text-white active:scale-[0.99] transition-transform">
                    Get
                  </button>
                )}
                <button type="button" onClick={reset}
                  aria-label="Try again 再 Spin 一次"
                  className={`rounded-full py-3.5 text-lg font-black active:scale-[0.99] transition-transform ${
                    result.success
                      ? "flex-1 bg-[var(--surface2)]"
                      : "w-full bg-[var(--accent)] text-white"
                  }`}>
                  Try again
                </button>
              </div>
            </>
          )}
        </>
      )}

      {oddsOpen && <SpinOddsSheet artist={artist} onClose={() => setOddsOpen(false)} />}
    </div>
  );
}

/** Spin 概率资讯靠上弹窗（放很高保证看得见） */
function SpinOddsSheet({ artist, onClose }: { artist: Artist; onClose: () => void }) {
  const odds = useQuery({
    queryKey: ["spinOdds", artist],
    queryFn: () => api.spinOdds({ artist }),
  });
  return (
    <div className="fixed inset-0 z-[90] flex items-start justify-center bg-black/60 px-3 pt-[max(1rem,4dvh)]" role="dialog" aria-modal="true" aria-label="Spin 概率资讯">
      <button type="button" aria-label="关闭概率资讯" className="absolute inset-0" onClick={onClose} />
      <div className="sheet-up relative max-h-[86dvh] w-full max-w-lg overflow-y-auto rounded-3xl bg-[#23272e] p-5 pb-5 shadow-2xl">
        <div className="mx-auto mb-4 h-1.5 w-14 rounded-full bg-white/25" aria-hidden="true" />
        <h2 className="text-xl font-bold">Spin概率资讯</h2>
        <p className="mt-1 text-sm text-white/60">{ARTIST_LABEL[artist]} 各赛季概率</p>
        {odds.isPending && <p className="py-8 text-center text-white/60">加载概率中…</p>}
        <ul className="mt-4 space-y-3">
          {(odds.data?.rows ?? []).map((row) => (
            <li key={row.season} className="flex gap-2 text-[15px] leading-relaxed text-white/85">
              <span aria-hidden="true">•</span>
              <span>
                {row.season} : {oddsText(row.entries, row.failPct)}
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-5 text-sm leading-relaxed text-white/50">
          {artist === "idntt" ? (
            <>男团 Spin 池只有 BTO / STO（Grid 合成 301Z / 302Z）/ UTO / Fail，
            Event / Motion 等其他 Type 不进池。
            <br /></>
          ) : (
            <>女团 Spin 池只有 FCO / SCO（Grid 合成 Special，一般 201Z–206Z
            {artist === "triples" && "；Atom01 为 201Z / 202Z / 216Z / 217Z / 218Z / 219Z"}）/ PCO 402Z / Fail，
            Double / Motion / Unit 等其他 Class 不进池；Binary02 起池中无 SCO。
            Spin 池中的 PCO 只会是同团体同赛季的 Premier 402Z，不出其他 Premier 编号；
            目录无 402Z 的赛季不出 PCO，该概率并回 FCO。
            {artist === "triples" && " Divine01 另有 2% 出 SCO 207Z / 208Z / 209Z / 210Z（从 FCO 扣，Fail 不变）。"}
            <br /></>
          )}
          所有概率均四舍五入至小数点后两位。
          <br />由于四舍五入，显示的概率可能不会相加到 100%，但实际总概率为 100%。
        </p>
        <div className="sticky bottom-0 mt-5 bg-[#23272e] pb-1 pt-2">
          <button type="button" onClick={onClose}
            className="w-full rounded-2xl bg-[var(--accent)] py-4 text-lg font-bold text-white">
            确认
          </button>
        </div>
      </div>
    </div>
  );
}
