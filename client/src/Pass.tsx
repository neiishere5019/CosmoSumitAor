import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BadgeCheck, CalendarClock, Check, ChevronRight, Crown, Lock,
  MessageCircle, RefreshCw, SendHorizonal, Sparkles, X,
} from "lucide-react";
import { actionFields } from "./fields";
import type { Actions } from "../../server/src/actions";
import { api } from "./api";
import {
  ARTIST_LABEL, ARTIST_THEME, BackButton, CardTile, ErrorNote, MemberAvatar,
  SectionTitle, useInvalidateAll, useNav, type Artist,
} from "./ui";

const FIELDS = actionFields<typeof Actions>();

type Plan = "pass" | "passplus";

function fmtShanghaiDate(ms: number): string {
  const parts = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "long", day: "numeric",
  }).format(new Date(ms));
  return parts;
}
function subMonthLabel(key: string): string {
  const [y = "", m = ""] = key.split("-");
  return `${y}年${Number(m)}月`;
}
const tierLabel = (tier: number, rosterCount: number) =>
  tier === 0 ? `全员 ${rosterCount} 人` : `${tier} 人`;
const planLabel = (plan: string) => (plan === "passplus" ? "Pass+" : "Pass");

/**
 * Pass / Pass+ 订阅页（模拟不扣费）：
 * Pass 只有成员专属频道聊天；Pass+ 聊天 + 每月每位订阅成员一张专属
 * Double Objekt（idntt 为 Event），每月当月 15 号自动发放进 Collect
 * （15 号前订阅当月 15 号领，15 号后订阅下月 15 号领），
 * 打开模拟器补领错过的月份、不重复，带 New 标志。
 */
