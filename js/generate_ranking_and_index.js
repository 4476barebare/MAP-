import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// ==========================================
// 使い方:
//   node script/generate_ranking_and_index.js KANTO index2.html
//   node script/generate_ranking_and_index.js KANTO index.html
//
// 環境変数でも指定可能:
//   REGION_CODE=KANTO OUTPUT_HTML=index2.html TEMPLATE_PATH=template/index.txt node script/generate_ranking_and_index.js
// ==========================================
const REGION_CODE = (process.argv[2] || process.env.REGION_CODE || "KANTO").trim().toUpperCase();
const OUTPUT_HTML_NAME = (process.argv[3] || process.env.OUTPUT_HTML || "index2.html").trim();
const TEMPLATE_REL_PATH = (process.env.TEMPLATE_PATH || "template/index.txt").trim();

const REGION_NAME_MAP = {
    KANTO: "関東地方"
};
const PREF_NAME_FALLBACK_MAP = {
    CHIBA: "千葉県",
    KANAGAWA: "神奈川県",
    TOKYO: "東京都",
    IBARAKI: "茨城県栃木県",
    SAITAMA: "埼玉県",
    GUNMA: "群馬県"
};
const PREF_DISPLAY_ORDER = [
    "CHIBA",
    "KANAGAWA",
    "TOKYO",
    "IBARAKI",
    "SAITAMA",
    "GUNMA"
];

const REGION_NAME = REGION_NAME_MAP[REGION_CODE] || REGION_CODE;
const SHORT_REGION_NAME = REGION_NAME.replace("地方", "");
const SITE_URL = "https://turiiko-navi.com";
const SNS_CATCH_RADIUS_KM = 10;
const SPOT_SNS_CATCH_MAX_DAYS = 14;
const SPOT_SNS_CATCH_MAX_PER_SPOT = 5;
const SPOT_BLOG_MAX_PER_SHOP = 2;
const SPOT_SNS_MIN_RESERVED_SLOTS = 2;
const SPOT_YOUTUBE_MAX_PER_SPOT = 20;
const YOUTUBE_RECENT_MAX_DAYS = 30;
const BLOG_RECENT_MAX_DAYS = 30;
const AREA_SPLIT_THRESHOLD = 15;

const REGION_DIR = path.join(ROOT, REGION_CODE);
const DATA_DIR = path.join(ROOT, "data");
const OUTPUT_DIR = path.join(ROOT, "ai-data");
const TEMPLATE_PATH = path.resolve(ROOT, TEMPLATE_REL_PATH);
const OUTPUT_HTML_PATH = path.resolve(ROOT, OUTPUT_HTML_NAME);
const RANKING_CACHE_PATH = path.join(OUTPUT_DIR, "ranking_cache.json");
const TOMORROW_MD_PATH = path.join(OUTPUT_DIR, `${REGION_CODE}_tomorrow.md`);
const CATCH_JSON_PATH = path.join(REGION_DIR, "integrated_catch.json");
const YOUTUBE_CATCH_JSON_PATH = path.join(REGION_DIR, "youtube_catch.json");
const YOUTUBE_RECENT_JSON_PATH = path.join(OUTPUT_DIR, `${REGION_CODE}_youtube_recent.json`);
const BLOG_CATCH_JSON_PATH = path.join(REGION_DIR, "blog_catch.json");
const BLOG_RECENT_JSON_PATH = path.join(OUTPUT_DIR, `${REGION_CODE}_blog_recent.json`);
const FISH_MASTER_PATH = path.join(DATA_DIR, "fish_master.json");
const DAILY_REC_DIR = path.join(DATA_DIR, "daily_rec");
const DAILY_REC_CACHE_PATH = path.join(OUTPUT_DIR, "daily_rec_cache.json");
const DAILY_REC_MD_PATH = path.join(OUTPUT_DIR, `${REGION_CODE}_daily_rec.md`);
const LLMS_TXT_PATH = path.join(ROOT, "llms.txt");
const DAILY_REC_LOOKBACK_DAYS = 7;
const DAILY_REC_HOT_MAX_AGE_DAYS = 1;
const PATCH_LLMS_ONLY = process.argv.includes("--patch-llms");
const WEEK_JA = ["日", "月", "火", "水", "木", "金", "土"];

// ==========================================
// 基本ユーティリティ
// ==========================================
function readJsonOptional(filePath, label) {
    if (!fs.existsSync(filePath)) {
        console.warn(`[WARN] ${label}が見つからないためスキップします: ${filePath}`);
        return null;
    }
    try {
        return JSON.parse(fs.readFileSync(filePath, "utf8"));
    } catch (err) {
        console.warn(`[WARN] ${label}の読み込みに失敗しました: ${filePath} (${err.message})`);
        return null;
    }
}

function cleanText(value) {
    return String(value ?? "").replace(/\s+/g, " ").trim();
}

