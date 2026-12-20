import type { SearchKind, SiteDef, SiteKind, Universe } from './types'

/**
 * Built-in site registry.
 *
 * Tiering follows the communities' own records: the "Official list of SCP
 * Branches and Projects" (o5command-int.wikidot.com/branch-list) and the INT
 * "Other Branches Hub". Every host listed here was resolved and fetched during
 * the 2026-12 audit; lapsed alias domains are deliberately omitted
 * (`scp-wiki.net.pl`, `scp-es.net`, `scp-wiki.net`, `www.scpfoundation.net`).
 */

const wd = (sub: string): string => `https://${sub}.wikidot.com`

interface Row extends Omit<SiteDef, 'universe' | 'kind' | 'search'> {
  universe?: Universe
  kind?: SiteKind
  search?: SearchKind
}

const scp = (row: Row): SiteDef => ({ universe: 'scp', kind: 'wikidot', search: 'wikidot', ...row })

const SCP_SITES: SiteDef[] = [
  // ── Official branches ──────────────────────────────────────────────────────
  scp({
    id: 'scp-en', tier: 'official', code: 'EN',
    name: 'SCP Foundation', nameZh: '英文主站', nameEn: 'SCP Foundation', lang: 'en',
    hosts: ['scp-wiki.wikidot.com', 'scpwiki.com', 'www.scpwiki.com'],
    home: wd('scp-wiki'), lastEdit: '2026-12',
    desc: '一切的起点。2007 年创立的英文协作创作社区，也是所有分部译文的原文来源。'
  }),
  scp({
    id: 'scp-cn', tier: 'official', code: 'CN',
    name: 'SCP基金会', nameZh: '中文分部', nameEn: 'SCP Foundation (CN)', lang: 'zh-CN',
    hosts: ['scp-wiki-cn.wikidot.com'],
    home: wd('scp-wiki-cn'), lastEdit: '2026-12',
    desc: '中文社区的大本营：译文、原创 SCP-CN 系列，以及中文版的被放逐者之图书馆。'
  }),
  scp({
    id: 'scp-zh-tr', tier: 'official', code: 'ZH-TR',
    name: 'SCP基金會', nameZh: '繁体中文分部', nameEn: 'SCP Foundation (ZH-TR)', lang: 'zh-TW',
    hosts: ['scp-zh-tr.wikidot.com'],
    home: wd('scp-zh-tr'), lastEdit: '2026-12',
    desc: '繁体中文社区，拥有自己的原创系列与图书馆分馆。'
  }),
  scp({
    id: 'scp-ru', tier: 'official', code: 'RU',
    name: 'SCP Foundation', nameZh: '俄语分部', nameEn: 'SCP Foundation (RU)', lang: 'ru',
    hosts: ['scpfoundation.net', 'scpfoundation.ru', 'scp-ru.wikidot.com'],
    home: 'https://scpfoundation.net/main', lastEdit: '2026-12',
    desc: '俄语社区，使用独立域名 scpfoundation.net，首次访问会经过浏览器人机验证。'
  }),
  scp({
    id: 'scp-ko', tier: 'official', code: 'KO',
    name: 'SCP 재단', nameZh: '韩语分部', nameEn: 'SCP Foundation (KO)', lang: 'ko',
    hosts: ['scpko.wikidot.com', 'ko.scp-wiki.net'],
    home: wd('scpko'), lastEdit: '2026-12'
  }),
  scp({
    id: 'scp-jp', tier: 'official', code: 'JP',
    name: 'SCP財団', nameZh: '日语分部', nameEn: 'SCP Foundation (JP)', lang: 'ja',
    hosts: ['scp-jp.wikidot.com', 'ja.scp-wiki.net'],
    home: wd('scp-jp'), lastEdit: '2026-12'
  }),
  scp({
    id: 'scp-fr', tier: 'official', code: 'FR',
    name: 'Fondation SCP', nameZh: '法语分部', nameEn: 'SCP Foundation (FR)', lang: 'fr',
    hosts: ['fondationscp.wikidot.com'],
    home: wd('fondationscp'), lastEdit: '2026-12'
  }),
  scp({
    id: 'scp-pl', tier: 'official', code: 'PL',
    name: 'Fundacja SCP', nameZh: '波兰语分部', nameEn: 'SCP Foundation (PL)', lang: 'pl',
    hosts: ['scp-pl.wikidot.com'],
    home: wd('scp-pl'), lastEdit: '2026-12'
  }),
  scp({
    id: 'scp-es', tier: 'official', code: 'ES',
    name: 'La Fundación SCP', nameZh: '西班牙语分部', nameEn: 'SCP Foundation (ES)', lang: 'es',
    hosts: ['lafundacionscp.wikidot.com', 'scp-es.com', 'www.scp-es.com'],
    home: wd('lafundacionscp'), lastEdit: '2026-12'
  }),
  scp({
    id: 'scp-th', tier: 'official', code: 'TH',
    name: 'สถาบัน SCP', nameZh: '泰语分部', nameEn: 'SCP Foundation (TH)', lang: 'th',
    hosts: ['scp-th.wikidot.com'],
    home: wd('scp-th'), lastEdit: '2026-12'
  }),
  scp({
    id: 'scp-de', tier: 'official', code: 'DE',
    name: 'SCP Foundation', nameZh: '德语分部', nameEn: 'SCP Foundation (DE)', lang: 'de',
    hosts: ['scp-wiki-de.wikidot.com'],
    home: wd('scp-wiki-de'), lastEdit: '2026-12'
  }),
  scp({
    id: 'scp-it', tier: 'official', code: 'IT',
    name: 'Fondazione SCP', nameZh: '意大利语分部', nameEn: 'SCP Foundation (IT)', lang: 'it',
    hosts: ['fondazionescp.wikidot.com'],
    home: wd('fondazionescp'), lastEdit: '2026-12'
  }),
  scp({
    id: 'scp-ua', tier: 'official', code: 'UA',
    name: 'SCP Foundation', nameZh: '乌克兰语分部', nameEn: 'SCP Foundation (UA)', lang: 'uk',
    hosts: ['scp-ukrainian.wikidot.com'],
    home: wd('scp-ukrainian'), lastEdit: '2026-12'
  }),
  scp({
    id: 'scp-pt', tier: 'official', code: 'PT',
    name: 'Fundação SCP', nameZh: '葡萄牙语（巴西）分部', nameEn: 'SCP Foundation (PT-BR)', lang: 'pt-BR',
    hosts: ['scp-pt-br.wikidot.com'],
    home: wd('scp-pt-br'), lastEdit: '2026-12'
  }),
  scp({
    id: 'scp-cs', tier: 'official', code: 'CS',
    name: 'Nadace SCP', nameZh: '捷克语分部', nameEn: 'SCP Foundation (CS)', lang: 'cs',
    hosts: ['scp-cs.wikidot.com'],
    home: wd('scp-cs'), lastEdit: '2026-12'
  }),
  scp({
    id: 'scp-vn', tier: 'official', code: 'VN',
    name: 'Tổ Chức SCP', nameZh: '越南语分部', nameEn: 'SCP Foundation (VN)', lang: 'vi',
    hosts: ['scp-vn.wikidot.com'],
    home: wd('scp-vn'), lastEdit: '2026-12'
  }),
  scp({
    id: 'scp-id', tier: 'official', code: 'ID',
    name: 'Yayasan SCP', nameZh: '印度尼西亚语分部', nameEn: 'SCP Foundation (ID)', lang: 'id',
    hosts: ['scp-id.wikidot.com', 'scp-idn.wikidot.com'],
    home: wd('scp-id'), lastEdit: '2026-12'
  }),

  // ── International projects ─────────────────────────────────────────────────
  scp({
    id: 'scp-int', tier: 'int', code: 'INT',
    name: 'SCP International', nameZh: '国际翻译站', nameEn: 'SCP International', lang: 'en',
    hosts: ['scp-int.wikidot.com'],
    home: wd('scp-int'), lastEdit: '2026-12',
    desc: '把各分部的原创作品译成英文的"国际翻译档案"，也是小语种分部的中转枢纽。'
  }),
  scp({
    id: 'scp-un', tier: 'int', code: 'UN', status: 'dormant',
    name: 'Underrepresented Language Incubator', nameZh: '小语种孵化站', nameEn: 'Language Incubator', lang: 'en',
    hosts: ['scp-un.wikidot.com'],
    home: wd('scp-un'), lastEdit: '2022-09',
    desc: '面向尚无独立站点语言的孵化项目，近年已停更。'
  }),

  // ── Developing branches (recognised by SCP-INT) ────────────────────────────
  scp({
    id: 'scp-el', tier: 'developing', code: 'EL',
    name: 'Το Ίδρυμα SCP', nameZh: '希腊语分部', nameEn: 'SCP Foundation (EL)', lang: 'el',
    hosts: ['scp-el.wikidot.com'],
    home: wd('scp-el'), lastEdit: '2026-12'
  }),
  scp({
    id: 'scp-hu', tier: 'developing', code: 'HU',
    name: 'SCP Alapítvány', nameZh: '匈牙利语分部', nameEn: 'SCP Foundation (HU)', lang: 'hu',
    hosts: ['scp-hu.wikidot.com'],
    home: wd('scp-hu'), lastEdit: '2026-10'
  }),
  scp({
    id: 'scp-kz', tier: 'developing', code: 'KZ',
    name: 'SCP Foundation', nameZh: '哈萨克语分部', nameEn: 'SCP Foundation (KZ)', lang: 'kk',
    hosts: ['scp-kz.wikidot.com'],
    home: wd('scp-kz'), lastEdit: '2026-12'
  }),
  scp({
    id: 'scp-nd', tier: 'developing', code: 'ND',
    name: 'Stiftelsen SCP', nameZh: '北欧分部', nameEn: 'SCP Foundation (ND)', lang: 'sv',
    hosts: ['scp-nd.wikidot.com'],
    home: wd('scp-nd'), lastEdit: '2026-12',
    desc: '丹麦语、法罗语、挪威语与瑞典语共用的分部，首页可选择语言。'
  }),
  scp({
    id: 'scp-tr', tier: 'developing', code: 'TR',
    name: 'SCP Vakfı', nameZh: '土耳其语分部', nameEn: 'SCP Foundation (TR)', lang: 'tr',
    hosts: ['scpvakfi.wikidot.com'],
    home: wd('scpvakfi'), lastEdit: '2026-12'
  }),

  // ── Community branches ─────────────────────────────────────────────────────
  scp({
    id: 'scp-ro', tier: 'community', code: 'RO',
    name: 'Fundatia SCP', nameZh: '罗马尼亚语分部', nameEn: 'SCP Foundation (RO)', lang: 'ro',
    hosts: ['scp-romanian.wikidot.com', 'scp-ro.wikidot.com'],
    home: wd('scp-romanian'), lastEdit: '2025-07'
  }),
  scp({
    id: 'scp-nl', tier: 'community', code: 'NL',
    name: 'SCP Foundation', nameZh: '荷兰语分部', nameEn: 'SCP Foundation (NL)', lang: 'nl',
    hosts: ['scp-nl.wikidot.com'],
    home: wd('scp-nl'), lastEdit: '2025-04'
  }),
  scp({
    id: 'scp-et', tier: 'community', code: 'ET',
    name: 'SCP Sihtasutus', nameZh: '爱沙尼亚语分部', nameEn: 'SCP Foundation (ET)', lang: 'et',
    hosts: ['scp-et.wikidot.com'],
    home: wd('scp-et'), lastEdit: '2026-10'
  }),
  scp({
    id: 'scp-ca', tier: 'community', code: 'CA',
    name: 'Fundació SCP', nameZh: '加泰罗尼亚语分部', nameEn: 'SCP Foundation (CA)', lang: 'ca',
    hosts: ['scp-ca.wikidot.com'],
    home: 'https://scp-ca.wikidot.com/main', lastEdit: '2026-12'
  }),
  scp({
    id: 'scp-km', tier: 'community', code: 'KM',
    name: 'ខេមរៈ SCP', nameZh: '高棉语分部', nameEn: 'SCP Foundation (KM)', lang: 'km',
    hosts: ['scp-km.wikidot.com'],
    home: wd('scp-km'), lastEdit: '2026-12'
  }),
  scp({
    id: 'scp-la', tier: 'community', code: 'LA',
    name: 'Fundatio SCP', nameZh: '拉丁语分部', nameEn: 'SCP Foundation (LA)', lang: 'la',
    hosts: ['scp-la.wikidot.com'],
    home: wd('scp-la'), lastEdit: '2026-08'
  }),
  scp({
    id: 'scp-sh', tier: 'community', code: 'SH',
    name: 'SCP Fondacija', nameZh: '塞尔维亚-克罗地亚语分部', nameEn: 'SCP Foundation (SH)', lang: 'sh',
    hosts: ['scp-sh.wikidot.com'],
    home: wd('scp-sh'), lastEdit: '2026-10'
  }),
  scp({
    id: 'scp-pig', tier: 'community', code: 'PIG',
    name: 'SCP Oundationfay', nameZh: '儿童黑话分部', nameEn: 'SCP Foundation (Pig Latin)', lang: 'en',
    hosts: ['scp-pig.wikidot.com'],
    home: wd('scp-pig'), lastEdit: '2026-11',
    desc: '用"Pig Latin"（英语音节倒置游戏）写作的玩笑分部。'
  }),
  scp({
    id: 'scp-tl', tier: 'community', code: 'TL',
    name: 'Kapisanang SCP', nameZh: '他加禄语分部', nameEn: 'SCP Foundation (TL)', lang: 'tl',
    hosts: ['scp-tl.wikidot.com'],
    home: wd('scp-tl'), lastEdit: '2025-07'
  }),
  scp({
    id: 'scp-cy', tier: 'community', code: 'CY',
    name: 'Sylfaen SCP', nameZh: '威尔士语分部', nameEn: 'SCP Foundation (CY)', lang: 'cy',
    hosts: ['scp-cy.wikidot.com'],
    home: wd('scp-cy'), lastEdit: '2025-01'
  }),
  scp({
    id: 'scp-eo', tier: 'community', code: 'EO',
    name: 'Scp Eo', nameZh: '世界语分部', nameEn: 'SCP Foundation (EO)', lang: 'eo',
    hosts: ['scp-eo.wikidot.com'],
    home: wd('scp-eo')
  }),
  scp({
    id: 'scp-ie', tier: 'community', code: 'IE',
    name: 'SCP Éire', nameZh: '国际语分部', nameEn: 'SCP Foundation (IE)', lang: 'ie',
    hosts: ['scp-ie.wikidot.com'],
    home: wd('scp-ie')
  }),
  scp({
    id: 'scp-sq', tier: 'community', code: 'SQ',
    name: 'Themeli SCP', nameZh: '阿尔巴尼亚语分部', nameEn: 'SCP Foundation (SQ)', lang: 'sq',
    hosts: ['scp-sq.wikidot.com'],
    home: wd('scp-sq')
  }),
  scp({
    id: 'scp-uz', tier: 'community', code: 'UZ', status: 'dormant',
    name: 'SCP-UZ Archive', nameZh: '乌兹别克语分部（存档）', nameEn: 'SCP Foundation (UZ)', lang: 'uz',
    hosts: ['scp-uz.wikidot.com'],
    home: wd('scp-uz'), lastEdit: '2025-04'
  }),
  scp({
    id: 'scp-ar', tier: 'community', code: 'AR', status: 'dormant',
    name: 'مؤسسة SCP', nameZh: '阿拉伯语分部', nameEn: 'SCP Foundation (AR)', lang: 'ar',
    hosts: ['scp-ar.wikidot.com'],
    home: wd('scp-ar'), lastEdit: '2024-06'
  }),
  scp({
    id: 'scp-he', tier: 'community', code: 'HE', status: 'dormant',
    name: 'קרן תה"מ', nameZh: '希伯来语分部', nameEn: 'SCP Foundation (HE)', lang: 'he',
    hosts: ['scp-he.wikidot.com'],
    home: wd('scp-he'), lastEdit: '2020-08'
  }),
  scp({
    id: 'scp-sl', tier: 'community', code: 'SL', status: 'dormant',
    name: 'Fundacija SCP', nameZh: '斯洛文尼亚语分部', nameEn: 'SCP Foundation (SL)', lang: 'sl',
    hosts: ['scp-slovenija.wikidot.com'],
    home: wd('scp-slovenija'), lastEdit: '2024-08'
  }),
  scp({
    id: 'scp-jbo', tier: 'community', code: 'JBO', status: 'dormant',
    name: 'la kagni .es.si.pi.', nameZh: '逻辑语分部', nameEn: 'SCP Foundation (Lojban)', lang: 'jbo',
    hosts: ['scp-jbo.wikidot.com'],
    home: wd('scp-jbo'), lastEdit: '2021-06'
  }),
  scp({
    id: 'scp-da', tier: 'community', code: 'DA', status: 'dormant',
    name: 'Stiftelsen SCP', nameZh: '丹麦语分部', nameEn: 'SCP Foundation (DA)', lang: 'da',
    hosts: ['scp-da.wikidot.com'],
    home: wd('scp-da'), lastEdit: '2022-08'
  }),
  scp({
    id: 'scp-ms', tier: 'community', code: 'MS', status: 'dormant',
    name: 'Yayasan SCP', nameZh: '马来语分部', nameEn: 'SCP Foundation (MS)', lang: 'ms',
    hosts: ['scp-ms.wikidot.com'],
    home: wd('scp-ms'), lastEdit: '2020-11'
  }),
  scp({
    id: 'scp-sga', tier: 'community', code: 'SGA', status: 'dormant',
    name: 'ᓭᓵ!¡ ⎓𝙹⚍リ↸ᔑℸ ̣ ╎𝙹リ', nameZh: '标准银河字母分部', nameEn: 'SCP Foundation (SGA)', lang: 'en',
    hosts: ['scp-sga.wikidot.com'],
    home: wd('scp-sga'), lastEdit: '2020-05',
    desc: '用《Minecraft》附魔台文字（标准银河字母）书写的分部。'
  }),
  scp({
    id: 'scp-bn', tier: 'community', code: 'BN', status: 'dormant',
    name: 'এসসিপি ফাউন্ডেশন', nameZh: '孟加拉语分部', nameEn: 'SCP Foundation (BN)', lang: 'bn',
    hosts: ['scp-bn.wikidot.com'],
    home: wd('scp-bn'), lastEdit: '2016-11'
  }),
  scp({
    id: 'scp-tw', tier: 'community', code: 'TW', status: 'dormant',
    name: 'SCP基金會', nameZh: '早期台湾分部（停更）', nameEn: 'SCP Foundation (TW)', lang: 'zh-TW',
    hosts: ['scp-tw.wikidot.com'],
    home: wd('scp-tw'), lastEdit: '2012-05',
    desc: '2012 年即停更的早期繁中站点，繁体中文请使用 ZH-TR 分部。'
  })
]

