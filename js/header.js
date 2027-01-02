// ==========================================
// ★ 投稿モード・記事ページ共通 簡易魚種マスター（header.js）
//   ※ 通常マップ・スポット詳細・SNS釣果の読み込み描画は事前フィルター済みのため無変換。
//   ※ 投稿モード（選択肢・周囲3m重複判定）と記事ページ（絞り込み・照合）のみここを参照する。
// ==========================================
(function initCommonFishMaster() {
  // 投稿モードのプルダウン選択肢（スポット魚種ピンと同一表記）
  const POST_LIST = [
    'アジ', 'イワシ', 'サバ', 'シロギス', 'ハゼ',
    'スズキ', 'フッコ', 'セイゴ', 'クロダイ', 'キビレ',
    'メバル', 'カサゴ', 'ソイ', 'アイナメ', 'メジナ',
    'カレイ', 'ヒラメ', 'マゴチ', 'イシモチ', 'アナゴ',
    'ウミタナゴ', 'カワハギ', 'サヨリ', 'コノシロ', 'サッパ',
    'タチウオ', 'カマス', 'アオリイカ', 'ヒイカ', 'コウイカ',
    'シリヤケイカ', 'ワカシ', 'イナダ', 'ワラサ', 'ブリ',
    'カンパチ', 'ショゴ', 'ソウダガツオ', 'サワラ', 'マダイ',
    'イシダイ', 'メゴチ', 'ボラ', 'ウナギ',
    'バス', 'マブナ', 'ヘラブナ', 'コイ', 'オイカワ',
    'クチボソ', 'モロコ', 'ウグイ', 'カワムツ', 'ニゴイ',
    'アユ', 'テナガエビ', 'タナゴ', 'ワカサギ', 'ニジマス'
  ];

  // 広義代表名 -> グループ内表記（別名・成長段階・近縁種）
  // data/fish_master.json の groups 定義と同期
  const GROUP_DICT = {
    'シーバス': ['シーバス', 'スズキ', 'フッコ', 'セイゴ', 'マルスズキ', 'タイリクスズキ'],
    'クロダイ': ['クロダイ', '黒鯛', 'チヌ', 'カイズ', 'チンチン'],
    'ブラックバス': ['ブラックバス', 'バス', 'ラージマウスバス', 'スモールマウスバス', 'コクチバス', 'オオクチバス'],
    'フナ': ['フナ', 'マブナ', 'ギンブナ', 'キンブナ'],
    'ヘラブナ': ['ヘラブナ', 'ヘラ'],
    'シロギス': ['シロギス', 'キス', 'ピンギス'],
    'オイカワ': ['オイカワ', 'ヤマベ'],
    'クチボソ': ['クチボソ', 'モツゴ'],
    'トラウト': ['トラウト', 'ニジマス', 'レインボートラウト', 'ブラウントラウト', 'エリアトラウト'],
    'アジ': ['アジ', 'マアジ', 'マルアジ', 'メアジ', 'ムロアジ', 'オキアジ', 'イトヒキアジ', '豆アジ', '小アジ', '尺アジ'],
    'イワシ': ['イワシ', 'マイワシ', 'カタクチイワシ', 'ウルメイワシ', 'シコイワシ', 'カタボシイワシ'],
    'サバ': ['サバ', 'マサバ', 'ゴマサバ', '小サバ'],
    'ヒラメ': ['ヒラメ', 'ソゲ'],
    'カレイ': ['カレイ', 'マコガレイ', 'イシガレイ', 'ヌマガレイ', 'ホシガレイ', 'メイタガレイ', 'ムシガレイ'],
    'メバル': ['メバル', 'アカメバル', 'クロメバル', 'シロメバル'],
    'ソイ': ['ソイ', 'クロソイ', 'ムラソイ', 'ベッコウゾイ'],
    'カサゴ': ['カサゴ', 'ガシラ', 'アラカブ'],
    'メジナ': ['メジナ', 'グレ', 'コッパメジナ'],
    'ワカシ': ['ワカシ', 'ツバス'],
    'イナダ': ['イナダ', 'ハマチ'],
    'ワラサ': ['ワラサ', 'メジロ', 'サンパク'],
    'ブリ': ['ブリ'],
    'カンパチ': ['カンパチ', 'ショゴ', 'シオ'],
    'ソウダガツオ': ['ソウダガツオ', 'ソウダカツオ', 'ソーダカツオ', 'ソウダ', 'マルソウダ', 'ヒラソウダ', 'カツオ', 'ホンガツオ', '本ガツオ'],
    'スマ': ['スマ', 'スマガツオ', 'スマカツオ', 'ヤイト'],
    'カマス': ['カマス', 'アカカマス', 'ヤマトカマス', 'ミズカマス'],
    'サワラ': ['サワラ', 'サゴシ'],
    'イシダイ': ['イシダイ', 'シマダイ', 'サンバソウ'],
    'マダイ': ['マダイ', '真鯛', 'タイ', 'チャリコ'],
    'タチウオ': ['タチウオ', '太刀魚'],
    'ハゼ': ['ハゼ', 'マハゼ', 'ウロハゼ', 'デキハゼ', 'ダボハゼ', 'サビハゼ', 'イトヒキハゼ'],
    'ベラ': ['ベラ', 'キュウセン', 'ササノハベラ'],
    'ホウボウ': ['ホウボウ'],
    'マゴチ': ['マゴチ', 'コチ'],
    'アオリイカ': ['アオリイカ', 'ミズイカ', 'モイカ'],
    'コノシロ': ['コノシロ', 'コハダ', 'シンコ'],
    'ウグイ': ['ウグイ', 'マルタウグイ', 'マルタ'],
    'タコ': ['タコ', 'マダコ']
  };

  // 別名・子魚種 -> 広義代表名 の逆引きマップを自動生成
  const BROAD_MAP = {};
  Object.keys(GROUP_DICT).forEach((broadName) => {
    BROAD_MAP[broadName] = broadName;
    GROUP_DICT[broadName].forEach((alias) => {
      if (alias) BROAD_MAP[alias] = broadName;
    });
  });

  function cleanFishText(name) {
    return String(name || '')
      .replace(/\u3000/g, ' ')
      .replace(/（.*?）|\(.*?\)/g, '')
      .trim();
  }

  // 任意の魚種名を広義代表名へ正規化（例: スズキ/フッコ/セイゴ -> シーバス, バス -> ブラックバス）
  function toBroadFishName(name) {
    const cleaned = cleanFishText(name);
    if (!cleaned) return '';
    return BROAD_MAP[cleaned] || cleaned;
  }

  // 複数区切り文字（・,、／/）を分解して広義代表名セットを返す
  function toBroadFishSet(name) {
    const cleaned = cleanFishText(name);
    const result = new Set();
    if (!cleaned) return result;
    result.add(toBroadFishName(cleaned));
    cleaned.split(/[・,、／/]/).forEach((part) => {
      const p = part.trim();
      if (p) result.add(toBroadFishName(p));
    });
    return result;
  }

  // 2つの魚種名が同一グループか判定（投稿3m重複チェック・記事ページ絞り込み用）
  function isSameFishGroup(nameA, nameB) {
    if (!nameA || !nameB) return false;
    const setA = toBroadFishSet(nameA);
    const setB = toBroadFishSet(nameB);
    for (const v of setA) {
      if (setB.has(v)) return true;
    }
    return false;
  }

  // 指定魚種が属するグループの全表記配列を返す（記事ページ照合用）
  function getFishGroupMembers(name) {
    const broad = toBroadFishName(name);
    if (!broad) return [];
    return GROUP_DICT[broad] ? GROUP_DICT[broad].slice() : [broad];
  }

  // data/fish_master.json の fish_habitat (fresh + brackish_fresh) と同期
  // 一覧モーダル場所別モードで海・河口と内陸・淡水を分離するために使用
  const FRESHWATER_FISH_SET = new Set([
    'ブラックバス', 'バス', 'ヘラブナ', 'ヘラ', 'フナ', 'マブナ', 'コイ',
    'ナマズ', 'アメリカナマズ', 'ブルーギル',
    'トラウト', 'ニジマス', 'ヤマメ', 'イワナ', 'ヒメマス', 'ワカサギ',
    'オイカワ', 'クチボソ', 'モロコ', 'カワムツ', 'ニゴイ', 'タナゴ', 'アユ',
    'ソウギョ', 'アオウオ', 'ハクレン', 'ハス', 'ダントウボウ', 'ヒガイ',
    'ヨシノボリ', 'ライギョ', 'カムルチー', 'ドジョウ', 'カジカ',
    'テナガエビ', 'ウグイ', 'ウナギ'
  ]);

  function isFreshwaterCatchFish(name) {
    const cleaned = cleanFishText(name);
    if (!cleaned) return false;
    if (FRESHWATER_FISH_SET.has(cleaned)) return true;
    const broad = toBroadFishName(cleaned);
    return !!(broad && FRESHWATER_FISH_SET.has(broad));
  }

  window.POST_FISH_LIST = POST_LIST;
  window.FISH_GROUP_DICTIONARY = GROUP_DICT;
  window.FISH_BROAD_MAP = BROAD_MAP;
  window.FISH_HABITAT_FRESH_SET = FRESHWATER_FISH_SET;
  window.toBroadFishName = toBroadFishName;
  window.isSameFishGroup = isSameFishGroup;
  window.getFishGroupMembers = getFishGroupMembers;
  window.isFreshwaterCatchFish = isFreshwaterCatchFish;
})();

