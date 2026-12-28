import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BadgeCheck, CheckCircle2, Clock3, CreditCard, Phone, PhoneOff,
  SendHorizonal, ShoppingBag, Sparkles, Ticket, Video,
} from "lucide-react";
import { actionFields } from "./fields";
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import {
  ARTIST_LABEL, ARTIST_THEME, BackButton, CardFace, ErrorNote, MemberAvatar,
  useInvalidateAll, useNav, type Artist,
} from "./ui";

const FIELDS = actionFields<typeof Actions>();

type EnterResult = ApiResponse<typeof api, "enterFansign">;
type RevealResult = ApiResponse<typeof api, "revealFansign">;
type Entry = EnterResult["entry"];
type Step = "platforms" | "product" | "checkout" | "order" | "result";

const fmtDate = (ms: number) => new Intl.DateTimeFormat("zh-CN", {
  month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
}).format(new Date(ms));
const fmtKrw = (n: number) => `₩${n.toLocaleString("ko-KR")}`;

/**
 * 电子卡签售（模拟，三团可玩），按粉丝真实购买流程：
 * 进平台商品页 → 选成员版本/数量（买几张 = 几次应募，数量越多
 * 中选率越高）→ 填应募信息（姓名/联系方式/通话账号）→ 下单模拟
 * 付款 → 等中选公布 → 中选按平台通话方式视频签售，落选 Objekt 照给。
 * 卡池为 Apollo 记录的该平台签售/Drop 卡（女团 Double Z / idntt
 * Event Z），下单即进 Collect；中选卡公布时才给。
 */
