// ==========================================
// dailyRecFeed.js (SSG静的HTMLハイドレート＋単一キャッシュ対応版)
//
// 仕様:
//  - /ai-data/daily_rec_cache.json を1回だけ取得（404並列fetch廃止・未生成時のみフォールバック）
//  - REGION画面：index.html に焼き込まれた静的HTMLをハイドレート（CLS/FOUCゼロ）
//  - PREF画面  ：該当県の事前生成HTML（<a href>内部リンク箇条書き）へ即時差し替え
//  - AREA画面  ：該当エリアの事前生成HTML（<a href>内部リンク1件）へ即時差し替え
//  - SPOT画面  ：非表示
//  - 通常タップで詳細モーダル（新聞記事風＋ソース元SNS釣果一覧）、修飾キー／ボットはスポット直リンク
//  - ヘッダー「注目釣り場（HOT）」ボタン＆1週間一覧モーダル（トップ・記事ページ共通）
// ==========================================
(function initDailyRecFeedModule() {
  'use strict';

  if (window.__dailyRecFeedInitialized) return;
  window.__dailyRecFeedInitialized = true;

  const LOOKBACK_MAX_DAYS = 7;
  const HOT_MAX_AGE_DAYS = 1;
  const COLLAPSE_STORAGE_KEY = 'turiiko_daily_rec_collapsed';
  const WEEK_JA = ['日', '月', '火', '水', '木', '金', '土'];

  const PREF_CANONICAL_URL_MAP = {
    CHIBA: '千葉県',
    KANAGAWA: '神奈川県',
    TOKYO: '東京都',
    IBARAKI: '茨城県栃木県',
    SAITAMA: '埼玉県群馬県'
  };

  const PREF_ALIAS_TO_CODE = {
    CHIBA: 'CHIBA',
    '千葉県': 'CHIBA',
    KANAGAWA: 'KANAGAWA',
    '神奈川県': 'KANAGAWA',
    TOKYO: 'TOKYO',
    '東京都': 'TOKYO',
    IBARAKI: 'IBARAKI',
    '茨城県': 'IBARAKI',
    '茨城県栃木県': 'IBARAKI',
    '栃木県': 'IBARAKI',
    SAITAMA: 'SAITAMA',
    '埼玉県': 'SAITAMA',
    '埼玉県群馬県': 'SAITAMA',
    '群馬県': 'SAITAMA'
  };

  let _cacheData = null;
  let _feedItems = [];
  let _itemsById = new Map();
  let _feedLoaded = false;
  let _feedPromise = null;
  let _lastViewKey = '';
  let _detailReturnToList = false;

  // ------------------------------------------
  // ユーティリティ
  // ------------------------------------------
  function escHtml(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, function(ch) {
      return {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      }[ch];
    });
  }

  function isArticlesPage() {
    return /\/articles(\/|$)/i.test(window.location.pathname || '');
  }

  function isSearchBotClient() {
    if (typeof window.isSearchBot === 'function') return !!window.isSearchBot();
    return /Googlebot|Google-InspectionTool|AdsBot-Google|Storebot-Google|bingbot/i.test(navigator.userAgent || '');
  }

  function getCacheJsonUrl(cacheKey) {
    const base = isArticlesPage() ? '../ai-data/daily_rec_cache.json' : '/ai-data/daily_rec_cache.json';
    // 検索ボットには日次キーを使い、同一日のクロール間でキャッシュ再利用させる
    const key = isSearchBotClient() ? String(cacheKey || '').slice(0, 8) : cacheKey;
    return base + '?v=' + key;
  }

  function getDataBaseUrl() {
    return isArticlesPage() ? '../data/daily_rec/' : '/data/daily_rec/';
  }

  function getJstNowParts(offsetDays) {
    const ms = Date.now() + 9 * 3600000 + (offsetDays || 0) * 86400000;
    const d = new Date(ms);
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    const h = String(d.getUTCHours()).padStart(2, '0');
    return {
      isoDate: y + '-' + m + '-' + day,
      cacheKey: y + m + day + h
    };
  }

  function diffIsoDays(isoA, isoB) {
    const ma = String(isoA || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const mb = String(isoB || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!ma || !mb) return NaN;
    const ta = Date.UTC(Number(ma[1]), Number(ma[2]) - 1, Number(ma[3]));
    const tb = Date.UTC(Number(mb[1]), Number(mb[2]) - 1, Number(mb[3]));
    return Math.round((ta - tb) / 86400000);
  }

  function formatShortDateJa(isoDate, withWeek) {
    const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return '';
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (!withWeek) return month + '/' + day;
    const dt = new Date(Date.UTC(Number(m[1]), month - 1, day));
    return month + '/' + day + '（' + WEEK_JA[dt.getUTCDay()] + '）';
  }

  function formatRelativeBadge(isoDate, todayIso) {
    const diff = diffIsoDays(todayIso, isoDate);
    if (diff === 0) return '本日 ' + formatShortDateJa(isoDate, false);
    if (diff === 1) return '昨日 ' + formatShortDateJa(isoDate, false);
    return formatShortDateJa(isoDate, false);
  }

  function getCleanTitle(item) {
    const spotName = item && item.spot && item.spot.name ? String(item.spot.name).trim() : '';
    if (spotName) return spotName + 'のおすすめ';
    const raw = String((item && item.title) || '').trim();
    return raw.replace(/^(?:東京都|神奈川県|千葉県|茨城県栃木県|茨城県|栃木県|埼玉県群馬県|埼玉県|群馬県)[・\s]+/, '') || '注目釣り場のおすすめ';
  }

  function getSpotName(item) {
    const spotName = item && item.spot && item.spot.name ? String(item.spot.name).trim() : '';
    if (spotName) return spotName;
    return getCleanTitle(item).replace(/のおすすめ$/, '');
  }

  function buildSpotHref(item) {
    if (item && item.href) return String(item.href);
    const prefCode = String((item && item.prefCode) || '').trim().toUpperCase();
    const canonicalPref = PREF_CANONICAL_URL_MAP[prefCode] || '';
    const areaName = String((item && item.areaName) || '').trim();
    const spotName = getSpotName(item);

    if (canonicalPref && areaName && spotName) {
      return '/?region=' + encodeURIComponent('関東地方') +
        '&pref=' + encodeURIComponent(canonicalPref) +
        '&area=' + encodeURIComponent(areaName) +
        '&spot=' + encodeURIComponent(spotName);
    }

    const rawUrl = item && item.spot && item.spot.url ? String(item.spot.url).trim() : '';
    if (rawUrl) {
      try {
        const u = new URL(rawUrl, window.location.origin);
        return '/' + u.search;
      } catch (e) {
        return rawUrl;
      }
    }
    return '/';
  }

  function buildGsiHeroMosaicHtml(lat, lng, spotName) {
    const nLat = Number(lat);
    const nLng = Number(lng);
    if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) return '';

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
        const src = 'https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/' + z + '/' + tx + '/' + ty + '.jpg';
        const fb = 'https://cyberjapandata.gsi.go.jp/xyz/ort/' + z + '/' + tx + '/' + ty + '.jpg';
        const altAttr = (r === (cy - rowStart) && c === 1) ? escHtml(spotName + 'の航空写真') : '';
        imgs.push(
          '<img class="daily-rec-hero-tile" src="' + escHtml(src) + '" alt="' + altAttr + '" width="256" height="256" loading="eager" decoding="async" onerror="this.onerror=null;this.src=\'' + escHtml(fb) + '\';">'
        );
      }
    }

    return '<div class="daily-rec-hero-mosaic" style="transform:translate(-' + offsetX + 'px,-' + offsetY + 'px);">' + imgs.join('') + '</div>';
  }

  function wmoToWeatherInfo(code) {
    const c = Number(code);
    if (!Number.isFinite(c)) return { icon: '☀️', label: '晴れ' };
    if (c === 0) return { icon: '☀️', label: '快晴' };
    if (c === 1) return { icon: '🌤️', label: '晴れ' };
    if (c === 2) return { icon: '⛅', label: '薄曇り' };
    if (c === 3) return { icon: '☁️', label: '曇り' };
    if (c === 45 || c === 48) return { icon: '🌫️', label: '霧' };
    if ((c >= 51 && c <= 67) || (c >= 80 && c <= 82)) return { icon: '☔', label: '雨' };
    if ((c >= 71 && c <= 77) || (c >= 85 && c <= 86)) return { icon: '⛄', label: '雪' };
    if (c >= 95) return { icon: '⛈️', label: '雷雨' };
    return { icon: '⛅', label: 'くもり' };
  }

  function formatNumClean(val, decimals) {
    const n = Number(val);
    if (!Number.isFinite(n)) return '';
    if (decimals === 0) return String(Math.round(n));
    return n.toFixed(decimals).replace(/\.?0+$/, '');
  }

  function getSnsClass(source) {
    const s = String(source || '').toLowerCase();
    if (s.indexOf('instagram') !== -1) return 'sns-instagram';
    if (s === 'x' || s.indexOf('twitter') !== -1) return 'sns-x';
    if (s.indexOf('facebook') !== -1) return 'sns-facebook';
    if (s.indexOf('threads') !== -1) return 'sns-threads';
    return 'sns-default';
  }

  function getSnsDisplayName(source) {
    const s = String(source || '').toLowerCase();
    if (s.indexOf('instagram') !== -1) return 'Instagram';
    if (s === 'x' || s.indexOf('twitter') !== -1) return 'X';
    if (s.indexOf('facebook') !== -1) return 'Facebook';
    if (s.indexOf('threads') !== -1) return 'Threads';
    return source ? String(source) : 'SNS';
  }

  function extractWeatherOverview(item) {
    if (item && item.weatherOverview && item.weatherOverview.label) {
      return item.weatherOverview;
    }
    const w = (item && item.weather) || {};
    const hours = Array.isArray(w.representativeHours) ? w.representativeHours : [];

    let repCode = null;
    const noon = hours.find(function(h) { return h && String(h.time || '').indexOf('12:') === 0; });
    if (noon && Number.isFinite(Number(noon.weatherCode))) {
      repCode = Number(noon.weatherCode);
    } else {
      for (let i = 0; i < hours.length; i++) {
        if (hours[i] && Number.isFinite(Number(hours[i].weatherCode))) {
          repCode = Number(hours[i].weatherCode);
          break;
        }
      }
    }

    const wi = wmoToWeatherInfo(repCode);
    const minT = Number.isFinite(Number(w.minTemperatureC)) ? formatNumClean(w.minTemperatureC, 1) : '';
    const maxT = Number.isFinite(Number(w.maxTemperatureC)) ? formatNumClean(w.maxTemperatureC, 1) : '';
    const tempText = (minT !== '' && maxT !== '') ? (minT + '〜' + maxT + '℃') : (maxT !== '' ? (maxT + '℃') : '');

    const popVal = Number.isFinite(Number(w.maxPrecipitationProbabilityPct))
      ? Math.round(Number(w.maxPrecipitationProbabilityPct))
      : null;
    const popText = popVal !== null ? (popVal + '%') : '';

    const windVal = Number.isFinite(Number(w.maxWindSpeedMs))
      ? formatNumClean(w.maxWindSpeedMs, 1)
      : '';
    const windText = windVal !== '' ? (windVal + 'm/s') : '';

    const hasWave = w.maxWaveHeightM !== null && w.maxWaveHeightM !== undefined && Number.isFinite(Number(w.maxWaveHeightM));
    const waveText = hasWave ? (formatNumClean(w.maxWaveHeightM, 2) + 'm') : '';

    return {
      icon: wi.icon,
      label: wi.label,
      tempText: tempText,
      popText: popText,
      windText: windText,
      waveText: waveText
    };
  }

  // ------------------------------------------
  // 記事ページ専用フォールバックCSS注入（トップページはmain.css側で0ms適用済み）
  // ------------------------------------------
  function injectFallbackStylesIfNeeded() {
    if (document.getElementById('daily-rec-feed-style')) return;
    // main.css を読み込んでいるトップページでは二重CSS注入をスキップ
    if (document.querySelector('link[href*="/css/main.css"]')) return;

    const css = [
      'body > header .nav { gap: 4px; }',
      '@media (max-width: 380px) { body > header .nav a { font-size: 0.72rem; padding: 8px 4px; } }',
      'body > header .nav a.daily-rec-nav-btn { position: relative; display: inline-flex; align-items: center; white-space: nowrap; }',
      '.daily-rec-hot-badge { display: none; position: absolute; top: 1px; right: 1px; font-size: 7.5px; font-weight: 900; line-height: 1; letter-spacing: 0.03em; color: #e60033; pointer-events: none; user-select: none; text-shadow: 0 0 2px #fff, 0 0 2px #fff; }',
      'body > header .nav a.daily-rec-nav-btn.has-hot .daily-rec-hot-badge { display: inline-block; }',
      '@media (min-width: 768px) and (min-height: 550px) {',
      '  body > header .nav { gap: 2px; }',
      '  body > header .nav a.daily-rec-nav-btn { font-size: 13.5px; }',
      '  body > header .nav a#dailyRecBtn::before { background-image: url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' viewBox=\'0 0 24 24\' fill=\'none\' stroke=\'%23191970\' stroke-width=\'2.1\' stroke-linecap=\'round\' stroke-linejoin=\'round\'%3E%3Cpath d=\'M12 2l2.6 5.4 6 .9-4.3 4.2 1 6-5.3-2.8-5.3 2.8 1-6-4.3-4.2 6-.9L12 2z\'/%3E%3C/svg%3E"); }',
      '  body > header .nav a.daily-rec-nav-btn .daily-rec-hot-badge { position: static; margin-left: auto; padding: 1px 5px; font-size: 9px; color: #e60033; background: rgba(230, 0, 51, 0.09); border: 1px solid rgba(230, 0, 51, 0.25); border-radius: 999px; text-shadow: none; }',
      '  #dailyRecListModal .modal-content, #dailyRecDetailModal .modal-content { width: min(92vw, 520px); }',
      '}',
      '#dailyRecListModal, #dailyRecDetailModal { display: none; position: fixed; inset: 0; z-index: 9999; overflow: hidden; background: rgba(10, 10, 50, 0.55); -webkit-backdrop-filter: blur(2px); backdrop-filter: blur(2px); overscroll-behavior: contain; touch-action: none; }',
      '#dailyRecListModal .modal-content, #dailyRecDetailModal .modal-content { width: min(92vw, 560px); max-height: 78vh; max-height: 78dvh; margin: 11vh auto 0; margin: 11dvh auto 0; padding: 0 10px 14px; overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; touch-action: pan-y; background: #f4f7fd; border-radius: 14px; box-shadow: 0 12px 32px rgba(0, 0, 0, 0.35); box-sizing: border-box; }',
      '#dailyRecListModal .modal-content::before { content: "今週の注目釣り場ピックアップ ・ 外側タップで閉じる"; }',
      '#dailyRecDetailModal .modal-content::before { content: "注目釣り場ピックアップ ・ 外側タップで閉じる"; }',
      '#dailyRecListModal .modal-content::before, #dailyRecDetailModal .modal-content::before { position: sticky; top: 0; z-index: 4; display: block; margin: 0 -10px 8px; padding: 10px 14px 8px; background: #f4f7fd; color: #191970; font-size: 12px; font-weight: bold; letter-spacing: 0.5px; border-bottom: 1px solid rgba(25, 25, 112, 0.15); }',
      '#dailyRecListBody { display: flex; flex-direction: column; gap: 6px; font-size: 12px; color: #191970; }',
      '.daily-rec-list-note { font-size: 11px; line-height: 1.5; color: #4a556e; padding: 2px 4px 4px; }',
      '.daily-rec-list-card { display: flex; flex-direction: column; gap: 4px; width: 100%; padding: 9px 10px 9px 11px; background: #fff; border: 1px solid rgba(25, 25, 112, 0.12); border-left: 3px solid #191970; border-radius: 6px; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05); color: #191970; font-family: inherit; text-align: left; cursor: pointer; box-sizing: border-box; }',
      '.daily-rec-list-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }',
      '.daily-rec-date-pill { display: inline-block; padding: 1px 7px; font-size: 10px; font-weight: 700; line-height: 1.45; color: #191970; background: #eef2ff; border-radius: 999px; white-space: nowrap; }',
      '.daily-rec-weather-inline { font-size: 11px; font-weight: 700; color: #2f4375; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
      '.daily-rec-list-title { font-size: 13.5px; font-weight: 800; line-height: 1.35; color: #191970; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '.daily-rec-list-snippet { font-size: 11.5px; line-height: 1.5; color: #3a455e; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }',
      '.daily-rec-empty { padding: 20px 12px; background: #fff; border: 1px solid rgba(25, 25, 112, 0.12); border-radius: 8px; font-size: 12px; color: #4a556e; text-align: center; line-height: 1.6; }',
      '#dailyRecDetailBody { display: flex; flex-direction: column; gap: 10px; color: #191970; }',
      '.daily-rec-back-btn { align-self: flex-start; padding: 4px 10px; font-family: inherit; font-size: 11.5px; font-weight: 700; color: #191970; background: #fff; border: 1px solid rgba(25, 25, 112, 0.22); border-radius: 999px; cursor: pointer; }',
      '.daily-rec-modal-paper { background: #ffffff; border: none; border-radius: 10px; box-shadow: 0 4px 10px rgba(0, 0, 0, 0.08); overflow: hidden; box-sizing: border-box; }',
      'a.daily-rec-newspaper-link { display: block; width: 100%; text-decoration: none; color: #191970; background: #fff; box-sizing: border-box; }',
      '.daily-rec-news-hero { position: relative; width: 100%; height: 148px; overflow: hidden; background: linear-gradient(135deg, #1b2f4e 0%, #2d4c78 100%); }',
      '.daily-rec-hero-mosaic { position: absolute; left: 50%; top: 50%; width: 768px; height: 512px; display: grid; grid-template-columns: repeat(3, 256px); grid-template-rows: repeat(2, 256px); pointer-events: none; }',
      '.daily-rec-hero-tile { display: block; width: 256px; height: 256px; margin: 0; padding: 0; border: none; }',
      '.daily-rec-news-hero::after { content: ""; position: absolute; inset: 0; background: linear-gradient(to bottom, rgba(10, 18, 42, 0.28) 0%, rgba(10, 18, 42, 0) 42%, rgba(10, 18, 42, 0.48) 100%); pointer-events: none; z-index: 1; }',
      '.daily-rec-hero-badge { position: absolute; top: 8px; left: 10px; z-index: 2; padding: 2px 8px; font-size: 10.5px; font-weight: 800; line-height: 1.4; color: #fff; background: rgba(25, 25, 112, 0.84); border: 1px solid rgba(255, 255, 255, 0.35); border-radius: 3px; pointer-events: none; }',
      '.daily-rec-hero-caption { position: absolute; left: 10px; bottom: 7px; z-index: 2; max-width: calc(100% - 110px); font-size: 11px; font-weight: 700; color: #fff; text-shadow: 0 1px 3px rgba(0, 0, 0, 0.85); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; pointer-events: none; }',
      '.daily-rec-hero-attr { position: absolute; right: 0; bottom: 0; z-index: 2; padding: 2px 5px; font-size: 8px; color: #222; background: rgba(255, 255, 255, 0.78); pointer-events: none; }',
      '.daily-rec-news-body { padding: 12px 14px 11px; background: #fff; }',
      '.daily-rec-news-headline { margin: 0; padding-bottom: 7px; border-bottom: 3px double rgba(25, 25, 112, 0.28); font-family: "Hiragino Mincho ProN", "Yu Mincho", "Noto Serif JP", Georgia, serif; font-size: 17px; font-weight: 800; line-height: 1.38; color: #191970; }',
      '.daily-rec-news-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; padding: 6px 0; border-bottom: 1px solid rgba(25, 25, 112, 0.14); font-size: 11px; font-weight: 700; color: #344569; }',
      '.daily-rec-news-article { margin: 9px 0 0 0; font-size: 13px; line-height: 1.78; color: #1e2638; text-align: justify; }',
      '.daily-rec-news-foot { display: flex; align-items: center; justify-content: flex-end; margin-top: 9px; padding-top: 7px; border-top: 1px dashed rgba(25, 25, 112, 0.18); font-size: 11.5px; font-weight: 700; color: #191970; }',
      '.daily-rec-sns-section { display: flex; flex-direction: column; gap: 6px; margin-top: 2px; }',
      '.daily-rec-sns-heading { margin: 0; padding-left: 8px; border-left: 3px solid #191970; font-size: 12px; font-weight: 800; line-height: 1.35; color: #191970; }',
      '.daily-rec-sns-list { display: flex; flex-direction: column; gap: 5px; font-size: 12px; color: #191970; }'
    ].join('\n');

    const styleEl = document.createElement('style');
    styleEl.id = 'daily-rec-feed-style';
    styleEl.textContent = css;
    document.head.appendChild(styleEl);
  }

  // ------------------------------------------
  // データ取得（単一キャッシュ daily_rec_cache.json 優先 → 未生成時のみフォールバック）
  // ------------------------------------------
  function normalizeAndStoreItems(rawItems, todayIso, nowMs) {
    const valid = [];
    const seen = new Set();

    (Array.isArray(rawItems) ? rawItems : []).forEach(function(item, idx) {
      if (!item || typeof item !== 'object') return;
      const targetDate = String(item.targetDate || '').trim();
      if (item.expiresAt) {
        const expMs = Date.parse(item.expiresAt);
        if (Number.isFinite(expMs) && nowMs > expMs) return;
      }
      const ageDays = diffIsoDays(todayIso, targetDate);
      if (Number.isFinite(ageDays) && ageDays > LOOKBACK_MAX_DAYS) return;

      const id = String(item.id || (targetDate + '_' + (item.prefCode || 'X') + '_' + idx));
      if (seen.has(id)) return;
      seen.add(id);

      valid.push({
        id: id,
        targetDate: targetDate,
        generatedAt: String(item.generatedAt || ''),
        expiresAt: String(item.expiresAt || ''),
        prefCode: String(item.prefCode || '').trim().toUpperCase(),
        areaId: String(item.areaId || '').trim().toUpperCase(),
        areaName: String(item.areaName || '').trim(),
        title: getCleanTitle(item),
        spotName: getSpotName(item),
        spot: item.spot || {},
        snsCatch: item.snsCatch || null,
        weather: item.weather || {},
        weatherOverview: extractWeatherOverview(item),
        description: String(item.description || '').trim(),
        href: buildSpotHref(item),
        _orderInDay: Number.isFinite(Number(item._orderInDay)) ? Number(item._orderInDay) : idx
      });
    });

    valid.sort(function(a, b) {
      if (a.targetDate !== b.targetDate) {
        return a.targetDate < b.targetDate ? 1 : -1;
      }
      return a._orderInDay - b._orderInDay;
    });

    _feedItems = valid;
    _itemsById = new Map();
    valid.forEach(function(it) {
      _itemsById.set(it.id, it);
    });
    _feedLoaded = true;
    window.dailyRecFeedItems = valid;
    updateHotBadgeState();
    return valid;
  }

  function fetchFallbackDailyFiles(todayIso, cacheKey, nowMs) {
    const baseDir = getDataBaseUrl();
    const dateList = [];
    for (let offset = 0; offset <= LOOKBACK_MAX_DAYS; offset++) {
      dateList.push(getJstNowParts(-offset).isoDate);
    }

    return Promise.allSettled(
      dateList.map(function(isoDate) {
        return fetch(baseDir + isoDate + '.json?v=' + cacheKey, { priority: 'low' })
          .then(function(res) { return res.ok ? res.json() : null; })
          .then(function(json) { return { isoDate: isoDate, json: json }; })
          .catch(function() { return null; });
      })
    ).then(function(results) {
      const flat = [];
      results.forEach(function(res) {
        if (!res || res.status !== 'fulfilled' || !res.value || !res.value.json) return;
        const payload = res.value.json;
        const tDate = String(payload.targetDate || res.value.isoDate || '').trim();
        const recs = Array.isArray(payload.recommendations) ? payload.recommendations : [];
        recs.forEach(function(rec, idx) {
          if (!rec || typeof rec !== 'object') return;
          flat.push({
            id: rec.id || (tDate + '_' + (rec.prefCode || 'X') + '_' + idx),
            targetDate: tDate,
            generatedAt: payload.generatedAt || '',
            expiresAt: payload.expiresAt || '',
            prefCode: rec.prefCode,
            areaId: rec.areaId,
            areaName: rec.areaName,
            title: rec.title,
            spot: rec.spot,
            snsCatch: rec.snsCatch,
            weather: rec.weather,
            description: rec.description,
            _orderInDay: idx
          });
        });
      });
      return normalizeAndStoreItems(flat, todayIso, nowMs);
    });
  }

  function loadDailyRecFeed() {
    if (_feedLoaded) return Promise.resolve(_feedItems);
    if (_feedPromise) return _feedPromise;

    const nowJst = getJstNowParts(0);
    const todayIso = nowJst.isoDate;
    const cacheKey = nowJst.cacheKey;
    const nowMs = Date.now();

    _feedPromise = fetch(getCacheJsonUrl(cacheKey), { priority: 'low' })
      .then(function(res) {
        if (!res.ok) throw new Error('cache_not_found');
        return res.json();
      })
      .then(function(cacheJson) {
        if (!cacheJson || !Array.isArray(cacheJson.items)) {
          throw new Error('invalid_cache');
        }
        _cacheData = cacheJson;
        return normalizeAndStoreItems(cacheJson.items, todayIso, nowMs);
      })
      .catch(function() {
        _cacheData = null;
        return fetchFallbackDailyFiles(todayIso, cacheKey, nowMs);
      })
      .catch(function(err) {
        console.warn('dailyRecFeed 取得スキップ:', err);
        _feedItems = [];
        _feedLoaded = true;
        return [];
      });

    return _feedPromise;
  }
  window.loadDailyRecFeed = loadDailyRecFeed;

  // ------------------------------------------
  // 共通：新聞一面記事風ブロック＆ソース元SNS一覧生成
  // ------------------------------------------
  function buildNewspaperLink(item, todayIso, opts) {
    const o = opts || {};
    const w = item.weatherOverview || extractWeatherOverview(item);
    const mosaicHtml = buildGsiHeroMosaicHtml(item.spot && item.spot.lat, item.spot && item.spot.lng, item.spotName);

    const metaItems = [];
    metaItems.push('<span class="daily-rec-news-meta-item">' + escHtml(w.icon + ' ' + w.label) + '</span>');
    if (w.tempText) metaItems.push('<span class="daily-rec-news-meta-item">気温 ' + escHtml(w.tempText) + '</span>');
    if (w.popText) metaItems.push('<span class="daily-rec-news-meta-item">降水 ' + escHtml(w.popText) + '</span>');
    if (w.windText) metaItems.push('<span class="daily-rec-news-meta-item">風 ' + escHtml(w.windText) + '</span>');
    if (w.waveText) metaItems.push('<span class="daily-rec-news-meta-item">波 ' + escHtml(w.waveText) + '</span>');

    const badgeText = o.badgeText || formatRelativeBadge(item.targetDate, todayIso);
    const heroHtml = mosaicHtml
      ? '<div class="daily-rec-news-hero">' +
          mosaicHtml +
          '<span class="daily-rec-hero-badge">' + escHtml(badgeText) + '</span>' +
          '<span class="daily-rec-hero-caption">' + escHtml(item.spotName) + (item.areaName ? '（' + escHtml(item.areaName) + '）' : '') + '</span>' +
          '<span class="daily-rec-hero-attr">Leaflet | © 国土地理院</span>' +
        '</div>'
      : '';

    const link = document.createElement('a');
    link.href = item.href;
    link.className = 'daily-rec-newspaper-link';
    link.innerHTML =
      heroHtml +
      '<article class="daily-rec-news-body">' +
        '<h3 class="daily-rec-news-headline">' + escHtml(item.title) + '</h3>' +
        '<div class="daily-rec-news-meta">' + metaItems.join('') + '</div>' +
        '<p class="daily-rec-news-article">' + escHtml(item.description || '最新の天気・釣果状況をもとにピックアップしたスポットです。') + '</p>' +
        '<div class="daily-rec-news-foot">' + escHtml(item.spotName) + 'の地図・予報・潮見表へ ›</div>' +
      '</article>';

    return link;
  }

  function buildSourceSnsSection(item) {
    const rawPosts = item && item.snsCatch && Array.isArray(item.snsCatch.posts)
      ? item.snsCatch.posts
      : [];

    const validPosts = rawPosts.filter(function(p) {
      return p && typeof p === 'object' && p.url;
    });
    if (!validPosts.length) return null;

    const sorted = validPosts.slice().sort(function(a, b) {
      const da = String(a.date || '').replace(/-/g, '/');
      const db = String(b.date || '').replace(/-/g, '/');
      if (da !== db) return da < db ? 1 : -1;
      const distA = Number.isFinite(Number(a.distanceKm)) ? Number(a.distanceKm) : 999;
      const distB = Number.isFinite(Number(b.distanceKm)) ? Number(b.distanceKm) : 999;
      return distA - distB;
    });

    const sec = document.createElement('section');
    sec.className = 'daily-rec-sns-section';
    sec.setAttribute('aria-label', 'ソース元のSNS釣果投稿');

    const heading = document.createElement('h4');
    heading.className = 'daily-rec-sns-heading';
    heading.textContent = '参考SNS釣果（' + sorted.length + '件）';
    sec.appendChild(heading);

    const listEl = document.createElement('div');
    listEl.className = 'daily-rec-sns-list';

    let prevDateKey = null;
    sorted.forEach(function(post) {
      const dateRaw = String(post.date || '').trim();
      const dateText = dateRaw ? dateRaw.replace(/-/g, '/') : '-';
      const dateKey = dateText.slice(0, 10);

      if (prevDateKey !== null && dateKey !== prevDateKey) {
        const divider = document.createElement('div');
        divider.className = 'modal-date-divider';
        divider.setAttribute('aria-hidden', 'true');
        listEl.appendChild(divider);
      }
      prevDateKey = dateKey;

      const fishText = Array.isArray(post.fish)
        ? post.fish.map(function(f) { return String(f || '').trim(); }).filter(Boolean).join('・')
        : String(post.fish || '-').trim();
      const distNum = Number(post.distanceKm);
      const distText = Number.isFinite(distNum) ? ('約' + formatNumClean(distNum, 1) + 'km') : '';
      const placeName = String(post.areaName || post.area_name || post.place || '周辺エリア').trim();
      const snsName = getSnsDisplayName(post.source);
      const snsClass = getSnsClass(post.source);
      const linkUrl = String(post.url || '#').trim();

      const row = document.createElement('div');
      row.className = 'sns-modal-row';
      row.innerHTML =
        '<span class="sns-col-date">' + escHtml(dateText) + '</span>' +
        '<span class="sns-col-pref">' + escHtml(distText) + '</span>' +
        '<span class="sns-col-place" title="' + escHtml(placeName) + '">' + escHtml(placeName) + '</span>' +
        '<span class="sns-col-fish" title="' + escHtml(fishText || '-') + '">' + escHtml(fishText || '-') + '</span>' +
        '<span class="sns-col-source ' + snsClass + '">' + escHtml(snsName) + '</span>' +
        '<a class="sns-col-link ' + snsClass + '" href="' + escHtml(linkUrl) + '" target="_blank" rel="noopener noreferrer">リンク↗</a>';

      listEl.appendChild(row);
    });

    sec.appendChild(listEl);
    return sec;
  }

  // ------------------------------------------
  // モーダル共通制御
  // ------------------------------------------
  function openModal(modalEl) {
    if (!modalEl) return;
    modalEl.style.display = 'block';
    const content = modalEl.querySelector('.modal-content');
    if (content) content.scrollTop = 0;
    document.documentElement.classList.add('is-modal-open');
  }

  function closeModal(modalEl) {
    if (!modalEl) return;
    modalEl.style.display = 'none';
    const anyOpen = document.querySelector(
      '#newsModal[style*="block"], #snsModal[style*="block"], #policyModal[style*="block"], #rankingBasisModal[style*="block"], #spotShareModal[style*="block"], #spotHistoryModal[style*="block"], #dailyRecListModal[style*="block"], #dailyRecDetailModal[style*="block"], #calendarOverlay[style*="flex"]'
    );
    if (!anyOpen) {
      document.documentElement.classList.remove('is-modal-open');
    }
  }

  function ensureModals() {
    let listModal = document.getElementById('dailyRecListModal');
    if (!listModal) {
      listModal = document.createElement('div');
      listModal.id = 'dailyRecListModal';
      listModal.className = 'modal';
      listModal.setAttribute('role', 'dialog');
      listModal.setAttribute('aria-modal', 'true');
      listModal.setAttribute('aria-label', '今週の注目釣り場ピックアップ一覧');
      listModal.innerHTML = '<div class="modal-content"><div id="dailyRecListBody"></div></div>';
      document.body.appendChild(listModal);

      listModal.addEventListener('click', function(e) {
        if (e.target === listModal) closeModal(listModal);
      });
    }

    let detailModal = document.getElementById('dailyRecDetailModal');
    if (!detailModal) {
      detailModal = document.createElement('div');
      detailModal.id = 'dailyRecDetailModal';
      detailModal.className = 'modal';
      detailModal.setAttribute('role', 'dialog');
      detailModal.setAttribute('aria-modal', 'true');
      detailModal.setAttribute('aria-label', '注目釣り場ピックアップ詳細');
      detailModal.innerHTML = '<div class="modal-content"><div id="dailyRecDetailBody"></div></div>';
      document.body.appendChild(detailModal);

      detailModal.addEventListener('click', function(e) {
        if (e.target === detailModal) closeModal(detailModal);
      });
    }

    return { listModal: listModal, detailModal: detailModal };
  }

  function openDetailModal(item, fromList) {
    if (!item) return;
    const modals = ensureModals();
    const body = document.getElementById('dailyRecDetailBody');
    if (!body) return;

    _detailReturnToList = !!fromList;
    if (fromList) {
      modals.listModal.style.display = 'none';
    }

    const todayIso = getJstNowParts(0).isoDate;
    body.innerHTML = '';

    if (_detailReturnToList) {
      const backBtn = document.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'daily-rec-back-btn';
      backBtn.id = 'dailyRecBackToListBtn';
      backBtn.textContent = '← 一覧に戻る';
      backBtn.addEventListener('click', function() {
        modals.detailModal.style.display = 'none';
        openListModal();
      });
      body.appendChild(backBtn);
    }

    const paperWrap = document.createElement('div');
    paperWrap.className = 'daily-rec-modal-paper';
    paperWrap.appendChild(buildNewspaperLink(item, todayIso, {
      badgeText: formatShortDateJa(item.targetDate, true) + ' 対象'
    }));
    body.appendChild(paperWrap);

    const snsSection = buildSourceSnsSection(item);
    if (snsSection) {
      body.appendChild(snsSection);
    }

    openModal(modals.detailModal);
  }

  function openListModal() {
    const modals = ensureModals();
    const body = document.getElementById('dailyRecListBody');
    if (!body) return;

    openModal(modals.listModal);

    if (!_feedLoaded) {
      body.innerHTML = '<div class="daily-rec-empty">読み込み中...</div>';
      loadDailyRecFeed().then(function() {
        renderListModalBody();
      });
    } else {
      renderListModalBody();
    }
  }

  function renderListModalBody() {
    const body = document.getElementById('dailyRecListBody');
    if (!body) return;

    if (!_feedItems.length) {
      body.innerHTML = '<div class="daily-rec-empty">現在表示できる注目釣り場情報はありません。<br>天候や釣果状況が整い次第、随時更新されます。</div>';
      return;
    }

    const todayIso = getJstNowParts(0).isoDate;
    body.innerHTML = '';

    const note = document.createElement('div');
    note.className = 'daily-rec-list-note';
    note.textContent = '直近1週間以内の注目釣り場ピックアップ（タップで概要とスポット詳細へ）';
    body.appendChild(note);

    let prevDate = null;
    _feedItems.forEach(function(item) {
      if (prevDate !== null && item.targetDate !== prevDate) {
        const div = document.createElement('div');
        div.className = 'modal-date-divider';
        div.setAttribute('aria-hidden', 'true');
        body.appendChild(div);
      }
      prevDate = item.targetDate;

      const w = item.weatherOverview || extractWeatherOverview(item);
      const summaryParts = [w.icon];
      if (w.tempText) summaryParts.push(w.tempText);
      if (w.windText) summaryParts.push('風' + w.windText);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'daily-rec-list-card';
      btn.innerHTML =
        '<div class="daily-rec-list-top">' +
          '<span class="daily-rec-date-pill">' + escHtml(formatRelativeBadge(item.targetDate, todayIso)) + '</span>' +
          '<span class="daily-rec-weather-inline">' + escHtml(summaryParts.join(' ')) + '</span>' +
        '</div>' +
        '<div class="daily-rec-list-title">' + escHtml(item.title) + '</div>' +
        '<div class="daily-rec-list-snippet">' + escHtml(item.description) + '</div>';

      btn.addEventListener('click', function() {
        openDetailModal(item, true);
      });
      body.appendChild(btn);
    });
  }

  // ------------------------------------------
  // ヘッダーボタン（静的HTMLがあればイベント紐付けのみ、記事ページでは自動追加）
  // ------------------------------------------
  function ensureHeaderButton() {
    const nav = document.querySelector('body > header .nav');
    if (!nav) return null;

    let btn = document.getElementById('dailyRecBtn');
    if (!btn) {
      btn = document.createElement('a');
      btn.href = '#';
      btn.id = 'dailyRecBtn';
      btn.className = 'daily-rec-nav-btn';
      btn.setAttribute('aria-label', '今週の注目釣り場ピックアップ');
      btn.innerHTML =
        '<span class="daily-rec-nav-label">注目釣り場</span>' +
        '<span class="daily-rec-hot-badge" aria-hidden="true">HOT</span>';
      nav.insertBefore(btn, nav.firstChild);
    }

    if (!btn.dataset.dailyRecBound) {
      btn.dataset.dailyRecBound = '1';
      btn.addEventListener('click', function(e) {
        e.preventDefault();
        openListModal();
      });
    }
    return btn;
  }

  function updateHotBadgeState() {
    const btn = document.getElementById('dailyRecBtn');
    if (!btn) return;
    const todayIso = getJstNowParts(0).isoDate;
    const hasFresh = _feedItems.some(function(item) {
      const diff = diffIsoDays(todayIso, item.targetDate);
      return Number.isFinite(diff) && diff >= 0 && diff <= HOT_MAX_AGE_DAYS;
    });
    btn.classList.toggle('has-hot', hasFresh);
  }

  // ------------------------------------------
  // 現在の画面状態（REGION / PREF / AREA / SPOT）判定
  // ------------------------------------------
  function detectCurrentView() {
    if (!document.getElementById('lf-map')) {
      return { mode: 'ARTICLE', prefCode: '', areaId: '', areaName: '' };
    }

    const sp = new URLSearchParams(window.location.search);
    const guideInfo = typeof window.resolveGuideArea === 'function' ? window.resolveGuideArea(sp) : null;
    const spotParam = (sp.get('spot') || '').trim();
    const areaParam = (sp.get('area') || '').trim() || (guideInfo ? String(guideInfo.area || '').trim() : '');
    const prefParam = (sp.get('pref') || '').trim() || (guideInfo ? String(guideInfo.pref || '').trim() : '');

    const accessBox = document.getElementById('accessInfoBox');
    const isAccessVisible = !!(accessBox && accessBox.style.display === 'block');
    if (spotParam || window.currentSpotId || isAccessVisible) {
      return { mode: 'SPOT', prefCode: '', areaId: '', areaName: '' };
    }

    let prefCode = '';
    if (prefParam && PREF_ALIAS_TO_CODE[prefParam]) {
      prefCode = PREF_ALIAS_TO_CODE[prefParam];
    } else if (prefParam && PREF_ALIAS_TO_CODE[prefParam.toUpperCase()]) {
      prefCode = PREF_ALIAS_TO_CODE[prefParam.toUpperCase()];
    } else if (guideInfo && guideInfo.prefCode) {
      prefCode = String(guideInfo.prefCode).trim().toUpperCase();
    } else if (window.currentPref) {
      const cp = String(window.currentPref).trim();
      prefCode = PREF_ALIAS_TO_CODE[cp] || PREF_ALIAS_TO_CODE[cp.toUpperCase()] || cp.toUpperCase();
    }

    if (areaParam) {
      const areaId = window.currentAreaId ? String(window.currentAreaId).trim().toUpperCase() : '';
      return { mode: 'AREA', prefCode: prefCode, areaId: areaId, areaName: areaParam };
    }

    if (prefParam || prefCode) {
      return { mode: 'PREF', prefCode: prefCode, areaId: '', areaName: '' };
    }

    return { mode: 'REGION', prefCode: '', areaId: '', areaName: '' };
  }

  // ------------------------------------------
  // 地図直下セクション：開閉状態・ハイドレート＆イベント委譲
  // ------------------------------------------
  function isUserCollapsed() {
    try {
      return sessionStorage.getItem(COLLAPSE_STORAGE_KEY) === '1';
    } catch (e) {
      return false;
    }
  }

  function setUserCollapsed(flag) {
    try {
      if (flag) sessionStorage.setItem(COLLAPSE_STORAGE_KEY, '1');
      else sessionStorage.removeItem(COLLAPSE_STORAGE_KEY);
    } catch (e) {}
  }

  function applyCollapseState(sec) {
    if (!sec) return;
    const collapsed = isUserCollapsed();
    sec.classList.toggle('is-collapsed', collapsed);
    const toggleBtn = sec.querySelector('#dailyRecToggleBtn');
    if (toggleBtn) {
      toggleBtn.setAttribute('aria-expanded', String(!collapsed));
    }
  }

  function toggleSectionCollapse(sec) {
    if (!sec) return;
    const next = !sec.classList.contains('is-collapsed');
    sec.classList.toggle('is-collapsed', next);
    setUserCollapsed(next);
    const toggleBtn = sec.querySelector('#dailyRecToggleBtn');
    if (toggleBtn) {
      toggleBtn.setAttribute('aria-expanded', String(!next));
    }
  }

  function ensureBelowMapSection() {
    if (!document.getElementById('lf-map')) return null;

    let sec = document.getElementById('daily-rec-section');
    if (!sec) {
      sec = document.createElement('aside');
      sec.id = 'daily-rec-section';
      sec.className = 'daily-rec-section';
      sec.setAttribute('aria-label', '今週の注目釣り場ピックアップ');
      sec.style.display = 'none';

      const headingWrap = document.querySelector('.page-main-heading-wrap');
      if (headingWrap && headingWrap.parentNode) {
        headingWrap.insertAdjacentElement('afterend', sec);
      } else {
        const lfMap = document.getElementById('lf-map');
        if (lfMap && lfMap.parentNode) {
          lfMap.insertAdjacentElement('afterend', sec);
        }
      }
    }

    // 1回だけイベント委譲をバインド（SSGハイドレート＆キャッシュ差し替え両対応）
    if (!sec.dataset.dailyRecDelegated) {
      sec.dataset.dailyRecDelegated = '1';

      sec.addEventListener('click', function(e) {
        const toggleBar = e.target.closest('#dailyRecToggleBtn');
        if (toggleBar && sec.contains(toggleBar)) {
          e.preventDefault();
          toggleSectionCollapse(sec);
          return;
        }

        const moreBtn = e.target.closest('[data-daily-rec-action="open-list"]');
        if (moreBtn && sec.contains(moreBtn)) {
          e.preventDefault();
          openListModal();
          return;
        }

        const modalTrigger = e.target.closest('[data-daily-rec-id]');
        if (modalTrigger && sec.contains(modalTrigger)) {
          // Ctrl/Cmd/Shift/中クリック時は通常の<a href>遷移（別タブ等）を尊重
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button === 1) return;
          const itemId = modalTrigger.getAttribute('data-daily-rec-id');
          const found = _itemsById.get(itemId);
          if (found) {
            e.preventDefault();
            openDetailModal(found, false);
          }
        }
      });

      sec.addEventListener('keydown', function(e) {
        const toggleBar = e.target.closest('#dailyRecToggleBtn');
        if (toggleBar && sec.contains(toggleBar) && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          toggleSectionCollapse(sec);
        }
      });
    }

    return sec;
  }

  // フォールバック用（キャッシュJSONが無い環境での動的描画）
  function renderSectionShellFallback(sec, opts) {
    const freshTagHtml = opts.freshLabel
      ? '<span class="daily-rec-fresh-tag">' + escHtml(opts.freshLabel) + '</span>'
      : '';

    sec.innerHTML =
      '<div class="daily-rec-box">' +
        '<div class="daily-rec-bar" role="button" tabindex="0" id="dailyRecToggleBtn" aria-expanded="true" aria-controls="dailyRecBody">' +
          '<div class="daily-rec-bar-left">' +
            '<h2 class="daily-rec-heading">' + escHtml(opts.heading) + '</h2>' +
            freshTagHtml +
          '</div>' +
        '</div>' +
        '<div class="daily-rec-body" id="dailyRecBody"></div>' +
      '</div>';

    applyCollapseState(sec);
    return document.getElementById('dailyRecBody');
  }

  function renderBelowMapFeed(force) {
    const view = detectCurrentView();
    const viewKey = [view.mode, view.prefCode, view.areaId, view.areaName, _feedItems.length].join('|');
    if (!force && viewKey === _lastViewKey) return;
    _lastViewKey = viewKey;

    if (view.mode === 'ARTICLE') return;

    const sec = ensureBelowMapSection();
    if (!sec) return;

    if (view.mode === 'SPOT' || !_feedItems.length) {
      sec.style.display = 'none';
      return;
    }

    const todayIso = getJstNowParts(0).isoDate;

    // 1. REGION画面：ビルド時焼き込みHTMLがあればそのままハイドレート、なければキャッシュHTMLを差し込み
    if (view.mode === 'REGION') {
      const existingBox = sec.querySelector('.daily-rec-box[data-ssg-daily-rec="REGION"]');
      if (existingBox && sec.style.display !== 'none') {
        applyCollapseState(sec);
        return;
      }
      if (_cacheData && _cacheData.regionHtml) {
        sec.innerHTML = _cacheData.regionHtml;
        applyCollapseState(sec);
        sec.style.display = 'block';
        return;
      }
      if (window._initialSsgDailyRecHtml && window._initialSsgDailyRecHtml.indexOf('data-ssg-daily-rec="REGION"') !== -1) {
        sec.innerHTML = window._initialSsgDailyRecHtml;
        applyCollapseState(sec);
        sec.style.display = 'block';
        return;
      }

      // キャッシュ未生成時のフォールバック描画
      const lead = _feedItems[0];
      if (!lead) { sec.style.display = 'none'; return; }
      const body = renderSectionShellFallback(sec, {
        heading: '今週の注目釣り場',
        freshLabel: formatShortDateJa(lead.targetDate, false) + '更新'
      });
      body.appendChild(buildNewspaperLink(lead, todayIso));
      if (_feedItems.length > 1) {
        const moreBtn = document.createElement('button');
        moreBtn.type = 'button';
        moreBtn.className = 'daily-rec-more-bar';
        moreBtn.setAttribute('data-daily-rec-action', 'open-list');
        moreBtn.textContent = '直近1週間の注目釣り場一覧（全' + _feedItems.length + '件）を見る ›';
        body.appendChild(moreBtn);
      }
      sec.style.display = 'block';
      return;
    }

    // 2. PREF画面：事前生成キャッシュHTML（<a href>内部リンク箇条書き）へ即時差し替え
    if (view.mode === 'PREF') {
      const prefCache = _cacheData && _cacheData.prefs && view.prefCode ? _cacheData.prefs[view.prefCode] : null;
      if (prefCache && prefCache.html) {
        sec.innerHTML = prefCache.html;
        applyCollapseState(sec);
        sec.style.display = 'block';
        return;
      }

      const matched = _feedItems.filter(function(item) {
        return view.prefCode && item.prefCode === view.prefCode;
      });
      if (!matched.length) {
        sec.style.display = 'none';
        return;
      }

      const body = renderSectionShellFallback(sec, {
        heading: '今週の注目釣り場',
        freshLabel: matched.length + '件'
      });
      const listEl = document.createElement('div');
      listEl.className = 'daily-rec-text-list';
      matched.forEach(function(item) {
        const row = document.createElement('a');
        row.href = item.href;
        row.className = 'daily-rec-text-item';
        row.setAttribute('data-daily-rec-id', item.id);
        row.innerHTML =
          '<span class="daily-rec-text-date">' + escHtml(formatShortDateJa(item.targetDate, false)) + '</span>' +
          '<span class="daily-rec-text-title">' + escHtml(item.title) + '</span>' +
          '<span class="daily-rec-text-arrow" aria-hidden="true">›</span>';
        listEl.appendChild(row);
      });
      body.appendChild(listEl);
      sec.style.display = 'block';
      return;
    }

    // 3. AREA画面：事前生成キャッシュHTML（<a href>内部リンク1件）へ即時差し替え
    if (view.mode === 'AREA') {
      let areaCache = null;
      if (_cacheData) {
        if (view.areaId && _cacheData.areas && _cacheData.areas[view.areaId]) {
          areaCache = _cacheData.areas[view.areaId];
        } else if (view.areaName && _cacheData.areasByName) {
          const prefAreaKey = (view.prefCode ? view.prefCode + '::' : '') + view.areaName;
          areaCache = _cacheData.areasByName[prefAreaKey] || _cacheData.areasByName[view.areaName] || null;
        }
      }
      if (areaCache && areaCache.html) {
        sec.innerHTML = areaCache.html;
        applyCollapseState(sec);
        sec.style.display = 'block';
        return;
      }

      const matched = _feedItems.filter(function(item) {
        if (view.areaId && item.areaId && item.areaId === view.areaId) return true;
        if (view.areaName && item.areaName && item.areaName === view.areaName) {
          if (!view.prefCode || !item.prefCode || item.prefCode === view.prefCode) return true;
        }
        return false;
      });
      if (!matched.length) {
        sec.style.display = 'none';
        return;
      }

      const lead = matched[0];
      const w = lead.weatherOverview || extractWeatherOverview(lead);
      const weatherParts = [w.icon + ' ' + w.label];
      if (w.tempText) weatherParts.push(w.tempText);
      if (w.windText) weatherParts.push('風' + w.windText);

      const body = renderSectionShellFallback(sec, {
        heading: 'このエリアの注目釣り場',
        freshLabel: formatShortDateJa(lead.targetDate, false)
      });
      const card = document.createElement('a');
      card.href = lead.href;
      card.className = 'daily-rec-front-card';
      card.setAttribute('data-daily-rec-id', lead.id);
      card.innerHTML =
        '<div class="daily-rec-front-meta">' +
          '<span class="daily-rec-date-pill">' + escHtml(formatRelativeBadge(lead.targetDate, todayIso)) + '</span>' +
          '<span class="daily-rec-weather-inline">' + escHtml(weatherParts.join(' / ')) + '</span>' +
        '</div>' +
        '<h3 class="daily-rec-front-title">' + escHtml(lead.title) + '</h3>' +
        '<p class="daily-rec-front-desc">' + escHtml(lead.description) + '</p>' +
        '<div class="daily-rec-front-cta">概要と釣り場詳細を見る ›</div>';
      body.appendChild(card);
      sec.style.display = 'block';
      return;
    }

    sec.style.display = 'none';
  }
  window.renderDailyRecFeed = renderBelowMapFeed;

  // ------------------------------------------
  // SPA画面遷移の自動追従フック
  // ------------------------------------------
  function bindNavigationHooks() {
    let rafId = 0;
    const scheduleRefresh = function() {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(function() {
        rafId = 0;
        if (!_feedLoaded) {
          const nextView = detectCurrentView();
          if (nextView.mode !== 'SPOT' && nextView.mode !== 'ARTICLE') {
            loadDailyRecFeed().then(function() {
              renderBelowMapFeed(true);
            });
          }
          return;
        }
        renderBelowMapFeed(false);
      });
    };

    ['pushState', 'replaceState'].forEach(function(method) {
      const orig = window.history && window.history[method];
      if (typeof orig === 'function' && !orig.__dailyRecWrapped) {
        const wrapped = function() {
          const ret = orig.apply(this, arguments);
          scheduleRefresh();
          return ret;
        };
        wrapped.__dailyRecWrapped = true;
        window.history[method] = wrapped;
      }
    });

    window.addEventListener('popstate', scheduleRefresh);

    if (typeof window.syncPageMainHeading === 'function' && !window.syncPageMainHeading.__dailyRecWrapped) {
      const origSync = window.syncPageMainHeading;
      const wrappedSync = function() {
        const ret = origSync.apply(this, arguments);
        scheduleRefresh();
        return ret;
      };
      wrappedSync.__dailyRecWrapped = true;
      window.syncPageMainHeading = wrappedSync;
    }

    const accessBox = document.getElementById('accessInfoBox');
    if (accessBox && typeof MutationObserver !== 'undefined') {
      const obs = new MutationObserver(scheduleRefresh);
      obs.observe(accessBox, { attributes: true, attributeFilter: ['style'] });
    }

    document.addEventListener('keydown', function(e) {
      if (e.key !== 'Escape') return;
      const detailModal = document.getElementById('dailyRecDetailModal');
      const listModal = document.getElementById('dailyRecListModal');
      if (detailModal && detailModal.style.display === 'block') {
        closeModal(detailModal);
      } else if (listModal && listModal.style.display === 'block') {
        closeModal(listModal);
      }
    });
  }

  // ------------------------------------------
  // 初期化エントリポイント
  // ------------------------------------------
  function boot() {
    injectFallbackStylesIfNeeded();
    ensureHeaderButton();
    ensureBelowMapSection(); // 静的焼き込みHTMLの開閉トグルをデータ取得前でも即座に操作可能にする
    bindNavigationHooks();

    const initialView = detectCurrentView();
    // 検索ボットのSPOT画面では非表示エリア用のキャッシュ通信＆空モーダル生成をスキップ（操作・遷移時は遅延リカバリ）
    if (isSearchBotClient() && initialView.mode === 'SPOT') {
      return;
    }

    ensureModals();
    loadDailyRecFeed().then(function() {
      renderBelowMapFeed(true);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
