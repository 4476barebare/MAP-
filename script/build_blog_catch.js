#!/usr/bin/env node
/**
 * Muse の釣具店ブログ釣果 CSV / JSON をマスター座標解決・マージし、
 * KANTO/blog_catch.json を生成＆ normalize_catch_data.js で正規化するスクリプト
 *
 * 使い方:
 *   node script/build_blog_catch.js \
 *     --input=/tmp/muse_blog.csv \
 *     --master=/tmp/location_master.json \
 *     --out=KANTO/blog_catch.json \
 *     --patch-out=/tmp/blog_location_master_patch.json \
 *     --unresolved-out=/tmp/blog_unresolved.json
 */
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

// 一覧ページ・店舗トップ固定URLは processed_urls に登録しない（翌日以降も継続収集するため）
const LIST_ONLY_URL_PATTERNS = [
    /^https?:\/\/yokohama-fishingpiers\.jp\/[^/]+\/fishing-history\/?$/i,
    /^https?:\/\/www\.kanagawaparks\.com\/umibeturi\/fishing\/?$/i,
    /^https?:\/\/(www\.)?johshuya\.co\.jp\/information\/search\.php/i,
    /^https?:\/\/(www\.)?johshuya\.co\.jp\/shop\/(top|choka)\.php/i,
    /^https?:\/\/castingnet\.jp\/shop\/choka\.php/i
];

function parseArgs(argv) {
    const args = {
        inputs: [],
        master: '/tmp/location_master.json',
        out: path.join(ROOT_DIR, 'KANTO/blog_catch.json'),
        patchOut: '/tmp/blog_location_master_patch.json',
        unresolvedOut: '/tmp/blog_unresolved.json',
        replace: false,
        maxPerPost: 0
    };
    for (const raw of argv.slice(2)) {
        if (raw === '--replace') args.replace = true;
        else if (raw.startsWith('--input=')) args.inputs.push(raw.slice('--input='.length));
        else if (raw.startsWith('--master=')) args.master = raw.slice('--master='.length);
        else if (raw.startsWith('--out=')) args.out = path.resolve(raw.slice('--out='.length));
        else if (raw.startsWith('--patch-out=')) args.patchOut = raw.slice('--patch-out='.length);
        else if (raw.startsWith('--unresolved-out=')) args.unresolvedOut = raw.slice('--unresolved-out='.length);
        else if (raw.startsWith('--max-per-post=')) args.maxPerPost = Number(raw.slice('--max-per-post='.length)) || 0;
    }
    return args;
}

const args = parseArgs(process.argv);
if (args.inputs.length === 0) {
    console.error('❌ --input=<CSVまたはJSONのパス> を1つ以上指定してください。');
    process.exit(1);
}

function loadJsonSafe(p, fallback = null) {
    if (!p || !fs.existsSync(p)) return fallback;
    return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
}

function parseCSV(text) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        const next = text[i + 1];
        if (inQuotes) {
            if (ch === '"' && next === '"') {
                field += '"';
                i++;
            } else if (ch === '"') {
                inQuotes = false;
            } else {
                field += ch;
            }
        } else {
            if (ch === '"') {
                inQuotes = true;
            } else if (ch === ',') {
                row.push(field);
                field = '';
            } else if (ch === '\r' && next === '\n') {
                row.push(field);
                rows.push(row);
                row = [];
                field = '';
                i++;
            } else if (ch === '\n') {
                row.push(field);
                rows.push(row);
                row = [];
                field = '';
            } else {
                field += ch;
            }
        }
    }
    if (field.length > 0 || row.length > 0) {
        row.push(field);
        rows.push(row);
    }
    return rows.filter(r => r.some(c => String(c || '').trim() !== ''));
}

function normalizeUrl(rawUrl) {
    return String(rawUrl || '').trim().replace(/#.*$/, '');
}

function isListOnlyUrl(url) {
    return LIST_ONLY_URL_PATTERNS.some(re => re.test(url));
}

function formatDateSlash(rawDate) {
    const s = String(rawDate || '').trim().replace(/-/g, '/');
    const m = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})/);
    if (!m) return '';
    return `${m[1]}/${m[2].padStart(2, '0')}/${m[3].padStart(2, '0')}`;
}