export function FansignPage({ artist }: { artist: Artist }) {
  const nav = useNav();
  const invalidate = useInvalidateAll();
  const queryClient = useQueryClient();
  const [step, setStep] = useState<Step>("platforms");
  const [platformId, setPlatformId] = useState<string | null>(null);
  const [member, setMember] = useState<string | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [applicantName, setApplicantName] = useState("");
  const [contact, setContact] = useState("");
  const [callAccount, setCallAccount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("信用卡");
  const [agreed, setAgreed] = useState(false);
  const [order, setOrder] = useState<EnterResult | null>(null);
  const [reveal, setReveal] = useState<RevealResult | null>(null);
  const [callEntry, setCallEntry] = useState<Entry | null>(null);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState("");
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const info = useQuery({
    queryKey: ["fansignInfo", artist],
    queryFn: () => api.fansignInfo({ artist }),
  });
  const data = info.data;
  const platform = data?.platforms.find((p) => p.id === platformId) ?? null;
  const chosenMember = member && data?.roster.includes(member)
    ? member : data?.roster[0] ?? null;
  const memberPool = platform?.memberPools.find((c) => c.member === chosenMember);
  const poolCount = memberPool?.count ?? 0;
  const winPct = platform
    ? Math.round((1 - Math.pow(1 - platform.ratePct / 100, quantity)) * 1000) / 10
    : 0;
  const unitPrice = data?.unitPriceKrw ?? 0;
  const totalPrice = unitPrice * quantity;

  useEffect(() => {
    setStep("platforms"); setPlatformId(null); setMember(null); setQuantity(1);
    setOrder(null); setReveal(null); setCallEntry(null); setError(""); setDraft("");
    setAgreed(false);
  }, [artist]);

  useEffect(() => {
    if (data?.nickname && !applicantName) setApplicantName(data.nickname);
    // 只在昵称首次加载时预填，不覆盖用户改过的内容
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.nickname]);

  const enter = useMutation({
    mutationFn: () => api.enterFansign({
      artist, platform: platform?.id ?? "", member: chosenMember ?? "", quantity,
      applicantName: applicantName.trim(), contact: contact.trim(),
      callAccount: callAccount.trim(),
      paymentMethod: paymentMethod as "信用卡" | "KakaoPay" | "PayPal",
    }),
    onSuccess: (r) => { setOrder(r); setReveal(null); setStep("order"); setError(""); invalidate(); },
    onError: (e) => setError(e instanceof Error ? e.message : "下单失败，请重试"),
  });

  const revealMut = useMutation({
    mutationFn: (entryId: number) => api.revealFansign({ entryId }),
    onSuccess: (r) => { setReveal(r); setStep("result"); setError(""); invalidate(); },
    onError: (e) => setError(e instanceof Error ? e.message : "查看公布失败，请重试"),
  });

  const chat = useQuery({
    queryKey: ["fansignChat", callEntry?.id],
    queryFn: () => api.fansignChat({ entryId: callEntry?.id ?? 0 }),
    enabled: Boolean(callEntry),
  });
  const messages = chat.data?.messages ?? [];
  const callOpen = (chat.data?.entry.callStatus ?? callEntry?.callStatus) === "open";

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length, callEntry]);

  const send = useMutation({
    mutationFn: () => api.sendFansignMessage({
      entryId: callEntry?.id ?? 0, body: draft.trim(),
    }),
    onSuccess: (r) => {
      setDraft(""); setError("");
      queryClient.setQueryData(["fansignChat", callEntry?.id],
        (prev: unknown) => prev && typeof prev === "object"
          ? { ...(prev as object), messages: r.messages } : prev);
    },
    onError: (e) => {
      setError(e instanceof Error ? e.message : "发送失败，请重试");
      void queryClient.invalidateQueries({ queryKey: ["fansignChat", callEntry?.id] });
    },
  });
  const setCall = useMutation({
    mutationFn: (open: boolean) => api.setFansignCall({
      entryId: callEntry?.id ?? 0, open,
    }),
    onSuccess: (r) => {
      setCallEntry(r.entry);
      queryClient.setQueryData(["fansignChat", r.entry.id], r);
      invalidate();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "操作失败，请重试"),
  });

  const stickyBar = "sticky bottom-0 z-30 -mx-1 mt-4 bg-[rgba(0,0,0,0.94)] px-1 pb-2 pt-2 backdrop-blur";
  const inputCls = "mt-1.5 w-full rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-[15px] outline-none focus:border-[var(--accent)]";

  // ---- 模拟视频签售通话 ----
  if (callEntry) {
    return (
      <div>
        <BackButton label="返回签售" onClick={() => { setCallEntry(null); setError(""); }} />
        <header className="rounded-3xl bg-[var(--surface)] p-4">
          <div className="flex items-center gap-3">
            <MemberAvatar artist={artist} member={callEntry.member} size={52} />
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-lg font-black">
                {callEntry.member} 视频签售
              </h1>
              <p className="text-sm text-[var(--dim)]">
                {ARTIST_LABEL[artist]} · {callEntry.platformName} · 模拟通话
              </p>
              <p className="text-xs text-[var(--dim)]">
                {callEntry.channel} · 通话时长 {callEntry.callTime}
                {callEntry.eventLabel && ` · 活动 ${callEntry.eventLabel}`}
              </p>
              {callEntry.callAccount && (
                <p className="truncate text-xs text-[var(--dim)]">
                  应募账号 {callEntry.callAccount} · {callEntry.applicantName}
                </p>
              )}
            </div>
            <span className={`flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-xs font-bold ${
              callOpen
                ? "bg-[rgba(61,214,140,0.16)] text-[var(--green)]"
                : "bg-[var(--surface2)] text-[var(--dim)]"
            }`}>
              <Video size={13} /> {callOpen ? "通话中" : "已结束"}
            </span>
          </div>
          <button type="button" disabled={setCall.isPending}
            aria-label={callOpen ? `结束与 ${callEntry.member} 的通话` : `重新接通 ${callEntry.member} 的视频签售`}
            onClick={() => setCall.mutate(!callOpen)}
            className={`mt-3 flex w-full items-center justify-center gap-2 rounded-full py-2.5 font-bold disabled:opacity-50 ${
              callOpen ? "bg-[rgba(255,90,90,0.16)] text-[var(--red)]" : "bg-[var(--accent)] text-white"
            }`}>
            {callOpen ? <PhoneOff size={17} /> : <Phone size={17} />}
            {callOpen ? "结束通话" : "重新接通"}
          </button>
        </header>
        <ErrorNote text={error} />
        {chat.isPending && <p className="py-10 text-center text-[var(--dim)]">接通中…</p>}
        {chat.error && (
          <ErrorNote text={chat.error instanceof Error ? chat.error.message : "接通失败"} />
        )}
        {chat.data && (
          <>
            <div className="mt-4 space-y-3 pb-2" aria-label={`${callEntry.member} 视频签售对话`}>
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
                  <MemberAvatar artist={artist} member={callEntry.member} size={34} />
                  <div className="max-w-[78%]">
                    <p className="mb-0.5 text-xs font-semibold text-[var(--dim)]">{callEntry.member}</p>
                    <p className="whitespace-pre-wrap break-words rounded-3xl rounded-bl-lg bg-[var(--surface2)] px-4 py-2.5 text-[15px] leading-relaxed">
                      {m.body}
                    </p>
                  </div>
                </div>
              ))}
              {send.isPending && (
                <div className="flex items-end gap-2" aria-label={`${callEntry.member} 正在说话`}>
                  <MemberAvatar artist={artist} member={callEntry.member} size={34} />
                  <p className="rounded-3xl rounded-bl-lg bg-[var(--surface2)] px-4 py-2.5 text-[15px] text-[var(--dim)]">
                    正在说话…
                  </p>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>
            {callOpen ? (
              <form
                className="sticky bottom-0 z-30 -mx-1 flex items-center gap-2 bg-[rgba(0,0,0,0.94)] px-1 pb-2 pt-2 backdrop-blur"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!draft.trim()) { setError("先说点什么再发送"); return; }
                  send.mutate();
                }}
              >
                <label htmlFor="fansign-message" className="sr-only">对 {callEntry.member} 说话</label>
                <input
                  {...FIELDS.sendFansignMessage.body}
                  id="fansign-message"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder={`对 ${callEntry.member} 说话…`}
                  className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-[15px] outline-none focus:border-[var(--accent)]"
                />
                <button type="submit" disabled={send.isPending}
                  aria-label={`发送给 ${callEntry.member}`}
                  className="flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 py-3 font-bold text-white disabled:opacity-50">
                  <SendHorizonal size={17} /> 发送
                </button>
              </form>
            ) : (
              <p className="sticky bottom-0 z-30 -mx-1 bg-[rgba(0,0,0,0.94)] px-1 pb-2 pt-2 text-center text-sm text-[var(--dim)] backdrop-blur">
                通话已结束，点上方「重新接通」可继续聊
              </p>
            )}
          </>
        )}
      </div>
    );
  }

  // ---- 中选公布结果 ----
  if (step === "result" && reveal) {
    const e = reveal.entry;
    return (
      <div>
        <BackButton label="返回签售" onClick={() => { setStep("platforms"); setOrder(null); setReveal(null); }} />
        <section className={`rounded-3xl p-5 text-center ${
          reveal.won ? "bg-[rgba(255,194,75,0.14)]" : "bg-[var(--surface)]"
        }`}>
          {reveal.won
            ? <BadgeCheck className="mx-auto text-[var(--gold)]" size={40} />
            : <Ticket className="mx-auto text-[var(--dim)]" size={40} />}
          <h1 className="mt-2 text-xl font-black">
            {reveal.won ? "🎉 中选了！" : "这次落选了"}
          </h1>
          <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
            {e.platformName} · {e.member} 版本 · 买 {e.quantity} 张 = {e.quantity} 次应募
            （中选概率 {reveal.winPct}%）
            <br />
            {reveal.won
              ? "额外中选 Objekt 已进 Collect，按平台通话方式进视频签售。"
              : "没关系，Objekt 一样给你，下单时已经全部进 Collect 了。"}
            {reveal.comoGranted > 0 && ` +${reveal.comoGranted} COMO`}
          </p>
          <div className="mx-auto mt-3 max-w-md rounded-2xl bg-[rgba(0,0,0,0.35)] p-3 text-left text-[13px] leading-relaxed text-[var(--dim)]">
            {reveal.won ? (
              <>
                <p className="font-bold text-[var(--text)]">
                  Winner Announcement✔️ {e.platformName}
                </p>
                <p className="mt-1">
                  中选公布：{e.announceWhere}。请确认应募时填写的联系方式（{e.contact}），
                  活动 안내已个别发送；视频通话通过 {e.channel} 进行
                  （账号 {e.callAccount}，{e.callTime}），活动时间 {e.eventLabel}。
                  通话开始前将进行本人确认，请准备与应募姓名（{e.applicantName}）一致的身份证件，
                  并提前 30 分钟等待；参加权利不可转让，通话中禁止录音、录像及 SNS 直播。
                </p>
              </>
            ) : (
              <>
                <p className="font-bold text-[var(--text)]">
                  당첨자 발표（中选公布）· {e.platformName}
                </p>
                <p className="mt-1">
                  本次未中选。中选者通过电脑自动抽选选出，落选时请勿提出异议；
                  应募特典 Objekt 已全部发放至 Collect，活动时间 {e.eventLabel}。
                  买得越多应募次数越多，下次可以多买几张提高中选率。
                </p>
              </>
            )}
          </div>
          {reveal.won && (
            <button type="button" onClick={() => setCallEntry(e)}
              aria-label={`进入 ${e.member} 视频签售`}
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] py-3 font-bold text-white">
              <Video size={18} /> 进入视频签售（{e.channel}）
            </button>
          )}
        </section>

        {reveal.specialCard && (
          <>
            <h2 className="mt-5 flex items-center gap-1.5 font-bold">
              <Sparkles size={17} className="text-[var(--gold)]" /> 中选额外 Objekt（Apollo 中选卡）
            </h2>
            <div className="mt-2 flex items-center gap-3 rounded-2xl bg-[var(--surface)] p-3">
              <button type="button" aria-label={`查看 ${reveal.specialCard.card.collectionId} 详情`}
                onClick={() => nav.openDetail(reveal.specialCard!.card.slug)}
                className="w-16 shrink-0">
                <CardFace card={reveal.specialCard.card} />
              </button>
              <div className="min-w-0">
                <p className="truncate font-bold">{reveal.specialCard.card.collectionId}</p>
                <p className="text-sm text-[var(--dim)]">
                  {reveal.specialCard.card.class}
                  {reveal.specialCard.serial && ` · ${reveal.specialCard.serial}`} · 已进 Collect
                </p>
              </div>
            </div>
          </>
        )}

        {order && order.entry.id === e.id && order.cards.length > 0 && (
          <>
            <h2 className="mt-5 font-bold">
              购买获得的 Objekt ×{order.cards.length}（已进 Collect）
            </h2>
            <div className="mt-2 grid grid-cols-5 gap-2">
              {order.cards.map((c, i) => (
                <button key={`${c.card.slug}-${i}`} type="button"
                  aria-label={`查看 ${c.card.collectionId} ${c.serial} 详情`}
                  onClick={() => nav.openDetail(c.card.slug)} className="text-left">
                  <CardFace card={c.card} />
                  <span className="mt-0.5 block truncate text-[10px] text-[var(--dim)]">
                    {c.card.collectionNo} {c.serial}
                  </span>
                </button>
              ))}
            </div>
          </>
        )}

        <div className={`${stickyBar} flex gap-2`}>
          <button type="button" onClick={() => nav.go("collect")}
            className="flex-1 rounded-full bg-[var(--surface2)] py-3 font-bold">
            去 Collect 看
          </button>
          <button type="button"
            onClick={() => { setStep("platforms"); setOrder(null); setReveal(null); }}
            className="flex-1 rounded-full bg-[var(--accent)] py-3 font-bold text-white">
            再买一场
          </button>
        </div>
      </div>
    );
  }

  // ---- 下单成功 · 等中选公布 ----
  if (step === "order" && order) {
    const e = order.entry;
    return (
      <div>
        <BackButton label="返回签售" onClick={() => setStep("platforms")} />
        <section className="rounded-3xl bg-[var(--surface)] p-5 text-center">
          <CheckCircle2 className="mx-auto text-[var(--green)]" size={40} />
          <h1 className="mt-2 text-xl font-black">付款完成，订单已应募</h1>
          <p className="mt-1 text-sm text-[var(--dim)]">
            订单号 {e.orderNo} · {e.paymentMethod} 模拟付款 {fmtKrw(e.totalPriceKrw)}（不真实扣费）
          </p>
        </section>

        <section aria-label="订单详情" className="mt-3 rounded-2xl bg-[var(--surface)] p-4 text-sm leading-relaxed">
          <p className="font-bold">{e.platformName} · {e.album}</p>
          <p className="mt-1 text-[var(--dim)]">
            {e.member} 版本 ×{e.quantity} 张 = {e.quantity} 次应募（中选概率 {order.winPct}%）
            <br />
            应募者 {e.applicantName} · 联系方式 {e.contact}
            <br />
            通话方式 {e.channel} · 账号 {e.callAccount}
          </p>
        </section>

        <section aria-label="等待中选公布"
          className="mt-3 rounded-2xl bg-[rgba(124,61,255,0.14)] p-4 text-sm leading-relaxed">
          <p className="flex items-center gap-1.5 font-bold">
            <Clock3 size={16} className="text-[var(--accent)]" /> 等待中选公布
          </p>
          <p className="mt-1 text-[var(--dim)]">
            公布时间 {e.announceLabel} · {e.announceWhere}。
            活动 {e.eventLabel}，中选后通过 {e.channel} 视频签售（{e.callTime}）。
            落选的话 Objekt 也照样给你，已经进 Collect 了。
          </p>
        </section>

        <h2 className="mt-5 font-bold">
          购买获得的 Objekt ×{order.cards.length}（已进 Collect）
          {order.comoGranted > 0 && ` · +${order.comoGranted} COMO`}
        </h2>
        <div className="mt-2 grid grid-cols-5 gap-2">
          {order.cards.map((c, i) => (
            <button key={`${c.card.slug}-${i}`} type="button"
              aria-label={`查看 ${c.card.collectionId} ${c.serial} 详情`}
              onClick={() => nav.openDetail(c.card.slug)} className="text-left">
              <CardFace card={c.card} />
              <span className="mt-0.5 block truncate text-[10px] text-[var(--dim)]">
                {c.card.collectionNo} {c.serial}
              </span>
            </button>
          ))}
        </div>

        <ErrorNote text={error} />
        <div className={stickyBar}>
          <button type="button" disabled={revealMut.isPending}
            aria-label={`查看 ${e.platformName} ${e.member} 中选公布`}
            onClick={() => revealMut.mutate(e.id)}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] py-3.5 text-base font-black text-white disabled:opacity-50">
            <Ticket size={19} />
            {revealMut.isPending ? "公布中…" : `查看中选公布（模拟到 ${e.announceLabel}）`}
          </button>
          <p className="mt-1.5 text-center text-xs text-[var(--dim)]">
            也可以先去逛别的，之后在「我的订单」里查看公布
          </p>
        </div>
      </div>
    );
  }

  // ---- 填应募信息 · 模拟付款 ----
  if (step === "checkout" && data && platform && chosenMember) {
    const submit = () => {
      if (!applicantName.trim()) { setError("请填写应募者姓名（签名 TO. 的名字）"); return; }
      if (contact.trim().length < 3) { setError("请填写联系方式（邮箱或电话，中选通知发到这里）"); return; }
      if (!callAccount.trim()) { setError(`请填写通话账号 ID（${platform.notice.channel}）`); return; }
      if (!agreed) { setError("请先确认应募信息无误（中选公布后不可取消或退款）"); return; }
      setError("");
      enter.mutate();
    };
    return (
      <div>
        <BackButton label="返回商品页" onClick={() => { setStep("product"); setError(""); }} />
        <h1 className="flex items-center gap-2 text-xl font-black">
          <ShoppingBag size={22} className="text-[var(--accent)]" /> 填写应募信息
        </h1>
        <section aria-label="订单确认" className="mt-3 rounded-2xl bg-[var(--surface)] p-4 text-sm leading-relaxed">
          <p className="font-bold">{platform.name} · {data.album}</p>
          <p className="mt-1 text-[var(--dim)]">
            {chosenMember} 版本 ×{quantity} 张 = {quantity} 次应募（中选概率 {winPct}%）
            <br />
            单价 {fmtKrw(unitPrice)}（模拟价格）· 合计{" "}
            <span className="font-black text-[var(--text)]">{fmtKrw(totalPrice)}</span>
            <br />
            中选公布 {platform.notice.announceAt} · 活动 {platform.notice.eventAt}
          </p>
        </section>

        <ErrorNote text={error} />
        <form className="mt-4 space-y-4" onSubmit={(ev) => { ev.preventDefault(); submit(); }}>
          <div>
            <label htmlFor="fansign-name" className="text-sm font-bold">
              应募者姓名（TO. 签名姓名，韩文或英文）
            </label>
            <input {...FIELDS.enterFansign.applicantName} id="fansign-name"
              value={applicantName} onChange={(ev) => setApplicantName(ev.target.value)}
              placeholder="例：Alejandro" autoComplete="name" className={inputCls} />
          </div>
          <div>
            <label htmlFor="fansign-contact" className="text-sm font-bold">
              联系方式（邮箱或电话，中选通知发到这里）
            </label>
            <input {...FIELDS.enterFansign.contact} id="fansign-contact"
              value={contact} onChange={(ev) => setContact(ev.target.value)}
              placeholder="例：you@example.com" autoComplete="email" className={inputCls} />
          </div>
          <div>
            <label htmlFor="fansign-call-account" className="text-sm font-bold">
              通话账号 ID（{platform.notice.channel}）
            </label>
            <input {...FIELDS.enterFansign.callAccount} id="fansign-call-account"
              value={callAccount} onChange={(ev) => setCallAccount(ev.target.value)}
              placeholder="填写可搜索的频道 ID，应募后不可变更" className={inputCls} />
            <p className="mt-1 text-xs text-[var(--dim)]">
              模拟填写即可，不要填真实证件号或银行卡号；本页不会真实扣费。
            </p>
          </div>

          <fieldset>
            <legend className="text-sm font-bold">付款方式（模拟）</legend>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {data.paymentMethods.map((m) => (
                <button key={m} type="button" aria-pressed={m === paymentMethod}
                  aria-label={`付款方式 ${m}`}
                  onClick={() => setPaymentMethod(m)}
                  className={`flex items-center justify-center gap-1.5 rounded-full py-2.5 font-bold ${
                    m === paymentMethod
                      ? "bg-[var(--accent)] text-white"
                      : "bg-[var(--surface)] text-[var(--dim)]"
                  }`}>
                  <CreditCard size={15} /> {m}
                </button>
              ))}
            </div>
          </fieldset>

          <label className="flex items-start gap-2.5 rounded-2xl bg-[var(--surface)] p-3.5 text-[13px] leading-relaxed text-[var(--dim)]">
            <input type="checkbox" checked={agreed}
              onChange={(ev) => setAgreed(ev.target.checked)}
              aria-label="确认应募信息无误"
              className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--accent)]" />
            <span>
              我确认应募信息无误：参加权利不可转让，中选公布后不可取消或退款，
              通话中禁止录音、录像及 SNS 直播（与各平台公告注意事项一致）。
            </span>
          </label>

          <div className={stickyBar}>
            <button type="submit" disabled={enter.isPending}
              aria-label={`模拟付款 ${fmtKrw(totalPrice)} 并完成应募`}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] py-3.5 text-base font-black text-white disabled:opacity-50">
              <CreditCard size={19} />
              {enter.isPending ? "付款中…" : `模拟付款 ${fmtKrw(totalPrice)} · 完成应募`}
            </button>
          </div>
        </form>
      </div>
    );
  }

  // ---- 平台商品页 ----
  if (step === "product" && data && platform && chosenMember) {
    return (
      <div>
        <BackButton label="返回平台列表" onClick={() => { setStep("platforms"); setError(""); }} />
        <div className="flex gap-3">
          {platform.preview && (
            <div className="w-24 shrink-0"><CardFace card={platform.preview} /></div>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-[var(--accent)]">{platform.name} · {platform.kind}</p>
            <h1 className="mt-0.5 text-lg font-black leading-snug">{platform.notice.title}</h1>
            <p className="mt-1 text-sm text-[var(--dim)]">
              {data.album} · 每位成员 {platform.slots} 个名额
            </p>
            <p className="mt-1 text-base font-black">
              {fmtKrw(unitPrice)} <span className="text-xs font-semibold text-[var(--dim)]">/ 张（模拟价格）</span>
            </p>
          </div>
        </div>
        <section aria-label="活动日程" className="mt-3 rounded-2xl bg-[var(--surface)] p-4 text-[13px] leading-relaxed text-[var(--dim)]">
          <p>응모 기간（报名期间）{platform.notice.salesPeriod}</p>
          <p>당첨자 발표（中选公布）{platform.notice.announceAt}</p>
          <p>일시（活动）{platform.notice.eventAt} · {platform.notice.channel} · 通话时长 {platform.notice.callTime}</p>
          <p className="mt-1.5 font-semibold text-[var(--text)]">
            购买专辑即自动应募：买几张 = 几次应募，数量越多中选率越高；
            每张给一张签售 Objekt 进 Collect，落选一样给。
          </p>
        </section>
        <ErrorNote text={error} />

        <h2 className="mt-5 font-bold">选择成员版本</h2>
        <div className="scrollbar-none -mx-4 mt-2 flex gap-2 overflow-x-auto px-4 pb-1"
          aria-label="选择成员版本">
          {data.roster.map((m) => {
            const active = m === chosenMember;
            return (
              <button key={m} type="button" aria-pressed={active}
                aria-label={`选择 ${m} 版本`}
                onClick={() => setMember(m)}
                className={`flex shrink-0 flex-col items-center gap-1 rounded-2xl px-2.5 py-2 ${
                  active ? "ring-2 ring-[var(--accent)]" : ""
                }`}
                style={{ background: active ? ARTIST_THEME[artist].soft : "var(--surface)" }}>
                <MemberAvatar artist={artist} member={m} size={44} />
                <span className={`max-w-[64px] truncate text-[11px] font-semibold ${
                  active ? "text-[var(--text)]" : "text-[var(--dim)]"
                }`}>{m}</span>
              </button>
            );
          })}
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-[var(--dim)]">
          {memberPool?.apollo ? (
            <>
              {chosenMember} 版本应募特典为 Apollo 记录的 {platform.name} 签售卡
              （{memberPool.cards.join("、")}，共 {poolCount} 种随机 1 张/专辑）
            </>
          ) : (
            <>
              Apollo 无 {chosenMember} 在 {platform.name} 的签售卡记录，
              本场以其当前赛季 {artist === "idntt" ? "Event" : "Double"} Z 编号模拟
              （{memberPool?.cards.join("、")}），每张专辑随机 1 张
            </>
          )}
        </p>

        <h2 className="mt-5 font-bold">购买数量（= 应募次数）</h2>
        <div className="mt-2 grid grid-cols-6 gap-2" aria-label="选择购买数量">
          {data.quantities.map((q) => (
            <button key={q} type="button" aria-pressed={q === quantity}
              aria-label={`购买 ${q} 张，${q} 次应募`}
              onClick={() => setQuantity(q)}
              className={`rounded-full py-2.5 font-black ${
                q === quantity
                  ? "bg-[var(--accent)] text-white"
                  : "bg-[var(--surface)] text-[var(--dim)]"
              }`}>
              {q}
            </button>
          ))}
        </div>
        <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
          买 {quantity} 张 = {quantity} 次应募，中选概率{" "}
          <span className="font-black text-[var(--accent)]">{winPct}%</span>
          （每张 {platform.ratePct}% 独立抽选）· 获得 {quantity} 张 {chosenMember} 签售 Objekt
          · 合计 <span className="font-bold text-[var(--text)]">{fmtKrw(totalPrice)}</span>
        </p>

        <details className="mt-4 rounded-3xl bg-[var(--surface)] ring-1 ring-[var(--border)]">
          <summary aria-label={`展开 ${platform.name} 活动公告`}
            className="cursor-pointer list-none px-4 py-3.5 font-bold">
            活动公告 · {platform.name}（点开看完整公告）
          </summary>
          <article aria-label={`${platform.name} 签售活动公告`} className="px-4 pb-4">
            <h3 className="text-base font-black leading-snug">{platform.notice.title}</h3>
            {platform.notice.intro.map((line, i) => (
              <p key={i} className="mt-2 text-[13px] leading-relaxed text-[var(--dim)]">{line}</p>
            ))}
            {platform.notice.sections.map((section) => (
              <section key={section.heading} className="mt-4">
                <h4 className="text-sm font-black">{section.heading}</h4>
                <ul className="mt-1.5 space-y-1.5">
                  {section.lines.map((line, i) => (
                    <li key={i} className="text-[13px] leading-relaxed text-[var(--dim)]">{line}</li>
                  ))}
                </ul>
              </section>
            ))}
            {platform.apolloPool.length > 0 && (
              <p className="mt-4 text-xs leading-relaxed text-[var(--dim)]">
                Apollo 记录的 {platform.name} 签售卡：
                {platform.apolloPool.map((e) => `${e.season} ${e.no}`).join("、")}
                {platform.apolloWinner.length > 0 &&
                  `；中选卡：${platform.apolloWinner.map((e) => `${e.season} ${e.no}`).join("、")}`}
                （来源 apollo.cafe 活动记录）
              </p>
            )}
          </article>
        </details>

        <div className={stickyBar}>
          <button type="button" disabled={poolCount === 0}
            aria-label={`立即购买 ${chosenMember} 版本 ${quantity} 张`}
            onClick={() => { setStep("checkout"); setError(""); }}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] py-3.5 text-base font-black text-white disabled:opacity-50">
            <ShoppingBag size={19} />
            立即购买 · {chosenMember} 版本 ×{quantity} · {fmtKrw(totalPrice)}
          </button>
        </div>
      </div>
    );
  }

  // ---- 平台列表（商店入口）+ 我的订单 ----
  return (
    <div>
      <h1 className="flex items-center gap-2 text-xl font-black">
        <Ticket size={22} className="text-[var(--accent)]" />
        电子卡签售 · {ARTIST_LABEL[artist]}
      </h1>
      <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
        和粉丝买法一样：进平台商品页选成员版本和数量（买几张 = 几次应募，
        越多中选率越高）→ 填应募信息 → 下单付款 → 等中选公布。
        每张给一张签售 Objekt 进 Collect，<span className="font-semibold text-[var(--text)]">落选一样给</span>；
        中选按平台通话方式视频签售。模拟购买，不真实扣费。
      </p>
      <ErrorNote text={error} />
      {info.isPending && <p className="py-10 text-center text-[var(--dim)]">加载签售平台…</p>}
      {info.error && (
        <ErrorNote text={info.error instanceof Error ? info.error.message : "加载失败"} />
      )}
      {data && (
        <>
          <h2 className="mt-5 font-bold">选平台进商品页</h2>
          <div className="mt-2 space-y-2">
            {data.platforms.map((p) => (
              <button key={p.id} type="button"
                aria-label={`进入 ${p.name} 商品页，${p.kind}，每位成员 ${p.slots} 个名额，活动 ${p.notice.eventAt}，${p.notice.channel}，每张中选率 ${p.ratePct}%`}
                onClick={() => { setPlatformId(p.id); setStep("product"); setError(""); }}
                className="flex w-full items-center gap-3 rounded-2xl bg-[var(--surface)] p-3 text-left transition-transform active:scale-[0.99]">
                {p.preview && (
                  <span className="w-11 shrink-0"><CardFace card={p.preview} /></span>
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold">{p.name}</span>
                  <span className="block text-xs text-[var(--dim)]">
                    {p.kind} · 每位成员 {p.slots} 个名额
                  </span>
                  <span className="block text-xs text-[var(--dim)]">
                    活动 {p.notice.eventAt} · {p.notice.channel}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block text-sm font-black text-[var(--accent)]">
                    {p.ratePct}%
                  </span>
                  <span className="block text-[10px] text-[var(--dim)]">每张中选率</span>
                </span>
              </button>
            ))}
          </div>

          {data.history.length > 0 && (
            <>
              <h2 className="mt-6 font-bold">我的订单</h2>
              <div className="mt-2 space-y-2">
                {data.history.map((h) => (
                  <div key={h.id}
                    className="flex items-center gap-3 rounded-2xl bg-[var(--surface)] p-3">
                    <MemberAvatar artist={artist} member={h.member} size={40} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">
                        {h.platformName} · {h.member} 版本 ×{h.quantity}
                      </p>
                      <p className="text-xs leading-relaxed text-[var(--dim)]">
                        订单 {h.orderNo} · {fmtDate(h.createdAt)}
                        {h.totalPriceKrw > 0 && ` · ${fmtKrw(h.totalPriceKrw)}`}
                        <br />
                        {h.status === "pending"
                          ? `待公布 · ${h.announceLabel} 公布（中选率 ${h.winPct}%）`
                          : h.won
                            ? `中选 🎉 · 活动 ${h.eventLabel}`
                            : "落选（Objekt 已给）"}
                      </p>
                    </div>
                    {h.status === "pending" ? (
                      <button type="button" disabled={revealMut.isPending}
                        onClick={() => { setOrder(null); revealMut.mutate(h.id); }}
                        aria-label={`查看 ${h.platformName} ${h.member} 中选公布`}
                        className="flex shrink-0 items-center gap-1 rounded-full bg-[var(--accent)] px-3.5 py-2 text-sm font-bold text-white disabled:opacity-50">
                        <Clock3 size={15} /> 查看公布
                      </button>
                    ) : h.won ? (
                      <button type="button" onClick={() => setCallEntry(h)}
                        aria-label={`进入 ${h.member} 视频签售（${h.platformName}）`}
                        className="flex shrink-0 items-center gap-1 rounded-full bg-[var(--accent)] px-3.5 py-2 text-sm font-bold text-white">
                        <Video size={15} /> 视频签售
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
