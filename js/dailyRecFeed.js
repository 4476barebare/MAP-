// ==========================================
// dailyRecFeed.js
// 毎日のおすすめスポット速報（data/daily_rec/YYYY-MM-DD.json）
//
// 仕様:
//  - JST当日〜7日前（計8日分）を並列フェッチし、404（スキップ日）と期限切れを自動除外
//  - ヘッダーへ「注目釣場」ボタン（新着連動の極小赤HOTバッジ付き）を自動追加
//  - 地図直下（#page-main-heading-wrap 直後）へデフォルト展開・閉じるボタン付きで表示
//      REGION : 上部航空写真イメージ＋見出し＋気象欄＋本文全文の新聞一面記事デザイン
//               （記事エリア全体タップで対象スポットへ直接リンク／下部に一覧モーダル導線）
//      PREF   : 該当県のニュース一覧を箇条書き（text-article-card準拠）表示
//      AREA   : 該当エリアの新着1件のみ表示
//      SPOT   : 非表示
//  - PREF / AREA / 一覧モーダルからの各記事クリックで汎用詳細モーダルを表示
//    （県名非表示・本文＋天気概要のみ＋スポットカードでゼロクリック防止）
// ==========================================
(function initDailyRecFeedModule() {
  'use strict';

  if (window.__dailyRecFeedInitialized) return;
  window.__dailyRecFeedInitialized = true;

  const LOOKBACK_MAX_DAYS = 7; // 当日(0)〜7日前まで取得し、1週間(7日)超過は除外
  const HOT_MAX_AGE_DAYS = 1;  // 当日または前日の有効記事がある時のみHOT点灯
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

  let _feedItems = [];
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

  function getDataBaseUrl() {
    return isArticlesPage() ? '../data/daily_rec/' : '/data/daily_rec/';
  }

  // JST（UTC+9）の現在情報を返す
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

  // YYYY-MM-DD 同士の日数差（dateA - dateB）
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

  // 県名を含めない安全な見出し生成（spot.name優先）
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

  // 正規スポットURL組み立て（prefはサイト正規値を使用）
  function buildSpotHref(item) {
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

  // 緯度経度から国土地理院タイルサムネイル情報を算出（60x60カード用）
  function buildGsiTileInfo(lat, lng) {
    const nLat = Number(lat);
    const nLng = Number(lng);
    if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) return null;

    const z = 15;
    const n = Math.pow(2, z);
    const xFloat = ((nLng + 180) / 360) * n;
    const latRad = (nLat * Math.PI) / 180;
    const yFloat = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
    const x = Math.floor(xFloat);
    const y = Math.floor(yFloat);
    const posX = Math.max(0, Math.min(100, (xFloat - x) * 100));
    const posY = Math.max(0, Math.min(100, (yFloat - y) * 100));

    return {
      thumbUrl: 'https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/' + z + '/' + x + '/' + y + '.jpg',
      fallbackUrl: 'https://cyberjapandata.gsi.go.jp/xyz/ort/' + z + '/' + x + '/' + y + '.jpg',
      objectPosition: posX.toFixed(1) + '% ' + posY.toFixed(1) + '%'
    };
  }

  // 緯度経度から国土地理院3x2ワイド航空写真モザイクHTMLを生成（REGION新聞一面イメージ用）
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

    // 3列(cx-1..cx+1) x 2行(中心が常に縦25%〜75%に収まる2行)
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

  // WMO weatherCode → アイコン・ラベル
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

  // 天気概要オブジェクトを抽出（詳細時間帯は使わず概要のみ）
  function extractWeatherOverview(item) {
    const w = (item && item.weather) || {};
    const hours = Array.isArray(w.representativeHours) ? w.representativeHours : [];

    // 12:00優先、なければ先頭のweatherCodeを代表天気とする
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
  // スタイル自動注入（main.css / fish_article.css 非依存）
  // ------------------------------------------
  function injectStyles() {
    if (document.getElementById('daily-rec-feed-style')) return;

    const css = [
      /* ヘッダーボタン（スマホ・記事ページ・PCサイドバー共通） */
      'body > header .nav {',
      '  gap: 10px;',
      '}',
      '@media (max-width: 375px) {',
      '  body > header .nav { gap: 7px; }',
      '  body > header .nav a { font-size: 0.74rem; }',
      '}',
      'body > header .nav a.daily-rec-nav-btn {',
      '  position: relative;',
      '  display: inline-flex;',
      '  align-items: center;',
      '  white-space: nowrap;',
      '}',
      '.daily-rec-hot-badge {',
      '  display: none;',
      '  position: absolute;',
      '  top: -7px;',
      '  right: -5px;',
      '  font-size: 7.5px;',
      '  font-weight: 900;',
      '  line-height: 1;',
      '  letter-spacing: 0.03em;',
      '  color: #e60033;',
      '  pointer-events: none;',
      '  user-select: none;',
      '  text-shadow: 0 0 2px #fff, 0 0 2px #fff;',
      '}',
      'body > header .nav a.daily-rec-nav-btn.has-hot .daily-rec-hot-badge {',
      '  display: inline-block;',
      '}',
      /* 記事ページの .nav a padding(8px 6px) 時のHOT微調整 */
      'body:not(:has(#lf-map)) > header .nav a.daily-rec-nav-btn .daily-rec-hot-badge {',
      '  top: 1px;',
      '  right: 1px;',
      '}',
      /* PC・タブレット左サイドバー時 */
      '@media (min-width: 768px) and (min-height: 550px) {',
      '  body > header .nav { gap: 2px; }',
      '  body > header .nav a.daily-rec-nav-btn { font-size: 13.5px; }',
      '  body > header .nav a#dailyRecBtn::before {',
      '    background-image: url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' viewBox=\'0 0 24 24\' fill=\'none\' stroke=\'%23191970\' stroke-width=\'2.1\' stroke-linecap=\'round\' stroke-linejoin=\'round\'%3E%3Cpath d=\'M12 2l2.6 5.4 6 .9-4.3 4.2 1 6-5.3-2.8-5.3 2.8 1-6-4.3-4.2 6-.9L12 2z\'/%3E%3C/svg%3E");',
      '  }',
      '  body > header .nav a.daily-rec-nav-btn .daily-rec-hot-badge,',
      '  body:not(:has(#lf-map)) > header .nav a.daily-rec-nav-btn .daily-rec-hot-badge {',
      '    position: static;',
      '    margin-left: auto;',
      '    padding: 1px 5px;',
      '    font-size: 9px;',
      '    color: #e60033;',
      '    background: rgba(230, 0, 51, 0.09);',
      '    border: 1px solid rgba(230, 0, 51, 0.25);',
      '    border-radius: 999px;',
      '    text-shadow: none;',
      '  }',
      '}',

      /* 地図直下 注目釣り場セクション */
      '#daily-rec-section {',
      '  background: #fff;',
      '  padding: 10px 16px 4px 16px;',
      '  color: #191970;',
      '  box-sizing: border-box;',
      '}',
      '.daily-rec-box {',
      '  background: #fff;',
      '  border-radius: 10px;',
      '  box-shadow: 0 4px 10px rgba(0, 0, 0, 0.08);',
      '  border: 1px solid rgba(25, 25, 112, 0.14);',
      '  overflow: hidden;',
      '  box-sizing: border-box;',
      '}',
      '.daily-rec-bar {',
      '  display: flex;',
      '  align-items: center;',
      '  justify-content: space-between;',
      '  gap: 8px;',
      '  padding: 8px 10px 8px 12px;',
      '  background: #f4f7fd;',
      '  border-bottom: 1px solid rgba(25, 25, 112, 0.14);',
      '}',
      '#daily-rec-section.is-collapsed .daily-rec-bar {',
      '  border-bottom: none;',
      '  cursor: pointer;',
      '}',
      '.daily-rec-bar-left {',
      '  display: flex;',
      '  align-items: center;',
      '  gap: 6px;',
      '  min-width: 0;',
      '  flex: 1 1 auto;',
      '}',
      '.daily-rec-heading {',
      '  margin: 0;',
      '  padding-left: 8px;',
      '  border-left: 4px solid #191970;',
      '  font-size: 13.5px;',
      '  font-weight: 800;',
      '  line-height: 1.3;',
      '  color: #191970;',
      '  white-space: nowrap;',
      '  overflow: hidden;',
      '  text-overflow: ellipsis;',
      '}',
      '.daily-rec-fresh-tag {',
      '  flex: 0 0 auto;',
      '  font-size: 9.5px;',
      '  font-weight: 800;',
      '  line-height: 1.3;',
      '  padding: 1px 6px;',
      '  border-radius: 999px;',
      '  color: #e60033;',
      '  background: rgba(230, 0, 51, 0.08);',
      '  border: 1px solid rgba(230, 0, 51, 0.22);',
      '  white-space: nowrap;',
      '}',
      '.daily-rec-toggle-btn {',
      '  flex: 0 0 auto;',
      '  display: inline-flex;',
      '  align-items: center;',
      '  gap: 3px;',
      '  padding: 3px 8px;',
      '  font-family: inherit;',
      '  font-size: 11px;',
      '  font-weight: 700;',
      '  line-height: 1.3;',
      '  color: #191970;',
      '  background: #fff;',
      '  border: 1px solid rgba(25, 25, 112, 0.22);',
      '  border-radius: 999px;',
      '  cursor: pointer;',
      '  white-space: nowrap;',
      '  transition: background-color 0.15s ease;',
      '}',
      '.daily-rec-toggle-btn:active {',
      '  background: #eef2ff;',
      '}',
      '#daily-rec-section.is-collapsed .daily-rec-body {',
      '  display: none;',
      '}',

      /* =========================================
         REGION画面専用：新聞一面記事風レイアウト
         （上部航空写真イメージ＋見出し＋気象欄＋全文／全体がスポット直接リンク）
      ========================================= */
      'a.daily-rec-newspaper-link {',
      '  display: block;',
      '  width: 100%;',
      '  text-decoration: none;',
      '  color: #191970;',
      '  background: #fff;',
      '  box-sizing: border-box;',
      '  transition: background-color 0.15s ease;',
      '  -webkit-tap-highlight-color: rgba(25, 25, 112, 0.08);',
      '}',
      'a.daily-rec-newspaper-link:active {',
      '  background: #f5f8ff;',
      '}',
      '@media (hover: hover) and (pointer: fine) {',
      '  a.daily-rec-newspaper-link:hover { background: #fafcff; }',
      '  a.daily-rec-newspaper-link:hover .daily-rec-news-headline { text-decoration: underline; text-underline-offset: 3px; }',
      '}',

      /* 上側イメージ写真エリア（3x2国土地理院航空写真モザイク） */
      '.daily-rec-news-hero {',
      '  position: relative;',
      '  width: 100%;',
      '  height: 162px;',
      '  overflow: hidden;',
      '  background: linear-gradient(135deg, #1b2f4e 0%, #2d4c78 100%);',
      '  border-bottom: 1px solid rgba(25, 25, 112, 0.14);',
      '}',
      '.daily-rec-hero-mosaic {',
      '  position: absolute;',
      '  left: 50%;',
      '  top: 50%;',
      '  width: 768px;',
      '  height: 512px;',
      '  display: grid;',
      '  grid-template-columns: repeat(3, 256px);',
      '  grid-template-rows: repeat(2, 256px);',
      '  pointer-events: none;',
      '}',
      '.daily-rec-hero-tile {',
      '  display: block;',
      '  width: 256px;',
      '  height: 256px;',
      '  margin: 0;',
      '  padding: 0;',
      '  border: none;',
      '}',
      '.daily-rec-news-hero::after {',
      '  content: "";',
      '  position: absolute;',
      '  inset: 0;',
      '  background: linear-gradient(to bottom, rgba(10, 18, 42, 0.28) 0%, rgba(10, 18, 42, 0) 42%, rgba(10, 18, 42, 0.48) 100%);',
      '  pointer-events: none;',
      '  z-index: 1;',
      '}',
      '.daily-rec-hero-badge {',
      '  position: absolute;',
      '  top: 8px;',
      '  left: 10px;',
      '  z-index: 2;',
      '  display: inline-flex;',
      '  align-items: center;',
      '  gap: 5px;',
      '  padding: 2px 8px;',
      '  font-size: 10.5px;',
      '  font-weight: 800;',
      '  line-height: 1.4;',
      '  letter-spacing: 0.04em;',
      '  color: #fff;',
      '  background: rgba(25, 25, 112, 0.84);',
      '  border: 1px solid rgba(255, 255, 255, 0.35);',
      '  border-radius: 3px;',
      '  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.3);',
      '  pointer-events: none;',
      '}',
      '.daily-rec-hero-caption {',
      '  position: absolute;',
      '  left: 10px;',
      '  bottom: 7px;',
      '  z-index: 2;',
      '  max-width: calc(100% - 110px);',
      '  font-size: 11px;',
      '  font-weight: 700;',
      '  line-height: 1.3;',
      '  color: #fff;',
      '  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.85);',
      '  white-space: nowrap;',
      '  overflow: hidden;',
      '  text-overflow: ellipsis;',
      '  pointer-events: none;',
      '}',
      '.daily-rec-hero-attr {',
      '  position: absolute;',
      '  right: 0;',
      '  bottom: 0;',
      '  z-index: 2;',
      '  padding: 2px 5px;',
      '  font-size: 8px;',
      '  line-height: 1.15;',
      '  color: #222;',
      '  background: rgba(255, 255, 255, 0.78);',
      '  pointer-events: none;',
      '}',

      /* 新聞本文エリア */
      '.daily-rec-news-body {',
      '  padding: 12px 14px 11px;',
      '  background: #fff;',
      '}',
      '.daily-rec-news-headline {',
      '  margin: 0;',
      '  padding-bottom: 7px;',
      '  border-bottom: 3px double rgba(25, 25, 112, 0.28);',
      '  font-family: "Hiragino Mincho ProN", "Yu Mincho", "Noto Serif JP", Georgia, serif;',
      '  font-size: 17px;',
      '  font-weight: 800;',
      '  line-height: 1.38;',
      '  letter-spacing: 0.02em;',
      '  color: #191970;',
      '}',
      '.daily-rec-news-meta {',
      '  display: flex;',
      '  flex-wrap: wrap;',
      '  align-items: center;',
      '  gap: 4px 10px;',
      '  padding: 6px 0;',
      '  border-bottom: 1px solid rgba(25, 25, 112, 0.14);',
      '  font-size: 11px;',
      '  font-weight: 700;',
      '  line-height: 1.4;',
      '  color: #344569;',
      '}',
      '.daily-rec-news-meta-item {',
      '  display: inline-flex;',
      '  align-items: center;',
      '  gap: 3px;',
      '  white-space: nowrap;',
      '}',
      '.daily-rec-news-article {',
      '  margin: 9px 0 0 0;',
      '  font-size: 13px;',
      '  line-height: 1.78;',
      '  color: #1e2638;',
      '  text-align: justify;',
      '  word-break: break-word;',
      '}',
      '.daily-rec-news-foot {',
      '  display: flex;',
      '  align-items: center;',
      '  justify-content: flex-end;',
      '  gap: 4px;',
      '  margin-top: 9px;',
      '  padding-top: 7px;',
      '  border-top: 1px dashed rgba(25, 25, 112, 0.18);',
      '  font-size: 11.5px;',
      '  font-weight: 700;',
      '  color: #191970;',
      '}',

      /* AREA画面用コンパクトカード（モーダル経由） */
      '.daily-rec-front-card {',
      '  display: block;',
      '  width: 100%;',
      '  padding: 11px 12px 10px;',
      '  border: none;',
      '  background: #fff;',
      '  color: #191970;',
      '  text-align: left;',
      '  font-family: inherit;',
      '  cursor: pointer;',
      '  box-sizing: border-box;',
      '  transition: background-color 0.15s ease;',
      '  -webkit-tap-highlight-color: rgba(25, 25, 112, 0.08);',
      '}',
      '.daily-rec-front-card:active {',
      '  background: #f0f4ff;',
      '}',
      '@media (hover: hover) and (pointer: fine) {',
      '  .daily-rec-front-card:hover { background: #f8faff; }',
      '}',
      '.daily-rec-front-meta {',
      '  display: flex;',
      '  align-items: center;',
      '  justify-content: space-between;',
      '  gap: 8px;',
      '  margin-bottom: 4px;',
      '}',
      '.daily-rec-date-pill {',
      '  display: inline-block;',
      '  padding: 1px 7px;',
      '  font-size: 10px;',
      '  font-weight: 700;',
      '  line-height: 1.45;',
      '  color: #191970;',
      '  background: #eef2ff;',
      '  border-radius: 999px;',
      '  white-space: nowrap;',
      '}',
      '.daily-rec-weather-inline {',
      '  font-size: 11px;',
      '  font-weight: 700;',
      '  color: #2f4375;',
      '  white-space: nowrap;',
      '  overflow: hidden;',
      '  text-overflow: ellipsis;',
      '}',
      '.daily-rec-front-title {',
      '  margin: 0 0 5px 0;',
      '  font-size: 15px;',
      '  font-weight: 800;',
      '  line-height: 1.38;',
      '  color: #191970;',
      '}',
      '.daily-rec-front-desc {',
      '  margin: 0;',
      '  font-size: 12.5px;',
      '  line-height: 1.6;',
      '  color: #2b344d;',
      '  display: -webkit-box;',
      '  -webkit-line-clamp: 3;',
      '  line-clamp: 3;',
      '  -webkit-box-orient: vertical;',
      '  overflow: hidden;',
      '}',
      '.daily-rec-front-cta {',
      '  margin-top: 7px;',
      '  text-align: right;',
      '  font-size: 11.5px;',
      '  font-weight: 700;',
      '  color: #191970;',
      '}',
      '.daily-rec-more-bar {',
      '  display: flex;',
      '  align-items: center;',
      '  justify-content: center;',
      '  width: 100%;',
      '  padding: 9px 12px;',
      '  border: none;',
      '  border-top: 1px solid rgba(25, 25, 112, 0.12);',
      '  background: #f4f7fd;',
      '  color: #191970;',
      '  font-family: inherit;',
      '  font-size: 12px;',
      '  font-weight: 700;',
      '  cursor: pointer;',
      '  box-sizing: border-box;',
      '  transition: background-color 0.15s ease;',
      '}',
      '.daily-rec-more-bar:active {',
      '  background: #e8eefc;',
      '}',
      '@media (hover: hover) and (pointer: fine) {',
      '  .daily-rec-more-bar:hover { background: #edf2ff; }',
      '}',

      /* PREF画面 箇条書き（記事カード text スタイル準拠） */
      '.daily-rec-text-list {',
      '  display: flex;',
      '  flex-direction: column;',
      '  min-width: 0;',
      '  background: #fff;',
      '}',
      '.daily-rec-text-item {',
      '  display: flex;',
      '  align-items: center;',
      '  gap: 8px;',
      '  width: 100%;',
      '  min-width: 0;',
      '  min-height: 42px;',
      '  padding: 9px 10px 9px 12px;',
      '  border: none;',
      '  border-bottom: 1px solid rgba(25, 25, 112, 0.1);',
      '  background: #fff;',
      '  color: #191970;',
      '  font-family: inherit;',
      '  text-align: left;',
      '  cursor: pointer;',
      '  box-sizing: border-box;',
      '  transition: background-color 0.15s ease;',
      '  -webkit-tap-highlight-color: rgba(25, 25, 112, 0.08);',
      '}',
      '.daily-rec-text-item:last-child {',
      '  border-bottom: none;',
      '}',
      '.daily-rec-text-item:active {',
      '  background: #f0f4ff;',
      '}',
      '@media (hover: hover) and (pointer: fine) {',
      '  .daily-rec-text-item:hover { background: #f5f8fc; }',
      '  .daily-rec-text-item:hover .daily-rec-text-arrow { opacity: 0.85; transform: translateX(2px); }',
      '}',
      '.daily-rec-text-date {',
      '  flex: 0 0 auto;',
      '  padding: 1px 6px;',
      '  font-size: 10px;',
      '  font-weight: 700;',
      '  line-height: 1.45;',
      '  color: #191970;',
      '  background: #eef2ff;',
      '  border-radius: 4px;',
      '  white-space: nowrap;',
      '}',
      '.daily-rec-text-title {',
      '  flex: 1 1 auto;',
      '  min-width: 0;',
      '  font-size: 13.5px;',
      '  font-weight: 700;',
      '  line-height: 1.4;',
      '  color: #191970;',
      '  white-space: nowrap;',
      '  overflow: hidden;',
      '  text-overflow: ellipsis;',
      '}',
      '.daily-rec-text-arrow {',
      '  flex: 0 0 auto;',
      '  font-size: 16px;',
      '  line-height: 1;',
      '  color: #191970;',
      '  opacity: 0.45;',
      '  transition: transform 0.15s ease, opacity 0.15s ease;',
      '}',

      /* 共通モーダル枠（#dailyRecListModal / #dailyRecDetailModal） */
      '#dailyRecListModal,',
      '#dailyRecDetailModal {',
      '  display: none;',
      '  position: fixed;',
      '  inset: 0;',
      '  z-index: 9999;',
      '  overflow: hidden;',
      '  background: rgba(10, 10, 50, 0.55);',
      '  -webkit-backdrop-filter: blur(2px);',
      '  backdrop-filter: blur(2px);',
      '  overscroll-behavior: contain;',
      '  touch-action: none;',
      '}',
      '#dailyRecListModal .modal-content,',
      '#dailyRecDetailModal .modal-content {',
      '  width: min(92vw, 560px);',
      '  max-height: 78vh;',
      '  max-height: 78dvh;',
      '  margin: 11vh auto 0;',
      '  margin: 11dvh auto 0;',
      '  padding: 0 10px 14px;',
      '  overflow-y: auto;',
      '  overscroll-behavior: contain;',
      '  -webkit-overflow-scrolling: touch;',
      '  touch-action: pan-y;',
      '  background: #f4f7fd;',
      '  border-radius: 14px;',
      '  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.35);',
      '  box-sizing: border-box;',
      '}',
      '@media (min-width: 768px) and (min-height: 550px) {',
      '  #dailyRecListModal .modal-content,',
      '  #dailyRecDetailModal .modal-content {',
      '    width: min(92vw, 520px);',
      '  }',
      '}',
      '#dailyRecListModal .modal-content::before { content: "今週の注目釣り場ピックアップ ・ 外側タップで閉じる"; }',
      '#dailyRecDetailModal .modal-content::before { content: "注目釣り場ピックアップ ・ 外側タップで閉じる"; }',
      '#dailyRecListModal .modal-content::before,',
      '#dailyRecDetailModal .modal-content::before {',
      '  position: sticky;',
      '  top: 0;',
      '  z-index: 2;',
      '  display: block;',
      '  margin: 0 -10px 8px;',
      '  padding: 10px 14px 8px;',
      '  background: #f4f7fd;',
      '  color: #191970;',
      '  font-size: 12px;',
      '  font-weight: bold;',
      '  letter-spacing: 0.5px;',
      '  border-bottom: 1px solid rgba(25, 25, 112, 0.15);',
      '}',

      /* 一覧モーダル内カード */
      '#dailyRecListBody {',
      '  display: flex;',
      '  flex-direction: column;',
      '  gap: 6px;',
      '  font-size: 12px;',
      '  color: #191970;',
      '}',
      '.daily-rec-list-note {',
      '  font-size: 11px;',
      '  line-height: 1.5;',
      '  color: #4a556e;',
      '  padding: 2px 4px 4px;',
      '}',
      '.daily-rec-list-card {',
      '  display: flex;',
      '  flex-direction: column;',
      '  gap: 4px;',
      '  width: 100%;',
      '  padding: 9px 10px 9px 11px;',
      '  background: #fff;',
      '  border: 1px solid rgba(25, 25, 112, 0.12);',
      '  border-left: 3px solid #191970;',
      '  border-radius: 6px;',
      '  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05);',
      '  color: #191970;',
      '  font-family: inherit;',
      '  text-align: left;',
      '  cursor: pointer;',
      '  box-sizing: border-box;',
      '  transition: background-color 0.15s ease;',
      '}',
      '.daily-rec-list-card:active {',
      '  background: #f0f4ff;',
      '}',
      '@media (hover: hover) and (pointer: fine) {',
      '  .daily-rec-list-card:hover { background: #f6f9ff; }',
      '}',
      '.daily-rec-list-top {',
      '  display: flex;',
      '  align-items: center;',
      '  justify-content: space-between;',
      '  gap: 8px;',
      '}',
      '.daily-rec-list-title {',
      '  font-size: 13.5px;',
      '  font-weight: 800;',
      '  line-height: 1.35;',
      '  color: #191970;',
      '  min-width: 0;',
      '  overflow: hidden;',
      '  text-overflow: ellipsis;',
      '  white-space: nowrap;',
      '}',
      '.daily-rec-list-snippet {',
      '  font-size: 11.5px;',
      '  line-height: 1.5;',
      '  color: #3a455e;',
      '  display: -webkit-box;',
      '  -webkit-line-clamp: 2;',
      '  line-clamp: 2;',
      '  -webkit-box-orient: vertical;',
      '  overflow: hidden;',
      '}',
      '.daily-rec-empty {',
      '  padding: 20px 12px;',
      '  background: #fff;',
      '  border: 1px solid rgba(25, 25, 112, 0.12);',
      '  border-radius: 8px;',
      '  font-size: 12px;',
      '  color: #4a556e;',
      '  text-align: center;',
      '  line-height: 1.6;',
      '}',

      /* 汎用詳細モーダル */
      '#dailyRecDetailBody {',
      '  display: flex;',
      '  flex-direction: column;',
      '  gap: 10px;',
      '  color: #191970;',
      '}',
      '.daily-rec-back-btn {',
      '  align-self: flex-start;',
      '  padding: 4px 10px;',
      '  font-family: inherit;',
      '  font-size: 11.5px;',
      '  font-weight: 700;',
      '  color: #191970;',
      '  background: #fff;',
      '  border: 1px solid rgba(25, 25, 112, 0.22);',
      '  border-radius: 999px;',
      '  cursor: pointer;',
      '}',
      '.daily-rec-detail-card {',
      '  background: #fff;',
      '  border: 1px solid rgba(25, 25, 112, 0.12);',
      '  border-left: 3px solid #191970;',
      '  border-radius: 8px;',
      '  padding: 12px;',
      '  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05);',
      '}',
      '.daily-rec-detail-date {',
      '  display: inline-block;',
      '  padding: 2px 8px;',
      '  margin-bottom: 6px;',
      '  font-size: 10.5px;',
      '  font-weight: 700;',
      '  color: #191970;',
      '  background: #eef2ff;',
      '  border-radius: 999px;',
      '}',
      '.daily-rec-detail-title {',
      '  margin: 0 0 8px 0;',
      '  font-size: 16px;',
      '  font-weight: 800;',
      '  line-height: 1.4;',
      '  color: #191970;',
      '}',
      '.daily-rec-detail-desc {',
      '  margin: 0;',
      '  font-size: 13px;',
      '  line-height: 1.7;',
      '  color: #222b40;',
      '}',
      '.daily-rec-weather-box {',
      '  background: #fff;',
      '  border: 1px solid rgba(25, 25, 112, 0.12);',
      '  border-radius: 8px;',
      '  padding: 10px 12px;',
      '}',
      '.daily-rec-weather-heading {',
      '  font-size: 11.5px;',
      '  font-weight: 800;',
      '  color: #191970;',
      '  margin: 0 0 8px 0;',
      '  padding-left: 7px;',
      '  border-left: 3px solid #191970;',
      '}',
      '.daily-rec-weather-grid {',
      '  display: grid;',
      '  grid-template-columns: repeat(2, minmax(0, 1fr));',
      '  gap: 6px;',
      '}',
      '.daily-rec-weather-stat {',
      '  display: flex;',
      '  flex-direction: column;',
      '  gap: 1px;',
      '  padding: 6px 8px;',
      '  background: #f5f8fc;',
      '  border-radius: 6px;',
      '}',
      '.daily-rec-weather-label {',
      '  font-size: 10px;',
      '  color: #5b6782;',
      '  font-weight: 600;',
      '}',
      '.daily-rec-weather-val {',
      '  font-size: 12.5px;',
      '  font-weight: 800;',
      '  color: #191970;',
      '}',

      /* モーダル下部スポットカード（.menu-card 統一） */
      '.daily-rec-spot-cta-label {',
      '  font-size: 11px;',
      '  font-weight: 700;',
      '  color: #4a556e;',
      '  margin: 2px 0 -4px 2px;',
      '}',
      'a.daily-rec-spot-card {',
      '  display: flex;',
      '  align-items: center;',
      '  gap: 12px;',
      '  padding: 9px;',
      '  background: #fff;',
      '  border: 1px solid rgba(25, 25, 112, 0.16);',
      '  border-radius: 10px;',
      '  text-decoration: none;',
      '  color: #191970;',
      '  box-shadow: 0 4px 10px rgba(25, 25, 112, 0.1);',
      '  box-sizing: border-box;',
      '  transition: transform 0.15s ease, box-shadow 0.15s ease;',
      '}',
      'a.daily-rec-spot-card:active {',
      '  transform: translateY(1px) scale(0.98);',
      '}',
      '@media (hover: hover) and (pointer: fine) {',
      '  a.daily-rec-spot-card:hover {',
      '    transform: translateY(-2px);',
      '    box-shadow: 0 6px 14px rgba(25, 25, 112, 0.16);',
      '  }',
      '}',
      '.daily-rec-spot-thumb {',
      '  position: relative;',
      '  width: 60px;',
      '  height: 60px;',
      '  flex-shrink: 0;',
      '  border-radius: 6px;',
      '  overflow: hidden;',
      '  background: #eef3f8;',
      '}',
      '.daily-rec-spot-thumb img {',
      '  width: 100%;',
      '  height: 100%;',
      '  object-fit: cover;',
      '  display: block;',
      '}',
      '.daily-rec-spot-attr {',
      '  position: absolute;',
      '  right: 0;',
      '  bottom: 0;',
      '  background: rgba(255, 255, 255, 0.75);',
      '  color: #333;',
      '  font-size: 6px;',
      '  line-height: 1.1;',
      '  padding: 1px 2px;',
      '  white-space: nowrap;',
      '  pointer-events: none;',
      '  transform: scale(0.75);',
      '  transform-origin: right bottom;',
      '}',
      '.daily-rec-spot-info {',
      '  flex: 1 1 auto;',
      '  min-width: 0;',
      '  display: flex;',
      '  flex-direction: column;',
      '  gap: 3px;',
      '}',
      '.daily-rec-spot-name {',
      '  font-size: 14.5px;',
      '  font-weight: 800;',
      '  line-height: 1.35;',
      '  color: #191970;',
      '  overflow: hidden;',
      '  text-overflow: ellipsis;',
      '  white-space: nowrap;',
      '}',
      '.daily-rec-spot-sub {',
      '  font-size: 11.5px;',
      '  font-weight: 700;',
      '  color: #2f4375;',
      '  line-height: 1.35;',
      '}',
      '.daily-rec-spot-go {',
      '  flex: 0 0 auto;',
      '  font-size: 18px;',
      '  font-weight: 700;',
      '  color: #191970;',
      '  opacity: 0.65;',
      '  padding-right: 2px;',
      '}'
    ].join('\n');

    const styleEl = document.createElement('style');
    styleEl.id = 'daily-rec-feed-style';
    styleEl.textContent = css;
    document.head.appendChild(styleEl);
  }

  // ------------------------------------------
  // データ取得（当日〜7日前を並列遡りフェッチ＋1週間期限切れ除外）
  // ------------------------------------------
  function loadDailyRecFeed() {
    if (_feedLoaded) return Promise.resolve(_feedItems);
    if (_feedPromise) return _feedPromise;

    const nowJst = getJstNowParts(0);
    const todayIso = nowJst.isoDate;
    const cacheKey = nowJst.cacheKey;
    const baseDir = getDataBaseUrl();
    const nowMs = Date.now();

    const dateList = [];
    for (let offset = 0; offset <= LOOKBACK_MAX_DAYS; offset++) {
      dateList.push(getJstNowParts(-offset).isoDate);
    }

    _feedPromise = Promise.allSettled(
      dateList.map(function(isoDate) {
        const url = baseDir + isoDate + '.json?v=' + cacheKey;
        return fetch(url, { priority: 'low' })
          .then(function(res) {
            if (!res.ok) return null;
            return res.json();
          })
          .then(function(json) {
            return { isoDate: isoDate, json: json };
          })
          .catch(function() {
            return null;
          });
      })
    ).then(function(results) {
      const collected = [];
      const seenIds = new Set();

      results.forEach(function(res) {
        if (!res || res.status !== 'fulfilled' || !res.value || !res.value.json) return;
        const payload = res.value.json;
        const fileTargetDate = String(payload.targetDate || res.value.isoDate || '').trim();

        // 有効期限チェック（expiresAt優先、なければtargetDateから7日以内）
        if (payload.expiresAt) {
          const expMs = Date.parse(payload.expiresAt);
          if (Number.isFinite(expMs) && nowMs > expMs) return;
        }
        const ageDays = diffIsoDays(todayIso, fileTargetDate);
        if (Number.isFinite(ageDays) && ageDays > LOOKBACK_MAX_DAYS) return;

        const recs = Array.isArray(payload.recommendations) ? payload.recommendations : [];
        recs.forEach(function(rec, idx) {
          if (!rec || typeof rec !== 'object') return;
          const itemId = String(rec.id || (fileTargetDate + '_' + (rec.prefCode || 'X') + '_' + idx));
          if (seenIds.has(itemId)) return;
          seenIds.add(itemId);

          collected.push({
            id: itemId,
            targetDate: fileTargetDate,
            generatedAt: String(payload.generatedAt || ''),
            expiresAt: String(payload.expiresAt || ''),
            prefCode: String(rec.prefCode || '').trim().toUpperCase(),
            areaId: String(rec.areaId || '').trim().toUpperCase(),
            areaName: String(rec.areaName || '').trim(),
            title: getCleanTitle(rec),
            spotName: getSpotName(rec),
            spot: rec.spot || {},
            weather: rec.weather || {},
            weatherOverview: extractWeatherOverview(rec),
            description: String(rec.description || '').trim(),
            href: buildSpotHref(rec),
            _orderInDay: idx
          });
        });
      });

      // 日付降順 → 同日内はJSON配列順
      collected.sort(function(a, b) {
        if (a.targetDate !== b.targetDate) {
          return a.targetDate < b.targetDate ? 1 : -1;
        }
        return a._orderInDay - b._orderInDay;
      });

      _feedItems = collected;
      _feedLoaded = true;
      window.dailyRecFeedItems = collected;
      updateHotBadgeState();
      return collected;
    }).catch(function(err) {
      console.warn('dailyRecFeed 取得スキップ:', err);
      _feedItems = [];
      _feedLoaded = true;
      return [];
    });

    return _feedPromise;
  }
  window.loadDailyRecFeed = loadDailyRecFeed;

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

  // 汎用詳細モーダルを開く（県名なし・本文＋天気概要のみ＋スポットカード）
  function openDetailModal(item, fromList) {
    if (!item) return;
    const modals = ensureModals();
    const body = document.getElementById('dailyRecDetailBody');
    if (!body) return;

    _detailReturnToList = !!fromList;
    if (fromList) {
      modals.listModal.style.display = 'none';
    }

    const w = item.weatherOverview || extractWeatherOverview(item);
    const tile = buildGsiTileInfo(item.spot && item.spot.lat, item.spot && item.spot.lng);
    const dateLabel = formatShortDateJa(item.targetDate, true) + ' 対象';

    let weatherStatsHtml = '';
    weatherStatsHtml += '<div class="daily-rec-weather-stat"><span class="daily-rec-weather-label">天気</span><span class="daily-rec-weather-val">' + escHtml(w.icon + ' ' + w.label) + '</span></div>';
    if (w.tempText) {
      weatherStatsHtml += '<div class="daily-rec-weather-stat"><span class="daily-rec-weather-label">気温</span><span class="daily-rec-weather-val">' + escHtml(w.tempText) + '</span></div>';
    }
    if (w.popText) {
      weatherStatsHtml += '<div class="daily-rec-weather-stat"><span class="daily-rec-weather-label">降水確率（最大）</span><span class="daily-rec-weather-val">' + escHtml(w.popText) + '</span></div>';
    }
    if (w.windText) {
      weatherStatsHtml += '<div class="daily-rec-weather-stat"><span class="daily-rec-weather-label">最大風速</span><span class="daily-rec-weather-val">' + escHtml(w.windText) + '</span></div>';
    }
    if (w.waveText) {
      weatherStatsHtml += '<div class="daily-rec-weather-stat"><span class="daily-rec-weather-label">最大波高</span><span class="daily-rec-weather-val">' + escHtml(w.waveText) + '</span></div>';
    }

    let thumbHtml = '';
    if (tile) {
      thumbHtml =
        '<div class="daily-rec-spot-thumb">' +
          '<img src="' + escHtml(tile.thumbUrl) + '" alt="' + escHtml(item.spotName) + '" loading="lazy" decoding="async" style="object-position:' + escHtml(tile.objectPosition) + ';" onerror="this.onerror=null;this.src=\'' + escHtml(tile.fallbackUrl) + '\';">' +
          '<span class="daily-rec-spot-attr">Leaflet | © 国土地理院</span>' +
        '</div>';
    }

    let html = '';
    if (_detailReturnToList) {
      html += '<button type="button" class="daily-rec-back-btn" id="dailyRecBackToListBtn">← 一覧に戻る</button>';
    }

    html +=
      '<div class="daily-rec-detail-card">' +
        '<div class="daily-rec-detail-date">' + escHtml(dateLabel) + '</div>' +
        '<h3 class="daily-rec-detail-title">' + escHtml(item.title) + '</h3>' +
        '<p class="daily-rec-detail-desc">' + escHtml(item.description || '最新の天気・釣果状況をもとにピックアップしたスポットです。') + '</p>' +
      '</div>' +
      '<div class="daily-rec-weather-box">' +
        '<div class="daily-rec-weather-heading">天気概要</div>' +
        '<div class="daily-rec-weather-grid">' + weatherStatsHtml + '</div>' +
      '</div>' +
      '<div class="daily-rec-spot-cta-label">詳しい予報・潮見表・釣果はこちら</div>' +
      '<a href="' + escHtml(item.href) + '" class="daily-rec-spot-card">' +
        thumbHtml +
        '<div class="daily-rec-spot-info">' +
          '<div class="daily-rec-spot-name">' + escHtml(item.spotName) + '</div>' +
          '<div class="daily-rec-spot-sub">2時間天気・潮見表・最新釣果を見る</div>' +
        '</div>' +
        '<span class="daily-rec-spot-go" aria-hidden="true">›</span>' +
      '</a>';

    body.innerHTML = html;

    const backBtn = document.getElementById('dailyRecBackToListBtn');
    if (backBtn) {
      backBtn.addEventListener('click', function() {
        modals.detailModal.style.display = 'none';
        openListModal();
      });
    }

    openModal(modals.detailModal);
  }

  // ヘッダー独立ボタン用：直近1週間の全一覧モーダルを開く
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
  // ヘッダーボタン（注目釣場 ＋ 赤HOTバッジ）注入＆点灯制御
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
        '<span class="daily-rec-nav-label">注目釣場</span>' +
        '<span class="daily-rec-hot-badge" aria-hidden="true">HOT</span>';

      nav.insertBefore(btn, nav.firstChild);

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

    // SPOT画面判定
    const accessBox = document.getElementById('accessInfoBox');
    const isAccessVisible = !!(accessBox && accessBox.style.display === 'block');
    if (spotParam || window.currentSpotId || isAccessVisible) {
      return { mode: 'SPOT', prefCode: '', areaId: '', areaName: '' };
    }

    // prefCode の解決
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

    // AREA画面判定
    if (areaParam) {
      const areaId = window.currentAreaId ? String(window.currentAreaId).trim().toUpperCase() : '';
      return { mode: 'AREA', prefCode: prefCode, areaId: areaId, areaName: areaParam };
    }

    // PREF画面判定
    if (prefParam || prefCode) {
      return { mode: 'PREF', prefCode: prefCode, areaId: '', areaName: '' };
    }

    // REGION画面（トップ）
    return { mode: 'REGION', prefCode: '', areaId: '', areaName: '' };
  }

  // ------------------------------------------
  // 地図直下セクション描画（デフォルト開＋閉じるボタン）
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

  function ensureBelowMapSection() {
    if (!document.getElementById('lf-map')) return null;

    let sec = document.getElementById('daily-rec-section');
    if (!sec) {
      sec = document.createElement('aside');
      sec.id = 'daily-rec-section';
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
    return sec;
  }

  function renderSectionShell(sec, opts) {
    const collapsed = isUserCollapsed();
    sec.classList.toggle('is-collapsed', collapsed);

    const freshTagHtml = opts.freshLabel
      ? '<span class="daily-rec-fresh-tag">' + escHtml(opts.freshLabel) + '</span>'
      : '';
    const toggleLabel = collapsed ? '開く ▼' : '閉じる ×';

    sec.innerHTML =
      '<div class="daily-rec-box">' +
        '<div class="daily-rec-bar" id="dailyRecBar">' +
          '<div class="daily-rec-bar-left">' +
            '<h2 class="daily-rec-heading">' + escHtml(opts.heading) + '</h2>' +
            freshTagHtml +
          '</div>' +
          '<button type="button" class="daily-rec-toggle-btn" id="dailyRecToggleBtn" aria-expanded="' + String(!collapsed) + '">' + toggleLabel + '</button>' +
        '</div>' +
        '<div class="daily-rec-body" id="dailyRecBody"></div>' +
      '</div>';

    const toggleCollapse = function() {
      const next = !sec.classList.contains('is-collapsed');
      sec.classList.toggle('is-collapsed', next);
      setUserCollapsed(next);
      const tBtn = document.getElementById('dailyRecToggleBtn');
      if (tBtn) {
        tBtn.textContent = next ? '開く ▼' : '閉じる ×';
        tBtn.setAttribute('aria-expanded', String(!next));
      }
    };

    const toggleBtn = document.getElementById('dailyRecToggleBtn');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', function(e) {
        e.stopPropagation();
        toggleCollapse();
      });
    }

    const bar = document.getElementById('dailyRecBar');
    if (bar) {
      bar.addEventListener('click', function() {
        if (sec.classList.contains('is-collapsed')) {
          toggleCollapse();
        }
      });
    }

    return document.getElementById('dailyRecBody');
  }

  // REGION画面専用：新聞一面記事風ブロック（上側イメージ写真＋全文表示＋全体タップでスポット直リンク）
  function buildRegionNewspaperLink(item, todayIso) {
    const w = item.weatherOverview || extractWeatherOverview(item);
    const mosaicHtml = buildGsiHeroMosaicHtml(item.spot && item.spot.lat, item.spot && item.spot.lng, item.spotName);

    const metaItems = [];
    metaItems.push('<span class="daily-rec-news-meta-item">' + escHtml(w.icon + ' ' + w.label) + '</span>');
    if (w.tempText) {
      metaItems.push('<span class="daily-rec-news-meta-item">気温 ' + escHtml(w.tempText) + '</span>');
    }
    if (w.popText) {
      metaItems.push('<span class="daily-rec-news-meta-item">降水 ' + escHtml(w.popText) + '</span>');
    }
    if (w.windText) {
      metaItems.push('<span class="daily-rec-news-meta-item">風 ' + escHtml(w.windText) + '</span>');
    }
    if (w.waveText) {
      metaItems.push('<span class="daily-rec-news-meta-item">波 ' + escHtml(w.waveText) + '</span>');
    }

    const heroHtml = mosaicHtml
      ? '<div class="daily-rec-news-hero">' +
          mosaicHtml +
          '<span class="daily-rec-hero-badge">' + escHtml(formatRelativeBadge(item.targetDate, todayIso)) + '</span>' +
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

  // AREA画面用コンパクトカード（モーダル経由）
  function buildFrontArticleButton(item, todayIso) {
    const w = item.weatherOverview || extractWeatherOverview(item);
    const weatherParts = [w.icon + ' ' + w.label];
    if (w.tempText) weatherParts.push(w.tempText);
    if (w.windText) weatherParts.push('風' + w.windText);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'daily-rec-front-card';
    btn.innerHTML =
      '<div class="daily-rec-front-meta">' +
        '<span class="daily-rec-date-pill">' + escHtml(formatRelativeBadge(item.targetDate, todayIso)) + '</span>' +
        '<span class="daily-rec-weather-inline">' + escHtml(weatherParts.join(' / ')) + '</span>' +
      '</div>' +
      '<h3 class="daily-rec-front-title">' + escHtml(item.title) + '</h3>' +
      '<p class="daily-rec-front-desc">' + escHtml(item.description) + '</p>' +
      '<div class="daily-rec-front-cta">概要と釣り場詳細を見る ›</div>';

    btn.addEventListener('click', function() {
      openDetailModal(item, false);
    });
    return btn;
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

    // 1. REGION画面：新聞一面記事風（上側航空写真イメージ＋全文表示＋全体タップでスポット直リンク）
    if (view.mode === 'REGION') {
      const lead = _feedItems[0];
      if (!lead) {
        sec.style.display = 'none';
        return;
      }

      const body = renderSectionShell(sec, {
        heading: '今週の注目釣り場',
        freshLabel: formatShortDateJa(lead.targetDate, false) + '更新'
      });

      body.appendChild(buildRegionNewspaperLink(lead, todayIso));

      if (_feedItems.length > 1) {
        const moreBtn = document.createElement('button');
        moreBtn.type = 'button';
        moreBtn.className = 'daily-rec-more-bar';
        moreBtn.textContent = '直近1週間の注目釣り場一覧（全' + _feedItems.length + '件）を見る ›';
        moreBtn.addEventListener('click', openListModal);
        body.appendChild(moreBtn);
      }

      sec.style.display = 'block';
      return;
    }

    // 2. PREF画面：該当県のニュース一覧を箇条書き（text-article-card準拠）
    if (view.mode === 'PREF') {
      const matched = _feedItems.filter(function(item) {
        return view.prefCode && item.prefCode === view.prefCode;
      });
      if (!matched.length) {
        sec.style.display = 'none';
        return;
      }

      const body = renderSectionShell(sec, {
        heading: '今週の注目釣り場',
        freshLabel: matched.length + '件'
      });

      const listEl = document.createElement('div');
      listEl.className = 'daily-rec-text-list';

      matched.forEach(function(item) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'daily-rec-text-item';
        row.innerHTML =
          '<span class="daily-rec-text-date">' + escHtml(formatShortDateJa(item.targetDate, false)) + '</span>' +
          '<span class="daily-rec-text-title">' + escHtml(item.title) + '</span>' +
          '<span class="daily-rec-text-arrow" aria-hidden="true">›</span>';

        row.addEventListener('click', function() {
          openDetailModal(item, false);
        });
        listEl.appendChild(row);
      });

      body.appendChild(listEl);
      sec.style.display = 'block';
      return;
    }

    // 3. AREA画面：該当エリアの新着1件のみ表示
    if (view.mode === 'AREA') {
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
      const body = renderSectionShell(sec, {
        heading: 'このエリアの注目釣り場',
        freshLabel: formatShortDateJa(lead.targetDate, false)
      });

      body.appendChild(buildFrontArticleButton(lead, todayIso));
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
        if (_feedLoaded) renderBelowMapFeed(false);
      });
    };

    // history.pushState / replaceState フック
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

    // 既存の syncPageMainHeading フック（全画面遷移時に呼ばれる）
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

    // SPOT画面への切替検知（#accessInfoBox の表示切替を監視）
    const accessBox = document.getElementById('accessInfoBox');
    if (accessBox && typeof MutationObserver !== 'undefined') {
      const obs = new MutationObserver(scheduleRefresh);
      obs.observe(accessBox, { attributes: true, attributeFilter: ['style'] });
    }

    // Escapeキーでモーダルを閉じる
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
    injectStyles();
    ensureHeaderButton();
    ensureModals();
    bindNavigationHooks();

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