function loadInputRecords(filePath) {
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) {
        console.warn(`⚠️ 入力ファイルが見つかりません（スキップ）: ${resolved}`);
        return [];
    }
    const text = fs.readFileSync(resolved, 'utf8').replace(/^\uFEFF/, '');
    if (resolved.toLowerCase().endsWith('.json')) {
        const parsed = JSON.parse(text);
        if (!Array.isArray(parsed)) {
            throw new Error(`JSON入力が配列ではありません: ${resolved}`);
        }
        return parsed.map(rec => ({
            model: String(rec.model || rec['AIモデル'] || rec['AI model'] || 'Muse').trim() || 'Muse',
            date: formatDateSlash(rec.date || rec['日時']),
            fish: String(rec.fish || rec.fishname || rec['魚種'] || '').trim(),
            area_name: String(rec.area_name || rec.place || rec['場所'] || '').trim(),
            spot_key: String(rec.spot_key || '').trim(),
            lat: rec.lat,
            lng: rec.lng,
            url: normalizeUrl(rec.url || rec.postURL || rec['投稿URL']),
            shop_name: String(rec.shop_name || rec.shopname || rec['店名'] || '').trim(),
            source: String(rec.source || 'Blog').trim() || 'Blog',
            synonym_from: rec.synonym_from ? String(rec.synonym_from).trim() : ''
        }));
    }

    const rows = parseCSV(text);
    if (rows.length < 2) return [];
    const header = rows[0].map(h => String(h || '').trim());
    const idxOf = (...names) => {
        for (const n of names) {
            const idx = header.indexOf(n);
            if (idx !== -1) return idx;
        }
        return -1;
    };

    const iModel = idxOf('AIモデル', 'AI model', 'model');
    const iDate = idxOf('日時', 'date');
    const iFish = idxOf('魚種', 'fishname', 'fish');
    const iArea = idxOf('場所', 'place', 'area_name');
    const iUrl = idxOf('投稿URL', 'postURL', 'url');
    const iShop = idxOf('店名', 'shopname', 'shop_name');

    const records = [];
    for (let r = 1; r < rows.length; r++) {
        const cols = rows[r];
        const get = (idx) => (idx >= 0 && idx < cols.length ? String(cols[idx] || '').trim() : '');
        const date = formatDateSlash(get(iDate));
        const fish = get(iFish);
        const area_name = get(iArea);
        const url = normalizeUrl(get(iUrl));
        const shop_name = get(iShop);
        const model = get(iModel) || 'Muse';
        if (!date || !fish || !area_name || !url) continue;
        records.push({
            model,
            date,
            fish,
            area_name,
            spot_key: '',
            lat: undefined,
            lng: undefined,
            url,
            shop_name,
            source: 'Blog',
            synonym_from: ''
        });
    }
    return records;
}

const locationMaster = loadJsonSafe(args.master, {
    valid_locations: {},
    place_synonyms: {},
    processed_urls: []
});

// KANTO/*_location_v2.json を自動検出して読み込み（埼玉・群馬等の追加にも自動対応）
const kantoDir = path.join(ROOT_DIR, 'KANTO');
const locV2ByKey = new Map();
const locV2ByName = new Map();

if (fs.existsSync(kantoDir)) {
    const locFiles = fs.readdirSync(kantoDir)
        .filter(f => f.endsWith('_location_v2.json'))
        .sort();
    for (const file of locFiles) {
        const pref = file.replace(/_location_v2\.json$/, '');
        const loc = loadJsonSafe(path.join(kantoDir, file), { spots: {} });
        for (const [name, v] of Object.entries(loc.spots || {})) {
            const entry = {
                pref,
                key: `${pref}:${name}`,
                name,
                lat: Number(v.lat),
                lng: Number(v.lng),
                zoom: v.zoom ?? null,
                tags: v.tags || []
            };
            locV2ByKey.set(entry.key, entry);
            if (!locV2ByName.has(name)) locV2ByName.set(name, []);
            locV2ByName.get(name).push(entry);
        }
    }
}

