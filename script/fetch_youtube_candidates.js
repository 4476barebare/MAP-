#!/usr/bin/env node
/**
 * YouTube Data API v3 関東釣果動画 収集＆一次判定スクリプト
 *
 * 使い方:
 *   YOUTUBE_API_KEY=... node script/fetch_youtube_candidates.js \
 *     --after=2026-12-01T00:00:00+09:00 \
 *     --before=2027-01-01T00:00:00+09:00 \
 *     --master=/tmp/location_master.json \
 *     --out=/tmp/yt_candidates.json
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

// ==========================================
// 1. CLI 引数パース
// ==========================================
function parseArgs(argv) {
    const args = {
        after: null,
        before: null,
        master: '/tmp/location_master.json',
        existing: path.join(ROOT_DIR, 'KANTO/youtube_catch.json'),
        out: '/tmp/yt_candidates.json',
        maxPerQuery: 35,
        maxCommentVideos: 140,
        force: false
    };
    for (const raw of argv.slice(2)) {
        if (raw === '--force') {
            args.force = true;
        } else if (raw.startsWith('--after=')) {
            args.after = raw.slice('--after='.length);
        } else if (raw.startsWith('--before=')) {
            args.before = raw.slice('--before='.length);
        } else if (raw.startsWith('--master=')) {
            args.master = raw.slice('--master='.length);
        } else if (raw.startsWith('--existing=')) {
            args.existing = raw.slice('--existing='.length);
        } else if (raw.startsWith('--out=')) {
            args.out = raw.slice('--out='.length);
        } else if (raw.startsWith('--max-per-query=')) {
            args.maxPerQuery = Number(raw.slice('--max-per-query='.length)) || 35;
        } else if (raw.startsWith('--max-comment-videos=')) {
            args.maxCommentVideos = Number(raw.slice('--max-comment-videos='.length)) || 140;
        }
    }
    if (!args.after) {
        const d = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
        args.after = d.toISOString();
    }
    if (!args.before) {
        args.before = new Date().toISOString();
    }
    return args;
}

const args = parseArgs(process.argv);
const API_KEY = (process.env.YOUTUBE_API_KEY || '').trim();
if (!API_KEY) {
    console.error('❌ 環境変数 YOUTUBE_API_KEY が未設定です。');
    process.exit(1);
}

// ISO8601 (UTC Z形式) へ正規化
const publishedAfterIso = new Date(args.after).toISOString();
const publishedBeforeIso = new Date(args.before).toISOString();

// ==========================================
// 2. マスターデータ読込（Drive location_master + location_v2 + dictionary）
// ==========================================
const PREFS = ['TOKYO', 'KANAGAWA', 'CHIBA', 'IBARAKI'];

function loadJsonSafe(p, fallback = null) {
    if (!p || !fs.existsSync(p)) return fallback;
    return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
}

const locationMaster = loadJsonSafe(args.master, {
    allow_keywords: [],
    ng_keywords: [],
    ng_fish: [],
    ng_locations: [],
    valid_locations: {},
    place_synonyms: {},
    processed_urls: []
});

const existingYoutubeCatch = loadJsonSafe(args.existing, []);

// zoom 付き有料施設（除外しない対象）および全スポット別称インデックス構築
const zoomAllowedPaidFacilities = new Set();
const locationV2Entries = [];

for (const pref of PREFS) {
    const loc = loadJsonSafe(path.join(ROOT_DIR, `KANTO/${pref}_location_v2.json`), { spots: {} });
    const dict = loadJsonSafe(path.join(ROOT_DIR, `KANTO/${pref}_dictionary.json`), {});
    for (const [name, v] of Object.entries(loc.spots || {})) {
        const tags = v.tags || [];
        const isPaid = tags.includes('有料施設');
        const hasZoom = v.zoom !== undefined && v.zoom !== null;
        if (isPaid && hasZoom) {
            zoomAllowedPaidFacilities.add(name);
        }
        const d = dict[name] || {};
        locationV2Entries.push({
            pref,
            key: `${pref}:${name}`,
            name,
            lat: v.lat,
            lng: v.lng,
            zoom: v.zoom ?? null,
            isPaid,
            hasZoom,
            tags,
            desc: d.description || ''
        });
    }
}

const processedUrls = new Set([
    ...(Array.isArray(locationMaster.processed_urls) ? locationMaster.processed_urls : []),
    ...(Array.isArray(existingYoutubeCatch) ? existingYoutubeCatch.map(r => r.url).filter(Boolean) : [])
]);

// ==========================================
// 3. 関東網羅クエリ（海域・zoom対象有料施設・内陸淡水・河川汽水・沿岸ボート）
//    合計24クエリ（1日の search.list 独立枠100回のうち24%のみ使用）
// ==========================================
const SEARCH_QUERIES = [
    // 東京湾奥・東京
    { category: 'salt_tokyo', q: '若洲海浜公園 OR 豊洲ぐるり公園 OR 葛西臨海公園 OR 暁ふ頭 釣り' },
    { category: 'salt_tokyo', q: '東京湾奥 釣り OR 東海ふ頭公園 OR 城南島 OR お台場 ハゼ OR シーバス OR サビキ' },
    { category: 'river_tokyo', q: '旧江戸川 OR 荒川 OR 多摩川 OR 小名木川 OR 隅田川 釣り シーバス OR ハゼ OR チニング' },

    // 神奈川（無料＋zoom対象3施設）
    { category: 'salt_kanagawa', q: '東扇島西公園 OR ふれーゆ裏 OR 杉田臨海緑地 OR うみかぜ公園 釣り' },
    { category: 'facility_zoom', q: '本牧海づり施設 OR 大黒海づり施設 OR 磯子海づり施設 OR オリジナルメーカー海づり公園 OR 鹿島釣り園 釣り' },
    { category: 'salt_kanagawa', q: '三浦半島 OR 城ヶ島 OR 横須賀 釣り 釣果' },
    { category: 'salt_kanagawa', q: '西湘サーフ OR 国府津 OR 湘南 OR 江ノ島 OR 真鶴 OR 大磯港 釣り' },
    { category: 'river_kanagawa', q: '鶴見川 OR 相模川 OR 平潟湾 釣り ハゼ OR シーバス OR 小物' },

    // 千葉（内房・外房・南房総・銚子）
    { category: 'salt_chiba', q: '内房 OR 木更津 OR 富津 OR 検見川浜 OR 浦安 釣り 釣果' },
    { category: 'salt_chiba', q: '館山 OR 南房総 OR 野島崎 OR 乙浜 OR 金谷 釣り' },
    { category: 'salt_chiba', q: '外房 OR 勝浦 OR 興津港 OR 鴨川 OR 小湊 釣り アジング OR カマス OR サビキ' },
    { category: 'salt_chiba', q: '銚子港 OR 飯岡港 OR 九十九里 OR 波崎新港 釣り 釣果' },

    // 茨城（鹿島・大洗・那珂湊・日立・北茨城）
    { category: 'salt_ibaraki', q: '鹿島灘サーフ OR 鉾田サーフ OR 神栖サーフ OR 大洗サンビーチ 釣り ヒラメ OR シーバス OR 青物' },
    { category: 'salt_ibaraki', q: '鹿島港 OR 大洗港 OR 那珂湊 OR 日立港 OR 大津港 OR 久慈漁港 釣り' },

    // 東京湾ボートシーバス（沿岸・運河・穴撃ち判定用）
    { category: 'coastal_boat', q: '東京湾 ボートシーバス OR 湾奥 ボートシーバス 釣行' },

    // 内陸・淡水（バス・ナマズ・ウナギ・フナ・ヘラブナ・コイ・小物）
    { category: 'fresh_bass_ibarakichiba', q: '霞ヶ浦 OR 北浦 OR 利根川 OR 鰐川 バス釣り' },
    { category: 'fresh_bass_chiba', q: '亀山湖 OR 亀山ダム OR 高滝湖 OR 印旛沼 OR 将監川 OR 長門川 バス釣り' },
    { category: 'fresh_bass_kanagawatokyo', q: '相模湖 OR 津久井湖 OR 多摩川 OR 荒川 バス釣り' },
    { category: 'fresh_catfish_eel', q: '関東 OR 埼玉 OR 千葉 OR 茨城 OR 東京 ナマズ釣り OR ウナギ釣り' },
    { category: 'fresh_carp_crucian', q: '霞ヶ浦 OR 北浦 OR 北利根川 OR 利根川 OR 印旛沼 OR 荒川 ヘラブナ釣り OR フナ釣り' },
    { category: 'fresh_smallfish', q: '関東 OR 埼玉 OR 千葉 OR 茨城 OR 神奈川 小物釣り OR コイ釣り OR タナゴ釣り' },
    { category: 'fresh_river_saitama', q: 'びん沼川 OR 荒川 OR 江戸川 OR 小貝川 OR 牛久沼 釣り' },
    { category: 'salt_general_kanto', q: '関東 おかっぱり 釣果 サビキ OR アジング OR メバリング OR カサゴ' },
    { category: 'salt_general_kanto2', q: '東京湾 堤防釣り 釣果 アジ OR イワシ OR タチウオ OR クロダイ OR メジナ' }
];

// ==========================================
// 4. 判定ヘルパー（秘匿・アンチ・NG施設・総集編・他県）
// ==========================================
const SECRECY_PATTERNS = [
    /釣り場(?:の)?(?:名称|名前|場所).{0,12}(?:控え|書かない|伏せ|非公開|ご遠慮|お控え|NG)/i,
    /場所(?:の)?(?:特定|名称|名前).{0,12}(?:控え|書かない|伏せ|非公開|ご遠慮|お控え|NG)/i,
    /コメント欄.{0,20}(?:釣り場|場所|ポイント).{0,15}(?:控え|書かない|禁止|ご遠慮|お控え)/i,
    /ポイント(?:の)?(?:特定|公開|名前).{0,12}(?:控え|非公開|ご遠慮|NG)/i,
    /釣り場は非公開|場所非公開|ポイントは非公開|場所の質問.{0,10}(?:控え|お答えできません)/i
];

const ANTI_COMMENT_PATTERNS = [
    /場所晒|晒すな|荒れる|特定するな|消せ|モザイク|釣り禁にな|公開するな|教えるな/i
];

const COMPILATIONS_PATTERNS = [
    /総集編|振り返り|振り返る|年間まとめ|1年まとめ|今年の釣果まとめ|202\d年まとめ|ベスト\d+|ランキングTOP|釣り場\d+選/i
];

const NON_FISHING_PATTERNS = [
    /不動産|怪談朗読|釣り査定|コミケ|花火劇場|ライブカメラ|LIVEカメラ|ゲームを作りました|ゲームを開発|釣具屋が潰れ|魚市場.*朝市|おさかな市場.*買い出し/i
];

const OUTSIDE_KANTO_PATTERNS = [
    /北海道|青森|岩手|宮城|秋田|山形|福島県|新潟|富山|石川|福井|長野|岐阜|静岡県|静岡|愛知県|名古屋|三重|滋賀|琵琶湖|京都|大阪湾|大阪|兵庫|明石|和歌山|鳥取|島根|岡山|広島|山口|徳島|香川|愛媛|高知|福岡|佐賀|長崎|熊本|大分|宮崎|鹿児島|沖縄|遠州灘|浜名湖|駿河湾|伊豆大島|東伊豆|西伊豆|南伊豆|熱海|沼津|伊東|小名浜|淀川|大江川|五三川|旧吉野川/
];

const KANTO_HINT_PATTERNS = [
    /東京湾|東京|神奈川|横浜|川崎|横須賀|三浦|城ヶ島|湘南|江ノ島|西湘|国府津|小田原|真鶴|相模湖|津久井湖|相模川|鶴見川|多摩川|荒川|江戸川|隅田川|小名木川|京浜運河|若洲|豊洲|葛西|東海ふ頭|お台場|東扇島|ふれーゆ|本牧|大黒|磯子|杉田|うみかぜ|千葉|内房|外房|南房総|房総|館山|野島崎|勝浦|興津|鴨川|銚子|飯岡|九十九里|木更津|富津|検見川|浦安|亀山湖|亀山ダム|高滝|印旛|将監川|長門川|茨城|鹿島|大洗|那珂湊|日立|大津港|久慈|波崎|霞ヶ浦|霞ケ浦|北浦|北利根|利根川|牛久沼|小貝川|埼玉|びん沼|群馬|栃木|関東/
];

function matchesAny(text, patterns) {
    return patterns.some(re => re.test(text));
}

function isAllowedPaidFacility(text) {
    for (const kw of (locationMaster.allow_keywords || [])) {
        if (kw && text.includes(kw)) return true;
    }
    for (const name of zoomAllowedPaidFacilities) {
        if (text.includes(name) || text.includes(name.replace('海釣り', '海づり'))) return true;
    }
    return false;
}

function isNgPaidFacility(text) {
    if (isAllowedPaidFacility(text)) return false;
    for (const kw of (locationMaster.ng_keywords || [])) {
        if (kw && text.includes(kw)) return true;
    }
    // 一般的な有料管理釣り場ワード
    if (/エリアトラウト|管理釣り場|管釣り|釣堀|釣り堀|海上釣堀|へら管理池|流源湖|前山の池/.test(text)) {
        return true;
    }
    return false;
}

function findMasterSpotHints(text) {
    const hints = [];
    // 1. location_master place_synonyms & valid_locations
    for (const [syn, canonical] of Object.entries(locationMaster.place_synonyms || {})) {
        if (syn.length >= 2 && text.includes(syn)) {
            hints.push({ source: 'master_synonym', matched: syn, canonical });
        }
    }
    for (const name of Object.keys(locationMaster.valid_locations || {})) {
        if (name.length >= 2 && text.includes(name)) {
            hints.push({ source: 'master_valid', matched: name, canonical: name });
        }
    }
    // 2. location_v2
    for (const spot of locationV2Entries) {
        if (spot.name.length >= 2 && text.includes(spot.name)) {
            hints.push({
                source: 'location_v2',
                matched: spot.name,
                canonical: spot.key,
                isPaid: spot.isPaid,
                hasZoom: spot.hasZoom
            });
        }
    }
    // 重複除去して上位10件
    const seen = new Set();
    return hints.filter(h => {
        const k = `${h.source}:${h.canonical}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
    }).slice(0, 10);
}

// ==========================================
// 5. YouTube Data API v3 クライアント
// ==========================================
let apiStats = { searchCalls: 0, videoCalls: 0, commentCalls: 0 };

async function ytApiGet(endpoint, params) {
    const u = new URL(`https://www.googleapis.com/youtube/v3/${endpoint}`);
    for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
    }
    u.searchParams.set('key', API_KEY);

    const res = await fetch(u.toString(), {
        headers: { Accept: 'application/json' }
    });
    if (!res.ok) {
        const text = await res.text();
        throw new Error(`YouTube API ${endpoint} HTTP ${res.status}: ${text.slice(0, 300)}`);
    }
    return res.json();
}

async function main() {
    console.log(`🎣 YouTube Data API v3 収集開始`);
    console.log(`   期間: ${publishedAfterIso} 〜 ${publishedBeforeIso}`);
    console.log(`   既処理URL数: ${processedUrls.size} / zoom有料許可: ${[...zoomAllowedPaidFacilities].join(', ')}`);

    // Step 1: search.list
    const foundMap = new Map(); // videoId -> { categories: Set }
    for (const sq of SEARCH_QUERIES) {
        try {
            apiStats.searchCalls++;
            const data = await ytApiGet('search', {
                part: 'id',
                type: 'video',
                q: sq.q,
                regionCode: 'JP',
                relevanceLanguage: 'ja',
                publishedAfter: publishedAfterIso,
                publishedBefore: publishedBeforeIso,
                maxResults: args.maxPerQuery,
                order: 'relevance'
            });
            for (const item of (data.items || [])) {
                const vid = item?.id?.videoId;
                if (!vid) continue;
                if (!foundMap.has(vid)) {
                    foundMap.set(vid, { categories: new Set([sq.category]) });
                } else {
                    foundMap.get(vid).categories.add(sq.category);
                }
            }
        } catch (err) {
            console.warn(`⚠️ 検索失敗 [${sq.category}]: ${err.message}`);
        }
    }

    const allIds = [...foundMap.keys()];
    console.log(`🔎 ユニーク動画ID発見: ${allIds.length}件 (${apiStats.searchCalls}検索)`);

    // 既処理URLのスキップ
    const targetIds = args.force
        ? allIds
        : allIds.filter(id => !processedUrls.has(`https://www.youtube.com/watch?v=${id}`));
    console.log(`📦 新規対象動画ID: ${targetIds.length}件`);

    // Step 2: videos.list (50件ずつ一括取得)
    const videoDetails = [];
    for (let i = 0; i < targetIds.length; i += 50) {
        const batch = targetIds.slice(i, i + 50);
        apiStats.videoCalls++;
        const data = await ytApiGet('videos', {
            part: 'snippet,contentDetails,statistics,status',
            id: batch.join(',')
        });
        for (const v of (data.items || [])) {
            videoDetails.push(v);
        }
    }
    console.log(`📄 動画詳細取得完了: ${videoDetails.length}件 (${apiStats.videoCalls}ユニット)`);

    // Step 3: 一次スクリーニング
    const filtered = [];
    const dropCounts = {
        nonFishing: 0,
        outsideKanto: 0,
        ngPaidFacility: 0,
        compilation: 0,
        noKantoHint: 0
    };

    for (const v of videoDetails) {
        const sn = v.snippet || {};
        const title = sn.title || '';
        const desc = sn.description || '';
        const tags = Array.isArray(sn.tags) ? sn.tags : [];
        const combined = `${title}\n${desc}\n${tags.join(' ')}`;

        if (matchesAny(title, NON_FISHING_PATTERNS)) {
            dropCounts.nonFishing++;
            continue;
        }
        if (matchesAny(title, COMPILATIONS_PATTERNS)) {
            dropCounts.compilation++;
            continue;
        }
        if (!matchesAny(combined, KANTO_HINT_PATTERNS)) {
            dropCounts.noKantoHint++;
            continue;
        }
        // タイトルに明確な他県名があり、かつタイトルに関東語がない場合は除外
        if (matchesAny(title, OUTSIDE_KANTO_PATTERNS) && !matchesAny(title, KANTO_HINT_PATTERNS)) {
            dropCounts.outsideKanto++;
            continue;
        }
        // zoom対象外の有料施設は除外
        if (isNgPaidFacility(title) || (isNgPaidFacility(desc.slice(0, 400)) && !isAllowedPaidFacility(combined))) {
            dropCounts.ngPaidFacility++;
            continue;
        }

        const descSecrecy = matchesAny(desc, SECRECY_PATTERNS);
        const titleBousho = /某所|秘密のポイント|場所非公開/.test(title);
        const cats = [...(foundMap.get(v.id)?.categories || [])];
        const spotHints = findMasterSpotHints(`${title}\n${desc.slice(0, 800)}\n${tags.join(' ')}`);

        filtered.push({
            videoId: v.id,
            url: `https://www.youtube.com/watch?v=${v.id}`,
            publishedAt: sn.publishedAt,
            channelId: sn.channelId,
            channelTitle: sn.channelTitle,
            title,
            description: desc.slice(0, 1500),
            tags: tags.slice(0, 20),
            duration: v.contentDetails?.duration || '',
            viewCount: Number(v.statistics?.viewCount || 0),
            commentCount: Number(v.statistics?.commentCount || 0),
            embeddable: typeof v.status?.embeddable === 'boolean' ? v.status.embeddable : true,
            queryCategories: cats,
            spotHints,
            authorSecrecyFlag: descSecrecy,
            titleBoushoFlag: titleBousho,
            thirdPartyAntiFlag: false,
            authorComments: [],
            topThirdPartyComments: []
        });
    }

    console.log(`🧹 一次フィルタ通過: ${filtered.length}件 (除外内訳: ${JSON.stringify(dropCounts)})`);

    // 再生数＋コメント数＋スポットヒント有無で優先ソートしてコメント取得上限内に収める
    filtered.sort((a, b) => {
        const scoreA = (a.spotHints.length > 0 ? 10000 : 0) + Math.min(a.viewCount, 50000);
        const scoreB = (b.spotHints.length > 0 ? 10000 : 0) + Math.min(b.viewCount, 50000);
        return scoreB - scoreA;
    });

    // Step 4: commentThreads.list で投稿者本人 vs アンチコメントをID完全一致で判別
    const commentTargets = filtered
        .filter(v => v.commentCount > 0)
        .slice(0, args.maxCommentVideos);

    console.log(`💬 コメント欄取得＆投稿者ID照合開始: ${commentTargets.length}動画`);
    let commentErrors = 0;

    for (const v of commentTargets) {
        try {
            apiStats.commentCalls++;
            const data = await ytApiGet('commentThreads', {
                part: 'snippet,replies',
                videoId: v.videoId,
                maxResults: 40,
                order: 'relevance',
                textFormat: 'plainText'
            });

            const authorTexts = [];
            const thirdPartyTexts = [];

            for (const thread of (data.items || [])) {
                const top = thread?.snippet?.topLevelComment?.snippet;
                if (top) {
                    const cAuthorId = top.authorChannelId?.value || '';
                    const cText = (top.textDisplay || '').trim();
                    const isAuthor = cAuthorId && cAuthorId === v.channelId;
                    if (isAuthor) {
                        authorTexts.push({ role: 'author_top', text: cText.slice(0, 400) });
                        if (matchesAny(cText, SECRECY_PATTERNS)) {
                            v.authorSecrecyFlag = true;
                        }
                    } else if (cText) {
                        const isAnti = matchesAny(cText, ANTI_COMMENT_PATTERNS);
                        if (isAnti) v.thirdPartyAntiFlag = true;
                        thirdPartyTexts.push({
                            author: top.authorDisplayName || '',
                            isAnti,
                            text: cText.slice(0, 250)
                        });
                    }
                }

                // 返信コメントもチェック（投稿者が「場所は控えてください」と返信しているケースを捕捉）
                for (const rep of (thread?.replies?.comments || [])) {
                    const rs = rep?.snippet;
                    if (!rs) continue;
                    const rAuthorId = rs.authorChannelId?.value || '';
                    const rText = (rs.textDisplay || '').trim();
                    const isAuthor = rAuthorId && rAuthorId === v.channelId;
                    if (isAuthor) {
                        authorTexts.push({ role: 'author_reply', text: rText.slice(0, 400) });
                        if (matchesAny(rText, SECRECY_PATTERNS)) {
                            v.authorSecrecyFlag = true;
                        }
                    }
                }
            }

            v.authorComments = authorTexts.slice(0, 10);
            // AI判定用に、釣果・魚種・日付・場所・釣り禁ヒントがありそうな第三者コメントを上位8件保持（アンチはフラグ付き）
            const relevantThird = thirdPartyTexts.filter(c =>
                /釣れ|cm|センチ|匹|本|アジ|イワシ|サバ|シーバス|ヒラメ|マゴチ|カサゴ|メバル|メジナ|クロダイ|チヌ|タチウオ|ハゼ|バス|ナマズ|ヘラ|コイ|昨日|先週|禁止|釣り禁|港|堤防|サーフ|川|湖|仕掛け|ワーム|ルアー|サビキ/.test(c.text) || c.isAnti
            );
            v.topThirdPartyComments = (relevantThird.length > 0 ? relevantThird : thirdPartyTexts).slice(0, 8);
        } catch (err) {
            commentErrors++;
            // コメント無効動画（commentsDisabled 403）は正常スキップ
            if (!String(err.message).includes('commentsDisabled')) {
                console.warn(`⚠️ コメント取得失敗 [${v.videoId}]: ${err.message.slice(0, 120)}`);
            }
        }
    }

    const output = {
        generatedAt: new Date().toISOString(),
        window: { after: publishedAfterIso, before: publishedBeforeIso },
        apiUsage: apiStats,
        stats: {
            uniqueSearchIds: allIds.length,
            newIds: targetIds.length,
            fetchedDetails: videoDetails.length,
            passedFilter: filtered.length,
            authorSecrecyFlagged: filtered.filter(v => v.authorSecrecyFlag).length,
            thirdPartyAntiOnly: filtered.filter(v => !v.authorSecrecyFlag && v.thirdPartyAntiFlag).length,
            commentErrors,
            dropCounts
        },
        candidates: filtered
    };

    fs.writeFileSync(args.out, JSON.stringify(output, null, 2) + '\n', 'utf8');
    console.log(`\n✅ 候補ファイル出力完了: ${args.out}`);
    console.log(`📊 集計:`, JSON.stringify(output.stats));
    console.log(`📊 API消費: search=${apiStats.searchCalls}/100, videos+comments=${apiStats.videoCalls + apiStats.commentCalls}/10000`);
}

main().catch(err => {
    console.error('❌ 致命エラー:', err);
    process.exit(1);
});