// ==========================================
// ★ SNS釣果データ (integrated_catch.json) 取得＆ヘッダーモーダル一覧表示
// ==========================================
window.snsCatchData = window.snsCatchData || [];
window.isSnsCatchLoaded = window.isSnsCatchLoaded || false;
window._isSnsCatchLoading = window._isSnsCatchLoading || false;
window._snsCatchDataCache = window._snsCatchDataCache || {};
window._snsCatchPromises = window._snsCatchPromises || {};

// SNS釣果データ取得関数（ヘッダー・記事ページ共通）
window.loadSnsCatchData = function(regionCode) {
  const targetRegion = regionCode || window.currentRegion || 'KANTO';

  if (Object.prototype.hasOwnProperty.call(window._snsCatchDataCache, targetRegion)) {
    window.snsCatchData = window._snsCatchDataCache[targetRegion];
    window.isSnsCatchLoaded = true;
    window._isSnsCatchLoading = false;
    window._snsCatchActiveRegion = targetRegion;
    return Promise.resolve(window.snsCatchData);
  }

  if (window._snsCatchPromises[targetRegion]) {
    return window._snsCatchPromises[targetRegion];
  }

  const url = `/${targetRegion}/integrated_catch.json`;
  window._isSnsCatchLoading = true;
  window._snsCatchActiveRegion = targetRegion;

  const promise = fetch(url, { priority: 'low' })
    .then(res => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    })
    .then(data => {
      const items = Array.isArray(data) ? data : [];
      window._snsCatchDataCache[targetRegion] = items;

      if (window._snsCatchActiveRegion === targetRegion) {
        window.snsCatchData = items;
        window.isSnsCatchLoaded = true;
      }
      return items;
    })
    .catch(err => {
      console.warn('SNS釣果データの読み込みスキップ:', err);
      return [];
    })
    .finally(() => {
      delete window._snsCatchPromises[targetRegion];
      if (window._snsCatchActiveRegion === targetRegion) {
        window._isSnsCatchLoading = false;
      }
    });

  window._snsCatchPromises[targetRegion] = promise;
  window._snsCatchPromise = promise;
  return promise;
};


// ==========================================
// ★ YouTube直近30日釣果データ (/ai-data/{REGION}_youtube_recent.json) 取得＆SNS統合ヘルパー
//   ※ window.loadSnsCatchData() は記事ページ (fish_article.js) 互換のため X/Meta 専用のまま維持
// ==========================================
window.youtubeRecentData = window.youtubeRecentData || [];
window.isYoutubeRecentLoaded = window.isYoutubeRecentLoaded || false;
window._youtubeRecentCache = window._youtubeRecentCache || {};
window._youtubeRecentPromises = window._youtubeRecentPromises || {};

window.loadYoutubeRecentData = function(regionCode) {
  const targetRegion = regionCode || window.currentRegion || 'KANTO';

  if (Object.prototype.hasOwnProperty.call(window._youtubeRecentCache, targetRegion)) {
    window.youtubeRecentData = window._youtubeRecentCache[targetRegion];
    window.isYoutubeRecentLoaded = true;
    return Promise.resolve(window.youtubeRecentData);
  }

  if (window._youtubeRecentPromises[targetRegion]) {
    return window._youtubeRecentPromises[targetRegion];
  }

  const url = `/ai-data/${targetRegion}_youtube_recent.json`;
  const promise = fetch(url, { priority: 'low' })
    .then(res => {
      if (res.status === 404) return [];
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    })
    .then(data => {
      const items = Array.isArray(data) ? data : [];
      window._youtubeRecentCache[targetRegion] = items;
      window.youtubeRecentData = items;
      window.isYoutubeRecentLoaded = true;
      return items;
    })
    .catch(err => {
      console.warn('YouTube直近釣果データの読み込みスキップ:', err);
      return [];
    })
    .finally(() => {
      delete window._youtubeRecentPromises[targetRegion];
    });

  window._youtubeRecentPromises[targetRegion] = promise;
  return promise;
};

// ==========================================
// ★ 釣具店ブログ直近30日釣果データ (/ai-data/{REGION}_blog_recent.json) 取得
// ==========================================
window.blogRecentData = window.blogRecentData || [];
window.isBlogRecentLoaded = window.isBlogRecentLoaded || false;
window._blogRecentCache = window._blogRecentCache || {};
window._blogRecentPromises = window._blogRecentPromises || {};

window.loadBlogRecentData = function(regionCode) {
  const targetRegion = regionCode || window.currentRegion || 'KANTO';

  if (Object.prototype.hasOwnProperty.call(window._blogRecentCache, targetRegion)) {
    window.blogRecentData = window._blogRecentCache[targetRegion];
    window.isBlogRecentLoaded = true;
    return Promise.resolve(window.blogRecentData);
  }

  if (window._blogRecentPromises[targetRegion]) {
    return window._blogRecentPromises[targetRegion];
  }

  const url = `/ai-data/${targetRegion}_blog_recent.json`;
  const promise = fetch(url, { priority: 'low' })
    .then(res => {
      if (res.status === 404) return [];
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    })
    .then(data => {
      const items = Array.isArray(data) ? data : [];
      window._blogRecentCache[targetRegion] = items;
      window.blogRecentData = items;
      window.isBlogRecentLoaded = true;
      return items;
    })
    .catch(err => {
      console.warn('ブログ直近釣果データの読み込みスキップ:', err);
      return [];
    })
    .finally(() => {
      delete window._blogRecentPromises[targetRegion];
    });

  window._blogRecentPromises[targetRegion] = promise;
  return promise;
};

window.loadCombinedSnsCatchData = function(regionCode) {
  const targetRegion = regionCode || window.currentRegion || 'KANTO';
  return Promise.all([
    window.loadSnsCatchData(targetRegion).catch(() => []),
    window.loadYoutubeRecentData(targetRegion).catch(() => []),
    window.loadBlogRecentData(targetRegion).catch(() => [])
  ]).then(([snsItems, ytItems, blogItems]) => {
    const a = Array.isArray(snsItems) ? snsItems : [];
    const b = Array.isArray(ytItems) ? ytItems : [];
    const c = Array.isArray(blogItems) ? blogItems : [];
    return [...a, ...b, ...c];
  });
};

// prefコードや座標から県名（日本語）を取得するヘルパー（後方互換維持）
const PREF_CODE_NAME_MAP = {
  TOKYO: '東京都',
  KANAGAWA: '神奈川県',
  CHIBA: '千葉県',
  IBARAKI: '茨城県',
  SAITAMA: '埼玉県',
  GUNMA: '群馬県',
  TOCHIGI: '栃木県'
};

function resolveSnsPrefName(item) {
  if (!item) return '-';
  const rawPref = String(item.pref || item.prefecture || item.prefCode || '').trim();
  if (rawPref) {
    const upper = rawPref.toUpperCase();
    if (PREF_CODE_NAME_MAP[upper]) return PREF_CODE_NAME_MAP[upper];
    if (window.regionPrefData && Array.isArray(window.regionPrefData)) {
      const found = window.regionPrefData.find(p => p.prefCode === upper || p.prefName === rawPref);
      if (found && found.prefName) return found.prefName;
    }
    return rawPref;
  }

  const lat = Number(item.lat);
  const lng = Number(item.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    if (window.allspotData && window.allspotData.length > 0) {
      let nearestSpot = null;
      let minDist = Infinity;
      for (let i = 0; i < window.allspotData.length; i++) {
        const s = window.allspotData[i];
        if (!s || s.type === 'pref' || !s.lat || !s.lng) continue;
        const d = Math.pow(Number(s.lat) - lat, 2) + Math.pow(Number(s.lng) - lng, 2);
        if (d < minDist) {
          minDist = d;
          nearestSpot = s;
        }
      }
      if (nearestSpot && nearestSpot._prefCode) {
        const code = String(nearestSpot._prefCode).toUpperCase();
        if (PREF_CODE_NAME_MAP[code]) return PREF_CODE_NAME_MAP[code];
      }
    }
    if (window.regionPrefData && window.regionPrefData.length > 0) {
      let nearestPref = '';
      let minD = Infinity;
      window.regionPrefData.forEach(p => {
        const d = Math.pow(Number(p.lat) - lat, 2) + Math.pow(Number(p.lng) - lng, 2);
        if (d < minD) {
          minD = d;
          nearestPref = p.prefName;
        }
      });
      if (nearestPref) return nearestPref;
    }
  }

  return window.prefData && window.prefData.notes ? window.prefData.notes : '-';
}

