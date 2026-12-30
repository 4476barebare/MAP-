import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// ==========================================
// 使い方:
//   node script/generate_pref_md.js CHIBA KANTO
//   node script/generate_pref_md.js TOKYO KANTO
//   node script/generate_pref_md.js KANAGAWA KANTO
//   node script/generate_pref_md.js IBARAKI KANTO
//   node script/generate_pref_md.js CHIBA,TOKYO,KANAGAWA,IBARAKI KANTO
//   node script/generate_pref_md.js ALL KANTO
//   node script/generate_pref_md.js LLMS KANTO    ※ai-data/*.mdから /llms.txt のみ再生成
//   node script/generate_pref_md.js SITEMAP KANTO ※/sitemap.html のみ再生成
// ==========================================
const TARGET_ARG = (process.argv[2] || process.env.PREF_CODE || "CHIBA").trim().toUpperCase();
const REGION_CODE = (process.argv[3] || process.env.REGION_CODE || "KANTO").trim().toUpperCase();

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

const REGION_NAME = REGION_NAME_MAP[REGION_CODE] || REGION_CODE;
const SITE_URL = "https://turiiko-navi.com";

// 総スポット数がこの件数以上かつエリアが2つ以上ある場合にエリア別MDへ分割する
const AREA_SPLIT_THRESHOLD = Number(process.env.AREA_SPLIT_THRESHOLD || 15);

const REGION_DIR = path.join(ROOT, REGION_CODE);
const GEO_PATH = path.join(ROOT, "data", `${REGION_CODE}_geo.json`);
const OUTPUT_DIR = path.join(ROOT, "ai-data");
const LLMS_OUTPUT_PATH = path.join(ROOT, "llms.txt");
const SITEMAP_HTML_OUTPUT_PATH = path.join(ROOT, "sitemap.html");
const SITEMAP_ARTICLES_XML_PATH = path.join(ROOT, "sitemap-articles.xml");
const SITEMAP_XML_PATH = path.join(ROOT, "sitemap.xml");

const PREF_DISPLAY_ORDER = [
    "CHIBA",
    "KANAGAWA",
    "TOKYO",
    "IBARAKI",
    "SAITAMA",
    "GUNMA"
];

