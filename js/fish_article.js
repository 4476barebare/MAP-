// =========================================
// fish_article.js
// 魚種生息マップ生成＆ソナーレーダー演出（compiled_data + SNSソナー重畳）＆SNS最新釣果スポットカード＆リンク自動構築スクリプト
// =========================================

// ==========================================
// ★ ソナーレーダーの間引き・表示バランス設定
// ==========================================
const SONAR_CONFIG = {
    default: {
        maxSonars: 12,
        minDistanceKm: 12.0,
        hitRadiusKm: 6.0,
        sonarSizePx: 56
    },
    overrides: {
        "スズキ":       { maxSonars: 10, minDistanceKm: 18.0, sonarSizePx: 48 },
        "シーバス":     { maxSonars: 10, minDistanceKm: 18.0, sonarSizePx: 48 },
        "ブラックバス": { maxSonars: 10, minDistanceKm: 18.0, sonarSizePx: 48 },
        "アジ":         { maxSonars: 12, minDistanceKm: 15.0, sonarSizePx: 50 },
        "クロダイ":     { maxSonars: 10, minDistanceKm: 15.0, sonarSizePx: 50 },
        "タチウオ":     { maxSonars: 10, minDistanceKm: 14.0, sonarSizePx: 52 },
        "ハゼ":         { maxSonars: 12, minDistanceKm: 10.0, sonarSizePx: 56 },
        "マダイ":       { maxSonars: 12, minDistanceKm: 8.0,  sonarSizePx: 60 }
    }
};

// ==========================================
// ★ タイルURL定義（spotLoader.js の zoomToSpot 準拠）
// ==========================================
const ARTICLE_TILE_URLS = {
    ort: 'https://cyberjapandata.gsi.go.jp/xyz/ort/{z}/{x}/{y}.jpg',
    airphoto: 'https://cyberjapandata.gsi.go.jp/xyz/airphoto/{z}/{x}/{y}.png',
    rinya: 'https://cyberjapandata.gsi.go.jp/xyz/rinya_m/{z}/{x}/{y}.png',
    photo: 'https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg'
};

// ★ 正規化ヘルパー（正本は header.js の window.toBroadFishName）
function normalizeFishName(rawName) {
    if (!rawName) return "";
    if (typeof window.toBroadFishName === 'function') {
        return window.toBroadFishName(rawName);
    }
    return String(rawName).replace(/　/g, ' ').replace(/（.*?）|\(.*?\)/g, '').trim();
}

// ★ 複合魚種名（「ブリ・イナダ」等）を含めてターゲット魚種配列と同一グループか判定
//   正本は header.js の window.isSameFishGroup
function isTargetFishMatched(rawFishStr, targetFishArray) {
    if (!rawFishStr || !Array.isArray(targetFishArray) || targetFishArray.length === 0) return false;
    if (typeof window.isSameFishGroup === 'function') {
        return targetFishArray.some(target => window.isSameFishGroup(rawFishStr, target));
    }
    const parts = String(rawFishStr).split(/[・,、／/]/).map(s => normalizeFishName(s)).filter(Boolean);
    return parts.some(p => targetFishArray.includes(p));
}

// ★ 2点間の距離（km）を計算
function calcDistanceKm(lat1, lng1, lat2, lng2) {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLng = (lng2 - lng1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
              Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
              Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// ==========================================
// ★ markerControl.js 流用：SNSソナー用の経過日数スケール・SNSクラス判定・アイコン生成
// ==========================================
function getSonarAgeScale(dateStr) {
    if (!dateStr) return 0.125;
    const parts = String(dateStr).trim().replace(/-/g, '/').split('/');
    if (parts.length < 3) return 0.125;

    const year = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10) - 1;
    const day = parseInt(parts[2], 10);

    const postDate = new Date(year, month, day);
    if (isNaN(postDate.getTime())) return 0.125;

    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const diffDays = Math.max(0, Math.floor((today.getTime() - postDate.getTime()) / 86400000));

    if (diffDays <= 6) return 1.0;
    if (diffDays <= 13) return 0.5;
    if (diffDays <= 20) return 0.25;
    return 0.125;
}

function getSnsColorClass(source) {
    const s = String(source || '').toLowerCase();
    if (s.includes('instagram')) return 'sns-instagram';
    if (s === 'x' || s.includes('twitter')) return 'sns-x';
    if (s.includes('facebook')) return 'sns-facebook';
    if (s.includes('threads')) return 'sns-threads';
    return 'sns-default';
}

function createSnsSonarDivIcon(sizePx, snsClass, offsetSec, delay2Sec) {
    const half = sizePx / 2;
    return L.divIcon({
        className: 'sns-sonar-wrapper',
        html: `
          <div class="sns-sonar-emitter ${snsClass}" style="--sonar-size: ${sizePx}px;">
            <div class="sns-sonar-sweep"></div>
            <div class="sns-sonar-wave" style="animation-delay: ${offsetSec}s;"></div>
            <div class="sns-sonar-wave" style="animation-delay: ${delay2Sec}s;"></div>
            <div class="sns-sonar-core"></div>
          </div>
        `,
        iconSize: [sizePx * 1.65, sizePx * 1.65],
        iconAnchor: [half * 1.65, half * 1.65]
    });
}

// ★ dataLoader.js の zoomToSpot と完全一致するタイル情報＋タイル内相対座標（%）＋周辺2x2キャッシュ用URLを算出
function buildSpotTileData(spot) {
    const lat = Number(spot.lat);
    const lng = Number(spot.lng);
    const rawZoom = Number(spot.zoom);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(rawZoom)) return null;

    const typeParts = String(spot.type || '').split('$');
    const isSpecial = typeParts.includes('special');

    const tileUrls = window.TILE_URLS || ARTICLE_TILE_URLS;
    let baseTileUrl;
    if (typeParts.includes('ort')) {
        baseTileUrl = tileUrls.ort;
    } else if (typeParts.includes('airphoto')) {
        baseTileUrl = tileUrls.airphoto;
    } else if (typeParts.includes('rinya')) {
        baseTileUrl = tileUrls.rinya;
    } else {
        baseTileUrl = tileUrls.photo;
    }

    const targetZoom = isSpecial ? 14 : (rawZoom < 14 ? 14 : rawZoom);
    const fetchZoom = Math.min(18, Math.ceil(targetZoom));

    const n = Math.pow(2, fetchZoom);
    const exactX = (lng + 180) / 360 * n;
    const latRad = lat * Math.PI / 180;
    const exactY = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * n;

    const tileX = Math.floor(exactX);
    const tileY = Math.floor(exactY);

    const offsetXPercent = Math.round((exactX - tileX) * 100);
    const offsetYPercent = Math.round((exactY - tileY) * 100);

    const baseUrl = baseTileUrl.replace('{z}', fetchZoom);
    const thumbUrl = baseUrl.replace('{x}', tileX).replace('{y}', tileY);

    const stepX = (exactX - tileX) >= 0.5 ? 1 : -1;
    const stepY = (exactY - tileY) >= 0.5 ? 1 : -1;
    const preloadUrls = [];
    for (const dx of [0, stepX]) {
        for (const dy of [0, stepY]) {
            if (dx === 0 && dy === 0) continue;
            preloadUrls.push(
                baseUrl.replace('{x}', tileX + dx).replace('{y}', tileY + dy)
            );
        }
    }

    return {
        thumbUrl,
        objectPosition: `${offsetXPercent}% ${offsetYPercent}%`,
        preloadUrls
    };
}

// ★ 日付文字列を "mm月dd日" に整形
function formatCatchDateJP(dateStr) {
    if (!dateStr) return '';
    const cleaned = String(dateStr).trim().replace(/-/g, '/');
    const parts = cleaned.split('/');
    if (parts.length >= 3) {
        const m = String(parseInt(parts[1], 10)).padStart(2, '0');
        const d = String(parseInt(parts[2], 10)).padStart(2, '0');
        return `${m}月${d}日`;
    }
    if (parts.length === 2) {
        const m = String(parseInt(parts[0], 10)).padStart(2, '0');
        const d = String(parseInt(parts[1], 10)).padStart(2, '0');
        return `${m}月${d}日`;
    }
    return cleaned;
}

// ★ SNSサービス名の取得
function resolveSnsSourceName(item) {
    if (item && item.source) return String(item.source).trim();
    const url = String(item?.url || '').toLowerCase();
    if (url.includes('instagram.com')) return 'Instagram';
    if (url.includes('x.com') || url.includes('twitter.com')) return 'X';
    if (url.includes('threads.net') || url.includes('threads.com')) return 'Threads';
    if (url.includes('facebook.com')) return 'Facebook';
    return 'SNS';
}

