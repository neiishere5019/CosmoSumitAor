import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  ChevronDown, ChevronRight, Coins, DatabaseZap, Lock,
  Sparkles, Trophy, X,
} from "lucide-react";
import { api, type ApiResponse } from "./api";
import {
  ARTIST_THEME, BackButton, CardFace, ErrorNote, MemberAvatar,
  scrollAppTop, useInvalidateAll, useNav, type Artist, type CardSummary
} from "./ui";

type EditionId = "1st" | "2nd" | "3rd" | "grid" | "unit";
type ClaimResult = ApiResponse<typeof api, "gridClaim">;
type GridDetailData = ApiResponse<typeof api, "gridDetail">;

const FEMALE_NAMES = ["Atom", "Binary", "Cream", "Divine", "Ever"];
const MALE_NAMES = ["Spring", "Summer", "Autumn", "Winter"];

function splitSeason(season: string): { name: string; num: string } {
  const match = season.match(/^(.*?)(\d+)$/);
  return { name: match?.[1] ?? season, num: match?.[2] ?? "" };
}

/** 赛季选择靠上弹窗（左列赛季名、右列编号、确认才切换；Grid 与 Shop 共用，放很高保证看得见） */
export function SeasonSheet({ artist, seasons, current, onApply, onClose }: {
  artist: Artist;
  seasons: string[];
  current: string;
  onApply: (season: string) => void;
  onClose: () => void;
}) {
  const names = (artist === "idntt" ? MALE_NAMES : FEMALE_NAMES)
    .filter((n) => seasons.some((s) => splitSeason(s).name === n));
  const [name, setName] = useState(splitSeason(current).name);
  const nums = [...new Set(
    seasons.filter((s) => splitSeason(s).name === name).map((s) => splitSeason(s).num),
  )].sort().reverse();
  const [num, setNum] = useState(splitSeason(current).num);
  const effectiveNum = nums.includes(num) ? num : (nums[0] ?? "");

  return (
    <div className="fixed inset-0 z-[90] flex items-start justify-center bg-black/60 px-3 pt-[max(1rem,4dvh)]" role="dialog" aria-modal="true" aria-label="选择季度">
      <button type="button" aria-label="关闭季度选择" className="absolute inset-0" onClick={onClose} />
      <div className="sheet-up relative max-h-[86dvh] w-full max-w-lg overflow-y-auto rounded-3xl bg-[#23272e] p-5 pb-5 shadow-2xl">
        <div className="mx-auto mb-4 h-1.5 w-14 rounded-full bg-white/25" aria-hidden="true" />
        <h2 className="text-xl font-bold">季度</h2>
        <div className="mt-5 flex gap-5">
          <div className="flex-1 space-y-2.5">
            {names.map((n) => (
              <button key={n} type="button" aria-pressed={name === n}
                aria-label={`季度 ${n}`}
                onClick={() => setName(n)}
                className={`w-full rounded-full px-4 py-2.5 text-left font-medium ${
                  name === n ? "bg-white text-black" : "bg-[#2e333b] text-white/85"
                }`}>
                {n}
              </button>
            ))}
          </div>
          <div className="w-px bg-white/10" aria-hidden="true" />
          <div className="flex-1 space-y-2.5">
            {nums.map((n) => (
              <button key={n} type="button" aria-pressed={effectiveNum === n}
                aria-label={`编号 ${n}`}
                onClick={() => setNum(n)}
                className={`w-full rounded-full px-4 py-2.5 text-left font-medium ${
                  effectiveNum === n ? "bg-white text-black" : "bg-[#2e333b] text-white/85"
                }`}>
                {n}
              </button>
            ))}
          </div>
        </div>
        <p className="mt-4 text-center text-xs text-white/55">
          选好后点「确认」才切换，取消保持原赛季
        </p>
        <div className="sticky bottom-0 mt-3 flex gap-2.5 bg-[#23272e] pb-1 pt-2">
          <button type="button" onClick={onClose} aria-label="取消切换赛季"
            className="flex-1 rounded-2xl bg-[#2e333b] py-4 text-lg font-bold text-white">
            取消
          </button>
          <button type="button" aria-label={`确认切换到 ${name}${effectiveNum} 赛季`}
            onClick={() => { onApply(`${name}${effectiveNum}`); onClose(); }}
            className="flex-[2] rounded-2xl bg-[var(--accent)] py-4 text-lg font-bold text-white">
            确认
          </button>
        </div>
      </div>
    </div>
  );
}