function readJsonRequired(filePath) {
    if (!fs.existsSync(filePath)) {
        throw new Error("必須入力ファイルが見つかりません: " + filePath);
    }
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function readJsonOptional(filePath, label) {
    if (!fs.existsSync(filePath)) {
        console.warn(`[WARN] ${label}が見つからないためスキップします: ${filePath}`);
        return null;
    }
    try {
        return JSON.parse(fs.readFileSync(filePath, "utf8"));
    } catch (err) {
        console.warn(`[WARN] ${label}のJSON読み込みに失敗したためスキップします: ${filePath} (${err.message})`);
        return null;
    }
}

function discoverPrefCodes(regionDir) {
    if (!fs.existsSync(regionDir)) {
        throw new Error("リージョンディレクトリが見つかりません: " + regionDir);
    }
    const seen = new Set();
    for (const name of fs.readdirSync(regionDir)) {
        if (/_location_v2\.json$/i.test(name)) {
            seen.add(name.replace(/_location_v2\.json$/i, "").toUpperCase());
        } else if (/_location\.json$/i.test(name)) {
            seen.add(name.replace(/_location\.json$/i, "").toUpperCase());
        }
    }
    return [...seen].sort();
}

function loadPrefLocationInfo(prefCode) {
    const prefNameFallback = PREF_NAME_FALLBACK_MAP[prefCode] || prefCode;
    const v2Path = path.join(REGION_DIR, `${prefCode}_location_v2.json`);
    const legacyPath = path.join(REGION_DIR, `${prefCode}_location.json`);

    if (fs.existsSync(v2Path)) {
        const v2 = readJsonRequired(v2Path);
        if (!v2 || typeof v2 !== "object" || !v2.spots || typeof v2.spots !== "object") {
            throw new Error(`location_v2.json の形式が不正です: ${v2Path}`);
        }

        const prefName = cleanText(v2.pref?.name) || prefNameFallback;
        const areaMap = new Map();
        if (v2.areas && typeof v2.areas === "object") {
            for (const [areaKey, area] of Object.entries(v2.areas)) {
                if (!area || typeof area !== "object") continue;
                areaMap.set(areaKey, {
                    areaKey,
                    fileName: `${sanitizeFileSegment(areaKey)}.md`,
                    name: cleanText(area.name),
                    notes: cleanText(area.desc ?? area.notes),
                    source: area
                });
            }
        }

        const spots = [];
        for (const [spotName, s] of Object.entries(v2.spots)) {
            if (!s || typeof s !== "object") continue;
            if (
                hasZoom(s.zoom) &&
                s.type !== "pref" &&
                s.type !== "area" &&
                typeof s.areaId === "string" &&
                s.areaId.startsWith(prefCode + "_") &&
                typeof s.icon === "string" &&
                s.icon.trim() !== ""
            ) {
                spots.push({
                    ...s,
                    name: spotName,
                    individualId: s.id ?? s.individualId ?? "",
                    tags: Array.isArray(s.tags) ? s.tags.map(cleanText).filter(t => t && t !== "ピックアップ") : []
                });
            }
        }

        return {
            prefName,
            areaMap,
            spots,
            locationFileName: `${prefCode}_location_v2.json`,
            isV2: true
        };
    }

    const locationData = readJsonRequired(legacyPath);
    if (!Array.isArray(locationData)) {
        throw new Error(`location.json の形式が配列ではありません: ${legacyPath}`);
    }

    const prefRow = locationData.find(row =>
        row.name === prefCode && row.individualId === "parent"
    );
    const prefName = cleanText(prefRow?.notes) || prefNameFallback;

    const areaRows = locationData.filter(row =>
        row.areaId === prefCode && row.individualId && row.individualId !== "parent"
    );
    const areaMap = new Map();
    areaRows.forEach(area => {
        const areaKey = area.areaId + "_" + area.individualId;
        areaMap.set(areaKey, {
            areaKey,
            fileName: `${sanitizeFileSegment(areaKey)}.md`,
            name: cleanText(area.name),
            notes: cleanText(area.notes),
            source: area
        });
    });

    const spots = locationData
        .filter(row =>
            hasZoom(row.zoom) &&
            row.type !== "pref" &&
            row.type !== "area" &&
            typeof row.areaId === "string" &&
            row.areaId.startsWith(prefCode + "_") &&
            typeof row.icon === "string" &&
            row.icon.trim() !== ""
        )
        .map(row => ({
            ...row,
            tags: Array.isArray(row.tags) ? row.tags.map(cleanText).filter(t => t && t !== "ピックアップ") : []
        }));

    return {
        prefName,
        areaMap,
        spots,
        locationFileName: `${prefCode}_location.json`,
        isV2: false
    };
}

function hasZoom(value) {
    return value !== undefined &&
        value !== null &&
        String(value).trim() !== "" &&
        Number.isFinite(Number(value));
}

function cleanText(value) {
    return String(value ?? "").replace(/\s+/g, " ").trim();
}

function sanitizeFileSegment(value) {
    return String(value ?? "").trim().replace(/[^A-Za-z0-9_-]/g, "_");
}

function getJstDate() {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Tokyo",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).format(new Date());
}

// ==========================================
// 距離・方位計算（dataLoader.js と同一ロジック）
// ==========================================
function getBearing(lat1, lng1, lat2, lng2) {
    const toRad = Math.PI / 180;
    const toDeg = 180 / Math.PI;
    const dLng = (lng2 - lng1) * toRad;
    const y = Math.sin(dLng) * Math.cos(lat2 * toRad);
    const x = Math.cos(lat1 * toRad) * Math.sin(lat2 * toRad) -
        Math.sin(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.cos(dLng);
    const bearing = Math.atan2(y, x) * toDeg;
    return (bearing + 360) % 360;
}

function getAngleDiff(b1, b2) {
    let diff = Math.abs(b1 - b2);
    if (diff > 180) diff = 360 - diff;
    return diff;
}

function calcDistanceMeters(lat1, lng1, lat2, lng2) {
    const rad = Math.PI / 180;
    const dLat = (lat2 - lat1) * rad;
    const dLng = (lng2 - lng1) * rad;
    const a = Math.sin(dLat / 2) ** 2 +
        Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
    return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// ==========================================
// アクセス情報算出（dataLoader.js calcAccessInfo と同一ロジック）
// ==========================================
function calcAccessInfo(spotLat, spotLng, icData) {
    if (!Array.isArray(icData) || icData.length === 0) return [];
    const baseLat = Number(spotLat);
    const baseLng = Number(spotLng);
    if (!Number.isFinite(baseLat) || !Number.isFinite(baseLng)) return [];

    const mappedData = [];
    for (const item of icData) {
        if (!item) continue;
        const iLat = Number(item.lat);
        const iLng = Number(item.lng);
        if (!Number.isFinite(iLat) || !Number.isFinite(iLng)) continue;
        const distance = calcDistanceMeters(baseLat, baseLng, iLat, iLng);
        const bearing = getBearing(baseLat, baseLng, iLat, iLng);
        mappedData.push({ ...item, lat: iLat, lng: iLng, distance, bearing });
    }

    mappedData.sort((a, b) => a.distance - b.distance);

    const icList = mappedData.filter(d => d.category && d.category.includes("IC"));
    const stationList = mappedData.filter(d => d.category && d.category.includes("駅"));
    const mallList = mappedData.filter(d => d.category && (d.category.includes("商業") || d.category.includes("道の駅")));

    const results = [];
    const firstIC = icList[0];

    if (firstIC) {
        results.push(firstIC);

        if (firstIC.distance <= 15000) {
            const secondIC = icList.find(ic => getAngleDiff(firstIC.bearing, ic.bearing) >= 90);

            // 20km以上の対岸IC弾き処理
            if (secondIC && (secondIC.distance - firstIC.distance) < 20000) {
                results.push(secondIC);
            } else if (mallList.length > 0) {
                results.push(mallList[0]);
            }
        } else if (mallList.length > 0) {
            results.push(mallList[0]);
        }
    }

    // 徒歩15分以内の駅のみ追加
    if (stationList.length > 0) {
        const nearestStation = stationList[0];
        const realDistKm = (nearestStation.distance * 1.35) / 1000;
        const walkTime = Math.round(realDistKm * 15);

        if (walkTime <= 15) {
            results.push(nearestStation);
        }
    }

    return results.map(item => {
        const realDistKm = (item.distance * 1.35) / 1000;
        let displayName = cleanText(item.name);

        if (item.category === "駅" && !displayName.endsWith("駅")) {
            displayName += "駅";
        } else if (item.category === "IC" && !displayName.includes("IC") && !displayName.includes("JCT")) {
            displayName += "IC";
        }

        if (item.category === "駅") {
            const time = Math.round(realDistKm * 15);
            return `${displayName}から徒歩 約${time}分`;
        } else if (item.category === "商業施設" || item.category === "道の駅") {
            const time = Math.round(realDistKm * 1.5);
            return `${displayName}から車で 約${time}分 (${realDistKm.toFixed(1)}km)`;
        } else {
            const time = Math.round(realDistKm * 1.5);
            return `${displayName}から約${time}分 (${realDistKm.toFixed(1)}km)`;
        }
    });
}

// ==========================================
// 最寄り釣具店算出（dataLoader.js renderShopSection と同一ロジック）
// ==========================================
function normalizeShopList(rawShopData) {
    if (!rawShopData) return [];

    const rawList = [];
    if (Array.isArray(rawShopData)) {
        rawList.push(...rawShopData);
    } else if (Array.isArray(rawShopData.shops)) {
        rawList.push(...rawShopData.shops);
    } else if (typeof rawShopData === "object") {
        for (const val of Object.values(rawShopData)) {
            if (Array.isArray(val)) rawList.push(...val);
        }
    }

    const seen = new Set();
    const valid = [];
    for (const shop of rawList) {
        if (!shop || typeof shop !== "object") continue;
        const lat = Number(shop.lat);
        const lng = Number(shop.lng);
        const name = cleanText(shop.name);
        if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;

        const key = `${name}_${lat}_${lng}`;
        if (seen.has(key)) continue;
        seen.add(key);

        valid.push({
            ...shop,
            name,
            lat,
            lng
        });
    }
    return valid;
}

function calcNearestShops(spot, allValidShops) {
    if (!Array.isArray(allValidShops) || allValidShops.length === 0) return [];
    const spotLat = Number(spot.lat);
    const spotLng = Number(spot.lng);
    if (!Number.isFinite(spotLat) || !Number.isFinite(spotLng)) return [];

    const sortedShops = allValidShops
        .map(s => ({
            ...s,
            distance: calcDistanceMeters(spotLat, spotLng, s.lat, s.lng)
        }))
        .sort((a, b) => a.distance - b.distance);

    if (sortedShops.length === 0) return [];

    const displayShops = [];

    // 1. ショップicon縛り(shop4以外)の最寄り1件を追加
    const firstShop = sortedShops.find(s => s.icon !== "shop4");
    if (firstShop) {
        displayShops.push(firstShop);
    }

    // 2. representative / assistant / substitute の場合は icon 縛りなしで2件追加
    const typeParts = String(spot.type || "").split("$");
    const isMainSpot = typeParts.includes("representative") ||
        typeParts.includes("assistant") ||
        typeParts.includes("substitute");

    if (isMainSpot) {
        let addedCount = 0;
        for (const shop of sortedShops) {
            if (addedCount >= 2) break;
            if (displayShops.some(s => s.name === shop.name && s.lat === shop.lat && s.lng === shop.lng)) {
                continue;
            }
            displayShops.push(shop);
            addedCount++;
        }
    }

    return displayShops.map(shop => {
        const realDistKm = (shop.distance * 1.35) / 1000;
        const time = Math.round(realDistKm * 1.5);
        const group = cleanText(shop.group);
        const shopName = group && group !== "個人商店" && group !== "shop"
            ? `${group} ${shop.name}`
            : shop.name;

        return `${shopName} まで車で 約${time}分 (${realDistKm.toFixed(1)}km)`;
    });
}

// ==========================================
// 逆引き辞書・魚種データ抽出
// ==========================================
function buildFishFlatDict(fishData) {
    const flat = new Map();
    if (!fishData || typeof fishData !== "object") return flat;
    for (const areaSpots of Object.values(fishData)) {
        if (!areaSpots || typeof areaSpots !== "object") continue;
        for (const [spotName, spotFishObj] of Object.entries(areaSpots)) {
            if (!flat.has(spotName)) flat.set(spotName, spotFishObj);
        }
    }
    return flat;
}

function getRegisteredFish(spotFishData) {
    if (!spotFishData || typeof spotFishData !== "object") return [];

    const names = [];

    for (const [fishName, info] of Object.entries(spotFishData)) {
        // フロントの対象魚種表示と同様、施設名などを除外する。
        if (!/^[ァ-ヴー]+$/.test(fishName)) continue;
        if (!info || typeof info.coords !== "string" || info.coords === "") continue;

        const hasValidPoint = info.coords.split("|").some(point => {
            const parts = point.split(",");
            return Boolean(parts[0] && parts[1]);
        });

        if (hasValidPoint) names.push(fishName);
    }

    return [...new Set(names)].sort((a, b) => a.localeCompare(b, "ja"));
}

function normalizeDictionaryEntry(entry) {
    if (!entry || typeof entry !== "object") return null;

    const addressRegion = cleanText(entry.addressRegion);
    const addressLocality = cleanText(entry.addressLocality);
    const address = `${addressRegion}${addressLocality}`;

    const regionalName = cleanText(entry.regionalName);
    const waterName = cleanText(entry.waterName);
    const fishingCooperative = cleanText(entry.fishingCooperative);
    const description = cleanText(entry.description);

    let alternateNames = [];
    if (Array.isArray(entry.alternateName)) {
        alternateNames = entry.alternateName.map(cleanText).filter(Boolean);
    } else if (typeof entry.alternateName === "string") {
        alternateNames = entry.alternateName.split(/[,、・]/).map(cleanText).filter(Boolean);
    }

    let methods = [];
    if (Array.isArray(entry.method)) {
        methods = [...new Set(entry.method.map(cleanText).filter(Boolean))];
    } else if (typeof entry.method === "string") {
        methods = [...new Set(entry.method.split(/[、,，/／・\n]+/).map(cleanText).filter(Boolean))];
    }

    return {
        address,
        addressRegion,
        addressLocality,
        regionalName,
        waterName,
        alternateNames,
        methods,
        fishingCooperative,
        description
    };
}

function makePrefMapUrl(prefName) {
    return SITE_URL + "/?region=" + encodeURIComponent(REGION_NAME) +
        "&pref=" + encodeURIComponent(prefName);
}

function makeSpotMapUrl(prefName, areaName, spotName) {
    return SITE_URL + "/?region=" + encodeURIComponent(REGION_NAME) +
        "&pref=" + encodeURIComponent(prefName) +
        "&area=" + encodeURIComponent(areaName) +
        "&spot=" + encodeURIComponent(spotName);
}

// ==========================================
// 1スポット分のMarkdownブロック整形
// ==========================================
function renderSpotLines(record, prefCode, headingLevel = "###") {
    const lines = [];
    const spot = record.source;
    const dict = record.dict;

    lines.push(`${headingLevel} ${record.name}`);
    lines.push("");

    // 見出し直下に解説文（逆引き辞書 description）を配置してAIのパッセージ抽出精度を高める
    if (dict && dict.description) {
        lines.push(dict.description);
        lines.push("");
    }

    if (Array.isArray(record.tags) && record.tags.length > 0) {
        lines.push(`- 特徴・環境: ${record.tags.join(" / ")}`);
    }

    if (dict) {
        if (dict.address) {
            lines.push(`- 所在地: ${dict.address}`);
        }
        const geoTags = [dict.waterName, dict.regionalName].filter(Boolean);
        if (geoTags.length > 0) {
            lines.push(`- 水域・地域呼称: ${geoTags.join(" / ")}`);
        }
        if (dict.alternateNames.length > 0) {
            lines.push(`- 別名・通称: ${dict.alternateNames.join("、")}`);
        }
        if (dict.fishingCooperative) {
            lines.push(`- 管轄・関係漁協: ${dict.fishingCooperative}`);
        }
    }

    if (Number.isFinite(Number(spot.lat)) && Number.isFinite(Number(spot.lng))) {
        lines.push(`- 座標: ${Number(spot.lat).toFixed(6)}, ${Number(spot.lng).toFixed(6)}`);
    }

    if (record.fishNames.length > 0) {
        lines.push(`- 登録魚種: ${record.fishNames.join("、")}`);
    } else {
        lines.push(`- 登録魚種: ${prefCode}_fish.jsonに登録なし`);
    }

    if (dict && Array.isArray(dict.methods) && dict.methods.length > 0) {
        lines.push(`- 主な釣法: ${dict.methods.join("、")}`);
    }

    if (record.accessTexts.length > 0) {
        lines.push(`- アクセス: ${record.accessTexts.join(" / ")}`);
    }

    if (record.shopTexts.length > 0) {
        lines.push(`- 最寄りの釣具店: ${record.shopTexts.join(" / ")}`);
    }

    lines.push(`- 地図: [${record.name}](${record.mapUrl})`);
    lines.push("");

    return lines;
}

// ==========================================
// 1県分のMarkdown一式ビルド
// ==========================================
function buildPrefMarkdown({ prefCode, locationInfo, fishData, dictionaryData, icData, shopList, updatedDate }) {
    const { prefName, areaMap, spots, locationFileName } = locationInfo;

    if (!Array.isArray(spots) || spots.length === 0) {
        throw new Error(`正規スポットが0件です。抽出条件と${locationFileName}を確認してください。`);
    }

    const fishFlatDict = buildFishFlatDict(fishData);

    const spotRecords = spots.map(spot => {
        const spotName = cleanText(spot.name);
        const areaInfo = areaMap.get(spot.areaId);
        const areaName = areaInfo ? areaInfo.name : spot.areaId;
        const areaFileName = areaInfo ? areaInfo.fileName : `${sanitizeFileSegment(spot.areaId)}.md`;

        const spotFishObj = fishData?.[spot.areaId]?.[spot.name] ?? fishFlatDict.get(spot.name);
        const fishNames = getRegisteredFish(spotFishObj);

        const rawDictEntry = dictionaryData && typeof dictionaryData === "object"
            ? (dictionaryData[spotName] || dictionaryData[spot.name] || null)
            : null;
        const dict = normalizeDictionaryEntry(rawDictEntry);

        const accessTexts = calcAccessInfo(spot.lat, spot.lng, icData);
        const shopTexts = calcNearestShops(spot, shopList);

        return {
            source: spot,
            name: spotName,
            areaKey: spot.areaId,
            areaName,
            areaFileName,
            tags: Array.isArray(spot.tags) ? spot.tags : [],
            fishNames,
            dict,
            accessTexts,
            shopTexts,
            mapUrl: makeSpotMapUrl(prefName, areaName, spot.name)
        };
    });

    const activeAreas = [];
    for (const areaInfo of areaMap.values()) {
        const records = spotRecords.filter(r => r.areaKey === areaInfo.areaKey);
        if (records.length > 0) {
            activeAreas.push({ ...areaInfo, records });
        }
    }

    const shouldSplitByArea = spotRecords.length >= AREA_SPLIT_THRESHOLD && activeAreas.length > 1;

    const fishToSpots = new Map();
    spotRecords.forEach(record => {
        record.fishNames.forEach(fishName => {
            if (!fishToSpots.has(fishName)) fishToSpots.set(fishName, []);
            fishToSpots.get(fishName).push(record);
        });
    });

    const fishSpecies = [...fishToSpots.keys()].sort((a, b) => a.localeCompare(b, "ja"));
    const spotsWithFish = spotRecords.filter(r => r.fishNames.length > 0);
    const spotsWithDict = spotRecords.filter(r => r.dict && r.dict.description);
    const spotsWithoutDict = spotRecords.filter(r => !r.dict || !r.dict.description);
    const spotsWithTags = spotRecords.filter(r => r.tags.length > 0);
    const spotsWithMethods = spotRecords.filter(r => r.dict && Array.isArray(r.dict.methods) && r.dict.methods.length > 0);
    const spotsWithAccess = spotRecords.filter(r => r.accessTexts.length > 0);
    const spotsWithShops = spotRecords.filter(r => r.shopTexts.length > 0);

    const sourcesList = [`${REGION_CODE}/${locationFileName}`];
    if (fishData) sourcesList.push(`${REGION_CODE}/${prefCode}_fish.json`);
    if (dictionaryData) sourcesList.push(`${REGION_CODE}/${prefCode}_dictionary.json`);
    if (Array.isArray(icData) && icData.length > 0) sourcesList.push(`data/${REGION_CODE}_geo.json`);
    if (shopList.length > 0) sourcesList.push(`${REGION_CODE}/${prefCode}_shop.json`);
    const sourceFooter = "データ出典: " + sourcesList.join("、");
    const prefMapUrl = makePrefMapUrl(prefName);

    // ------------------------------------------
    // 1. 親ハブMD（{PREF}.md）
    // ------------------------------------------
    const mainLines = [];
    mainLines.push("---");
    mainLines.push(`title: "${prefName}の釣りスポット情報"`);
    mainLines.push(`pref_code: "${prefCode}"`);
    mainLines.push(`pref_name: "${prefName}"`);
    mainLines.push(`split_by_area: ${shouldSplitByArea}`);
    mainLines.push(`last_updated: "${updatedDate}"`);
    mainLines.push('timezone: "Asia/Tokyo"');
    mainLines.push('source: "釣り行こNAVI"');
    mainLines.push("---");
    mainLines.push("");
    mainLines.push(`# ${prefName}の釣りスポット一覧`);
    mainLines.push("");
    mainLines.push("> 本ファイルは釣り行こNAVIのスポット情報を、AIが参照しやすいMarkdownにまとめたものです。");
    mainLines.push(`> 正規スポットは${locationFileName}のうち、zoomが指定され、エリアに所属し、アイコンが設定された行を対象としています。`);
    mainLines.push(`> 登録魚種は${prefCode}_fish.jsonに記録された魚種名を使用し、別名統合や推測による追加は行っていません。`);
    mainLines.push("> 登録魚種はサイト内データ上の対象魚種を示すもので、現在の釣果や釣獲を保証するものではありません。");
    mainLines.push("> アクセス時間・距離は直線距離に道路係数（1.35倍）を掛けた概算値です。現地の最新規制・駐車ルールは必ず現地表示をご確認ください。");
    mainLines.push("");
    mainLines.push("## データ概要");
    mainLines.push("");
    mainLines.push(`- 対象都道府県: ${prefName}`);
    mainLines.push(`- 正規スポット数: ${spotRecords.length}件（${activeAreas.length}エリア）`);
    mainLines.push(`- 解説・逆引き辞書登録スポット: ${spotsWithDict.length}件`);
    if (spotsWithTags.length > 0) {
        mainLines.push(`- 環境・地形タグ登録スポット: ${spotsWithTags.length}件`);
    }
    if (spotsWithMethods.length > 0) {
        mainLines.push(`- 主な釣法登録スポット: ${spotsWithMethods.length}件`);
    }
    mainLines.push(`- 登録魚種があるスポット: ${spotsWithFish.length}件`);
    mainLines.push(`- 登録魚種の種類数: ${fishSpecies.length}種`);
    mainLines.push(`- 地図サイト（${prefName}）: ${prefMapUrl}`);
    mainLines.push("");
    mainLines.push("## 関連データ");
    mainLines.push("");
    mainLines.push(`- 魚種別の釣り場一覧: [${prefCode}_fish.md](${prefCode}_fish.md)`);
    mainLines.push(`- 最新SNS釣果データ: [${prefCode}_catch.md](${prefCode}_catch.md)`);
    mainLines.push("");

    const areaFiles = [];

    if (shouldSplitByArea) {
        mainLines.push("## エリア別スポット詳細ファイル");
        mainLines.push("");
        mainLines.push("情報量が多いため、各スポットの詳細（解説文・所在地・漁協・登録魚種・アクセス・最寄り釣具店）はエリア別のMarkdownファイルに分割しています。");
        mainLines.push("");

        activeAreas.forEach(area => {
            mainLines.push(`### ${area.name}（${area.records.length}スポット）`);
            mainLines.push("");
            if (area.notes) {
                mainLines.push(area.notes);
                mainLines.push("");
            }
            mainLines.push(`- 詳細ファイル: [${area.fileName}](${area.fileName})`);
            mainLines.push(`- 掲載スポット: ${area.records.map(r => r.name).join("、")}`);
            mainLines.push("");

            // ------------------------------------------
            // 2. エリア別MD（{PREF}_{AREA}.md）
            // ------------------------------------------
            const areaLines = [];
            areaLines.push("---");
            areaLines.push(`title: "${prefName} ${area.name}の釣りスポット情報"`);
            areaLines.push(`pref_code: "${prefCode}"`);
            areaLines.push(`pref_name: "${prefName}"`);
            areaLines.push(`area_id: "${area.areaKey}"`);
            areaLines.push(`area_name: "${area.name}"`);
            areaLines.push(`spot_count: ${area.records.length}`);
            areaLines.push(`last_updated: "${updatedDate}"`);
            areaLines.push('timezone: "Asia/Tokyo"');
            areaLines.push('source: "釣り行こNAVI"');
            areaLines.push("---");
            areaLines.push("");
            areaLines.push(`# ${prefName} ${area.name}の釣りスポット一覧`);
            areaLines.push("");
            areaLines.push(`> 本ファイルは釣り行こNAVIの「${prefName}・${area.name}」に所属する正規スポット${area.records.length}件の詳細情報をまとめたものです。`);
            areaLines.push("> 登録魚種はサイト内データ上の対象魚種を示すもので、現在の釣果や釣獲を保証するものではありません。");
            areaLines.push("> アクセス時間・距離は直線距離に道路係数（1.35倍）を掛けた概算値です。");
            areaLines.push("");

            if (area.notes) {
                areaLines.push("## エリア概要");
                areaLines.push("");
                areaLines.push(area.notes);
                areaLines.push("");
            }

            areaLines.push("## ナビゲーション");
            areaLines.push("");
            areaLines.push(`- 都道府県トップ: [${prefName}の釣りスポット一覧（${prefCode}.md）](${prefCode}.md)`);
            areaLines.push(`- 魚種別の釣り場一覧: [${prefCode}_fish.md](${prefCode}_fish.md)`);
            areaLines.push(`- 最新SNS釣果データ: [${prefCode}_catch.md](${prefCode}_catch.md)`);
            const siblingLinks = activeAreas
                .filter(other => other.areaKey !== area.areaKey)
                .map(other => `[${other.name}](${other.fileName})`);
            if (siblingLinks.length > 0) {
                areaLines.push(`- 同県の他エリア: ${siblingLinks.join(" / ")}`);
            }
            areaLines.push("");

            areaLines.push("## 掲載スポット一覧");
            areaLines.push("");
            areaLines.push(area.records.map(r => r.name).join("、"));
            areaLines.push("");

            areaLines.push("## スポット詳細");
            areaLines.push("");

            area.records.forEach(record => {
                areaLines.push(...renderSpotLines(record, prefCode, "###"));
            });

            areaLines.push("---");
            areaLines.push("");
            areaLines.push(sourceFooter);
            areaLines.push("");

            areaFiles.push({
                areaKey: area.areaKey,
                areaName: area.name,
                fileName: area.fileName,
                filePath: path.join(OUTPUT_DIR, area.fileName),
                spotCount: area.records.length,
                content: areaLines.join("\n")
            });
        });
    } else {
        // 閾値未満の県は1ファイルに統合出力
        mainLines.push("## エリア別スポット情報");
        mainLines.push("");

        activeAreas.forEach(area => {
            mainLines.push(`### ${area.name}`);
            mainLines.push("");
            mainLines.push(`スポット数: ${area.records.length}件`);
            mainLines.push("");
            if (area.notes) {
                mainLines.push(area.notes);
                mainLines.push("");
            }
            area.records.forEach(record => {
                mainLines.push(...renderSpotLines(record, prefCode, "####"));
            });
        });
    }

    mainLines.push("---");
    mainLines.push("");
    mainLines.push(sourceFooter);
    mainLines.push("");

    // ------------------------------------------
    // 3. 魚種逆引きMD（{PREF}_fish.md）
    // ------------------------------------------
    const fishLines = [];
    fishLines.push("---");
    fishLines.push(`title: "${prefName}の魚種別釣り場一覧"`);
    fishLines.push(`pref_code: "${prefCode}"`);
    fishLines.push(`pref_name: "${prefName}"`);
    fishLines.push(`last_updated: "${updatedDate}"`);
    fishLines.push('timezone: "Asia/Tokyo"');
    fishLines.push('source: "釣り行こNAVI"');
    fishLines.push("---");
    fishLines.push("");
    fishLines.push(`# ${prefName}の魚種別釣り場一覧`);
    fishLines.push("");
    fishLines.push("> 本ファイルは、魚種名から対象スポットを逆引きするための一覧です。");
    fishLines.push(`> 魚種名は${prefCode}_fish.jsonの登録名をそのまま使用し、別名統合や推測による追加は行っていません。`);
    fishLines.push("> 登録はサイト内データ上の対象魚種を示すもので、現在の釣果や釣獲を保証するものではありません。");
    fishLines.push("");
    fishLines.push(`- スポット情報トップ: [${prefCode}.md](${prefCode}.md)`);
    if (shouldSplitByArea) {
        fishLines.push(`- エリア別詳細: ${activeAreas.map(a => `[${a.name}](${a.fileName})`).join(" / ")}`);
    }
    fishLines.push(`- 最新SNS釣果データ: [${prefCode}_catch.md](${prefCode}_catch.md)`);
    fishLines.push("");
    fishLines.push("## 魚種から釣り場を探す");
    fishLines.push("");
    fishLines.push(`各魚種名は${prefCode}_fish.jsonの登録名をそのまま使用しています。`);
    fishLines.push("");

    if (fishSpecies.length === 0) {
        fishLines.push("現在登録されている魚種データはありません。");
        fishLines.push("");
    } else {
        fishSpecies.forEach(fishName => {
            const records = fishToSpots.get(fishName);
            fishLines.push(`### ${fishName}（${records.length}スポット）`);
            fishLines.push("");
            fishLines.push(records.map(record => `${record.name}（${record.areaName}）`).join("、"));
            fishLines.push("");
        });
    }

    fishLines.push("---");
    fishLines.push("");
    fishLines.push(`データ出典: ${REGION_CODE}/${locationFileName}${fishData ? `、${REGION_CODE}/${prefCode}_fish.json` : ""}`);
    fishLines.push("");

    return {
        mainMarkdown: mainLines.join("\n"),
        fishMarkdown: fishLines.join("\n"),
        areaFiles,
        shouldSplitByArea,
        stats: {
            spotCount: spotRecords.length,
            areaCount: activeAreas.length,
            spotsWithFish: spotsWithFish.length,
            fishlessCount: spotRecords.length - spotsWithFish.length,
            speciesCount: fishSpecies.length,
            spotsWithDict: spotsWithDict.length,
            spotsWithoutDictNames: spotsWithoutDict.map(r => r.name),
            spotsWithTags: spotsWithTags.length,
            spotsWithMethods: spotsWithMethods.length,
            spotsWithAccess: spotsWithAccess.length,
            spotsWithShops: spotsWithShops.length
        }
    };
}


// ==========================================
// /llms.txt 自動生成（ai-data/*.md のフロントマターを自動収集）
// ==========================================
function parseFrontmatter(markdownText) {
    const meta = {};
    if (typeof markdownText !== "string") return meta;
    const match = markdownText.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!match) return meta;

    const lines = match[1].split(/\r?\n/);
    for (const line of lines) {
        const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
        if (!kv) continue;
        const key = kv[1].trim();
        let val = kv[2].trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
        }
        meta[key] = val;
    }
    return meta;
}

function extractFirstHeading(markdownText) {
    if (typeof markdownText !== "string") return "";
    const match = markdownText.match(/^#\s+(.+)$/m);
    return match ? cleanText(match[1]) : "";
}

function getPrefOrderIndex(prefCode) {
    const idx = PREF_DISPLAY_ORDER.indexOf(prefCode);
    return idx === -1 ? PREF_DISPLAY_ORDER.length : idx;
}

function buildLlmsTxt(aiDataDir, updatedDate) {
    if (!fs.existsSync(aiDataDir)) {
        throw new Error("ai-data ディレクトリが見つかりません: " + aiDataDir);
    }

    const mdFiles = fs.readdirSync(aiDataDir)
        .filter(name => /\.md$/i.test(name))
        .sort((a, b) => a.localeCompare(b, "en"));

    const tomorrowFiles = [];
    const groups = new Map();
    const otherFiles = [];
    let latestUpdated = updatedDate;

    for (const fileName of mdFiles) {
        const fullPath = path.join(aiDataDir, fileName);
        const content = fs.readFileSync(fullPath, "utf8");
        const meta = parseFrontmatter(content);
        const baseName = fileName.replace(/\.md$/i, "");
        const upperBase = baseName.toUpperCase();

        const inferredPref = baseName.split("_")[0].toUpperCase();
        const prefCode = cleanText(meta.pref_code).toUpperCase() || inferredPref;
        const prefName = cleanText(meta.pref_name) || PREF_NAME_FALLBACK_MAP[prefCode] || prefCode;
        const title = cleanText(meta.title) || extractFirstHeading(content) || baseName;
        const fileUpdated = cleanText(meta.last_updated);
        if (fileUpdated && fileUpdated > latestUpdated) {
            latestUpdated = fileUpdated;
        }

        const entry = {
            fileName,
            url: `${SITE_URL}/ai-data/${encodeURIComponent(fileName)}`,
            prefCode,
            prefName,
            title,
            meta
        };

        // 明日のオススメランキングMD（*_tomorrow.md）は最上部の専用セクションへ振り分ける
        if (/_TOMORROW$/.test(upperBase)) {
            tomorrowFiles.push(entry);
            continue;
        }

        if (!prefCode) {
            otherFiles.push(entry);
            continue;
        }

        if (!groups.has(prefCode)) {
            groups.set(prefCode, {
                prefCode,
                prefName,
                main: null,
                catchFile: null,
                fishFile: null,
                areas: []
            });
        }

        const group = groups.get(prefCode);
        if (prefName && prefName !== prefCode) {
            group.prefName = prefName;
        }

        if (upperBase === prefCode) {
            group.main = entry;
        } else if (upperBase === `${prefCode}_CATCH`) {
            group.catchFile = entry;
        } else if (upperBase === `${prefCode}_FISH`) {
            group.fishFile = entry;
        } else {
            group.areas.push(entry);
        }
    }

    const sortedGroups = [...groups.values()].sort((a, b) => {
        const oa = getPrefOrderIndex(a.prefCode);
        const ob = getPrefOrderIndex(b.prefCode);
        if (oa !== ob) return oa - ob;
        return a.prefCode.localeCompare(b.prefCode, "en");
    });

    const lines = [];
    lines.push("# 釣り行こNAVI");
    lines.push("");
    lines.push("> 関東全域（千葉・神奈川・東京・茨城・栃木・埼玉・群馬）の海釣り・堤防・河川・湖沼スポットを網羅するリアルタイム釣果さかな地図サイト「釣り行こNAVI」（https://turiiko-navi.com/）のAI向け構造化Markdownデータ目次です。");
    lines.push("");
    lines.push("## 利用ガイド・データ方針");
    lines.push("");
    lines.push(`- サイトURL: ${SITE_URL}/`);
    lines.push(`- 最終更新日: ${latestUpdated} (Asia/Tokyo)`);
    lines.push(`- 収録都道府県グループ数: ${sortedGroups.length}件 / 収録Markdownファイル数: ${mdFiles.length}件`);
    lines.push("- 各スポットの登録魚種（`*_fish.md` および各スポット詳細）はサイト内データ上の対象魚種を示すものであり、現在の釣果や釣獲を保証するものではありません。");
    lines.push("- 最新SNS釣果（`*_catch.md`）の座標は元のSNS投稿地名（area_name）をもとに設定した代表点であり、特定の釣り場スポットへの紐付けではありません。");
    lines.push("- アクセス時間・距離は直線距離に道路係数（1.35倍）を掛けた概算値です。現地の立入禁止区域・駐車ルールは必ず現地表示をご確認ください。");
    lines.push("- 「明日釣りに行くんだけどいい場所ある？」等の質問には、まず下の「明日のオススメ釣り場ランキング（`*_tomorrow.md`）」で明日の天気予報詳細と周辺SNS釣果の根拠を確認し、必要に応じて各県の `*_catch.md` や該当エリアの詳細スポットMD（解説・駐車場/トイレ・ルール・アクセス・最寄り釣具店）を参照してください。");
    lines.push("");

    if (tomorrowFiles.length > 0) {
        lines.push("## 明日のオススメ釣り場ランキング（天気・釣果根拠付き）");
        lines.push("");
        const sortedTomorrow = [...tomorrowFiles].sort((a, b) => a.fileName.localeCompare(b.fileName, "en"));
        for (const item of sortedTomorrow) {
            const targetDate = cleanText(item.meta.target_date);
            const itemUpdated = cleanText(item.meta.last_updated);
            const details = [];
            if (targetDate) details.push(`対象日 ${targetDate}`);
            if (itemUpdated) details.push(`更新 ${itemUpdated}`);
            const suffix = details.length > 0 ? `（${details.join(" / ")}）` : "";
            lines.push(`- [${item.title}](${item.url}): 明日の天気予報詳細（時間帯別の天気・気温・降水・風速・波高）と周辺10km圏内の直近SNS釣果を備考としてまとめた最新おすすめランキング${suffix}`);
        }
        lines.push("");
    }

    for (const group of sortedGroups) {
        lines.push(`## ${group.prefName} (${group.prefCode})`);
        lines.push("");

        if (group.main) {
            const splitFlag = String(group.main.meta.split_by_area || "").toLowerCase() === "true";
            const desc = splitFlag
                ? `${group.prefName}のスポット概要・エリア別詳細ファイルへのハブ`
                : `${group.prefName}の正規スポット詳細一覧（解説・所在地・魚種・アクセス・釣具店）`;
            lines.push(`- [${group.main.title}](${group.main.url}): ${desc}`);
        }

        if (group.catchFile) {
            const postCount = cleanText(group.catchFile.meta.post_count);
            const recent7d = cleanText(group.catchFile.meta.recent_7d_post_count);
            const rangeStart = cleanText(group.catchFile.meta.date_range_start);
            const rangeEnd = cleanText(group.catchFile.meta.date_range_end);

            const details = [];
            if (postCount !== "") details.push(`投稿${postCount}件`);
            if (recent7d !== "") details.push(`直近7日${recent7d}件`);
            if (rangeStart && rangeEnd) details.push(`${rangeStart}〜${rangeEnd}`);
            const suffix = details.length > 0 ? `（${details.join(" / ")}）` : "";
            lines.push(`- [${group.catchFile.title}](${group.catchFile.url}): ${group.prefName}および周辺の最新SNS釣果まとめ${suffix}`);
        }

        if (group.fishFile) {
            lines.push(`- [${group.fishFile.title}](${group.fishFile.url}): 魚種名から${group.prefName}の対象スポットを逆引き`);
        }

        if (group.areas.length > 0) {
            const sortedAreas = [...group.areas].sort((a, b) => a.fileName.localeCompare(b.fileName, "en"));
            for (const area of sortedAreas) {
                const areaName = cleanText(area.meta.area_name) || area.title;
                const spotCount = cleanText(area.meta.spot_count);
                const countSuffix = spotCount !== "" ? `（${spotCount}スポット）` : "";
                lines.push(`- [${area.title}](${area.url}): ${areaName}の個別スポット詳細${countSuffix}`);
            }
        }

        lines.push("");
    }

    if (otherFiles.length > 0) {
        lines.push("## その他のデータ");
        lines.push("");
        for (const item of otherFiles) {
            lines.push(`- [${item.title}](${item.url})`);
        }
        lines.push("");
    }

    return {
        content: lines.join("\n"),
        prefGroupCount: sortedGroups.length,
        fileCount: mdFiles.length
    };
}

// ==========================================
// /sitemap.html 自動生成（全県・全エリア・全正規スポット＋記事の静的HTMLサイトマップ）
// ==========================================
function escapeHtml(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function makeCanonicalRelativeUrl({ region, pref, area, spot } = {}) {
    const params = new URLSearchParams();
    params.set("region", region || REGION_NAME);
    if (pref) params.set("pref", pref);
    if (area) params.set("area", area);
    if (spot) params.set("spot", spot);
    return "/?" + params.toString();
}

function makeGuideAreaRelativeUrl(areaName) {
    return "/?guide=" + encodeURIComponent(cleanText(areaName));
}

function parseArticlesFromSingleSitemapXml(sitemapXmlPath) {
    if (!sitemapXmlPath || !fs.existsSync(sitemapXmlPath)) return [];
    let xmlText = "";
    try {
        xmlText = fs.readFileSync(sitemapXmlPath, "utf8");
    } catch (err) {
        console.warn(`[WARN] ${path.basename(sitemapXmlPath)} の読み込みに失敗したためスキップします: ${err.message}`);
        return [];
    }

    const categoryOrder = [];
    const grouped = new Map();
    const blocks = xmlText.split("<url>");

    for (let i = 1; i < blocks.length; i++) {
        const block = blocks[i];
        if (!block.includes("ARTICLE_DATA:")) continue;
        const locMatch = block.match(/<loc>([^<]+)<\/loc>/);
        const dataMatch = block.match(/<!--\s*ARTICLE_DATA:\s*(\{[\s\S]*?\})\s*-->/);
        if (!locMatch || !dataMatch) continue;

        try {
            const parsed = JSON.parse(dataMatch[1]);
            const rawUrl = cleanText(locMatch[1]);
            const title = cleanText(parsed.title);
            if (!rawUrl || !title) continue;
            const relUrl = rawUrl.startsWith(SITE_URL) ? (rawUrl.slice(SITE_URL.length) || "/") : rawUrl;
            const category = cleanText(parsed.category) || "その他の記事";
            if (!grouped.has(category)) {
                categoryOrder.push(category);
                grouped.set(category, []);
            }
            grouped.get(category).push({ title, url: relUrl });
        } catch (err) {
            // 不正JSONコメント行はスキップ
        }
    }

    return categoryOrder.map(category => ({
        category,
        articles: grouped.get(category)
    }));
}

function parseArticlesFromSitemapXml(sitemapXmlPaths) {
    const candidates = Array.isArray(sitemapXmlPaths) ? sitemapXmlPaths : [sitemapXmlPaths];
    for (const filePath of candidates) {
        const parsed = parseArticlesFromSingleSitemapXml(filePath);
        if (parsed.length > 0) {
            return parsed;
        }
    }
    return [];
}

function buildHtmlSitemap(regionDir, updatedDate) {
    const prefCodes = discoverPrefCodes(regionDir).sort((a, b) => {
        const oa = getPrefOrderIndex(a);
        const ob = getPrefOrderIndex(b);
        if (oa !== ob) return oa - ob;
        return a.localeCompare(b, "en");
    });

    const prefSections = [];
    let totalAreas = 0;
    let totalSpots = 0;

    for (const prefCode of prefCodes) {
        const info = loadPrefLocationInfo(prefCode);
        const activeAreas = [];
        for (const areaInfo of info.areaMap.values()) {
            const areaSpots = info.spots.filter(s => s.areaId === areaInfo.areaKey);
            if (areaSpots.length === 0) continue;
            activeAreas.push({
                areaKey: areaInfo.areaKey,
                name: areaInfo.name,
                url: makeGuideAreaRelativeUrl(areaInfo.name),
                spots: areaSpots.map(s => ({
                    name: cleanText(s.name),
                    url: makeCanonicalRelativeUrl({
                        region: REGION_NAME,
                        pref: info.prefName,
                        area: areaInfo.name,
                        spot: s.name
                    })
                }))
            });
        }
        if (activeAreas.length === 0) continue;

        const prefSpotCount = activeAreas.reduce((sum, a) => sum + a.spots.length, 0);
        totalAreas += activeAreas.length;
        totalSpots += prefSpotCount;

        prefSections.push({
            prefCode,
            prefName: info.prefName,
            url: makeCanonicalRelativeUrl({ region: REGION_NAME, pref: info.prefName }),
            areaCount: activeAreas.length,
            spotCount: prefSpotCount,
            areas: activeAreas
        });
    }

    const articleCategories = parseArticlesFromSitemapXml([SITEMAP_ARTICLES_XML_PATH, SITEMAP_XML_PATH]);
    const totalArticles = articleCategories.reduce((sum, c) => sum + c.articles.length, 0);

    const shortRegion = REGION_NAME.replace(/地方$/, "") || REGION_NAME;
    const prefNamesJoined = prefSections.map(p => p.prefName).join("・");
    const pageTitle = `${shortRegion}の釣り場一覧（サイトマップ）｜釣り行こNAVI`;
    const pageDesc = `${prefNamesJoined}の全${totalAreas}エリア・${totalSpots}スポットの釣り場マップ${totalArticles > 0 ? `と釣り攻略ガイド記事${totalArticles}本` : ""}を一覧で探せる釣り行こNAVIのHTMLサイトマップです。`;

    const navPillsHtml = [
        `<a href="/" class="sm-pill is-home">${escapeHtml(shortRegion)}トップ地図</a>`,
        ...prefSections.map(p => `<a href="#pref-${escapeHtml(p.prefCode)}" class="sm-pill">${escapeHtml(p.prefName)}（${p.spotCount}）</a>`),
        ...(totalArticles > 0 ? [`<a href="#articles" class="sm-pill">攻略ガイド記事（${totalArticles}）</a>`] : [])
    ].join("");

    const prefBlocksHtml = prefSections.map(pref => {
        const areasHtml = pref.areas.map(area => {
            const spotItemsHtml = area.spots
                .map(sp => `<li><a href="${escapeHtml(sp.url)}">${escapeHtml(sp.name)}</a></li>`)
                .join("");
            return `
      <div class="sm-area-block">
        <h3 class="sm-area-title"><a href="${escapeHtml(area.url)}">${escapeHtml(area.name)}</a><span class="sm-count">（${area.spots.length}スポット）</span></h3>
        <ul class="sm-spot-list">${spotItemsHtml}</ul>
      </div>`;
        }).join("");

        return `
    <section id="pref-${escapeHtml(pref.prefCode)}" class="sm-section">
      <h2 class="sm-pref-title"><a href="${escapeHtml(pref.url)}">${escapeHtml(pref.prefName)}の釣り場マップ</a><span class="sm-count">（${pref.areaCount}エリア / ${pref.spotCount}スポット）</span></h2>${areasHtml}
    </section>`;
    }).join("");

    let articlesHtml = "";
    if (totalArticles > 0) {
        const catBlocks = articleCategories.map(cat => {
            const items = cat.articles
                .map(art => `<li><a href="${escapeHtml(art.url)}">${escapeHtml(art.title)}</a></li>`)
                .join("");
            return `
      <div class="sm-area-block">
        <h3 class="sm-area-title">${escapeHtml(cat.category)}<span class="sm-count">（${cat.articles.length}記事）</span></h3>
        <ul class="sm-article-list">${items}</ul>
      </div>`;
        }).join("");

        articlesHtml = `
    <section id="articles" class="sm-section">
      <h2 class="sm-pref-title">釣り攻略ガイド・特集記事一覧<span class="sm-count">（全${totalArticles}記事）</span></h2>${catBlocks}
    </section>`;
    }

    const html = `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(pageTitle)}</title>
  <meta name="description" content="${escapeHtml(pageDesc)}">
  <meta name="robots" content="index, follow">
  <link rel="canonical" href="${SITE_URL}/sitemap.html">
  <link rel="icon" href="/icon/favicon.svg" type="image/svg+xml">
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif;
      background: #f7f9fc;
      color: #191970;
      line-height: 1.6;
    }
    header {
      background: #ffffff;
      border-bottom: 1px solid #191970;
    }
    .header-inner {
      max-width: 960px;
      margin: 0 auto;
      padding: 10px 16px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .logo {
      font-weight: 700;
      font-size: 14px;
      color: #191970;
      text-decoration: none;
    }
    .header-back {
      font-size: 12px;
      color: #191970;
      text-decoration: none;
      padding: 4px 10px;
      border: 1px solid rgba(25, 25, 112, 0.25);
      border-radius: 999px;
      background: #f0f4ff;
      white-space: nowrap;
    }
    main {
      max-width: 960px;
      margin: 0 auto;
      padding: 16px;
    }
    .sm-hero {
      background: #ffffff;
      border: 1px solid rgba(25, 25, 112, 0.14);
      border-radius: 10px;
      padding: 14px 16px;
      margin-bottom: 16px;
      box-shadow: 0 2px 6px rgba(25, 25, 112, 0.05);
    }
    .sm-hero h1 {
      font-size: 18px;
      margin: 0 0 6px 0;
      padding-left: 10px;
      border-left: 4px solid #191970;
      line-height: 1.35;
    }
    .sm-summary {
      font-size: 12.5px;
      color: #3f4b66;
      margin: 0 0 10px 0;
    }
    .sm-nav {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .sm-pill {
      display: inline-flex;
      align-items: center;
      padding: 4px 10px;
      font-size: 12px;
      font-weight: 600;
      color: #191970;
      background: #f0f4ff;
      border: 1px solid rgba(25, 25, 112, 0.22);
      border-radius: 999px;
      text-decoration: none;
    }
    .sm-pill.is-home {
      background: #191970;
      color: #ffffff;
      border-color: #191970;
    }
    .sm-pill:hover { opacity: 0.82; }
    .sm-section {
      background: #ffffff;
      border: 1px solid rgba(25, 25, 112, 0.14);
      border-radius: 10px;
      padding: 14px 16px;
      margin-bottom: 16px;
      box-shadow: 0 2px 6px rgba(25, 25, 112, 0.05);
    }
    .sm-pref-title {
      font-size: 16px;
      margin: 0 0 12px 0;
      padding-left: 10px;
      border-left: 4px solid #191970;
      line-height: 1.35;
    }
    .sm-pref-title a {
      color: #191970;
      text-decoration: none;
    }
    .sm-pref-title a:hover { text-decoration: underline; }
    .sm-count {
      font-size: 12px;
      font-weight: 500;
      color: #5b6782;
      margin-left: 4px;
    }
    .sm-area-block {
      padding: 10px 0;
      border-top: 1px dashed rgba(25, 25, 112, 0.16);
    }
    .sm-area-block:first-of-type {
      border-top: none;
      padding-top: 2px;
    }
    .sm-area-title {
      font-size: 14px;
      margin: 0 0 8px 0;
      line-height: 1.35;
    }
    .sm-area-title a {
      color: #191970;
      text-decoration: underline;
      text-underline-offset: 2px;
    }
    .sm-spot-list {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-wrap: wrap;
      gap: 6px 12px;
    }
    .sm-spot-list li {
      font-size: 13px;
      line-height: 1.45;
    }
    .sm-spot-list a {
      color: #24345c;
      text-decoration: none;
    }
    .sm-spot-list a:hover {
      color: #191970;
      text-decoration: underline;
    }
    .sm-article-list {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .sm-article-list li {
      font-size: 13px;
      line-height: 1.45;
    }
    .sm-article-list a {
      color: #24345c;
      text-decoration: underline;
      text-underline-offset: 2px;
    }
    footer {
      text-align: center;
      padding: 14px 16px 24px 16px;
      font-size: 12px;
      color: #5b6782;
    }
    footer a {
      color: #191970;
      text-decoration: underline;
      text-underline-offset: 2px;
    }
    .pc-right-rail { display: none; }
    @media (min-width: 768px) and (min-height: 550px) {
      html {
        background: #eef2f8;
        min-height: 100%;
        overflow-x: clip;
        scrollbar-gutter: stable;
      }
      body {
        width: 500px;
        min-height: 100vh;
        margin: 0 0 0 calc(50% - 142px);
        background: #f7f9fc;
        box-shadow: 0 0 0 1px rgba(25, 25, 112, 0.08), 0 10px 30px rgba(25, 25, 112, 0.08);
        position: relative;
        overflow-x: clip;
      }
      body > header {
        position: fixed;
        top: 18px;
        left: calc(50% - 358px);
        width: 196px;
        background: #ffffff;
        border: 1px solid rgba(25, 25, 112, 0.12);
        border-radius: 14px;
        box-shadow: 0 4px 16px rgba(25, 25, 112, 0.07);
        z-index: 2500;
      }
      body > header .header-inner {
        max-width: none;
        padding: 16px 12px 14px;
        flex-direction: column;
        align-items: stretch;
        gap: 10px;
      }
      body > header .logo {
        display: flex;
        align-items: center;
        gap: 7px;
        font-size: 16px;
        font-weight: 800;
        padding: 2px 4px;
      }
      body > header .logo::before {
        content: "";
        width: 4px;
        height: 18px;
        border-radius: 2px;
        background: #191970;
        flex-shrink: 0;
      }
      body > header .header-back {
        display: flex;
        align-items: center;
        justify-content: space-between;
        min-height: 40px;
        border: none;
        border-radius: 10px;
        background: transparent;
        font-size: 13px;
        font-weight: 700;
        padding: 8px 10px;
        transition: background-color 0.15s ease, transform 0.12s ease;
      }
      body > header .header-back::after {
        content: "›";
        font-size: 15px;
        line-height: 1;
        opacity: 0.5;
      }
      body > header .header-back:hover {
        background: #f0f4ff;
        transform: translateX(2px);
      }
      main {
        max-width: none;
        padding: 14px 14px 10px;
      }
    }
    @media (min-width: 1100px) and (min-height: 550px) {
      body {
        margin: 0 0 0 calc(50% - 298px);
      }
      body > header {
        left: calc(50% - 526px);
        width: 204px;
        height: min(534px, calc(100vh - 36px));
      }
      body > header .header-inner {
        height: 100%;
      }
      #pc-right-rail.pc-right-rail {
        display: block;
        position: fixed;
        top: 18px;
        left: calc(50% + 226px);
        width: 300px;
        max-height: calc(100vh - 36px);
        overflow-y: auto;
        scrollbar-width: none;
        z-index: 2400;
      }
      #pc-right-rail.pc-right-rail::-webkit-scrollbar { display: none; }
      .pc-rail-inner { display: flex; flex-direction: column; gap: 14px; }
      .pc-rail-pr {
        font-size: 10px;
        font-weight: 700;
        letter-spacing: 0.08em;
        color: #687386;
        text-align: right;
        line-height: 1;
        margin-bottom: -8px;
        padding-right: 2px;
      }
      .pc-ad-slot {
        position: relative;
        width: 300px;
        min-height: 250px;
        background: #ffffff;
        border: 1px solid rgba(25, 25, 112, 0.10);
        border-radius: 10px;
        overflow: hidden;
        box-shadow: 0 4px 14px rgba(25, 25, 112, 0.07);
        line-height: 0;
        display: flex;
        justify-content: center;
        align-items: center;
      }
      .pc-ad-slot > a { display: block; line-height: 0; }
      .pc-ad-slot > a > img { display: block; width: 300px; height: auto; border: none !important; }
      .pc-ad-slot > img { position: absolute; width: 1px; height: 1px; opacity: 0; pointer-events: none; }
    }
  </style>
</head>
<body>
  <header>
    <div class="header-inner">
      <a href="/" class="logo">釣り行こNAVI</a>
      <a href="/" class="header-back">さかな地図トップへ</a>
    </div>
  </header>
  <main>
    <div class="sm-hero">
      <h1>${escapeHtml(shortRegion)}の釣り場一覧（サイトマップ）</h1>
      <p class="sm-summary">都道府県別・エリア別の釣り場マップ（全${prefSections.length}県・${totalAreas}エリア・${totalSpots}スポット${totalArticles > 0 ? ` / 攻略ガイド${totalArticles}記事` : ""}）への一覧ページです。最終更新：${escapeHtml(updatedDate)}</p>
      <nav class="sm-nav" aria-label="都道府県・記事メニュー">${navPillsHtml}</nav>
    </div>${prefBlocksHtml}${articlesHtml}
  </main>
  <footer>
    <div>© 釣り行こNAVI / <a href="/">トップページ（さかな地図）へ戻る</a></div>
  </footer>
  <script>
    (function() {
      var mql = window.matchMedia && window.matchMedia('(min-width: 1100px) and (min-height: 550px)');
      function mount() {
        if (!mql || !mql.matches || document.getElementById('pc-right-rail')) return;
        var rail = document.createElement('aside');
        rail.id = 'pc-right-rail';
        rail.className = 'pc-right-rail';
        rail.setAttribute('aria-label', 'スポンサーリンク');
        rail.innerHTML = '<div class="pc-rail-inner"><div class="pc-rail-pr">PR</div>'
          + '<div class="pc-ad-slot"><a href="https://px.a8.net/svt/ejp?a8mat=4BINDG+J1W4Y+4U5Q+C2O5D" rel="nofollow noopener noreferrer" target="_blank"><img border="0" width="300" height="250" alt="" src="https://www22.a8.net/svt/bgt?aid=261210580032&wid=001&eno=01&mid=s00000022571002028000&mc=1"></a><img border="0" width="1" height="1" src="https://www14.a8.net/0.gif?a8mat=4BINDG+J1W4Y+4U5Q+C2O5D" alt=""></div>'
          + '<div class="pc-ad-slot"><a href="https://px.a8.net/svt/ejp?a8mat=4BINDE+FJ21TE+4NJ4+609HT" rel="nofollow noopener noreferrer" target="_blank"><img border="0" width="300" height="250" alt="" src="https://www26.a8.net/svt/bgt?aid=261210578939&wid=001&eno=01&mid=s00000021712001009000&mc=1"></a><img border="0" width="1" height="1" src="https://www13.a8.net/0.gif?a8mat=4BINDE+FJ21TE+4NJ4+609HT" alt=""></div>'
          + '</div>';
        document.body.appendChild(rail);
      }
      mount();
      if (mql) {
        if (mql.addEventListener) mql.addEventListener('change', mount);
        else if (mql.addListener) mql.addListener(mount);
      }
    })();
  </script>
</body>
</html>
`;

    return {
        html,
        prefCount: prefSections.length,
        areaCount: totalAreas,
        spotCount: totalSpots,
        articleCount: totalArticles
    };
}

// ==========================================
// メイン実行（単県 / 複数県 / ALL / LLMS 対応）
// ==========================================
try {
    const updatedDate = getJstDate();
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });

    if (TARGET_ARG !== "LLMS" && TARGET_ARG !== "SITEMAP") {
        const availablePrefCodes = discoverPrefCodes(REGION_DIR);
        if (availablePrefCodes.length === 0) {
            throw new Error(`*_location_v2.json / *_location.json が見つかりません: ${REGION_DIR}`);
        }

        let targetPrefCodes;
        if (TARGET_ARG === "ALL") {
            targetPrefCodes = availablePrefCodes;
        } else {
            targetPrefCodes = [...new Set(
                TARGET_ARG.split(",").map(s => s.trim().toUpperCase()).filter(Boolean)
            )];
            const missing = targetPrefCodes.filter(code => !availablePrefCodes.includes(code));
            if (missing.length > 0) {
                throw new Error(
                    `指定された県のlocationファイルが見つかりません: ${missing.join(", ")}（利用可能: ${availablePrefCodes.join(", ")}）`
                );
            }
        }

        const icData = readJsonOptional(GEO_PATH, "地理・アクセスJSON");
        console.log(`スポットAI向けMarkdown生成開始（対象: ${targetPrefCodes.join(", ")} / リージョン: ${REGION_CODE}）`);

        for (const prefCode of targetPrefCodes) {
            const locationInfo = loadPrefLocationInfo(prefCode);
            const fishPath = path.join(REGION_DIR, `${prefCode}_fish.json`);
            const dictionaryPath = path.join(REGION_DIR, `${prefCode}_dictionary.json`);
            const shopPath = path.join(REGION_DIR, `${prefCode}_shop.json`);

            const fishData = readJsonOptional(fishPath, `${prefCode} 魚種JSON`);
            const dictionaryData = readJsonOptional(dictionaryPath, `${prefCode} 逆引き辞書JSON`);
            const rawShopData = readJsonOptional(shopPath, `${prefCode} 釣具店JSON`);
            const shopList = normalizeShopList(rawShopData);

            const result = buildPrefMarkdown({
                prefCode,
                locationInfo,
                fishData,
                dictionaryData,
                icData,
                shopList,
                updatedDate
            });

            const outputPath = path.join(OUTPUT_DIR, `${prefCode}.md`);
            const fishOutputPath = path.join(OUTPUT_DIR, `${prefCode}_fish.md`);

            fs.writeFileSync(outputPath, result.mainMarkdown, "utf8");
            fs.writeFileSync(fishOutputPath, result.fishMarkdown, "utf8");

            for (const areaFile of result.areaFiles) {
                fs.writeFileSync(areaFile.filePath, areaFile.content, "utf8");
            }

            console.log(`[${prefCode}] 生成完了（参照: ${locationInfo.locationFileName} / エリア分割: ${result.shouldSplitByArea ? "ON" : "OFF"}）`);
            console.log(`  正規スポット: ${result.stats.spotCount}件（${result.stats.areaCount}エリア） / 環境タグ: ${result.stats.spotsWithTags}件 / 辞書紐付け: ${result.stats.spotsWithDict}件 / 未登録: ${result.stats.spotsWithoutDictNames.length}件`);
            if (result.stats.spotsWithoutDictNames.length > 0) {
                console.log(`  辞書未登録(先頭10件): ${result.stats.spotsWithoutDictNames.slice(0, 10).join("、")}`);
            }
            console.log(`  魚種登録あり: ${result.stats.spotsWithFish}件（全${result.stats.speciesCount}種） / アクセス: ${result.stats.spotsWithAccess}件 / 釣具店: ${result.stats.spotsWithShops}件`);
            console.log(`  出力: ${outputPath}, ${fishOutputPath}${result.areaFiles.length > 0 ? `, エリア別 ${result.areaFiles.length}ファイル` : ""}`);
        }
    }

    // 実在する ai-data/*.md をスキャンしてルート直下の /llms.txt を自動更新（SITEMAP単独指定時はスキップ）
    if (TARGET_ARG !== "SITEMAP") {
        const llmsResult = buildLlmsTxt(OUTPUT_DIR, updatedDate);
        fs.writeFileSync(LLMS_OUTPUT_PATH, llmsResult.content, "utf8");
        console.log(`[LLMS] 生成完了: ${LLMS_OUTPUT_PATH}（${llmsResult.prefGroupCount}都道府県グループ / 計${llmsResult.fileCount}ファイル収録）`);
    }

    // ルート直下の静的HTMLサイトマップ /sitemap.html を自動更新（日次ワークフローの LLMS 単独実行時はスキップ）
    if (TARGET_ARG !== "LLMS") {
        const sitemapResult = buildHtmlSitemap(REGION_DIR, updatedDate);
        fs.writeFileSync(SITEMAP_HTML_OUTPUT_PATH, sitemapResult.html, "utf8");
        console.log(`[SITEMAP] 生成完了: ${SITEMAP_HTML_OUTPUT_PATH}（${sitemapResult.prefCount}県 / ${sitemapResult.areaCount}エリア / ${sitemapResult.spotCount}スポット / ${sitemapResult.articleCount}記事）`);
    }
} catch (error) {
    console.error("スポットAI向けMarkdown生成エラー:", error);
    process.exit(1);
}