// ★ 対象魚種に応じたソナー設定を取得
function getSonarSettings(targetFishArray) {
    let settings = { ...SONAR_CONFIG.default };
    for (const fish of targetFishArray) {
        if (SONAR_CONFIG.overrides[fish]) {
            settings = { ...settings, ...SONAR_CONFIG.overrides[fish] };
            break;
        }
    }
    if (typeof window.SONAR_MAX_COUNT === 'number') settings.maxSonars = window.SONAR_MAX_COUNT;
    if (typeof window.SONAR_MIN_DIST_KM === 'number') settings.minDistanceKm = window.SONAR_MIN_DIST_KM;
    if (typeof window.SONAR_SIZE_PX === 'number') settings.sonarSizePx = window.SONAR_SIZE_PX;
    return settings;
}

// ★ マップ上のソナーレーダー用のCSSを自動注入
function injectSonarStyles(sizePx) {
    const existing = document.getElementById('sonar-radar-styles');
    if (existing) existing.remove();

    const sweepSize = Math.max(20, sizePx - 8);
    const style = document.createElement('style');
    style.id = 'sonar-radar-styles';
    style.textContent = `
        .sonar-marker-wrapper {
            background: transparent;
            border: none;
            pointer-events: none;
        }
        .sonar-emitter {
            position: relative;
            width: ${sizePx}px;
            height: ${sizePx}px;
            display: flex;
            align-items: center;
            justify-content: center;
        }
        .sonar-core {
            width: 5px;
            height: 5px;
            background-color: #00ffcc;
            border-radius: 50%;
            box-shadow: 0 0 6px #00ffcc, 0 0 12px #00ffcc;
            z-index: 3;
        }
        .sonar-wave {
            position: absolute;
            top: 50%;
            left: 50%;
            width: 6px;
            height: 6px;
            transform: translate(-50%, -50%);
            border-radius: 50%;
            border: 1.5px solid rgba(0, 255, 204, 0.85);
            background: radial-gradient(circle, rgba(0, 255, 204, 0.22) 0%, rgba(0, 255, 204, 0) 70%);
            box-shadow: 0 0 6px rgba(0, 255, 204, 0.4);
            opacity: 0;
            animation: sonar-ping 3.2s cubic-bezier(0.1, 0.4, 0.3, 1) infinite;
        }
        .sonar-wave.delay-1 { animation-delay: 1.06s; }
        .sonar-wave.delay-2 { animation-delay: 2.12s; }

        .sonar-sweep {
            position: absolute;
            top: 4px;
            left: 4px;
            width: ${sweepSize}px;
            height: ${sweepSize}px;
            border-radius: 50%;
            background: conic-gradient(from 0deg, rgba(0, 255, 204, 0) 0deg, rgba(0, 255, 204, 0.02) 260deg, rgba(0, 255, 204, 0.4) 360deg);
            animation: sonar-rotate 4s linear infinite;
            border: 1px dashed rgba(0, 255, 204, 0.3);
            box-sizing: border-box;
        }

        @keyframes sonar-ping {
            0% { width: 6px; height: 6px; opacity: 1; }
            100% { width: ${sizePx}px; height: ${sizePx}px; opacity: 0; }
        }
        @keyframes sonar-rotate {
            from { transform: rotate(0deg); }
            to { transform: rotate(360deg); }
        }
    `;
    document.head.appendChild(style);
}

// ==========================================
// ★ SNS最新釣果から最寄りスポットカードを生成する関数
// ==========================================
window._articleAllZoomSpots = [];
window._articleSnsCatches = [];
window._articleTargetFishArray = [];
window._preloadedArticleTiles = new Set();