function getHeaderSnsClass(source) {
  const s = String(source || '').toLowerCase();
  if (s.includes('youtube')) return 'sns-youtube';
  if (s.includes('instagram')) return 'sns-instagram';
  if (s === 'x' || s.includes('twitter')) return 'sns-x';
  if (s.includes('facebook')) return 'sns-facebook';
  if (s.includes('threads')) return 'sns-threads';
  if (s === 'blog' || s.includes('ブログ')) return 'sns-blog';
  return 'sns-default';
}

function getHeaderSnsDisplayName(source, shopName) {
  const s = String(source || '').toLowerCase();
  if (s.includes('youtube')) return 'YouTube';
  if (s.includes('instagram')) return 'Instagram';
  if (s === 'x' || s.includes('twitter')) return 'X';
  if (s.includes('facebook')) return 'Facebook';
  if (s.includes('threads')) return 'Threads';
  if (s === 'blog' || s.includes('ブログ')) {
    const cleanShop = String(shopName || '').trim();
    return cleanShop || 'ブログ';
  }
  return source ? String(source) : 'SNS';
}

function isColoredSnsMediaClass(snsClass) {
  return snsClass === 'sns-x' ||
    snsClass === 'sns-instagram' ||
    snsClass === 'sns-facebook' ||
    snsClass === 'sns-threads' ||
    snsClass === 'sns-youtube';
}

function parseModalCatchDate(rawDate) {
  const s = String(rawDate || '').trim().replace(/-/g, '/');
  const m = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  if (!m) {
    return { dateKey: '', dateShort: s || '-', dateMs: 0 };
  }
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dateKey = `${String(y).padStart(4, '0')}/${String(mo).padStart(2, '0')}/${String(d).padStart(2, '0')}`;
  return {
    dateKey,
    dateShort: `${mo}/${d}`,
    dateMs: Date.UTC(y, mo - 1, d)
  };
}

function normalizePlaceAliasForSort(name) {
  return String(name || '')
    .replace(/（.*?）|\(.*?\)/g, '')
    .replace(/海づり/g, '海釣り')
    .replace(/つり公園/g, '釣り公園')
    .replace(/つり施設/g, '釣り施設')
    .replace(/漁港$/g, '港')
    .replace(/港内$/g, '港')
    .replace(/\s+/g, '')
    .trim();
}

// 1レコードに「・」等で複数魚種が入っているデータ（YouTube・Blog軽量スライス）を1魚種1行へ展開
function expandModalCatchRecords(items) {
  const out = [];
  const seen = new Set();

  (Array.isArray(items) ? items : []).forEach(item => {
    if (!item || typeof item !== 'object') return;
    const { dateKey, dateShort, dateMs } = parseModalCatchDate(item.date);
    if (!dateKey) return;

    const place = String(item.area_name || item.place || item.location || '釣り場付近').trim() || '釣り場付近';
    const rawFish = String(item.fish || '').trim();
    if (!rawFish || rawFish === '-') return;

    const fishes = rawFish.split(/[・,、／/]/).map(s => s.trim()).filter(Boolean);
    if (fishes.length === 0) return;

    const snsClass = getHeaderSnsClass(item.source);
    const isBlog = snsClass === 'sns-blog';
    const isYt = snsClass === 'sns-youtube';
    const sourceLabel = getHeaderSnsDisplayName(item.source, item.shop_name);
    const sourceOrder = isYt ? 2 : (isBlog ? 1 : 0);
    const rawUrl = String(item.url || '').trim();
    const url = /^https?:\/\//i.test(rawUrl) ? rawUrl : '';
    const lat = Number(item.lat);
    const lng = Number(item.lng);
    const hasCoord = Number.isFinite(lat) && Number.isFinite(lng);

    fishes.forEach(fish => {
      const dedupKey = `${dateKey}|${place}|${fish}|${sourceLabel}|${url}`;
      if (seen.has(dedupKey)) return;
      seen.add(dedupKey);

      out.push({
        dateKey,
        dateShort,
        dateMs,
        fish,
        place,
        lat: hasCoord ? lat : NaN,
        lng: hasCoord ? lng : NaN,
        hasCoord,
        snsClass,
        isColoredMedia: isColoredSnsMediaClass(snsClass),
        sourceLabel,
        sourceOrder,
        url
      });
    });
  });

  return out;
}

// 場所グループを「海・河口 → 内陸・淡水（fish_habitat応用）」に分離し、
// 各層内を「西端起点 → 最近傍チェーン（一筆書き）」で並べて西→東かつ同エリア・別称が隣り合うように整列
function sortPlaceGroupsByHabitatAndGeo(placeGroups) {
  const sortLayer = (groups) => {
    const withCoord = [];
    const withoutCoord = [];
    groups.forEach(g => {
      if (Number.isFinite(g.lat) && Number.isFinite(g.lng)) {
        withCoord.push(g);
      } else {
        withoutCoord.push(g);
      }
    });

    withoutCoord.sort((a, b) => a.place.localeCompare(b.place, 'ja'));
    if (withCoord.length <= 1) return [...withCoord, ...withoutCoord];

    // 西端（最小lng、同値は最南lat→正規化名順）を起点に選定
    let startIdx = 0;
    for (let i = 1; i < withCoord.length; i++) {
      const cur = withCoord[i];
      const best = withCoord[startIdx];
      if (
        cur.lng < best.lng - 1e-6 ||
        (Math.abs(cur.lng - best.lng) <= 1e-6 && cur.lat < best.lat - 1e-6) ||
        (Math.abs(cur.lng - best.lng) <= 1e-6 && Math.abs(cur.lat - best.lat) <= 1e-6 && cur.normPlace.localeCompare(best.normPlace, 'ja') < 0)
      ) {
        startIdx = i;
      }
    }

    const COS_KANTO = 0.814; // cos(35.5deg) 経度1度あたりの距離比補正
    const remaining = withCoord.slice();
    const ordered = [remaining.splice(startIdx, 1)[0]];

    while (remaining.length > 0) {
      const last = ordered[ordered.length - 1];
      let bestIdx = 0;
      let bestScore = Infinity;

      for (let i = 0; i < remaining.length; i++) {
        const cand = remaining[i];
        const dLat = cand.lat - last.lat;
        const dLng = (cand.lng - last.lng) * COS_KANTO;
        const distSq = dLat * dLat + dLng * dLng;
        // 別称（正規化名一致）かつ近距離なら最優先で隣り合わせる
        const aliasBonus = (cand.normPlace && cand.normPlace === last.normPlace && distSq < 0.01) ? -0.0005 : 0;
        const score = distSq + aliasBonus;
        if (
          score < bestScore - 1e-10 ||
          (Math.abs(score - bestScore) <= 1e-10 && cand.lng < remaining[bestIdx].lng)
        ) {
          bestScore = score;
          bestIdx = i;
        }
      }
      ordered.push(remaining.splice(bestIdx, 1)[0]);
    }

    return [...ordered, ...withoutCoord];
  };

  const seaGroups = [];
  const freshGroups = [];
  placeGroups.forEach(g => {
    if (g.isFreshOnly) freshGroups.push(g);
    else seaGroups.push(g);
  });

  return [...sortLayer(seaGroups), ...sortLayer(freshGroups)];
}

window._snsModalExpandedRecords = [];
window._snsModalViewMode = 'fish'; // 'fish'（初期表示） | 'place'

