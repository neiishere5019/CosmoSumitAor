import { asset48 as triples_SeoYeon, asset37 as triples_HyeRin, asset38 as triples_JiWoo, asset34 as triples_ChaeYeon, asset55 as triples_YooYeon, asset51 as triples_SooMin, asset45 as triples_NaKyoung, asset56 as triples_YuBin, asset41 as triples_Kaede, asset35 as triples_DaHyun, asset42 as triples_Kotone, asset54 as triples_YeonJi, asset46 as triples_Nien, asset50 as triples_SoHyun, asset53 as triples_Xinyu, asset44 as triples_Mayu, asset43 as triples_Lynn, asset40 as triples_JooBin, asset36 as triples_HaYeon, asset49 as triples_ShiOn, asset33 as triples_ChaeWon, asset52 as triples_Sullin, asset47 as triples_SeoAh, asset39 as triples_JiYeon, asset5 as artms_HeeJin, asset4 as artms_HaSeul, asset7 as artms_KimLip, asset6 as artms_JinSoul, asset3 as artms_Choerry, asset9 as idntt_DoHun, asset18 as idntt_HeeJu, asset29 as idntt_SunJae, asset26 as idntt_MinGyeol, asset30 as idntt_TaeIn, asset20 as idntt_JaeYoung, asset24 as idntt_JuHo, asset22 as idntt_JiWoon, asset19 as idntt_HwanHee, asset8 as idntt_CheongMyeong, asset31 as idntt_Towa, asset25 as idntt_KyuHyuk, asset27 as idntt_NuRi, asset28 as idntt_SeongJun, asset32 as idntt_YeJoon, asset15 as idntt_GyeongBeen, asset12 as idntt_EunSoo, asset14 as idntt_GiWoong, asset23 as idntt_JooHeon, asset17 as idntt_GyungHo, asset11 as idntt_EunChan, asset13 as idntt_EunSung, asset10 as idntt_DoHyung, asset16 as idntt_GyeongRyul, asset21 as idntt_JiHoo } from "./assets";
// 成员头像：Objekt.top 公开艺人接口的成员 profileImageUrl
// （https://objekt.top/api/v1/artists，2026-12-28 实拉核对：
// tripleS 24 / ARTMS 5 / idntt 25 位成员各一张 128×128 头像照）。
// 图片字节已下载进应用自有资源（assets/members/），不热链远程图，
// 也不用卡面裁切冒充头像。Objekt.top 更新头像后重新下载替换即可。


export const MEMBER_AVATARS: Record<string, Record<string, string>> = {
  triples: {
    SeoYeon: triples_SeoYeon,
    HyeRin: triples_HyeRin,
    JiWoo: triples_JiWoo,
    ChaeYeon: triples_ChaeYeon,
    YooYeon: triples_YooYeon,
    SooMin: triples_SooMin,
    NaKyoung: triples_NaKyoung,
    YuBin: triples_YuBin,
    Kaede: triples_Kaede,
    DaHyun: triples_DaHyun,
    Kotone: triples_Kotone,
    YeonJi: triples_YeonJi,
    Nien: triples_Nien,
    SoHyun: triples_SoHyun,
    Xinyu: triples_Xinyu,
    Mayu: triples_Mayu,
    Lynn: triples_Lynn,
    JooBin: triples_JooBin,
    HaYeon: triples_HaYeon,
    ShiOn: triples_ShiOn,
    ChaeWon: triples_ChaeWon,
    Sullin: triples_Sullin,
    SeoAh: triples_SeoAh,
    JiYeon: triples_JiYeon,
  },
  artms: {
    HeeJin: artms_HeeJin,
    HaSeul: artms_HaSeul,
    KimLip: artms_KimLip,
    JinSoul: artms_JinSoul,
    Choerry: artms_Choerry,
  },
  idntt: {
    DoHun: idntt_DoHun,
    HeeJu: idntt_HeeJu,
    SunJae: idntt_SunJae,
    MinGyeol: idntt_MinGyeol,
    TaeIn: idntt_TaeIn,
    JaeYoung: idntt_JaeYoung,
    JuHo: idntt_JuHo,
    JiWoon: idntt_JiWoon,
    HwanHee: idntt_HwanHee,
    CheongMyeong: idntt_CheongMyeong,
    Towa: idntt_Towa,
    KyuHyuk: idntt_KyuHyuk,
    NuRi: idntt_NuRi,
    SeongJun: idntt_SeongJun,
    YeJoon: idntt_YeJoon,
    GyeongBeen: idntt_GyeongBeen,
    EunSoo: idntt_EunSoo,
    GiWoong: idntt_GiWoong,
    JooHeon: idntt_JooHeon,
    GyungHo: idntt_GyungHo,
    EunChan: idntt_EunChan,
    EunSung: idntt_EunSung,
    DoHyung: idntt_DoHyung,
    GyeongRyul: idntt_GyeongRyul,
    JiHoo: idntt_JiHoo,
  },
};