window.renderSnsNearestSpotCards = function(targetContainer, maxCount = 1, targetIndex = null, maxDistKm = 15) {
    const container = typeof targetContainer === 'string'
        ? document.querySelector(targetContainer)
        : targetContainer;
    if (!container) return;

    const singleIdx = targetIndex != null && targetIndex !== '' && Number(targetIndex) >= 1
        ? Math.floor(Number(targetIndex))
        : null;

    const countLimit = singleIdx ? singleIdx : Math.max(1, Number(maxCount) || 1);
    const distLimitKm = Math.max(0.1, Number(maxDistKm) || 15);

    const spots = window._articleAllZoomSpots || [];
    const snsList = window._articleSnsCatches || [];
    const targetFishArray = window._articleTargetFishArray || [];

    if (spots.length === 0 || snsList.length === 0 || targetFishArray.length === 0) {
        container.innerHTML = '';
        return;
    }

    const matchedPosts = snsList
        .filter(item => {
            if (!item || item.lat == null || item.lng == null || !item.fish) return false;
            const lat = Number(item.lat);
            const lng = Number(item.lng);
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
            return isTargetFishMatched(item.fish, targetFishArray);
        })
        .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

    if (matchedPosts.length === 0) {
        container.innerHTML = '';
        return;
    }

    const selectedCards = [];
    const usedSpotKeys = new Set();

    for (const post of matchedPosts) {
        if (selectedCards.length >= countLimit) break;

        const pLat = Number(post.lat);
        const pLng = Number(post.lng);

        let nearestSpot = null;
        let minDistance = Infinity;

        for (const spot of spots) {
            const spotKey = `${spot.prefName}_${spot.spotName}`;
            if (usedSpotKeys.has(spotKey)) continue;

            const d = calcDistanceKm(pLat, pLng, spot.lat, spot.lng);
            if (d <= distLimitKm && d < minDistance) {
                minDistance = d;
                nearestSpot = spot;
            }
        }

        if (nearestSpot) {
            const spotKey = `${nearestSpot.prefName}_${nearestSpot.spotName}`;
            usedSpotKeys.add(spotKey);

            selectedCards.push({
                prefName: nearestSpot.prefName,
                spotName: nearestSpot.spotName,
                href: nearestSpot.href,
                thumbUrl: nearestSpot.thumbUrl,
                fallbackThumbUrl: nearestSpot.fallbackThumbUrl,
                objectPosition: nearestSpot.objectPosition,
                preloadUrls: nearestSpot.preloadUrls || [],
                dateText: formatCatchDateJP(post.date),
                sourceName: resolveSnsSourceName(post)
            });
        }
    }

    const displayCards = singleIdx
        ? (selectedCards[singleIdx - 1] ? [selectedCards[singleIdx - 1]] : [])
        : selectedCards;

    if (displayCards.length === 0) {
        container.innerHTML = '';
        return;
    }

    displayCards.forEach(card => {
        (card.preloadUrls || []).forEach(u => {
            if (!window._preloadedArticleTiles.has(u)) {
                window._preloadedArticleTiles.add(u);
                const img = new Image();
                img.src = u;
            }
        });
    });

    const cardsHtml = displayCards.map(item => {
        const safePref = String(item.prefName || '').replace(/[<>&"']/g, '');
        const safeSpot = String(item.spotName || '').replace(/[<>&"']/g, '');
        const fullSpotTitle = safePref ? `${safePref} ${safeSpot}` : safeSpot;
        const altText = `${safeSpot}の画像`;
        const safeDate = String(item.dateText).replace(/[<>&"']/g, '');
        const safeSource = String(item.sourceName).replace(/[<>&"']/g, '');
        const posStyle = item.objectPosition ? ` style="object-position: ${item.objectPosition};"` : '';
        const onErrorAttr = item.fallbackThumbUrl
            ? ` onerror="this.onerror=null;this.src='${item.fallbackThumbUrl}';"`
            : '';

        return `
<div class="sns-spot-wrap">
  <a href="${item.href}" class="menu-card">
    <div class="menu-thumb">
      <img src="${item.thumbUrl}" alt="${altText}" loading="lazy" decoding="async"${posStyle}${onErrorAttr}>
      <span class="thumb-attribution">Leaflet | © 国土地理院</span>
    </div>
    <div class="menu-text">
      <h2>${fullSpotTitle}<br>この付近で${safeDate} ${safeSource}で投稿あり</h2>
    </div>
  </a>
</div>`;
    }).join('');

    // 見出し：既定は「最近の釣果情報」。data-heading="任意の文言" で変更、data-heading="none" で非表示
    const headingAttr = container.getAttribute('data-heading');
    const headingText = headingAttr === null ? '🎣 最近の釣果情報' : String(headingAttr).trim();
    const safeHeading = headingText.replace(/[<>&"']/g, '');
    const headingHtml = safeHeading && safeHeading !== 'none'
        ? `<h3 class="sns-heading">${safeHeading}</h3>`
        : '';

    container.innerHTML = headingHtml + cardsHtml;
};

// ==========================================
// ★ 登録魚種スポットカード（逆引き辞書対応・日替わりローテーション・ズーム値あり限定）
// ==========================================
window._articleRegisteredFishZoomSpots = [];
window._articlePrefDictionaryCache = window._articlePrefDictionaryCache || {};
window._articlePrefDictionaryPromises = window._articlePrefDictionaryPromises || {};
window._articleRegionCode = window._articleRegionCode || 'KANTO';
window._articleDisplayFishStr = window._articleDisplayFishStr || '';

function escapeArticleHtml(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, ch => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    }[ch]));
}

function getArticleTodayKey() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

function hashArticleSeed(str) {
    let h = 2166136261 >>> 0;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
}

function createArticleSeededRng(seed) {
    let a = seed >>> 0;
    return function() {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function shuffleSpotsBySeed(list, seedKey) {
    const arr = Array.isArray(list) ? list.slice() : [];
    const rng = createArticleSeededRng(hashArticleSeed(seedKey));
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = arr[i];
        arr[i] = arr[j];
        arr[j] = tmp;
    }
    return arr;
}

function loadArticlePrefDictionary(prefCode, regionCode) {
    const targetRegion = regionCode || window._articleRegionCode || window.TARGET_REGION_CODE || 'KANTO';
    const cleanPref = String(prefCode || '').trim().split('/').pop().split('_')[0];
    if (!cleanPref) return Promise.resolve(null);

    const cacheKey = `${targetRegion}_${cleanPref}`;
    if (Object.prototype.hasOwnProperty.call(window._articlePrefDictionaryCache, cacheKey)) {
        return Promise.resolve(window._articlePrefDictionaryCache[cacheKey]);
    }
    if (window._articlePrefDictionaryPromises[cacheKey]) {
        return window._articlePrefDictionaryPromises[cacheKey];
    }

    const dictUrl = `../${targetRegion}/${cleanPref}_dictionary.json`;
    const promise = fetch(dictUrl)
        .then(res => {
            if (!res.ok) return null;
            return res.json();
        })
        .then(json => {
            const validDict = (json && typeof json === 'object' && !Array.isArray(json)) ? json : null;
            window._articlePrefDictionaryCache[cacheKey] = validDict;
            return validDict;
        })
        .catch(() => {
            window._articlePrefDictionaryCache[cacheKey] = null;
            return null;
        })
        .finally(() => {
            delete window._articlePrefDictionaryPromises[cacheKey];
        });

    window._articlePrefDictionaryPromises[cacheKey] = promise;
    return promise;
}

function lookupArticleSpotDictEntry(dict, spotName) {
    if (!dict || !spotName) return null;
    if (dict[spotName]) return dict[spotName];
    const trimmed = String(spotName).trim();
    if (dict[trimmed]) return dict[trimmed];
    return null;
}


window.renderRegisteredFishSpotCards = async function(targetContainer, maxCount = 1, targetIndex = null, options = {}) {
    const container = typeof targetContainer === 'string'
        ? document.querySelector(targetContainer)
        : targetContainer;
    if (!container) return;

    const renderToken = (Number(container.dataset.regSpotRenderToken) || 0) + 1;
    container.dataset.regSpotRenderToken = String(renderToken);

    const opt = (options && typeof options === 'object') ? options : {};
    const filterSpotRaw = Array.isArray(opt.spot)
        ? opt.spot.join(',')
        : String(opt.spot || opt.name || container.getAttribute('data-spot') || container.getAttribute('data-name') || '').trim();
    const filterFishRaw = String(opt.fish || container.getAttribute('data-fish') || '').trim();
    const filterPrefRaw = String(opt.pref || container.getAttribute('data-pref') || '').trim();

    const filterSpotNames = filterSpotRaw
        ? filterSpotRaw.split(/[,、]/).map(s => s.trim()).filter(Boolean)
        : [];
    const isDirectSpotMode = filterSpotNames.length > 0;

    const singleIdx = targetIndex != null && targetIndex !== '' && Number(targetIndex) >= 1
        ? Math.floor(Number(targetIndex))
        : null;

    const hasExplicitCount = (maxCount != null && maxCount !== '' && Number(maxCount) >= 1);
    const countLimit = singleIdx
        ? singleIdx
        : (hasExplicitCount ? Math.max(1, Number(maxCount)) : (isDirectSpotMode ? filterSpotNames.length : 1));

    const filterFishDisplayList = filterFishRaw
        ? filterFishRaw.split(/[・,、／/]/).map(f => f.trim()).filter(Boolean)
        : [];
    const filterFishList = filterFishDisplayList
        .map(f => normalizeFishName(f))
        .filter(Boolean);
    const filterPrefList = filterPrefRaw
        ? filterPrefRaw.split(/[,、]/).map(p => p.trim()).filter(Boolean)
        : [];

    const matchesPref = (spot) => {
        if (filterPrefList.length === 0) return true;
        const prefCodeUpper = String(spot.prefCode || '').toUpperCase();
        const prefNameStr = String(spot.prefName || '');
        return filterPrefList.some(fp => {
            const fpUpper = fp.toUpperCase();
            return prefCodeUpper === fpUpper || prefNameStr === fp || prefNameStr.includes(fp);
        });
    };

    const regionCode = window._articleRegionCode || window.TARGET_REGION_CODE || 'KANTO';
    let displayCards = [];

    if (isDirectSpotMode) {
        // スポット名直接指定モード：記事の対象魚に関係なく全県のzoom付きスポットから指定順で抽出
        const allZoomSpots = window._articleAllZoomSpots || [];
        if (allZoomSpots.length === 0) {
            container.innerHTML = '';
            return;
        }

        const matchedDirect = [];
        const usedKeys = new Set();
        for (const targetName of filterSpotNames) {
            const found = allZoomSpots.find(spot => {
                if (!spot || String(spot.spotName || '').trim() !== targetName) return false;
                if (!matchesPref(spot)) return false;
                const key = `${spot.prefCode}_${spot.areaName}_${spot.spotName}`;
                return !usedKeys.has(key);
            });
            if (found) {
                const key = `${found.prefCode}_${found.areaName}_${found.spotName}`;
                usedKeys.add(key);
                matchedDirect.push(found);
            }
        }

        if (matchedDirect.length === 0) {
            container.innerHTML = '';
            return;
        }

        displayCards = singleIdx
            ? (matchedDirect[singleIdx - 1] ? [matchedDirect[singleIdx - 1]] : [])
            : matchedDirect.slice(0, countLimit);
    } else {
        const allRegisteredSpots = window._articleRegisteredFishZoomSpots || [];
        if (allRegisteredSpots.length === 0) {
            container.innerHTML = '';
            return;
        }

        const candidates = allRegisteredSpots.filter(spot => {
            if (filterFishList.length > 0) {
                const spotFishes = Array.isArray(spot.registeredFishes) ? spot.registeredFishes : [];
                const fishOk = filterFishList.some(f => spotFishes.includes(f));
                if (!fishOk) return false;
            }
            if (!matchesPref(spot)) return false;
            return true;
        });

        if (candidates.length === 0) {
            container.innerHTML = '';
            return;
        }

        const baseFishKey = (window._articleTargetFishArray || []).join(',');
        const seedKey = `${getArticleTodayKey()}|${regionCode}|${baseFishKey}|${filterFishList.join(',')}|${filterPrefList.join(',')}`;

        const shuffled = shuffleSpotsBySeed(candidates, seedKey);
        displayCards = singleIdx
            ? (shuffled[singleIdx - 1] ? [shuffled[singleIdx - 1]] : [])
            : shuffled.slice(0, countLimit);
    }

    if (displayCards.length === 0) {
        container.innerHTML = '';
        return;
    }

    // 選出されたスポットの所属県だけ逆引き辞書を並列取得（キャッシュ済みの県は即返却）
    const uniquePrefCodes = [...new Set(displayCards.map(c => c.prefCode).filter(Boolean))];
    const dictPairs = await Promise.all(
        uniquePrefCodes.map(async code => [code, await loadArticlePrefDictionary(code, regionCode)])
    );

    // 非同期完了後に新しい描画指示が割り込んでいれば破棄
    if (String(renderToken) !== container.dataset.regSpotRenderToken) return;

    const dictByPref = Object.fromEntries(dictPairs);

    displayCards.forEach(card => {
        (card.preloadUrls || []).forEach(u => {
            if (!window._preloadedArticleTiles.has(u)) {
                window._preloadedArticleTiles.add(u);
                const img = new Image();
                img.src = u;
            }
        });
    });

    const cardsHtml = displayCards.map(item => {
        const prefDict = dictByPref[item.prefCode] || null;
        const dictEntry = lookupArticleSpotDictEntry(prefDict, item.spotName);

        const waterName = dictEntry && dictEntry.waterName ? String(dictEntry.waterName).trim() : '';
        const regionalName = dictEntry && dictEntry.regionalName ? String(dictEntry.regionalName).trim() : '';
        const waterRegionalText = [waterName, regionalName].filter(Boolean).join(' ');
        // 逆引き辞書が存在しない県・未登録スポットのみ県名・エリア名でフォールバック
        const topMetaText = dictEntry
            ? waterRegionalText
            : [item.prefName, item.areaName].filter(Boolean).join(' ');

        let altText = '';
        if (dictEntry && dictEntry.alternateName) {
            altText = Array.isArray(dictEntry.alternateName)
                ? dictEntry.alternateName.map(a => String(a).trim()).filter(Boolean).join('・')
                : String(dictEntry.alternateName).trim();
        }
        const coopText = dictEntry && dictEntry.fishingCooperative
            ? String(dictEntry.fishingCooperative).trim()
            : '';

        const safeSpot = escapeArticleHtml(item.spotName || '');
        const altAttr = escapeArticleHtml(`${item.spotName || ''}の画像`);
        const posStyle = item.objectPosition ? ` style="object-position: ${escapeArticleHtml(item.objectPosition)};"` : '';
        const onErrorAttr = item.fallbackThumbUrl
            ? ` onerror="this.onerror=null;this.src='${escapeArticleHtml(item.fallbackThumbUrl)}';"`
            : '';

        const topMetaHtml = topMetaText
            ? `<div class="registered-spot-water-regional">${escapeArticleHtml(topMetaText)}</div>`
            : '';

        const subParts = [];
        if (altText) {
            subParts.push(`<span class="registered-spot-alt-name">${escapeArticleHtml(altText)}</span>`);
        }
        if (coopText) {
            subParts.push(`<span class="registered-spot-coop-name">${escapeArticleHtml(coopText)}</span>`);
        }
        const subMetaHtml = subParts.length > 0
            ? `<div class="registered-spot-sub-meta">${subParts.join('')}</div>`
            : '';

        return `
<div class="registered-spot-wrap">
  <a href="${escapeArticleHtml(item.href)}" class="menu-card">
    <div class="menu-thumb">
      <img src="${escapeArticleHtml(item.thumbUrl)}" alt="${altAttr}" loading="lazy" decoding="async"${posStyle}${onErrorAttr}>
      <span class="thumb-attribution">Leaflet | © 国土地理院</span>
    </div>
    <div class="menu-text registered-spot-text">
      ${topMetaHtml}
      <h2 class="registered-spot-title">${safeSpot}</h2>
      ${subMetaHtml}
    </div>
  </a>
</div>`;
    }).join('');

    // 見出し：通常は「📍 〇〇が狙えるスポット」、data-spot直接指定時は「📍 紹介スポット」。
    // data-heading="任意の文言" で上書き、data-heading="none" で非表示
    const headingAttr = container.getAttribute('data-heading');
    const defaultFishLabel = filterFishDisplayList.length > 0
        ? filterFishDisplayList.join('・')
        : (window._articleDisplayFishStr || '対象魚');
    const defaultHeading = (isDirectSpotMode && filterFishDisplayList.length === 0)
        ? '📍 紹介スポット'
        : `📍 ${defaultFishLabel}が狙えるスポット`;
    const headingText = headingAttr === null
        ? defaultHeading
        : String(headingAttr).trim();
    const headingHtml = headingText && headingText !== 'none'
        ? `<h3 class="registered-spot-heading">${escapeArticleHtml(headingText)}</h3>`
        : '';

    container.innerHTML = headingHtml + cardsHtml;
};

// スポット名直接指定のショートカット関数
window.renderSpotCardsByName = function(targetContainer, spotNames, options = {}) {
    const opt = (options && typeof options === 'object') ? { ...options } : {};
    opt.spot = Array.isArray(spotNames) ? spotNames.join(',') : String(spotNames || '');
    return window.renderRegisteredFishSpotCards(targetContainer, opt.count ?? null, opt.index ?? null, opt);
};

// ==========================================
// ★ 記事タイトル・本文見出しの1行フィット
//   最小サイズでも収まらない場合は元サイズに戻して自然に折り返す
// ==========================================
function fitArticleHeadings() {
  const targets = document.querySelectorAll(
    '.article-header h1, .article-section > h2, .article-section > h3'
  );

  targets.forEach(el => {
    if (!el.dataset.fitBaseFont) {
      const style = getComputedStyle(el);
      el.dataset.fitBaseFont = style.fontSize;
      el.dataset.fitOriginalFont = el.style.fontSize;
      el.dataset.fitOriginalWhiteSpace = el.style.whiteSpace;
    }

    const baseSize = parseFloat(el.dataset.fitBaseFont);
    if (!Number.isFinite(baseSize) || baseSize <= 0) return;

    el.style.fontSize = el.dataset.fitOriginalFont;
    el.style.whiteSpace = 'nowrap';

    const fits = () => el.scrollWidth <= el.clientWidth + 1;
    const minSize = baseSize * 0.72;

    el.style.fontSize = minSize + 'px';
    if (!fits()) {
      el.style.fontSize = el.dataset.fitOriginalFont;
      el.style.whiteSpace = el.dataset.fitOriginalWhiteSpace;
      return;
    }

    let low = minSize;
    let high = baseSize;
    for (let i = 0; i < 8; i++) {
      const mid = (low + high) / 2;
      el.style.fontSize = mid + 'px';
      if (fits()) low = mid;
      else high = mid;
    }

    el.style.fontSize = low + 'px';
    el.style.whiteSpace = 'nowrap';
  });
}

function scheduleArticleHeadingFit() {
  if (window._articleHeadingFitFrame) {
    cancelAnimationFrame(window._articleHeadingFitFrame);
  }
  window._articleHeadingFitFrame = requestAnimationFrame(fitArticleHeadings);
}

// ==========================================
// ★ 記事ページ用：sitemap.xml からカテゴリ別記事一覧を動的生成
//   （/articles/ 階層からの相対パス補正・4msスライス・遅延ロード対応）
// ==========================================
function resolveSiteRootPrefix() {
  const path = String(window.location.pathname || '');
  return /\/articles(\/|$)/i.test(path) ? '../' : '';
}

function resolveArticleListImageUrl(rawImg, rootPrefix) {
  const img = String(rawImg || '').trim();
  if (!img) return '';
  if (/^(https?:)?\/\//i.test(img) || img.startsWith('/') || img.startsWith('../') || img.startsWith('./')) {
    return img;
  }
  return rootPrefix + img;
}

function resolveArticleListHref(rawUrl, rootPrefix) {
  const url = String(rawUrl || '').trim();
  if (!url) return '#';
  const siteOriginMatch = url.match(/^https?:\/\/turiiko-navi\.com\/(.*)$/i);
  if (siteOriginMatch) {
    const relPath = siteOriginMatch[1];
    if (rootPrefix === '../' && relPath.startsWith('articles/')) {
      return relPath.slice('articles/'.length);
    }
    return rootPrefix + relPath;
  }
  return url;
}

window.loadAndRenderCategorizedArticles = function(targetDomId = 'article-list-container') {
  const targetDom = document.getElementById(targetDomId);
  if (!targetDom) return;

  targetDom.innerHTML = '<div style="text-align:center; padding:20px; color:#666;">記事を読み込み中...</div>';

  let isLoaded = false;
  const rootPrefix = resolveSiteRootPrefix();
  const articlesSitemapUrl = rootPrefix + 'sitemap-articles.xml';
  const legacySitemapUrl = rootPrefix + 'sitemap.xml';

  const executeLoad = async () => {
    if (isLoaded) return;
    isLoaded = true;

    try {
      let xmlText = '';
      try {
        const res = await fetch(articlesSitemapUrl, { priority: 'low' });
        if (res && res.ok) {
          const txt = await res.text();
          if (txt && txt.includes('ARTICLE_DATA:')) xmlText = txt;
        }
      } catch (e) {
        // 未分離環境のみ旧 sitemap.xml へフォールバック
      }
      if (!xmlText) {
        const legacyRes = await fetch(legacySitemapUrl, { priority: 'low' });
        if (!legacyRes.ok) throw new Error('サイトマップの取得に失敗しました');
        xmlText = await legacyRes.text();
      }

      const categoryOrder = [];
      const groupedArticles = {};

      const urlBlocks = xmlText.split('<url>');
      let idx = 1;

      await new Promise(resolve => {
        function parseXmlSlice() {
          const start = performance.now();
          while (idx < urlBlocks.length && (performance.now() - start) < 4) {
            const block = urlBlocks[idx++];
            if (!block.includes('ARTICLE_DATA:')) continue;

            const locMatch = block.match(/<loc>([^<]+)<\/loc>/);
            const dataMatch = block.match(/<!--\s*ARTICLE_DATA:\s*(\{[\s\S]*?\})\s*-->/);
            if (!locMatch || !dataMatch) continue;

            try {
              const articleData = JSON.parse(dataMatch[1]);
              articleData.url = locMatch[1].trim();
              const cat = articleData.category || 'その他の記事';
              if (!categoryOrder.includes(cat)) {
                categoryOrder.push(cat);
                groupedArticles[cat] = [];
              }
              groupedArticles[cat].push(articleData);
            } catch (e) {
              console.error('記事JSONパースエラー:', e);
            }
          }
          if (idx < urlBlocks.length) {
            requestAnimationFrame(parseXmlSlice);
          } else {
            resolve();
          }
        }
        requestAnimationFrame(parseXmlSlice);
      });

      let html = '';

      categoryOrder.forEach(categoryName => {
        const articles = groupedArticles[categoryName];
        if (!articles || articles.length === 0) return;

        html += `<h2 class="category-heading">${escapeArticleHtml(categoryName)}</h2>`;

        const compactItems = articles.filter(a => String(a.style || '').trim().toLowerCase() === 'compact');
        const textItems = articles.filter(a => String(a.style || '').trim().toLowerCase() === 'text');
        const listItems = articles.filter(a => {
          const s = String(a.style || '').trim().toLowerCase();
          return s !== 'compact' && s !== 'text';
        });

        if (compactItems.length > 0) {
          html += `<div class="article-list">`;
          compactItems.forEach(item => {
            const href = escapeArticleHtml(resolveArticleListHref(item.url, rootPrefix));
            const imgSrc = escapeArticleHtml(resolveArticleListImageUrl(item.image, rootPrefix));
            const safeTitle = escapeArticleHtml(item.title || '');
            html += `
            <a href="${href}" class="article-card">
              <img src="${imgSrc}" alt="${safeTitle}" width="320" height="240" loading="lazy" decoding="async" fetchpriority="low">
              <h3>${safeTitle}</h3>
            </a>`;
          });
          html += `</div>`;
        }

        if (listItems.length > 0) {
          html += `<div class="menu-list">`;
          listItems.forEach(item => {
            const href = escapeArticleHtml(resolveArticleListHref(item.url, rootPrefix));
            const imgSrc = escapeArticleHtml(resolveArticleListImageUrl(item.image, rootPrefix));
            const safeTitle = escapeArticleHtml(item.title || '');
            html += `
            <a href="${href}" class="menu-card">
              <div class="menu-thumb">
                <img src="${imgSrc}" alt="${safeTitle}" width="60" height="60" loading="lazy" decoding="async" fetchpriority="low">
              </div>
              <div class="menu-text">
                <h3>${safeTitle}</h3>
              </div>
            </a>`;
          });
          html += `</div>`;
        }

        if (textItems.length > 0) {
          html += `<div class="text-article-list"><div class="text-article-card">`;
          textItems.forEach(item => {
            const href = escapeArticleHtml(resolveArticleListHref(item.url, rootPrefix));
            const safeTitle = escapeArticleHtml(item.title || '');
            html += `
            <a href="${href}" class="text-article-item">
              <h3 class="text-article-title">${safeTitle}</h3>
              <span class="text-article-arrow" aria-hidden="true">›</span>
            </a>`;
          });
          html += `</div></div>`;
        }
      });

      if (html === '') {
        html = '<div style="text-align:center; padding:20px; color:#666;">記事が見つかりませんでした。</div>';
      }

      targetDom.innerHTML = html;
    } catch (err) {
      console.error(err);
      targetDom.innerHTML = '<div style="color:red; padding:20px;">記事の読み込みに失敗しました。</div>';
    }
  };

  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries) => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        executeLoad();
      }
    }, { rootMargin: '400px 0px' });
    observer.observe(targetDom);
  } else {
    executeLoad();
  }
};


// ==========================================
// ★ エリア攻略記事共通：OSMサムネイルカード座標同期（location_v2 / shop JSON対応）
//   - data-lookup-source="shop"     : ../{region}/{pref}_shop.json から座標照合
//   - data-lookup-source="location" : ../{region}/{pref}_location_v2.json（オブジェクト＆配列両対応・旧JSONフォールバック）
//   - 記事側に旧インラインJSが残っていても二重適用・競合しない安全設計
// ==========================================
window._osmLookupJsonCache = window._osmLookupJsonCache || {};

function calcArticleOsmTile(lat, lng, zoom = 14) {
  const rad = lat * Math.PI / 180;
  const n = Math.pow(2, zoom);
  const xFloat = (lng + 180) / 360 * n;
  const yFloat = (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 * n;
  const xt = Math.floor(xFloat);
  const yt = Math.floor(yFloat);
  return {
    url: `https://tile.openstreetmap.org/${zoom}/${xt}/${yt}.png`,
    pos: `${((xFloat - xt) * 100).toFixed(1)}% ${((yFloat - yt) * 100).toFixed(1)}%`
  };
}

function applyArticleOsmCoord(wrap, lat, lng) {
  if (!wrap || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
  const zoom = Number(wrap.getAttribute('data-osm-zoom')) || 14;
  const img = wrap.querySelector('.osm-thumb img');
  if (!img) return;
  const tile = calcArticleOsmTile(lat, lng, zoom);
  if (img.getAttribute('src') !== tile.url) {
    img.setAttribute('src', tile.url);
  }
  img.style.objectPosition = tile.pos;
  wrap.dataset.osmSynced = 'true';
}

function fetchArticleJsonCached(url) {
  if (!url) return Promise.resolve(null);
  if (!window._osmLookupJsonCache[url]) {
    window._osmLookupJsonCache[url] = fetch(url, { priority: 'low' })
      .then(res => (res && res.ok ? res.json() : null))
      .catch(() => null);
  }
  return window._osmLookupJsonCache[url];
}

function lookupArticleSpotCoordFromLocationData(data, key) {
  if (!data || !key) return null;
  const target = String(key).trim();
  if (!target) return null;

  // v2形式：{ v: 2, spots: { "スポット名": { lat, lng, ... } } }
  if (!Array.isArray(data) && data.spots && typeof data.spots === 'object' && !Array.isArray(data.spots)) {
    if (data.spots[target] && data.spots[target].lat != null && data.spots[target].lng != null) {
      return { lat: Number(data.spots[target].lat), lng: Number(data.spots[target].lng) };
    }
    const normTarget = target.replace(/\s+/g, '');
    for (const [spotName, spotObj] of Object.entries(data.spots)) {
      if (!spotObj) continue;
      if (String(spotName).replace(/\s+/g, '') === normTarget || String(spotObj.id || '') === target) {
        return { lat: Number(spotObj.lat), lng: Number(spotObj.lng) };
      }
    }
  }

  // 旧配列形式フォールバック
  const list = Array.isArray(data) ? data : (Array.isArray(data.spots) ? data.spots : []);
  const hit = list.find(s => s && (String(s.name || '').trim() === target || String(s.id || '').trim() === target));
  return hit ? { lat: Number(hit.lat), lng: Number(hit.lng) } : null;
}

window.initOsmPlaceCards = function() {
  if (window._osmPlaceCardsInitDone) return;
  const wraps = Array.from(document.querySelectorAll('.osm-place-wrap[data-lookup-source]'));
  if (wraps.length === 0) return;
  window._osmPlaceCardsInitDone = true;

  const rootPrefix = resolveSiteRootPrefix();
  const defaultRegion = window.TARGET_REGION_CODE || 'KANTO';
  const defaultPref = window.TARGET_PREF_CODE || 'CHIBA';

  const groups = new Map();
  wraps.forEach(wrap => {
    const source = String(wrap.getAttribute('data-lookup-source') || '').trim().toLowerCase();
    if (!source) return;
    const region = String(wrap.getAttribute('data-lookup-region') || defaultRegion).trim();
    const pref = String(wrap.getAttribute('data-lookup-pref') || defaultPref).trim();
    const groupKey = `${source}::${region}::${pref}`;
    if (!groups.has(groupKey)) {
      groups.set(groupKey, { source, region, pref, items: [] });
    }
    groups.get(groupKey).items.push(wrap);
  });

  groups.forEach(({ source, region, pref, items }) => {
    if (source === 'shop') {
      const shopUrl = `${rootPrefix}${region}/${pref}_shop.json`;
      fetchArticleJsonCached(shopUrl).then(data => {
        if (!data) return;
        const list = Array.isArray(data) ? data : (Array.isArray(data.shops) ? data.shops : Object.values(data));
        items.forEach(wrap => {
          const key = String(wrap.getAttribute('data-lookup-key') || '').replace(/\s+/g, '');
          if (!key) return;
          const hit = list.find(item => {
            const n = String((item && (item.name || item.title)) || '').replace(/\s+/g, '');
            return n && (
              n.indexOf(key) !== -1 ||
              (key.indexOf('大原') !== -1 && n.indexOf('アタック') !== -1 && n.indexOf('大原') !== -1) ||
              (key.indexOf('鴨川') !== -1 && n.indexOf('アタック') !== -1 && n.indexOf('鴨川') !== -1)
            );
          });
          if (hit) applyArticleOsmCoord(wrap, Number(hit.lat), Number(hit.lng));
        });
      });
    } else if (source === 'location') {
      const v2Url = `${rootPrefix}${region}/${pref}_location_v2.json`;
      const legacyUrl = `${rootPrefix}${region}/${pref}_location.json`;
      fetchArticleJsonCached(v2Url)
        .then(data => (data ? data : fetchArticleJsonCached(legacyUrl)))
        .then(data => {
          if (!data) return;
          items.forEach(wrap => {
            const key = String(wrap.getAttribute('data-lookup-key') || '').trim();
            if (!key) return;
            const coord = lookupArticleSpotCoordFromLocationData(data, key);
            if (coord) applyArticleOsmCoord(wrap, coord.lat, coord.lng);
          });
        });
    }
  });
};

document.addEventListener("DOMContentLoaded", function () {
  const targetFishStr = window.TARGET_FISH || '対象魚';
  const targetRegionCode = window.TARGET_REGION_CODE || 'KANTO';
  const targetRegionNameJP = window.TARGET_REGION_NAME_JP || '関東地方';

  const displayFishStr = targetFishStr.split(',').map(f => f.trim()).filter(Boolean).join('・');

  // 記事見出しは初回表示・画面幅変更・Webフォント読込後に再計算
  scheduleArticleHeadingFit();
  window.addEventListener('resize', scheduleArticleHeadingFit, { passive: true });
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(scheduleArticleHeadingFit);
  }

  // フッター付近の動的記事一覧コンテナが存在すれば自動描画
  if (document.getElementById('article-list-container')) {
    window.loadAndRenderCategorizedArticles('article-list-container');
  }

  // エリア攻略記事のOSMサムネイルカードが存在すれば座標同期を自動実行
  if (typeof window.initOsmPlaceCards === 'function') {
    window.initOsmPlaceCards();
  }

  const targetFishArray = targetFishStr
    .split(',')
    .map(f => normalizeFishName(f))
    .filter(Boolean);
  window._articleTargetFishArray = targetFishArray;
  window._articleRegionCode = targetRegionCode;
  window._articleDisplayFishStr = displayFishStr;

  const mapContainer = document.getElementById('fish-map');
  if (mapContainer) {
    mapContainer.setAttribute('aria-label', `${targetRegionNameJP}の${displayFishStr}釣果スポット分布マップ`);
    const parentSection = mapContainer.closest('section');
    if (parentSection) {
      const h3 = parentSection.querySelector('h3');
      if (h3) {
        const shortRegion = targetRegionNameJP.replace('地方', '');
        h3.textContent = `📍 ${shortRegion}の${displayFishStr}生息・釣果スポット`;
      }
    }
  }

  const hasMap = !!(mapContainer && typeof L !== 'undefined');
  const snsCardContainers = Array.from(document.querySelectorAll('.sns-nearest-spots'));
  const regCardContainers = Array.from(document.querySelectorAll('.registered-fish-spots'));
  const spotListContainer = document.getElementById('fish-spot-list');

  const needsSpotData = hasMap || snsCardContainers.length > 0 || regCardContainers.length > 0 || !!spotListContainer;
  if (!needsSpotData) {
    return;
  }

  const needsCompiledData = hasMap;
  const needsSnsData = hasMap || snsCardContainers.length > 0;
  const needsFishJson = hasMap || !!spotListContainer || regCardContainers.some(el => {
    const spotAttr = (el.getAttribute('data-spot') || el.getAttribute('data-name') || '').trim();
    return spotAttr === '';
  });

  const sonarSettings = getSonarSettings(targetFishArray);
  let map = null;
  let dotIcon = null;
  let sonarIcon = null;

  if (hasMap) {
    injectSonarStyles(sonarSettings.sonarSizePx);

    map = L.map('fish-map', {
      zoomControl: false,
      dragging: false,
      touchZoom: false,
      scrollWheelZoom: false,
      doubleClickZoom: false,
      boxZoom: false,
      keyboard: false,
      zoomSnap: 0.5,
      zoomDelta: 0.5
    }).setView([35.6, 140.0], 7);

    L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/ort/{z}/{x}/{y}.jpg', {
      attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank">© 国土地理院</a>'
    }).addTo(map);

    // 既存ソナーPane（背面: 650）と SNSソナーPane（前面: 655）を重ねて配置
    map.createPane('sonarPane');
    map.getPane('sonarPane').style.zIndex = 650;
    map.getPane('sonarPane').style.pointerEvents = 'none';

    map.createPane('snsSonarPane');
    map.getPane('snsSonarPane').style.zIndex = 655;
    map.getPane('snsSonarPane').style.pointerEvents = 'none';

    dotIcon = L.divIcon({
      className: 'fish-dot-marker',
      html: '',
      iconSize: [3, 3],
      iconAnchor: [1.5, 1.5]
    });

    const halfSize = sonarSettings.sonarSizePx / 2;
    sonarIcon = L.divIcon({
      className: 'sonar-marker-wrapper',
      html: `
        <div class="sonar-emitter">
          <div class="sonar-sweep"></div>
          <div class="sonar-wave"></div>
          <div class="sonar-wave delay-1"></div>
          <div class="sonar-wave delay-2"></div>
          <div class="sonar-core"></div>
        </div>
      `,
      iconSize: [sonarSettings.sonarSizePx, sonarSettings.sonarSizePx],
      iconAnchor: [halfSize, halfSize]
    });
  }

  async function loadFishSpots() {
    const regionUrl = `../${targetRegionCode}/${targetRegionCode}_region.csv`;
    const compiledDataUrl = `../data/compiled_data.json`;

    try {
      // 必須の地域CSVと、必要な補助データのみ並行取得
      const [res, compiledRes, snsJson] = await Promise.all([
        fetch(regionUrl),
        needsCompiledData ? fetch(compiledDataUrl).catch(() => null) : Promise.resolve(null),
        needsSnsData
          ? Promise.resolve()
              .then(() => (typeof window.loadSnsCatchData === 'function' ? window.loadSnsCatchData(targetRegionCode) : []))
              .catch(() => [])
          : Promise.resolve([])
      ]);

      if (!res || !res.ok) throw new Error("Region CSV fetch failed");

      window._articleSnsCatches = Array.isArray(snsJson) ? snsJson : [];

      // 1-A. compiled_data.json から対象魚種の既存ソナー座標を抽出（マップ表示時のみ）
      const allMatchedCatchPoints = [];
      const displaySonarPoints = [];

      if (hasMap && compiledRes && compiledRes.ok) {
        try {
          const compiledJson = await compiledRes.json();
          if (compiledJson && typeof compiledJson === 'object') {
            const mapData = Array.isArray(compiledJson.map_data) ? compiledJson.map_data : [];
            const blogData = Array.isArray(compiledJson.blog_data) ? compiledJson.blog_data : [];
            const rawList = [...mapData, ...blogData];

            const uniqueCoords = new Map();
            rawList.forEach(item => {
              if (!item || !item.fish || !item.lat || !item.lng) return;
              if (isTargetFishMatched(item.fish, targetFishArray)) {
                const key = `${Number(item.lat).toFixed(3)}_${Number(item.lng).toFixed(3)}`;
                const existing = uniqueCoords.get(key);
                if (!existing || item.date > existing.date) {
                  uniqueCoords.set(key, {
                    lat: Number(item.lat),
                    lng: Number(item.lng),
                    date: item.date || '',
                    count: (existing ? existing.count : 0) + 1
                  });
                } else {
                  existing.count += 1;
                }
              }
            });

            allMatchedCatchPoints.push(...uniqueCoords.values());

            const sortedCandidates = [...allMatchedCatchPoints].sort((a, b) => {
              if (b.count !== a.count) return b.count - a.count;
              return b.date.localeCompare(a.date);
            });

            for (const candidate of sortedCandidates) {
              if (displaySonarPoints.length >= sonarSettings.maxSonars) break;
              const isTooClose = displaySonarPoints.some(
                selected => calcDistanceKm(candidate.lat, candidate.lng, selected.lat, selected.lng) < sonarSettings.minDistanceKm
              );
              if (!isTooClose) {
                displaySonarPoints.push(candidate);
              }
            }
          }
        } catch (e) {
          console.warn("compiled_data.json の読み込みに失敗しました。既存ソナーをスキップして続行します:", e);
          allMatchedCatchPoints.length = 0;
          displaySonarPoints.length = 0;
        }
      }

      // 1-B. SNSデータから対象魚種のSNSソナーを抽出（マップ表示時のみ）
      const displaySnsSonarPoints = [];
      if (hasMap) {
        const snsUniqueCoords = new Map();
        window._articleSnsCatches.forEach(item => {
          if (!item || !item.lat || !item.lng || !item.fish) return;
          if (!isTargetFishMatched(item.fish, targetFishArray)) return;

          const key = `${Number(item.lat).toFixed(3)}_${Number(item.lng).toFixed(3)}`;
          const existing = snsUniqueCoords.get(key);
          const itemDate = String(item.date || '');

          if (!existing) {
            snsUniqueCoords.set(key, {
              lat: Number(item.lat),
              lng: Number(item.lng),
              date: itemDate,
              fish: item.fish || '',
              source: item.source || 'SNS',
              count: 1
            });
          } else {
            existing.count += 1;
            if (itemDate >= existing.date) {
              existing.date = itemDate;
              if (item.fish) existing.fish = item.fish;
              if (item.source) existing.source = item.source;
            }
          }
        });

        const sortedSnsCandidates = [...snsUniqueCoords.values()].sort((a, b) => {
          const scaleA = getSonarAgeScale(a.date);
          const scaleB = getSonarAgeScale(b.date);
          if (scaleB !== scaleA) return scaleB - scaleA;
          if (b.count !== a.count) return b.count - a.count;
          return b.date.localeCompare(a.date);
        });

        for (const candidate of sortedSnsCandidates) {
          if (displaySnsSonarPoints.length >= sonarSettings.maxSonars) break;
          const isTooClose = displaySnsSonarPoints.some(
            selected => calcDistanceKm(candidate.lat, candidate.lng, selected.lat, selected.lng) < sonarSettings.minDistanceKm
          );
          if (!isTooClose) {
            displaySnsSonarPoints.push(candidate);
          }
        }
      }

      // 2. 各都道府県のスポットデータを取得
      const text = await res.text();
      const lines = text.trim().split('\n');
      if (lines.length < 2) return;

      const headers = lines[0].split(',').map(h => h.trim().toLowerCase());
      const typeIdx = headers.indexOf('type');
      const urlIdx = headers.indexOf('url');

      if (typeIdx === -1 || urlIdx === -1) return;

      const prefCodes = [];
      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(',').map(c => c.trim());
        if (cols[typeIdx] === 'pref' && cols[urlIdx]) {
          const urlVal = cols[urlIdx];
          const pCode = urlVal.split('/')[1]?.split('_')[0] || urlVal.split('/')[0].split('_')[0];
          if (pCode && !prefCodes.includes(pCode)) {
            prefCodes.push(pCode);
          }
        }
      }

      const normalizeArticlePrefLocation = (prefCode, rawData) => {
        let prefNameJP = prefCode;
        const areaDict = {};
        const spots = [];

        // パターンA：location_v2.json（オブジェクト構造 { v: 2, pref, areas, spots }）
        if (rawData && !Array.isArray(rawData) && typeof rawData === 'object' && rawData.spots && typeof rawData.spots === 'object') {
          if (rawData.pref && rawData.pref.name) {
            prefNameJP = String(rawData.pref.name).trim() || prefCode;
          }
          if (rawData.areas && typeof rawData.areas === 'object') {
            Object.entries(rawData.areas).forEach(([areaKey, a]) => {
              if (!a || typeof a !== 'object') return;
              const aName = String(a.name || '').trim();
              if (!aName) return;
              areaDict[areaKey] = aName;
              const indivId = a.id != null
                ? String(a.id).trim()
                : (areaKey.includes('_') ? areaKey.slice(areaKey.lastIndexOf('_') + 1) : areaKey);
              if (indivId) areaDict[indivId] = aName;
            });
          }
          Object.entries(rawData.spots).forEach(([spotName, s]) => {
            if (!s || typeof s !== 'object') return;
            spots.push({
              name: spotName,
              individualId: s.id != null ? String(s.id) : (s.individualId != null ? String(s.individualId) : ''),
              lat: s.lat,
              lng: s.lng,
              zoom: s.zoom,
              areaId: s.areaId || '',
              icon: s.icon || '',
              type: s.type || '',
              notes: s.address != null ? String(s.address) : (s.notes != null ? String(s.notes) : ''),
              URL: s.URL || s.url || '',
              tags: Array.isArray(s.tags) ? s.tags : []
            });
          });
          return { prefNameJP, areaDict, spots };
        }

        // パターンB：旧 location.json（配列構造）フォールバック互換
        if (Array.isArray(rawData)) {
          rawData.forEach(s => {
            if (!s || typeof s !== 'object') return;
            if ((s.name === prefCode || s.individualId === 'parent') && s.individualId === 'parent' && s.notes) {
              prefNameJP = String(s.notes).trim() || prefCode;
            }
            if (s.areaId === prefCode && s.individualId && s.individualId !== 'parent') {
              const aName = String(s.name || '').trim();
              areaDict[s.individualId] = aName;
              areaDict[`${s.areaId}_${s.individualId}`] = aName;
            }
          });
          rawData.forEach(s => {
            if (!s || typeof s !== 'object') return;
            if (s.type === 'pref' || s.type === 'area' || s.individualId === 'parent') return;
            if (s.areaId === prefCode) return;
            spots.push(s);
          });
        }

        return { prefNameJP, areaDict, spots };
      };

      const fetchPrefLocationJson = async (prefCode) => {
        const v2Url = `../${targetRegionCode}/${prefCode}_location_v2.json`;
        const legacyUrl = `../${targetRegionCode}/${prefCode}_location.json`;

        try {
          const v2Res = await fetch(v2Url);
          if (v2Res && v2Res.ok) {
            return await v2Res.json();
          }
        } catch (e) {
          // 未移行県のみ旧 location.json へフォールバック
        }

        try {
          const legacyRes = await fetch(legacyUrl);
          if (legacyRes && legacyRes.ok) {
            return await legacyRes.json();
          }
        } catch (e) {
          console.warn(`${prefCode}_location_v2.json / _location.json の読み込みに失敗しました:`, e);
        }
        return null;
      };

      const fetchPromises = prefCodes.map(async (prefCode) => {
        const fishUrl = `../${targetRegionCode}/${prefCode}_fish.json`;

        const [rawLocData, fishRes] = await Promise.all([
          fetchPrefLocationJson(prefCode),
          needsFishJson ? fetch(fishUrl).catch(() => null) : Promise.resolve(null)
        ]);

        const normalizedLoc = normalizeArticlePrefLocation(prefCode, rawLocData);
        let fishData = {};

        if (fishRes && fishRes.ok) {
          try {
            const json = await fishRes.json();
            if (json && typeof json === 'object' && !Array.isArray(json)) fishData = json;
          } catch (e) {
            console.warn(`${prefCode}_fish.json の読み込みに失敗しました:`, e);
          }
        }

        return { normalizedLoc, fishData, prefCode };
      });

      const results = await Promise.all(fetchPromises);
      const bounds = hasMap ? L.latLngBounds() : null;
      const fishSpotLinks = [];
      const allZoomSpots = [];
      const registeredFishZoomSpots = [];
      const registeredSpotKeySet = new Set();

      results.forEach(({ normalizedLoc, fishData, prefCode }) => {
        const fishMap = {};
        const prefNameJP = normalizedLoc.prefNameJP || prefCode;
        const areaDict = normalizedLoc.areaDict || {};
        const spotList = Array.isArray(normalizedLoc.spots) ? normalizedLoc.spots : [];

        if (fishData && typeof fishData === 'object' && !Array.isArray(fishData)) {
          Object.values(fishData).forEach(areaData => {
            if (areaData && typeof areaData === 'object') {
              Object.entries(areaData).forEach(([spotName, fishes]) => {
                if (fishes && typeof fishes === 'object') {
                  fishMap[spotName] = Object.keys(fishes).join(',');
                }
              });
            }
          });
        }

        if (spotList.length > 0) {
          spotList.forEach(spot => {
            if (spot.type === 'pref' || spot.type === 'area' || spot.individualId === 'parent') return;

            const sLat = Number(spot.lat);
            const sLng = Number(spot.lng);
            const hasValidCoord = Number.isFinite(sLat) && Number.isFinite(sLng);

            const spotAreaIdStr = String(spot.areaId || '').trim();
            const areaIndividualId = spotAreaIdStr.startsWith(`${prefCode}_`)
              ? spotAreaIdStr.slice(prefCode.length + 1)
              : spotAreaIdStr.replace(`${prefCode}_`, '');
            const areaNameJP = areaDict[spotAreaIdStr] || areaDict[areaIndividualId] || '';

            const spotHref = areaNameJP
              ? `https://turiiko-navi.com/?region=${encodeURIComponent(targetRegionNameJP)}&pref=${encodeURIComponent(prefNameJP)}&area=${encodeURIComponent(areaNameJP)}&spot=${encodeURIComponent(spot.name)}`
              : '';

            const fStr = fishMap[spot.name] || fishMap[spot.individualId] || '';
            const fishArrayFromJSON = fStr ? fStr.split(',') : [];

            const fishArrayFromURL = [];
            if (spot.URL) {
              spot.URL.split(',').forEach(item => {
                fishArrayFromURL.push(item.split('|')[0]);
              });
            }

            const otherArray = [spot.notes, spot.name];
            const allSearchWordsRaw = [...fishArrayFromJSON, ...fishArrayFromURL, ...otherArray].filter(Boolean);
            const mappedSearchWords = allSearchWordsRaw.map(word => normalizeFishName(word));
            const uniqueRegisteredFishes = [...new Set(mappedSearchWords)];

            const isMatch = targetFishArray.some(targetFish => uniqueRegisteredFishes.includes(targetFish));

            const hasValidZoom = spot.zoom != null && String(spot.zoom).trim() !== '' && Number.isFinite(Number(spot.zoom));
            let zoomSpotEntry = null;

            if (hasValidCoord && hasValidZoom && spotHref) {
              const tileInfo = buildSpotTileData(spot);
              const fallbackInfo = buildSpotTileData({ ...spot, type: 'ort' });
              if (tileInfo && tileInfo.thumbUrl) {
                zoomSpotEntry = {
                  prefCode: prefCode,
                  prefName: prefNameJP,
                  areaName: areaNameJP,
                  spotName: spot.name,
                  lat: sLat,
                  lng: sLng,
                  zoom: spot.zoom,
                  type: spot.type || '',
                  href: spotHref,
                  thumbUrl: tileInfo.thumbUrl,
                  fallbackThumbUrl: fallbackInfo ? fallbackInfo.thumbUrl : '',
                  objectPosition: tileInfo.objectPosition,
                  preloadUrls: tileInfo.preloadUrls,
                  registeredFishes: uniqueRegisteredFishes
                };
                allZoomSpots.push(zoomSpotEntry);
              }
            }

            if (isMatch) {
              if (hasMap && hasValidCoord) {
                L.marker([sLat, sLng], { icon: dotIcon }).addTo(map);
                bounds.extend([sLat, sLng]);
              }

              if (spotHref) {
                fishSpotLinks.push({
                  prefName: prefNameJP,
                  spotName: spot.name,
                  href: spotHref
                });
              }

              if (zoomSpotEntry) {
                const regKey = `${prefCode}_${areaNameJP}_${spot.name}`;
                if (!registeredSpotKeySet.has(regKey)) {
                  registeredSpotKeySet.add(regKey);
                  registeredFishZoomSpots.push(zoomSpotEntry);
                }
              }
            }
          });
        }
      });

      window._articleAllZoomSpots = allZoomSpots;
      window._articleRegisteredFishZoomSpots = registeredFishZoomSpots;

      snsCardContainers.forEach(el => {
        const countAttr = el.getAttribute('data-count');
        const indexAttr = el.getAttribute('data-index');
        const maxKmAttr = el.getAttribute('data-max-km');
        const count = countAttr != null && countAttr !== '' ? Number(countAttr) : 1;
        const targetIdx = indexAttr != null && indexAttr !== '' ? Number(indexAttr) : null;
        const maxKm = maxKmAttr != null && maxKmAttr !== '' ? Number(maxKmAttr) : 15;
        window.renderSnsNearestSpotCards(el, count, targetIdx, maxKm);
      });

      regCardContainers.forEach(el => {
        const countAttr = el.getAttribute('data-count');
        const indexAttr = el.getAttribute('data-index');
        const fishAttr = el.getAttribute('data-fish');
        const prefAttr = el.getAttribute('data-pref');
        const spotAttr = el.getAttribute('data-spot') || el.getAttribute('data-name');
        const count = countAttr != null && countAttr !== '' ? Number(countAttr) : (spotAttr ? null : 1);
        const targetIdx = indexAttr != null && indexAttr !== '' ? Number(indexAttr) : null;
        window.renderRegisteredFishSpotCards(el, count, targetIdx, {
          fish: fishAttr || '',
          pref: prefAttr || '',
          spot: spotAttr || ''
        });
      });

      if (hasMap) {
        // 3-A. 既存ソナーレーダーを描画
        displaySonarPoints.forEach(sp => {
          L.marker([sp.lat, sp.lng], {
            icon: sonarIcon,
            pane: 'sonarPane',
            interactive: false
          }).addTo(map);
          bounds.extend([sp.lat, sp.lng]);
        });

        // 3-B. 既存ソナーの上にSNSデータ由来のソナーを重ねて描画
        const snsBaseSize = 48;
        displaySnsSonarPoints.forEach((pt, idx) => {
          const ageScale = getSonarAgeScale(pt.date);
          const finalSize = Math.max(6, Math.round(snsBaseSize * ageScale * 10) / 10);
          const offsetSec = ((idx * 0.9) % 3.2).toFixed(2);
          const delay2Sec = (Number(offsetSec) + 3.25).toFixed(2);
          const snsClass = getSnsColorClass(pt.source);

          L.marker([pt.lat, pt.lng], {
            icon: createSnsSonarDivIcon(finalSize, snsClass, offsetSec, delay2Sec),
            pane: 'snsSonarPane',
            interactive: false,
            keyboard: false
          }).addTo(map);
          bounds.extend([pt.lat, pt.lng]);
        });

        if (bounds && bounds.isValid()) {
          map.fitBounds(bounds, { padding: [15, 15] });
          map.setZoom(map.getZoom() + 0.5);
        }
      }

      // 4. スポットリストの描画
      if (spotListContainer && fishSpotLinks.length > 0) {
        spotListContainer.innerHTML = '';
        const groupedLinks = {};
        fishSpotLinks.forEach(link => {
          if (!groupedLinks[link.prefName]) {
            groupedLinks[link.prefName] = [];
          }
          groupedLinks[link.prefName].push(link);
        });

        for (const [pref, links] of Object.entries(groupedLinks)) {
          const details = document.createElement('details');
          details.className = 'pref-fold';
          if (!spotListContainer.querySelector('details')) details.open = true;

          const summary = document.createElement('summary');
          summary.className = 'pref-link-heading';
          const nameSpan = document.createElement('span');
          nameSpan.textContent = pref;
          const countSpan = document.createElement('span');
          countSpan.className = 'pref-count';
          countSpan.textContent = `${links.length}か所`;
          summary.appendChild(nameSpan);
          summary.appendChild(countSpan);
          details.appendChild(summary);

          const ul = document.createElement('ul');
          ul.style.listStyleType = 'none';
          ul.style.paddingLeft = '0';
          ul.style.display = 'flex';
          ul.style.flexWrap = 'wrap';
          ul.style.gap = '8px';
          ul.style.margin = '12px 0 15px 0';

          links.forEach(link => {
            const li = document.createElement('li');
            li.className = 'spot-link-item';
            li.innerHTML = `<a href="${link.href}" title="${link.prefName} ${link.spotName}の釣り場と天気・潮汐情報を見る">${link.spotName}</a>`;
            ul.appendChild(li);
          });

          details.appendChild(ul);
          spotListContainer.appendChild(details);
        }
      }
    } catch (e) {
      console.error(`${targetFishStr}スポットデータの展開エラー:`, e);
    }
  }

  loadFishSpots();
});