const WL_SITES: SiteDef[] = [
  {
    id: 'wl-en', universe: 'wl', kind: 'wikidot', tier: 'official', code: 'EN',
    name: "The Wanderers' Library", nameZh: '被放逐者之图书馆 · 英文主站', nameEn: "The Wanderers' Library", lang: 'en',
    hosts: ['wanderers-library.wikidot.com', 'wandererslibrary.com', 'www.wandererslibrary.com'],
    home: wd('wanderers-library'), search: 'wikidot', lastEdit: '2026-12',
    desc: 'SCP 基金会的姊妹站点：一座收藏诸世界禁忌知识的跨维度图书馆，以奇幻与怪谈为主。'
  },
  {
    id: 'wl-cn', universe: 'wl', kind: 'wikidot', tier: 'official', code: 'CN',
    name: '被放逐者之图书馆', nameZh: '被放逐者之图书馆 · 中文', nameEn: "The Wanderers' Library (CN)", lang: 'zh-CN',
    hosts: ['scp-wiki-cn.wikidot.com'], pathPrefix: '/wanderers:',
    home: 'https://scp-wiki-cn.wikidot.com/wanderers:start', search: 'wikidot', lastEdit: '2026-12',
    desc: '中文图书馆没有独立域名，作为中文分部的 wanderers 分类存在。'
  },
  {
    id: 'wl-zh-tr', universe: 'wl', kind: 'wikidot', tier: 'official', code: 'ZH-TR',
    name: '流浪者圖書館', nameZh: '流浪者圖書館 · 繁体中文', nameEn: "The Wanderers' Library (ZH-TR)", lang: 'zh-TW',
    hosts: ['scp-zh-tr.wikidot.com'], pathPrefix: '/wanderers:',
    home: 'https://scp-zh-tr.wikidot.com/wanderers:start', search: 'wikidot', lastEdit: '2026-12',
    desc: '繁体中文图书馆，作为繁中分部的 wanderers 分类存在。'
  },
  {
    id: 'wl-pl', universe: 'wl', kind: 'wikidot', tier: 'official', code: 'PL',
    name: 'Biblioteka Wędrowca', nameZh: '波兰语分馆', nameEn: "Wanderers' Library (PL)", lang: 'pl',
    hosts: ['wanderers-library-pl.wikidot.com'],
    home: wd('wanderers-library-pl'), search: 'wikidot', lastEdit: '2026-04'
  },
  {
    id: 'wl-jp', universe: 'wl', kind: 'wikidot', tier: 'official', code: 'JP',
    name: '放浪者の図書館', nameZh: '日语分馆', nameEn: "Wanderers' Library (JP)", lang: 'ja',
    hosts: ['wanderers-library-jp.wikidot.com'],
    home: wd('wanderers-library-jp'), search: 'wikidot', lastEdit: '2026-12'
  },
  {
    id: 'wl-ko', universe: 'wl', kind: 'wikidot', tier: 'official', code: 'KO',
    name: '방랑자의 도서관', nameZh: '韩语分馆', nameEn: "Wanderers' Library (KO)", lang: 'ko',
    hosts: ['wanderers-library-ko.wikidot.com'],
    home: wd('wanderers-library-ko'), search: 'wikidot', lastEdit: '2026-07'
  },
  {
    id: 'wl-vn', universe: 'wl', kind: 'wikidot', tier: 'official', code: 'VN',
    name: 'Thư Viện của Lãng Khách', nameZh: '越南语分馆', nameEn: "Wanderers' Library (VN)", lang: 'vi',
    hosts: ['wanderers-library-vn.wikidot.com'],
    home: wd('wanderers-library-vn'), search: 'wikidot', lastEdit: '2026-03'
  },
  {
    id: 'wl-cs', universe: 'wl', kind: 'wikidot', tier: 'official', code: 'CS',
    name: 'Poutníkova Knihovna', nameZh: '捷克语分馆', nameEn: "Wanderers' Library (CS)", lang: 'cs',
    hosts: ['wanderers-library-cs.wikidot.com'],
    home: wd('wanderers-library-cs'), search: 'wikidot', lastEdit: '2026-10'
  },
  {
    id: 'wl-th', universe: 'wl', kind: 'wikidot', tier: 'community', code: 'TH', status: 'dormant',
    name: 'หอสมุดผู้พเนจร', nameZh: '泰语分馆', nameEn: "Wanderers' Library (TH)", lang: 'th',
    hosts: ['wanderers-library-th.wikidot.com'],
    home: wd('wanderers-library-th'), search: 'wikidot'
  }
]