/** Objekt.top 成员头像地址；目录里没有的成员返回 null（界面显示首字占位） */
export function memberAvatarUrl(artist: string, member: string): string | null {
  return MEMBER_AVATARS[artist]?.[member] ?? null;
}

/** 成员代表色：Objekt.top 艺人接口每位成员的 primaryColorHex
 * （https://objekt.top/api/v1/artists，2026-12-28 实拉，
 * tripleS 24 / ARTMS 5 / idntt 25 位全员；即 Objekt.top 上
 * 成员头像边框用的颜色）。Profile「拥有的 Objekt」艺人分布的
 * 头像边框、数量数字、环形图分段都用这个色。 */
export const MEMBER_COLORS: Record<string, Record<string, string>> = {
  triples: {
    SeoYeon: "#22AEFF",
    HyeRin: "#9200FF",
    JiWoo: "#FFF800",
    ChaeYeon: "#98F21D",
    YooYeon: "#DB0C74",
    SooMin: "#FC83A4",
    NaKyoung: "#6799A0",
    YuBin: "#FFE3E2",
    Kaede: "#FFC935",
    DaHyun: "#FF9AD6",
    Kotone: "#FFDE00",
    YeonJi: "#5974FF",
    Nien: "#FF953F",
    SoHyun: "#1222B5",
    Xinyu: "#D51313",
    Mayu: "#FE8E76",
    Lynn: "#AC62B7",
    JooBin: "#B7F54C",
    HaYeon: "#52D9BB",
    ShiOn: "#FF428A",
    ChaeWon: "#C7A3E0",
    Sullin: "#7BBA8D",
    SeoAh: "#CFF3FF",
    JiYeon: "#FFAB62",
  },
  artms: {
    HeeJin: "#ED0090",
    HaSeul: "#00A652",
    KimLip: "#EF1841",
    JinSoul: "#1724A7",
    Choerry: "#B510B5",
  },
  idntt: {
    DoHun: "#FF3600",
    HeeJu: "#7DD0F4",
    SunJae: "#9E164A",
    MinGyeol: "#C4624E",
    TaeIn: "#564FED",
    JaeYoung: "#B8ACE8",
    JuHo: "#FF833E",
    JiWoon: "#8AD363",
    HwanHee: "#FFED4A",
    CheongMyeong: "#F99BBB",
    Towa: "#338CE5",
    KyuHyuk: "#C6E800",
    NuRi: "#FFD72E",
    SeongJun: "#94A8D6",
    YeJoon: "#49369A",
    GyeongBeen: "#4EDD9C",
    EunSoo: "#FF7364",
    GiWoong: "#0447A8",
    JooHeon: "#62D3D0",
    GyungHo: "#FFD480",
    EunChan: "#8D76FF",
    EunSung: "#749AB7",
    DoHyung: "#97439B",
    GyeongRyul: "#F4BECA",
    JiHoo: "#F5BE01",
  },
};

/** 成员代表色；接口里没有的成员返回 null（界面回退到调色板） */
export function memberColor(artist: string, member: string): string | null {
  return MEMBER_COLORS[artist]?.[member] ?? null;
}