function ensureSnsModalModeBar(snsList) {
  if (!snsList || !snsList.parentNode) return null;
  let bar = document.getElementById('snsModalFilterBar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'snsModalFilterBar';
    bar.className = 'sns-mode-bar';
    bar.setAttribute('role', 'tablist');
    bar.setAttribute('aria-label', '釣果一覧の表示切替');
    bar.innerHTML = `
      <button type="button" class="sns-mode-pill is-active" role="tab" aria-selected="true" data-sns-mode="fish">魚種別</button>
      <button type="button" class="sns-mode-pill" role="tab" aria-selected="false" data-sns-mode="place">場所別</button>
    `;
    snsList.parentNode.insertBefore(bar, snsList);
    bar.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest('.sns-mode-pill');
      if (!btn) return;
      const mode = btn.dataset.snsMode === 'place' ? 'place' : 'fish';
      if (window._snsModalViewMode === mode) return;
      window._snsModalViewMode = mode;
      bar.querySelectorAll('.sns-mode-pill').forEach(b => {
        const active = b.dataset.snsMode === mode;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      const content = snsList.closest('.modal-content');
      if (content) content.scrollTop = 0;
      renderSnsModalByMode();
    });
  }
  return bar;
}

function bindSnsModalAccordionEvents(snsList) {
  if (!snsList || snsList.dataset.accordionBound === 'true') return;
  snsList.dataset.accordionBound = 'true';

  snsList.addEventListener('click', (e) => {
    const headerBtn = e.target && e.target.closest('.sns-acc-header');
    if (!headerBtn) return;

    const group = headerBtn.closest('.sns-acc-group');
    if (!group) return;

    const willOpen = !group.classList.contains('is-open');
    const modalContent = snsList.closest('.modal-content');
    const beforeTop = group.getBoundingClientRect().top;

    // 排他制御：他に開いているアコーディオンをすべて閉じてから開閉する
    snsList.querySelectorAll('.sns-acc-group.is-open').forEach(openGroup => {
      openGroup.classList.remove('is-open');
      const btn = openGroup.querySelector('.sns-acc-header');
      if (btn) btn.setAttribute('aria-expanded', 'false');
    });

    if (willOpen) {
      group.classList.add('is-open');
      headerBtn.setAttribute('aria-expanded', 'true');
    }

    // 上側のリストが閉じたことによるスクロール位置の飛びを補正
    if (modalContent) {
      const afterTop = group.getBoundingClientRect().top;
      const diff = afterTop - beforeTop;
      if (Math.abs(diff) > 1) {
        modalContent.scrollTop += diff;
      }
      if (willOpen) {
        const contentRect = modalContent.getBoundingClientRect();
        const headerRect = headerBtn.getBoundingClientRect();
        const stickyPad = 44;
        if (headerRect.top < contentRect.top + stickyPad) {
          modalContent.scrollTop -= (contentRect.top + stickyPad - headerRect.top);
        }
      }
    }
  });
}

function buildSnsSourceCellHtml(rec) {
  const cls = rec.isColoredMedia ? `sns-tbl-source ${rec.snsClass}` : 'sns-tbl-source is-blog';
  const safeLabel = escapeHtml(rec.sourceLabel);
  return `<span class="${cls}" title="${safeLabel}">${safeLabel}</span>`;
}

function renderSnsModalByFish(snsList, records) {
  const byFish = new Map();

  records.forEach(rec => {
    let g = byFish.get(rec.fish);
    if (!g) {
      g = { fish: rec.fish, latestMs: rec.dateMs, rows: [] };
      byFish.set(rec.fish, g);
    }
    g.rows.push(rec);
    if (rec.dateMs > g.latestMs) g.latestMs = rec.dateMs;
  });

  // 魚種グループ順：最新釣果の日付降順 → 同日は件数が多い順 → 五十音順
  const groups = Array.from(byFish.values()).sort((a, b) => {
    if (b.latestMs !== a.latestMs) return b.latestMs - a.latestMs;
    if (b.rows.length !== a.rows.length) return b.rows.length - a.rows.length;
    return a.fish.localeCompare(b.fish, 'ja');
  });

  const htmlParts = groups.map(g => {
    g.rows.sort((a, b) => {
      if (b.dateMs !== a.dateMs) return b.dateMs - a.dateMs;
      if (a.sourceOrder !== b.sourceOrder) return a.sourceOrder - b.sourceOrder;
      return a.place.localeCompare(b.place, 'ja');
    });

    const rowsHtml = g.rows.map(rec => {
      const safeDate = escapeHtml(rec.dateShort);
      const safePlace = escapeHtml(rec.place);
      const srcHtml = buildSnsSourceCellHtml(rec);
      const inner = `
        <span class="sns-tbl-date">${safeDate}</span>
        <span class="sns-tbl-place" title="${safePlace}">${safePlace}</span>
        ${srcHtml}
      `;
      if (rec.url) {
        return `<a class="sns-tbl-row is-fish-row" href="${escapeHtml(rec.url)}" target="_blank" rel="noopener noreferrer">${inner}</a>`;
      }
      return `<div class="sns-tbl-row is-fish-row">${inner}</div>`;
    }).join('');

    return `
      <div class="sns-acc-group">
        <button type="button" class="sns-acc-header" aria-expanded="false">
          <span class="sns-acc-arrow" aria-hidden="true">▶</span>
          <span class="sns-acc-title">${escapeHtml(g.fish)}</span>
          <span class="sns-acc-count">(${g.rows.length})</span>
        </button>
        <div class="sns-acc-panel">
          <div class="sns-tbl">${rowsHtml}</div>
        </div>
      </div>
    `;
  });

  snsList.innerHTML = htmlParts.join('');
}

function renderSnsModalByPlace(snsList, records) {
  const byDate = new Map();

  records.forEach(rec => {
    let dateBucket = byDate.get(rec.dateKey);
    if (!dateBucket) {
      dateBucket = { dateKey: rec.dateKey, dateShort: rec.dateShort, dateMs: rec.dateMs, byPlace: new Map() };
      byDate.set(rec.dateKey, dateBucket);
    }

    let placeGroup = dateBucket.byPlace.get(rec.place);
    if (!placeGroup) {
      placeGroup = {
        place: rec.place,
        normPlace: normalizePlaceAliasForSort(rec.place),
        latSum: 0,
        lngSum: 0,
        coordCount: 0,
        hasSeaFish: false,
        rows: []
      };
      dateBucket.byPlace.set(rec.place, placeGroup);
    }

    placeGroup.rows.push(rec);
    if (rec.hasCoord) {
      placeGroup.latSum += rec.lat;
      placeGroup.lngSum += rec.lng;
      placeGroup.coordCount += 1;
    }
    const isFresh = typeof window.isFreshwaterCatchFish === 'function'
      ? window.isFreshwaterCatchFish(rec.fish)
      : false;
    if (!isFresh) {
      placeGroup.hasSeaFish = true;
    }
  });

  const sortedDates = Array.from(byDate.values()).sort((a, b) => b.dateMs - a.dateMs);

  const htmlParts = sortedDates.map(db => {
    const rawPlaceGroups = Array.from(db.byPlace.values()).map(pg => ({
      place: pg.place,
      normPlace: pg.normPlace,
      lat: pg.coordCount > 0 ? pg.latSum / pg.coordCount : NaN,
      lng: pg.coordCount > 0 ? pg.lngSum / pg.coordCount : NaN,
      isFreshOnly: !pg.hasSeaFish,
      rows: pg.rows
    }));

    const orderedPlaceGroups = sortPlaceGroupsByHabitatAndGeo(rawPlaceGroups);

    const groupsHtml = orderedPlaceGroups.map(pg => {
      pg.rows.sort((a, b) => {
        if (a.sourceOrder !== b.sourceOrder) return a.sourceOrder - b.sourceOrder;
        return a.fish.localeCompare(b.fish, 'ja');
      });

      const rowsHtml = pg.rows.map(rec => {
        const safeFish = escapeHtml(rec.fish);
        const srcHtml = buildSnsSourceCellHtml(rec);
        const inner = `
          <span class="sns-tbl-fish" title="${safeFish}">${safeFish}</span>
          ${srcHtml}
        `;
        if (rec.url) {
          return `<a class="sns-tbl-row is-place-row" href="${escapeHtml(rec.url)}" target="_blank" rel="noopener noreferrer">${inner}</a>`;
        }
        return `<div class="sns-tbl-row is-place-row">${inner}</div>`;
      }).join('');

      return `
        <div class="sns-acc-group">
          <button type="button" class="sns-acc-header" aria-expanded="false">
            <span class="sns-acc-arrow" aria-hidden="true">▶</span>
            <span class="sns-acc-title">${escapeHtml(pg.place)}</span>
            <span class="sns-acc-count">(${pg.rows.length})</span>
          </button>
          <div class="sns-acc-panel">
            <div class="sns-tbl">${rowsHtml}</div>
          </div>
        </div>
      `;
    }).join('');

    return `
      <div class="sns-date-group">
        <div class="sns-date-heading">${escapeHtml(db.dateShort)}</div>
        ${groupsHtml}
      </div>
    `;
  });

  snsList.innerHTML = htmlParts.join('');
}