function escapeHtml(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

function sanitizeFileSegment(value) {
    return String(value ?? "").trim().replace(/[^A-Za-z0-9_-]/g, "_");
}

function hasZoom(value) {
    return value !== undefined &&
        value !== null &&
        String(value).trim() !== "" &&
        Number.isFinite(Number(value));
}

function getJstParts(offsetDays = 0) {
    const now = new Date();
    const jstMs = now.getTime() + (now.getTimezoneOffset() + 540) * 60000 + offsetDays * 86400000;
    const d = new Date(jstMs);
    const year = d.getFullYear();
    const month = d.getMonth() + 1;
    const day = d.getDate();
    const iso = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    return {
        year,
        month,
        day,
        iso,
        label: `${month}月${day}日`,
        utcMs: Date.UTC(year, month - 1, day)
    };
}

function calcDistanceKm(lat1, lng1, lat2, lng2) {
    const rad = Math.PI / 180;
    const dLat = (lat2 - lat1) * rad;
    const dLng = (lng2 - lng1) * rad;
    const a = Math.sin(dLat / 2) ** 2 +
        Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// 決定論的ハッシュ（同点スポットの並び順を日替わりかつ同日再実行で安定させる）
function hashSeed(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

// ==========================================
// 天気アイコン＆テキスト変換（regionLoader.js / dataLoader.js 同一ロジック）
// ==========================================
function toWeatherIcon(code) {
    if (code >= 70) return "☔️";
    if (code >= 60) return "☂️";
    if (code >= 30) return "☁️";
    if (code >= 10) return "⛅";
    if (code === 1) return "🌤";
    if (code === 2) return "⛅";
    return "☀️";
}

function toWeatherLabel(code) {
    if (code >= 70) return "強い雨";
    if (code >= 60) return "雨";
    if (code >= 30) return "曇り";
    if (code >= 10) return "晴れ時々曇り";
    if (code === 1) return "主に晴れ";
    if (code === 2) return "薄曇り";
    return "快晴";
}

function degToDirJa(deg) {
    if (deg == null || Number.isNaN(Number(deg))) return "";
    const d = ((Number(deg) % 360) + 360) % 360;
    const dirs = ["北", "北東", "東", "南東", "南", "南西", "西", "北西"];
    return dirs[Math.round(d / 45) % 8];
}

function adjustWeatherCode(code, pop) {
    const p = Number(pop);
    if (code >= 60) {
        if (p >= 80) return 70;
        if (p >= 60) return 60;
        return 60;
    }
    if (p >= 70) return 30;
    if (p >= 50) return 10;
    return code;
}

function calcRepresentativeCode(rows) {
    const map = {};
    let maxCount = -1;
    let tied = [];

    for (const r of rows) {
        const code = Number(r?.[0]);
        const pop = Number(r?.[2]);
        if (!Number.isFinite(code)) continue;
        const adjusted = adjustWeatherCode(code, pop);
        map[adjusted] = (map[adjusted] || 0) + 1;
    }

    for (const k of Object.keys(map)) {
        const count = map[k];
        const code = Number(k);
        if (count > maxCount) {
            maxCount = count;
            tied = [code];
        } else if (count === maxCount) {
            tied.push(code);
        }
    }

    if (tied.length === 0) return null;
    return tied.length > 1
        ? Math.round(tied.reduce((a, b) => a + b, 0) / tied.length)
        : tied[0];
}

function calcRepresentativeIcon(rows) {
    const code = calcRepresentativeCode(rows);
    return code != null ? toWeatherIcon(code) : "";
}

// weather_v2.json（列指向 h / d 形式）を既存互換の hourly / daily 形式へ展開
function expandSpotWeatherV2(raw) {
    if (!raw || typeof raw !== "object") return raw;
    if (Array.isArray(raw.hourly)) return raw;
    if (!Array.isArray(raw.h) && !Array.isArray(raw.d)) return raw;

    const hourly = Array.isArray(raw.h)
        ? raw.h.map(dayArr => {
            if (!Array.isArray(dayArr)) return { weather: [], oneday: null };
            const codes = Array.isArray(dayArr[0]) ? dayArr[0] : [];
            const temps = Array.isArray(dayArr[1]) ? dayArr[1] : [];
            const pops  = Array.isArray(dayArr[2]) ? dayArr[2] : [];
            const rains = Array.isArray(dayArr[3]) ? dayArr[3] : [];
            const winds = Array.isArray(dayArr[4]) ? dayArr[4] : [];
            const dirs  = Array.isArray(dayArr[5]) ? dayArr[5] : null;
            const waves = Array.isArray(dayArr[6]) ? dayArr[6] : null;

            const len = Math.max(codes.length, temps.length, pops.length, rains.length, winds.length);
            const weather = [];
            for (let i = 0; i < len; i++) {
                weather.push([
                    codes[i] ?? null,
                    temps[i] ?? null,
                    pops[i]  ?? null,
                    rains[i] ?? null,
                    winds[i] ?? null,
                    dirs  ? (dirs[i]  ?? null) : null,
                    waves ? (waves[i] ?? null) : null
                ]);
            }

            const hasOneday = dayArr[7] != null || dayArr[8] != null || dayArr[9] != null;
            const oneday = hasOneday
                ? {
                    avg: dayArr[7] ?? null,
                    sunrise: dayArr[8] ?? null,
                    sunset: dayArr[9] ?? null
                  }
                : null;

            return { weather, oneday };
        })
        : [];

    const daily = Array.isArray(raw.d)
        ? raw.d.map(dArr => {
            if (!Array.isArray(dArr)) return null;
            const hasEx = dArr[2] != null || dArr[3] != null || dArr[4] != null || dArr[5] != null;
            return {
                weather: [dArr[0] ?? null, dArr[1] ?? null],
                dailyEx: hasEx
                    ? {
                        avg: dArr[2] ?? null,
                        wave: dArr[3] ?? null,
                        sunrise: dArr[4] ?? null,
                        sunset: dArr[5] ?? null
                      }
                    : null
            };
        }).filter(Boolean)
        : [];

    return { hourly, daily };
}

// regionLoader.js の normalizeWeatherJsonByDate と同一の v2展開＋日付ズレ補正
function normalizeWeatherJsonByDate(data, todayUtcMs) {
    if (!data || !data.spots || typeof data.spots !== "object") return data;

    // 1. まず全スポットを v2(h/d) -> 互換(hourly/daily) へ展開（当日データでも必ず実行）
    for (const spotName of Object.keys(data.spots)) {
        const w = data.spots[spotName];
        if (!w || typeof w !== "object") continue;
        if (!Array.isArray(w.hourly) && (Array.isArray(w.h) || Array.isArray(w.d))) {
            data.spots[spotName] = expandSpotWeatherV2(w);
        }
    }

    // 2. 日付ズレがある場合は先頭から経過日数分だけ繰り上げ
    const jsonDateStr = String(data.date || "").trim();
    const m = jsonDateStr.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (!m) return data;

    const jsonUtcMs = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const diffDays = Math.floor((todayUtcMs - jsonUtcMs) / 86400000);
    if (diffDays <= 0) return data;

    for (const spotName of Object.keys(data.spots)) {
        const w = data.spots[spotName];
        if (!w || typeof w !== "object") continue;
        if (Array.isArray(w.hourly)) {
            const hourlyLen = w.hourly.length;
            if (diffDays < hourlyLen) {
                w.hourly = w.hourly.slice(diffDays);
            } else {
                const dailySkip = diffDays - hourlyLen;
                w.hourly = [];
                if (Array.isArray(w.daily) && dailySkip > 0) {
                    w.daily = w.daily.slice(dailySkip);
                }
            }
        }
    }
    return data;
}

// ==========================================
// 第3の辞書：魚種水域ステータス（data/fish_master.json の fish_habitat）
// ランキング生成時のみ使用（フロントコードへの負担ゼロ）
//
// 4区分 × スポット tags 判定マトリクス:
//   - sea（海水魚・デフォルト）             : 海水 ○ / 汽水+河口 ○ / 汽水(河口なし) × / 淡水 ×
//   - brackish_sea（シーバス・クロダイ等）  : 海水 ○ / 汽水+河口 ○ / 汽水(河口なし) ○ / 淡水 ×
//   - brackish_fresh（テナガエビ・ウグイ・ウナギ）: 海水 × / 汽水+河口 ○ / 汽水(河口なし) ○ / 淡水 ○
//   - fresh（ブラックバス・フナ・コイ等）   : 海水 × / 汽水+河口 × / 汽水(河口なし) ○ / 淡水 ○
//   ※ 水域タグ（海水 / 汽水 / 淡水）が無いスポットは後方互換のためスキップ
// ==========================================
const DEFAULT_FISH_HABITAT = {
    default: "sea",
    brackish_sea: [
        "シーバス", "クロダイ", "キビレ", "ハゼ", "ボラ", "メッキ", "シマイサキ"
    ],
    brackish_fresh: [
        "テナガエビ", "ウグイ", "ウナギ"
    ],
    fresh: [
        "ブラックバス", "ヘラブナ", "フナ", "コイ", "ナマズ", "アメリカナマズ", "ブルーギル",
        "トラウト", "ヤマメ", "イワナ", "ヒメマス", "ワカサギ", "オイカワ", "クチボソ",
        "モロコ", "カワムツ", "ニゴイ", "タナゴ", "アユ",
        "ソウギョ", "アオウオ", "ハクレン", "ハス", "ダントウボウ", "ヒガイ",
        "ヨシノボリ", "ライギョ", "カムルチー", "ドジョウ", "カジカ"
    ],
    sea: [
        "アジ", "イワシ", "サバ", "ヒラメ", "カレイ", "マゴチ", "シロギス", "メバル",
        "カサゴ", "ソイ", "アイナメ", "クジメ", "メジナ", "マダイ", "イシダイ",
        "イシガキダイ", "カワハギ", "ウマズラハギ", "タチウオ", "アオリイカ", "ヒイカ",
        "コウイカ", "シリヤケイカ", "ヤリイカ", "ケンサキイカ", "イカ", "イイダコ", "タコ",
        "ワカシ", "イナダ", "ワラサ", "ブリ", "カンパチ", "ヒラマサ", "サワラ",
        "ソウダガツオ", "スマ", "ハガツオ", "マグロ", "カマス", "イシモチ", "アナゴ",
        "ウミタナゴ", "サヨリ", "コノシロ", "サッパ", "メゴチ", "シタビラメ", "シャコ",
        "ハナダイ", "カンダイ", "ギンポ", "ダツ", "ヒラスズキ", "アカハタ", "オオモンハタ",
        "ヤイトハタ", "クエ", "ブダイ", "シマアジ", "イサキ", "ムツ", "クロムツ",
        "アカムツ", "ベラ", "アイゴ", "タカノハダイ", "ニザダイ", "オニオコゼ", "エソ",
        "アマダイ", "レンコダイ", "キンメダイ", "アンコウ", "アラ", "アナハゼ",
        "チゴダラ", "ドンコ", "アヤメエビス", "アカヤガラ", "トウゴロウイワシ", "ホウボウ"
    ]
};

function loadFishHabitatContext() {
    const master = readJsonOptional(FISH_MASTER_PATH, "共通魚種マスター (fish_master.json)");
    const broadMap = new Map();

    if (master && master.groups && typeof master.groups === "object") {
        for (const [broadName, def] of Object.entries(master.groups)) {
            broadMap.set(broadName, broadName);
            for (const s of (def.spot || [])) broadMap.set(s, broadName);
            for (const a of (def.aliases || [])) broadMap.set(a, broadName);
        }
    }

    const habCfg = (master && master.fish_habitat && typeof master.fish_habitat === "object")
        ? master.fish_habitat
        : DEFAULT_FISH_HABITAT;

    const defaultHabitat = cleanText(habCfg.default) || "sea";
    const habitatMap = new Map();

    const registerList = (list, type) => {
        if (!Array.isArray(list)) return;
        for (const rawName of list) {
            const name = cleanText(rawName);
            if (!name) continue;
            habitatMap.set(name, type);
            const broad = broadMap.get(name);
            if (broad) habitatMap.set(broad, type);
        }
    };

    registerList(habCfg.sea, "sea");
    registerList(habCfg.brackish_sea || habCfg.brackish, "brackish_sea");
    registerList(habCfg.brackish_fresh, "brackish_fresh");
    registerList(habCfg.fresh, "fresh");

    return {
        version: master?.version || "builtin",
        defaultHabitat,
        broadMap,
        habitatMap
    };
}

function getFishHabitatType(rawFish, habitatCtx) {
    const cleaned = cleanText(rawFish).replace(/（.*?）|\(.*?\)/g, "").trim();
    if (!cleaned) return habitatCtx?.defaultHabitat || "sea";
    if (!habitatCtx) return "sea";

    if (habitatCtx.habitatMap.has(cleaned)) {
        return habitatCtx.habitatMap.get(cleaned);
    }
    const broad = habitatCtx.broadMap.get(cleaned) || cleaned;
    if (habitatCtx.habitatMap.has(broad)) {
        return habitatCtx.habitatMap.get(broad);
    }
    return habitatCtx.defaultHabitat || "sea";
}

function isFishCompatibleWithSpot(rawFish, spot, habitatCtx) {
    if (!spot || !habitatCtx) return true;

    const tags = Array.isArray(spot.tags)
        ? spot.tags.map(t => cleanText(t)).filter(Boolean)
        : [];
    if (tags.length === 0) return true;

    const tagSet = new Set(tags);
    const hasSea = tagSet.has("海水");
    const hasBrackish = tagSet.has("汽水");
    const hasFresh = tagSet.has("淡水");

    // 水域タグ（海水 / 汽水 / 淡水）が未設定のスポットは後方互換のためスキップ
    if (!hasSea && !hasBrackish && !hasFresh) return true;

    const isMouth = tagSet.has("河口");
    const fishHabitat = getFishHabitatType(rawFish, habitatCtx);

    if (fishHabitat === "sea") {
        // 海水魚：海水スポット、または汽水＋河口スポットのみ許可
        if (hasSea) return true;
        if (hasBrackish && isMouth) return true;
        return false;
    }

    if (fishHabitat === "brackish_sea") {
        // 汽水魚（シーバス・クロダイ・ハゼ等）：海水・汽水スポットで許可、淡水は一律NG
        if (hasSea || hasBrackish) return true;
        return false;
    }

    if (fishHabitat === "brackish_fresh") {
        // 汽水〜淡水魚（テナガエビ・ウグイ・ウナギ）：海水なら無条件NG、汽水（河口含む）・淡水はOK
        if (hasSea) return false;
        if (hasBrackish || hasFresh) return true;
        return false;
    }

    if (fishHabitat === "fresh") {
        // 純淡水魚（ブラックバス・フナ・コイ等）：海水NG、汽水は河口NG（下流・水路等はOK）、淡水OK
        if (hasSea) return false;
        if (hasFresh) return true;
        if (hasBrackish && !isMouth) return true;
        return false;
    }

    return true;
}

// ==========================================
// 周辺10kmのSNS釣果抽出＆加点（index.html 同一ロジック）
// ==========================================
function parseCatchDateUtcMs(dateStr) {
    const parts = cleanText(dateStr).replace(/-/g, "/").split("/");
    if (parts.length < 3) return null;
    const y = Number(parts[0]);
    const m = Number(parts[1]);
    const d = Number(parts[2]);
    if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
    return {
        utcMs: Date.UTC(y, m - 1, d),
        iso: `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`
    };
}

function isBlogCatchRecord(record) {
    if (!record || typeof record !== "object") return false;
    const src = cleanText(record.source).toLowerCase();
    return src === "blog" || src.includes("ブログ");
}

function normalizeSpotMatchName(name) {
    return cleanText(name)
        .replace(/（.*?）|\(.*?\)/g, "")
        .replace(/海づり/g, "海釣り")
        .replace(/つり公園/g, "釣り公園")
        .replace(/つり施設/g, "釣り施設")
        .replace(/魚釣園/g, "釣り園")
        .replace(/鹿島港釣り園/g, "鹿島釣り園")
        .replace(/\s+/g, "")
        .trim();
}

function formatCatchSourceLabel(post) {
    if (!post) return "SNS";
    if (post.isBlog) {
        return cleanText(post.shopName) || "ブログ";
    }
    return cleanText(post.source) || "SNS";
}

// ==========================================
// リージョン内スポット照合インデックス（ブログの有料施設隔離・spot_key厳格紐付け用）
// ・有料施設（tags に「有料施設」を含むzoom付きスポット）のブログ釣果は自スポット専用にし、周辺無料スポットへ流さない
// ・spot_key が実在スポットと一致するブログ釣果も自スポット専用（案A）、未設定/未一致は半径10km＋水域適合で補完
// ==========================================
function buildRegionSpotMatchIndex(prefDataList) {
    const exactSpotKeys = new Set();
    const normKeyByPrefAndName = new Map();
    const paidFacilityNormNameToKey = new Map();

    for (const prefData of (prefDataList || [])) {
        const prefCode = cleanText(prefData?.prefCode).toUpperCase();
        if (!prefCode) continue;
        for (const spot of (prefData?.spots || [])) {
            if (!spot || !spot.name) continue;
            if (spot.type === "pref" || spot.type === "area") continue;
            if (!hasZoom(spot.zoom)) continue;
            if (!spot.icon || String(spot.icon).trim() === "") continue;

            const spotKey = `${prefCode}:${spot.name}`;
            const normName = normalizeSpotMatchName(spot.name);
            exactSpotKeys.add(spotKey);
            if (normName) {
                normKeyByPrefAndName.set(`${prefCode}:${normName}`, spotKey);
            }

            const tags = Array.isArray(spot.tags) ? spot.tags.map(cleanText) : [];
            if (tags.includes("有料施設") && normName) {
                paidFacilityNormNameToKey.set(normName, spotKey);
            }
        }
    }

    function resolveExclusiveSpotKey(record) {
        if (!record || typeof record !== "object") return null;
        const isBlog = isBlogCatchRecord(record);
        const isFacilityZoom = cleanText(record.access_type) === "facility_zoom";
        if (!isBlog && !isFacilityZoom) return null;

        const rawKey = cleanText(record.spot_key);
        if (rawKey) {
            if (exactSpotKeys.has(rawKey)) return rawKey;
            const sepIdx = rawKey.indexOf(":");
            if (sepIdx > 0) {
                const pCode = rawKey.slice(0, sepIdx).trim().toUpperCase();
                const sName = normalizeSpotMatchName(rawKey.slice(sepIdx + 1));
                const matched = normKeyByPrefAndName.get(`${pCode}:${sName}`);
                if (matched) return matched;
            }
        }

        const normArea = normalizeSpotMatchName(record.area_name);
        if (normArea && paidFacilityNormNameToKey.has(normArea)) {
            return paidFacilityNormNameToKey.get(normArea);
        }
        if (isBlog) {
            const normShop = normalizeSpotMatchName(record.shop_name);
            if (normShop && paidFacilityNormNameToKey.has(normShop)) {
                return paidFacilityNormNameToKey.get(normShop);
            }
        }
        return null;
    }

    return {
        exactSpotKeys,
        normKeyByPrefAndName,
        paidFacilityNormNameToKey,
        resolveExclusiveSpotKey
    };
}

function getNearbySnsCatchRecords(spot, snsCatchData, todayUtcMs, radiusKm = SNS_CATCH_RADIUS_KM, habitatCtx = null, habitatStats = null, spotMatchIndex = null) {
    if (!spot || !Array.isArray(snsCatchData) || snsCatchData.length === 0) return [];
    const spotLat = Number(spot.lat);
    const spotLng = Number(spot.lng);
    if (!Number.isFinite(spotLat) || !Number.isFinite(spotLng)) return [];

    const expectedSpotKey = (spot._prefCode && spot.name)
        ? `${cleanText(spot._prefCode).toUpperCase()}:${spot.name}`
        : "";
    const normSpotName = normalizeSpotMatchName(spot.name);

    const uniquePosts = new Map();

    for (const record of snsCatchData) {
        if (!record) continue;
        const lat = Number(record.lat);
        const lng = Number(record.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

        const isBlog = isBlogCatchRecord(record);
        const exclusiveSpotKey = spotMatchIndex ? spotMatchIndex.resolveExclusiveSpotKey(record) : null;
        if (exclusiveSpotKey) {
            if (!expectedSpotKey || exclusiveSpotKey !== expectedSpotKey) continue;
        }

        const areaName = cleanText(record.area_name);
        const isSpotMatch = Boolean(
            (exclusiveSpotKey && exclusiveSpotKey === expectedSpotKey) ||
            (normSpotName && areaName && normalizeSpotMatchName(areaName) === normSpotName)
        );

        const rawDistance = calcDistanceKm(spotLat, spotLng, lat, lng);
        if (!isSpotMatch && rawDistance > radiusKm) continue;
        const distance = isSpotMatch ? 0 : rawDistance;

        const parsedDate = parseCatchDateUtcMs(record.date);
        if (!parsedDate) continue;

        const ageDays = Math.max(0, Math.floor((todayUtcMs - parsedDate.utcMs) / 86400000));
        const url = cleanText(record.url);
        const fish = cleanText(record.fish);
        const source = cleanText(record.source) || "SNS";
        const shopName = isBlog ? cleanText(record.shop_name) : "";

        // 第3の辞書（魚種水域ステータス）× スポットtags による不整合釣果の除外（自スポット一致時はスキップ）
        if (!isSpotMatch && fish && habitatCtx && !isFishCompatibleWithSpot(fish, spot, habitatCtx)) {
            if (habitatStats) habitatStats.filteredRecords++;
            continue;
        }

        // ブログの固定URL（海づり施設の日別表・釣具店一覧ページ等）は日付・場所・店名込みで一意化
        const key = isBlog
            ? (url
                ? `blog:${parsedDate.iso}|url:${url}|area:${areaName}|shop:${shopName}`
                : `blog:${parsedDate.iso}|${lat.toFixed(5)}_${lng.toFixed(5)}|area:${areaName}|shop:${shopName}`)
            : (url
                ? `url:${url}`
                : `record:${lat.toFixed(5)}_${lng.toFixed(5)}_${parsedDate.iso}_${fish}`);

        const existing = uniquePosts.get(key);
        if (!existing) {
            uniquePosts.set(key, {
                dateIso: parsedDate.iso,
                ageDays,
                distanceKm: distance,
                areaName,
                source,
                shopName,
                isBlog,
                isSpotMatch,
                url,
                fishSet: new Set(fish ? [fish] : [])
            });
        } else {
            if (fish) existing.fishSet.add(fish);
            if (isSpotMatch) {
                existing.isSpotMatch = true;
                existing.distanceKm = 0;
            } else if (distance < existing.distanceKm) {
                existing.distanceKm = distance;
                if (areaName) existing.areaName = areaName;
            }
            if (ageDays < existing.ageDays) {
                existing.ageDays = ageDays;
                existing.dateIso = parsedDate.iso;
            }
            if (!existing.shopName && shopName) existing.shopName = shopName;
        }
    }

    // 並び順：鮮度（ageDays昇順）最優先 → 同日なら一次データ（SNS等）をブログより先 → 自スポット一致 → 距離昇順
    return [...uniquePosts.values()]
        .map(p => ({
            dateIso: p.dateIso,
            ageDays: p.ageDays,
            distanceKm: p.distanceKm,
            areaName: p.areaName,
            source: p.source,
            shopName: p.shopName,
            isBlog: p.isBlog,
            isSpotMatch: p.isSpotMatch,
            url: p.url,
            fishes: [...p.fishSet].sort((a, b) => a.localeCompare(b, "ja"))
        }))
        .sort((a, b) => {
            if (a.ageDays !== b.ageDays) return a.ageDays - b.ageDays;
            if (a.isBlog !== b.isBlog) return a.isBlog ? 1 : -1;
            if (a.isSpotMatch !== b.isSpotMatch) return a.isSpotMatch ? -1 : 1;
            return a.distanceKm - b.distanceKm;
        });
}

function getSnsCatchBonus(posts) {
    if (!posts || posts.length === 0) return 0;
    const days = posts[0].ageDays;
    if (days <= 1) return 15;
    if (days <= 3) return 12;
    if (days <= 6) return 9;
    if (days <= 10) return 5;
    if (days <= 14) return 2;
    return 0;
}

// 周辺10km・直近14日以内のSNS/ブログ釣果から表示用の魚種名を抽出（重複排除・最新/最寄り優先・最大3魚種）
function extractRecentSnsFishes(posts, maxCount = 3) {
    if (!Array.isArray(posts) || posts.length === 0) return [];
    const seen = new Set();
    const fishes = [];
    for (const post of posts) {
        if (!post || post.ageDays > 14 || !Array.isArray(post.fishes)) continue;
        for (const rawFish of post.fishes) {
            const fish = cleanText(rawFish);
            if (!fish || seen.has(fish)) continue;
            seen.add(fish);
            fishes.push(fish);
            if (fishes.length >= maxCount) return fishes;
        }
    }
    return fishes;
}

// スポット詳細（最大5件）向け：ブログ独占防止セレクタ
// 1) 同一店舗/施設（shopName または url 単位）のブログ連投は最大2件まで
// 2) SNS投稿が1件以上あるスポットでは最低2件ぶん（SNS件数が1件なら1件ぶん）をSNS用に確保し、ブログだけで枠を埋め尽くさない
function selectBalancedSpotCatchPosts(
    within14dPosts,
    maxPerSpot = SPOT_SNS_CATCH_MAX_PER_SPOT,
    maxBlogPerShop = SPOT_BLOG_MAX_PER_SHOP,
    minReservedSns = SPOT_SNS_MIN_RESERVED_SLOTS
) {
    if (!Array.isArray(within14dPosts) || within14dPosts.length === 0) return [];

    const totalSnsCount = within14dPosts.filter(p => p && !p.isBlog).length;
    const reservedSnsSlots = Math.min(totalSnsCount, minReservedSns);
    const maxBlogSlots = Math.max(0, maxPerSpot - reservedSnsSlots);

    const selected = [];
    const shopCounts = new Map();
    let snsSelected = 0;
    let blogSelected = 0;

    for (const post of within14dPosts) {
        if (!post) continue;
        if (selected.length >= maxPerSpot) break;

        if (!post.isBlog) {
            selected.push(post);
            snsSelected++;
            continue;
        }

        const shopKey = cleanText(post.shopName) || cleanText(post.url) || cleanText(post.areaName) || "blog";
        if ((shopCounts.get(shopKey) || 0) >= maxBlogPerShop) continue;
        if (blogSelected >= maxBlogSlots) continue;

        const remainingSnsNeeded = Math.max(0, reservedSnsSlots - snsSelected);
        if (selected.length + remainingSnsNeeded >= maxPerSpot) continue;

        selected.push(post);
        blogSelected++;
        shopCounts.set(shopKey, (shopCounts.get(shopKey) || 0) + 1);
    }

    return selected;
}

// ==========================================
// 県別スポット画面用：軽量・正規化SNS＋ブログ釣果JSONビルダー
// （半径10km以内・直近14日以内・水域適合・同一URL統合・ブログ独占防止・最大5件）
// ※ 天候や天気代表点フラグ（representative/assistant/substitute）による除外はかけず、
//    実在スポット（zoomあり・iconあり）全件を対象にする
// ==========================================
function buildPrefSpotSnsCatchPayload(prefData, snsAndBlogCatchData, todayInfo, habitatCtx, spotMatchIndex = null) {
    const posts = [];
    const postIndexMap = new Map();
    const spots = {};
    let matchedSpotCount = 0;

    const targetSpots = Array.isArray(prefData?.spots) ? prefData.spots : [];

    for (const spot of targetSpots) {
        if (!spot || !spot.name) continue;
        if (spot.type === "pref" || spot.type === "area") continue;

        if (!hasZoom(spot.zoom)) continue;
        if (!spot.icon || String(spot.icon).trim() === "") continue;

        const nearbyPosts = getNearbySnsCatchRecords(
            spot,
            snsAndBlogCatchData,
            todayInfo.utcMs,
            SNS_CATCH_RADIUS_KM,
            habitatCtx,
            null,
            spotMatchIndex
        );

        const within14d = nearbyPosts.filter(p => p && p.ageDays <= SPOT_SNS_CATCH_MAX_DAYS);
        const recentPosts = selectBalancedSpotCatchPosts(within14d, SPOT_SNS_CATCH_MAX_PER_SPOT);

        if (recentPosts.length === 0) continue;

        const refs = [];
        for (const p of recentPosts) {
            const postKey = p.isBlog
                ? `b:${p.dateIso}|${p.url || ""}|${p.areaName || ""}|${p.shopName || ""}|${(p.fishes || []).join(",")}`
                : (p.url
                    ? `u:${p.url}`
                    : `r:${p.dateIso}|${p.areaName || ""}|${p.source || "SNS"}|${(p.fishes || []).join(",")}`);

            let postIdx = postIndexMap.get(postKey);
            if (postIdx === undefined) {
                postIdx = posts.length;
                postIndexMap.set(postKey, postIdx);
                const postObj = {
                    d: p.dateIso,
                    f: Array.isArray(p.fishes) ? p.fishes : [],
                    a: p.areaName || "",
                    s: p.source || "SNS",
                    u: p.url || ""
                };
                if (p.isBlog && p.shopName) {
                    postObj.sn = p.shopName;
                }
                posts.push(postObj);
            }
            const distKm = Math.round(Number(p.distanceKm || 0) * 10) / 10;
            refs.push([postIdx, distKm]);
        }

        if (refs.length > 0) {
            spots[spot.name] = refs;
            matchedSpotCount++;
        }
    }

    return {
        payload: {
            v: 1,
            pref: prefData.prefCode,
            updated: todayInfo.iso,
            radiusKm: SNS_CATCH_RADIUS_KM,
            maxDays: SPOT_SNS_CATCH_MAX_DAYS,
            maxPerSpot: SPOT_SNS_CATCH_MAX_PER_SPOT,
            posts,
            spots
        },
        matchedSpotCount,
        uniquePostCount: posts.length
    };
}


// ==========================================
// 既存SNSデータの既知座標ズレ補正（東扇島西公園の旧ズレ座標等を自動補正）
// ==========================================
function fixKnownCatchCoordinateAnomalies(records) {
    if (!Array.isArray(records)) return [];
    let fixedCount = 0;
    const out = records.map(rec => {
        if (!rec || typeof rec !== "object") return rec;
        const area = cleanText(rec.area_name);
        const lat = Number(rec.lat);
        const lng = Number(rec.lng);
        // 東扇島西公園の旧ズレ座標（35.289, 139.734 付近）を正規座標（35.4873, 139.7434）へ補正
        if (area === "東扇島西公園" && Number.isFinite(lat) && Number.isFinite(lng) && lat < 35.40) {
            fixedCount++;
            return { ...rec, lat: 35.4873, lng: 139.7434 };
        }
        return rec;
    });
    if (fixedCount > 0) {
        console.log(`  [FIX] 既存SNS釣果の座標ズレ自動補正: 東扇島西公園 ${fixedCount}件`);
    }
    return out;
}

// ==========================================
// YouTube動画ID抽出・釣法配列正規化ヘルパー
// ==========================================
function extractYouTubeVideoId(rawUrl) {
    const u = cleanText(rawUrl);
    if (!u) return "";
    let m = u.match(/[?&]v=([A-Za-z0-9_-]{8,15})/);
    if (m) return m[1];
    m = u.match(/youtu\.be\/([A-Za-z0-9_-]{8,15})/);
    if (m) return m[1];
    m = u.match(/youtube\.com\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{8,15})/);
    if (m) return m[1];
    return "";
}

function normalizeMethodList(rawMethod) {
    if (!rawMethod) return [];
    const arr = Array.isArray(rawMethod) ? rawMethod : [rawMethod];
    const seen = new Set();
    const out = [];
    for (const m of arr) {
        const s = cleanText(m);
        if (s && !seen.has(s)) {
            seen.add(s);
            out.push(s);
        }
    }
    return out;
}

function formatIsoToSlashDate(isoStr) {
    return cleanText(isoStr).replace(/-/g, "/");
}

// ==========================================
// 県別スポット画面用：YouTube釣行動画データビルダー（案A：厳格・スポット特化）
// ・最新1本（埋め込み優先＋残り件数）→ {PREF}_spot_sns_catch.json の yt へ同梱（最速表示）
// ・全期間リスト（最大20本/スポット）→ {PREF}_spot_youtube.json へ出力（ボタン押下時オンデマンド取得）
// ・紐付けルール（案A）：
//   1) spot_key 指定済み動画および有料施設（facility_zoom）動画は、spot_key が完全一致する自スポット専用（他スポットへ流さない）
//   2) spot_key 未設定の広域エリア動画のみ、半径10km以内かつ水域適合で周辺スポットへ紐付け
// ・優先順：自スポット一致最優先 → 実釣日降順 → 距離昇順 → 公開日降順
// ・coastal_boat（沿岸ボートシーバス）もおかっぱり射程圏の釣果としてそのままカウント
// ==========================================
function buildPrefSpotYouTubeData(prefData, youtubeCatchData, todayInfo, habitatCtx) {
    const videos = [];
    const videoIndexMap = new Map();
    const spots = {};
    const latestBySpot = {};
    let matchedSpotCount = 0;

    const targetSpots = Array.isArray(prefData?.spots) ? prefData.spots : [];
    const ytList = Array.isArray(youtubeCatchData) ? youtubeCatchData : [];

    // 1. まず全YouTubeレコードから有効な項目を事前パース
    const parsedRecords = [];
    for (const rec of ytList) {
        if (!rec || typeof rec !== "object") continue;
        const vid = extractYouTubeVideoId(rec.url);
        if (!vid) continue;
        const lat = Number(rec.lat);
        const lng = Number(rec.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        const parsedDate = parseCatchDateUtcMs(rec.date);
        if (!parsedDate) continue;
        const parsedPub = parseCatchDateUtcMs(rec.published_at);
        parsedRecords.push({
            vid,
            url: cleanText(rec.url) || `https://www.youtube.com/watch?v=${vid}`,
            dateIso: parsedDate.iso,
            dateSlash: formatIsoToSlashDate(parsedDate.iso),
            dateUtcMs: parsedDate.utcMs,
            pubUtcMs: parsedPub ? parsedPub.utcMs : parsedDate.utcMs,
            datePrecision: cleanText(rec.date_precision) || "estimated",
            fish: cleanText(rec.fish),
            methods: normalizeMethodList(rec.method),
            lat,
            lng,
            areaName: cleanText(rec.area_name),
            spotKey: cleanText(rec.spot_key),
            channelName: cleanText(rec.channel_name),
            accessType: cleanText(rec.access_type) || "shore",
            embeddable: rec.embeddable !== false
        });
    }

    if (parsedRecords.length === 0) {
        return {
            latestBySpot,
            fullPayload: {
                v: 1,
                pref: prefData.prefCode,
                updated: todayInfo.iso,
                radiusKm: SNS_CATCH_RADIUS_KM,
                maxPerSpot: SPOT_YOUTUBE_MAX_PER_SPOT,
                videos: [],
                spots: {}
            },
            matchedSpotCount: 0,
            uniqueVideoCount: 0
        };
    }

    for (const spot of targetSpots) {
        if (!spot || !spot.name) continue;
        if (spot.type === "pref" || spot.type === "area") continue;

        if (!hasZoom(spot.zoom)) continue;
        if (!spot.icon || String(spot.icon).trim() === "") continue;

        const spotLat = Number(spot.lat);
        const spotLng = Number(spot.lng);
        if (!Number.isFinite(spotLat) || !Number.isFinite(spotLng)) continue;

        const expectedSpotKey = `${prefData.prefCode}:${spot.name}`;
        const videoMap = new Map();

        for (const r of parsedRecords) {
            const isSpotMatch = Boolean(r.spotKey && r.spotKey === expectedSpotKey);
            // 案A（厳格・スポット特化）：
            // spot_key 付き動画および有料施設（facility_zoom）動画は自スポット専用とし、他スポットへは流さない
            if (!isSpotMatch && (r.spotKey || r.accessType === "facility_zoom")) {
                continue;
            }
            let distKm = 0;
            if (!isSpotMatch) {
                // spot_key 未設定の広域エリア動画のみ、半径10km以内＋水域適合で周辺スポットへ紐付け
                distKm = calcDistanceKm(spotLat, spotLng, r.lat, r.lng);
                if (distKm > SNS_CATCH_RADIUS_KM) continue;
                if (r.fish && habitatCtx && !isFishCompatibleWithSpot(r.fish, spot, habitatCtx)) {
                    continue;
                }
            }

            let entry = videoMap.get(r.vid);
            if (!entry) {
                entry = {
                    vid: r.vid,
                    url: r.url,
                    dateSlash: r.dateSlash,
                    dateIso: r.dateIso,
                    dateUtcMs: r.dateUtcMs,
                    pubUtcMs: r.pubUtcMs,
                    datePrecision: r.datePrecision,
                    areaName: r.areaName || spot.name,
                    channelName: r.channelName,
                    accessType: r.accessType,
                    embeddable: r.embeddable,
                    isSpotMatch,
                    distanceKm: isSpotMatch ? 0 : distKm,
                    fishSet: new Set(r.fish ? [r.fish] : []),
                    methodSet: new Set(r.methods)
                };
                videoMap.set(r.vid, entry);
            } else {
                if (r.fish) entry.fishSet.add(r.fish);
                for (const m of r.methods) entry.methodSet.add(m);
                if (isSpotMatch) {
                    entry.isSpotMatch = true;
                    entry.distanceKm = 0;
                } else if (distKm < entry.distanceKm) {
                    entry.distanceKm = distKm;
                    if (r.areaName) entry.areaName = r.areaName;
                }
                if (r.dateUtcMs > entry.dateUtcMs) {
                    entry.dateUtcMs = r.dateUtcMs;
                    entry.dateIso = r.dateIso;
                    entry.dateSlash = r.dateSlash;
                }
                if (!r.embeddable) entry.embeddable = false;
            }
        }

        if (videoMap.size === 0) continue;

        // 優先順（案A）：自スポット一致最優先 → 実釣日降順 → 距離昇順 → 公開日降順
        const sortedVideos = [...videoMap.values()]
            .map(v => ({
                ...v,
                fishes: [...v.fishSet].sort((a, b) => a.localeCompare(b, "ja")),
                methods: [...v.methodSet]
            }))
            .sort((a, b) => {
                if (a.isSpotMatch !== b.isSpotMatch) return a.isSpotMatch ? -1 : 1;
                if (b.dateUtcMs !== a.dateUtcMs) return b.dateUtcMs - a.dateUtcMs;
                if (a.distanceKm !== b.distanceKm) return a.distanceKm - b.distanceKm;
                return b.pubUtcMs - a.pubUtcMs;
            })
            .slice(0, SPOT_YOUTUBE_MAX_PER_SPOT);

        if (sortedVideos.length === 0) continue;

        // 初期埋め込み枠用（embeddable !== false の最新1本を優先選出）
        const primaryVideo = sortedVideos.find(v => v.embeddable) || sortedVideos[0];
        const primaryDistKm = Math.round(Number(primaryVideo.distanceKm || 0) * 10) / 10;

        latestBySpot[spot.name] = {
            v: primaryVideo.vid,
            d: primaryVideo.dateSlash,
            f: primaryVideo.fishes,
            m: primaryVideo.methods.slice(0, 2),
            a: primaryVideo.areaName || "",
            c: primaryVideo.channelName || "",
            km: primaryDistKm,
            e: primaryVideo.embeddable ? 1 : 0,
            more: Math.max(0, sortedVideos.length - 1)
        };

        // オンデマンド県別一覧JSON（ai-data/{PREF}_spot_youtube.json）用参照配列
        const refs = [];
        for (const v of sortedVideos) {
            let vIdx = videoIndexMap.get(v.vid);
            if (vIdx === undefined) {
                vIdx = videos.length;
                videoIndexMap.set(v.vid, vIdx);
                videos.push({
                    v: v.vid,
                    d: v.dateSlash,
                    f: v.fishes,
                    m: v.methods.slice(0, 2),
                    a: v.areaName || "",
                    c: v.channelName || "",
                    e: v.embeddable ? 1 : 0
                });
            }
            const distKm = Math.round(Number(v.distanceKm || 0) * 10) / 10;
            refs.push([vIdx, distKm]);
        }

        spots[spot.name] = refs;
        matchedSpotCount++;
    }

    return {
        latestBySpot,
        fullPayload: {
            v: 1,
            pref: prefData.prefCode,
            updated: todayInfo.iso,
            radiusKm: SNS_CATCH_RADIUS_KM,
            maxPerSpot: SPOT_YOUTUBE_MAX_PER_SPOT,
            videos,
            spots
        },
        matchedSpotCount,
        uniqueVideoCount: videos.length
    };
}

// ==========================================
// ヘッダーSNS一覧・広域ソナー用：直近30日 YouTube 軽量スライスJSONビルダー
// （1動画＝1レコードに魚種・釣法を統合し、video_title等の重い項目を省いて軽量化）
// ==========================================
function buildYoutubeRecentSlice(youtubeCatchData, todayInfo, maxDays = YOUTUBE_RECENT_MAX_DAYS) {
    const ytList = Array.isArray(youtubeCatchData) ? youtubeCatchData : [];
    const byVideo = new Map();

    for (const rec of ytList) {
        if (!rec || typeof rec !== "object") continue;
        const vid = extractYouTubeVideoId(rec.url);
        if (!vid) continue;
        const lat = Number(rec.lat);
        const lng = Number(rec.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        const parsedDate = parseCatchDateUtcMs(rec.date);
        if (!parsedDate) continue;
        const ageDays = Math.floor((todayInfo.utcMs - parsedDate.utcMs) / 86400000);
        if (ageDays < 0 || ageDays > maxDays) continue;

        const areaName = cleanText(rec.area_name);
        const spotKey = cleanText(rec.spot_key);
        const prefCode = spotKey.includes(":") ? spotKey.split(":")[0].trim().toUpperCase() : "";
        const fish = cleanText(rec.fish);
        const methods = normalizeMethodList(rec.method);
        const key = `${vid}|${areaName}`;

        let entry = byVideo.get(key);
        if (!entry) {
            entry = {
                date: formatIsoToSlashDate(parsedDate.iso),
                dateUtcMs: parsedDate.utcMs,
                lat: Number(lat.toFixed(6)),
                lng: Number(lng.toFixed(6)),
                area_name: areaName || "関東周辺",
                pref: prefCode,
                channel_name: cleanText(rec.channel_name),
                url: cleanText(rec.url) || `https://www.youtube.com/watch?v=${vid}`,
                source: "YouTube",
                fishSet: new Set(fish ? [fish] : []),
                methodSet: new Set(methods)
            };
            byVideo.set(key, entry);
        } else {
            if (fish) entry.fishSet.add(fish);
            for (const m of methods) entry.methodSet.add(m);
            if (!entry.pref && prefCode) entry.pref = prefCode;
            if (parsedDate.utcMs > entry.dateUtcMs) {
                entry.dateUtcMs = parsedDate.utcMs;
                entry.date = formatIsoToSlashDate(parsedDate.iso);
            }
        }
    }

    return [...byVideo.values()]
        .sort((a, b) => b.dateUtcMs - a.dateUtcMs)
        .map(e => {
            const fishes = [...e.fishSet].sort((a, b) => a.localeCompare(b, "ja"));
            const methods = [...e.methodSet].slice(0, 2);
            const item = {
                date: e.date,
                fish: fishes.join("・") || "釣果あり",
                lat: e.lat,
                lng: e.lng,
                area_name: e.area_name,
                channel_name: e.channel_name,
                url: e.url,
                source: "YouTube"
            };
            if (e.pref) item.pref = e.pref;
            if (methods.length > 0) item.method = methods;
            return item;
        });
}

// ==========================================
// ヘッダー一覧・広域ソナー・魚種記事用：直近30日 釣具店ブログ軽量スライスJSONビルダー
// （同日・同一URL・同一場所・同一店舗の複数魚種を1レコードへ統合し軽量化）
// ==========================================
function buildBlogRecentSlice(blogCatchData, todayInfo, maxDays = BLOG_RECENT_MAX_DAYS) {
    const list = Array.isArray(blogCatchData) ? blogCatchData : [];
    const byPost = new Map();

    for (const rec of list) {
        if (!rec || typeof rec !== "object") continue;
        const lat = Number(rec.lat);
        const lng = Number(rec.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        const parsedDate = parseCatchDateUtcMs(rec.date);
        if (!parsedDate) continue;
        const ageDays = Math.floor((todayInfo.utcMs - parsedDate.utcMs) / 86400000);
        if (ageDays < 0 || ageDays > maxDays) continue;

        const areaName = cleanText(rec.area_name) || "関東周辺";
        const shopName = cleanText(rec.shop_name);
        const url = cleanText(rec.url);
        const spotKey = cleanText(rec.spot_key);
        const prefCode = spotKey.includes(":") ? spotKey.split(":")[0].trim().toUpperCase() : "";
        const fish = cleanText(rec.fish);
        const key = `${parsedDate.iso}|${url}|${areaName}|${shopName}`;

        let entry = byPost.get(key);
        if (!entry) {
            entry = {
                date: formatIsoToSlashDate(parsedDate.iso),
                dateUtcMs: parsedDate.utcMs,
                lat: Number(lat.toFixed(6)),
                lng: Number(lng.toFixed(6)),
                area_name: areaName,
                shop_name: shopName,
                pref: prefCode,
                url,
                source: "Blog",
                fishSet: new Set(fish ? [fish] : [])
            };
            byPost.set(key, entry);
        } else {
            if (fish) entry.fishSet.add(fish);
            if (!entry.pref && prefCode) entry.pref = prefCode;
        }
    }

    return [...byPost.values()]
        .sort((a, b) => b.dateUtcMs - a.dateUtcMs)
        .map(e => {
            const fishes = [...e.fishSet].sort((a, b) => a.localeCompare(b, "ja"));
            const item = {
                date: e.date,
                fish: fishes.join("・") || "釣果あり",
                lat: e.lat,
                lng: e.lng,
                area_name: e.area_name,
                shop_name: e.shop_name || "",
                url: e.url,
                source: "Blog"
            };
            if (e.pref) item.pref = e.pref;
            return item;
        });
}

// ==========================================
// リージョン内全県のスポット＋天気ロード
// ==========================================
function discoverPrefCodes() {
    if (!fs.existsSync(REGION_DIR)) {
        throw new Error("リージョンディレクトリが見つかりません: " + REGION_DIR);
    }

    // 現行フロント（regionLoader.js）と同じく {REGION}_region.csv の定義県を優先採用
    const csvPath = path.join(REGION_DIR, `${REGION_CODE}_region.csv`);
    let found = [];
    if (fs.existsSync(csvPath)) {
        const lines = fs.readFileSync(csvPath, "utf8").trim().split(/\r?\n/);
        if (lines.length >= 2) {
            const headers = lines[0].split(",").map(h => h.trim().toLowerCase());
            const typeIdx = headers.indexOf("type");
            const urlIdx = headers.indexOf("url");
            if (typeIdx !== -1 && urlIdx !== -1) {
                const seen = new Set();
                for (let i = 1; i < lines.length; i++) {
                    if (!lines[i]) continue;
                    const cols = lines[i].split(",").map(c => c.trim());
                    if (cols[typeIdx] !== "pref" || !cols[urlIdx]) continue;
                    const parts = cols[urlIdx].split("/");
                    let code = "";
                    if (parts.length >= 4) code = parts[1].split("_")[0];
                    else if (parts.length === 3) code = parts[0].split("_")[0];
                    code = code.trim().toUpperCase();
                    const hasV2 = fs.existsSync(path.join(REGION_DIR, `${code}_location_v2.json`));
                    const hasLegacy = fs.existsSync(path.join(REGION_DIR, `${code}_location.json`));
                    if (code && !seen.has(code) && (hasV2 || hasLegacy)) {
                        seen.add(code);
                        found.push(code);
                    }
                }
            }
        }
    }

    if (found.length === 0) {
        const seen = new Set();
        for (const name of fs.readdirSync(REGION_DIR)) {
            if (/_location_v2\.json$/i.test(name)) {
                seen.add(name.replace(/_location_v2\.json$/i, "").toUpperCase());
            } else if (/_location\.json$/i.test(name)) {
                seen.add(name.replace(/_location\.json$/i, "").toUpperCase());
            }
        }
        found = [...seen];
    }

    return found.sort((a, b) => {
        const ia = PREF_DISPLAY_ORDER.indexOf(a);
        const ib = PREF_DISPLAY_ORDER.indexOf(b);
        const oa = ia === -1 ? PREF_DISPLAY_ORDER.length : ia;
        const ob = ib === -1 ? PREF_DISPLAY_ORDER.length : ib;
        if (oa !== ob) return oa - ob;
        return a.localeCompare(b, "en");
    });
}

function loadPrefDataWithWeather(prefCode, todayUtcMs) {
    const v2Path = path.join(REGION_DIR, `${prefCode}_location_v2.json`);
    const legacyPath = path.join(REGION_DIR, `${prefCode}_location.json`);

    let prefName = PREF_NAME_FALLBACK_MAP[prefCode] || prefCode;
    const areaMap = new Map();
    const rawSpotList = [];

    if (fs.existsSync(v2Path)) {
        const v2 = readJsonOptional(v2Path, `${prefCode} location v2 JSON`);
        if (!v2 || typeof v2 !== "object" || !v2.spots || typeof v2.spots !== "object") return null;

        prefName = cleanText(v2.pref?.name) || prefName;

        if (v2.areas && typeof v2.areas === "object") {
            for (const [areaKey, a] of Object.entries(v2.areas)) {
                if (!a || typeof a !== "object") continue;
                areaMap.set(areaKey, {
                    areaKey,
                    name: cleanText(a.name),
                    fileName: `${sanitizeFileSegment(areaKey)}.md`
                });
            }
        }

        for (const [spotName, s] of Object.entries(v2.spots)) {
            if (!s || typeof s !== "object") continue;
            rawSpotList.push({
                ...s,
                name: spotName,
                individualId: s.id ?? s.individualId ?? "",
                tags: Array.isArray(s.tags) ? s.tags : []
            });
        }
    } else {
        const rows = readJsonOptional(legacyPath, `${prefCode} location JSON`);
        if (!Array.isArray(rows)) return null;

        const prefRow = rows.find(r => r.name === prefCode && r.individualId === "parent");
        prefName = cleanText(prefRow?.notes) || prefName;

        const areaRows = rows.filter(r => r.areaId === prefCode && r.individualId && r.individualId !== "parent");
        for (const a of areaRows) {
            const areaKey = `${a.areaId}_${a.individualId}`;
            areaMap.set(areaKey, {
                areaKey,
                name: cleanText(a.name),
                fileName: `${sanitizeFileSegment(areaKey)}.md`
            });
        }

        for (const row of rows) {
            if (row.type === "pref" || row.type === "area") continue;
            if (row.individualId === "parent") continue;
            if (!row.icon && row.areaId && !String(row.areaId).includes("_")) continue;
            rawSpotList.push({
                ...row,
                tags: Array.isArray(row.tags) ? row.tags : []
            });
        }
    }

    // 天気データ読込（v2統合 *_weather_v2.json を最優先し、未配置県は旧 *_whether.json にフォールバック）
    const weatherV2Path = path.join(DATA_DIR, `${prefCode}_weather_v2.json`);
    const weatherV2Raw = fs.existsSync(weatherV2Path)
        ? readJsonOptional(weatherV2Path, `${prefCode} 統合天気v2 JSON`)
        : null;
    const weatherV2 = weatherV2Raw ? normalizeWeatherJsonByDate(weatherV2Raw, todayUtcMs) : null;

    const coastalRaw = !weatherV2
        ? readJsonOptional(path.join(DATA_DIR, `${prefCode}_whether.json`), `${prefCode} 沿岸天気JSON`)
        : null;
    const inlandRaw = !weatherV2
        ? readJsonOptional(path.join(DATA_DIR, `${prefCode}_InLandwhether.json`), `${prefCode} 内陸天気JSON`)
        : null;
    const coastalWeather = coastalRaw ? normalizeWeatherJsonByDate(coastalRaw, todayUtcMs) : null;
    const inlandWeather = inlandRaw ? normalizeWeatherJsonByDate(inlandRaw, todayUtcMs) : null;

    const regularSpots = rawSpotList.filter(r =>
        hasZoom(r.zoom) &&
        r.type !== "pref" &&
        r.type !== "area" &&
        typeof r.areaId === "string" &&
        r.areaId.startsWith(prefCode + "_") &&
        typeof r.icon === "string" &&
        r.icon.trim() !== ""
    );

    const activeAreaKeys = new Set(regularSpots.map(s => s.areaId));
    const hasSplitAreaMd = regularSpots.length >= AREA_SPLIT_THRESHOLD && activeAreaKeys.size > 1;

    const spots = [];
    for (const row of rawSpotList) {
        const spot = { ...row, _prefCode: prefCode, _prefName: prefName };

        if (weatherV2 && weatherV2.spots && weatherV2.spots[spot.name]) {
            spot.whether = weatherV2.spots[spot.name];
        } else {
            if (coastalWeather && coastalWeather.spots && coastalWeather.spots[spot.name]) {
                spot.whether = coastalWeather.spots[spot.name];
            }
            const spotId = String(spot.individualId || spot.id || "");
            if (spotId.startsWith("L") && inlandWeather && inlandWeather.spots && inlandWeather.spots[spot.name]) {
                spot.whether = inlandWeather.spots[spot.name];
            }
        }

        const areaInfo = areaMap.get(spot.areaId);
        spot._areaName = areaInfo ? areaInfo.name : "";
        spot._areaMdFile = hasSplitAreaMd && areaInfo ? areaInfo.fileName : `${prefCode}.md`;
        spots.push(spot);
    }

    return {
        prefCode,
        prefName,
        spots,
        regularSpotCount: regularSpots.length,
        hasSplitAreaMd
    };
}

// ==========================================
// ランキング採点＆天気詳細抽出（index.html renderSpotRanking と同一基準）
// ==========================================
function extractTomorrowWeatherDetail(dayData) {
    const weatherRows = Array.isArray(dayData?.weather) ? dayData.weather : [];
    const morningRows = [];
    const afternoonRows = [];

    let maxPop = -Infinity;
    let maxWindDay = -Infinity;
    let maxWindAll = -Infinity;
    let maxTemp = -Infinity;
    let minTemp = Infinity;
    let maxWave = -Infinity;
    let popTotal = 0;
    let popCount = 0;

    // 日中（5時〜20時＝2時間刻みで6,8,10,12,14,16,18,20時の計8コマ）のみを採点・悪天候除外の対象とする
    // （前日の荒天が深夜0〜4時や22時に残っていても、日中の釣り日和を弾かないようにする）
    // 風速減点：日中8コマで4m/s以上の時間帯ごとに 12% + (風速-4)*1% 減点（8コマ全て4m以上で最小96%減点→除外）
    let windPenaltyPctRaw = 0;
    let windStrongBlocks = 0;
    let daytimeWindBlocks = 0;

    // 2時間刻み(0,2,4,...,22時)から代表的な時間帯スロット（朝6時/昼12時/夕18時）を拾う
    const timeSlots = [];
    const targetHours = [6, 12, 18];

    for (let i = 0; i < weatherRows.length; i++) {
        const row = weatherRows[i];
        if (!Array.isArray(row)) continue;

        const hour = i * 2;
        const isDaytime = hour >= 5 && hour <= 20;
        if (hour >= 5 && hour <= 12) morningRows.push(row);
        else if (hour >= 13 && hour <= 20) afternoonRows.push(row);

        const code = row[0];
        const temp = row[1];
        const pop = row[2];
        const rain = row[3];
        const wind = row[4];
        const windDir = row[5];
        const wave = row[6];

        if (typeof pop === "number" && isDaytime) {
            maxPop = Math.max(maxPop, pop);
            popTotal += pop;
            popCount++;
        }
        if (typeof wind === "number") {
            maxWindAll = Math.max(maxWindAll, wind);
            if (isDaytime) {
                maxWindDay = Math.max(maxWindDay, wind);
                daytimeWindBlocks++;
                if (wind >= 4) {
                    windStrongBlocks++;
                    windPenaltyPctRaw += 12 + (wind - 4);
                }
            }
        }
        if (typeof temp === "number") {
            maxTemp = Math.max(maxTemp, temp);
            minTemp = Math.min(minTemp, temp);
        }
        if (typeof wave === "number") maxWave = Math.max(maxWave, wave);

        if (targetHours.includes(hour)) {
            const adjCode = Number.isFinite(Number(code))
                ? adjustWeatherCode(Number(code), Number(pop ?? 0))
                : null;
            const parts = [];
            if (adjCode != null) parts.push(`${toWeatherIcon(adjCode)}${toWeatherLabel(adjCode)}`);
            if (typeof temp === "number") parts.push(`${Math.round(temp)}°C`);
            if (typeof pop === "number") parts.push(`降水${Math.round(pop)}%`);
            if (typeof rain === "number" && rain > 0) parts.push(`雨量${rain.toFixed(1)}mm`);
            if (typeof wind === "number") {
                const dirStr = degToDirJa(windDir);
                parts.push(`風${dirStr ? dirStr : ""}${Math.round(wind)}m/s`);
            }
            if (typeof wave === "number") parts.push(`波${wave.toFixed(1)}m`);
            if (parts.length > 0) {
                timeSlots.push(`${hour}時: ${parts.join(" / ")}`);
            }
        }
    }

    if (popCount === 0) return null;

    const displayPop = maxPop < 5 ? 0 : Math.round(maxPop / 10) * 10;
    const morningCode = calcRepresentativeCode(morningRows);
    const afternoonCode = calcRepresentativeCode(afternoonRows);
    const iconMorning = morningCode != null ? toWeatherIcon(morningCode) : "";
    const iconAfternoon = afternoonCode != null ? toWeatherIcon(afternoonCode) : "";
    const labelMorning = morningCode != null ? toWeatherLabel(morningCode) : "";
    const labelAfternoon = afternoonCode != null ? toWeatherLabel(afternoonCode) : "";

    let iconHtml = "";
    let iconText = "";
    let weatherSummaryText = "";

    if (iconMorning && iconAfternoon) {
        iconHtml = iconMorning === iconAfternoon
            ? iconMorning
            : `${iconMorning}<span style="font-size:0.8em; margin:0 2px;">→</span>${iconAfternoon}`;
        iconText = iconMorning === iconAfternoon ? iconMorning : `${iconMorning}→${iconAfternoon}`;
        weatherSummaryText = labelMorning === labelAfternoon ? labelMorning : `${labelMorning}のち${labelAfternoon}`;
    } else {
        iconHtml = iconMorning || iconAfternoon || "";
        iconText = iconHtml;
        weatherSummaryText = labelMorning || labelAfternoon || "";
    }

    const averagePop = popTotal / popCount;
    const popPenaltyPct = Math.min(100, Math.max(0, averagePop));
    const popMultiplier = Math.max(0, 1 - popPenaltyPct / 100);

    const windPenaltyPct = Math.min(100, Math.max(0, windPenaltyPctRaw));
    const windMultiplier = Math.max(0, 1 - windPenaltyPct / 100);

    // 日中（6時〜20時）の降水確率100%、または日中風速減点96%以上（日中8コマ全て4m/s以上相当）のみ問答無用で除外
    // ※ 深夜帯（0〜4時・22時）の悪天候残存では除外しない
    const isExcludedByPop = (displayPop >= 100 || maxPop >= 100);
    const isExcludedByWind = (windPenaltyPct >= 96);
    const isExcludedByWeather = (isExcludedByPop || isExcludedByWind);

    const effectiveMaxWind = maxWindDay !== -Infinity ? maxWindDay : maxWindAll;
    const waterTempAvg = typeof dayData?.oneday?.avg === "number" ? Math.round(dayData.oneday.avg) : null;

    return {
        averagePop,
        popPenaltyPct: Math.round(popPenaltyPct),
        popMultiplier,
        windPenaltyPct: Math.round(windPenaltyPct),
        windStrongBlocks,
        daytimeWindBlocks: daytimeWindBlocks || 8,
        windMultiplier,
        isExcludedByPop,
        isExcludedByWind,
        isExcludedByWeather,
        displayPop,
        maxWind: effectiveMaxWind !== -Infinity ? Math.round(effectiveMaxWind) : null,
        maxTemp: maxTemp !== -Infinity ? Math.round(maxTemp) : null,
        minTemp: minTemp !== Infinity ? Math.round(minTemp) : null,
        maxWave: maxWave !== -Infinity ? Number(maxWave.toFixed(1)) : null,
        waterTempAvg,
        iconHtml,
        iconText,
        weatherSummaryText,
        timeSlots
    };
}

function buildSpotUrl(spot) {
    return "/?region=" + encodeURIComponent(REGION_NAME) +
        "&pref=" + encodeURIComponent(spot._prefName || "") +
        "&area=" + encodeURIComponent(spot._areaName || "") +
        "&spot=" + encodeURIComponent(spot.name || "");
}

function buildRankingForSpots(targetSpots, snsCatchData, todayUtcMs, tomorrowIso, maxItems, statsOut = null, habitatCtx = null, spotMatchIndex = null) {
    const candidates = [];
    const stats = {
        eligible: 0,
        missingWeather: 0,
        excludedPop: 0,
        excludedWind: 0,
        excludedZeroScore: 0,
        habitatFiltered: 0,
        candidates: 0
    };

    for (const spot of targetSpots) {
        if (spot.type === "pref" || spot.type === "area") continue;
        const typeParts = String(spot.type || "").split("$");
        if (typeParts.includes("representative") ||
            typeParts.includes("assistant") ||
            typeParts.includes("substitute")) continue;

        if (!hasZoom(spot.zoom)) continue;
        if (!spot.icon || String(spot.icon).trim() === "") continue;

        stats.eligible++;

        const tomorrowDayData = spot.whether?.hourly?.[1];
        if (!tomorrowDayData || !Array.isArray(tomorrowDayData.weather)) {
            stats.missingWeather++;
            continue;
        }

        const wDetail = extractTomorrowWeatherDetail(tomorrowDayData);
        if (!wDetail) {
            stats.missingWeather++;
            continue;
        }

        // 日中（6〜20時）の降水確率100% または 日中風速減点96%以上は問答無用でランキング外
        if (wDetail.isExcludedByWeather) {
            if (wDetail.isExcludedByPop) stats.excludedPop++;
            else if (wDetail.isExcludedByWind) stats.excludedWind++;
            continue;
        }

        const habitatStats = { filteredRecords: 0 };
        const nearbyPosts = getNearbySnsCatchRecords(spot, snsCatchData, todayUtcMs, SNS_CATCH_RADIUS_KM, habitatCtx, habitatStats, spotMatchIndex);
        stats.habitatFiltered += habitatStats.filteredRecords;
        const snsBonus = getSnsCatchBonus(nearbyPosts);

        // 基礎点(100点 + SNS釣果加点) に対し、日中降水確率減点率・日中2時間別風速減点率を乗算
        const baseScore = 100 + snsBonus;
        const totalScore = Math.round(baseScore * wDetail.popMultiplier * wDetail.windMultiplier);
        if (totalScore <= 0) {
            stats.excludedZeroScore++;
            continue;
        }

        candidates.push({
            name: spot.name,
            prefCode: spot._prefCode,
            prefName: spot._prefName,
            areaName: spot._areaName,
            areaMdFile: spot._areaMdFile,
            url: buildSpotUrl(spot),
            fullUrl: SITE_URL + buildSpotUrl(spot),
            score: totalScore,
            baseScore,
            popPenaltyPct: wDetail.popPenaltyPct,
            windPenaltyPct: wDetail.windPenaltyPct,
            windStrongBlocks: wDetail.windStrongBlocks,
            daytimeWindBlocks: wDetail.daytimeWindBlocks,
            snsBonus,
            hasSnsBonus: snsBonus > 0,
            snsFishes: snsBonus > 0 ? extractRecentSnsFishes(nearbyPosts, 3) : [],
            pop: wDetail.displayPop,
            wind: wDetail.maxWind,
            maxTemp: wDetail.maxTemp,
            minTemp: wDetail.minTemp,
            maxWave: wDetail.maxWave,
            waterTempAvg: wDetail.waterTempAvg,
            iconHtml: wDetail.iconHtml,
            iconText: wDetail.iconText,
            weatherSummaryText: wDetail.weatherSummaryText,
            timeSlots: wDetail.timeSlots,
            nearbyPosts: nearbyPosts.slice(0, 5),
            tieSeed: hashSeed(`${tomorrowIso}:${spot._prefCode}:${spot.name}`)
        });
    }

    stats.candidates = candidates.length;
    if (statsOut && typeof statsOut === "object") {
        Object.assign(statsOut, stats);
    }

    if (candidates.length === 0) return [];

    // スコア降順、同点は日付＋スポット名の決定論的シードで均等分散
    candidates.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return a.tieSeed - b.tieSeed;
    });

    // 既存仕様と同じく上位3順位まで（REGION最大5件、PREF最大6件）
    const topItems = [];
    let currentRank = 1;
    let currentScore = candidates[0].score;

    for (let i = 0; i < candidates.length; i++) {
        if (candidates[i].score < currentScore) {
            currentRank++;
            currentScore = candidates[i].score;
        }
        if (currentRank > 3 || topItems.length >= maxItems) break;
        topItems.push({ ...candidates[i], rank: currentRank });
    }

    return topItems;
}

// ==========================================
// 既存デザインと完全一致するHTMLリスト生成
// ==========================================
function renderRankingListHtml(topItems, scopeTag, tomorrowIso) {
    if (!topItems || topItems.length === 0) {
        return `<div data-ssg-ranking="${escapeHtml(scopeTag)}" data-target-date="${escapeHtml(tomorrowIso)}" style="background:#ffffff; padding:12px; border-radius:6px; border:1px solid #c8d6e5; font-size:13px; color:#191970; line-height:1.6;">` +
            `明日の日中（6時〜20時）は降水確率100%や強風（4m/s以上が継続）の予報となっているため、安全を優先しおすすめ釣り場の選出を見送りました。` +
            `</div>`;
    }

    let html = `<ul data-ssg-ranking="${escapeHtml(scopeTag)}" data-target-date="${escapeHtml(tomorrowIso)}" style="list-style:none; padding:0; margin:0; display:flex; flex-direction:column; gap:8px;">`;
    for (const item of topItems) {
        const windHtml = item.wind !== null
            ? `<span>風: <strong style="color:#191970;">${item.wind}m</strong></span>`
            : "";
        let snsHtml = "";
        if (item.hasSnsBonus) {
            const fishText = Array.isArray(item.snsFishes) && item.snsFishes.length > 0
                ? item.snsFishes.slice(0, 3).join("・")
                : "";
            const fishHtml = fishText
                ? `<span class="recommend-sns-fish">${escapeHtml(fishText)}</span>`
                : "";
            snsHtml = `<span class="recommend-sns-badge">${fishHtml}<span class="recommend-sns-label">SNS釣果あり</span></span>`;
        }

        html += `<li>` +
            `<a href="${escapeHtml(item.url)}" class="recommend-spot-link" style="position:relative; display:flex; flex-direction:column; background:#ffffff; padding:12px; border-radius:6px; border:1px solid #c8d6e5; box-shadow:0 1px 3px rgba(0,0,0,0.05); text-decoration:none; color:#333;">` +
                `<span style="display:flex; justify-content:space-between; align-items:center; width:100%;">` +
                    `<span style="font-weight:bold; color:#191970; font-size:14px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; padding-right:8px;">${escapeHtml(item.name)}</span>` +
                    `<span style="font-size:12px; color:#555; white-space:nowrap; display:flex; align-items:center; gap:8px;">` +
                        `<span style="width:48px; min-width:48px; flex:0 0 48px; display:inline-flex; justify-content:center; align-items:center; text-align:center; font-size:1.3em;">${item.iconHtml}</span>` +
                        `<span>降水: <strong style="color:#191970;">${item.pop}%</strong></span>` +
                        windHtml +
                    `</span>` +
                `</span>` +
                snsHtml +
            `</a>` +
        `</li>`;
    }
    html += `</ul>`;
    return html;
}

// ==========================================
// AI用・根拠付きランキングMD生成（天気詳細＋周辺SNS釣果備考欄）
// ==========================================
function renderMdSpotBlock(item, index) {
    const lines = [];
    const locationTag = [item.prefName, item.areaName].filter(Boolean).join(" / ");
    lines.push(`#### ${index + 1}. ${item.name}（${locationTag}）`);
    lines.push("");

    const condParts = [];
    if (item.iconText || item.weatherSummaryText) {
        condParts.push(`${item.iconText} ${item.weatherSummaryText}`.trim());
    }
    if (item.maxTemp != null && item.minTemp != null) {
        condParts.push(`気温 ${item.minTemp}〜${item.maxTemp}°C`);
    } else if (item.maxTemp != null) {
        condParts.push(`最高気温 ${item.maxTemp}°C`);
    }
    condParts.push(`最大降水確率 ${item.pop}%`);
    if (item.wind != null) condParts.push(`最大風速 ${item.wind}m/s`);
    if (item.maxWave != null) condParts.push(`最大波高 ${item.maxWave}m`);
    if (item.waterTempAvg != null) condParts.push(`平均水温 ${item.waterTempAvg}°C`);

    lines.push(`- **総合スコア**: ${item.score}点（基礎点 ${item.baseScore}点 [基本100+SNS釣果${item.snsBonus}] × 降水減点-${item.popPenaltyPct}% × 風速減点-${item.windPenaltyPct}%[日中4m以上:${item.windStrongBlocks}/${item.daytimeWindBlocks || 8}コマ]）`);
    lines.push(`- **明日の天気予報（根拠）**: ${condParts.join(" / ")}`);
    if (item.timeSlots.length > 0) {
        lines.push(`- **時間帯別の予報詳細**: ${item.timeSlots.join(" ｜ ")}`);
    }

    // 備考欄：周辺10km圏内の直近SNS釣果
    if (item.nearbyPosts.length > 0) {
        const recentWithin14d = item.nearbyPosts.filter(p => p.ageDays <= 14);
        const targetPosts = recentWithin14d.length > 0 ? recentWithin14d : item.nearbyPosts;
        const notes = targetPosts.slice(0, 4).map(p => {
            const distStr = p.distanceKm < 0.1 ? "0.1km未満" : `約${p.distanceKm.toFixed(1)}km`;
            const fishStr = p.fishes.length > 0 ? p.fishes.join("・") : "釣果あり";
            const placeStr = p.areaName || "周辺";
            const srcLabel = formatCatchSourceLabel(p);
            const srcStr = p.url ? `[${srcLabel}](${p.url})` : srcLabel;
            return `${p.dateIso} ${fishStr}（投稿地: ${placeStr} / ${distStr} / ${srcStr}）`;
        });
        lines.push(`- **備考（周辺10km圏内の直近SNS釣果）**: ${notes.join("； ")}`);
    } else {
        lines.push(`- **備考（周辺10km圏内の直近SNS釣果）**: 周辺10km圏内に直近SNS釣果報告なし（明日の天候条件により上位選出）`);
    }

    lines.push(`- **スポット詳細MD / 地図**: [${item.areaName || item.prefName}詳細（${item.areaMdFile}）](${item.areaMdFile}) / [地図を見る](${item.fullUrl})`);
    lines.push("");
    return lines;
}

function buildTomorrowMarkdown(todayInfo, tomorrowInfo, regionItems, prefResults) {
    const lines = [];
    lines.push("---");
    lines.push(`title: "明日（${tomorrowInfo.label}）${SHORT_REGION_NAME}のおすすめ釣り場ランキングと天気・釣果根拠"`);
    lines.push(`pref_code: "${REGION_CODE}"`);
    lines.push(`pref_name: "${SHORT_REGION_NAME}全域"`);
    lines.push(`target_date: "${tomorrowInfo.iso}"`);
    lines.push(`last_updated: "${todayInfo.iso}"`);
    lines.push('timezone: "Asia/Tokyo"');
    lines.push('source: "釣り行こNAVI"');
    lines.push("---");
    lines.push("");
    lines.push(`# 明日（${tomorrowInfo.label}）${SHORT_REGION_NAME}で釣りに行くんだけど良い場所ある？`);
    lines.push("");

    // 見出し直下にAIがそのまま引用できる結論パッセージを配置
    if (regionItems.length > 0) {
        const spotSummaries = regionItems.map(item => {
            const snsNote = item.hasSnsBonus ? "・直近SNS釣果あり" : "";
            return `${item.name}（${item.prefName}／降水${item.pop}%${item.wind != null ? `・風${item.wind}m/s` : ""}${snsNote}）`;
        });
        lines.push(
            `明日（${tomorrowInfo.iso}）の${SHORT_REGION_NAME}で天候条件と直近SNS釣果のバランスが良いおすすめ釣り場は、${spotSummaries.join("、")}です。各スポットは明日の5時〜20時の降水傾向と周辺10km圏内の最新SNS釣果実績から自動採点しています。`
        );
        lines.push("");
    }

    lines.push("> 本ファイルは釣り行こNAVIの「明日のオススメ釣り場ランキング」の算出結果と、その根拠となる明日の天気予報詳細および周辺10km圏内の直近SNS釣果を備考としてまとめたものです。");
    lines.push("> 天気・風・波の状況は急変する場合があり、SNS釣果は過去の投稿実績のため今後の釣果や現地の立入可否を保証するものではありません。釣行前に必ず現地の最新規制・気象情報をご確認ください。");
    lines.push("");

    lines.push("## 算出基準");
    lines.push("");
    lines.push(`- 対象日: ${tomorrowInfo.iso}（${tomorrowInfo.label}）`);
    lines.push("- 基礎点: 基本100点に周辺10km圏内の最新SNS釣果ボーナスを加算（1日以内+15点 / 3日以内+12点 / 6日以内+9点 / 10日以内+5点 / 14日以内+2点 ※スポットの海水・汽水・淡水および河口区分に適合する魚種のみ対象）");
    lines.push("- 降水確率の乗算減点: 明日日中（6時〜20時）の降水確率100%のスポットは除外し、100%未満は日中平均降水確率の割合で乗算減点（深夜帯0〜4時・22時は除外判定対象外）");
    lines.push("- 風速の乗算減点: 明日日中（6時〜20時）の2時間別8コマのうち風速4m/s以上の時間帯ごとに12%＋超過1m/sあたり1%を合計して乗算減点（減点率96%以上は除外、深夜帯は対象外）");
    lines.push("- 関連データ: [AI向け全データ目次（llms.txt）](../llms.txt) / [釣り行こNAVIトップ](https://turiiko-navi.com/)");
    lines.push("");

    lines.push(`## ${SHORT_REGION_NAME}全域のおすすめ釣り場（上位${regionItems.length}件）`);
    lines.push("");
    if (regionItems.length === 0) {
        lines.push("明日の天気データが揃っているスポットがありません。");
        lines.push("");
    } else {
        regionItems.forEach((item, idx) => {
            lines.push(...renderMdSpotBlock(item, idx));
        });
    }

    lines.push("## 都道府県別のおすすめ釣り場");
    lines.push("");
    for (const pr of prefResults) {
        lines.push(`### ${pr.prefName}（${pr.items.length}件）`);
        lines.push("");
        lines.push(`- 関連データ: [${pr.prefName}スポット一覧（${pr.prefCode}.md）](${pr.prefCode}.md) / [最新SNS釣果（${pr.prefCode}_catch.md）](${pr.prefCode}_catch.md)`);
        lines.push("");
        if (pr.items.length === 0) {
            lines.push("現在、明日のランキング対象となるスポットデータがありません。");
            lines.push("");
            continue;
        }
        pr.items.forEach((item, idx) => {
            lines.push(...renderMdSpotBlock(item, idx));
        });
    }

    lines.push("---");
    lines.push("");
    lines.push(`データ出典: data/*_weather_v2.json、${REGION_CODE}/integrated_catch.json、${REGION_CODE}/youtube_catch.json、${REGION_CODE}/blog_catch.json、${REGION_CODE}/*_location_v2.json`);
    lines.push("");

    return lines.join("\n");
}

// ==========================================
// ai-data/*.md → 超軽量静的HTML（*.html）＆ ai-data/index.html 一括変換
// ==========================================
function parseMdFrontmatter(mdText) {
    const match = String(mdText || "").match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
    if (!match) return { meta: {}, body: String(mdText || "") };

    const meta = {};
    for (const line of match[1].split(/\r?\n/)) {
        const kv = line.match(/^([A-Za-z0-9_]+)\s*:\s*(.*)$/);
        if (!kv) continue;
        let val = kv[2].trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
        }
        meta[kv[1]] = val;
    }
    return {
        meta,
        body: String(mdText || "").slice(match[0].length)
    };
}

function extractFirstMdHeading(mdBody) {
    const m = String(mdBody || "").match(/^#\s+(.+)$/m);
    return m ? cleanText(m[1]) : "";
}

function rewriteMdHrefToHtml(rawHref) {
    const href = String(rawHref || "").trim();
    if (!href) return "#";

    // llms.txt は軽量HTML目次へ誘導
    if (/^(?:\.\.\/|\/|https:\/\/turiiko-navi\.com\/)?llms\.txt(?:$|[?#])/i.test(href)) {
        return "/ai-data/index.html";
    }

    // 同一サイト / 相対パスの .md リンクを .html 版へ書き換え
    if (/^https:\/\/turiiko-navi\.com\/ai-data\/[^?#]+\.md(?:$|[?#])/i.test(href)) {
        return href.replace(/\.md(?=$|[?#])/i, ".html");
    }
    if (!/^https?:\/\//i.test(href) && !/^mailto:/i.test(href) && /\.md(?:$|[?#])/i.test(href)) {
        return href.replace(/\.md(?=$|[?#])/i, ".html");
    }

    return href;
}

function renderInlineMdToHtml(text) {
    // 先にHTMLエスケープした上でリンク・太字・コードを安全に変換
    const tokens = [];
    const placeholder = idx => `\u0000TOK${idx}\u0000`;

    // 1. Markdownリンク [label](url) を退避
    let work = String(text || "").replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, rawUrl) => {
        const idx = tokens.length;
        const href = rewriteMdHrefToHtml(rawUrl);
        const isExternal = /^https?:\/\//i.test(href) && !href.startsWith(SITE_URL);
        const attrs = isExternal ? ' target="_blank" rel="noopener noreferrer"' : "";
        tokens.push(`<a href="${escapeHtml(href)}"${attrs}>${escapeHtml(label)}</a>`);
        return placeholder(idx);
    });

    // 2. インラインコード `...` を退避
    work = work.replace(/`([^`]+)`/g, (_, code) => {
        const idx = tokens.length;
        tokens.push(`<code>${escapeHtml(code)}</code>`);
        return placeholder(idx);
    });

    // 3. 残りをエスケープ
    work = escapeHtml(work);

    // 4. 太字 **...**
    work = work.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");

    // 5. 退避トークンを復元
    work = work.replace(/\u0000TOK(\d+)\u0000/g, (_, i) => tokens[Number(i)] || "");
    return work;
}

function splitMdTableRow(line) {
    let trimmed = line.trim();
    if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
    if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
    return trimmed.split("|").map(cell => cell.trim());
}

function isMdTableSeparator(line) {
    const trimmed = line.trim();
    if (!trimmed.includes("|")) return false;
    const cells = splitMdTableRow(trimmed);
    return cells.length > 0 && cells.every(c => /^:?-{3,}:?$/.test(c));
}

function convertMarkdownBodyToHtml(mdBody) {
    const lines = String(mdBody || "").split(/\r?\n/);
    const out = [];
    let i = 0;

    while (i < lines.length) {
        const line = lines[i];
        const trimmed = line.trim();

        if (!trimmed) {
            i++;
            continue;
        }

        // 水平線
        if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
            out.push("<hr>");
            i++;
            continue;
        }

        // 見出し (#〜####)
        const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
        if (hMatch) {
            const level = hMatch[1].length;
            out.push(`<h${level}>${renderInlineMdToHtml(hMatch[2])}</h${level}>`);
            i++;
            continue;
        }

        // 引用ブロック (>)
        if (trimmed.startsWith(">")) {
            const quoteLines = [];
            while (i < lines.length && lines[i].trim().startsWith(">")) {
                quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
                i++;
            }
            const inner = quoteLines.filter(Boolean).map(q => `<p>${renderInlineMdToHtml(q)}</p>`).join("");
            if (inner) out.push(`<blockquote>${inner}</blockquote>`);
            continue;
        }

        // テーブル
        if (trimmed.includes("|") && i + 1 < lines.length && isMdTableSeparator(lines[i + 1])) {
            const headerCells = splitMdTableRow(trimmed);
            i += 2;
            const bodyRows = [];
            while (i < lines.length && lines[i].trim().includes("|") && !lines[i].trim().startsWith("#")) {
                bodyRows.push(splitMdTableRow(lines[i]));
                i++;
            }
            let tbl = '<div class="table-wrap"><table><thead><tr>';
            for (const hc of headerCells) {
                tbl += `<th>${renderInlineMdToHtml(hc)}</th>`;
            }
            tbl += "</tr></thead><tbody>";
            for (const row of bodyRows) {
                tbl += "<tr>";
                for (let c = 0; c < headerCells.length; c++) {
                    tbl += `<td>${renderInlineMdToHtml(row[c] ?? "")}</td>`;
                }
                tbl += "</tr>";
            }
            tbl += "</tbody></table></div>";
            out.push(tbl);
            continue;
        }

        // 箇条書き (- / *)
        if (/^[-*]\s+/.test(trimmed)) {
            const items = [];
            while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
                items.push(lines[i].trim().replace(/^[-*]\s+/, ""));
                i++;
            }
            out.push("<ul>" + items.map(it => `<li>${renderInlineMdToHtml(it)}</li>`).join("") + "</ul>");
            continue;
        }

        // 番号付きリスト (1. )
        if (/^\d+\.\s+/.test(trimmed)) {
            const items = [];
            while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
                items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
                i++;
            }
            out.push("<ol>" + items.map(it => `<li>${renderInlineMdToHtml(it)}</li>`).join("") + "</ol>");
            continue;
        }

        // 通常段落
        const paraLines = [];
        while (
            i < lines.length &&
            lines[i].trim() &&
            !/^(#{1,4}\s+|>\s?|[-*]\s+|\d+\.\s+|-{3,}$)/.test(lines[i].trim()) &&
            !(lines[i].trim().includes("|") && i + 1 < lines.length && isMdTableSeparator(lines[i + 1]))
        ) {
            paraLines.push(lines[i].trim());
            i++;
        }
        if (paraLines.length > 0) {
            out.push(`<p>${paraLines.map(renderInlineMdToHtml).join("<br>")}</p>`);
        }
    }

    return out.join("\n");
}

function wrapLightweightHtmlPage({ title, description, updatedDate, bodyHtml, mdFileName }) {
    const safeTitle = escapeHtml(title || "釣り行こNAVI データ");
    const safeDesc = escapeHtml(description || `${title || "釣り行こNAVI"}のテキスト・構造化データページです。`);
    const mdLinkHtml = mdFileName
        ? ` ｜ <a href="${escapeHtml(mdFileName)}">Markdown原本</a>`
        : "";
    const metaInfo = updatedDate ? `最終更新: ${escapeHtml(updatedDate)} (JST)` : "";

    return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeTitle}｜釣り行こNAVI</title>
  <meta name="description" content="${safeDesc}">
  <meta name="robots" content="noindex, follow">
  <link rel="canonical" href="${SITE_URL}/">
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Hiragino Sans", "Yu Gothic", sans-serif; line-height: 1.7; color: #222; background: #f8fafc; margin: 0; padding: 0; }
    .wrap { max-width: 900px; margin: 0 auto; padding: 16px 16px 40px; background: #fff; min-height: 100vh; box-sizing: border-box; }
    .top-nav { font-size: 12px; color: #555; padding-bottom: 10px; margin-bottom: 14px; border-bottom: 1px solid #dce4ee; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; }
    .top-nav a { color: #191970; text-decoration: none; font-weight: bold; }
    .top-nav a:hover { text-decoration: underline; }
    h1 { font-size: 20px; color: #191970; margin: 0 0 12px; line-height: 1.4; }
    h2 { font-size: 16px; color: #191970; border-left: 4px solid #191970; padding-left: 8px; margin: 22px 0 10px; }
    h3 { font-size: 15px; color: #243b6b; margin: 18px 0 8px; }
    h4 { font-size: 14px; color: #191970; margin: 14px 0 6px; }
    p { margin: 0 0 10px; font-size: 14px; }
    ul, ol { margin: 0 0 12px; padding-left: 20px; font-size: 14px; }
    li { margin-bottom: 4px; }
    blockquote { margin: 0 0 14px; padding: 10px 12px; background: #eef3f8; border-left: 3px solid #191970; font-size: 13px; color: #333; }
    blockquote p:last-child { margin-bottom: 0; }
    a { color: #191970; }
    code { background: #eef3f8; padding: 1px 4px; border-radius: 3px; font-size: 0.92em; }
    hr { border: none; border-top: 1px solid #dce4ee; margin: 20px 0; }
    .table-wrap { overflow-x: auto; margin: 0 0 14px; }
    table { border-collapse: collapse; width: 100%; font-size: 13px; }
    th, td { border: 1px solid #d5dfec; padding: 6px 8px; text-align: left; }
    th { background: #eef3f8; color: #191970; }
    .foot-nav { margin-top: 28px; padding-top: 12px; border-top: 1px solid #dce4ee; font-size: 12px; color: #555; }
  </style>
</head>
<body>
  <main class="wrap">
    <nav class="top-nav" aria-label="データナビゲーション">
      <div><a href="/">← 釣り行こNAVI 地図トップ</a> ｜ <a href="/ai-data/index.html">データ目次</a> ｜ <a href="/ai-data/${escapeHtml(REGION_CODE)}_tomorrow.html">明日のオススメ根拠</a>${mdLinkHtml}</div>
      <div>${metaInfo}</div>
    </nav>
    ${bodyHtml}
    <footer class="foot-nav">
      <a href="/">釣り行こNAVI（関東の釣り場マップ・最新釣果さかな地図）</a> ｜ <a href="/ai-data/index.html">全県データ目次（HTML）</a> ｜ <a href="/llms.txt">llms.txt</a>
    </footer>
  </main>
</body>
</html>
`;
}

function syncAiDataHtmlPages(aiDataDir, todayInfo) {
    if (!fs.existsSync(aiDataDir)) {
        return { tomorrowFiles: [], groups: [], generatedHtmlCount: 0, htmlFileSet: new Set() };
    }

    const mdFiles = fs.readdirSync(aiDataDir)
        .filter(name => /\.md$/i.test(name))
        .sort((a, b) => a.localeCompare(b, "en"));

    const tomorrowFiles = [];
    const dailyRecFiles = [];
    const groupsMap = new Map();
    const htmlFileSet = new Set();
    let generatedHtmlCount = 0;

    for (const mdFileName of mdFiles) {
        const mdPath = path.join(aiDataDir, mdFileName);
        const mdContent = fs.readFileSync(mdPath, "utf8");
        const { meta, body } = parseMdFrontmatter(mdContent);
        const baseName = mdFileName.replace(/\.md$/i, "");
        const upperBase = baseName.toUpperCase();
        const htmlFileName = `${baseName}.html`;
        const htmlPath = path.join(aiDataDir, htmlFileName);

        const inferredPref = baseName.split("_")[0].toUpperCase();
        const prefCode = cleanText(meta.pref_code).toUpperCase() || inferredPref;
        const prefName = cleanText(meta.pref_name) || PREF_NAME_FALLBACK_MAP[prefCode] || prefCode;
        const title = cleanText(meta.title) || extractFirstMdHeading(body) || baseName;
        const updatedDate = cleanText(meta.last_updated) || todayInfo.iso;

        const bodyHtml = convertMarkdownBodyToHtml(body);
        const pageHtml = wrapLightweightHtmlPage({
            title,
            description: `${title}（${prefName}）。釣り行こNAVIの構造化データ・テキスト版ページ。`,
            updatedDate,
            bodyHtml,
            mdFileName
        });

        fs.writeFileSync(htmlPath, pageHtml, "utf8");
        htmlFileSet.add(htmlFileName);
        generatedHtmlCount++;

        const entry = {
            mdFileName,
            htmlFileName,
            htmlUrl: `/ai-data/${encodeURIComponent(htmlFileName)}`,
            prefCode,
            prefName,
            title,
            meta
        };

        if (/_TOMORROW$/.test(upperBase)) {
            tomorrowFiles.push(entry);
            continue;
        }
        if (/_DAILY_REC$/.test(upperBase)) {
            dailyRecFiles.push(entry);
            continue;
        }

        if (!groupsMap.has(prefCode)) {
            groupsMap.set(prefCode, {
                prefCode,
                prefName,
                main: null,
                catchFile: null,
                fishFile: null,
                areas: []
            });
        }
        const group = groupsMap.get(prefCode);
        if (prefName && prefName !== prefCode) group.prefName = prefName;

        if (upperBase === prefCode) group.main = entry;
        else if (upperBase === `${prefCode}_CATCH`) group.catchFile = entry;
        else if (upperBase === `${prefCode}_FISH`) group.fishFile = entry;
        else group.areas.push(entry);
    }

    const sortedGroups = [...groupsMap.values()].sort((a, b) => {
        const ia = PREF_DISPLAY_ORDER.indexOf(a.prefCode);
        const ib = PREF_DISPLAY_ORDER.indexOf(b.prefCode);
        const oa = ia === -1 ? PREF_DISPLAY_ORDER.length : ia;
        const ob = ib === -1 ? PREF_DISPLAY_ORDER.length : ib;
        if (oa !== ob) return oa - ob;
        return a.prefCode.localeCompare(b.prefCode, "en");
    });

    // ai-data/index.html（全県データ目次の軽量HTML版）を生成
    const idxParts = [];
    idxParts.push("<h1>釣り行こNAVI 関東の釣り場・最新釣果データ目次</h1>");
    idxParts.push(`<p>関東全域の釣り場スポット詳細（解説・駐車場・ルール・最寄りIC/釣具店）、魚種逆引き、最新SNS釣果、明日のオススメ釣り場選出根拠を、軽量なテキストHTMLページで閲覧できるデータ目次です。</p>`);

    if (tomorrowFiles.length > 0) {
        idxParts.push("<h2>明日のオススメ釣り場ランキング（天気・SNS釣果根拠）</h2><ul>");
        for (const tf of tomorrowFiles) {
            const targetDate = cleanText(tf.meta.target_date);
            const suffix = targetDate ? `（対象日: ${escapeHtml(targetDate)}）` : "";
            idxParts.push(`<li><a href="${escapeHtml(tf.htmlUrl)}">${escapeHtml(tf.title)}</a>${suffix}</li>`);
        }
        idxParts.push("</ul>");
    }

    if (dailyRecFiles.length > 0) {
        idxParts.push("<h2>今週の注目釣り場ピックアップ（直近1週間・天気＆SNS釣果）</h2><ul>");
        for (const df of dailyRecFiles) {
            const latestDate = cleanText(df.meta.latest_target_date);
            const cnt = cleanText(df.meta.item_count);
            const metaBits = [];
            if (latestDate) metaBits.push(`最新対象日: ${escapeHtml(latestDate)}`);
            if (cnt) metaBits.push(`全${escapeHtml(cnt)}件`);
            const suffix = metaBits.length > 0 ? `（${metaBits.join(" / ")}）` : "";
            idxParts.push(`<li><a href="${escapeHtml(df.htmlUrl)}">${escapeHtml(df.title)}</a>${suffix}</li>`);
        }
        idxParts.push("</ul>");
    }

    for (const g of sortedGroups) {
        idxParts.push(`<h2>${escapeHtml(g.prefName)}</h2><ul>`);
        if (g.main) {
            idxParts.push(`<li><a href="${escapeHtml(g.main.htmlUrl)}">${escapeHtml(g.main.title)}</a>（スポット概要・一覧）</li>`);
        }
        if (g.catchFile) {
            idxParts.push(`<li><a href="${escapeHtml(g.catchFile.htmlUrl)}">${escapeHtml(g.catchFile.title)}</a>（周辺最新SNS釣果まとめ）</li>`);
        }
        if (g.fishFile) {
            idxParts.push(`<li><a href="${escapeHtml(g.fishFile.htmlUrl)}">${escapeHtml(g.fishFile.title)}</a>（魚種別スポット逆引き）</li>`);
        }
        const sortedAreas = [...g.areas].sort((a, b) => a.htmlFileName.localeCompare(b.htmlFileName, "en"));
        for (const a of sortedAreas) {
            const spotCount = cleanText(a.meta.spot_count);
            const suffix = spotCount ? `（${escapeHtml(spotCount)}スポット）` : "";
            idxParts.push(`<li><a href="${escapeHtml(a.htmlUrl)}">${escapeHtml(a.title)}</a>${suffix}</li>`);
        }
        idxParts.push("</ul>");
    }

    const indexHtml = wrapLightweightHtmlPage({
        title: "関東の釣り場・最新釣果データ目次",
        description: "釣り行こNAVIの関東全域釣り場スポット詳細・魚種逆引き・最新SNS釣果・明日のオススメ根拠データ目次。",
        updatedDate: todayInfo.iso,
        bodyHtml: idxParts.join("\n"),
        mdFileName: "../llms.txt"
    });
    fs.writeFileSync(path.join(aiDataDir, "index.html"), indexHtml, "utf8");
    htmlFileSet.add("index.html");
    generatedHtmlCount++;

    return {
        tomorrowFiles,
        dailyRecFiles,
        groups: sortedGroups,
        generatedHtmlCount,
        htmlFileSet
    };
}

// ==========================================
// 静的ポップアップ（#rankingBasisModal）用HTMLの生成
// ==========================================
function buildBasisPopupHtml({ scopeLabel, tomorrowInfo, items, dataCatalog, currentPrefCode }) {
    const parts = [];

    // サマリー＋算出基準カード
    parts.push('<div class="basis-summary-card">');
    if (items.length > 0) {
        const summarySpots = items.map(it => {
            const snsNote = it.hasSnsBonus ? "・直近SNS釣果あり" : "";
            return `${it.name}（${it.prefName}／降水${it.pop}%${it.wind != null ? `・風${it.wind}m/s` : ""}${snsNote}）`;
        });
        parts.push(
            `<div class="basis-summary-text">明日（${escapeHtml(tomorrowInfo.iso)}）の${escapeHtml(scopeLabel)}で天候条件と周辺10km圏内の直近SNS釣果から上位選出された釣り場は、${escapeHtml(summarySpots.join("、"))}です。</div>`
        );
    } else {
        parts.push(`<div class="basis-summary-text">明日（${escapeHtml(tomorrowInfo.iso)}）の${escapeHtml(scopeLabel)}における算出対象スポットはありません。</div>`);
    }
    parts.push(
        `<div class="basis-criteria">` +
        `算出基準: 基礎点（100点＋周辺10km圏内の直近SNS釣果ボーナス）に対し、明日日中（6時〜20時）の降水確率と2時間別風速（4m/s以上の時間帯ごとに減点）を乗算減点して算出しています（日中降水100%・強風継続は除外、深夜帯は対象外）。` +
        `</div>`
    );
    parts.push("</div>");

    // 各スポットの天気根拠・周辺SNS釣果カード
    if (items.length > 0) {
        parts.push('<div class="basis-spot-list">');
        items.forEach((item, idx) => {
            const locText = [item.prefName, item.areaName].filter(Boolean).join(" / ");
            const condParts = [];
            if (item.iconText || item.weatherSummaryText) {
                condParts.push(`${item.iconText} ${item.weatherSummaryText}`.trim());
            }
            if (item.maxTemp != null && item.minTemp != null) {
                condParts.push(`気温 ${item.minTemp}〜${item.maxTemp}°C`);
            } else if (item.maxTemp != null) {
                condParts.push(`最高気温 ${item.maxTemp}°C`);
            }
            condParts.push(`最大降水 ${item.pop}%`);
            if (item.wind != null) condParts.push(`最大風速 ${item.wind}m/s`);
            if (item.maxWave != null) condParts.push(`最大波高 ${item.maxWave}m`);
            if (item.waterTempAvg != null) condParts.push(`平均水温 ${item.waterTempAvg}°C`);

            let snsHtml = "周辺10km圏内に直近SNS釣果報告なし（明日の天候条件により選出）";
            if (item.nearbyPosts.length > 0) {
                const within14d = item.nearbyPosts.filter(p => p.ageDays <= 14);
                const list = (within14d.length > 0 ? within14d : item.nearbyPosts).slice(0, 3);
                snsHtml = list.map(p => {
                    const distStr = p.distanceKm < 0.1 ? "0.1km未満" : `約${p.distanceKm.toFixed(1)}km`;
                    const fishStr = p.fishes.length > 0 ? p.fishes.join("・") : "釣果あり";
                    const placeStr = p.areaName || "周辺";
                    const srcLabel = formatCatchSourceLabel(p);
                    const srcHtml = p.url
                        ? `<a href="${escapeHtml(p.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(srcLabel)}↗</a>`
                        : escapeHtml(srcLabel);
                    return `${escapeHtml(p.dateIso)} ${escapeHtml(fishStr)}（${escapeHtml(placeStr)}・${escapeHtml(distStr)}・${srcHtml}）`;
                }).join(" ／ ");
            }

            const areaHtmlFile = String(item.areaMdFile || "").replace(/\.md$/i, ".html");
            const detailLinkHtml = dataCatalog && dataCatalog.htmlFileSet.has(areaHtmlFile)
                ? `<a href="/ai-data/${encodeURIComponent(areaHtmlFile)}" class="basis-action-pill">${escapeHtml(item.areaName || item.prefName)}のスポット詳細一覧</a>`
                : "";

            parts.push(
                `<div class="basis-spot-card">` +
                `<h3 class="basis-spot-title">${idx + 1}. ${escapeHtml(item.name)} <span class="basis-spot-loc">（${escapeHtml(locText)}）</span></h3>` +
                `<ul class="basis-spot-meta">` +
                `<li><strong>スコア:</strong> ${item.score}点（基礎 ${item.baseScore}点 × 降水-${item.popPenaltyPct}% × 風速-${item.windPenaltyPct}%）</li>` +
                `<li><strong>明日の天気根拠:</strong> ${escapeHtml(condParts.join(" / "))}</li>` +
                (item.timeSlots.length > 0 ? `<li><strong>時間帯別予報:</strong> ${escapeHtml(item.timeSlots.join(" ｜ "))}</li>` : "") +
                `<li><strong>周辺10kmの直近SNS釣果:</strong> ${snsHtml}</li>` +
                `</ul>` +
                `<div class="basis-spot-actions">` +
                `<a href="${escapeHtml(item.url)}" class="basis-action-pill">地図でポイントを見る</a>` +
                detailLinkHtml +
                `</div>` +
                `</div>`
            );
        });
        parts.push("</div>");
    }

    // 各県の軽量HTMLデータページへの通常リンク一覧
    parts.push('<div class="basis-links-card">');
    parts.push('<h3>各県の釣り場詳細・最新SNS釣果データ一覧（テキストHTML版）</h3>');
    parts.push('<ul class="basis-links-list">');

    const tomorrowHtmlName = `${REGION_CODE}_tomorrow.html`;
    if (dataCatalog && dataCatalog.htmlFileSet.has(tomorrowHtmlName)) {
        parts.push(
            `<li><a href="/ai-data/${encodeURIComponent(tomorrowHtmlName)}"><strong>明日（${escapeHtml(tomorrowInfo.label)}）の${escapeHtml(SHORT_REGION_NAME)}おすすめ釣り場・全県詳細根拠</strong></a></li>`
        );
    }

    if (dataCatalog && dataCatalog.groups.length > 0) {
        const orderedGroups = currentPrefCode
            ? [
                ...dataCatalog.groups.filter(g => g.prefCode === currentPrefCode),
                ...dataCatalog.groups.filter(g => g.prefCode !== currentPrefCode)
              ]
            : dataCatalog.groups;

        for (const g of orderedGroups) {
            const links = [];
            if (g.main) links.push(`<a href="${escapeHtml(g.main.htmlUrl)}">スポット一覧</a>`);
            if (g.catchFile) links.push(`<a href="${escapeHtml(g.catchFile.htmlUrl)}">最新SNS釣果</a>`);
            if (g.fishFile) links.push(`<a href="${escapeHtml(g.fishFile.htmlUrl)}">魚種逆引き</a>`);
            if (links.length > 0) {
                parts.push(`<li><strong>${escapeHtml(g.prefName)}:</strong> ${links.join(" / ")}</li>`);
            }
        }
    }

    if (dataCatalog && dataCatalog.htmlFileSet.has("index.html")) {
        parts.push(`<li><a href="/ai-data/index.html">関東全域の釣り場・釣果データ目次を見る</a></li>`);
    }

    parts.push("</ul></div>");
    return parts.join("\n");
}

// ==========================================
// 毎日のおすすめスポット速報（data/daily_rec/YYYY-MM-DD.json）
// 静的HTML・キャッシュJSON・AI用MD・JSON-LD生成
// ==========================================
function diffIsoDaysStr(isoA, isoB) {
    const ma = String(isoA || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const mb = String(isoB || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!ma || !mb) return NaN;
    const ta = Date.UTC(Number(ma[1]), Number(ma[2]) - 1, Number(ma[3]));
    const tb = Date.UTC(Number(mb[1]), Number(mb[2]) - 1, Number(mb[3]));
    return Math.round((ta - tb) / 86400000);
}

function formatShortDateJaStr(isoDate, withWeek = false) {
    const m = String(isoDate || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return "";
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (!withWeek) return `${month}/${day}`;
    const dt = new Date(Date.UTC(Number(m[1]), month - 1, day));
    return `${month}/${day}（${WEEK_JA[dt.getUTCDay()]}）`;
}

function formatRelativeDateBadge(isoDate, todayIso) {
    const diff = diffIsoDaysStr(todayIso, isoDate);
    if (diff === 0) return `本日 ${formatShortDateJaStr(isoDate, false)}`;
    if (diff === 1) return `昨日 ${formatShortDateJaStr(isoDate, false)}`;
    return formatShortDateJaStr(isoDate, false);
}

function formatNumCleanStr(val, decimals) {
    const n = Number(val);
    if (!Number.isFinite(n)) return "";
    if (decimals === 0) return String(Math.round(n));
    return n.toFixed(decimals).replace(/\.?0+$/, "");
}

function wmoToDailyRecWeatherInfo(code) {
    const c = Number(code);
    if (!Number.isFinite(c)) return { icon: "☀️", label: "晴れ" };
    if (c === 0) return { icon: "☀️", label: "快晴" };
    if (c === 1) return { icon: "🌤️", label: "晴れ" };
    if (c === 2) return { icon: "⛅", label: "薄曇り" };
    if (c === 3) return { icon: "☁️", label: "曇り" };
    if (c === 45 || c === 48) return { icon: "🌫️", label: "霧" };
    if ((c >= 51 && c <= 67) || (c >= 80 && c <= 82)) return { icon: "☔", label: "雨" };
    if ((c >= 71 && c <= 77) || (c >= 85 && c <= 86)) return { icon: "⛄", label: "雪" };
    if (c >= 95) return { icon: "⛈️", label: "雷雨" };
    return { icon: "⛅", label: "くもり" };
}

function extractDailyRecWeatherOverview(rec) {
    const w = (rec && rec.weather) || {};
    const hours = Array.isArray(w.representativeHours) ? w.representativeHours : [];

    let repCode = null;
    const noon = hours.find(h => h && String(h.time || "").startsWith("12:"));
    if (noon && Number.isFinite(Number(noon.weatherCode))) {
        repCode = Number(noon.weatherCode);
    } else {
        for (const h of hours) {
            if (h && Number.isFinite(Number(h.weatherCode))) {
                repCode = Number(h.weatherCode);
                break;
            }
        }
    }

    const wi = wmoToDailyRecWeatherInfo(repCode);
    const minT = Number.isFinite(Number(w.minTemperatureC)) ? formatNumCleanStr(w.minTemperatureC, 1) : "";
    const maxT = Number.isFinite(Number(w.maxTemperatureC)) ? formatNumCleanStr(w.maxTemperatureC, 1) : "";
    const tempText = (minT !== "" && maxT !== "") ? `${minT}〜${maxT}℃` : (maxT !== "" ? `${maxT}℃` : "");

    const popVal = Number.isFinite(Number(w.maxPrecipitationProbabilityPct))
        ? Math.round(Number(w.maxPrecipitationProbabilityPct))
        : null;
    const popText = popVal !== null ? `${popVal}%` : "";

    const windVal = Number.isFinite(Number(w.maxWindSpeedMs))
        ? formatNumCleanStr(w.maxWindSpeedMs, 1)
        : "";
    const windText = windVal !== "" ? `${windVal}m/s` : "";

    const hasWave = w.maxWaveHeightM !== null && w.maxWaveHeightM !== undefined && Number.isFinite(Number(w.maxWaveHeightM));
    const waveText = hasWave ? `${formatNumCleanStr(w.maxWaveHeightM, 2)}m` : "";

    return {
        icon: wi.icon,
        label: wi.label,
        tempText,
        popText,
        windText,
        waveText
    };
}

function getDailyRecSpotName(rec) {
    const sn = cleanText(rec?.spot?.name);
    if (sn) return sn;
    const raw = cleanText(rec?.title)
        .replace(/^(?:東京都|神奈川県|千葉県|茨城県栃木県|茨城県|栃木県|埼玉県群馬県|埼玉県|群馬県)[・\s]+/, "")
        .replace(/のおすすめ$/, "");
    return raw || "注目釣り場";
}

function buildDailyRecSpotHref(rec) {
    const prefCode = cleanText(rec?.prefCode).toUpperCase();
    const canonicalPref = PREF_NAME_FALLBACK_MAP[prefCode] || "";
    const areaName = cleanText(rec?.areaName);
    const spotName = getDailyRecSpotName(rec);

    if (canonicalPref && areaName && spotName) {
        return "/?region=" + encodeURIComponent(REGION_NAME) +
            "&pref=" + encodeURIComponent(canonicalPref) +
            "&area=" + encodeURIComponent(areaName) +
            "&spot=" + encodeURIComponent(spotName);
    }

    const rawUrl = cleanText(rec?.spot?.url);
    if (rawUrl) {
        try {
            const u = new URL(rawUrl, SITE_URL);
            return "/" + u.search;
        } catch (err) {
            return rawUrl;
        }
    }
    return "/";
}

function buildDailyRecGsiHeroMosaicHtml(lat, lng, spotName) {
    const nLat = Number(lat);
    const nLng = Number(lng);
    if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) return "";

    const z = 15;
    const n = Math.pow(2, z);
    const xFloat = ((nLng + 180) / 360) * n;
    const latRad = (nLat * Math.PI) / 180;
    const yFloat = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
    const cx = Math.floor(xFloat);
    const cy = Math.floor(yFloat);
    const fx = xFloat - cx;
    const fy = yFloat - cy;

    const rowStart = fy < 0.5 ? cy - 1 : cy;
    const offsetX = Math.round((1 + fx) * 256);
    const offsetY = Math.round(((cy - rowStart) + fy) * 256);

    const imgs = [];
    for (let r = 0; r < 2; r++) {
        for (let c = 0; c < 3; c++) {
            const tx = cx - 1 + c;
            const ty = rowStart + r;
            const src = `https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/${z}/${tx}/${ty}.jpg`;
            const fb = `https://cyberjapandata.gsi.go.jp/xyz/ort/${z}/${tx}/${ty}.jpg`;
            const altAttr = (r === (cy - rowStart) && c === 1) ? escapeHtml(`${spotName}の航空写真`) : "";
            imgs.push(
                `<img class="daily-rec-hero-tile" src="${escapeHtml(src)}" alt="${altAttr}" width="256" height="256" loading="eager" decoding="async" onerror="this.onerror=null;this.src='${escapeHtml(fb)}';">`
            );
        }
    }

    return `<div class="daily-rec-hero-mosaic" style="transform:translate(-${offsetX}px,-${offsetY}px);">${imgs.join("")}</div>`;
}

function loadDailyRecItems(todayInfo) {
    if (!fs.existsSync(DAILY_REC_DIR)) {
        return { items: [], hasHot: false, latestTargetDate: "" };
    }

    const nowMs = Date.now();
    const files = fs.readdirSync(DAILY_REC_DIR)
        .filter(name => /^\d{4}-\d{2}-\d{2}\.json$/.test(name))
        .sort((a, b) => (a < b ? 1 : -1));

    const collected = [];
    const seenIds = new Set();

    for (const fileName of files) {
        const filePath = path.join(DAILY_REC_DIR, fileName);
        const payload = readJsonOptional(filePath, `注目釣り場JSON (${fileName})`);
        if (!payload || typeof payload !== "object") continue;

        const fallbackDate = fileName.replace(/\.json$/, "");
        const targetDate = cleanText(payload.targetDate) || fallbackDate;

        // 有効期限チェック（expiresAt超過 または 7日超過は除外）
        if (payload.expiresAt) {
            const expMs = Date.parse(payload.expiresAt);
            if (Number.isFinite(expMs) && nowMs > expMs) continue;
        }
        const ageDays = diffIsoDaysStr(todayInfo.iso, targetDate);
        if (Number.isFinite(ageDays) && ageDays > DAILY_REC_LOOKBACK_DAYS) continue;

        const recs = Array.isArray(payload.recommendations) ? payload.recommendations : [];
        recs.forEach((rec, idx) => {
            if (!rec || typeof rec !== "object") return;
            const prefCode = cleanText(rec.prefCode).toUpperCase();
            const itemId = cleanText(rec.id) || `${targetDate}_${prefCode || "X"}_${idx}`;
            if (seenIds.has(itemId)) return;
            seenIds.add(itemId);

            const spotName = getDailyRecSpotName(rec);
            const title = `${spotName}のおすすめ`;
            const areaId = cleanText(rec.areaId).toUpperCase();
            const areaName = cleanText(rec.areaName);
            const href = buildDailyRecSpotHref(rec);
            const weatherOverview = extractDailyRecWeatherOverview(rec);

            const rawPosts = Array.isArray(rec.snsCatch?.posts) ? rec.snsCatch.posts : [];
            const compactPosts = rawPosts
                .filter(p => p && typeof p === "object" && cleanText(p.url))
                .map(p => ({
                    date: cleanText(p.date),
                    areaName: cleanText(p.areaName || p.area_name || p.place),
                    source: cleanText(p.source) || "SNS",
                    url: cleanText(p.url),
                    distanceKm: Number.isFinite(Number(p.distanceKm)) ? Number(p.distanceKm) : null,
                    fish: Array.isArray(p.fish) ? p.fish.map(cleanText).filter(Boolean) : (cleanText(p.fish) ? [cleanText(p.fish)] : [])
                }));

            collected.push({
                id: itemId,
                targetDate,
                generatedAt: cleanText(payload.generatedAt),
                expiresAt: cleanText(payload.expiresAt),
                prefCode,
                areaId,
                areaName,
                title,
                spotName,
                spot: {
                    name: spotName,
                    id: cleanText(rec.spot?.id),
                    lat: Number.isFinite(Number(rec.spot?.lat)) ? Number(rec.spot.lat) : null,
                    lng: Number.isFinite(Number(rec.spot?.lng)) ? Number(rec.spot.lng) : null
                },
                snsCatch: compactPosts.length > 0
                    ? {
                        latestDate: cleanText(rec.snsCatch?.latestDate),
                        nearestPostDistanceKm: Number.isFinite(Number(rec.snsCatch?.nearestPostDistanceKm)) ? Number(rec.snsCatch.nearestPostDistanceKm) : null,
                        uniquePostCount14d: Number.isFinite(Number(rec.snsCatch?.uniquePostCount14d)) ? Number(rec.snsCatch.uniquePostCount14d) : compactPosts.length,
                        posts: compactPosts
                    }
                    : null,
                weatherOverview,
                description: cleanText(rec.description),
                href,
                fullUrl: SITE_URL + href,
                _orderInDay: idx
            });
        });
    }

    collected.sort((a, b) => {
        if (a.targetDate !== b.targetDate) {
            return a.targetDate < b.targetDate ? 1 : -1;
        }
        return a._orderInDay - b._orderInDay;
    });

    const hasHot = collected.some(item => {
        const diff = diffIsoDaysStr(todayInfo.iso, item.targetDate);
        return Number.isFinite(diff) && diff >= 0 && diff <= DAILY_REC_HOT_MAX_AGE_DAYS;
    });

    const latestTargetDate = collected.length > 0 ? collected[0].targetDate : "";
    return { items: collected, hasHot, latestTargetDate };
}

function buildDailyRecRegionHtml(items, todayIso) {
    if (!Array.isArray(items) || items.length === 0) return "";
    const lead = items[0];
    const w = lead.weatherOverview;
    const mosaicHtml = buildDailyRecGsiHeroMosaicHtml(lead.spot.lat, lead.spot.lng, lead.spotName);

    const metaItems = [];
    metaItems.push(`<span class="daily-rec-news-meta-item">${escapeHtml(`${w.icon} ${w.label}`)}</span>`);
    if (w.tempText) metaItems.push(`<span class="daily-rec-news-meta-item">気温 ${escapeHtml(w.tempText)}</span>`);
    if (w.popText) metaItems.push(`<span class="daily-rec-news-meta-item">降水 ${escapeHtml(w.popText)}</span>`);
    if (w.windText) metaItems.push(`<span class="daily-rec-news-meta-item">風 ${escapeHtml(w.windText)}</span>`);
    if (w.waveText) metaItems.push(`<span class="daily-rec-news-meta-item">波 ${escapeHtml(w.waveText)}</span>`);

    const heroHtml = mosaicHtml
        ? `<div class="daily-rec-news-hero">` +
            mosaicHtml +
            `<span class="daily-rec-hero-badge">${escapeHtml(formatRelativeDateBadge(lead.targetDate, todayIso))}</span>` +
            `<span class="daily-rec-hero-caption">${escapeHtml(lead.spotName)}${lead.areaName ? `（${escapeHtml(lead.areaName)}）` : ""}</span>` +
            `<span class="daily-rec-hero-attr">Leaflet | © 国土地理院</span>` +
          `</div>`
        : "";

    const moreBarHtml = items.length > 1
        ? `<button type="button" class="daily-rec-more-bar" data-daily-rec-action="open-list">直近1週間の注目釣り場一覧（全${items.length}件）を見る ›</button>`
        : "";

    return `<div class="daily-rec-box" data-ssg-daily-rec="REGION" data-latest-date="${escapeHtml(lead.targetDate)}">` +
        `<div class="daily-rec-bar" role="button" tabindex="0" id="dailyRecToggleBtn" aria-expanded="true" aria-controls="dailyRecBody">` +
            `<div class="daily-rec-bar-left">` +
                `<h2 class="daily-rec-heading">今週の注目釣り場</h2>` +
                `<span class="daily-rec-fresh-tag">${escapeHtml(formatShortDateJaStr(lead.targetDate, false))}更新</span>` +
            `</div>` +
        `</div>` +
        `<div class="daily-rec-body" id="dailyRecBody">` +
            `<a href="${escapeHtml(lead.href)}" class="daily-rec-newspaper-link">` +
                heroHtml +
                `<article class="daily-rec-news-body">` +
                    `<h3 class="daily-rec-news-headline">${escapeHtml(lead.title)}</h3>` +
                    `<div class="daily-rec-news-meta">${metaItems.join("")}</div>` +
                    `<p class="daily-rec-news-article">${escapeHtml(lead.description || "最新の天気・釣果状況をもとにピックアップしたスポットです。")}</p>` +
                    `<div class="daily-rec-news-foot">${escapeHtml(lead.spotName)}の地図・予報・潮見表へ ›</div>` +
                `</article>` +
            `</a>` +
            moreBarHtml +
        `</div>` +
    `</div>`;
}

function buildDailyRecPrefHtml(prefCode, matchedItems) {
    if (!Array.isArray(matchedItems) || matchedItems.length === 0) return "";
    const rowsHtml = matchedItems.map(item =>
        `<a href="${escapeHtml(item.href)}" class="daily-rec-text-item" data-daily-rec-id="${escapeHtml(item.id)}">` +
            `<span class="daily-rec-text-date">${escapeHtml(formatShortDateJaStr(item.targetDate, false))}</span>` +
            `<span class="daily-rec-text-title">${escapeHtml(item.title)}</span>` +
            `<span class="daily-rec-text-arrow" aria-hidden="true">›</span>` +
        `</a>`
    ).join("");

    return `<div class="daily-rec-box" data-ssg-daily-rec="PREF" data-pref-code="${escapeHtml(prefCode)}">` +
        `<div class="daily-rec-bar" role="button" tabindex="0" id="dailyRecToggleBtn" aria-expanded="true" aria-controls="dailyRecBody">` +
            `<div class="daily-rec-bar-left">` +
                `<h2 class="daily-rec-heading">今週の注目釣り場</h2>` +
                `<span class="daily-rec-fresh-tag">${matchedItems.length}件</span>` +
            `</div>` +
        `</div>` +
        `<div class="daily-rec-body" id="dailyRecBody">` +
            `<div class="daily-rec-text-list">${rowsHtml}</div>` +
        `</div>` +
    `</div>`;
}

function buildDailyRecAreaHtml(areaKey, lead, todayIso) {
    if (!lead) return "";
    const w = lead.weatherOverview;
    const weatherParts = [`${w.icon} ${w.label}`];
    if (w.tempText) weatherParts.push(w.tempText);
    if (w.windText) weatherParts.push(`風${w.windText}`);

    return `<div class="daily-rec-box" data-ssg-daily-rec="AREA" data-area-id="${escapeHtml(areaKey)}">` +
        `<div class="daily-rec-bar" role="button" tabindex="0" id="dailyRecToggleBtn" aria-expanded="true" aria-controls="dailyRecBody">` +
            `<div class="daily-rec-bar-left">` +
                `<h2 class="daily-rec-heading">このエリアの注目釣り場</h2>` +
                `<span class="daily-rec-fresh-tag">${escapeHtml(formatShortDateJaStr(lead.targetDate, false))}</span>` +
            `</div>` +
        `</div>` +
        `<div class="daily-rec-body" id="dailyRecBody">` +
            `<a href="${escapeHtml(lead.href)}" class="daily-rec-front-card" data-daily-rec-id="${escapeHtml(lead.id)}">` +
                `<div class="daily-rec-front-meta">` +
                    `<span class="daily-rec-date-pill">${escapeHtml(formatRelativeDateBadge(lead.targetDate, todayIso))}</span>` +
                    `<span class="daily-rec-weather-inline">${escapeHtml(weatherParts.join(" / "))}</span>` +
                `</div>` +
                `<h3 class="daily-rec-front-title">${escapeHtml(lead.title)}</h3>` +
                `<p class="daily-rec-front-desc">${escapeHtml(lead.description)}</p>` +
                `<div class="daily-rec-front-cta">概要と釣り場詳細を見る ›</div>` +
            `</a>` +
        `</div>` +
    `</div>`;
}

function buildDailyRecJsonLdScript(items, todayIso) {
    if (!Array.isArray(items) || items.length === 0) return "";
    const topItems = items.slice(0, 10);
    const ldObj = {
        "@context": "https://schema.org",
        "@type": "ItemList",
        "@id": `${SITE_URL}/#daily-recommendations`,
        "name": `${SHORT_REGION_NAME}の今週の注目釣り場ピックアップ`,
        "dateModified": items[0].generatedAt || `${todayIso}T08:00:00+09:00`,
        "numberOfItems": topItems.length,
        "itemListElement": topItems.map((it, idx) => ({
            "@type": "ListItem",
            "position": idx + 1,
            "name": it.title,
            "url": it.fullUrl,
            "description": it.description
        }))
    };
    const safeJson = JSON.stringify(ldObj).replace(/</g, "\\u003c");
    return `<script type="application/ld+json" id="daily-rec-json-ld">${safeJson}</script>`;
}

function buildDailyRecMarkdown(todayInfo, items) {
    const lines = [];
    const latestDate = items.length > 0 ? items[0].targetDate : todayInfo.iso;
    lines.push("---");
    lines.push(`title: "${SHORT_REGION_NAME}の今週の注目釣り場ピックアップ（直近1週間・天気とSNS釣果速報）"`);
    lines.push(`pref_code: "${REGION_CODE}"`);
    lines.push(`pref_name: "${SHORT_REGION_NAME}全域"`);
    lines.push(`latest_target_date: "${latestDate}"`);
    lines.push(`item_count: ${items.length}`);
    lines.push(`last_updated: "${todayInfo.iso}"`);
    lines.push('timezone: "Asia/Tokyo"');
    lines.push('source: "釣り行こNAVI"');
    lines.push("---");
    lines.push("");
    lines.push(`# ${SHORT_REGION_NAME}の今週の注目釣り場ピックアップ（直近1週間）`);
    lines.push("");
    lines.push("> 本ファイルは、釣り行こNAVIで毎日更新している注目釣り場速報（有効期限1週間・当日の天候と周辺10km圏内の直近SNS釣果をもとに選定）をまとめたものです。");
    lines.push("> 釣果や天候は変動するため、釣行前に必ず現地の最新規制・気象・波予報をご確認ください。");
    lines.push("");

    if (items.length === 0) {
        lines.push("現在、有効期限内（直近1週間以内）の注目釣り場ピックアップはありません。");
        lines.push("");
    } else {
        let prevDate = null;
        for (const it of items) {
            if (it.targetDate !== prevDate) {
                lines.push(`## ${it.targetDate} の注目釣り場`);
                lines.push("");
                prevDate = it.targetDate;
            }
            const w = it.weatherOverview;
            const wParts = [`${w.icon} ${w.label}`];
            if (w.tempText) wParts.push(`気温 ${w.tempText}`);
            if (w.popText) wParts.push(`最大降水確率 ${w.popText}`);
            if (w.windText) wParts.push(`最大風速 ${w.windText}`);
            if (w.waveText) wParts.push(`最大波高 ${w.waveText}`);

            lines.push(`### ${it.title}${it.areaName ? `（${it.areaName}）` : ""}`);
            lines.push("");
            if (it.description) {
                lines.push(it.description);
                lines.push("");
            }
            lines.push(`- **対象日**: ${it.targetDate}`);
            lines.push(`- **天気概要**: ${wParts.join(" / ")}`);
            if (it.snsCatch && Array.isArray(it.snsCatch.posts) && it.snsCatch.posts.length > 0) {
                const postNotes = it.snsCatch.posts.slice(0, 5).map(p => {
                    const fishStr = Array.isArray(p.fish) && p.fish.length > 0 ? p.fish.join("・") : "釣果あり";
                    const distStr = p.distanceKm != null ? `約${formatNumCleanStr(p.distanceKm, 1)}km` : "";
                    const placeStr = p.areaName || "周辺";
                    const metaStr = [placeStr, distStr].filter(Boolean).join("・");
                    return `${p.date} ${fishStr}（${metaStr} / [${p.source}](${p.url})）`;
                });
                lines.push(`- **参考SNS釣果**: ${postNotes.join("； ")}`);
            }
            lines.push(`- **スポット詳細・地図**: [${it.spotName}の地図・予報・潮見表を見る](${it.fullUrl})`);
            lines.push("");
        }
    }

    lines.push("---");
    lines.push("");
    lines.push("関連データ: [AI向け全データ目次（llms.txt）](../llms.txt) / [明日のオススメ根拠](" + `${REGION_CODE}_tomorrow.md` + ") / [釣り行こNAVIトップ](" + `${SITE_URL}/` + ")");
    lines.push("");
    return lines.join("\n");
}

function buildDailyRecCachePayload(todayInfo, dailyRecState) {
    const items = dailyRecState.items || [];
    const regionHtml = buildDailyRecRegionHtml(items, todayInfo.iso);

    const byPref = new Map();
    const byAreaId = new Map();
    const byAreaName = new Map();

    for (const item of items) {
        if (item.prefCode) {
            if (!byPref.has(item.prefCode)) byPref.set(item.prefCode, []);
            byPref.get(item.prefCode).push(item);
        }
        if (item.areaId && !byAreaId.has(item.areaId)) {
            byAreaId.set(item.areaId, item);
        }
        if (item.areaName) {
            const prefAreaKey = item.prefCode ? `${item.prefCode}::${item.areaName}` : item.areaName;
            if (!byAreaName.has(prefAreaKey)) byAreaName.set(prefAreaKey, item);
            if (!byAreaName.has(item.areaName)) byAreaName.set(item.areaName, item);
        }
    }

    const prefs = {};
    for (const [prefCode, list] of byPref.entries()) {
        prefs[prefCode] = {
            prefCode,
            count: list.length,
            latestDate: list[0].targetDate,
            html: buildDailyRecPrefHtml(prefCode, list)
        };
    }

    const areas = {};
    for (const [areaId, lead] of byAreaId.entries()) {
        areas[areaId] = {
            areaId,
            areaName: lead.areaName,
            targetDate: lead.targetDate,
            itemId: lead.id,
            html: buildDailyRecAreaHtml(areaId, lead, todayInfo.iso)
        };
    }

    const areasByName = {};
    for (const [nameKey, lead] of byAreaName.entries()) {
        const keyId = lead.areaId || nameKey;
        areasByName[nameKey] = {
            areaId: lead.areaId,
            areaName: lead.areaName,
            targetDate: lead.targetDate,
            itemId: lead.id,
            html: areas[keyId]?.html || buildDailyRecAreaHtml(keyId, lead, todayInfo.iso)
        };
    }

    return {
        regionCode: REGION_CODE,
        generatedDate: todayInfo.iso,
        latestTargetDate: dailyRecState.latestTargetDate,
        hasHot: dailyRecState.hasHot,
        totalCount: items.length,
        regionHtml,
        prefs,
        areas,
        areasByName,
        items
    };
}

// llms.txt 内の *_daily_rec.md を専用セクションへ綺麗に整列（generate_pref_md.js を改変せず安全同期）
function patchLlmsTxtForDailyRec() {
    if (!fs.existsSync(LLMS_TXT_PATH) || !fs.existsSync(DAILY_REC_MD_PATH)) {
        return false;
    }

    const mdContent = fs.readFileSync(DAILY_REC_MD_PATH, "utf8");
    const { meta } = parseMdFrontmatter(mdContent);
    const title = cleanText(meta.title) || `${SHORT_REGION_NAME}の今週の注目釣り場ピックアップ`;
    const latestDate = cleanText(meta.latest_target_date);
    const count = cleanText(meta.item_count);
    const updated = cleanText(meta.last_updated);

    const details = [];
    if (latestDate) details.push(`最新対象日 ${latestDate}`);
    if (count !== "") details.push(`全${count}件`);
    if (updated) details.push(`更新 ${updated}`);
    const suffix = details.length > 0 ? `（${details.join(" / ")}）` : "";

    const fileName = `${REGION_CODE}_daily_rec.md`;
    const fileUrl = `${SITE_URL}/ai-data/${encodeURIComponent(fileName)}`;
    const sectionHeader = "## 今週の注目釣り場ピックアップ（直近1週間・天気とSNS釣果速報）";
    const sectionLine = `- [${title}](${fileUrl}): 直近1週間以内の注目釣り場速報・天気概要・参考SNS釣果をまとめた最新ピックアップ${suffix}`;
    const targetBlock = `${sectionHeader}\n\n${sectionLine}\n\n`;

    let llms = fs.readFileSync(LLMS_TXT_PATH, "utf8");
    const orig = llms;

    // 1. 既存の専用セクションがあれば一旦除去
    llms = llms.replace(
        new RegExp(`## 今週の注目釣り場ピックアップ[^\\n]*\\n\\n[\\s\\S]*?(?=\\n## |$)`, "g"),
        ""
    );

    // 2. generate_pref_md.js が "## KANTO (KANTO)" 等の仮グループへ入れた行・空グループを除去
    const escFile = fileName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    llms = llms.replace(new RegExp(`^- \\[[^\\]]*\\]\\([^)]*${escFile}[^)]*\\).*\\r?\\n?`, "gm"), "");
    llms = llms.replace(new RegExp(`## [^\\n]*\\(${REGION_CODE}\\)\\r?\\n\\r?\\n(?=## |$)`, "g"), "");

    // 3. 「明日のオススメ釣り場ランキング」セクションの直後に挿入（無ければ最初の県セクションの前）
    const tomorrowSecRe = /(## 明日のオススメ釣り場ランキング[^\n]*\n\n(?:[-*][^\n]*\n)+\n?)/;
    if (tomorrowSecRe.test(llms)) {
        llms = llms.replace(tomorrowSecRe, `$1${targetBlock}`);
    } else {
        const firstPrefRe = /(\n## [^\n]+\([A-Z]+\)\n)/;
        if (firstPrefRe.test(llms)) {
            llms = llms.replace(firstPrefRe, `\n${targetBlock}$1`);
        } else {
            llms = llms.trimEnd() + "\n\n" + targetBlock;
        }
    }

    llms = llms.replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
    if (llms !== orig) {
        fs.writeFileSync(LLMS_TXT_PATH, llms, "utf8");
        return true;
    }
    return false;
}

// ==========================================
// 原本 template/index.txt から静的HTMLをビルド
// ==========================================
function buildHtmlFromTemplate(templatePath, regionTitle, regionHtml, basisTitle, basisHtml, dailyRecOpts = {}) {
    if (!fs.existsSync(templatePath)) {
        throw new Error(`原本テンプレートが見つかりません: ${templatePath}`);
    }
    let html = fs.readFileSync(templatePath, "utf8");

    const titlePattern = /<!--\s*\{\{RANKING_TITLE\}\}\s*-->[\s\S]*?<!--\s*\{\{\/RANKING_TITLE\}\}\s*-->/;
    const bodyPattern = /<!--\s*\{\{RANKING_HTML\}\}\s*-->[\s\S]*?<!--\s*\{\{\/RANKING_HTML\}\}\s*-->/;
    const basisTitlePattern = /<!--\s*\{\{RANKING_BASIS_TITLE\}\}\s*-->[\s\S]*?<!--\s*\{\{\/RANKING_BASIS_TITLE\}\}\s*-->/;
    const basisBodyPattern = /<!--\s*\{\{RANKING_BASIS_HTML\}\}\s*-->[\s\S]*?<!--\s*\{\{\/RANKING_BASIS_HTML\}\}\s*-->/;
    const dailyRecJsonLdPattern = /<!--\s*\{\{DAILY_REC_JSON_LD\}\}\s*-->[\s\S]*?<!--\s*\{\{\/DAILY_REC_JSON_LD\}\}\s*-->/;
    const dailyRecHotPattern = /<!--\s*\{\{DAILY_REC_HOT_CLASS\}\}\s*-->[\s\S]*?<!--\s*\{\{\/DAILY_REC_HOT_CLASS\}\}\s*-->/;
    const dailyRecStylePattern = /<!--\s*\{\{DAILY_REC_SECTION_STYLE\}\}\s*-->[\s\S]*?<!--\s*\{\{\/DAILY_REC_SECTION_STYLE\}\}\s*-->/;
    const dailyRecHtmlPattern = /<!--\s*\{\{DAILY_REC_HTML\}\}\s*-->[\s\S]*?<!--\s*\{\{\/DAILY_REC_HTML\}\}\s*-->/;

    if (!titlePattern.test(html)) {
        throw new Error("原本テンプレート内に <!-- {{RANKING_TITLE}} --> プレースホルダーが見つかりません。");
    }
    if (!bodyPattern.test(html)) {
        throw new Error("原本テンプレート内に <!-- {{RANKING_HTML}} --> プレースホルダーが見つかりません。");
    }

    const safeTitle = regionTitle ? escapeHtml(regionTitle) : "明日釣りに行くんだけど良い場所ある？";
    const safeBody = regionHtml || "おすすめスポットを分析中...";

    html = html.replace(titlePattern, () => safeTitle);
    html = html.replace(bodyPattern, () => safeBody);

    if (basisTitlePattern.test(html)) {
        html = html.replace(basisTitlePattern, () => escapeHtml(basisTitle || "明日のオススメ釣り場 選出根拠・データ一覧"));
    }
    if (basisBodyPattern.test(html)) {
        html = html.replace(basisBodyPattern, () => basisHtml || "");
    }

    const dailyHtml = dailyRecOpts.regionHtml || "";
    const dailyHasItems = Boolean(dailyHtml);
    const dailyHotClass = dailyRecOpts.hasHot ? " has-hot" : "";
    const dailySectionStyle = dailyHasItems ? "" : ' style="display: none;"';
    const dailyJsonLd = dailyRecOpts.jsonLdScript || "";

    if (dailyRecJsonLdPattern.test(html)) {
        html = html.replace(dailyRecJsonLdPattern, () => dailyJsonLd);
    }
    if (dailyRecHotPattern.test(html)) {
        html = html.replace(dailyRecHotPattern, () => dailyHotClass);
    }
    if (dailyRecStylePattern.test(html)) {
        html = html.replace(dailyRecStylePattern, () => dailySectionStyle);
    }
    if (dailyRecHtmlPattern.test(html)) {
        html = html.replace(dailyRecHtmlPattern, () => dailyHtml);
    }

    return html;
}

// ==========================================
// メイン実行
// ==========================================
try {
    if (PATCH_LLMS_ONLY) {
        const patched = patchLlmsTxtForDailyRec();
        console.log(`[LLMS] daily_rec セクション整列: ${patched ? "更新しました" : "変更なし"}`);
        process.exit(0);
    }

    const todayInfo = getJstParts(0);
    const tomorrowInfo = getJstParts(1);

    const prefCodes = discoverPrefCodes();
    if (prefCodes.length === 0) {
        throw new Error(`*_location_v2.json / *_location.json が見つかりません: ${REGION_DIR}`);
    }

    const rawSnsCatchData = readJsonOptional(CATCH_JSON_PATH, "統合SNS釣果JSON") || [];
    const snsCatchData = fixKnownCatchCoordinateAnomalies(rawSnsCatchData);
    const youtubeCatchData = readJsonOptional(YOUTUBE_CATCH_JSON_PATH, "YouTube釣果JSON") || [];
    const rawBlogCatchData = readJsonOptional(BLOG_CATCH_JSON_PATH, "釣具店ブログ釣果JSON") || [];
    const blogCatchData = fixKnownCatchCoordinateAnomalies(rawBlogCatchData);

    // ランキング算出用：SNS(X/Meta) ＋ YouTube(直近14日以内・coastal_boat含む) ＋ 釣具店ブログ(直近14日以内) をフラット合算
    const recentYoutubeForRanking = youtubeCatchData.filter(rec => {
        if (!rec || typeof rec !== "object") return false;
        const parsed = parseCatchDateUtcMs(rec.date);
        if (!parsed) return false;
        const ageDays = Math.floor((todayInfo.utcMs - parsed.utcMs) / 86400000);
        return ageDays >= 0 && ageDays <= SPOT_SNS_CATCH_MAX_DAYS;
    });
    const recentBlogForRanking = blogCatchData.filter(rec => {
        if (!rec || typeof rec !== "object") return false;
        const parsed = parseCatchDateUtcMs(rec.date);
        if (!parsed) return false;
        const ageDays = Math.floor((todayInfo.utcMs - parsed.utcMs) / 86400000);
        return ageDays >= 0 && ageDays <= SPOT_SNS_CATCH_MAX_DAYS;
    });
    const combinedCatchForRanking = [...snsCatchData, ...recentYoutubeForRanking, ...recentBlogForRanking];
    const combinedSpotSnsAndBlog = [...snsCatchData, ...blogCatchData];
    const habitatCtx = loadFishHabitatContext();

    const prefDataList = [];
    const allRegionSpots = [];
    for (const prefCode of prefCodes) {
        const prefData = loadPrefDataWithWeather(prefCode, todayInfo.utcMs);
        if (!prefData) continue;
        prefDataList.push(prefData);
        allRegionSpots.push(...prefData.spots);
    }
    const spotMatchIndex = buildRegionSpotMatchIndex(prefDataList);

    // 1. 関東全域ランキング算出（最大5件・SNS＋YouTube＋ブログ フラット合算）
    const regionStats = {};
    const regionItems = buildRankingForSpots(allRegionSpots, combinedCatchForRanking, todayInfo.utcMs, tomorrowInfo.iso, 5, regionStats, habitatCtx, spotMatchIndex);
    const regionTitle = `明日（${tomorrowInfo.label}）${SHORT_REGION_NAME}で釣りに行くんだけど良い場所ある？`;
    const regionHtml = renderRankingListHtml(regionItems, "REGION", tomorrowInfo.iso);

    // 2. 各県別ランキング算出（最大6件・SNS＋YouTube＋ブログ フラット合算）
    const prefResults = [];
    for (const prefData of prefDataList) {
        const stats = {};
        const items = buildRankingForSpots(prefData.spots, combinedCatchForRanking, todayInfo.utcMs, tomorrowInfo.iso, 6, stats, habitatCtx, spotMatchIndex);
        const title = `明日（${tomorrowInfo.label}）${prefData.prefName}で釣りに行くんだけど良い場所ある？`;
        const html = renderRankingListHtml(items, prefData.prefCode, tomorrowInfo.iso);

        prefResults.push({
            prefCode: prefData.prefCode,
            prefName: prefData.prefName,
            title,
            html,
            items,
            stats
        });
    }

    fs.mkdirSync(OUTPUT_DIR, { recursive: true });

    // 出力0: スポット画面用の県別軽量SNS＋ブログ釣果JSON（ai-data/{PREF}_spot_sns_catch.json：YouTube最新1本 yt 同梱）
    //        ＆ 県別オンデマンドYouTube動画一覧JSON（ai-data/{PREF}_spot_youtube.json）
    //        ＆ ヘッダー・ソナー用 直近30日軽量スライス（ai-data/{REGION}_youtube_recent.json / _blog_recent.json）
    const spotSnsCatchSummary = [];
    const spotYoutubeSummary = [];
    for (const prefData of prefDataList) {
        const built = buildPrefSpotSnsCatchPayload(prefData, combinedSpotSnsAndBlog, todayInfo, habitatCtx, spotMatchIndex);
        const ytBuilt = buildPrefSpotYouTubeData(prefData, youtubeCatchData, todayInfo, habitatCtx);

        built.payload.yt = ytBuilt.latestBySpot;
        const outPath = path.join(OUTPUT_DIR, `${prefData.prefCode}_spot_sns_catch.json`);
        const jsonStr = JSON.stringify(built.payload);
        fs.writeFileSync(outPath, jsonStr, "utf8");
        spotSnsCatchSummary.push({
            prefCode: prefData.prefCode,
            matchedSpotCount: built.matchedSpotCount,
            uniquePostCount: built.uniquePostCount,
            ytLatestSpots: Object.keys(ytBuilt.latestBySpot).length,
            bytes: Buffer.byteLength(jsonStr, "utf8")
        });

        const ytOutPath = path.join(OUTPUT_DIR, `${prefData.prefCode}_spot_youtube.json`);
        const ytJsonStr = JSON.stringify(ytBuilt.fullPayload);
        fs.writeFileSync(ytOutPath, ytJsonStr, "utf8");
        spotYoutubeSummary.push({
            prefCode: prefData.prefCode,
            matchedSpotCount: ytBuilt.matchedSpotCount,
            uniqueVideoCount: ytBuilt.uniqueVideoCount,
            bytes: Buffer.byteLength(ytJsonStr, "utf8")
        });
    }

    const ytRecentSlice = buildYoutubeRecentSlice(youtubeCatchData, todayInfo, YOUTUBE_RECENT_MAX_DAYS);
    const ytRecentJsonStr = JSON.stringify(ytRecentSlice);
    fs.writeFileSync(YOUTUBE_RECENT_JSON_PATH, ytRecentJsonStr, "utf8");

    const blogRecentSlice = buildBlogRecentSlice(blogCatchData, todayInfo, BLOG_RECENT_MAX_DAYS);
    const blogRecentJsonStr = JSON.stringify(blogRecentSlice);
    fs.writeFileSync(BLOG_RECENT_JSON_PATH, blogRecentJsonStr, "utf8");

    // 出力1: AI用・根拠付きランキングMD（ai-data/KANTO_tomorrow.md）
    const tomorrowMd = buildTomorrowMarkdown(todayInfo, tomorrowInfo, regionItems, prefResults);
    fs.writeFileSync(TOMORROW_MD_PATH, tomorrowMd, "utf8");

    // 出力1.5: 注目釣り場速報（data/daily_rec/YYYY-MM-DD.json）集計 → キャッシュJSON ＆ AI用MD生成
    const dailyRecState = loadDailyRecItems(todayInfo);
    const dailyRecCache = buildDailyRecCachePayload(todayInfo, dailyRecState);
    fs.writeFileSync(DAILY_REC_CACHE_PATH, JSON.stringify(dailyRecCache, null, 2), "utf8");
    const dailyRecMd = buildDailyRecMarkdown(todayInfo, dailyRecState.items);
    fs.writeFileSync(DAILY_REC_MD_PATH, dailyRecMd, "utf8");
    const dailyRecJsonLd = buildDailyRecJsonLdScript(dailyRecState.items, todayInfo.iso);

    // 出力2: ai-data/*.md 全件を超軽量静的HTML（ai-data/*.html）＋目次（ai-data/index.html）へ一括変換
    const dataCatalog = syncAiDataHtmlPages(OUTPUT_DIR, todayInfo);

    // 出力3: 静的ポップアップ用HTML（関東全域＋各県別）を生成し、ranking_cache.json へ格納
    const regionBasisTitle = `明日（${tomorrowInfo.label}）${SHORT_REGION_NAME}のおすすめ選出根拠・データ一覧`;
    const regionBasisHtml = buildBasisPopupHtml({
        scopeLabel: SHORT_REGION_NAME,
        tomorrowInfo,
        items: regionItems,
        dataCatalog,
        currentPrefCode: null
    });

    const prefsCacheMap = {};
    for (const pr of prefResults) {
        const prefBasisTitle = `明日（${tomorrowInfo.label}）${pr.prefName}のおすすめ選出根拠・データ一覧`;
        const prefBasisHtml = buildBasisPopupHtml({
            scopeLabel: pr.prefName,
            tomorrowInfo,
            items: pr.items,
            dataCatalog,
            currentPrefCode: pr.prefCode
        });

        prefsCacheMap[pr.prefCode] = {
            prefCode: pr.prefCode,
            prefName: pr.prefName,
            title: pr.title,
            html: pr.html,
            basisTitle: prefBasisTitle,
            basisHtml: prefBasisHtml,
            count: pr.items.length
        };
    }

    const cachePayload = {
        regionCode: REGION_CODE,
        generatedDate: todayInfo.iso,
        targetDate: tomorrowInfo.iso,
        targetLabel: tomorrowInfo.label,
        region: {
            title: regionTitle,
            html: regionHtml,
            basisTitle: regionBasisTitle,
            basisHtml: regionBasisHtml,
            count: regionItems.length
        },
        prefs: prefsCacheMap
    };
    fs.writeFileSync(RANKING_CACHE_PATH, JSON.stringify(cachePayload, null, 2), "utf8");

    // 出力4: 原本テンプレートから静的HTMLを生成（テスト時は index2.html、本番時は index.html）
    const builtHtml = buildHtmlFromTemplate(
        TEMPLATE_PATH,
        regionTitle,
        regionHtml,
        regionBasisTitle,
        regionBasisHtml,
        {
            regionHtml: dailyRecCache.regionHtml,
            hasHot: dailyRecCache.hasHot,
            jsonLdScript: dailyRecJsonLd
        }
    );
    fs.writeFileSync(OUTPUT_HTML_PATH, builtHtml, "utf8");

    // llms.txt が既存なら注目釣り場セクションを自動同期
    patchLlmsTxtForDailyRec();

    console.log(`明日のオススメランキング・静的ポップアップ・軽量HTMLの生成が完了しました（対象日: ${tomorrowInfo.iso}）`);
    console.log(`  対象県(${prefCodes.length}): ${prefCodes.join(", ")}`);
    console.log(`  水域辞書適用  : fish_master.json (v${habitatCtx.version}) / 水域不一致SNS除外: 延べ${regionStats.habitatFiltered}件`);
    console.log(`  関東全域集計  : 対象${regionStats.eligible} / 天気欠損${regionStats.missingWeather} / 降水100%除外${regionStats.excludedPop} / 強風除外${regionStats.excludedWind} / 候補${regionStats.candidates}`);
    console.log(`  関東全域トップ: ${regionItems.map(i => `${i.name}(${i.score}点/基礎${i.baseScore}/降水-${i.popPenaltyPct}%/風-${i.windPenaltyPct}%)`).join("、") || "なし"}`);
    for (const pr of prefResults) {
        const st = pr.stats || {};
        console.log(`  [${pr.prefCode}] ${pr.items.length}件 (対象${st.eligible ?? 0}/欠損${st.missingWeather ?? 0}/降水除外${st.excludedPop ?? 0}/風除外${st.excludedWind ?? 0}/候補${st.candidates ?? 0}): ${pr.items.map(i => `${i.name}(${i.score})`).join("、") || "なし"}`);
    }
    console.log(`  出力HTML     : ${OUTPUT_HTML_PATH}`);
    console.log(`  出力JSON     : ${RANKING_CACHE_PATH}`);
    console.log(`  スポットSNS  : ${spotSnsCatchSummary.map(s => `${s.prefCode}(${s.matchedSpotCount}箇所/${s.uniquePostCount}投稿/YT最新${s.ytLatestSpots}箇所/${(s.bytes / 1024).toFixed(1)}KB)`).join(" / ")}`);
    console.log(`  スポットYT   : ${spotYoutubeSummary.map(s => `${s.prefCode}(${s.matchedSpotCount}箇所/${s.uniqueVideoCount}本/${(s.bytes / 1024).toFixed(1)}KB)`).join(" / ")}`);
    console.log(`  直近30日YT   : ${YOUTUBE_RECENT_JSON_PATH} (${ytRecentSlice.length}動画 / ${(Buffer.byteLength(ytRecentJsonStr, "utf8") / 1024).toFixed(1)}KB)`);
    console.log(`  直近30日Blog : ${BLOG_RECENT_JSON_PATH} (${blogRecentSlice.length}投稿 / ${(Buffer.byteLength(blogRecentJsonStr, "utf8") / 1024).toFixed(1)}KB)`);
    console.log(`  出力MD       : ${TOMORROW_MD_PATH}`);
    console.log(`  注目釣り場   : 有効${dailyRecCache.totalCount}件 / HOT=${dailyRecCache.hasHot ? "ON" : "OFF"} / 最新=${dailyRecCache.latestTargetDate || "なし"}`);
    console.log(`  注目キャッシュ: ${DAILY_REC_CACHE_PATH}`);
    console.log(`  注目MD       : ${DAILY_REC_MD_PATH}`);
    console.log(`  軽量HTML生成 : ${dataCatalog.generatedHtmlCount}ファイル（ai-data/*.html + index.html）`);
} catch (error) {
    console.error("ランキング＆静的HTML生成エラー:", error);
    process.exit(1);
}
