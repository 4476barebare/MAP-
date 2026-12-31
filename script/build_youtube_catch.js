#!/usr/bin/env node
/**
 * 精査済み YouTube 釣果JSON をマスター座標解決・マージし、
 * KANTO/youtube_catch.json を生成＆ normalize_catch_data.js で正規化するスクリプト
 *
 * 使い方:
 *   node script/build_youtube_catch.js \
 *     --input=/tmp/yt_verified.json \
 *     --master=/tmp/location_master.json \
 *     --out=KANTO/youtube_catch.json \
 *     --patch-out=/tmp/location_master_patch.json
 */
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function parseArgs(argv) {
    const args = {
        input: '/tmp/yt_verified.json',
        master: '/tmp/location_master.json',
        out: path.join(ROOT_DIR, 'KANTO/youtube_catch.json'),
        patchOut: '/tmp/location_master_patch.json',
        replace: false
    };
    for (const raw of argv.slice(2)) {
        if (raw === '--replace') args.replace = true;
        else if (raw.startsWith('--input=')) args.input = raw.slice('--input='.length);
        else if (raw.startsWith('--master=')) args.master = raw.slice('--master='.length);
        else if (raw.startsWith('--out=')) args.out = path.resolve(raw.slice('--out='.length));
        else if (raw.startsWith('--patch-out=')) args.patchOut = raw.slice('--patch-out='.length);
    }
    return args;
}

const args = parseArgs(process.argv);

function loadJsonSafe(p, fallback = null) {
    if (!p || !fs.existsSync(p)) return fallback;
    return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
}

const locationMaster = loadJsonSafe(args.master, {
    valid_locations: {},
    place_synonyms: {},
    processed_urls: []
});

// location_v2 + dictionary の座標マップを構築
const PREFS = ['TOKYO', 'KANAGAWA', 'CHIBA', 'IBARAKI'];
const locV2ByKey = new Map();
const locV2ByName = new Map();

for (const pref of PREFS) {
    const loc = loadJsonSafe(path.join(ROOT_DIR, `KANTO/${pref}_location_v2.json`), { spots: {} });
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

function resolveCoordinates(rec) {
    const rawArea = String(rec.area_name || '').trim();
    const spotKey = String(rec.spot_key || '').trim();

    // 1. spot_key が明示されており location_v2 にある場合はそれを最優先（同名港の都道府県ズレ防止）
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
        // 複数代表座標がある場合は中央（例：鹿島灘サーフ）または先頭を使用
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
    if (Number.isFinite(Number(rec.lat)) && Number.isFinite(Number(rec.lng))) {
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

function formatDateSlash(d) {
    const s = String(d || '').trim().replace(/-/g, '/');
    return s;
}

// 入力読込
const verified = loadJsonSafe(args.input, []);
if (!Array.isArray(verified)) {
    console.error('❌ 入力JSONが配列ではありません:', args.input);
    process.exit(1);
}

const existing = args.replace ? [] : loadJsonSafe(args.out, []);
const mergedMap = new Map();

for (const item of existing) {
    const dedupKey = `${item.url}__${item.fish}__${item.area_name}`;
    mergedMap.set(dedupKey, item);
}

const newMasterLocations = {};
const newProcessedUrls = new Set();
const existingProcessedSet = new Set(locationMaster.processed_urls || []);
let addedRecords = 0;
let skippedNoCoord = 0;

for (const rec of verified) {
    if (!rec || !rec.url) continue;
    if (!existingProcessedSet.has(rec.url)) {
        newProcessedUrls.add(rec.url);
    }

    const resolved = resolveCoordinates(rec);
    if (!resolved) {
        console.warn(`⚠️ 座標解決不可のためスキップ: ${rec.area_name} (${rec.url})`);
        skippedNoCoord++;
        continue;
    }

    if (resolved.coord_source === 'new_master_candidate' && resolved.area_name) {
        if (!locationMaster.valid_locations?.[resolved.area_name]) {
            newMasterLocations[resolved.area_name] = [{ lat: resolved.lat, lng: resolved.lng }];
        }
    }

    const fishList = Array.isArray(rec.fish_list)
        ? rec.fish_list
        : (rec.fish ? [rec.fish] : []);

    const methods = Array.isArray(rec.method)
        ? rec.method.filter(Boolean)
        : (rec.method ? [String(rec.method)] : []);

    if (!String(rec.channel_name || '').trim()) {
        console.warn(`⚠️ channel_name 欠損を検知: ${rec.url}`);
    }

    for (const rawFish of fishList) {
        const f = String(rawFish || '').trim();
        if (!f) continue;

        const outRecord = {
            date: formatDateSlash(rec.date),
            date_precision: rec.date_precision || 'estimated',
            published_at: formatDateSlash(rec.published_at),
            fish: f,
            raw_fish: f,
            method: methods,
            lat: Number(resolved.lat.toFixed(6)),
            lng: Number(resolved.lng.toFixed(6)),
            area_name: resolved.area_name,
            ...(resolved.spot_key ? { spot_key: resolved.spot_key } : {}),
            access_type: rec.access_type || 'shore',
            embeddable: typeof rec.embeddable === 'boolean' ? rec.embeddable : true,
            channel_name: rec.channel_name || '',
            video_title: rec.video_title || '',
            url: rec.url,
            source: 'YouTube',
            model: 'Antigravity'
        };

        const dedupKey = `${outRecord.url}__${outRecord.fish}__${outRecord.area_name}`;
        if (!mergedMap.has(dedupKey)) {
            addedRecords++;
        }
        mergedMap.set(dedupKey, outRecord);
    }
}

const finalRecords = [...mergedMap.values()].sort((a, b) => {
    const da = String(a.date || '');
    const db = String(b.date || '');
    if (da !== db) return db.localeCompare(da);
    const pa = String(a.published_at || '');
    const pb = String(b.published_at || '');
    if (pa !== pb) return pb.localeCompare(pa);
    return String(a.url || '').localeCompare(String(b.url || ''));
});

fs.mkdirSync(path.dirname(args.out), { recursive: true });
fs.writeFileSync(args.out, JSON.stringify(finalRecords, null, 2) + '\n', 'utf8');
console.log(`✅ 仮保存完了: ${args.out} (${finalRecords.length}レコード / 新規+${addedRecords} / 座標不明スキップ:${skippedNoCoord})`);

// 既存の normalize_catch_data.js を通して fish_master.json 準拠の魚種統一・NG除外・関東圏内検証を実施
console.log('🧹 normalize_catch_data.js で正規化・検証を実行します...');
execFileSync('node', [path.join(ROOT_DIR, 'script/normalize_catch_data.js'), args.out], {
    cwd: ROOT_DIR,
    stdio: 'inherit'
});

// Drive location_master.json 向けの更新差分パッチを出力（実反映は承認後または専用ステップ）
const patch = {
    generatedAt: new Date().toISOString(),
    new_valid_locations: newMasterLocations,
    new_processed_urls: [...newProcessedUrls]
};
fs.writeFileSync(args.patchOut, JSON.stringify(patch, null, 2) + '\n', 'utf8');
console.log(`📝 Drive マスター更新パッチ出力: ${args.patchOut} (新規座標: ${Object.keys(newMasterLocations).length}件 / 新規URL: ${patch.new_processed_urls.length}件)`);
