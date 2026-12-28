import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Coins, Gift, Vote, ArrowUpRight, ArrowDownLeft, Check } from "lucide-react";
import { api } from "./api";
import {
  ARTIST_LABEL, ARTIST_THEME, CardFace, ComoRules, ErrorNote, fmtTime,
  useInvalidateAll, useNav, type Artist,
} from "./ui";

export function InboxPage({ artist }: { artist: Artist }) {
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const invalidate = useInvalidateAll();
  const nav = useNav();
  const inbox = useQuery({
    queryKey: ["inbox", artist],
    queryFn: () => api.inboxList({ artist }),
  });
  const claim = useMutation({
    mutationFn: (transferId: number) => api.claimInbox({ transferId }),
    onSuccess: () => { setError(""); setMsg("已领取，直接进入 Collect"); invalidate(); },
    onError: (e) => setError(e instanceof Error ? e.message : "领取失败"),
  });
  const claimAll = useMutation({
    mutationFn: () => api.claimAllInbox({ artist }),
    onSuccess: (data) => { setError(""); setMsg(`领取了 ${data.claimed} 张赠卡，已直接进入 Collect`); invalidate(); },
    onError: (e) => setError(e instanceof Error ? e.message : "领取失败"),
  });
  const items = inbox.data?.items ?? [];
  const [expandedStack, setExpandedStack] = useState<string | null>(null);
  // 重复赠卡叠摞：同卡种 + 同赠送者合并
  const stacks = new Map<string, typeof items>();
  for (const item of items) {
    const key = `${item.card.slug}|${item.nickname}`;
    stacks.set(key, [...(stacks.get(key) ?? []), item]);
  }
  const claimStack = useMutation({
    mutationFn: async (ids: number[]) => {
      for (const id of ids) await api.claimInbox({ transferId: id });
      return ids.length;
    },
    onSuccess: (n) => { setError(""); setMsg(`领取了 ${n} 张赠卡，已直接进入 Collect`); invalidate(); },
    onError: (e) => setError(e instanceof Error ? e.message : "领取失败"),
  });

  return (
    <div>
      <h1 className="text-xl font-bold">{ARTIST_LABEL[artist]} 收件箱</h1>
      <p className="mt-1 text-sm text-[var(--dim)]">
        只显示 {ARTIST_LABEL[artist]} 的待领取赠卡。模拟器没有系统预置赠卡，
        第一张卡从关注团体领取 Welcome、或在 Shop 无限购买开包获得。
      </p>
      {msg && <p role="status" className="mt-3 rounded-lg bg-[rgba(61,214,140,0.12)] px-3 py-2 text-sm text-[var(--green)]">{msg}</p>}
      <ErrorNote text={error} />
      {inbox.isPending && <p className="py-10 text-center text-[var(--dim)]">加载收件箱…</p>}
      {inbox.data && items.length === 0 && (
        <div className="py-10 text-center">
          <p className="text-sm text-[var(--dim)]">{ARTIST_LABEL[artist]} 收件箱是空的。</p>
          <button type="button" onClick={() => nav.go("profile", "shop")}
            className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 font-semibold text-white">
            去 Shop 开包
          </button>
        </div>
      )}
      <div className="mt-4 space-y-3">
        {[...stacks.entries()].map(([key, stack]) => {
          const item = stack[0];
          if (!item) return null;
          const expanded = expandedStack === key;
          return (
            <div key={key} className="rounded-2xl bg-[var(--surface)] p-3">
              <div className="flex items-center gap-3">
                <button type="button"
                  aria-label={stack.length > 1
                    ? `${item.card.collectionId}，共 ${stack.length} 张叠在一起`
                    : item.card.collectionId}
                  onClick={() => nav.openDetail(item.card.slug)}
                  className="relative w-14 shrink-0">
                  {stack.length > 1 && (
                    <>
                      <span aria-hidden="true" className="absolute inset-0 translate-x-[4px] translate-y-[4px] rotate-[2.5deg] rounded-[10px] bg-[var(--surface2)] ring-1 ring-white/15" />
                      <span aria-hidden="true" className="absolute inset-0 translate-x-[2px] translate-y-[2px] rotate-[1.2deg] rounded-[10px] bg-[var(--surface)] ring-1 ring-white/20" />
                    </>
                  )}
                  <span className="relative block"><CardFace card={item.card} unclaimed /></span>
                  {stack.length > 1 && (
                    <span className="absolute -right-1 -top-1 rounded-full bg-[var(--gold)] px-1.5 py-0.5 text-[10px] font-bold leading-none text-black">
                      ×{stack.length}
                    </span>
                  )}
                </button>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">
                    {item.card.collectionId}
                    {stack.length > 1 ? ` ×${stack.length}` : ""}
                  </p>
                  <p className="flex items-center gap-1 text-xs text-[var(--dim)]">
                    <Gift size={12} /> {item.nickname} · {fmtTime(item.createdAt)}
                  </p>
                  <p className="text-xs text-[var(--dim)]">
                    {item.card.class} Class · {ARTIST_LABEL[item.card.artist] ?? item.card.artist}
                    {stack.length === 1 ? ` · ${item.serial}` : ` · ${stack.length} 张序列号`}
                  </p>
                  {stack.length > 1 && (
                    <button type="button" aria-expanded={expanded}
                      aria-label={`${expanded ? "收起" : "展开"} ${item.card.collectionId} 叠摞序列号`}
                      onClick={() => setExpandedStack(expanded ? null : key)}
                      className="mt-1 text-xs font-semibold text-[var(--accent)]">
                      {expanded ? "收起序列号" : "展开看每张序列号"}
                    </button>
                  )}
                </div>
                <button type="button" disabled={claim.isPending || claimStack.isPending}
                  aria-label={stack.length > 1 ? `领取 ${item.card.collectionId} 全部 ${stack.length} 张` : `领取 ${item.card.collectionId}`}
                  onClick={() => stack.length > 1
                    ? claimStack.mutate(stack.map((x) => x.id))
                    : claim.mutate(item.id)}
                  className="shrink-0 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                  {stack.length > 1 ? `领取 ×${stack.length}` : "领取"}
                </button>
              </div>
              {expanded && stack.length > 1 && (
                <ul className="mt-3 space-y-1.5">
                  {stack.map((x) => (
                    <li key={x.id} className="flex items-center justify-between gap-2 rounded-xl bg-[var(--surface2)] px-3 py-2 text-sm">
                      <span className="font-mono text-[13px]">{x.serial}</span>
                      <span className="text-xs text-[var(--dim)]">{fmtTime(x.createdAt)}</span>
                      <button type="button" disabled={claim.isPending}
                        aria-label={`领取 ${x.card.collectionId} ${x.serial}`}
                        onClick={() => claim.mutate(x.id)}
                        className="shrink-0 rounded-full bg-[var(--accent)] px-3 py-1 text-xs font-semibold text-white disabled:opacity-50">
                        领取这张
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
      {items.length > 1 && (
        <div className="sticky bottom-3 z-30 mt-4 rounded-[28px] bg-[rgba(0,0,0,0.88)] p-1.5 shadow-2xl backdrop-blur">
          <button type="button" disabled={claimAll.isPending} onClick={() => claimAll.mutate()}
            className="w-full rounded-full bg-[var(--accent)] py-3.5 font-bold text-white disabled:opacity-50">
            全部领取（{items.length} 张）
          </button>
        </div>
      )}
    </div>
  );
}

export function HistoryPage({ artist }: { artist: Artist }) {
  const nav = useNav();
  const history = useQuery({
    queryKey: ["transfers", artist],
    queryFn: () => api.transferHistory({ artist }),
  });
  const items = history.data?.items ?? [];
  return (
    <div>
      <h1 className="text-xl font-bold">{ARTIST_LABEL[artist]} 传送记录</h1>
      <p className="mt-1 text-sm text-[var(--dim)]">
        只显示 {ARTIST_LABEL[artist]} 的模拟传送，不连接真实 Cosmo。
        已获得的 {ARTIST_THEME[artist].comoName} 在传送后保留。
      </p>
      {history.isPending && <p className="py-10 text-center text-[var(--dim)]">加载记录…</p>}
      {history.data && items.length === 0 && (
        <p className="py-10 text-center text-sm text-[var(--dim)]">还没有 {ARTIST_LABEL[artist]} 传送记录。</p>
      )}
      <div className="mt-4 space-y-2.5">
        {items.map((item) => (
          <div key={item.id} className="flex items-center gap-3 rounded-2xl bg-[var(--surface)] p-3">
            {item.card ? (
              <button type="button" aria-label={item.collectionId}
                onClick={() => item.card && nav.openDetail(item.card.slug)} className="w-11 shrink-0">
                <CardFace card={item.card} />
              </button>
            ) : (
              <div className="flex aspect-[55/85] w-11 shrink-0 items-center justify-center rounded-[10px] bg-[var(--surface2)] text-[10px] text-[var(--dim)]">卡</div>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{item.collectionId}</p>
              <p className="flex items-center gap-1 text-xs text-[var(--dim)]">
                {item.direction === "out" ? (
                  <><ArrowUpRight size={12} className="text-[var(--gold)]" /> 传送给 {item.nickname}</>
                ) : (
                  <><ArrowDownLeft size={12} className="text-[var(--green)]" /> 收到自 {item.nickname}</>
                )}
                {" · "}{item.serial} · {fmtTime(item.createdAt)}
              </p>
            </div>
            <span className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-semibold ${
              item.status === "pending"
                ? "bg-[var(--surface2)] text-[var(--accent)]"
                : "bg-[var(--surface2)] text-[var(--dim)]"
            }`}>
              {item.status === "pending" ? "待领取" : item.status === "claimed" ? "已领取" : "已传送"}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

const VOTE_AMOUNTS = [1, 5, 10, 50];

export function GravityPage({ artist, como }: { artist: Artist; como: number }) {
  const [amount, setAmount] = useState(1);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const invalidate = useInvalidateAll();
  const polls = useQuery({
    queryKey: ["gravity", artist],
    queryFn: () => api.gravityList({ artist }),
  });
  const vote = useMutation({
    mutationFn: (args: { pollId: number; optionIdx: number }) =>
      api.gravityVote({ ...args, como: amount }),
    onSuccess: (data) => {
      setError("");
      setMsg(`投票成功，剩余 ${data.comoLeft.toLocaleString()} ${ARTIST_THEME[artist].comoName}`);
      invalidate();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "投票失败"),
  });

  return (
    <div>
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold">{ARTIST_LABEL[artist]} Gravity</h1>
        <span className="flex items-center gap-1 rounded-full bg-[var(--surface)] px-3 py-1.5 text-sm font-semibold">
          <Coins size={15} className="text-[var(--gold)]" /> {como.toLocaleString()}
          <span className="text-[11px] font-medium text-[var(--dim)]">{ARTIST_THEME[artist].comoName}</span>
        </span>
      </div>
      <p className="mt-1 text-sm text-[var(--dim)]">
        模拟投票，只花 {ARTIST_THEME[artist].comoName}（与其他团体互不通用），
        1 COMO = 1 票。票数是模拟的、会随时间变化，不影响真实 Gravity。
      </p>
      {como === 0 && (
        <p className="mt-3 rounded-lg bg-[rgba(255,194,75,0.12)] px-3 py-2 text-sm text-[var(--gold)]">
          {ARTIST_THEME[artist].comoName} 为 0：关注团体领 Welcome 得 +1，
          或在 Shop 无限购买开包，新卡按 Class 规则发放 COMO。
        </p>
      )}

      <div className="sticky top-[60px] z-30 -mx-4 mt-4 flex items-center gap-2 bg-[rgba(0,0,0,0.94)] px-4 py-2 backdrop-blur">
        <span className="text-sm text-[var(--dim)]">每票投</span>
        {VOTE_AMOUNTS.map((a) => (
          <button key={a} type="button" aria-pressed={amount === a} onClick={() => setAmount(a)}
            className={`rounded-full px-3.5 py-1.5 text-sm font-semibold ${
              amount === a ? "bg-[var(--accent)] text-white" : "bg-[var(--surface)] text-[var(--dim)]"
            }`}>
            {a} COMO
          </button>
        ))}
      </div>
      {msg && <p role="status" className="mt-3 rounded-lg bg-[rgba(61,214,140,0.12)] px-3 py-2 text-sm text-[var(--green)]">{msg}</p>}
      <ErrorNote text={error} />

      {polls.isPending && <p className="py-10 text-center text-[var(--dim)]">加载模拟投票…</p>}
      {polls.data && polls.data.polls.length === 0 && (
        <p className="py-10 text-center text-sm text-[var(--dim)]">当前没有 {ARTIST_LABEL[artist]} 模拟投票。</p>
      )}
      <div className="mt-4 space-y-4">
        {(polls.data?.polls ?? []).map((poll) => {
          const max = Math.max(...poll.options.map((o) => o.votes), 1);
          return (
            <section key={poll.id} className="rounded-2xl bg-[var(--surface)] p-4">
              <div className="flex items-start justify-between gap-2">
                <h2 className="font-semibold leading-snug">{poll.title}</h2>
                <span className="shrink-0 rounded-full bg-[var(--surface2)] px-2 py-0.5 text-[11px] text-[var(--dim)]">
                  {ARTIST_LABEL[poll.artist] ?? poll.artist}
                </span>
              </div>
              <p className="mt-1 text-xs text-[var(--dim)]">
                共 {poll.totalVotes.toLocaleString()} 票 · {fmtTime(poll.endsAt)} 截止（模拟）
              </p>
              <div className="mt-3 space-y-2">
                {poll.options.map((opt, idx) => {
                  const pct = poll.totalVotes ? (opt.votes / poll.totalVotes) * 100 : 0;
                  const leading = opt.votes === max;
                  return (
                    <div key={opt.label} className="relative overflow-hidden rounded-xl bg-[var(--surface2)]">
                      <div className="absolute inset-y-0 left-0"
                        style={{
                          width: `${pct}%`,
                          background: leading ? ARTIST_THEME[artist].soft : "rgba(255,255,255,0.05)",
                        }} />
                      <div className="relative flex items-center gap-2 px-3 py-2.5">
                        <span className="min-w-0 flex-1 truncate text-sm font-medium">
                          {opt.label}
                          {opt.myVotes > 0 && (
                            <span className="ml-1.5 inline-flex items-center gap-0.5 text-xs text-[var(--gold)]">
                              <Check size={12} />我投了 {opt.myVotes}
                            </span>
                          )}
                        </span>
                        <span className="shrink-0 text-right text-xs text-[var(--dim)]">
                          {opt.votes.toLocaleString()} 票 · {pct.toFixed(1)}%
                        </span>
                        <button type="button" disabled={vote.isPending || como < amount}
                          onClick={() => vote.mutate({ pollId: poll.id, optionIdx: idx })}
                          aria-label={`给「${opt.label}」投 ${amount} ${ARTIST_THEME[artist].comoName}`}
                          className="flex shrink-0 items-center gap-1 rounded-full bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-45">
                          <Vote size={13} /> 投票
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

export function LedgerPage({ artist }: { artist: Artist }) {
  const ledger = useQuery({
    queryKey: ["ledger", artist],
    queryFn: () => api.ledgerList({ artist }),
  });
  return (
    <div>
      <h1 className="text-xl font-bold">
        {ARTIST_THEME[artist].comoName} 账单
      </h1>
      <p className="mt-1 text-sm text-[var(--dim)]">
        {ARTIST_THEME[artist].comoName} 的每一笔进出，只用于 {ARTIST_LABEL[artist]} Gravity。
      </p>
      {ledger.data && (
        <p className="mt-3 flex items-center gap-1.5 text-lg font-bold">
          <Coins size={18} className="text-[var(--gold)]" />
          {ledger.data.balance.toLocaleString()}
          <span className="text-sm font-medium text-[var(--dim)]">
            {ARTIST_THEME[artist].comoName}
          </span>
        </p>
      )}
      {ledger.isPending && <p className="py-10 text-center text-[var(--dim)]">加载账单…</p>}
      <div className="mt-4 rounded-2xl bg-[var(--surface)] px-4 py-1">
        {(ledger.data?.items ?? []).map((item) => (
          <div key={item.id} className="flex items-center justify-between gap-3 border-b border-[var(--border)] py-3 last:border-0">
            <div className="min-w-0">
              <p className="truncate text-sm">{item.reason}</p>
              <p className="text-xs text-[var(--dim)]">{fmtTime(item.createdAt)}</p>
            </div>
            <span className={`shrink-0 font-mono font-bold ${item.delta >= 0 ? "text-[var(--green)]" : "text-[var(--red)]"}`}>
              {item.delta >= 0 ? "+" : ""}{item.delta.toLocaleString()}
            </span>
          </div>
        ))}
        {ledger.data && ledger.data.items.length === 0 && (
          <p className="py-6 text-center text-sm text-[var(--dim)]">
            暂无账单。关注团体领 Welcome 或开包得卡后，这里会记录 COMO。
          </p>
        )}
      </div>
      <div className="mt-4"><ComoRules artist={artist} /></div>
    </div>
  );
}