function renderSnsModalByMode() {
  const snsList = document.getElementById("snsList");
  if (!snsList) return;
  const records = Array.isArray(window._snsModalExpandedRecords) ? window._snsModalExpandedRecords : [];
  if (records.length === 0) {
    snsList.innerHTML = "釣果データがありません";
    return;
  }
  if (window._snsModalViewMode === 'place') {
    renderSnsModalByPlace(snsList, records);
  } else {
    renderSnsModalByFish(snsList, records);
  }
}

function loadSnsModalList() {
  const snsList = document.getElementById("snsList");
  if (!snsList) return;

  const modeBar = ensureSnsModalModeBar(snsList);
  bindSnsModalAccordionEvents(snsList);

  // モーダルを開くたびに初期表示は「魚種別」・すべて閉じた状態にリセット
  window._snsModalViewMode = 'fish';
  if (modeBar) {
    modeBar.style.display = 'flex';
    modeBar.querySelectorAll('.sns-mode-pill').forEach(b => {
      const active = b.dataset.snsMode === 'fish';
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-selected', active ? 'true' : 'false');
    });
  }

  snsList.innerHTML = "読み込み中...";
  const targetRegion = window.TARGET_REGION_CODE || window.currentRegion || 'KANTO';
  const loader = typeof window.loadCombinedSnsCatchData === 'function'
    ? window.loadCombinedSnsCatchData(targetRegion)
    : window.loadSnsCatchData(targetRegion);

  loader
    .then(items => {
      const expanded = expandModalCatchRecords(items);
      window._snsModalExpandedRecords = expanded;
      if (expanded.length === 0) {
        if (modeBar) modeBar.style.display = 'none';
        snsList.innerHTML = "釣果データがありません";
        return;
      }
      if (modeBar) modeBar.style.display = 'flex';
      renderSnsModalByMode();
    })
    .catch(() => {
      snsList.innerHTML = "取得失敗";
    });
}

// ==========================================
// ニュース一覧（data/newslist.json）
//  ・MAIN_CATEGORY（釣りニュース）：サムネ付きカード
//  ・その他カテゴリ：favicon + タイトル + サイト名のシンプルなリンク
//  ・未来の日付（イベント予告など）は先頭に表示
// ==========================================
const NEWS_JSON_URL = "../data/newslist.json";
const NEWS_MAIN_CATEGORY = "釣りニュース";
const NEWS_MAX_ITEMS = 200;
const NEWS_WEEK_LABELS = ["日", "月", "火", "水", "木", "金", "土"];

function escapeHtml(str) {
  return String(str == null ? "" : str).replace(/[&<>"']/g, ch => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[ch]));
}

// Date を "YYYY-MM-DD" にする（端末ローカル日付）
function formatDateKey(d) {
  return d.getFullYear() + "-" +
    String(d.getMonth() + 1).padStart(2, "0") + "-" +
    String(d.getDate()).padStart(2, "0");
}

// 端末ローカルの今日を "YYYY-MM-DD" で返す
function getTodayDateKey() {
  return formatDateKey(new Date());
}

// ---- イベント記事（カテゴリ名に「イベント」を含むもの）----
const NEWS_EVENT_KEYWORD = "イベント";

function isEventNewsItem(item) {
  return !!item && String(item.category || "").includes(NEWS_EVENT_KEYWORD);
}

function toHalfWidthDigits(str) {
  return String(str).replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0));
}

// 記事の「日付キー」を返す。
//  ・イベント記事：タイトル先頭の【11月15日開催】から開催日を読み取る（年は掲載日から補完）
//  ・それ以外／読み取れない場合：JSONの date（掲載日）
function getNewsDateKey(item) {
  const baseKey = String((item && item.date) || "");
  if (!isEventNewsItem(item)) return baseKey;

  const m = toHalfWidthDigits(item.title).match(/^\s*【\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  const b = baseKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m || !b) return baseKey;

  const month = Number(m[1]);
  const day = Number(m[2]);
  const pub = new Date(Number(b[1]), Number(b[2]) - 1, Number(b[3]));
  let event = new Date(pub.getFullYear(), month - 1, day);

  // 存在しない日付（13月・2/31など）は採用しない
  if (event.getMonth() !== month - 1 || event.getDate() !== day) return baseKey;

  // 掲載日より2か月以上前になる場合は翌年（12月掲載の1月開催など）
  if (pub - event > 60 * 86400000) {
    event = new Date(pub.getFullYear() + 1, month - 1, day);
  }
  return formatDateKey(event);
}

// カレンダーに載せる文言：タイトル先頭の【…】を除いた残り（【】が無ければタイトル全体）
function getEventCalendarLabel(title) {
  const t = String(title || "").trim();
  return t.replace(/^【[^】]*】\s*/, "") || t;
}

// ニュースJSONの取得（ニュース一覧・カレンダー共通。成功時はキャッシュ、失敗時は次回再取得）
let _newsItemsPromise = null;

function fetchNewsItems() {
  if (_newsItemsPromise) return _newsItemsPromise;

  _newsItemsPromise = fetch(NEWS_JSON_URL)
    .then(res => {
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    })
    .then(data => {
      const rawItems = Array.isArray(data) ? data : (data && Array.isArray(data.items) ? data.items : []);
      return rawItems.filter(item => item && item.title && item.source_url);
    })
    .catch(err => {
      _newsItemsPromise = null;
      throw err;
    });

  return _newsItemsPromise;
}

// 並び順：① 未来日付を先頭（近い順） ② 過去は新しい順 ③ 同日は釣りニュースを先に、その後はJSON順
function sortNewsItems(items) {
  const todayKey = getTodayDateKey();

  return items
    .map((item, index) => ({ item, index, dateKey: getNewsDateKey(item) }))
    .sort((a, b) => {
      const da = a.dateKey;
      const db = b.dateKey;
      const futureA = da > todayKey;
      const futureB = db > todayKey;

      if (futureA !== futureB) return futureA ? -1 : 1;

      if (da !== db) {
        if (futureA) return da < db ? -1 : 1;
        return da < db ? 1 : -1;
      }

      const mainA = a.item.category === NEWS_MAIN_CATEGORY ? 0 : 1;
      const mainB = b.item.category === NEWS_MAIN_CATEGORY ? 0 : 1;
      if (mainA !== mainB) return mainA - mainB;

      return a.index - b.index;
    })
    .map(x => x.item);
}