export function PassPage({ artist }: { artist: Artist }) {
  const nav = useNav();
  const invalidate = useInvalidateAll();
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [plan, setPlan] = useState<Plan>("passplus");
  const [tier, setTier] = useState<number>(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [channelMember, setChannelMember] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const formInitFor = useRef<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const info = useQuery({
    queryKey: ["passInfo", artist],
    queryFn: () => api.passInfo({ artist }),
  });
  const data = info.data;
  const sub = data?.subscription ?? null;
  const active = sub?.status === "active";
  const roster = data?.roster ?? [];
  const showForm = !active || editing;

  useEffect(() => {
    setChannelMember(null);
    setEditing(false);
    setConfirmCancel(false);
    setError("");
    setNotice("");
    formInitFor.current = null;
  }, [artist]);

  useEffect(() => {
    if (!data || formInitFor.current === artist) return;
    formInitFor.current = artist;
    if (data.subscription?.status === "active") {
      setPlan(data.subscription.plan === "passplus" ? "passplus" : "pass");
      setTier(data.subscription.tier);
      setSelected(data.subscription.members);
    } else {
      setPlan("passplus");
      setTier(1);
      setSelected([]);
    }
  }, [data, artist]);

  const channel = useQuery({
    queryKey: ["passChannel", artist, channelMember],
    queryFn: () => api.passChannel({ artist, member: channelMember ?? "" }),
    enabled: Boolean(channelMember),
  });
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ block: "end" });
  }, [channel.data?.messages.length, channelMember]);

  const subscribe = useMutation({
    mutationFn: () => api.subscribePass({
      artist, plan, tier,
      members: tier === 0 ? roster : selected,
    }),
    onSuccess: (r) => {
      setError("");
      setEditing(false);
      setConfirmCancel(false);
      setSelected(r.members);
      setNotice(r.plan === "passplus" && r.nextIssueAt
        ? `已订阅 ${tierLabel(r.tier, roster.length)} Pass+（模拟不扣费）。每位成员一张专属${artist === "idntt" ? " Event" : " Double"} Objekt，${fmtShanghaiDate(r.nextIssueAt)}自动发放进 Collect，之后每月 15 号自动领。`
        : `已订阅 ${tierLabel(r.tier, roster.length)} Pass（模拟不扣费），成员专属频道已解锁。`);
      invalidate();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "订阅失败"),
  });
  const cancel = useMutation({
    mutationFn: () => api.cancelPass({ artist }),
    onSuccess: (r) => {
      setError("");
      setConfirmCancel(false);
      setEditing(false);
      setNotice(r.pendingCount > 0
        ? `已取消自动续订。已生成权益的 ${r.pendingCount} 张 Pass+ 专属卡仍会在最近一个 15 号照常发放进 Collect，之后月份不再发放。`
        : "已取消订阅，频道聊天已关闭。");
      invalidate();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "取消失败"),
  });
  const sync = useMutation({
    mutationFn: () => api.syncCatalog({}),
    onSuccess: () => { setError(""); invalidate(); },
    onError: (e) => setError(e instanceof Error ? e.message : "同步失败"),
  });
  const send = useMutation({
    mutationFn: () => api.sendPassMessage({
      artist, member: channelMember ?? "", body: draft.trim(),
    }),
    onSuccess: (r) => {
      setDraft("");
      setError("");
      queryClient.setQueryData(["passChannel", artist, channelMember], (prev: unknown) => {
        const p = prev as { subscribed: boolean; plan: string | null } | undefined;
        return { subscribed: p?.subscribed ?? true, plan: p?.plan ?? null, messages: r.messages };
      });
      void queryClient.invalidateQueries({ queryKey: ["passInfo", artist] });
    },
    onError: (e) => {
      // 消息本身已保存进频道，回复失败时清空输入并刷新记录，避免重复发送
      setError(e instanceof Error ? e.message : "发送失败");
      setDraft("");
      void queryClient.invalidateQueries({ queryKey: ["passChannel", artist, channelMember] });
    },
  });

  const needCount = tier === 0 ? roster.length : tier;
  const chosenCount = tier === 0 ? roster.length : selected.length;
  const canSubscribe = Boolean(data) && chosenCount === needCount && needCount > 0;
  const subscribedChannels = (data?.channels ?? []).filter((c) => c.subscribed);
  const pendingByMonth = new Map<string, NonNullable<typeof data>["pending"]>();
  for (const p of data?.pending ?? []) {
    pendingByMonth.set(p.subMonth, [...(pendingByMonth.get(p.subMonth) ?? []), p]);
  }

  const toggleMember = (member: string) => {
    if (tier === 0) return;
    setSelected((prev) => {
      if (prev.includes(member)) return prev.filter((m) => m !== member);
      if (prev.length >= tier) return prev;
      return [...prev, member];
    });
  };
  const pickTier = (t: number) => {
    setTier(t);
    if (t !== 0) setSelected((prev) => prev.slice(0, t));
  };

  if (channelMember) {
    const messages = channel.data?.messages ?? [];
    return (
      <div>
        <BackButton label="返回 Pass / Pass+" onClick={() => setChannelMember(null)} />
        <header className="flex items-center gap-3 rounded-3xl bg-[var(--surface)] p-4">
          <MemberAvatar artist={artist} member={channelMember} size={52} />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-lg font-black">{channelMember} 专属频道</h1>
            <p className="text-sm text-[var(--dim)]">
              {ARTIST_LABEL[artist]} · {planLabel(channel.data?.plan ?? sub?.plan ?? "pass")} 订阅中 · 模拟频道
            </p>
          </div>
          <span className="shrink-0 rounded-full bg-[rgba(61,214,140,0.16)] px-3 py-1.5 text-xs font-bold text-[var(--green)]">
            已解锁
          </span>
        </header>
        <ErrorNote text={error} />
        {channel.isPending && <p className="py-10 text-center text-[var(--dim)]">加载频道…</p>}
        {channel.data && !channel.data.subscribed && (
          <section className="mt-4 rounded-3xl bg-[var(--surface)] p-5 text-center">
            <Lock className="mx-auto text-[var(--dim)]" size={30} />
            <p className="mt-2 font-bold">还没订阅 {channelMember}</p>
            <p className="mt-1 text-sm text-[var(--dim)]">
              订阅 Pass 或 Pass+ 并选上 {channelMember}，就能进专属频道聊天。
            </p>
            <button type="button" onClick={() => setChannelMember(null)}
              className="mt-4 rounded-full bg-[var(--accent)] px-6 py-3 font-bold text-white">
              去订阅
            </button>
          </section>
        )}
        {channel.data?.subscribed && (
          <>
            <div className="mt-4 space-y-3 pb-2" aria-label={`${channelMember} 频道消息`}>
              {messages.map((m) => m.sender === "system" ? (
                <p key={m.id} className="mx-auto w-fit max-w-full rounded-full bg-[var(--surface2)] px-3.5 py-1.5 text-center text-xs text-[var(--dim)]">
                  {m.body}
                </p>
              ) : m.sender === "me" ? (
                <div key={m.id} className="flex justify-end">
                  <p className="max-w-[78%] whitespace-pre-wrap break-words rounded-3xl rounded-br-lg bg-[var(--accent)] px-4 py-2.5 text-[15px] leading-relaxed text-white">
                    {m.body}
                  </p>
                </div>
              ) : (
                <div key={m.id} className="flex items-end gap-2">
                  <MemberAvatar artist={artist} member={channelMember} size={34} />
                  <div className="max-w-[78%]">
                    <p className="mb-0.5 text-xs font-semibold text-[var(--dim)]">{channelMember}</p>
                    <p className="whitespace-pre-wrap break-words rounded-3xl rounded-bl-lg bg-[var(--surface2)] px-4 py-2.5 text-[15px] leading-relaxed">
                      {m.body}
                    </p>
                  </div>
                </div>
              ))}
              {send.isPending && (
                <div className="flex items-end gap-2" aria-label={`${channelMember} 正在输入`}>
                  <MemberAvatar artist={artist} member={channelMember} size={34} />
                  <p className="rounded-3xl rounded-bl-lg bg-[var(--surface2)] px-4 py-2.5 text-[15px] text-[var(--dim)]">
                    正在输入…
                  </p>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>
            <form
              className="sticky bottom-0 z-30 -mx-1 flex items-center gap-2 bg-[rgba(0,0,0,0.94)] px-1 pb-2 pt-2 backdrop-blur"
              onSubmit={(e) => {
                e.preventDefault();
                if (!draft.trim()) { setError("先写点什么再发送"); return; }
                send.mutate();
              }}
            >
              <label htmlFor="pass-message" className="sr-only">给 {channelMember} 发消息</label>
              <input
                {...FIELDS.sendPassMessage.body}
                id="pass-message"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={`给 ${channelMember} 发消息…`}
                className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-[15px] outline-none focus:border-[var(--accent)]"
              />
              <button type="submit" disabled={send.isPending}
                aria-label={`发送消息给 ${channelMember}`}
                className="flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 py-3 font-bold text-white disabled:opacity-50">
                <SendHorizonal size={17} /> 发送
              </button>
            </form>
          </>
        )}
      </div>
    );
  }

  return (
    <div>
      <h1 className="flex items-center gap-2 text-xl font-black">
        <Crown size={22} className="text-[var(--gold)]" />
        Pass / Pass+ · {ARTIST_LABEL[artist]}
      </h1>
      <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
        模拟订阅，不扣费。Pass 只有成员专属频道聊天；Pass+ 聊天之外，每月每位
        订阅成员一张专属{artist === "idntt" ? " Event" : " Double"} Objekt，
        每月当月 15 号自动发放进 Collect：15 号前订阅当月 15 号领，15 号后订阅
        下月 15 号领（打开模拟器补领错过月份、不重复，带 New 标志）。
      </p>
      <ErrorNote text={error} />
      {notice && (
        <p role="status" className="mt-3 rounded-2xl bg-[rgba(61,214,140,0.12)] px-4 py-3 text-sm leading-relaxed text-[var(--green)]">
          {notice}
        </p>
      )}
      {info.isPending && <p className="py-12 text-center text-[var(--dim)]">加载订阅状态…</p>}
      {info.error && (
        <div className="py-10 text-center">
          <p className="font-semibold">加载失败</p>
          <button type="button" onClick={() => info.refetch()}
            className="mt-3 rounded-full bg-[var(--accent)] px-5 py-2.5 font-semibold text-white">
            重新加载
          </button>
        </div>
      )}

      {data && data.grantedNow > 0 && (
        <section className="mt-4 rounded-3xl border border-[rgba(255,194,75,0.5)] bg-[rgba(255,194,75,0.1)] p-4">
          <p className="flex items-center gap-2 font-bold">
            <Sparkles size={18} className="text-[var(--gold)]" />
            已自动领取 {data.grantedNow} 张 Pass+ 专属卡进 Collect
          </p>
          <button type="button" onClick={() => nav.go("collect")}
            className="mt-3 rounded-full bg-[var(--accent)] px-5 py-2.5 font-bold text-white">
            去 Collect 看 New 卡
          </button>
        </section>
      )}
      {data && data.pendingDue > 0 && (
        <section className="mt-4 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <p className="flex items-center gap-2 font-bold">
            <CalendarClock size={18} className="text-[var(--gold)]" />
            有 {data.pendingDue} 张 Pass+ 卡已到发放日
          </p>
          <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
            同步卡目录识别本月专属套装后立即补领进 Collect；没有专属卡面就发自制团体标志卡，不会重复发放。
          </p>
          <button type="button" disabled={sync.isPending} onClick={() => sync.mutate()}
            className="mt-3 flex items-center gap-2 rounded-full bg-[var(--accent)] px-5 py-2.5 font-bold text-white disabled:opacity-50">
            <RefreshCw size={16} className={sync.isPending ? "animate-spin" : ""} />
            {sync.isPending ? "同步中…" : "同步目录并补领"}
          </button>
        </section>
      )}

      {data && active && sub && (
        <section className="mt-4 rounded-3xl p-5"
          style={{ background: ARTIST_THEME[artist].soft, border: `1px solid ${ARTIST_THEME[artist].accent}66` }}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="flex items-center gap-1.5 text-lg font-black">
                <BadgeCheck size={20} className="text-[var(--green)]" />
                {tierLabel(sub.tier, roster.length)} {planLabel(sub.plan)} 订阅中
              </p>
              <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
                {sub.plan === "passplus"
                  ? data.nextIssueAt
                    ? `下次发放 ${fmtShanghaiDate(data.nextIssueAt)}：${sub.members.length} 位成员各一张专属${artist === "idntt" ? " Event" : " Double"} Objekt，自动进 Collect`
                    : "每月 15 号自动发放专属卡进 Collect"
                  : "成员专属频道聊天已解锁（Pass 不发 Objekt）"}
              </p>
            </div>
            <span className="shrink-0 rounded-full bg-[var(--accent)] px-3 py-1.5 text-xs font-black text-white">
              {planLabel(sub.plan)}
            </span>
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {sub.members.map((m) => (
              <span key={m} className="flex items-center gap-1.5 rounded-full bg-black/30 py-1 pl-1 pr-2.5 text-sm font-semibold">
                <MemberAvatar artist={artist} member={m} size={22} /> {m}
              </span>
            ))}
          </div>
          {!editing && (
            <div className="mt-4 flex gap-2">
              <button type="button" onClick={() => { setEditing(true); setConfirmCancel(false); }}
                className="flex-1 rounded-full bg-[var(--accent)] py-3 font-bold text-white">
                更换档位 / 成员
              </button>
              {!confirmCancel ? (
                <button type="button" onClick={() => setConfirmCancel(true)}
                  className="rounded-full bg-[var(--surface2)] px-5 py-3 font-bold">
                  取消订阅
                </button>
              ) : (
                <button type="button" disabled={cancel.isPending} onClick={() => cancel.mutate()}
                  className="rounded-full bg-[var(--red)] px-5 py-3 font-bold text-white disabled:opacity-50">
                  {cancel.isPending ? "取消中…" : "确认取消"}
                </button>
              )}
            </div>
          )}
          {confirmCancel && !editing && (
            <p className="mt-2 text-sm text-[var(--dim)]">
              取消后频道聊天关闭；已生成权益的本期 Pass+ 卡仍在最近一个 15 号照常发放。
              <button type="button" onClick={() => setConfirmCancel(false)}
                className="ml-2 font-bold text-[var(--accent)]">不取消了</button>
            </p>
          )}
        </section>
      )}
      {data && sub && !active && (
        <p className="mt-4 rounded-2xl bg-[var(--surface)] px-4 py-3 text-sm text-[var(--dim)]">
          上次订阅的 {tierLabel(sub.tier, roster.length)} {planLabel(sub.plan)} 已取消。
          {data.pending.length > 0
            ? `还有 ${data.pending.length} 张已生成权益的 Pass+ 卡会在最近一个 15 号照常发放。`
            : "重新订阅即可恢复频道与每月专属卡。"}
        </p>
      )}

      {data && showForm && (
        <>
          <SectionTitle>{active ? "更换订阅" : "选择订阅"}</SectionTitle>
          <div className="grid grid-cols-2 gap-2.5" role="radiogroup" aria-label="选择 Pass 或 Pass+">
            {([
              {
                id: "pass" as Plan, title: "Pass",
                desc: "只有成员专属频道聊天，不发 Objekt",
              },
              {
                id: "passplus" as Plan, title: "Pass+",
                desc: `频道聊天 + 每月每位成员一张专属${artist === "idntt" ? " Event" : " Double"} Objekt，每月 15 号发放`,
              },
            ]).map((opt) => (
              <button key={opt.id} type="button" role="radio" aria-checked={plan === opt.id}
                aria-label={`选择 ${opt.title}：${opt.desc}`}
                onClick={() => setPlan(opt.id)}
                className={`rounded-3xl p-4 text-left transition-transform active:scale-[0.99] ${
                  plan === opt.id
                    ? "bg-[rgba(124,61,255,0.22)] ring-2 ring-[var(--accent)]"
                    : "bg-[var(--surface)] ring-1 ring-[var(--border)]"
                }`}>
                <span className="flex items-center justify-between font-black">
                  {opt.title}
                  {plan === opt.id && <Check size={18} className="text-[var(--accent)]" />}
                </span>
                <span className="mt-1 block text-[13px] leading-relaxed text-[var(--dim)]">{opt.desc}</span>
                <span className="mt-2 block text-xs font-bold text-[var(--green)]">模拟不扣费</span>
              </button>
            ))}
          </div>

          <SectionTitle>档位</SectionTitle>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="选择订阅档位">
            {data.tiers.map((t) => (
              <button key={t} type="button" role="radio" aria-checked={tier === t}
                aria-label={`档位 ${tierLabel(t, roster.length)}`}
                onClick={() => pickTier(t)}
                className={`rounded-full px-4 py-2.5 font-bold ${
                  tier === t ? "bg-[var(--accent)] text-white" : "bg-[var(--surface)] text-[var(--dim)]"
                }`}>
                {tierLabel(t, roster.length)}
              </button>
            ))}
          </div>

          <SectionTitle right={
            <span className={`text-sm font-bold ${chosenCount === needCount ? "text-[var(--green)]" : "text-[var(--gold)]"}`}>
              已选 {chosenCount} / {needCount} 人
            </span>
          }>
            {tier === 0 ? "全员成员" : `选择 ${tier} 位成员`}
          </SectionTitle>
          <div className="grid grid-cols-4 gap-2">
            {roster.map((member) => {
              const isSelected = tier === 0 || selected.includes(member);
              const full = tier !== 0 && !isSelected && selected.length >= tier;
              return (
                <button key={member} type="button" disabled={tier === 0}
                  aria-pressed={isSelected}
                  aria-label={`${isSelected ? "已选" : "选择"} ${member}${full ? "，档位已满" : ""}`}
                  onClick={() => toggleMember(member)}
                  className={`relative flex flex-col items-center gap-1.5 rounded-2xl px-1 py-3 transition-transform active:scale-[0.97] ${
                    isSelected
                      ? "bg-[rgba(124,61,255,0.22)] ring-2 ring-[var(--accent)]"
                      : "bg-[var(--surface)] ring-1 ring-[var(--border)]"
                  } ${full ? "opacity-45" : ""}`}>
                  <MemberAvatar artist={artist} member={member} size={46} />
                  <span className="w-full truncate text-center text-xs font-semibold">{member}</span>
                  {isSelected && (
                    <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-[var(--accent)] text-white">
                      <Check size={12} strokeWidth={3.5} />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {tier !== 0 && chosenCount < needCount && (
            <p className="mt-2 text-sm text-[var(--gold)]">
              还差 {needCount - chosenCount} 位成员，选满才能订阅这个档位。
            </p>
          )}

          <div className="sticky bottom-0 z-30 -mx-1 mt-4 flex gap-2 bg-[rgba(0,0,0,0.94)] px-1 pb-2 pt-2 backdrop-blur">
            {active && editing && (
              <button type="button" onClick={() => {
                setEditing(false);
                if (sub) {
                  setPlan(sub.plan === "passplus" ? "passplus" : "pass");
                  setTier(sub.tier);
                  setSelected(sub.members);
                }
              }}
                className="flex items-center gap-1 rounded-full bg-[var(--surface2)] px-4 py-3.5 font-bold">
                <X size={16} /> 取消更换
              </button>
            )}
            <button type="button" disabled={!canSubscribe || subscribe.isPending}
              onClick={() => subscribe.mutate()}
              aria-label={active
                ? `保存更换为 ${tierLabel(tier, roster.length)} ${planLabel(plan)}`
                : `订阅 ${tierLabel(tier, roster.length)} ${planLabel(plan)}，模拟不扣费`}
              className="flex-1 rounded-full bg-[var(--accent)] py-3.5 text-[16px] font-black text-white disabled:opacity-45">
              {subscribe.isPending
                ? "保存中…"
                : active
                  ? `保存更换 · ${tierLabel(tier, roster.length)} ${planLabel(plan)}`
                  : `订阅 ${tierLabel(tier, roster.length)} ${planLabel(plan)} · 不扣费`}
            </button>
          </div>
          {plan === "passplus" && (
            <p className="mt-1 text-center text-[13px] text-[var(--dim)]">
              订阅后最近一个 15 号（{fmtShanghaiDate(data.nextIssueAt ?? Date.now())}）
              自动发放进 Collect，之后每月 15 号自动领
            </p>
          )}
        </>
      )}

      {data && subscribedChannels.length > 0 && (
        <>
          <SectionTitle>成员专属频道</SectionTitle>
          <div className="space-y-2">
            {subscribedChannels.map((c) => (
              <button key={c.member} type="button"
                aria-label={`进入 ${c.member} 专属频道聊天`}
                onClick={() => setChannelMember(c.member)}
                className="flex w-full items-center gap-3 rounded-2xl bg-[var(--surface)] p-3.5 text-left active:scale-[0.99] transition-transform">
                <MemberAvatar artist={artist} member={c.member} size={46} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 font-bold">
                    {c.member}
                    <MessageCircle size={15} className="text-[var(--accent)]" />
                  </span>
                  <span className="block truncate text-sm text-[var(--dim)]">
                    {c.lastBody ?? "点开进入专属频道聊天"}
                  </span>
                </span>
                <ChevronRight size={18} className="shrink-0 text-[var(--dim)]" />
              </button>
            ))}
          </div>
        </>
      )}

      {data && data.pending.length > 0 && (
        <>
          <SectionTitle>待发放的 Pass+ 专属卡</SectionTitle>
          <div className="space-y-2">
            {[...pendingByMonth.entries()].map(([month, list]) => (
              <div key={month} className="rounded-2xl bg-[var(--surface)] p-4">
                <p className="flex items-center gap-2 font-bold">
                  <CalendarClock size={17} className="text-[var(--gold)]" />
                  {fmtShanghaiDate(list[0]?.issueAt ?? Date.now())}发放 · {subMonthLabel(month)}期
                </p>
                <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
                  {list.map((p) => p.member).join("、")}，共 {list.length} 张，
                  {list[0]?.due ? "已到发放日，同步目录后补领进 Collect（无专属卡面发自制团体标志卡）" : "到日打开模拟器自动进 Collect"}
                </p>
              </div>
            ))}
          </div>
        </>
      )}

      {data?.latestSet && (
        <>
          <SectionTitle>
            最近一期 Pass+ 专属卡 · {subMonthLabel(data.latestSet.subMonth)}15日发放
          </SectionTitle>
          <p className="-mt-1 mb-2.5 text-sm text-[var(--dim)]">
            {data.latestSet.season} {data.latestSet.collectionNo} 专属套装
            {active && sub?.plan === "passplus" ? "（显示你订阅成员的卡面）" : ""}
          </p>
          <div className="grid grid-cols-4 gap-2.5">
            {data.latestSet.cards.map((card) => (
              <CardTile key={card.slug} card={card} />
            ))}
          </div>
        </>
      )}

      {data && data.history.length > 0 && (
        <>
          <SectionTitle>已领取的 Pass+ 专属卡</SectionTitle>
          <div className="grid grid-cols-4 gap-2.5">
            {data.history.map((h, i) => h.card ? (
              <div key={`${h.subMonth}-${h.member}-${i}`}>
                <CardTile card={h.card} newCount={h.isNew ? 1 : 0} />
                <p className="mt-1 truncate text-center text-[11px] text-[var(--dim)]">
                  {subMonthLabel(h.subMonth)}15日 · {h.member}{h.card.slug.startsWith("passplus-logo-") ? " · 自制团体标志卡" : ""}
                </p>
              </div>
            ) : null)}
          </div>
        </>
      )}

      <section className="mt-7 rounded-3xl bg-[var(--surface)] p-4 text-[13px] leading-relaxed text-[var(--dim)]">
        <h2 className="mb-1.5 text-sm font-bold text-[var(--text)]">发放规则</h2>
        <ul className="list-disc space-y-1 pl-4">
          <li>Pass 只有成员专属频道聊天；Pass+ 每位订阅成员每月一张专属{artist === "idntt" ? " Event" : " Double"} Objekt。</li>
          <li>每月当月 15 号发卡（不是次月）：15 号前（含 15 号）订阅当月 15 号领，15 号后订阅下月 15 号领，之后每月 15 号自动领。直接进 Collect，带 New 标志，可传送，每张 +2 COMO。</li>
          <li>错过 15 号没打开也没关系：下次打开自动补领所有错过月份，同一月同一成员只发一张。</li>
          <li>取消自动续订后，已生成权益的本期卡照常发放，之后月份不再发。</li>
          <li>
            卡面用 Objekt.top 目录中的 Pass+ 专属编号（如 tripleS Cream02 358Z / 362Z / 376Z、
            Divine02 321Z），新月份按 15 号上架的专属套装自动识别。没有 Pass+ 专属卡面时，
            自制一张团体标志卡发放：卡面为{artist === "triples" ? " tripleS" : artist === "artms" ? " ARTMS" : " idntt"} 团体标志，
            卡边和卡背都是该成员的官方应援色。
          </li>
        </ul>
      </section>
    </div>
  );
}