function resolveCoordinates(rec) {
    const rawArea = String(rec.area_name || '').trim();
    const spotKey = String(rec.spot_key || '').trim();

    // 1. spot_key が明示されており location_v2 にある場合は最優先
    if (spotKey && locV2ByKey.has(spotKey)) {
        const e = locV2ByKey.get(spotKey);
        return {
            lat: e.lat,
            lng: e.lng,
            area_name: rawArea || e.name,
            spot_key: e.key,
            coord_source: 'location_v2'
        };
    }

    // 2. Drive location_master.json の place_synonyms -> valid_locations
    const canonicalName = locationMaster.place_synonyms?.[rawArea] || rawArea;
    const masterCoords = locationMaster.valid_locations?.[canonicalName];
    if (Array.isArray(masterCoords) && masterCoords.length > 0) {
        const picked = masterCoords[Math.floor(masterCoords.length / 2)];
        if (picked && Number.isFinite(Number(picked.lat)) && Number.isFinite(Number(picked.lng))) {
            return {
                lat: Number(picked.lat),
                lng: Number(picked.lng),
                area_name: canonicalName,
                spot_key: spotKey || null,
                coord_source: 'location_master'
            };
        }
    }

    // 3. location_v2 の名前完全一致（単一候補のみ安全採用）
    if (locV2ByName.has(rawArea) && locV2ByName.get(rawArea).length === 1) {
        const e = locV2ByName.get(rawArea)[0];
        return {
            lat: e.lat,
            lng: e.lng,
            area_name: rawArea,
            spot_key: e.key,
            coord_source: 'location_v2_name'
        };
    }

    // 4. 入力レコードの補完座標（新規マスター候補）
    if (rec.lat !== undefined && rec.lng !== undefined &&
        Number.isFinite(Number(rec.lat)) && Number.isFinite(Number(rec.lng))) {
        return {
            lat: Number(rec.lat),
            lng: Number(rec.lng),
            area_name: rawArea,
            spot_key: spotKey || null,
            coord_source: 'new_master_candidate'
        };
    }

    return null;
}

// 全入力を読み込み
let inputRecords = [];
for (const inp of args.inputs) {
    inputRecords = inputRecords.concat(loadInputRecords(inp));
}

// 任意: 1記事（または施設1日）あたりの上限件数制限
if (args.maxPerPost > 0) {
    const perPostCount = new Map();
    inputRecords = inputRecords.filter(rec => {
        const postKey = `${rec.date}__${rec.url}__${rec.shop_name}`;
        const n = perPostCount.get(postKey) || 0;
        if (n >= args.maxPerPost) return false;
        perPostCount.set(postKey, n + 1);
        return true;
    });
}

const existing = args.replace ? [] : loadJsonSafe(args.out, []);
const mergedMap = new Map();

for (const item of existing) {
    const dedupKey = `${item.date}__${normalizeUrl(item.url)}__${item.fish}__${item.area_name}__${item.shop_name || ''}`;
    mergedMap.set(dedupKey, item);
}

const newMasterLocations = {};
const newPlaceSynonyms = {};
const newProcessedUrls = new Set();
const existingProcessedSet = new Set(locationMaster.processed_urls || []);
const unresolvedList = [];
let addedRecords = 0;

for (const rec of inputRecords) {
    if (!rec || !rec.url || !rec.date || !rec.fish) continue;

    const resolved = resolveCoordinates(rec);
    if (!resolved) {
        unresolvedList.push({
            date: rec.date,
            fish: rec.fish,
            area_name: rec.area_name,
            shop_name: rec.shop_name,
            url: rec.url,
            model: rec.model
        });
        continue;
    }

    if (!isListOnlyUrl(rec.url) && !existingProcessedSet.has(rec.url)) {
        newProcessedUrls.add(rec.url);
    }

    if (resolved.coord_source === 'new_master_candidate' && resolved.area_name) {
        if (!locationMaster.valid_locations?.[resolved.area_name]) {
            newMasterLocations[resolved.area_name] = [{ lat: resolved.lat, lng: resolved.lng }];
        }
    }
    if (rec.synonym_from && resolved.area_name && rec.synonym_from !== resolved.area_name) {
        if (!locationMaster.place_synonyms?.[rec.synonym_from]) {
            newPlaceSynonyms[rec.synonym_from] = resolved.area_name;
        }
    }

    const outRecord = {
        date: rec.date,
        fish: rec.fish,
        raw_fish: rec.fish,
        lat: Number(resolved.lat.toFixed(6)),
        lng: Number(resolved.lng.toFixed(6)),
        area_name: resolved.area_name,
        ...(resolved.spot_key ? { spot_key: resolved.spot_key } : {}),
        shop_name: rec.shop_name || '',
        url: rec.url,
        source: rec.source || 'Blog',
        model: rec.model || 'Muse'
    };

    const dedupKey = `${outRecord.date}__${outRecord.url}__${outRecord.fish}__${outRecord.area_name}__${outRecord.shop_name}`;
    if (!mergedMap.has(dedupKey)) {
        addedRecords++;
    }
    mergedMap.set(dedupKey, outRecord);
}

