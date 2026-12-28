import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Layers, CircleUserRound, Infinity as InfinityIcon, RefreshCw, Send, Shapes,
  LayoutGrid, ChevronDown, ChevronLeft, ChevronRight, Search, X, Camera,
  DatabaseZap, LogOut, Heart, Check, Minus, Plus, RotateCcw, Trash2, TriangleAlert,
  Settings, BadgeCheck, History, Lock,
} from "lucide-react";
import { actionFields } from "./fields";
import type { Actions } from "../../server/src/actions";
import { api, getToken, setToken, type ApiResponse } from "./api";

const FIELDS = actionFields<typeof Actions>();
import {
  ARTIST_LABEL, ARTIST_THEME, ARTISTS, BackButton, CardDetailModal, CardFace, CardTile,
  ErrorNote, MemberAvatar, NavContext, StackSheet, UserAvatar, WelcomeReveal,
  artistStyle, scrollAppTop, useInvalidateAll, useNav,
  type Artist, type Sub, type Tab,
} from "./ui";
import { CollectionAlbum } from "./Album";
import { PlayPage, SpinPage } from "./Play";
import { GridPage } from "./Grid";
import { ShopPage } from "./Shop";
import { GravityPage, HistoryPage, InboxPage, LedgerPage } from "./Social";
import { PassPage } from "./Pass";
import { FansignPage } from "./Fansign";
import { BadgesPage, RankingPage, RankingSection } from "./Ranking";

type State = ApiResponse<typeof api, "getState">;
type ArtistStat = State["artists"][number];
type FollowResult = ApiResponse<typeof api, "followArtist">;