const BACKROOMS_SITES: SiteDef[] = [
  {
    id: 'br-wd-en', universe: 'backrooms', kind: 'wikidot', tier: 'official', code: 'W·EN',
    name: 'The Backrooms Wiki', nameZh: '后室 Wikidot · 英文', nameEn: 'The Backrooms Wiki', lang: 'en',
    hosts: ['backrooms-wiki.wikidot.com'],
    home: wd('backrooms-wiki'), search: 'wikidot', lastEdit: '2026-12',
    desc: '2020 年从 Fandom 分裂出来的 Wikidot 版本，审核严格、层级目录经过筛选，社区称"W 版"。'
  },
  {
    id: 'br-wd-cn', universe: 'backrooms', kind: 'wikidot', tier: 'official', code: 'W·CN',
    name: 'The Backrooms中文维基', nameZh: '后室中文维基（W 版）', nameEn: 'The Backrooms Wiki (CN)', lang: 'zh-CN',
    hosts: ['backrooms-wiki-cn.wikidot.com'],
    home: wd('backrooms-wiki-cn'), search: 'wikidot', lastEdit: '2026-12',
    desc: '中文"W 版"：有原创的 C 层群与实体设定，写作规则较严格。'
  },
  {
    id: 'br-fd-en', universe: 'backrooms', kind: 'fandom', tier: 'official', code: 'F·EN',
    name: 'Backrooms Wiki', nameZh: '后室 Fandom · 英文', nameEn: 'Backrooms Wiki (Fandom)', lang: 'en',
    hosts: ['backrooms.fandom.com'],
    home: 'https://backrooms.fandom.com/', search: 'fandom', lastEdit: '2026-12',
    desc: '2019 年创立的最早的后室维基，收录标准较宽松，社区称"F 版"。'
  },
  {
    id: 'br-fd-zh', universe: 'backrooms', kind: 'fandom', tier: 'official', code: 'F·CN',
    name: 'Fandom后室中文', nameZh: '后室 Fandom · 中文（F 版）', nameEn: 'Backrooms Wiki (Fandom, ZH)', lang: 'zh-CN',
    hosts: ['backrooms.fandom.com'], pathPrefix: '/zh',
    home: 'https://backrooms.fandom.com/zh/wiki/',
    search: 'fandom', lastEdit: '2026-12',
    mirrors: [{ url: 'https://fandombackroomscn.icu', note: '社区镜像' }],
    desc: '中文"F 版"：与 W 版设定与译名各有分歧，原创作品归入 ZH 集群。'
  },
  {
    id: 'br-fw-en', universe: 'backrooms', kind: 'fandom', tier: 'official', code: 'F·FW',
    name: 'Backrooms Freewriting Wiki', nameZh: '后室自由写作站（Fandom）', nameEn: 'Backrooms Freewriting Wiki', lang: 'en',
    hosts: ['backrooms-freewriting.fandom.com'],
    home: 'https://backrooms-freewriting.fandom.com/', search: 'fandom', lastEdit: '2026-12',
    desc: 'Fandom 上门槛更低的"自由写作"后室维基，也收录众多衍生宇宙。'
  },
  {
    id: 'br-db-zh', universe: 'backrooms', kind: 'mediawiki', tier: 'community', code: 'DB',
    name: '后室中文数据库', nameZh: '后室中文数据库', nameEn: 'Backrooms Chinese Database', lang: 'zh-CN',
    hosts: ['www.backroomszh.org', 'backroomszh.org', 'wiki.backroomszh.org'],
    home: 'https://www.backroomszh.org/', search: 'mediawiki', lastEdit: '2026-12',
    desc: '独立于 W/F 两版的中文后室资料库，托管在 Miraheze（MediaWiki）。'
  },
  {
    id: 'br-wd-ko', universe: 'backrooms', kind: 'wikidot', tier: 'community', code: 'W·KO',
    name: 'The Backrooms KO', nameZh: '后室 Wikidot · 韩语', nameEn: 'The Backrooms Wiki (KO)', lang: 'ko',
    hosts: ['backrooms-wiki-ko.wikidot.com', 'backrooms-ko.wikidot.com'],
    home: wd('backrooms-wiki-ko'), search: 'wikidot', lastEdit: '2026-12'
  },
  {
    id: 'br-wd-tr', universe: 'backrooms', kind: 'wikidot', tier: 'community', code: 'W·TR',
    name: '后室TR维基', nameZh: '后室 Wikidot · 土耳其语', nameEn: 'The Backrooms Wiki (TR)', lang: 'tr',
    hosts: ['backrooms-wiki-tr.wikidot.com'],
    home: wd('backrooms-wiki-tr'), search: 'wikidot', lastEdit: '2025-11'
  },
  {
    id: 'br-wd-jp', universe: 'backrooms', kind: 'wikidot', tier: 'community', code: 'W·JP', status: 'dormant',
    name: 'Backrooms Wiki', nameZh: '后室 Wikidot · 日语（停更）', nameEn: 'The Backrooms Wiki (JP)', lang: 'ja',
    hosts: ['backrooms-wiki-jp.wikidot.com'],
    home: wd('backrooms-wiki-jp'), search: 'wikidot', lastEdit: '2022-06'
  },
  {
    id: 'br-wd-ru', universe: 'backrooms', kind: 'wikidot', tier: 'community', code: 'W·RU', status: 'dormant',
    name: 'The Backrooms', nameZh: '后室 Wikidot · 俄语（停更）', nameEn: 'The Backrooms Wiki (RU)', lang: 'ru',
    hosts: ['backrooms-wiki-ru.wikidot.com'],
    home: wd('backrooms-wiki-ru'), search: 'wikidot'
  },
  {
    id: 'br-wd-pl', universe: 'backrooms', kind: 'wikidot', tier: 'community', code: 'W·PL', status: 'dormant',
    name: 'Backrooms Wiki', nameZh: '后室 Wikidot · 波兰语（停更）', nameEn: 'The Backrooms Wiki (PL)', lang: 'pl',
    hosts: ['backrooms-wiki-pl.wikidot.com'],
    home: wd('backrooms-wiki-pl'), search: 'wikidot'
  }
]

export const BUILTIN_SITES: SiteDef[] = [...SCP_SITES, ...WL_SITES, ...BACKROOMS_SITES]

/**
 * Hosts that may be opened inside the app but do not belong to a registered
 * site (staff wikis, sandboxes, any other wiki on the same platforms).
 * Matched by suffix.
 */
export const PLATFORM_HOSTS: string[] = ['.wikidot.com', '.fandom.com', '.miraheze.org', '.wikia.com']

/**
 * Hosts that only serve assets. Navigations to them open in a background tab.
 */
export const ASSET_HOSTS: string[] = [
  '.wdfiles.com', 'cdn.scpwiki.com', 'scpwikicn.com', 'static.wikia.nocookie.net', 'uploadfile.wikidot.com'
]

/** Sites shown in the pinned row on first launch, in display order. */
export const DEFAULT_PINNED: string[] = [
  'scp-cn', 'scp-en', 'scp-zh-tr', 'scp-jp',
  'wl-cn', 'wl-en',
  'br-wd-cn', 'br-fd-zh', 'br-wd-en'
]