const finalRecords = [...mergedMap.values()].sort((a, b) => {
    const da = String(a.date || '');
    const db = String(b.date || '');
    if (da !== db) return db.localeCompare(da);
    const sa = String(a.shop_name || '');
    const sb = String(b.shop_name || '');
    if (sa !== sb) return sa.localeCompare(sb);
    return String(a.url || '').localeCompare(String(b.url || ''));
});

fs.mkdirSync(path.dirname(args.out), { recursive: true });
fs.writeFileSync(args.out, JSON.stringify(finalRecords, null, 2) + '\n', 'utf8');
console.log(`✅ 仮保存完了: ${args.out} (${finalRecords.length}レコード / 新規+${addedRecords} / 座標未解決:${unresolvedList.length})`);

// 既存の normalize_catch_data.js を通して fish_master.json 準拠の魚種統一・NG除外・関東圏内検証を実施
console.log('🧹 normalize_catch_data.js で正規化・検証を実行します...');
execFileSync('node', [path.join(ROOT_DIR, 'script/normalize_catch_data.js'), args.out], {
    cwd: ROOT_DIR,
    stdio: 'inherit'
});

// 正規化後に同一記事・同日内で広義魚種が合流した重複（例: セイゴ/フッコ/スズキ -> シーバス）を再重複排除
const normalizedList = loadJsonSafe(args.out, []);
const postDedupMap = new Map();
let postDedupDropped = 0;
for (const item of normalizedList) {
    const k = `${item.date}__${normalizeUrl(item.url)}__${item.fish}__${item.area_name}__${item.shop_name || ''}`;
    if (postDedupMap.has(k)) {
        postDedupDropped++;
        continue;
    }
    postDedupMap.set(k, item);
}
if (postDedupDropped > 0) {
    const dedupedList = [...postDedupMap.values()];
    fs.writeFileSync(args.out, JSON.stringify(dedupedList, null, 2) + '\n', 'utf8');
    console.log(`🔁 正規化後の重複統合: ${normalizedList.length}件 -> ${dedupedList.length}件 (重複統合: ${postDedupDropped}件)`);
}

// 未解決リストを出力（Antigravity が文脈推論で座標解決する用）
if (args.unresolvedOut) {
    fs.mkdirSync(path.dirname(path.resolve(args.unresolvedOut)), { recursive: true });
    fs.writeFileSync(args.unresolvedOut, JSON.stringify(unresolvedList, null, 2) + '\n', 'utf8');
    console.log(`📝 未解決リスト保存: ${args.unresolvedOut} (${unresolvedList.length}件)`);
}

// Drive location_master.json 向け更新差分パッチを出力
if (args.patchOut) {
    const patch = {
        generatedAt: new Date().toISOString(),
        new_valid_locations: newMasterLocations,
        new_place_synonyms: newPlaceSynonyms,
        new_processed_urls: [...newProcessedUrls]
    };
    fs.mkdirSync(path.dirname(path.resolve(args.patchOut)), { recursive: true });
    fs.writeFileSync(args.patchOut, JSON.stringify(patch, null, 2) + '\n', 'utf8');
    console.log(`📦 マスター差分パッチ保存: ${args.patchOut} (新規座標:${Object.keys(newMasterLocations).length} / 新規同義語:${Object.keys(newPlaceSynonyms).length} / 新規URL:${newProcessedUrls.size})`);
}