// 日付のみのデータ用の表示：未来は「11/21（土）」、過去は「今日／昨日／N日前」
function formatNewsDate(dateStr) {
  const m = String(dateStr || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return "";

  const target = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((target - today) / 86400000);

  if (diffDays > 0) {
    return Number(m[2]) + "/" + Number(m[3]) + "（" + NEWS_WEEK_LABELS[target.getDay()] + "）";
  }
  if (diffDays === 0) return "今日";
  if (diffDays === -1) return "昨日";
  if (diffDays > -30) return Math.abs(diffDays) + "日前";
  if (diffDays > -365) return Math.floor(Math.abs(diffDays) / 30) + "ヶ月前";
  return Math.floor(Math.abs(diffDays) / 365) + "年前";
}

function loadNews() {

  const newsList = document.getElementById("newsList");
  if (!newsList) return;

  newsList.innerHTML = "読み込み中...";

  fetchNewsItems()
    .then(items => {
      if (items.length === 0) {
        newsList.innerHTML = "記事がありません";
        return;
      }

      renderNews(sortNewsItems(items).slice(0, NEWS_MAX_ITEMS));
    })
    .catch(() => {
      newsList.innerHTML = "取得失敗";
    });
}

function renderNews(items) {

  const newsList = document.getElementById("newsList");
  if (!newsList) return;

  newsList.innerHTML = "";

  const todayKey = getTodayDateKey();
  let prevDateKey = null; // 日付が切り替わる位置に区切り線を入れるための記憶

  items.forEach((item, index) => {

    const dateKey = getNewsDateKey(item);
    if (prevDateKey !== null && dateKey !== prevDateKey) {
      const divider = document.createElement("div");
      divider.className = "modal-date-divider";
      divider.setAttribute("aria-hidden", "true");
      newsList.appendChild(divider);
    }
    prevDateKey = dateKey;

    const link = escapeHtml(item.source_url);
    const title = escapeHtml(item.title);
    const source = escapeHtml(item.source_name || "");
    const dateText = escapeHtml(formatNewsDate(dateKey));
    const isUpcoming = dateKey > todayKey;
    const dateClass = isUpcoming ? "news-date is-upcoming" : "news-date";

    const sourceHtml = source ? `<div class="news-source">${source}</div>` : "";
    const dateHtml = dateText ? `<div class="${dateClass}">${dateText}</div>` : "";

    const el = document.createElement("div");

    if (item.category === NEWS_MAIN_CATEGORY) {
      // ---- 釣りニュース：サムネ付きカード ----
      const thumb = item.thumbnail ? escapeHtml(item.thumbnail) : "";
      el.className = thumb ? "news-item" : "news-item no-image";

      el.innerHTML = `
        <a href="${link}" target="_blank" rel="noopener">
          <div class="news-row">
            ${thumb ? `<img class="news-thumb" src="${thumb}" loading="lazy" alt="">` : ""}
            <div class="news-text">
              <div class="news-title">${title}</div>
              <div class="news-meta">${sourceHtml}${dateHtml}</div>
            </div>
          </div>
        </a>
      `;

      // 画像が死んだら削除（レイアウト維持）
      const img = el.querySelector(".news-thumb");
      if (img) {
        img.onerror = () => {
          el.classList.add("no-image");
          img.remove();
        };
      }
    } else {
      // ---- その他カテゴリ：タイトル / [favicon サイト名] 日付 ----
      const favicon = item.favicon ? escapeHtml(item.favicon) : "";
      const faviconHtml = favicon
        ? `<img class="news-favicon" src="${favicon}" width="12" height="12" loading="lazy" alt="">`
        : "";
      const siteHtml = (faviconHtml || sourceHtml)
        ? `<div class="news-site">${faviconHtml}${sourceHtml}</div>`
        : "";
      el.className = "news-item news-link-item";

      el.innerHTML = `
        <a href="${link}" target="_blank" rel="noopener">
          <div class="news-row">
            <div class="news-text">
              <div class="news-title">${title}</div>
              <div class="news-meta">${siteHtml}${dateHtml}</div>
            </div>
          </div>
        </a>
      `;

      // faviconが取れなければ消す
      const icon = el.querySelector(".news-favicon");
      if (icon) icon.onerror = () => icon.remove();
    }

    newsList.appendChild(el);

    if ((index + 1) % 5 === 0) {
      newsList.appendChild(renderAdBlock());
    }
  });
}

// カレンダーの各日付セルに、その日のイベント記事を書き込む
function renderCalendarEvents(items) {
  const cells = document.querySelectorAll("#calendarWrapper .cell[data-date]");
  if (!cells.length) return;

  const byDate = {};
  items.filter(isEventNewsItem).forEach(item => {
    const key = getNewsDateKey(item);
    (byDate[key] = byDate[key] || []).push(item);
  });

  cells.forEach(cell => {
    const slot = cell.querySelector(".cal-events");
    if (!slot) return;

    const list = byDate[cell.dataset.date] || [];
    slot.innerHTML = list.map(item => {
      const label = escapeHtml(getEventCalendarLabel(item.title));
      const fullTitle = escapeHtml(item.title);
      const href = escapeHtml(item.source_url);
      return `<a class="cal-event" href="${href}" target="_blank" rel="noopener" title="${fullTitle}">${label}</a>`;
    }).join("");
  });
}

function renderAdBlock() {
  const ad = document.createElement("div");
  ad.className = "ad-block";

  ad.innerHTML = `
    <div style="
      width:100%;
      max-width:320px;
      height:50px;
      display:flex;
      align-items:center;
      justify-content:center;
      background:#f2f2f2;
      margin:10px auto;
      font-size:12px;
      color:#666;
    ">
      広告枠
    </div>
  `;

  return ad;
}

document.addEventListener("DOMContentLoaded", function () {

// 共通：モーダルの開閉（開いている間は背景スクロールを止める）
function openOverlayModal(modal, display = "block") {
  if (!modal) return;
  modal.style.display = display;
  const content = modal.querySelector(".modal-content");
  if (content) content.scrollTop = 0;
  document.documentElement.classList.add("is-modal-open");
}

function closeOverlayModal(modal) {
  if (!modal) return;
  modal.style.display = "none";
  document.documentElement.classList.remove("is-modal-open");
}

const newsLink = document.getElementById("newsBtn");
const newsModal = document.getElementById("newsModal");

if (newsLink && newsModal) {
  newsLink.addEventListener("click", (e) => {
    e.preventDefault();
    openOverlayModal(newsModal);
    loadNews();
  });

  // 暗幕（外側）タップで閉じる
  newsModal.addEventListener("click", (e) => {
    if (e.target === newsModal) closeOverlayModal(newsModal);
  });
}

const snsLink = document.getElementById("snsBtn");
const snsModal = document.getElementById("snsModal");

if (snsLink && snsModal) {
  snsLink.addEventListener("click", (e) => {
    e.preventDefault();
    openOverlayModal(snsModal);
    loadSnsModalList();
  });

  // 暗幕（外側）タップで閉じる
  snsModal.addEventListener("click", (e) => {
    if (e.target === snsModal) closeOverlayModal(snsModal);
  });
}

const rankingBasisBtn = document.getElementById("rankingBasisBtn");
const rankingBasisModal = document.getElementById("rankingBasisModal");

if (rankingBasisBtn && rankingBasisModal) {
  rankingBasisBtn.addEventListener("click", (e) => {
    e.preventDefault();
    if (!rankingBasisModal.querySelector(".modal-content") && window._detachedRankingBasisContent) {
      rankingBasisModal.appendChild(window._detachedRankingBasisContent);
      window._detachedRankingBasisContent = null;
      if (typeof window.applyPendingRankingBasisData === "function") {
        window.applyPendingRankingBasisData();
      }
    }
    openOverlayModal(rankingBasisModal);
  });

  // 暗幕（外側）タップで閉じる
  rankingBasisModal.addEventListener("click", (e) => {
    if (e.target === rankingBasisModal) closeOverlayModal(rankingBasisModal);
  });
}

const policyLink = document.getElementById("policyLink");
const policyModal = document.getElementById("policyModal");
const showPolicyBtn = document.getElementById("showPolicy");
const showContactBtn = document.getElementById("showContact");

const SITE_CONTACT_HTML = `
  <div style="text-align:left; font-size:14px; font-weight:bold; color:#191970; margin:0 0 10px; padding-bottom:6px; border-bottom:1px solid rgba(25, 25, 112, 0.15);">お問い合わせ</div>
  <p>当サイトへのご連絡は以下の用途に限ります。<br>・バグ報告<br>・掲載内容の修正・取り下げのご連絡<br>・その他の連絡事項</p>
  <p>※すべての内容に返信・個別対応は行いません。<br>内容は確認のみ行い、必要に応じてサイト改善に反映します。</p>
  <h2>連絡先（公式Xアカウント）</h2>
  <p>公式Xアカウント（@TsuriikoNAVI）のリプライまたはDMよりご連絡ください。</p>
  <p><a href="https://x.com/TsuriikoNAVI" target="_blank" rel="noopener noreferrer" class="contact-x-btn">X（@TsuriikoNAVI）へ連絡する ↗</a></p>
`;

let policySection = document.getElementById("policySection");
let contactSection = document.getElementById("contactSection");

if (policyModal) {
  const modalContent = policyModal.querySelector(".modal-content");
  if (!contactSection && modalContent) {
    contactSection = document.createElement("section");
    contactSection.id = "contactSection";
    contactSection.style.display = "none";
    modalContent.appendChild(contactSection);
  }
  if (contactSection && !contactSection.innerHTML.trim()) {
    contactSection.innerHTML = SITE_CONTACT_HTML;
  }
}

if (policyLink && policyModal) {
  policyLink.addEventListener("click", (e) => {
    e.preventDefault();
    if (!policyModal.querySelector(".modal-content") && window._detachedPolicyContent) {
      policyModal.appendChild(window._detachedPolicyContent);
      window._detachedPolicyContent = null;
    }
    if (policySection && contactSection && showPolicyBtn && showContactBtn) {
      policySection.style.display = "block";
      contactSection.style.display = "none";
      showPolicyBtn.classList.add("active");
      showContactBtn.classList.remove("active");
    }
    openOverlayModal(policyModal);
  });

  // 暗幕（外側）タップで閉じる
  policyModal.addEventListener("click", (e) => {
    if (e.target === policyModal) closeOverlayModal(policyModal);
  });
}

// タブ切替（サイトポリシー / お問い合わせ）
if (showPolicyBtn && showContactBtn && policySection && contactSection) {
  showPolicyBtn.addEventListener("click", () => {
    policySection.style.display = "block";
    contactSection.style.display = "none";
    showPolicyBtn.classList.add("active");
    showContactBtn.classList.remove("active");
  });

  showContactBtn.addEventListener("click", () => {
    policySection.style.display = "none";
    contactSection.style.display = "block";
    showContactBtn.classList.add("active");
    showPolicyBtn.classList.remove("active");
  });
}

// マップ下層ページ（PREF/AREA/SPOT/GUIDE）ではポリシーモーダル中身を初期退避し、クリック時のみ復元する
(function detachPolicyModalForMapSubpage() {
  if (!policyModal || !document.getElementById("lf-map") || window._detachedPolicyContent) return;
  const sp = new URLSearchParams(window.location.search);
  if (!(sp.get("pref") || sp.get("area") || sp.get("spot") || sp.get("guide"))) return;
  const pContent = policyModal.querySelector(".modal-content");
  if (pContent && pContent.parentNode) {
    window._detachedPolicyContent = pContent;
    pContent.remove();
  }
})();

const calendarBtn = document.getElementById("calendarBtn");
const calendarOverlay = document.getElementById("calendarOverlay");
const calendarWrapper = document.getElementById("calendarWrapper");

function pad(n){ return n.toString().padStart(2,"0"); }

function toKey(y,m,d){
  return `${y}-${pad(m)}-${pad(d)}`;
}

function calcMoonAge(date) {
  const synodicMonth = 29.53058867;
  const base = new Date(2000, 0, 6);
  const diff = date - base;
  const days = diff / (1000 * 60 * 60 * 24);
  return (days % synodicMonth + synodicMonth) % synodicMonth;
}

// getTideName関数を以下のように修正
function getTideName(moonAge) {
  // 月齢に1を足して、1〜30の「旧暦の日付（目安）」に変換する
  // 30を超えたら1に戻す（1周29.53日なので約30日サイクル）
  let approxKyureki = Math.floor(moonAge) + 1;
  if (approxKyureki > 30) approxKyureki = 1;

  // 旧暦の日付ベースの一般的な潮名判定
  if (approxKyureki >= 1 && approxKyureki <= 3 || approxKyureki >= 15 && approxKyureki <= 18) {
    return "大潮";
  }
  if ((approxKyureki >= 4 && approxKyureki <= 6) || 
      (approxKyureki >= 12 && approxKyureki <= 14) || 
      (approxKyureki >= 19 && approxKyureki <= 22) || 
      approxKyureki === 29 || approxKyureki === 30) {
    return "中潮";
  }
  if ((approxKyureki >= 7 && approxKyureki <= 9) || (approxKyureki >= 23 && approxKyureki <= 25)) {
    return "小潮";
  }
  if (approxKyureki === 10 || approxKyureki === 26) {
    return "長潮";
  }
  if (approxKyureki === 11 || approxKyureki === 27) {
    return "若潮";
  }

  return "中潮"; // 例外処理用（基本はここを通らない）
}


const WEEK_LABELS = ["日","月","火","水","木","金","土"];

function createMonth(year, month) {

  // 月の繰り上がり・繰り下がり（0月・13月）を正規化
  const base = new Date(year, month - 1, 1);
  year = base.getFullYear();
  month = base.getMonth() + 1;

  const first = new Date(year, month - 1, 1);
  const last = new Date(year, month, 0);

  const startDay = first.getDay();
  const daysInMonth = last.getDate();

  const today = new Date();
  today.setHours(0,0,0,0);

  const todayStr = toKey(
    today.getFullYear(),
    today.getMonth() + 1,
    today.getDate()
  );

  // ★ 週間潮 初期化（未定義時のみ）
  if (!window.tideWeek) {
    window.tideWeek = [];
  }

  let debugShown = false;

  let html = `<div class="month">`;
  html += `<div class="month-title">${year} ${month}月</div>`;
  html += `<div class="calendar-grid">`;

  html += WEEK_LABELS.map(d => `<div class="cell week-head">${d}</div>`).join("");

  for (let i = 0; i < startDay; i++) {
    html += `<div class="cell empty"></div>`;
  }

  for (let d = 1; d <= daysInMonth; d++) {

    const date = new Date(year, month - 1, d);
    date.setHours(0,0,0,0);

    const key = toKey(year, month, d);

    const moonAge = calcMoonAge(date);
    const tide = getTideName(moonAge);
    const tideClass = tide === "大潮" ? "tide-big" : "";

    let cls = "cell";
    if (key < todayStr) cls += " past";
    if (key === todayStr) cls += " today";

    // ★ 今日の潮
    if (key === todayStr && !debugShown) {
      debugShown = true;

      window.todayTide = {
        date: key,
        tide: tide
      };
    }

    // ★ 週間潮（今日〜6日後）
    const diff = Math.floor((date - today) / 86400000);

    if (diff >= 0 && diff < 7) {

      // 重複防止（前月・来月ループ対策）
      if (!window.tideWeek.find(v => v.date === key)) {
        window.tideWeek.push({
          date: key,
          tide: tide
        });
      }

    }

    html += `
      <div class="${cls}" data-date="${key}">
        <div class="cell-head">
          <div class="day">${d}</div>
          <div class="tide ${tideClass}">${tide}</div>
        </div>
        <div class="cal-events"></div>
      </div>
    `;
  }

  html += `</div></div>`;
  return html;
}

function renderCalendar(year, month) {
  if (!calendarWrapper) return;

  calendarWrapper.innerHTML =
    createMonth(year, month - 1) +
    createMonth(year, month) +
    createMonth(year, month + 1);
}

function initTideSummary() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const week = [];
  for (let offset = 0; offset < 7; offset++) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
    d.setHours(0, 0, 0, 0);
    const key = toKey(d.getFullYear(), d.getMonth() + 1, d.getDate());
    const tide = getTideName(calcMoonAge(d));
    if (offset === 0) {
      window.todayTide = { date: key, tide: tide };
    }
    week.push({ date: key, tide: tide });
  }
  window.tideWeek = week;
}

if (calendarBtn && calendarOverlay && calendarWrapper) {

  const today = new Date();
  const baseYear = today.getFullYear();
  const baseMonth = today.getMonth() + 1;

  // 今日の潮・週間潮データだけ先に確定し、3か月分カレンダーDOMは初回クリック時に遅延生成する（下層ページ重複DOM・初期負荷を削減）
  initTideSummary();

  let calendarRendered = false;
  const ensureCalendarRendered = () => {
    if (calendarWrapper.childNodes.length === 0 && window._detachedCalendarFragment) {
      calendarWrapper.appendChild(window._detachedCalendarFragment);
      window._detachedCalendarFragment = null;
      calendarRendered = true;
      return;
    }
    if (calendarRendered && calendarWrapper.childNodes.length > 0) return;
    renderCalendar(baseYear, baseMonth);
    calendarRendered = true;
  };

  // イベント記事は初回にカレンダーを開いたときだけ取得する
  let calendarEventsLoaded = false;
  const loadCalendarEvents = () => {
    if (calendarEventsLoaded) return;
    fetchNewsItems()
      .then(items => {
        renderCalendarEvents(items);
        calendarEventsLoaded = true;
      })
      .catch(() => {});
  };

  calendarBtn.addEventListener("click", (e) => {
    e.preventDefault();
    ensureCalendarRendered();
    openOverlayModal(calendarOverlay, "flex");

    requestAnimationFrame(() => {
      calendarWrapper.scrollLeft = calendarWrapper.clientWidth;
    });

    loadCalendarEvents();
  });

  // 暗幕（外側）タップで閉じる
  calendarOverlay.addEventListener("click", (e) => {
    if (e.target === calendarOverlay) closeOverlayModal(calendarOverlay);
  });

}


// 広告（アフィリエイト）リンクのみ別タブ（target="_blank"）で開く
(function initAffiliateBlankTarget() {
  const AD_CONTAINER_SELECTOR = ".af-inline-item, .af-card, .af-banner, .af-banner-slim, .af-banner-row, .pc-ad-slot, [data-af-box]";
  const AD_HOST_RE = /(?:^|\.|\/\/)(?:af\.moshimo\.com|hb\.afl\.rakuten\.co\.jp|ck\.jp\.ap\.valuecommerce\.com|(?:r?px)\.a8\.net|t\.felmat\.net|h\.accesstrade\.net|amzn\.to)(?:\/|$|\?)/i;

  function isAffiliateAnchor(a) {
    if (!a || a.tagName !== "A") return false;
    if (a.closest(AD_CONTAINER_SELECTOR)) return true;
    const href = (a.getAttribute("href") || "").trim();
    if (!href || href.startsWith("#") || href.startsWith("javascript:")) return false;
    if (AD_HOST_RE.test(href)) return true;
    if (/amazon\.co\.jp/i.test(href) && /[?&]tag=/i.test(href)) return true;
    return false;
  }

  function applyBlankToAffiliateAnchor(a) {
    if (!isAffiliateAnchor(a)) return;
    if (a.getAttribute("target") !== "_blank") {
      a.setAttribute("target", "_blank");
    }
    const existingRel = (a.getAttribute("rel") || "")
      .split(/\s+/)
      .filter(Boolean);
    const relSet = new Set(existingRel);
    relSet.add("noopener");
    relSet.add("noreferrer");
    a.setAttribute("rel", Array.from(relSet).join(" "));
  }

  function scanAffiliateLinks(root) {
    if (!root || !root.querySelectorAll) return;
    if (root.tagName === "A") {
      applyBlankToAffiliateAnchor(root);
    }
    root.querySelectorAll("a[href]").forEach(applyBlankToAffiliateAnchor);
  }

  // 初期表示時の広告リンクを一括変換
  scanAffiliateLinks(document.body);

  // pref切替などで後から動的に挿入される広告リンクにも対応
  if (typeof MutationObserver !== "undefined" && document.body) {
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (node && node.nodeType === 1) {
            scanAffiliateLinks(node);
          }
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }
})();


// ==========================================
// PC・タブレット向け 3カラム／2カラム共通シェル制御
//  ・左カラム：既存ヘッダーへPC専用タグライン＆下部クイックリンクを追加（スマホはCSS非表示）
//  ・右カラム：幅1100px以上かつ高さ550px以上の時のみ300×250バナー2枠を遅延生成（スマホ通信ゼロ）
//  ・リサイズ／画面回転時のLeaflet地図サイズ補正
// ==========================================
(function initPcDesktopShell() {
  const isArticlesDir = /\/articles(\/|$)/i.test(window.location.pathname || "");
  const topHref = isArticlesDir ? "../index.html" : "/";
  const sitemapHref = isArticlesDir ? "../sitemap.html" : "/sitemap.html";

  // 1. 左サイドバー補助要素（スマホではCSSでdisplay:noneのため影響ゼロ）
  const siteHeader = document.querySelector("body > header");
  const headerInner = siteHeader ? siteHeader.querySelector(".header-inner") : null;
  if (headerInner && !headerInner.querySelector(".pc-side-footer")) {
    const logoEl = headerInner.querySelector(".logo");
    if (logoEl) {
      if (!headerInner.querySelector(".pc-brand-tagline")) {
        const tagline = document.createElement("div");
        tagline.className = "pc-brand-tagline";
        tagline.textContent = "関東リアルタイム釣り地図";
        logoEl.insertAdjacentElement("afterend", tagline);
      }
      // トップページのロゴ（div）はクリックで最上部へスムーズスクロール
      if (logoEl.tagName !== "A" && !logoEl.dataset.pcScrollBound) {
        logoEl.dataset.pcScrollBound = "true";
        logoEl.addEventListener("click", () => {
          try {
            window.scrollTo({ top: 0, behavior: "smooth" });
          } catch (e) {
            window.scrollTo(0, 0);
          }
        });
      }
    }

    const sideFooter = document.createElement("div");
    sideFooter.className = "pc-side-footer";
    sideFooter.innerHTML = `
      ${isArticlesDir ? `<a href="${topHref}" class="pc-side-link">さかな地図トップ</a>` : ""}
      <a href="${sitemapHref}" class="pc-side-link">釣り場一覧</a>
      <button type="button" class="pc-side-link" data-pc-policy-trigger="true">サイトポリシー</button>
      <div class="pc-side-copy">© 釣り行こNAVI</div>
    `;
    headerInner.appendChild(sideFooter);

    const pcPolicyBtn = sideFooter.querySelector('[data-pc-policy-trigger="true"]');
    if (pcPolicyBtn) {
      pcPolicyBtn.addEventListener("click", (e) => {
        e.preventDefault();
        const originalPolicyLink = document.getElementById("policyLink");
        if (originalPolicyLink) {
          originalPolicyLink.click();
        } else if (policyModal) {
          openOverlayModal(policyModal);
        }
      });
    }
  }

  // 2. 右広告カラム（300×250 × 縦2枚）：3カラム条件を満たす時だけ遅延生成
  const PC_RIGHT_AD_TOP = '<a href="https://px.a8.net/svt/ejp?a8mat=4BINDG+J1W4Y+4U5Q+C2O5D" rel="nofollow"><img border="0" width="300" height="250" alt="" src="https://www22.a8.net/svt/bgt?aid=261210580032&wid=001&eno=01&mid=s00000022571002028000&mc=1"></a><img border="0" width="1" height="1" src="https://www14.a8.net/0.gif?a8mat=4BINDG+J1W4Y+4U5Q+C2O5D" alt="">';
  const PC_RIGHT_AD_BOTTOM = '<a href="https://px.a8.net/svt/ejp?a8mat=4BINDE+FJ21TE+4NJ4+609HT" rel="nofollow"><img border="0" width="300" height="250" alt="" src="https://www26.a8.net/svt/bgt?aid=261210578939&wid=001&eno=01&mid=s00000021712001009000&mc=1"></a><img border="0" width="1" height="1" src="https://www13.a8.net/0.gif?a8mat=4BINDE+FJ21TE+4NJ4+609HT" alt="">';

  const pc3ColMql = typeof window.matchMedia === "function"
    ? window.matchMedia("(min-width: 1100px) and (min-height: 550px)")
    : null;

  function ensurePcRightRail() {
    if (!pc3ColMql || !pc3ColMql.matches) return;
    if (document.getElementById("pc-right-rail")) return;

    const rail = document.createElement("aside");
    rail.id = "pc-right-rail";
    rail.className = "pc-right-rail";
    rail.setAttribute("aria-label", "スポンサーリンク");
    rail.innerHTML = `
      <div class="pc-rail-inner">
        <div class="pc-rail-pr">PR</div>
        <div class="pc-ad-slot">${PC_RIGHT_AD_TOP}</div>
        <div class="pc-ad-slot">${PC_RIGHT_AD_BOTTOM}</div>
      </div>
    `;
    document.body.appendChild(rail);
  }

  ensurePcRightRail();
  if (pc3ColMql) {
    if (typeof pc3ColMql.addEventListener === "function") {
      pc3ColMql.addEventListener("change", ensurePcRightRail);
    } else if (typeof pc3ColMql.addListener === "function") {
      pc3ColMql.addListener(ensurePcRightRail);
    }
  }

  // 3. 画面リサイズ・タブレット回転時のLeaflet地図サイズ補正
  let mapResizeTimer = null;
  const scheduleMapResize = () => {
    clearTimeout(mapResizeTimer);
    mapResizeTimer = setTimeout(() => {
      if (window.map && typeof window.map.invalidateSize === "function") {
        window.map.invalidateSize({ animate: false });
      }
    }, 160);
  };
  window.addEventListener("resize", scheduleMapResize, { passive: true });
  window.addEventListener("orientationchange", scheduleMapResize, { passive: true });
})();

// Escapeキーで開いているモーダルを閉じる
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  [newsModal, snsModal, rankingBasisModal, policyModal, calendarOverlay].forEach((m) => {
    if (m && m.style.display !== "none" && m.style.display !== "") {
      closeOverlayModal(m);
    }
  });
});

});

// ==========================================
// 毎日のおすすめスポット速報（dailyRecFeed.js）自動ロード
//  ・トップページ（index.html）で既に読み込み済みの場合は重複ロードしない
//  ・記事ページ（/articles/）等でもヘッダー「注目釣場（HOT）」を共通表示する
// ==========================================
(function ensureDailyRecFeedLoaded() {
  const isArticlesDir = /\/articles(\/|$)/i.test(window.location.pathname || "");
  // マップ本体（index.html）は静的<script>で1回だけ読み込むため、header.jsからの自動注入はスキップして二重ロードを防止
  if (!isArticlesDir && document.getElementById("lf-map")) return;

  const injectIfMissing = function() {
    if (window.__dailyRecFeedInitialized) return;
    if (document.querySelector('script[src*="dailyRecFeed.js"]')) return;
    const ver = "20261231";
    const script = document.createElement("script");
    script.src = (isArticlesDir ? "../js/dailyRecFeed.js" : "/js/dailyRecFeed.js") + "?v=" + ver;
    script.async = true;
    (document.head || document.body || document.documentElement).appendChild(script);
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", injectIfMissing, { once: true });
  } else {
    injectIfMissing();
  }
})();