export function App() {
  const [token, setTokenState] = useState<string | null>(() => getToken());
  const [screen, setScreen] = useState<"groups" | "artist">("groups");
  const [artist, setArtist] = useState<Artist>("triples");
  const [tab, setTab] = useState<Tab>("profile");
  const [sub, setSub] = useState<Sub>(null);
  const [detailSlug, setDetailSlug] = useState<string | null>(null);
  const [sendPreselect, setSendPreselect] = useState<{ ownedId: number; signal: number } | null>(null);
  const [spinPreselect, setSpinPreselect] = useState<{ ownedId: number; season: string; signal: number } | null>(null);
  const [reveal, setReveal] = useState<FollowResult | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [avatarSignal, setAvatarSignal] = useState(0);
  const [clearSignal, setClearSignal] = useState(0);
  const invalidate = useInvalidateAll();

  const auth = useQuery({
    queryKey: ["auth", token],
    queryFn: () => api.authState({}),
    enabled: Boolean(token),
  });
  const authed = Boolean(token) && auth.data?.authenticated;
  const state = useQuery({
    queryKey: ["state"],
    queryFn: () => api.getState({}),
    enabled: authed,
  });
  const sync = useMutation({
    mutationFn: () => api.syncCatalog({}),
    onSuccess: () => invalidate(),
    onError: () => {},
  });
  const syncTried = useRef(false);
  useEffect(() => {
    if (state.data && state.data.catalogCount === 0 && !syncTried.current && !sync.isPending) {
      syncTried.current = true;
      sync.mutate();
    }
  }, [state.data, sync]);
  // Pass+ 卡已到当月 15 号发放日但目录还没同步到本期专属套装：
  // 打开模拟器自动同步一次目录，同步后服务端立即补领进 Collect
  const passSyncTried = useRef(false);
  useEffect(() => {
    if (state.data && state.data.passPendingDue > 0
      && !passSyncTried.current && !sync.isPending) {
      passSyncTried.current = true;
      sync.mutate();
    }
  }, [state.data, sync]);

  const setLast = useMutation({
    mutationFn: (a: Artist) => api.setLastArtist({ artist: a }),
    onError: () => {},
  });

  const enterArtist = (a: Artist, initialTab: Tab = "profile") => {
    setArtist(a);
    setScreen("artist");
    setTab(initialTab);
    setSub(null);
    setLast.mutate(a);
    scrollAppTop();
  };

  const nav = {
    go: (t: Tab, s: Sub = null) => { setTab(t); setSub(s); scrollAppTop(); },
    openDetail: (slug: string) => setDetailSlug(slug),
    sendCopy: (a: Artist, ownedId: number) => {
      setDetailSlug(null);
      setArtist(a); setScreen("artist"); setTab("play"); setSub("send");
      setSendPreselect((prev) => ({ ownedId, signal: (prev?.signal ?? 0) + 1 }));
      scrollAppTop();
    },
    spinCopy: (a: Artist, ownedId: number, season: string) => {
      setDetailSlug(null);
      setArtist(a); setScreen("artist"); setTab("play"); setSub("spin");
      setSpinPreselect((prev) => ({ ownedId, season, signal: (prev?.signal ?? 0) + 1 }));
      scrollAppTop();
    },
    artist,
    enterArtist,
    goGroups: () => { setScreen("groups"); setSub(null); scrollAppTop(); },
  };

  const onAuth = (newToken: string) => {
    setToken(newToken);
    setTokenState(newToken);
    setScreen("groups");
    invalidate();
  };
  const onLogout = async () => {
    try { await api.logout({}); } catch { /* 本地退出即可 */ }
    setToken(null);
    setTokenState(null);
    setScreen("groups");
    setTab("profile");
    setSub(null);
    invalidate();
  };

  const s = state.data;
  const followed = new Set((s?.follows ?? []).map((f) => f.artist));
  const stat = s?.artists.find((a) => a.artist === artist);
  const showBack = screen === "artist" && sub !== null;

  return (
    <NavContext.Provider value={nav}>
      <div className="app-shell bg-[var(--bg)] text-[var(--text)]"
        style={screen === "artist" && authed ? artistStyle(artist) : undefined}>
        <main id="app-scroll" className={`app-scroll mx-auto w-full max-w-lg px-4 pt-3 ${
          screen === "artist" && sub === null && tab === "collect" ? "pb-2" : "pb-8"
        }`}>
          {!token || (auth.data && !auth.data.authenticated) ? (
            <LoginPage onAuth={onAuth} />
          ) : auth.isPending || state.isPending ? (
            <div className="py-24 text-center">
              <p className="text-lg font-bold">Cosmo 模拟器</p>
              <p className="mt-1 text-sm text-[var(--dim)]">加载模拟账号中…</p>
            </div>
          ) : state.error ? (
            <div className="py-16 text-center">
              <p className="font-semibold">加载失败</p>
              <p className="mt-1 text-sm text-[var(--dim)]">网络或服务暂时不可用，稍后再试。</p>
              <button type="button" onClick={() => state.refetch()}
                className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 font-semibold text-white">
                重新加载
              </button>
            </div>
          ) : s && s.catalogCount === 0 ? (
            <div className="rounded-3xl bg-[var(--surface)] p-6 text-center">
              <DatabaseZap className="mx-auto text-[var(--accent)]" size={36} />
              <h1 className="mt-3 text-lg font-bold">先同步卡目录</h1>
              <p className="mt-1 text-sm text-[var(--dim)]">
                从 Objekt.top 公开卡目录读取 tripleS、ARTMS、idntt 的真实卡面资料
                （约 1.8 万张）。同步后选择第一个关注团体并领取 Welcome Objekt。
                全部虚拟，不连接真实 Cosmo。
              </p>
              {sync.isPending ? (
                <p className="mt-5 text-sm text-[var(--dim)]">同步中，正在读取三组卡目录…</p>
              ) : (
                <button type="button" onClick={() => sync.mutate()}
                  className="mt-5 rounded-full bg-[var(--accent)] px-6 py-3 font-semibold text-white">
                  同步卡目录
                </button>
              )}
              {sync.error && (
                <p role="alert" className="mt-3 text-sm text-[var(--red)]">
                  同步失败：{sync.error instanceof Error ? sync.error.message : "请检查网络后重试"}
                </p>
              )}
            </div>
          ) : s && s.follows.length === 0 ? (
            <OnboardingPage state={s} onReveal={(r) => setReveal(r)} />
          ) : s && screen === "groups" ? (
            <GroupsPage state={s} onEnter={enterArtist}
              onReveal={(r) => setReveal(r)} onLogout={onLogout} />
          ) : s && stat ? (
            <>
              {sub !== "ranking" && sub !== "badges" && (
                <div className="sticky top-0 z-40 -mx-4 bg-[rgba(0,0,0,0.94)] px-4 pb-1 pt-1 backdrop-blur">
                  <ArtistTopBar artist={artist} followed={followed}
                    shopUnread={s.shopUnread}
                    backLabel={showBack ? "返回上一页" : "返回"}
                    hideBack={sub === null}
                    onBack={showBack ? () => setSub(null) : nav.goGroups}
                    onShop={() => nav.go(tab, "shop")}
                    onSettings={sub === null && tab === "profile"
                      ? () => setSettingsOpen(true) : undefined}
                    onEnter={enterArtist} onGroups={nav.goGroups}
                    onReveal={(r) => setReveal(r)} />
                </div>
              )}
              {sub === "shop" && (
                <ShopPage artist={artist} />
              )}
              {sub === "spin" && <SpinPage artist={artist} preselect={spinPreselect} />}
              {sub === "gravity" && <GravityPage artist={artist} como={stat.como} />}
              {sub === "send" && (
                <CollectionPage artist={artist} mode="send" preselect={sendPreselect} />
              )}
              {sub === "inbox" && <InboxPage artist={artist} />}
              {sub === "history" && <HistoryPage artist={artist} />}
              {sub === "ledger" && <LedgerPage artist={artist} />}
              {sub === "pass" && <PassPage artist={artist} />}
              {sub === "fansign" && <FansignPage artist={artist} />}
              {sub === "ranking" && (
                <RankingPage artist={artist} nickname={s.nickname}
                  avatar={avatarOf(s, artist)} shopUnread={s.shopUnread} />
              )}
              {sub === "badges" && (
                <BadgesPage artist={artist} shopUnread={s.shopUnread} />
              )}
              {sub === null && tab === "profile" && (
                <ProfilePage state={s} stat={stat} artist={artist}
                  avatarSignal={avatarSignal} clearSignal={clearSignal}
                  onEditProfile={() => setSettingsOpen(true)} />
              )}
              {sub === null && tab === "collect" && (
                <CollectPage artist={artist} />
              )}
              {sub === null && tab === "grid" && <GridPage artist={artist} onBack={() => nav.go("profile")} />}
              {sub === null && tab === "play" && (
                <PlayPage artist={artist} inboxPending={stat.inboxPending} />
              )}
            </>
          ) : null}
        </main>

        {authed && s && s.catalogCount > 0 && s.follows.length > 0
          && sub !== "ranking" && sub !== "badges" && (
          <nav aria-label="底部导航"
            className="relative z-[80] shrink-0 border-t border-[var(--border)] bg-[rgba(18,19,23,0.97)] pb-safe backdrop-blur">
            <div className="mx-auto grid max-w-lg grid-cols-4 pb-1">
              {([
                { id: "profile" as Tab, label: "Profile", icon: CircleUserRound },
                { id: "collect" as Tab, label: "Collect", icon: Layers },
                { id: "grid" as Tab, label: "Grid", icon: LayoutGrid },
                { id: "play" as Tab, label: "Play", icon: Shapes },
              ]).map((item) => {
                const active = screen === "artist" && tab === item.id && sub === null;
                const badgeStat = stat && followed.has(artist)
                  ? stat
                  : s.artists.find((a) => followed.has(a.artist));
                const badge = item.id === "collect" ? (badgeStat?.unclaimedCount ?? 0)
                  : item.id === "play" ? (badgeStat?.inboxPending ?? 0) : 0;
                return (
                  <button key={item.id} type="button" aria-label={`${ARTIST_LABEL[artist]} ${item.label}`}
                    aria-current={active ? "page" : undefined}
                    onClick={() => {
                      if (screen === "groups") {
                        const target = (s.lastArtist && followed.has(s.lastArtist)
                          ? s.lastArtist
                          : s.follows[0]?.artist) as Artist | undefined;
                        if (target) enterArtist(target, item.id);
                      } else {
                        nav.go(item.id);
                      }
                    }}
                    className={`relative flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${
                      active ? "text-[var(--accent)]" : "text-[var(--dim)]"
                    }`}>
                    <item.icon size={22} strokeWidth={active ? 2.4 : 2} />
                    {item.label}
                    {badge > 0 && (
                      <span className="absolute right-[calc(50%-20px)] top-1 rounded-full bg-[var(--accent)] px-1.5 py-px text-[10px] font-bold leading-tight text-white">
                        {badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </nav>
        )}

        {settingsOpen && s && (
          <SettingsSheet state={s} artist={artist}
            onClose={() => setSettingsOpen(false)}
            onAvatar={() => { setSettingsOpen(false); setAvatarSignal((v) => v + 1); }}
            onClear={() => { setSettingsOpen(false); setClearSignal((v) => v + 1); }}
            onLogout={() => { setSettingsOpen(false); void onLogout(); }} />
        )}
        {detailSlug && <CardDetailModal slug={detailSlug} onClose={() => setDetailSlug(null)} />}
        {reveal && reveal.card && (
          <div style={artistStyle(reveal.artist as Artist)}>
            <WelcomeReveal
              artist={reveal.artist as Artist}
              member={reveal.member}
              card={reveal.card}
              serial={reveal.serial}
              comoGranted={reveal.comoGranted}
              onDone={() => {
                const a = reveal.artist as Artist;
                setReveal(null);
                enterArtist(a);
              }}
            />
          </div>
        )}
      </div>
    </NavContext.Provider>
  );
}

/** 某团体独立的用户头像（tripleS / ARTMS / idntt 各一份，互不共用） */
type ArtistAvatar = Pick<ArtistStat, "avatarColor" | "avatarUrl" | "avatarSlug" | "avatarCrop">;
function avatarOf(state: State, artist: Artist): ArtistAvatar {
  const stat = state.artists.find((a) => a.artist === artist);
  return {
    avatarColor: stat?.avatarColor ?? "#8B3DFF",
    avatarUrl: stat?.avatarUrl ?? null,
    avatarSlug: stat?.avatarSlug ?? null,
    avatarCrop: stat?.avatarCrop ?? null,
  };
}

function Avatar({ nickname, avatar, size = 52 }: {
  nickname: string; avatar: ArtistAvatar; size?: number;
}) {
  // 与榜单共用 ui 的 UserAvatar：同一份当前团体头像（卡面/裁剪/缩放）各处同步
  return <UserAvatar nickname={nickname} avatar={avatar} size={size} />;
}

/** 模拟器登录页：注册 / 登录 / 快速进入（不是真实 Cosmo 登录） */
function LoginPage({ onAuth }: { onAuth: (token: string) => void }) {
  const [mode, setMode] = useState<"login" | "register" | "quick">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [nickname, setNickname] = useState("");
  const [error, setError] = useState("");

  const submit = useMutation({
    mutationFn: async () => {
      if (mode === "login") return api.login({ username: username.trim(), password });
      if (mode === "register") {
        return api.register({
          username: username.trim(), password,
          nickname: nickname.trim() || undefined,
        });
      }
      return api.quickEnter({ nickname: nickname.trim() });
    },
    onSuccess: (data) => { setError(""); onAuth(data.token); },
    onError: (e) => setError(e instanceof Error ? e.message : "登录失败，请重试"),
  });

  const onSubmit = () => {
    if (mode === "quick") {
      if (!nickname.trim()) { setError("填一下昵称再快速进入"); return; }
    } else {
      if (!username.trim()) { setError("填一下用户名"); return; }
      if (!password) { setError("填一下密码"); return; }
      if (mode === "register" && password.length < 6) { setError("密码至少 6 位"); return; }
    }
    setError("");
    submit.mutate();
  };

  const inputCls = "w-full rounded-xl bg-[var(--surface2)] px-4 py-2.5 outline-none placeholder:text-[var(--dim)] sm:py-3";

  return (
    <div className="mx-auto max-w-md pt-2 sm:pt-10">
      <div className="text-center">
        <p className="text-2xl font-black tracking-tight sm:text-3xl">Cosmo 模拟器</p>
        <p className="mt-1 text-sm leading-relaxed text-[var(--dim)] sm:mt-2">
          tripleS · ARTMS · idntt 各自独立页面
          <br />卡面来自 Objekt.top 公开卡目录，全部虚拟
        </p>
      </div>

      <div className="mt-3 rounded-3xl bg-[var(--surface)] p-4 sm:mt-8 sm:p-5">
        <div className="flex rounded-full bg-[var(--surface2)] p-1" role="tablist" aria-label="登录方式">
          {([
            { id: "login" as const, label: "登录" },
            { id: "register" as const, label: "注册" },
            { id: "quick" as const, label: "快速进入" },
          ]).map((m) => (
            <button key={m.id} type="button" role="tab" aria-selected={mode === m.id}
              onClick={() => { setMode(m.id); setError(""); }}
              className={`flex-1 rounded-full py-2 text-sm font-semibold ${
                mode === m.id ? "bg-[var(--accent)] text-white" : "text-[var(--dim)]"
              }`}>
              {m.label}
            </button>
          ))}
        </div>

        <div className="mt-4 space-y-2.5 sm:mt-5 sm:space-y-3">
          {mode !== "quick" && (
            <>
              <div>
                <label htmlFor="login-username" className="mb-1 block text-sm text-[var(--dim)]">用户名</label>
                <input {...FIELDS.register.username} id="login-username" value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="字母、数字或下划线" autoComplete="username" className={inputCls} />
              </div>
              <div>
                <label htmlFor="login-password" className="mb-1 block text-sm text-[var(--dim)]">密码</label>
                <input {...FIELDS.register.password} id="login-password" type="password" value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === "register" ? "至少 6 位" : "输入密码"}
                  autoComplete={mode === "register" ? "new-password" : "current-password"}
                  className={inputCls} />
              </div>
            </>
          )}
          {mode !== "login" && (
            <div>
              <label htmlFor="login-nickname" className="mb-1 block text-sm text-[var(--dim)]">
                昵称{mode === "register" ? "（可选）" : ""}
              </label>
              <input {...FIELDS.quickEnter.nickname} id="login-nickname" value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder="在模拟器里显示的名字" className={inputCls} />
            </div>
          )}
        </div>

        <ErrorNote text={error} />
        <button type="button" disabled={submit.isPending} onClick={onSubmit}
          className="mt-4 w-full rounded-full bg-[var(--accent)] py-3 font-bold text-white disabled:opacity-50 sm:mt-5 sm:py-3.5">
          {submit.isPending ? "处理中…"
            : mode === "login" ? "登录模拟账号"
            : mode === "register" ? "注册并进入"
            : "快速进入"}
        </button>
        <p className="mt-3 text-center text-xs leading-relaxed text-[var(--dim)]">
          这是模拟器自己的账号，不是真实 Cosmo 登录；
          密码只以加盐哈希保存在模拟器里。第一次注册或快速进入会保留你现有的模拟收藏与进度。
          登录后选择第一个关注团体，领取该成员的 Welcome Objekt。
        </p>
      </div>
    </div>
  );
}

/** 新手流程：选第一个关注团体 → 选成员 → 领取 Welcome Objekt */
function OnboardingPage({ state, onReveal }: {
  state: State;
  onReveal: (r: FollowResult) => void;
}) {
  const [pickedArtist, setPickedArtist] = useState<Artist | null>(null);
  const [pickedMember, setPickedMember] = useState<string | null>(null);
  const [error, setError] = useState("");
  const invalidate = useInvalidateAll();

  const options = useQuery({
    queryKey: ["welcomeOptions", pickedArtist],
    queryFn: () => api.welcomeOptions({ artist: pickedArtist as Artist }),
    enabled: Boolean(pickedArtist),
  });
  const follow = useMutation({
    mutationFn: () => api.followArtist({
      artist: pickedArtist as Artist,
      member: pickedMember ?? undefined,
    }),
    onSuccess: (data) => { setError(""); invalidate(); onReveal(data); },
    onError: (e) => setError(e instanceof Error ? e.message : "领取失败，请重试"),
  });

  if (!pickedArtist) {
    return (
      <div>
        <header className="flex items-center gap-3">
          <Avatar nickname={state.nickname} avatar={avatarOf(state, (state.lastArtist as Artist | null) ?? "triples")} />
          <div>
            <h1 className="text-lg font-bold">{state.nickname}</h1>
            <p className="text-sm text-[var(--dim)]">欢迎来到 Cosmo 模拟器</p>
          </div>
        </header>
        <h2 className="mt-8 text-xl font-bold">选择第一个关注的团体</h2>
        <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
          每个团体有单独页面、各自的收藏与 COMO。选好后挑选一名成员，
          领取她的 Welcome Objekt（+1 对应团体 COMO）。之后关注其他团体时会随机发放成员 Welcome。
        </p>
        <div className="mt-5 space-y-3">
          {ARTISTS.map((a) => {
            const stat = state.artists.find((x) => x.artist === a);
            return (
              <button key={a} type="button" aria-label={`选择关注 ${ARTIST_LABEL[a]}`}
                onClick={() => { setPickedArtist(a); setPickedMember(null); }}
                className="w-full rounded-3xl p-5 text-left active:scale-[0.99] transition-transform"
                style={{ background: ARTIST_THEME[a].soft, border: `1px solid ${ARTIST_THEME[a].accent}55` }}>
                <span className="flex items-center justify-between">
                  <span className="text-2xl font-black" style={{ color: ARTIST_THEME[a].accent }}>
                    {ARTIST_LABEL[a]}
                  </span>
                  <Heart size={20} style={{ color: ARTIST_THEME[a].accent }} />
                </span>
                <span className="mt-1 block text-sm text-[var(--dim)]">
                  {ARTIST_THEME[a].tagline}
                </span>
                <span className="mt-2 block text-xs text-[var(--dim)]">
                  卡目录 {stat?.catalogCount.toLocaleString() ?? 0} 张
                  {stat && stat.ownedCount > 0 ? ` · 已有收藏 ${stat.ownedCount} 张` : " · 收藏 0 张"}
                </span>
              </button>
            );
          })}
        </div>
        <p className="mt-6 text-center text-xs text-[var(--dim)]">
          除 Welcome Objekt 外无其他初始 Objekt；COMO 三边初始都是 0，
          Shop 可无限购买，Spin 不需要票数。
        </p>
      </div>
    );
  }

  const opts = options.data?.options ?? [];
  const chosen = opts.find((o) => o.member === pickedMember);
  return (
    <div style={artistStyle(pickedArtist)}>
      <BackButton label="返回换个团体" onClick={() => { setPickedArtist(null); setPickedMember(null); }} />
      <h1 className="text-xl font-bold">
        选择 {ARTIST_LABEL[pickedArtist]} 成员
      </h1>
      <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
        领取所选成员最新可用赛季的 Welcome Objekt（不可传送，+1 {ARTIST_THEME[pickedArtist].comoName}）。
        目录暂无 Welcome 卡的成员（如 idntt SunJae、DoHyung、GyeongRyul、JiHoo）
        发放其最新赛季 Event Objekt，COMO 按 Event 发放。卡面为 Objekt.top 目录真实预览。
      </p>
      <ErrorNote text={error} />
      {options.isPending && (
        <p className="py-16 text-center text-[var(--dim)]">加载成员与 Welcome 卡面中…</p>
      )}
      {options.error && (
        <p role="alert" className="mt-4 rounded-lg bg-[rgba(255,90,90,0.12)] px-3 py-2 text-sm text-[var(--red)]">
          成员列表加载失败，返回重试一次。
        </p>
      )}
      <div className="mt-4 grid grid-cols-3 gap-3 sm:grid-cols-4">
        {opts.map((o) => {
          const selected = pickedMember === o.member;
          return (
            <button key={o.member} type="button"
              aria-label={`选择成员 ${o.member}`}
              aria-pressed={selected}
              onClick={() => setPickedMember(o.member)}
              className="relative text-left active:scale-[0.98] transition-transform">
              <div className={selected
                ? "rounded-[10px] ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--bg)]" : ""}>
                <CardFace card={o.card} />
              </div>
              {selected && (
                <span className="absolute -right-1 -top-1 flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent)] text-white">
                  <Check size={14} />
                </span>
              )}
              <span className="mt-1.5 flex items-center gap-1.5">
                <MemberAvatar artist={pickedArtist} member={o.member} size={26} />
                <span className="min-w-0">
                  <span className="block truncate text-xs font-semibold">{o.member}</span>
                  <span className="block whitespace-nowrap text-[9px] text-[var(--dim)]">
                    {o.card.season} {o.card.class}
                  </span>
                </span>
              </span>
            </button>
          );
        })}
      </div>
      <div className="sticky bottom-3 z-30 mt-6">
        <button type="button" disabled={!chosen || follow.isPending}
          onClick={() => follow.mutate()}
          className="w-full rounded-full bg-[var(--accent)] py-3.5 font-bold text-white shadow-2xl disabled:opacity-45">
          {follow.isPending ? "领取中…"
            : chosen ? `领取 ${chosen.member} 的 Welcome Objekt`
            : "先选择一名成员"}
        </button>
      </div>
    </div>
  );
}

/** 关注未关注团体（随机成员 Welcome）按钮 */
function FollowButton({ artist, onReveal, className }: {
  artist: Artist;
  onReveal: (r: FollowResult) => void;
  className?: string;
}) {
  const [error, setError] = useState("");
  const invalidate = useInvalidateAll();
  const follow = useMutation({
    mutationFn: () => api.followArtist({ artist }),
    onSuccess: (data) => { setError(""); invalidate(); onReveal(data); },
    onError: (e) => setError(e instanceof Error ? e.message : "关注失败，请重试"),
  });
  return (
    <span className="block">
      <button type="button" disabled={follow.isPending}
        aria-label={`关注 ${ARTIST_LABEL[artist]} 并领取随机 Welcome Objekt`}
        onClick={() => follow.mutate()}
        className={className ?? "flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-bold text-white disabled:opacity-50"}
        style={{ background: ARTIST_THEME[artist].accent }}>
        <Heart size={15} /> {follow.isPending ? "关注中…" : `关注 ${ARTIST_LABEL[artist]}`}
      </button>
      {error && <span role="alert" className="mt-1 block text-xs text-[var(--red)]">{error}</span>}
    </span>
  );
}

/** 团体选择页（首页）：三个团体入口 */
function GroupsPage({ state, onEnter, onReveal, onLogout }: {
  state: State;
  onEnter: (a: Artist, initialTab?: Tab) => void;
  onReveal: (r: FollowResult) => void;
  onLogout: () => void;
}) {
  const followed = new Map(state.follows.map((f) => [f.artist, f]));
  return (
    <div>
      <header className="flex items-center gap-3">
        <Avatar nickname={state.nickname} avatar={avatarOf(state, (state.lastArtist as Artist | null) ?? "triples")} />
        <div className="min-w-0 flex-1">
          <h1 className="flex items-center gap-2 truncate text-lg font-bold">
            {state.nickname}
            <span className="shrink-0 rounded-full bg-[rgba(139,61,255,0.22)] px-2 py-0.5 text-[11px] font-bold text-[#c4a1ff]">
              Cosmo 模拟器
            </span>
          </h1>
          <p className="truncate text-sm text-[var(--dim)]">
            {state.username ? `@${state.username}` : "游客模拟账号"} · 已关注 {state.follows.length}/3 个团体
          </p>
        </div>
        <button type="button" aria-label="退出登录 / 切换账号" onClick={onLogout}
          className="flex shrink-0 items-center gap-1 rounded-full bg-[var(--surface)] px-3 py-2 text-sm font-medium text-[var(--dim)]">
          <LogOut size={15} /> 切换账号
        </button>
      </header>

      <div className="mt-4 flex flex-wrap gap-2">
        <span className="flex items-center gap-1.5 rounded-full bg-[var(--surface)] px-3.5 py-2 text-sm font-bold">
          <InfinityIcon size={16} className="text-[var(--gold)]" />
          Shop 无限购买
        </span>
        <span className="flex items-center gap-1.5 rounded-full bg-[var(--surface)] px-3.5 py-2 text-sm font-bold">
          <RefreshCw size={15} className="text-[var(--accent)]" />
          Spin 无需票数
        </span>
      </div>

      <h2 className="mt-7 text-xl font-bold">选择团体</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        每个团体单独页面，头像、收藏、COMO 与玩法互不混在一起。
      </p>

      <div className="mt-4 space-y-3">
        {ARTISTS.map((a) => {
          const stat = state.artists.find((x) => x.artist === a);
          const follow = followed.get(a);
          const isLast = state.lastArtist === a;
          return (
            <section key={a} className="rounded-3xl p-5"
              style={{
                background: ARTIST_THEME[a].soft,
                border: `1px solid ${ARTIST_THEME[a].accent}${isLast ? "aa" : "44"}`,
              }}>
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  {/* 该团体独立的用户头像：三团各一份，换一个不影响另外两个 */}
                  <span className="shrink-0 rounded-full"
                    style={{ boxShadow: `0 0 0 2px ${ARTIST_THEME[a].accent}` }}>
                    <Avatar nickname={state.nickname} avatar={avatarOf(state, a)} size={44} />
                  </span>
                  <div className="min-w-0">
                  <h3 className="flex flex-wrap items-center gap-2 text-2xl font-black"
                    style={{ color: ARTIST_THEME[a].accent }}>
                    {ARTIST_LABEL[a]}
                    {isLast && (
                      <span className="rounded-full bg-black/40 px-2 py-0.5 text-[11px] font-bold text-white">
                        上次进入
                      </span>
                    )}
                    {follow && (
                      <span className="flex items-center gap-1 rounded-full bg-black/40 py-0.5 pl-1 pr-2 text-[11px] font-bold text-white">
                        <MemberAvatar artist={a} member={follow.member} size={18} />
                        <Heart size={11} /> 已关注 · {follow.member}
                      </span>
                    )}
                  </h3>
                  <p className="mt-0.5 text-sm text-[var(--dim)]">{ARTIST_THEME[a].tagline}</p>
                  </div>
                </div>
                {follow ? (
                  <div className="flex shrink-0 flex-col gap-2">
                    <button type="button" aria-label={`进入 ${ARTIST_LABEL[a]} 页面`}
                      onClick={() => onEnter(a)}
                      className="rounded-full px-5 py-2.5 font-bold text-white active:scale-[0.97] transition-transform"
                      style={{ background: ARTIST_THEME[a].accent }}>
                      进入
                    </button>
                    <button type="button"
                      aria-label={`打开 ${ARTIST_LABEL[a]} Grid，已完成 ${stat?.gridCompleted ?? 0} 个`}
                      onClick={() => onEnter(a, "grid")}
                      className="flex items-center justify-center gap-1.5 rounded-full border bg-black/40 px-5 py-2.5 font-bold text-white active:scale-[0.97] transition-transform"
                      style={{ borderColor: ARTIST_THEME[a].accent }}>
                      <LayoutGrid size={16} /> Grid
                    </button>
                  </div>
                ) : (
                  <FollowButton artist={a} onReveal={onReveal}
                    className="flex shrink-0 items-center gap-1.5 rounded-full px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50" />
                )}
              </div>
              <dl className="mt-4 grid grid-cols-4 gap-2 text-center">
                {[
                  { label: "收藏", value: `${stat?.ownedCount ?? 0} 张` },
                  { label: "未领取", value: `${stat?.unclaimedCount ?? 0}` },
                  { label: ARTIST_THEME[a].comoName.replace(" COMO", ""), value: `${stat?.como ?? 0} COMO` },
                  { label: "已完成 Grid", value: `${stat?.gridCompleted ?? 0} 个` },
                ].map((item) => (
                  <div key={item.label} className="rounded-2xl bg-black/25 px-1 py-2.5">
                    <dd className="truncate text-sm font-bold">{item.value}</dd>
                    <dt className="mt-0.5 truncate text-[11px] text-[var(--dim)]">{item.label}</dt>
                  </div>
                ))}
              </dl>
              {!follow && (
                <p className="mt-3 text-xs text-[var(--dim)]">
                  首次关注随机抽一名成员，发放她的 Welcome Objekt 并 +1 {ARTIST_THEME[a].comoName}，每团体只发一次。
                </p>
              )}
            </section>
          );
        })}
      </div>

      <p className="mt-8 text-center text-xs leading-relaxed text-[var(--dim)]">
        卡面与卡资料来自 Objekt.top 公开卡目录。
        <br />账号、Objekt、COMO、传送与投票全部为虚拟模拟，不连接真实 Cosmo。
      </p>
    </div>
  );
}

/** 团体页顶部（按截图）：左团体名下拉切换，右 Shop + 设置齿轮；
 * 子页才有返回药丸，主页签照截图只有团体名（下拉里可回全部团体） */
function ArtistTopBar({ artist, followed, shopUnread, backLabel, hideBack, onBack, onShop, onSettings, onEnter, onGroups, onReveal }: {
  artist: Artist;
  followed: Set<string>;
  shopUnread: number;
  backLabel: string;
  hideBack?: boolean;
  onBack: () => void;
  onShop: () => void;
  onSettings?: () => void;
  onEnter: (a: Artist) => void;
  onGroups: () => void;
  onReveal: (r: FollowResult) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative mb-3 flex items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
      {!hideBack && (
        <button type="button" aria-label={backLabel === "返回" ? "返回全部团体" : backLabel} onClick={onBack}
          className="flex shrink-0 items-center gap-0.5 rounded-full border border-[var(--border)] bg-[var(--surface2)] py-2 pl-2 pr-3 text-[15px] font-semibold text-[var(--text)] active:scale-[0.97] transition-transform">
          <ChevronLeft size={20} /> {backLabel}
        </button>
      )}
      <button type="button" aria-label={`切换团体，当前 ${ARTIST_LABEL[artist]}`}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1 text-[26px] font-black tracking-tight">
        {ARTIST_LABEL[artist]}
        <ChevronDown size={22} className={`text-[var(--dim)] transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button type="button" aria-label={`打开 ${ARTIST_LABEL[artist]} Shop${shopUnread > 0 ? `，${shopUnread} 条售卖通知` : ""}`}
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
        {onSettings && (
          <button type="button" aria-label="打开设置" onClick={onSettings}
            className="flex h-11 w-11 items-center justify-center rounded-full text-[#c9ccd4] active:scale-[0.95] transition-transform">
            <Settings size={27} />
          </button>
        )}
      </div>

      {open && (
        <>
          <button type="button" aria-label="关闭团体切换" className="fixed inset-0 z-30 cursor-default"
            onClick={() => setOpen(false)} />
          <div className="sheet-up absolute left-0 top-full z-40 mt-2 w-72 rounded-3xl border border-[var(--border)] bg-[#1d1f24] p-3 shadow-2xl"
            role="menu" aria-label="切换团体">
            {ARTISTS.map((a) => {
              const active = a === artist;
              const isFollowed = followed.has(a);
              return (
                <div key={a} className="flex items-center gap-2 rounded-2xl px-2 py-1.5">
                  {isFollowed || active ? (
                    <button type="button" role="menuitem"
                      aria-label={`切换到 ${ARTIST_LABEL[a]}`}
                      onClick={() => { setOpen(false); if (!active) onEnter(a); }}
                      className="flex flex-1 items-center justify-between rounded-xl px-2 py-2 text-left">
                      <span className="text-lg font-black" style={{ color: ARTIST_THEME[a].accent }}>
                        {ARTIST_LABEL[a]}
                      </span>
                      {active
                        ? <Check size={18} className="text-[var(--accent)]" />
                        : <span className="text-xs text-[var(--dim)]">已关注</span>}
                    </button>
                  ) : (
                    <>
                      <span className="flex-1 px-2 text-lg font-black text-[var(--dim)]">
                        {ARTIST_LABEL[a]}
                      </span>
                      <FollowButton artist={a} onReveal={(r) => { setOpen(false); onReveal(r); }}
                        className="flex items-center gap-1 rounded-full px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50" />
                    </>
                  )}
                </div>
              );
            })}
            <button type="button" role="menuitem" aria-label="返回全部团体"
              onClick={() => { setOpen(false); onGroups(); }}
              className="mt-1 w-full rounded-xl bg-[var(--surface2)] py-2.5 text-sm font-semibold">
              全部团体
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/** 粉丝名：tripleS WAV / ARTMS OURII / idntt Denju（2026-08 Gravity 公布） */
const FANDOM_NAME: Record<Artist, string> = {
  triples: "WAV", artms: "OURII", idntt: "Denju",
};

/** 设置弹层（Profile 顶部齿轮）：个人简介、换头像、清除数据、切换账号 */
function SettingsSheet({ state, artist, onClose, onAvatar, onClear, onLogout }: {
  state: State; artist: Artist;
  onClose: () => void; onAvatar: () => void; onClear: () => void;
  onLogout: () => void;
}) {
  const invalidate = useInvalidateAll();
  const [bio, setBio] = useState(state.bio ?? "");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const saveBio = useMutation({
    mutationFn: () => api.updateBio({ bio: bio.trim() }),
    onSuccess: () => { setError(""); setSaved(true); invalidate(); },
    onError: (e) => setError(e instanceof Error ? e.message : "保存失败，请重试"),
  });
  const rowCls = "flex w-full items-center justify-between rounded-2xl bg-[var(--surface2)] px-4 py-3.5 text-left font-semibold active:scale-[0.99] transition-transform";
  return (
    <div className="fixed inset-0 z-[90] flex items-start justify-center bg-black/70 px-3 pt-[max(1rem,4dvh)]"
      role="dialog" aria-modal="true" aria-label="设置">
      <button type="button" aria-label="关闭设置" className="absolute inset-0" onClick={onClose} />
      <div className="sheet-up relative max-h-[86dvh] w-full max-w-sm overflow-y-auto rounded-3xl bg-[#1d2129] p-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-black">设置</h2>
          <button type="button" aria-label="关闭设置" onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--surface2)]">
            <X size={18} />
          </button>
        </div>
        <p className="mt-1 text-sm text-[var(--dim)]">
          {state.nickname}{state.username ? ` · @${state.username}` : " · 游客模拟账号"}
        </p>
        <label className="mt-5 block text-sm font-bold" htmlFor="profile-bio">
          个人简介
        </label>
        <textarea id="profile-bio" value={bio} rows={3}
          {...FIELDS.updateBio.bio}
          onChange={(e) => { setBio(e.target.value); setSaved(false); }}
          placeholder="请填写个人简介。"
          className="mt-2 w-full resize-none rounded-2xl bg-[var(--surface2)] px-4 py-3 outline-none placeholder:text-[var(--dim)]" />
        <ErrorNote text={error} />
        {saved && (
          <p role="status" className="mt-2 text-sm text-[var(--green)]">个人简介已保存 ✓</p>
        )}
        <button type="button" disabled={saveBio.isPending}
          onClick={() => saveBio.mutate()}
          className="mt-3 w-full rounded-2xl bg-[var(--accent)] py-3.5 font-bold text-white disabled:opacity-50">
          {saveBio.isPending ? "保存中…" : "保存个人简介"}
        </button>
        <div className="mt-4 space-y-2">
          <button type="button" onClick={onAvatar}
            aria-label={`更换 ${ARTIST_LABEL[artist]} 头像，从拥有的 Objekt 中选择`}
            className={rowCls}>
            更换 {ARTIST_LABEL[artist]} 头像
            <ChevronRight size={18} className="text-[var(--dim)]" />
          </button>
          <button type="button" onClick={onLogout}
            aria-label="退出登录 / 切换账号" className={rowCls}>
            切换账号
            <LogOut size={18} className="text-[var(--dim)]" />
          </button>
          <button type="button" onClick={onClear}
            aria-label="清除当前账号全部模拟数据，回到初始"
            className="flex w-full items-center justify-between rounded-2xl bg-[rgba(255,90,90,0.12)] px-4 py-3.5 text-left font-semibold text-[var(--red)] active:scale-[0.99] transition-transform">
            清除数据
            <Trash2 size={18} />
          </button>
        </div>
      </div>
    </div>
  );
}

/** 收藏的 Objekt 选择：从拥有的卡里多选最多 12 张，按点选顺序展示 */
function FavoritePicker({ artist, initial, onClose }: {
  artist: Artist; initial: string[]; onClose: () => void;
}) {
  const invalidate = useInvalidateAll();
  const [picked, setPicked] = useState<string[]>(initial);
  const [error, setError] = useState("");
  const collection = useQuery({
    queryKey: ["collection", artist, "all", "all", "all", false, false, "", "recent"],
    queryFn: () => api.listCollection({
      artist, member: "all", season: "all", class: "all",
      transferableOnly: false, unclaimedOnly: false, search: "", sort: "recent",
    }),
  });
  const save = useMutation({
    mutationFn: () => api.setFavorites({ artist, slugs: picked }),
    onSuccess: () => { invalidate(); onClose(); },
    onError: (e) => setError(e instanceof Error ? e.message : "保存失败，请重试"),
  });
  const toggle = (slug: string) => {
    setError("");
    setPicked((prev) => {
      if (prev.includes(slug)) return prev.filter((s) => s !== slug);
      if (prev.length >= 12) {
        setError("收藏的 Objekt 最多 12 张，先取消一张再选。");
        return prev;
      }
      return [...prev, slug];
    });
  };
  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-center bg-black/60"
      role="dialog" aria-modal="true" aria-label="编辑收藏的 Objekt">
      <button type="button" aria-label="关闭收藏选择" className="absolute inset-0"
        onClick={onClose} />
      <div className="sheet-up relative flex max-h-[86dvh] w-full max-w-lg flex-col rounded-t-[28px] bg-[#1d2129] px-5 pb-safe pt-3 shadow-2xl">
        <div className="mx-auto mb-4 h-1.5 w-14 shrink-0 rounded-full bg-white/25" aria-hidden="true" />
        <div className="flex shrink-0 items-center justify-between gap-3">
          <h2 className="text-[22px] font-black">收藏的 Objekt</h2>
          <span className="text-sm font-semibold text-[var(--dim)]">
            已选 {picked.length}/12
          </span>
        </div>
        <p className="mt-1 shrink-0 text-sm text-[var(--dim)]">
          按点选顺序展示，Profile 折叠时显示前 3 张。
        </p>
        <ErrorNote text={error} />
        <div className="scrollbar-none mt-4 min-h-0 flex-1 overflow-y-auto pb-4">
          {collection.isPending ? (
            <p className="py-10 text-center text-[var(--dim)]">加载拥有的 Objekt…</p>
          ) : collection.error ? (
            <p role="alert" className="py-10 text-center text-[var(--red)]">
              加载失败，关闭后重试。
            </p>
          ) : (collection.data?.groups.length ?? 0) === 0 ? (
            <p className="py-10 text-center text-[var(--dim)]">
              还没有 {ARTIST_LABEL[artist]} Objekt。
            </p>
          ) : (
            <div className="grid grid-cols-4 gap-2.5">
              {(collection.data?.groups ?? []).map((g) => {
                const idx = picked.indexOf(g.card.slug);
                const selected = idx >= 0;
                return (
                  <button key={g.card.slug} type="button" aria-pressed={selected}
                    aria-label={`${selected ? "取消收藏" : "收藏"} ${g.card.collectionId}`}
                    onClick={() => toggle(g.card.slug)}
                    className="relative text-left active:scale-[0.97] transition-transform">
                    <span className={`block rounded-[10px] ${
                      selected ? "ring-2 ring-[var(--accent)]" : ""
                    }`}>
                      <CardFace card={g.card} />
                    </span>
                    {selected && (
                      <span className="absolute -right-1 -top-1 flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent)] text-[12px] font-black text-white">
                        {idx + 1}
                      </span>
                    )}
                    <span className="mt-1 block truncate text-[11px] text-[var(--dim)]">
                      {g.card.collectionId}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <button type="button" disabled={save.isPending}
          onClick={() => save.mutate()} aria-label="保存收藏的 Objekt"
          className="mb-3 w-full shrink-0 rounded-2xl bg-[var(--accent)] py-4 text-[17px] font-bold text-white disabled:opacity-50">
          {save.isPending ? "保存中…" : "应用"}
        </button>
      </div>
    </div>
  );
}

function ProfilePage({ state, stat, artist, avatarSignal, clearSignal, onEditProfile }: {
  state: State; stat: ArtistStat; artist: Artist;
  avatarSignal: number; clearSignal: number; onEditProfile: () => void;
}) {
  const nav = useNav();
  const invalidate = useInvalidateAll();
  const [error, setError] = useState("");
  const [received, setReceived] = useState(0);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [clearError, setClearError] = useState("");
  const [favExpanded, setFavExpanded] = useState(false);
  const [favPickerOpen, setFavPickerOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchSubmitted, setSearchSubmitted] = useState("");
  const recent = useQuery({
    queryKey: ["recent", artist],
    queryFn: () => api.recentCards({ artist }),
  });
  const profile = useQuery({
    queryKey: ["profile", artist],
    queryFn: () => api.profileInfo({ artist }),
  });
  const search = useQuery({
    queryKey: ["searchProfiles", artist, searchSubmitted],
    queryFn: () => api.searchProfiles({ artist, query: searchSubmitted }),
    enabled: searchSubmitted.length > 0,
  });
  const receiveAll = useMutation({
    mutationFn: () => api.receiveAll({ artist }),
    onSuccess: (data) => { setReceived(data.received); setError(""); invalidate(); },
    onError: (e) => setError(e instanceof Error ? e.message : "领取失败"),
  });
  const clearData = useMutation({
    mutationFn: () => api.resetSimulator({}),
    onSuccess: () => {
      setClearOpen(false);
      setClearError("");
      // 清除后关注为 0，App 自动回到选团体领 Welcome 的初始页
      invalidate();
      scrollAppTop();
    },
    onError: (e) => setClearError(e instanceof Error ? e.message : "清除失败，请重试"),
  });
  // 设置弹层里的「更换头像 / 清除数据」信号
  useEffect(() => { if (avatarSignal > 0) setAvatarOpen(true); }, [avatarSignal]);
  useEffect(() => {
    if (clearSignal > 0) { setClearError(""); setClearOpen(true); }
  }, [clearSignal]);
  useEffect(() => {
    setFavExpanded(false); setSearchQuery(""); setSearchSubmitted("");
  }, [artist]);
  const follow = state.follows.find((f) => f.artist === artist);
  const totalOwned = state.artists.reduce((sum, a) => sum + a.ownedCount, 0);
  const dPlus = follow
    ? Math.max(1, Math.floor((Date.now() - follow.followedAt) / 86400_000) + 1)
    : 1;
  const favorites = profile.data?.favorites ?? [];
  const shownFavorites = favExpanded ? favorites : favorites.slice(0, 3);
  const avatar = avatarOf(state, artist);

  return (
    <div>
      {/* 头像 + 昵称 + 活动记录（照 Cosmo 截图） */}
      <header className="flex items-center gap-3.5 pt-1">
        <button type="button" aria-label={`更换 ${ARTIST_LABEL[artist]} 头像，从拥有的 Objekt 中选择，只改这个团体`}
          onClick={() => setAvatarOpen(true)}
          className="relative shrink-0 rounded-full active:scale-[0.97] transition-transform">
          <Avatar nickname={state.nickname} avatar={avatar} size={64} />
          <span className="absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent)] text-white ring-2 ring-black">
            <Camera size={12} />
          </span>
        </button>
        <button type="button" onClick={onEditProfile}
          aria-label={`编辑个人资料，当前昵称 ${state.nickname}`}
          className="flex min-w-0 flex-1 items-center gap-1 text-left">
          <span className="truncate text-[26px] font-black leading-tight">
            {state.nickname}
          </span>
          <ChevronRight size={22} className="shrink-0 text-[var(--dim)]" />
        </button>
        <button type="button" aria-label="打开活动记录"
          onClick={() => nav.go("profile", "history")}
          className="relative flex shrink-0 items-center gap-1.5 rounded-2xl bg-[#262a31] px-4 py-3 text-[15px] font-semibold active:scale-[0.97] transition-transform">
          <History size={19} /> 活动记录
          <span aria-hidden="true"
            className="absolute -right-1.5 -top-1.5 flex h-6 w-6 items-center justify-center rounded-lg bg-[var(--accent)] text-white">
            <Lock size={13} />
          </span>
        </button>
      </header>
      <p className="mt-4 text-[17px] text-[#c9ccd4]">
        with {FANDOM_NAME[artist]}{" "}
        <span className="font-semibold text-[#b07dff]">D+{dPlus}</span>
        {" · "}连续登录 {profile.data?.loginStreak ?? 1} 天
      </p>
      <button type="button" onClick={onEditProfile}
        aria-label={state.bio ? `编辑个人简介，当前：${state.bio}` : "填写个人简介"}
        className="mt-2.5 block max-w-full text-left text-[16px] leading-relaxed text-[var(--dim)]">
        {state.bio ?? "请填写个人简介。"}
      </button>
      {avatarOpen && (
        <AvatarObjektPicker state={state} artist={artist}
          onClose={() => setAvatarOpen(false)} />
      )}

      {/* 粉丝俱乐部条（满宽出血，照截图） */}
      <button type="button"
        aria-label={stat.passPlan
          ? `粉丝俱乐部，已加入 ${stat.passPlan === "passplus" ? "Pass+" : "Pass"}，打开 Pass`
          : "粉丝俱乐部，暂无已加入粉丝俱乐部，打开 Pass 订阅"}
        onClick={() => nav.go("profile", "pass")}
        className="-mx-4 mt-5 flex w-[calc(100%+2rem)] items-center gap-2.5 bg-[#17191d] px-4 py-4 text-left text-[16px] font-semibold text-[#c9ccd4] active:bg-[#1e2127]">
        <BadgeCheck size={22} className="shrink-0 text-[#c9ccd4]" />
        粉丝俱乐部
        <span aria-hidden="true" className="text-[var(--dim)]">|</span>
        <span className="truncate text-[var(--dim)]">
          {stat.passPlan
            ? `已加入 ${stat.passPlan === "passplus" ? "Pass+" : "Pass"} · ${stat.passMemberCount} 位成员`
            : "暂无已加入粉丝俱乐部"}
        </span>
      </button>

      {/* 搜索他人的资料 */}
      <form className="mt-4"
        onSubmit={(e) => { e.preventDefault(); setSearchSubmitted(searchQuery.trim()); }}>
        <label className="flex items-center gap-2.5 rounded-2xl bg-[#262a31] px-4 py-3.5">
          <Search size={20} className="shrink-0 text-[var(--dim)]" />
          <input value={searchQuery} {...FIELDS.searchProfiles.query}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索他人的资料" aria-label="搜索他人的资料，输入昵称或用户名"
            className="min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-[var(--dim)]" />
          {searchQuery && (
            <button type="button" aria-label="清除搜索"
              onClick={() => { setSearchQuery(""); setSearchSubmitted(""); }}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-black/40">
              <X size={15} />
            </button>
          )}
        </label>
      </form>
      {searchSubmitted && (
        <div className="mt-3">
          {search.isPending ? (
            <p className="py-4 text-center text-sm text-[var(--dim)]">搜索中…</p>
          ) : search.error ? (
            <p role="alert" className="py-4 text-center text-sm text-[var(--red)]">
              搜索失败，稍后再试。
            </p>
          ) : (search.data?.results.length ?? 0) === 0 ? (
            <p className="py-4 text-center text-sm text-[var(--dim)]">
              没有找到「{searchSubmitted}」的资料。
            </p>
          ) : (
            <ul className="space-y-2">
              {(search.data?.results ?? []).map((r) => (
                <li key={`${r.nickname}-${r.username ?? ""}`}
                  className="flex items-center gap-3 rounded-3xl bg-[#17191d] p-4">
                  {r.avatarUrl ? (
                    <img src={r.avatarUrl} alt={`${r.nickname} 头像`} loading="lazy"
                      className="h-[52px] w-[52px] shrink-0 rounded-full object-cover" />
                  ) : (
                    <span aria-hidden="true"
                      className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-full text-xl font-black text-white"
                      style={{ background: r.avatarColor }}>
                      {r.nickname.slice(0, 1)}
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[17px] font-black">
                      {r.nickname}
                      {r.username && (
                        <span className="ml-2 text-sm font-medium text-[var(--dim)]">
                          @{r.username}
                        </span>
                      )}
                    </span>
                    <span className="block truncate text-sm text-[var(--dim)]">
                      {r.bio ?? "请填写个人简介。"}
                    </span>
                    <span className="block text-sm text-[var(--dim)]">
                      {ARTIST_LABEL[artist]} 已持有 Objekt {r.ownedCount.toLocaleString()} 张
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* 收藏的 Objekt：三张 + 展开全文（照截图） */}
      <div className="mb-3 mt-7 flex items-center justify-between gap-3">
        <h2 className="text-[22px] font-black leading-tight">收藏的 Objekt</h2>
        {favorites.length > 3 ? (
          <button type="button" aria-expanded={favExpanded}
            aria-label={favExpanded ? "收起收藏的 Objekt" : "展开全文，查看全部收藏的 Objekt"}
            onClick={() => setFavExpanded((v) => !v)}
            className="flex shrink-0 items-center gap-1 text-[15px] font-medium text-[var(--dim)]">
            {favExpanded ? "收起" : "展开全文"}
            <ChevronDown size={18}
              className={`transition-transform ${favExpanded ? "rotate-180" : ""}`} />
          </button>
        ) : (
          <button type="button" aria-label="编辑收藏的 Objekt"
            onClick={() => setFavPickerOpen(true)}
            className="shrink-0 text-[15px] font-medium text-[var(--dim)]">
            编辑
          </button>
        )}
      </div>
      {shownFavorites.length > 0 ? (
        <>
          <div className="grid grid-cols-3 gap-2.5">
            {shownFavorites.map((card) => (
              <button key={card.slug} type="button"
                aria-label={`查看收藏的 Objekt ${card.collectionId}`}
                onClick={() => nav.openDetail(card.slug)}
                className="active:scale-[0.98] transition-transform">
                <CardFace card={card} />
              </button>
            ))}
          </div>
          {favExpanded && (
            <button type="button" aria-label="编辑收藏的 Objekt"
              onClick={() => setFavPickerOpen(true)}
              className="mt-3 w-full rounded-2xl bg-[#262a31] py-3 font-semibold active:scale-[0.99] transition-transform">
              编辑收藏的 Objekt
            </button>
          )}
        </>
      ) : (
        <div className="rounded-[26px] bg-[#17191d] p-5 text-center">
          <p className="text-[15px] leading-relaxed text-[var(--dim)]">
            {profile.isPending
              ? "加载收藏的 Objekt…"
              : stat.ownedCount > 0
                ? "还没有收藏的 Objekt，选几张最喜欢的放在这里。"
                : `还没有 ${ARTIST_LABEL[artist]} Objekt，去 Shop 购买后再来收藏。`}
          </p>
          {stat.ownedCount > 0 && !profile.isPending && (
            <button type="button" aria-label="添加收藏的 Objekt"
              onClick={() => setFavPickerOpen(true)}
              className="mt-3 rounded-full bg-[var(--accent)] px-6 py-2.5 font-bold text-white">
              添加收藏
            </button>
          )}
        </div>
      )}
      {favPickerOpen && (
        <FavoritePicker artist={artist}
          initial={favorites.map((c) => c.slug)}
          onClose={() => setFavPickerOpen(false)} />
      )}

      {/* Overview / 徽章 / 排名 / 拥有的 Objekt / Premier（照截图各节） */}
      <RankingSection artist={artist} nickname={state.nickname}
        avatar={avatar} como={stat.como} />

      {stat.ownedCount === 0 && (
        <section className="mt-5 rounded-3xl bg-[var(--surface)] p-5 text-center">
          <p className="text-lg font-bold">{ARTIST_LABEL[artist]} 收藏 0 张</p>
          <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
            无初始 Objekt。去 Shop 无限购买开包，获得第一张 {ARTIST_LABEL[artist]} 卡，
            并按 Class 规则得 {ARTIST_THEME[artist].comoName}。
          </p>
          <button type="button" onClick={() => nav.go("profile", "shop")}
            className="mt-4 rounded-full bg-[var(--accent)] px-6 py-3 font-bold text-white">
            去开包 / 商店
          </button>
        </section>
      )}

      {stat.unclaimedCount > 0 && (
        <section className="mt-5 rounded-3xl border p-4"
          style={{ borderColor: `${ARTIST_THEME[artist].accent}88`, background: ARTIST_THEME[artist].soft }}>
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-bold">{ARTIST_LABEL[artist]} 有 {stat.unclaimedCount} 张 Reward 未领取</h2>
              <p className="text-sm text-[var(--dim)]">只有 Reward 需要领取，紫色框领取后才能传送和 Spin</p>
            </div>
            <button type="button" disabled={receiveAll.isPending} onClick={() => receiveAll.mutate()}
              className="shrink-0 rounded-full bg-[var(--accent)] px-4 py-2.5 font-semibold text-white disabled:opacity-50">
              Receive all
            </button>
          </div>
          {(recent.data?.unclaimed ?? []).length > 0 && (
            <div className="mt-3 grid grid-cols-4 gap-2.5">
              {(recent.data?.unclaimed ?? []).slice(0, 8).map((u) => (
                <CardTile key={u.card.slug} card={u.card} count={u.count} unclaimed={u.count} />
              ))}
            </div>
          )}
        </section>
      )}
      {received > 0 && stat.unclaimedCount === 0 && (
        <p role="status" className="mt-4 rounded-lg bg-[rgba(61,214,140,0.12)] px-3 py-2 text-sm text-[var(--green)]">
          已领取 {received} 张 {ARTIST_LABEL[artist]} 卡，全部进收藏了 ✓
        </p>
      )}
      <ErrorNote text={error} />

      {/* 清除数据：清空当前账号全部模拟数据，回到初始（二次确认） */}
      <section className="mt-8 rounded-3xl border border-[rgba(255,90,90,0.35)] bg-[rgba(255,90,90,0.06)] p-4">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[rgba(255,90,90,0.16)]">
            <Trash2 size={22} className="text-[var(--red)]" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-bold">清除数据</span>
            <span className="block text-sm leading-snug text-[var(--dim)]">
              清空当前账号三个团体的全部收藏、COMO、关注、Grid、Pass/Pass+ 与签售记录，回到初始
            </span>
          </span>
        </div>
        <button type="button"
          aria-label="清除当前账号全部模拟数据，回到初始"
          onClick={() => { setClearError(""); setClearOpen(true); }}
          className="mt-3 w-full rounded-full border border-[var(--red)] py-3 font-bold text-[var(--red)] active:scale-[0.99] transition-transform">
          清除数据
        </button>
      </section>

      {clearOpen && (
        <div className="fixed inset-0 z-[90] flex items-start justify-center bg-black/70 px-3 pt-[max(1rem,4dvh)]"
          role="dialog" aria-modal="true" aria-label="确认清除全部模拟数据">
          <div className="sheet-up w-full max-w-sm rounded-3xl bg-[var(--surface)] p-5">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[rgba(255,90,90,0.16)]">
              <TriangleAlert size={26} className="text-[var(--red)]" />
            </span>
            <h2 className="mt-3 text-lg font-black">确认清除全部数据？</h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
              当前账号「{state.nickname}」的模拟数据会被全部清除，无法恢复：
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed text-[var(--dim)]">
              <li>三个团体共 {totalOwned.toLocaleString()} 张 Objekt 收藏与未领取卡</li>
              <li>COMO 余额与账单、已完成 Grid、Spin 与传送记录、Ranking 奖励记录</li>
              <li>已关注的 {state.follows.length} 个团体与各团头像</li>
              <li>Pass / Pass+ 订阅、频道聊天与签售报名记录</li>
            </ul>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
              账号和昵称保留，清除后回到初始：重新选关注团体、领 Welcome Objekt。
            </p>
            <ErrorNote text={clearError} />
            <div className="mt-4 flex gap-2">
              <button type="button" disabled={clearData.isPending}
                onClick={() => setClearOpen(false)}
                className="flex-1 rounded-full bg-[var(--surface2)] py-3 font-bold disabled:opacity-50">
                取消
              </button>
              <button type="button" disabled={clearData.isPending}
                aria-label="确认清除当前账号全部模拟数据"
                onClick={() => clearData.mutate()}
                className="flex-1 rounded-full bg-[var(--red)] py-3 font-bold text-white disabled:opacity-50">
                {clearData.isPending ? "清除中…" : "确认清除"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Collect 顶部切换：Collect（原筛选 + 一行 7 张，不动）/ 收集度卡册
 * （成员头像排 + 全部季节收集度与卡面）。两边都保持挂载，
 * 切回来时 Collect 的筛选与卡册选中的成员都还在。
 */
function CollectPage({ artist }: { artist: Artist }) {
  const [view, setView] = useState<"collect" | "album">("collect");
  const [albumVisited, setAlbumVisited] = useState(false);
  const tabCls = (active: boolean) =>
    `flex-1 rounded-full py-2.5 text-[15px] font-bold transition-colors ${
      active ? "bg-[var(--accent)] text-white" : "text-[var(--dim)]"
    }`;
  return (
    <div>
      <div
        className="mb-3 flex gap-1 rounded-full bg-[var(--surface)] p-1"
        role="tablist"
        aria-label="Collect 与收集度卡册切换"
      >
        <button type="button" role="tab" aria-selected={view === "collect"}
          aria-label="切换到 Collect 收藏"
          onClick={() => setView("collect")}
          className={tabCls(view === "collect")}>
          Collect
        </button>
        <button type="button" role="tab" aria-selected={view === "album"}
          aria-label="切换到收集度卡册"
          onClick={() => { setView("album"); setAlbumVisited(true); }}
          className={tabCls(view === "album")}>
          收集度卡册
        </button>
      </div>
      <div className={view === "album" ? "hidden" : ""}>
        <CollectionPage artist={artist} mode="collect" />
      </div>
      {albumVisited && (
        <div className={view === "collect" ? "hidden" : ""}>
          <CollectionAlbum key={artist} artist={artist} />
        </div>
      )}
    </div>
  );
}

/**
 * mode="collect"：Collect 页，只保留筛选和 Objekt（一行 7 张），点卡看详情。
 * mode="send"：Play 里的传送页，多选卡 + 填昵称传送（原 Collect 下方的传送功能挪到这里）。
 */
function CollectionPage({ artist, mode, preselect }: {
  artist: Artist; mode: "collect" | "send";
  preselect?: { ownedId: number; signal: number } | null;
}) {
  const nav = useNav();
  const selectMode = mode === "send";
  const [member, setMember] = useState("all");
  const [season, setSeason] = useState("all");
  const [cls, setCls] = useState("all");
  const [transferableOnly, setTransferableOnly] = useState(selectMode);
  const [unclaimedOnly, setUnclaimedOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<"recent" | "cardNo" | "member" | "rarity">("recent");
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [stackSlug, setStackSlug] = useState<string | null>(null);
  const [nickname, setNickname] = useState("");
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const invalidate = useInvalidateAll();

  useEffect(() => {
    setMember("all"); setSeason("all"); setCls("all");
    setSearch(""); setTransferableOnly(selectMode); setUnclaimedOnly(false);
    setSelectedIds(new Set()); setStackSlug(null); setMsg(""); setError("");
  }, [artist, selectMode]);

  useEffect(() => {
    if (preselect) {
      setSelectedIds(new Set([preselect.ownedId]));
      setMsg("已选定这一张（序列号见已选数量），填接收者昵称即可传送");
    }
  }, [preselect]);

  const collection = useQuery({
    queryKey: ["collection", artist, member, season, cls, transferableOnly, unclaimedOnly, search, sort],
    queryFn: () => api.listCollection({
      artist, member, season, class: cls, transferableOnly, unclaimedOnly, search, sort,
    }),
  });

  const send = useMutation({
    mutationFn: async () => {
      const ownedIds = [...selectedIds];
      if (!ownedIds.length) throw new Error("先点开叠摞，选具体一张序列号再传送");
      if (ownedIds.length > 50) throw new Error("一次最多传送 50 张，先取消一些已选");
      return api.sendCards({ artist, ownedIds, nickname: nickname.trim() });
    },
    onSuccess: (data) => {
      setError("");
      setMsg(`已模拟传送 ${data.sent} 张 ${ARTIST_LABEL[artist]} 卡给「${data.nickname}」，已获得的 COMO 保留`);
      setSelectedIds(new Set());
      setNickname("");
      setStackSlug(null);
      invalidate();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "传送失败"),
  });

  const groups = collection.data?.groups ?? [];
  const facets = collection.data?.facets;
  const totalOwned = collection.data?.totalOwned ?? 0;

  // New 标志满 24 小时自动消失：有 New 卡时每分钟刷新一次收藏
  const hasNew = groups.some((g) => g.newCount > 0);
  const refetchCollection = collection.refetch;
  useEffect(() => {
    if (!hasNew) return;
    const t = window.setInterval(() => { void refetchCollection(); }, 60_000);
    return () => window.clearInterval(t);
  }, [hasNew, refetchCollection]);

  const toggleId = (ownedId: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(ownedId)) next.delete(ownedId); else next.add(ownedId);
      return next;
    });
  };
  const stackGroup = groups.find((g) => g.card.slug === stackSlug) ?? null;

  const selectCls = "min-w-0 flex-1 rounded-full bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)]";

  return (
    <div>
      {selectMode && (
        <>
          <h1 className="text-xl font-bold">{ARTIST_LABEL[artist]} 传送</h1>
          <p className="mb-3 mt-1 text-sm leading-relaxed text-[var(--dim)]">
            点开叠摞选具体一张序列号，可多选；填接收者昵称后模拟传送，
            已获得的 {ARTIST_THEME[artist].comoName} 保留。不可传送的卡选不了。
          </p>
        </>
      )}
      {/* Collect 只保留筛选栏和 Objekt 网格（一行 7 张）：无标题、无说明、
          无提示条，网格下方不放任何区块/按钮/入口；
          账单/COMO 在 Profile，Spin/Gravity/传送在 Play，Grid 在 Grid 页 */}
      {selectMode && msg && <p role="status" className="mb-3 rounded-lg bg-[rgba(61,214,140,0.12)] px-3 py-2 text-sm text-[var(--green)]">{msg}</p>}
      {selectMode && <ErrorNote text={error} />}

      <div className="relative">
        <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--dim)]" />
        <input {...FIELDS.listCollection.search} aria-label={`搜索 ${ARTIST_LABEL[artist]} 卡片`}
          value={search} onChange={(e) => setSearch(e.target.value)}
          placeholder={`搜索 ${ARTIST_LABEL[artist]} 成员 / 赛季 / 卡号`}
          className="w-full rounded-full bg-[var(--surface)] py-2.5 pl-10 pr-9 text-sm outline-none placeholder:text-[var(--dim)]" />
        {search && (
          <button type="button" aria-label="清除搜索" onClick={() => setSearch("")}
            className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-[var(--surface2)]">
            <X size={14} />
          </button>
        )}
      </div>

      <div className="mt-2.5 flex gap-2">
        <select aria-label="按成员筛选" className={selectCls} value={member} onChange={(e) => setMember(e.target.value)}>
          <option value="all">全部成员</option>
          {(facets?.members ?? []).map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        <select aria-label="按赛季筛选" className={selectCls} value={season} onChange={(e) => setSeason(e.target.value)}>
          <option value="all">全部赛季</option>
          {(facets?.seasons ?? []).map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <select aria-label="按 Class 筛选" className={selectCls} value={cls} onChange={(e) => setCls(e.target.value)}>
          <option value="all">全部 Class</option>
          {(facets?.classes ?? []).map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <button type="button" aria-pressed={transferableOnly} onClick={() => setTransferableOnly((v) => !v)}
          className={`rounded-full px-3.5 py-1.5 text-sm font-medium ${
            transferableOnly ? "bg-[var(--accent)] text-white" : "bg-[var(--surface)] text-[var(--dim)]"
          }`}>
          只看可传送
        </button>
        <button type="button" aria-pressed={unclaimedOnly} onClick={() => setUnclaimedOnly((v) => !v)}
          className={`rounded-full px-3.5 py-1.5 text-sm font-medium ${
            unclaimedOnly ? "bg-[var(--accent)] text-white" : "bg-[var(--surface)] text-[var(--dim)]"
          }`}>
          只看未领取
        </button>
        <select aria-label="排序方式" value={sort}
          onChange={(e) => setSort(e.target.value as typeof sort)}
          className="ml-auto rounded-full bg-[var(--surface)] px-3 py-1.5 text-sm">
          <option value="recent">最近获得</option>
          <option value="cardNo">按卡号</option>
          <option value="member">按成员</option>
          <option value="rarity">按稀有度</option>
        </select>
      </div>

      {/* Collect 不放加载/空状态说明，筛选栏下面直接是网格；
          传送页保留空状态提示，方便知道为什么没卡可选 */}
      {selectMode && collection.isPending && <p className="py-12 text-center text-[var(--dim)]">加载收藏…</p>}
      {selectMode && collection.data && totalOwned === 0 && (
        <p className="py-12 text-center text-sm text-[var(--dim)]">
          {ARTIST_LABEL[artist]} Collect 0 张
        </p>
      )}
      {selectMode && collection.data && totalOwned > 0 && groups.length === 0 && (
        <p className="py-12 text-center text-sm text-[var(--dim)]">
          没有符合条件的 Objekt
        </p>
      )}
      <div className="mt-3 grid grid-cols-7 gap-1.5">
        {groups.map((g) => (
          <CardTile key={g.card.slug} card={g.card} count={g.count} compact
            unclaimed={g.unclaimed} gridLocked={g.gridLocked}
            zType={g.zType} unitLocked={g.unitLocked} reprint={g.reprint}
            newCount={g.newCount}
            selectMode={selectMode} selected={g.copies.some((c) => selectedIds.has(c.ownedId))}
            onToggleSelect={() => {
              if (!g.card.transferable) {
                setError(`「${g.card.collectionId}」是 ${g.card.class} 类，不可传送`);
                return;
              }
              if (g.sendable === 0) {
                setError(g.gridLocked > 0
                  ? g.zType > 0
                    ? `「${g.card.collectionId}」已用于 Unit Grid，锁定不能传送`
                    : `「${g.card.collectionId}」已用于 Grid 并锁定，不可传送`
                  : `「${g.card.collectionId}」还没领取，先 Receive all`);
                return;
              }
              setError(""); setStackSlug(g.card.slug);
            }} />
        ))}
      </div>

      {selectMode && stackGroup && (
        <StackSheet
          card={stackGroup.card}
          title="选择要传送的张"
          copies={stackGroup.copies.map((c) => ({
            ownedId: c.ownedId,
            serial: c.serial,
            selected: selectedIds.has(c.ownedId),
            disabled: !c.claimed || c.gridLocked || !stackGroup.card.transferable,
            note: !c.claimed ? "未领取，先 Receive all"
              : c.gridLocked ? (c.zType === 1 ? "已用于 Unit Grid，锁定" : "Grid 锁定")
              : !stackGroup.card.transferable ? `${stackGroup.card.class} 类不可传送`
              : c.reprint ? "RS/Reprint，可传送"
              : c.zType === 1 ? "Z-Type，可传送" : "可传送",
            actionLabel: "选这张",
          }))}
          onPick={toggleId}
          onClose={() => setStackSlug(null)}
          onViewCard={() => { setStackSlug(null); nav.openDetail(stackGroup.card.slug); }}
        />
      )}

      {selectMode && (
        <div className="sticky bottom-3 z-[70] mt-4">
          <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-2xl">
            <p className="text-sm font-semibold">
              已选 {selectedIds.size} 张 {ARTIST_LABEL[artist]} 卡
              <span className="ml-1 font-normal text-[var(--dim)]">模拟传送，已获得 COMO 保留</span>
            </p>
            <div className="mt-2.5 flex gap-2">
              <input {...FIELDS.sendCards.nickname} aria-label="接收者昵称" value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder="接收者昵称"
                className="min-w-0 flex-1 rounded-full bg-[var(--surface2)] px-4 py-2.5 text-sm outline-none placeholder:text-[var(--dim)]" />
              <button type="button" disabled={send.isPending || selectedIds.size === 0}
                onClick={() => {
                  if (!nickname.trim()) { setError("先填接收者昵称"); return; }
                  send.mutate();
                }}
                className="flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 py-2.5 font-semibold text-white disabled:opacity-45">
                <Send size={15} /> 传送
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}


type AvatarCrop = { x: number; y: number; sw: number; sh: number };

/**
 * 头像裁剪：放大缩小（滑杆 / 双指捏合 / 滚轮）+ 拖动位置。
 * 图片始终等比缩放（宽高同倍率），不改变卡面原比例、不拉伸变形。
 * 确认后只保存裁剪框在原图中的位置参数，不在浏览器里裁图上传，
 * 页面按参数等比缩放显示，避免裁图/上传环节失败。
 */
function AvatarCropEditor({ artist, slug, imageUrl, label, initialCrop, keepCurrent, onCancel, onSaved }: {
  artist: Artist;
  slug: string | null;
  imageUrl: string | null;
  label: string;
  initialCrop?: AvatarCrop | null;
  keepCurrent?: boolean;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinchDist = useRef(0);
  const [frame, setFrame] = useState(300);
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  const [srcUrl, setSrcUrl] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const baseScale = nat ? Math.max(frame / nat.w, frame / nat.h) : 1;
  const scale = baseScale * zoom;

  const clampOffset = (x: number, y: number, z: number) => {
    if (!nat) return { x, y };
    const s = baseScale * z;
    return {
      x: Math.min(0, Math.max(frame - nat.w * s, x)),
      y: Math.min(0, Math.max(frame - nat.h * s, y)),
    };
  };

  const resetView = (w: number, h: number, f: number) => {
    const s = Math.max(f / w, f / h);
    setZoom(1);
    setOffset({
      x: (f - w * s) / 2,
      y: -(h * s - f) * 0.18,
    });
  };

  useEffect(() => {
    const el = frameRef.current;
    if (el) setFrame(el.clientWidth);
  }, []);

  const [loadNonce, setLoadNonce] = useState(0);
  const renderFails = useRef(0);
  useEffect(() => {
    let alive = true;
    const show = (img: HTMLImageElement, url: string) => {
      if (!alive) return;
      setSrcUrl(url);
      setNat({ w: img.naturalWidth, h: img.naturalHeight });
      const f = frameRef.current?.clientWidth ?? 300;
      setFrame(f);
      if (initialCrop) {
        // 恢复上次保存的放大倍率与位置
        const bs = Math.max(f / img.naturalWidth, f / img.naturalHeight);
        const sc = f / (initialCrop.sw * img.naturalWidth);
        setZoom(Math.min(4, Math.max(1, sc / bs)));
        setOffset({
          x: -initialCrop.x * img.naturalWidth * sc,
          y: -initialCrop.y * img.naturalHeight * sc,
        });
      } else {
        resetView(img.naturalWidth, img.naturalHeight, f);
      }
    };
    // 单个地址试加载（带超时，挂住不黑屏干等）；成功返回图片，失败返回 null
    const tryLoad = (url: string) => new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image();
      const timer = window.setTimeout(() => resolve(null), 15000);
      img.onload = () => {
        window.clearTimeout(timer);
        resolve(img.naturalWidth > 0 && img.naturalHeight > 0 ? img : null);
      };
      img.onerror = () => { window.clearTimeout(timer); resolve(null); };
      img.src = url;
    });
    const freshUrl = async (kind: "thumb" | "front", repair: boolean) => {
      if (!slug) return null;
      try {
        const r = await api.cardImage({ slug, kind, repair });
        return r.imageUrl ?? r.thumbUrl;
      } catch {
        return null;
      }
    };
    const run = async () => {
      setError("");
      setNat(null);
      setSrcUrl(null);
      if (!slug && !imageUrl) {
        setError("没有可调整的头像图片");
        return;
      }
      // 候选列表里能显示、调整框却失败，通常是列表传来的地址已过期
      // （已渲染的图片还在、重新请求就失效）。所以先向服务端要新鲜地址，
      // 绝不给地址拼 ?fixed= 之类参数（会破坏签名导致必失败）。
      // 依次试：新鲜缩略图 → 列表传来的地址 → 服务端重新下载修复的缩略图
      // → 正面大图 → 修复后的正面大图，任一成功即可调整。
      const tried = new Set<string>();
      const attempt = async (url: string | null) => {
        if (!alive || !url || tried.has(url)) return false;
        tried.add(url);
        const img = await tryLoad(url);
        if (img && alive) { show(img, url); return true; }
        return false;
      };
      if (await attempt(await freshUrl("thumb", false))) return;
      if (await attempt(imageUrl)) return;
      if (await attempt(await freshUrl("thumb", true))) return;
      if (await attempt(await freshUrl("front", false))) return;
      if (await attempt(await freshUrl("front", true))) return;
      // 网络抖动时隔一会儿再要一次新鲜地址重试
      await new Promise((r) => setTimeout(r, 800));
      if (!alive) return;
      tried.clear();
      if (await attempt(await freshUrl("thumb", false))) return;
      if (await attempt(imageUrl)) return;
      if (alive) setError("这张卡图加载失败，点重试或换一张");
    };
    void run();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, imageUrl, loadNonce]);

  const applyZoom = (next: number) => {
    const z = Math.min(4, Math.max(1, next));
    if (!nat) { setZoom(z); return; }
    // 保持框中心对应的图片点不动
    const cx = (frame / 2 - offset.x) / scale;
    const cy = (frame / 2 - offset.y) / scale;
    const s = baseScale * z;
    setZoom(z);
    setOffset(clampOffset(frame / 2 - cx * s, frame / 2 - cy * s, z));
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      if (a && b) pinchDist.current = Math.hypot(a.x - b.x, a.y - b.y);
    }
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      if (a && b && pinchDist.current > 0) {
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        applyZoom(zoom * (d / pinchDist.current));
        pinchDist.current = d;
      }
      return;
    }
    setOffset((o) => clampOffset(o.x + e.clientX - prev.x, o.y + e.clientY - prev.y, zoom));
  };
  const endPointer = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    pinchDist.current = 0;
  };

  const confirm = async () => {
    if (!nat || saving) return;
    setSaving(true);
    setError("");
    try {
      // 裁剪框在原图中的位置（比例）：等比缩放，宽高同倍率不拉伸
      const side = frame / scale;
      const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
      await api.saveAvatarCrop({
        // 只保存到当前团体自己的头像，不影响其他团体；
        // 调整当前头像只改裁剪参数，不重复校验是否还拥有这张卡
        artist,
        slug: keepCurrent ? null : slug,
        crop: {
          x: clamp01(-offset.x / scale / nat.w),
          y: clamp01(-offset.y / scale / nat.h),
          sw: clamp01(side / nat.w),
          sh: clamp01(side / nat.h),
        },
      });
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "头像保存失败，请重试");
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[95] flex items-start justify-center bg-black/80 px-3 pt-[max(1rem,4dvh)]"
      role="dialog" aria-modal="true" aria-label="调整头像大小和位置">
      <div className="sheet-up relative w-full max-w-lg rounded-3xl bg-[#1d1f24] p-5 shadow-2xl">
        <h2 className="text-center font-bold">调整头像</h2>
        <p className="mt-1 truncate text-center text-sm text-[var(--dim)]">
          {label} · 拖动位置，双指捏合或拉滑杆放大缩小
        </p>

        <div ref={frameRef}
          role="application" aria-label="头像裁剪框，拖动调整位置"
          className="relative mx-auto mt-4 aspect-square w-full max-w-[320px] touch-none select-none overflow-hidden rounded-[28px] bg-black"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endPointer}
          onPointerCancel={endPointer}
          onWheel={(e) => applyZoom(zoom * (e.deltaY < 0 ? 1.08 : 0.92))}>
          {nat && srcUrl && (
            <img src={srcUrl} alt="" draggable={false}
              onError={() => {
                if (renderFails.current >= 2) return;
                renderFails.current += 1;
                setNat(null); setSrcUrl(null); setLoadNonce((n) => n + 1);
              }}
              className="pointer-events-none absolute left-0 top-0 max-w-none"
              style={{
                // 只定宽度、高度自动跟随原图比例：放大缩小都是等比，
                // 长宽比锁定 Objekt 原比例，绝不拉伸/压扁
                width: nat.w * scale, height: "auto", maxWidth: "none",
                transform: `translate(${offset.x}px, ${offset.y}px)`,
              }} />
          )}
          {!nat && !error && (
            <p className="flex h-full items-center justify-center text-sm text-[var(--dim)]">
              加载卡图…
            </p>
          )}
          <span aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-full ring-2 ring-white/70" />
        </div>

        <div className="mx-auto mt-4 flex max-w-[320px] items-center gap-3">
          <button type="button" aria-label="缩小头像" disabled={!nat}
            onClick={() => applyZoom(zoom / 1.2)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--surface2)] disabled:opacity-50">
            <Minus size={16} />
          </button>
          <input type="range" min={1} max={4} step={0.01} value={zoom}
            aria-label="缩放头像"
            disabled={!nat}
            onChange={(e) => applyZoom(Number(e.target.value))}
            className="min-w-0 flex-1 accent-[var(--accent)]" />
          <button type="button" aria-label="放大头像" disabled={!nat}
            onClick={() => applyZoom(zoom * 1.2)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--surface2)] disabled:opacity-50">
            <Plus size={16} />
          </button>
          <button type="button" aria-label="重置头像位置和大小" disabled={!nat}
            onClick={() => nat && resetView(nat.w, nat.h, frame)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--surface2)] disabled:opacity-50">
            <RotateCcw size={15} />
          </button>
        </div>

        <ErrorNote text={error} />
        {error && !nat && (
          <button type="button" onClick={() => setLoadNonce((n) => n + 1)}
            className="mx-auto mt-2 block rounded-full bg-[var(--surface2)] px-5 py-2 text-sm font-semibold">
            重试加载卡图
          </button>
        )}

        <div className="mt-4 flex gap-2 pb-safe">
          <button type="button" onClick={onCancel} disabled={saving}
            className="flex-1 rounded-full bg-[var(--surface2)] py-3 font-semibold disabled:opacity-50">
            取消
          </button>
          <button type="button" onClick={confirm} disabled={!nat || saving}
            className="flex-1 rounded-full bg-[var(--accent)] py-3 font-bold text-white disabled:opacity-50">
            {saving ? "保存中…" : "确认保存"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** 头像选择：只能从当前拥有的 Objekt 里选一张卡面作头像，只保存到当前团体自己的头像 */
function AvatarObjektPicker({ state, artist, onClose }: {
  state: State; artist: Artist; onClose: () => void;
}) {
  const nav = useNav();
  const invalidate = useInvalidateAll();
  const [filter, setFilter] = useState<"all" | Artist>(artist);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [crop, setCrop] = useState<{
    slug: string | null; imageUrl: string | null; label: string;
    initialCrop?: AvatarCrop | null; keepCurrent?: boolean;
  } | null>(null);
  const options = useQuery({
    queryKey: ["avatarOptions", filter, search],
    queryFn: () => api.avatarOptions({ artist: filter, search }),
  });
  const pick = useMutation({
    mutationFn: (slug: string | null) => api.setAvatarObjekt({ artist, slug }),
    onSuccess: () => { setError(""); invalidate(); onClose(); },
    onError: (e) => setError(e instanceof Error ? e.message : "头像保存失败，请重试"),
  });
  const cards = options.data?.cards ?? [];
  const avatar = avatarOf(state, artist);

  return (
    <div className="fixed inset-0 z-[90] flex items-start justify-center bg-black/70 px-3 pt-[max(1rem,4dvh)]"
      role="dialog" aria-modal="true" aria-label="从拥有的 Objekt 选择头像">
      <button type="button" aria-label="关闭头像选择" className="absolute inset-0" onClick={onClose} />
      <div className="sheet-up relative flex max-h-[82dvh] w-full max-w-lg flex-col rounded-3xl bg-[#1d1f24] p-5 shadow-2xl">
        <div className="mx-auto mb-3 h-1.5 w-14 shrink-0 rounded-full bg-white/25" aria-hidden="true" />
        <div className="flex items-center gap-3">
          <Avatar nickname={state.nickname} avatar={avatar} size={48} />
          <div className="min-w-0 flex-1">
            <h2 className="font-bold">用拥有的 Objekt 做 {ARTIST_LABEL[artist]} 头像</h2>
            <p className="text-sm leading-snug text-[var(--dim)]">
              点一张你收藏的卡面，可放大缩小、拖动位置，确认后只改 {ARTIST_LABEL[artist]} 的头像，不影响其他团体
            </p>
            {avatar.avatarUrl && (
              <button type="button"
                onClick={() => setCrop({
                  slug: avatar.avatarSlug, imageUrl: avatar.avatarUrl, label: "当前头像",
                  initialCrop: avatar.avatarCrop, keepCurrent: true,
                })}
                className="mt-1.5 rounded-full bg-[var(--surface2)] px-3 py-1 text-xs font-semibold">
                调整当前头像大小 / 位置
              </button>
            )}
          </div>
          <button type="button" aria-label="关闭" onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--surface2)]">
            <X size={17} />
          </button>
        </div>

        <div className="mt-4 flex shrink-0 gap-2" role="tablist" aria-label="按团体筛选拥有的 Objekt">
          {([
            { id: "all" as const, label: "全部" },
            ...ARTISTS.map((a) => ({ id: a as "all" | Artist, label: ARTIST_LABEL[a] })),
          ]).map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={filter === t.id}
              aria-label={`只看 ${t.label} 拥有的 Objekt`}
              onClick={() => setFilter(t.id)}
              className={`flex-1 rounded-full py-2 text-sm font-bold ${
                filter === t.id ? "bg-[var(--accent)] text-white" : "bg-[var(--surface2)] text-[var(--dim)]"
              }`}>
              {t.label}
            </button>
          ))}
        </div>
        <div className="relative mt-2.5 shrink-0">
          <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--dim)]" />
          <input {...FIELDS.avatarOptions.search} aria-label="搜索拥有的 Objekt"
            value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索成员 / 赛季 / 卡号"
            className="w-full rounded-full bg-[var(--surface2)] py-2.5 pl-10 pr-9 text-sm outline-none placeholder:text-[var(--dim)]" />
          {search && (
            <button type="button" aria-label="清除搜索" onClick={() => setSearch("")}
              className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-[var(--surface)]">
              <X size={14} />
            </button>
          )}
        </div>
        <ErrorNote text={error} />

        <div className="mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {options.isPending && <p className="py-14 text-center text-[var(--dim)]">加载拥有的 Objekt…</p>}
          {options.error && (
            <p role="alert" className="py-14 text-center text-sm text-[var(--red)]">
              加载失败，关掉重试一次。
            </p>
          )}
          {options.data && cards.length === 0 && (
            <div className="py-12 text-center">
              <p className="font-semibold">这里还没有拥有的 Objekt</p>
              <p className="mt-1 text-sm text-[var(--dim)]">
                {search ? "换个关键词，或切换团体看看。" : "去 Shop 开包获得卡后，就能用卡面做头像。"}
              </p>
              {!search && (
                <button type="button"
                  onClick={() => { onClose(); nav.go("profile", "shop"); }}
                  className="mt-4 rounded-full bg-[var(--accent)] px-6 py-3 font-bold text-white">
                  去 Shop 开包
                </button>
              )}
            </div>
          )}
          <div className="grid grid-cols-4 gap-2.5 pb-1">
            {cards.map(({ card, count }) => {
              const selected = avatar.avatarSlug === card.slug;
              return (
                <button key={card.slug} type="button" disabled={pick.isPending}
                  aria-label={`用 ${card.collectionId} 做头像${selected ? "（当前头像）" : ""}，点开调整大小和位置`}
                  aria-pressed={selected}
                  onClick={() => setCrop({
                    slug: card.slug, imageUrl: card.thumbUrl, label: card.collectionId,
                  })}
                  className="relative text-left active:scale-[0.97] transition-transform disabled:opacity-60">
                  <div className={selected
                    ? "rounded-[10px] ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[#1d1f24]" : ""}>
                    <CardFace card={card} />
                  </div>
                  {selected && (
                    <span className="absolute -right-1 -top-1 flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent)] text-white">
                      <Check size={14} />
                    </span>
                  )}
                  {count > 1 && (
                    <span className="absolute left-1 top-1 rounded-full bg-black/65 px-1.5 py-px text-[10px] font-bold text-white">
                      ×{count}
                    </span>
                  )}
                  <span className="mt-1 block truncate text-[11px] font-medium">{card.collectionId}</span>
                  <span className="block truncate text-[10px] text-[var(--dim)]">
                    {ARTIST_LABEL[card.artist] ?? card.artist} · {card.class}
                  </span>
                </button>
              );
            })}
          </div>
          {options.data && options.data.totalUnique > cards.length && (
            <p className="py-3 text-center text-xs text-[var(--dim)]">
              先显示最近获得的 {cards.length} 种（共 {options.data.totalUnique} 种），搜索可找其他卡
            </p>
          )}
        </div>

        <div className="mt-3 flex shrink-0 gap-2 pb-safe">
          {(avatar.avatarSlug || avatar.avatarUrl) && (
            <button type="button" disabled={pick.isPending} onClick={() => pick.mutate(null)}
              className="flex-1 rounded-full bg-[var(--surface2)] py-3 font-semibold disabled:opacity-50">
              恢复昵称首字头像
            </button>
          )}
          <button type="button" onClick={onClose}
            className="flex-1 rounded-full bg-[var(--surface2)] py-3 font-semibold">
            取消
          </button>
        </div>
      </div>
      {crop && (
        <AvatarCropEditor
          artist={artist}
          slug={crop.slug} imageUrl={crop.imageUrl} label={crop.label}
          initialCrop={crop.initialCrop ?? null} keepCurrent={crop.keepCurrent}
          onCancel={() => setCrop(null)}
          onSaved={() => { setCrop(null); setError(""); invalidate(); onClose(); }} />
      )}
    </div>
  );
}