export function GridPage({ artist, onBack }: { artist: Artist; onBack: () => void }) {
  const [season, setSeason] = useState<string | undefined>(undefined);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [edition, setEdition] = useState<EditionId | null>(null);
  const [selectedMember, setSelectedMember] = useState<string | null>(null);

  useEffect(() => {
    setSeason(undefined); setEdition(null); setSelectedMember(null);
  }, [artist]);
  useEffect(() => { scrollAppTop(); }, [edition]);

  const overview = useQuery({
    queryKey: ["gridOverview", artist, season],
    queryFn: () => api.gridOverview({ artist, season }),
  });
  const data = overview.data;
  const currentSeason = data?.season ?? "";

  if (edition && currentSeason) {
    return (
      <GridDetail artist={artist} season={currentSeason} edition={edition}
        initialMember={selectedMember ?? undefined}
        onBack={() => setEdition(null)} />
    );
  }

  const isMale = artist === "idntt";
  const editions = data?.editions ?? [];
  const glyph = (id: string) =>
    id === "1st" ? "1st" : id === "2nd" ? "2nd" : id === "3rd" ? "3rd"
    : id === "unit" ? "U" : "G";

  return (
    <div>
      <BackButton label="返回主页" onClick={onBack} />
      <p className="text-[15px] font-semibold">已完成的Grid</p>
      <p className="mt-1 text-[34px] font-black leading-tight text-[#a78bfa]">
        {data ? `${data.completedTotal} 个 Grid` : "— 个 Grid"}
      </p>
      <div className="mt-4 border-t border-[var(--border)]" />

      <button type="button" aria-label="选择季度" disabled={!data}
        onClick={() => setSheetOpen(true)}
        className="mt-4 flex items-center gap-1 text-lg font-semibold text-[var(--dim)]">
        {currentSeason || "加载中…"} <ChevronDown size={20} />
      </button>

      {data && data.members.length > 0 && (
        <div className="mt-3">
          <p className="text-xs text-[var(--dim)]">
            选择成员（按 {currentSeason} {isMale ? "BTO" : "FCO"} 卡数从多到少）
          </p>
          <div className="scrollbar-none -mx-4 mt-2 flex gap-2 overflow-x-auto px-4 pb-1"
            role="listbox" aria-label="选择 Grid 成员">
            {data.members.map((m) => {
              const active = (selectedMember ?? data.members[0]?.member) === m.member;
              return (
                <button key={m.member} type="button" role="option"
                  aria-selected={active}
                  aria-label={`成员 ${m.member}，${isMale ? "BTO" : "FCO"} ${m.fcoCount} 张`}
                  onClick={() => setSelectedMember(m.member)}
                  className={`flex shrink-0 items-center gap-2 rounded-2xl py-2 pl-2 pr-3.5 text-left ${
                    active
                      ? "bg-[var(--accent)] text-white"
                      : "bg-[var(--surface)] text-[var(--text)]"
                  }`}>
                  <MemberAvatar artist={artist} member={m.member} size={36} />
                  <span>
                    <span className="block whitespace-nowrap text-sm font-bold">{m.member}</span>
                    <span className={`block whitespace-nowrap text-[11px] ${active ? "text-white/85" : "text-[var(--dim)]"}`}>
                      {isMale ? "BTO" : "FCO"} {m.fcoCount} 张
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {overview.isPending && <p className="py-10 text-center text-[var(--dim)]">计算 Grid 进度中…</p>}
      {overview.error && <ErrorNote text="Grid 加载失败，稍后再试。" />}

      {isMale ? (
        <div className="mt-4 grid grid-cols-2 gap-3">
          {editions.map((ed) => (
            <div key={ed.id}>
              <button type="button" disabled={!ed.available}
                aria-label={`${ed.label} ${ed.rangeLabel}`}
                onClick={() => setEdition(ed.id as EditionId)}
                className="relative block h-36 w-full overflow-hidden rounded-3xl bg-[var(--surface)] p-4 text-left disabled:opacity-50 active:scale-[0.99] transition-transform">
                <span className="flex items-center justify-between">
                  <span className="text-lg font-bold">{ed.label}</span>
                  <ChevronRight size={20} className="text-[var(--dim)]" />
                </span>
                <span className="mt-1 block text-sm text-[var(--dim)]">{ed.rangeLabel}</span>
                {ed.readyCount > 0 && (
                  <span className="mt-2 inline-block rounded-full bg-[var(--accent)] px-2 py-0.5 text-[11px] font-bold text-white">
                    {ed.readyCount} 套可完成
                  </span>
                )}
                <span aria-hidden="true"
                  className="absolute -bottom-7 right-2 text-[104px] font-black italic leading-none text-white/10">
                  {glyph(ed.id)}
                </span>
              </button>
              <p className="mt-2 flex items-center justify-center gap-1.5 text-[13px] text-[var(--dim)]">
                {ed.rewardClass} Objekt
                <span className="rounded-full bg-[rgba(124,61,255,0.25)] px-2 py-0.5 font-semibold text-[#c4a1ff]">
                  获得 {ed.obtained} 个
                </span>
              </p>
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          {editions.map((ed) => (
            <button key={ed.id} type="button" disabled={!ed.available}
              aria-label={ed.available ? `${ed.label} ${ed.rangeLabel}` : `${ed.label} 该赛季暂无`}
              onClick={() => setEdition(ed.id as EditionId)}
              className="flex w-full items-center gap-4 rounded-3xl bg-[var(--surface)] p-5 text-left disabled:opacity-60 active:scale-[0.99] transition-transform">
              <span aria-hidden="true"
                className="w-16 shrink-0 text-center text-[34px] font-black italic leading-none text-white/25">
                {glyph(ed.id)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-lg font-bold">{ed.label}</span>
                <span className="mt-0.5 block text-sm text-[var(--dim)]">
                  {ed.available ? (
                    <>
                      {ed.rangeLabel} ·{" "}
                      <span className="text-[#c4a1ff]">
                        获得{ed.obtained}个 {ed.rewardClass} Objekt
                      </span>
                      {ed.readyCount > 0 ? ` · ${ed.readyCount} 套可完成` : ""}
                    </>
                  ) : ed.id === "unit" ? (
                    `${currentSeason} 赛季暂无 Unit Grid（目录里没有 Unit 卡）`
                  ) : (
                    `${ed.rangeLabel} · ${currentSeason} 赛季暂未开放`
                  )}
                </span>
              </span>
              {ed.available && <ChevronRight size={22} className="shrink-0 text-[var(--dim)]" />}
            </button>
          ))}
          {data && editions.length === 0 && (
            <p className="py-10 text-center text-sm text-[var(--dim)]">
              {currentSeason} 赛季目录里还没有可 Grid 的卡。
            </p>
          )}
        </div>
      )}

      <p className="mt-6 text-sm leading-relaxed text-[var(--dim)]">
        {isMale
          ? "Grid：集齐同一成员 Basic 101-108 得 Special Type Objekt；Unit Grid：两位成员各按编号放入 301+302 两张 Special Type Objekt（共 4 张）合成 Unit Type Objekt；Unit 不随机，用哪两位成员的 STO 合成就得到这两位的 Unit（Autumn26 固定组合，其他赛季任选两位）。参与的卡完成後锁定不可传送，可重复合成。"
          : artist === "triples" && currentSeason === "Atom01"
            ? "集齐同一成员同一 Edition 的 First 卡得 Special Class Objekt（Atom01 编号特殊：1st 101Z-108Z → 201Z/202Z，2nd 109Z-116Z → 216Z/217Z，3rd 117Z-120Z → 218Z/219Z，每组随机一张，不套用 203Z–206Z）；tripleS 从 Cream02 开始 Grid 才有 Unit Grid，Atom01 没有 Unit Grid。参与的卡完成後锁定不可传送；集齐多套可重复完成，每套再随机发放一张 Special，完成数累加。"
            : "集齐同一成员同一 Edition 的 First 卡得 Special Class Objekt（1st 101Z-108Z → 201Z/202Z，2nd 109Z-116Z → 203Z/204Z，3rd 117Z-120Z → 205Z/206Z，每组随机一张；tripleS Atom01 例外为 201Z/202Z、216Z/217Z、218Z/219Z）；Unit Grid：两位成员各放入同一组编号的两张 Special（201+202 / 203+204 / 205+206，共 4 张）合成 Unit；Unit 不随机，用哪两位成员合成就得到这两位的 Unit，任选两位成员合成，可重复合成；tripleS 从 Cream02 开始 Grid 才有 Unit Grid，Cream02 之前赛季没有 Unit Grid。参与的卡完成後锁定不可传送；集齐多套可重复完成，每套再随机发放一张 Special，完成数累加。"}
        Grid 本身不额外发 COMO，奖励 Special 每月 +1、Unit +4 {ARTIST_THEME[artist].comoName}。
      </p>

      {sheetOpen && data && (
        <SeasonSheet artist={artist} seasons={data.seasons} current={currentSeason}
          onApply={(s) => setSeason(s)} onClose={() => setSheetOpen(false)} />
      )}
    </div>
  );
}

function GridDetail({ artist, season, edition, initialMember, onBack }: {
  artist: Artist; season: string; edition: EditionId;
  initialMember?: string; onBack: () => void;
}) {
  const [error, setError] = useState("");
  const [result, setResult] = useState<ClaimResult | null>(null);
  const [selectedMember, setSelectedMember] = useState<string | null>(
    initialMember ?? null,
  );
  const invalidate = useInvalidateAll();
  const nav = useNav();

  const detail = useQuery({
    queryKey: ["gridDetail", artist, season, edition],
    queryFn: () => api.gridDetail({ artist, season, edition }),
  });
  const claim = useMutation({
    mutationFn: (args: {
      member: string; memberB?: string; ownedIds?: number[]; specialNos?: string[];
    }) => api.gridClaim({ artist, season, edition, ...args }),
    onSuccess: (data) => { setError(""); setResult(data); invalidate(); },
    onError: (e) => setError(e instanceof Error ? e.message : "完成 Grid 失败"),
  });
  const sync = useMutation({
    mutationFn: () => api.syncCatalog({}),
    onSuccess: () => invalidate(),
    onError: (e) => setError(e instanceof Error ? e.message : "同步失败"),
  });

  const title = edition === "unit" ? "Unit Grid"
    : edition === "grid" ? "Grid" : `${edition} Edition`;
  const isMale = artist === "idntt";
  const specialLabel = isMale ? "Special Type Objekt" : "Special Class Objekt";

  // Unit Grid 直接进模板界面：槽位 + 筛选 + 候选卡，没有成员墙和长说明
  if (edition === "unit") {
    return (
      <>
        <UnitTemplatePage
          key={`${artist}-${season}`}
          artist={artist} season={season}
          data={detail.data} pending={detail.isPending}
          error={error} claiming={claim.isPending}
          syncing={sync.isPending} onSync={() => sync.mutate()}
          onBack={onBack}
          onClaim={(args) => claim.mutate(args)}
        />
        {result && (
          <GridResultModal artist={artist} edition={edition} result={result}
            onClose={() => setResult(null)} />
        )}
      </>
    );
  }


  return (
    <div>
      <BackButton label="返回 Grid" onClick={onBack} />
      <h1 className="text-xl font-bold">{season} {title}</h1>
      <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
        {`集齐同一成员 ${season} ${isMale ? "Basic 101-108" : `${title} First`}（已领取、未锁定）领取奖励 ${specialLabel}（每月 +1 ${ARTIST_THEME[artist].comoName}）。参与的卡完成後锁定不可传送；集齐多套可重复完成，每套再随机发放一张 Special，完成数累加，不会因已完成报错。`}
      </p>
      <ErrorNote text={error} />
      {detail.isPending && <p className="py-10 text-center text-[var(--dim)]">计算进度中…</p>}

      {detail.data?.needsSync && (
        <div className="mt-4 rounded-2xl bg-[var(--surface)] p-4 text-center">
          <DatabaseZap className="mx-auto text-[var(--accent)]" size={30} />
          <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
            卡目录还没同步 Unit 固定组合成员，同步最新目录後这里会显示每组配对。
          </p>
          <button type="button" disabled={sync.isPending} onClick={() => sync.mutate()}
            className="mt-3 rounded-full bg-[var(--accent)] px-5 py-2.5 font-semibold text-white disabled:opacity-50">
            {sync.isPending ? "同步中…" : "同步卡目录"}
          </button>
        </div>
      )}

      {detail.data && (
        <div className="mt-4">
          {detail.data.members.length === 0 && (
            <p className="py-8 text-center text-sm text-[var(--dim)]">
              {season} 赛季目录里没有这套 Grid 的卡。
            </p>
          )}
          {detail.data.members.length > 0 && (
            <>
              <p className="text-xs text-[var(--dim)]">
                选择成员（按 {season} {isMale ? "BTO" : "FCO"} 卡数从多到少，左右滑动）
              </p>
              <div className="-mx-4 mt-2 flex gap-2 overflow-x-auto px-4 pb-1"
                role="listbox" aria-label="选择 Grid 成员">
                {detail.data.members.map((m) => {
                  const active = (selectedMember ?? detail.data.members[0]?.member) === m.member;
                  return (
                    <button key={m.member} type="button" role="option"
                      aria-selected={active}
                      aria-label={`成员 ${m.member}，${isMale ? "BTO" : "FCO"} ${m.fcoCount} 张，Grid 进度 ${m.ownedCount}/${m.total}`}
                      onClick={() => setSelectedMember(m.member)}
                      className={`flex shrink-0 items-center gap-2 rounded-2xl py-2 pl-2 pr-3.5 text-left ${
                        active
                          ? "bg-[var(--accent)] text-white"
                          : "bg-[var(--surface)] text-[var(--text)]"
                      }`}>
                      <MemberAvatar artist={artist} member={m.member} size={36} />
                      <span>
                        <span className="block whitespace-nowrap text-sm font-bold">
                          {m.member}{m.ready ? " ✓" : ""}
                        </span>
                        <span className={`block whitespace-nowrap text-[11px] ${active ? "text-white/85" : "text-[var(--dim)]"}`}>
                          {isMale ? "BTO" : "FCO"} {m.fcoCount} 张 · {m.ownedCount}/{m.total}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
          {detail.data.members
            .filter((m) => m.member === (selectedMember ?? detail.data.members[0]?.member))
            .map((m) => {
            return (
              <section key={m.member} className="mt-3 rounded-2xl bg-[var(--surface)] p-4">
                <div className="flex w-full items-center gap-3 text-left">
                  <MemberAvatar artist={artist} member={m.member} size={44} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">
                      {season} {m.member} · {title}
                      {m.claimedCount > 0 && (
                        <span className="ml-2 text-xs font-normal text-[var(--dim)]">
                          已完成 {m.claimedCount} 次
                        </span>
                      )}
                    </span>
                    <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-[var(--surface2)]">
                      <span className="block h-full rounded-full bg-[var(--accent)]"
                        style={{ width: `${(m.ownedCount / m.total) * 100}%` }} />
                    </span>
                  </span>
                  <span className={`shrink-0 text-sm font-bold ${m.ready ? "text-[var(--green)]" : "text-[var(--dim)]"}`}>
                    {m.ownedCount}/{m.total}
                  </span>
                </div>
                  <>
                    <div className="mt-3 grid grid-cols-4 gap-2">
                      {m.cards.map((slot) => (
                        slot.card ? (
                          <button key={slot.no} type="button"
                            aria-label={slot.count > 1
                              ? `${slot.card.collectionId}，共 ${slot.count} 张叠在一起`
                              : slot.card.collectionId}
                            onClick={() => slot.card && nav.openDetail(slot.card.slug)}
                            className="relative text-left">
                            <div className="relative">
                              {slot.count > 1 && (
                                <>
                                  <span aria-hidden="true"
                                    className="absolute inset-0 translate-x-[4px] translate-y-[4px] rotate-[2.5deg] rounded-[10px] bg-[var(--surface2)] ring-1 ring-white/15" />
                                  <span aria-hidden="true"
                                    className="absolute inset-0 translate-x-[2px] translate-y-[2px] rotate-[1.2deg] rounded-[10px] bg-[var(--surface)] ring-1 ring-white/20" />
                                </>
                              )}
                              <div className="relative">
                                <CardFace card={slot.card} dimmed={!slot.owned} placeholder="未拥有" />
                              </div>
                            </div>
                            {slot.count > 1 && (
                              <span className="absolute -right-1 -top-1 rounded-full bg-[var(--gold)] px-1.5 py-0.5 text-[10px] font-bold leading-none text-black">
                                ×{slot.count}
                              </span>
                            )}
                            <span className={`mt-0.5 flex items-center justify-center gap-0.5 font-mono text-[10px] ${
                              slot.owned ? "text-[var(--green)]" : "text-[var(--dim)]"
                            }`}>
                              {slot.no}
                              {slot.owned ? " ✓" : slot.locked ? <Lock size={9} /> : ""}
                            </span>
                          </button>
                        ) : (
                          <div key={slot.no} className="flex aspect-[55/85] items-center justify-center rounded-[10px] bg-[var(--surface2)] font-mono text-[10px] text-[var(--dim)]">
                            {slot.no}
                          </div>
                        )
                      ))}
                    </div>
                    {m.cards.every((c) => !c.card) && (
                      <p className="mt-3 rounded-xl bg-[var(--surface2)] p-3 text-[13px] leading-relaxed text-[var(--dim)]">
                        {m.member} 在目录里暂无 {season} {isMale ? "Basic" : "First"} 卡，
                        Grid 暂不能完成；他的 Event 卡可在 Shop 年度混池 / 节日池购买，
                        收集度卡册里也能看到，买到的 Event 卡可投入 Spin。
                      </p>
                    )}
                    {m.rewardCards.length > 0 && m.cards.some((c) => c.card) && (
                      <div className="mt-3 flex items-center gap-3 rounded-xl bg-[var(--surface2)] p-3">
                        <div className="flex shrink-0 gap-2">
                          {m.rewardCards.map((r) => (
                            r.card ? (
                              <button key={r.no} type="button" aria-label={r.card.collectionId}
                                onClick={() => r.card && nav.openDetail(r.card.slug)}
                                className="w-11">
                                <CardFace card={r.card} />
                              </button>
                            ) : (
                              <span key={r.no} className="flex aspect-[55/85] w-11 items-center justify-center rounded-[10px] bg-black/30 font-mono text-[10px] text-[var(--dim)]">
                                {r.no}
                              </span>
                            )
                          ))}
                        </div>
                        <p className="min-w-0 text-[13px] leading-relaxed text-[var(--dim)]">
                          奖励候选：{m.member} {season}{" "}
                          {m.rewardCards.map((r) => r.no).join(" / ")} {specialLabel}，
                          完成後随机赠予一张（每月 +1 {ARTIST_THEME[artist].comoName}）
                        </p>
                      </div>
                    )}
                    {!m.ready && m.cards.some((c) => c.card) && (
                      <p className="mt-3 text-center text-xs text-[var(--dim)]">
                        还差 {m.cards.filter((c) => !c.owned).map((c) => c.no).join("、")}
                        （未领取的 Reward 或已锁定的卡不计入）
                      </p>
                    )}
                    <div className="sticky bottom-3 z-30 mt-3">
                      <button type="button" disabled={!m.ready || claim.isPending}
                        aria-label={m.ready ? `合成 ${m.member} Grid 领取奖励` : `还差 ${m.total - m.ownedCount} 张才能合成`}
                        onClick={() => claim.mutate({ member: m.member })}
                        className="flex w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] py-4 text-lg font-black text-white shadow-2xl disabled:bg-[var(--surface2)] disabled:text-[var(--dim)]">
                        <Trophy size={20} />
                        {claim.isPending ? "合成中…"
                          : !m.ready ? `合成（还差 ${m.total - m.ownedCount} 张）`
                          : m.claimedCount > 0 ? `合成（第 ${m.claimedCount + 1} 次）`
                          : "合成"}
                      </button>
                    </div>
                  </>
              </section>
            );
          })}
        </div>
      )}

      {result && (
        <GridResultModal artist={artist} edition={edition} result={result}
          onClose={() => setResult(null)} />
      )}
    </div>
  );
}

function GridResultModal({ artist, edition, result, onClose }: {
  artist: Artist; edition: EditionId; result: ClaimResult; onClose: () => void;
}) {
  const isMale = artist === "idntt";
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/85 px-5 pb-10 pt-[max(1rem,4dvh)]" role="dialog" aria-modal="true" aria-label="Grid 奖励">
      <div className="mx-auto max-w-md text-center">
        <h2 className="flex items-center justify-center gap-2 text-xl font-bold">
          <Trophy className="text-[var(--gold)]" />
          {edition === "unit" ? "Unit 合成成功" : "Grid 完成"}
        </h2>
        <div className="reveal-pop mx-auto mt-6 w-48">
          <CardFace card={result.rewardCard} />
        </div>
        <p className="mt-3 font-semibold">{result.rewardCard.collectionId}</p>
        <p className="mt-0.5 text-sm leading-relaxed text-[var(--dim)]">
          {result.rewardCard.class} {isMale ? "Type" : "Class"} · {result.serial}
          · 已直接进入 Collect · 参与的 {result.locked} 张卡已锁定不可传送
          {edition === "unit"
            ? " · 合成的 Unit Objekt 可以传送"
            : " · Grid Special 为 Z-Type，可以传送"}
        </p>
        {result.comoGranted > 0 && (
          <p className="mx-auto mt-4 flex w-fit items-center gap-1.5 rounded-full bg-[rgba(255,194,75,0.15)] px-4 py-2 font-bold text-[var(--gold)]">
            <Coins size={16} /> +{result.comoGranted} {ARTIST_THEME[artist].comoName}
            {result.rewardCard.class === "Special" ? "（每月发放）" : ""}
          </p>
        )}
        <div className="sticky bottom-3 z-30 mt-6 rounded-[28px] bg-[rgba(0,0,0,0.88)] p-1.5 shadow-2xl backdrop-blur">
          <button type="button" onClick={onClose}
            className="flex w-full items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] py-3.5 font-bold text-white">
            <X size={16} /> 收下
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Unit Grid 模板界面（按用户给的 Cosmo 截图，不加花样）：
 * 左上返回、赛季标签、"成员1 & 成员2" 标题、两个并排框各含两个编号槽位（共 4 槽），
 * 合成按钮紧贴槽位下方，下方是「Objekt编号 / 艺人」筛选 + 候选卡三列网格。
 * 成员由放入槽位的卡决定；Unit 不随机，用哪两位成员合成就得到这两位的 Unit。
 * 槽位编号按各团 Special 编号：idntt 301/302，女团 201/202、203/204、205/206。
 */
interface SlotFill {
  member: string; no: string; ownedId: number; serial: string; card: CardSummary;
}
interface Candidate extends SlotFill { isNew: boolean }

function UnitTemplatePage({ artist, season, data, pending, error, claiming,
  syncing, onSync, onBack, onClaim }: {
  artist: Artist;
  season: string;
  data: GridDetailData | undefined;
  pending: boolean;
  error: string;
  claiming: boolean;
  syncing: boolean;
  onSync: () => void;
  onBack: () => void;
  onClaim: (args: {
    member: string; memberB?: string; ownedIds: number[]; specialNos: string[];
  }) => void;
}) {
  const isMale = artist === "idntt";
  const pairs = data?.specialPairs ?? [];
  const allNos = [...new Set(pairs.flatMap((pr) => pr.nos))];
  const members = (data?.unitMembersList ?? []).map((u) => u.member);

  // 候选卡：已领取、未锁定的 Special，逐张显示（带序列号）
  const candidates: Candidate[] = (data?.unitMembersList ?? []).flatMap((u) =>
    u.specials.flatMap((st) => st.copies
      .filter((c) => c.claimed && !c.locked)
      .map((c) => ({
        member: u.member, no: st.card.collectionNo, ownedId: c.ownedId,
        serial: c.serial, card: st.card, isNew: c.isNew,
      }))),
  );

  const [pairIdx, setPairIdx] = useState<number | null>(null);
  const [slots, setSlots] = useState<(SlotFill | null)[]>([null, null, null, null]);
  const [activeSlot, setActiveSlot] = useState<number | null>(0);
  const [filterNo, setFilterNo] = useState("all");
  const [filterMember, setFilterMember] = useState("all");

  // 默认编号组：可用材料最多的那组
  const bestPairIdx = pairs.reduce((best, _pr, i) => {
    const count = (idx: number) => candidates.filter(
      (c) => pairs[idx]?.nos.includes(c.no),
    ).length;
    return count(i) > count(best) ? i : best;
  }, 0);
  const effectivePairIdx = pairIdx ?? bestPairIdx;
  const pairNos = pairs[effectivePairIdx]?.nos ?? [];
  const slotNos = [pairNos[0] ?? "", pairNos[1] ?? "", pairNos[0] ?? "", pairNos[1] ?? ""];

  // 合成后材料被锁定、从候选里消失，槽位自动清空
  useEffect(() => {
    if (!data) return;
    const ids = new Set(candidates.map((c) => c.ownedId));
    setSlots((prev) => (prev.some((s) => s && !ids.has(s.ownedId))
      ? prev.map((s) => (s && ids.has(s.ownedId) ? s : null))
      : prev));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const frameMember = (list: (SlotFill | null)[], frame: number) =>
    list[frame * 2]?.member ?? list[frame * 2 + 1]?.member ?? null;
  const memberA = frameMember(slots, 0);
  const memberB = frameMember(slots, 1);
  const filledCount = slots.filter(Boolean).length;
  const exactUnit = memberA && memberB
    ? (data?.unitCards ?? []).find(
        (u) => u.members.includes(memberA) && u.members.includes(memberB),
      ) ?? null
    : null;
  const obtained = exactUnit
    ? (data?.combos.find((c) => c.combo === exactUnit.combo)?.obtained ?? 0)
    : 0;
  const ready = filledCount === 4 && Boolean(exactUnit);

  const focusNextEmpty = (list: (SlotFill | null)[]) => {
    const idx = list.findIndex((s) => !s);
    setActiveSlot(idx >= 0 ? idx : null);
    if (idx >= 0) {
      setFilterNo(slotNos[idx] ?? "all");
      const fm = frameMember(list, Math.floor(idx / 2));
      setFilterMember(fm ?? "all");
    }
  };

  const place = (cand: Candidate) => {
    // 点已放入的卡 = 取下
    const existing = slots.findIndex((s) => s?.ownedId === cand.ownedId);
    if (existing >= 0) {
      const next = [...slots];
      next[existing] = null;
      setSlots(next);
      setActiveSlot(existing);
      return;
    }
    // 编号不在当前组：切到那组编号重新放
    if (!pairNos.includes(cand.no)) {
      const pi = pairs.findIndex((pr) => pr.nos.includes(cand.no));
      if (pi < 0) return;
      setPairIdx(pi);
      const nos = pairs[pi]?.nos ?? [];
      const idx = nos.indexOf(cand.no);
      const next: (SlotFill | null)[] = [null, null, null, null];
      next[idx] = cand;
      setSlots(next);
      setFilterMember(cand.member);
      const empty = next.findIndex((s) => !s);
      setActiveSlot(empty >= 0 ? empty : null);
      if (empty >= 0) setFilterNo([nos[0], nos[1], nos[0], nos[1]][empty] ?? "all");
      return;
    }
    const next = [...slots];
    let target = -1;
    if (activeSlot !== null && slotNos[activeSlot] === cand.no) {
      const frame = Math.floor(activeSlot / 2);
      const other = frame * 2 + (1 - (activeSlot % 2));
      if (next[other] && next[other]?.member !== cand.member) next[other] = null;
      const otherFrame = 1 - frame;
      if (frameMember(next, otherFrame) === cand.member) {
        next[otherFrame * 2] = null;
        next[otherFrame * 2 + 1] = null;
      }
      target = activeSlot;
    } else {
      const slotInFrame = pairNos.indexOf(cand.no);
      const frames = [0, 1].sort((a, b) => {
        const score = (f: number) => (frameMember(next, f) === cand.member ? 0
          : frameMember(next, f) === null ? 1 : 2);
        return score(a) - score(b);
      });
      for (const frame of frames) {
        const idx = frame * 2 + slotInFrame;
        const fm = frameMember(next, frame);
        if (!next[idx] && (fm === null || fm === cand.member)
          && frameMember(next, 1 - frame) !== cand.member) {
          target = idx;
          break;
        }
      }
      if (target < 0) {
        // 两框都占了：同成员的框换这张，否则换第二框
        const sameFrame = [0, 1].find((f) => frameMember(next, f) === cand.member);
        const frame = sameFrame ?? 1;
        if (sameFrame === undefined) {
          next[frame * 2] = null;
          next[frame * 2 + 1] = null;
        }
        target = frame * 2 + slotInFrame;
      }
    }
    next[target] = cand;
    setSlots(next);
    focusNextEmpty(next);
  };

  const tapSlot = (idx: number) => {
    setActiveSlot(idx);
    setFilterNo(slotNos[idx] ?? "all");
    const fm = frameMember(slots, Math.floor(idx / 2));
    setFilterMember(fm ?? "all");
  };

  const clearSlot = (idx: number) => {
    const next = [...slots];
    next[idx] = null;
    setSlots(next);
    setActiveSlot(idx);
  };

  const changeFilterNo = (value: string) => {
    setFilterNo(value);
    if (value !== "all" && !pairNos.includes(value)) {
      const pi = pairs.findIndex((pr) => pr.nos.includes(value));
      if (pi >= 0) {
        setPairIdx(pi);
        setSlots([null, null, null, null]);
        setActiveSlot(0);
      }
    }
  };

  const shown = candidates
    .filter((c) => (filterNo === "all" || c.no === filterNo)
      && (filterMember === "all" || c.member === filterMember))
    .sort((a, b) => a.member.localeCompare(b.member)
      || a.no.localeCompare(b.no)
      || b.serial.localeCompare(a.serial, undefined, { numeric: true }));
  const shownCapped = shown.slice(0, 90);
  const noUnit = Boolean(data) && !data?.needsSync && (data?.unitCards.length ?? 0) === 0;

  return (
    <div>
      <div className="grid grid-cols-[1fr_auto_1fr] items-start">
        <div className="justify-self-start">
          <BackButton label="返回 Grid" onClick={onBack} />
        </div>
        <span className="mt-1 rounded-lg bg-[rgba(255,45,85,0.18)] px-3 py-1 text-sm font-semibold text-[#ff5a7a]">
          {season}
        </span>
        <span />
      </div>
      <h1 className="mt-1 flex items-center justify-center gap-2 text-center text-[26px] font-black leading-tight">
        {memberA && <MemberAvatar artist={artist} member={memberA} size={40} />}
        <span>{memberA ?? "成员1"} &amp; {memberB ?? "成员2"}</span>
        {memberB && <MemberAvatar artist={artist} member={memberB} size={40} />}
      </h1>

      <div className="mt-4 grid grid-cols-2 gap-3">
        {[0, 1].map((frame) => (
          <div key={frame}
            className="grid grid-cols-2 gap-2 rounded-3xl border border-white/10 p-2">
            {[0, 1].map((pos) => {
              const idx = frame * 2 + pos;
              const fill = slots[idx] ?? null;
              const no = slotNos[idx] ?? "";
              return (
                <div key={pos} className="relative">
                  <button type="button" aria-pressed={activeSlot === idx}
                    aria-label={fill
                      ? `${fill.member} ${no.replace(/Z$/, "")} ${fill.serial}，点选后在下方换卡`
                      : `空槽位 ${no.replace(/Z$/, "")}，点选后在下方选卡放入`}
                    onClick={() => tapSlot(idx)}
                    className={`relative block w-full overflow-hidden rounded-2xl bg-[#15181e] ${
                      activeSlot === idx
                        ? "ring-2 ring-[var(--accent)]"
                        : "ring-1 ring-white/10"
                    }`}>
                    {fill ? (
                      <>
                        <CardFace card={fill.card} />
                        <span className="absolute bottom-1.5 left-1.5 rounded-md bg-black/70 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white">
                          {fill.serial}
                        </span>
                      </>
                    ) : (
                      <span className="flex aspect-[55/85] items-center justify-center text-lg font-medium text-white/35">
                        {no.replace(/Z$/, "")}
                      </span>
                    )}
                  </button>
                  {fill && (
                    <button type="button" aria-label={`取下 ${fill.member} ${fill.serial}`}
                      onClick={() => clearSlot(idx)}
                      className="absolute -right-1.5 -top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/80 text-white ring-1 ring-white/30">
                      <X size={13} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>

      {exactUnit ? (
        <p className="mt-3 text-center text-sm text-[var(--dim)]">
          将得到 <span className="font-semibold text-[var(--text)]">
            {exactUnit.card.collectionId}
          </span>（+4 {ARTIST_THEME[artist].comoName}）
        </p>
      ) : memberA && memberB ? (
        <p className="mt-3 text-center text-sm text-[var(--red)]">
          {memberA} × {memberB} 没有 Unit，换一位成员
        </p>
      ) : null}

      <button type="button" disabled={!ready || claiming}
        aria-label={ready
          ? `合成 ${memberA} & ${memberB} Unit`
          : `还差 ${4 - filledCount} 张材料才能合成 Unit`}
        onClick={() => {
          if (!exactUnit || !memberA || !memberB) return;
          const ownedIds = slots.flatMap((s) => (s ? [s.ownedId] : []));
          if (data?.unitMode === "fixed") {
            onClaim({ member: exactUnit.combo, ownedIds, specialNos: pairNos });
          } else {
            onClaim({ member: memberA, memberB, ownedIds, specialNos: pairNos });
          }
        }}
        className="mt-3 flex w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] py-4 text-lg font-black text-white disabled:bg-[var(--surface2)] disabled:text-[var(--dim)]">
        <Sparkles size={20} />
        {claiming ? "合成中…"
          : filledCount < 4 ? `合成（还差 ${4 - filledCount} 张）`
          : !exactUnit ? "这对成员没有 Unit"
          : obtained > 0 ? `合成（第 ${obtained + 1} 次）`
          : "合成"}
      </button>
      <ErrorNote text={error} />

      {pending ? (
        <p className="py-10 text-center text-[var(--dim)]">加载中…</p>
      ) : data?.needsSync ? (
        <div className="mt-5 rounded-2xl bg-[var(--surface)] p-4 text-center">
          <DatabaseZap className="mx-auto text-[var(--accent)]" size={30} />
          <p className="mt-2 text-sm text-[var(--dim)]">
            卡目录还没同步 Unit 组合成员，同步后就能合成。
          </p>
          <button type="button" disabled={syncing} onClick={onSync}
            className="mt-3 rounded-full bg-[var(--accent)] px-5 py-2.5 font-semibold text-white disabled:opacity-50">
            {syncing ? "同步中…" : "同步卡目录"}
          </button>
        </div>
      ) : noUnit ? (
        <p className="py-10 text-center text-sm text-[var(--dim)]">
          {season} 赛季暂无 Unit Grid
        </p>
      ) : (
        <div className="-mx-4 mt-5 bg-[#101216] px-4 pb-2 pt-4">
          <div className="flex items-center gap-2.5">
            <select aria-label="Objekt编号筛选" value={filterNo}
              onChange={(e) => changeFilterNo(e.target.value)}
              className="rounded-full border border-white/15 bg-[#1c1f26] px-4 py-2.5 text-[15px] font-medium text-white outline-none">
              <option value="all">Objekt编号</option>
              {allNos.map((no) => (
                <option key={no} value={no}>{no.replace(/Z$/, "")}</option>
              ))}
            </select>
            <span className="h-6 w-px bg-white/10" aria-hidden="true" />
            <select aria-label="艺人筛选" value={filterMember}
              onChange={(e) => setFilterMember(e.target.value)}
              className="rounded-full border border-white/15 bg-[#1c1f26] px-4 py-2.5 text-[15px] font-medium text-white outline-none">
              <option value="all">艺人</option>
              {members.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </div>

          {shown.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-sm text-[var(--dim)]">
                {candidates.length === 0
                  ? `还没有可用的 Special ${isMale ? "Type" : "Class"} Objekt，先完成 Grid 或去 Shop`
                  : "这个筛选下没有卡"}
              </p>
              {candidates.length > 0 && (
                <button type="button"
                  onClick={() => { setFilterNo("all"); setFilterMember("all"); }}
                  className="mt-3 rounded-full bg-[var(--surface2)] px-5 py-2.5 font-semibold">
                  清除筛选
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="mt-4 grid grid-cols-3 gap-2.5">
                {shownCapped.map((cand) => {
                  const placed = slots.some((s) => s?.ownedId === cand.ownedId);
                  return (
                    <button key={cand.ownedId} type="button" aria-pressed={placed}
                      aria-label={`${cand.card.collectionId} ${cand.serial}${placed ? "，已放入槽位，点选取下" : "，点选放入槽位"}`}
                      onClick={() => place(cand)}
                      className="relative text-left active:scale-[0.98] transition-transform">
                      <div className={placed
                        ? "rounded-[10px] ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[#101216]"
                        : ""}>
                        <CardFace card={cand.card} />
                      </div>
                      {cand.isNew && (
                        <span className="absolute left-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-lg bg-[var(--accent)] text-xs font-bold text-white">
                          N
                        </span>
                      )}
                      {placed && (
                        <span className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent)] text-xs font-bold text-white">
                          ✓
                        </span>
                      )}
                      <span className="absolute bottom-7 left-1.5 rounded-md bg-black/70 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white">
                        {cand.serial}
                      </span>
                      <span className="mt-1 block truncate text-[11px] text-[var(--dim)]">
                        {cand.member} · {cand.no.replace(/Z$/, "")}
                      </span>
                    </button>
                  );
                })}
              </div>
              {shown.length > shownCapped.length && (
                <p className="py-3 text-center text-xs text-[var(--dim)]">
                  共 {shown.length} 张，只显示前 {shownCapped.length} 张，用筛选缩小范围
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
