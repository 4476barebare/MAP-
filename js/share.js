// ============================================================================
// スポット詳細：釣行予報シェア画像生成 ＆ プレビュー・SNS共有モジュール（js/share.js）
//
// 設計方針:
//  - 初期ロード（LCP）に影響を与えないよう、右下のシェアボタン押下時に動的ロードされる。
//  - 航空写真は常に国土地理院タイル（window.currentSpotBaseTile または ort）を合成し、
//    画像右下に「© 国土地理院」を焼き込む。
//  - 沿岸スポット（1〜3日目 / 4〜7日目）と内陸スポット（1〜3日目 / 4〜7日目・グラフなし天気枠のみ）の
//    4パターンを純白背景 × 記事カード風シャドウ浮き出しデザインでCanvas描画する。
//  - 沿岸のタイドグラフと2時間おき12コマは、まったく同じ描画X範囲（chartX〜chartX+chartW）を共有し、
//    時間軸の左右端を1pxのズレもなく完全一致させる。
// ============================================================================

(function () {
  'use strict';

  const SHARE_SCRIPT_VERSION = '1.2.0';
  let currentShareDayIndex = 0;
  let currentShareBlob = null;
  let currentShareFilename = 'tsuriiko_forecast.png';
  let renderGeneration = 0;
  let savedMapInteractionState = null;
  let unlockMapTimer = null;

  // ==========================================================================
  // 1. 現在表示中のスポットオブジェクト取得
  // ==========================================================================
  function getActiveSpot() {
    if (!window.currentSpotId || !Array.isArray(window.spotData)) return null;
    const parts = String(window.currentSpotId).split('_');
    const spotKey = parts[parts.length - 1];
    return (
      (window.currentAreaId
        ? window.spotData.find(
            s =>
              String(s.areaId) === String(window.currentAreaId) &&
              String(s.individualId) === String(spotKey)
          )
        : null) ||
      window.spotData.find(s => String(s.individualId) === String(spotKey)) ||
      null
    );
  }

  // ==========================================================================
  // 2. 太陽位置計算（日の出・日の入り時刻を緯度・経度・日付からJST分で算出）
  //    ※ 内陸スポットや weather_v2 の日の出/日の入り欠損時のフォールバックに使用
  // ==========================================================================
  function calcSunMinutesJST(lat, lng, dateObj) {
    const year = dateObj.getFullYear();
    const startOfYear = new Date(year, 0, 0);
    const diff = dateObj - startOfYear;
    const oneDay = 1000 * 60 * 60 * 24;
    const doy = Math.floor(diff / oneDay);

    const rad = Math.PI / 180;
    const deg = 180 / Math.PI;
    const zenith = 90.833; // 公式日の出・日の入り天頂角

    const lngHour = lng / 15;

    function calcEvent(isSunrise) {
      const t = doy + ((isSunrise ? 6 : 18) - lngHour) / 24;
      const M = 0.9856 * t - 3.289;
      let L =
        M +
        1.916 * Math.sin(M * rad) +
        0.02 * Math.sin(2 * M * rad) +
        282.634;
      L = ((L % 360) + 360) % 360;

      let RA = deg * Math.atan(0.91764 * Math.tan(L * rad));
      RA = ((RA % 360) + 360) % 360;

      const Lquadrant = Math.floor(L / 90) * 90;
      const RAquadrant = Math.floor(RA / 90) * 90;
      RA = (RA + (Lquadrant - RAquadrant)) / 15;

      const sinDec = 0.39782 * Math.sin(L * rad);
      const cosDec = Math.cos(Math.asin(sinDec));

      const cosH =
        (Math.cos(zenith * rad) - sinDec * Math.sin(lat * rad)) /
        (cosDec * Math.cos(lat * rad));

      if (cosH > 1 || cosH < -1) {
        return isSunrise ? 360 : 1080;
      }

      let H = isSunrise ? 360 - deg * Math.acos(cosH) : deg * Math.acos(cosH);
      H = H / 15;

      const T = H + RA - 0.06571 * t - 6.622;
      let UT = T - lngHour;
      UT = ((UT % 24) + 24) % 24;

      let jstHours = UT + 9;
      if (jstHours >= 24) jstHours -= 24;
      if (jstHours < 0) jstHours += 24;

      return Math.round(jstHours * 60);
    }

    return {
      sunrise: calcEvent(true),
      sunset: calcEvent(false)
    };
  }

  function formatMinutesToHHMM(mins) {
    if (mins == null || !Number.isFinite(Number(mins)) || Number(mins) <= 0) {
      return '--:--';
    }
    const total = Math.max(0, Math.min(1439, Math.round(Number(mins))));
    const hh = String(Math.floor(total / 60)).padStart(2, '0');
    const mm = String(total % 60).padStart(2, '0');
    return `${hh}:${mm}`;
  }

  // ==========================================================================
  // 3. 天気コード・風向・日付ユーティリティ
  // ==========================================================================
  function normalizePop(pop) {
    if (pop == null || pop === '—' || Number.isNaN(Number(pop))) return 0;
    const p = Number(pop);
    if (p <= 1 && p > 0) return Math.round(p * 100);
    return Math.round(p);
  }

  function adjustWeatherCode(code, pop) {
    const c = Number(code) || 0;
    const p = normalizePop(pop);
    if (c >= 60) {
      if (p >= 80) return 70;
      return 60;
    }
    if (p >= 70) return 30;
    if (p >= 50) return 10;
    return c;
  }

  function getWeatherType(code) {
    const c = Number(code) || 0;
    if (c >= 70) return 'heavy_rain';
    if (c >= 60) return 'rain';
    if (c >= 30) return 'cloudy';
    if (c >= 10 || c === 2) return 'partly_cloudy';
    if (c === 1) return 'mostly_sunny';
    return 'sunny';
  }

  function getWeatherLabelJa(code) {
    const t = getWeatherType(code);
    if (t === 'heavy_rain') return '本降りの雨';
    if (t === 'rain') return '雨';
    if (t === 'cloudy') return '曇り';
    if (t === 'partly_cloudy') return '晴れ時々曇り';
    if (t === 'mostly_sunny') return 'おおむね晴れ';
    return '晴れ';
  }

  function degToJapaneseDir(deg) {
    if (deg == null || Number.isNaN(Number(deg))) return '';
    const d = ((Number(deg) % 360) + 360) % 360;
    const dirs = ['北', '北東', '東', '南東', '南', '南西', '西', '北西'];
    return dirs[Math.round(d / 45) % 8];
  }

  function getDateMeta(dayIndex) {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() + Number(dayIndex || 0));
    const wdays = ['日', '月', '火', '水', '木', '金', '土'];
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const tideRaw = window.tideWeek && window.tideWeek[dayIndex];
    const tideName =
      tideRaw && typeof tideRaw === 'object' ? tideRaw.tide || '' : tideRaw || '';
    return {
      dateObj: d,
      label: `${mm}/${dd}(${wdays[d.getDay()]})`,
      shortLabel: `${d.getMonth() + 1}/${d.getDate()}(${wdays[d.getDay()]})`,
      ymd: `${d.getFullYear()}${mm}${dd}`,
      tideName: String(tideName || '').trim()
    };
  }

  // ==========================================================================
  // 4. 国土地理院 航空写真タイルの高解像度クロップ合成（常に航空写真固定）
  // ==========================================================================
  function getAerialTileTemplate(spot) {
    if (window.currentSpotBaseTile) {
      return window.currentSpotBaseTile;
    }
    const urls = window.TILE_URLS || {
      ort: 'https://cyberjapandata.gsi.go.jp/xyz/ort/{z}/{x}/{y}.jpg',
      airphoto: 'https://cyberjapandata.gsi.go.jp/xyz/airphoto/{z}/{x}/{y}.png',
      rinya: 'https://cyberjapandata.gsi.go.jp/xyz/rinya/{z}/{x}/{y}.png',
      photo: 'https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg'
    };
    const typeParts = ((spot && spot.type) || '').split('$');
    if (typeParts.includes('ort')) return urls.ort;
    if (typeParts.includes('airphoto')) return urls.airphoto;
    if (typeParts.includes('rinya')) return urls.rinya;
    return urls.ort || urls.photo;
  }

  function getAerialZoom(spot) {
    const raw = Number(spot && spot.zoom);
    if (Number.isFinite(raw) && raw >= 14) {
      return Math.min(17, Math.floor(raw));
    }
    return 15;
  }

  function loadCorsImage(url) {
    return new Promise(resolve => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      const timer = setTimeout(() => resolve(null), 3500);
      img.onload = () => {
        clearTimeout(timer);
        resolve(img);
      };
      img.onerror = () => {
        clearTimeout(timer);
        resolve(null);
      };
      img.src = url;
    });
  }

  async function buildAerialPhotoCanvas(spot, sizePx) {
    const canvas = document.createElement('canvas');
    canvas.width = sizePx;
    canvas.height = sizePx;
    const ctx = canvas.getContext('2d');

    // フォールバック背景（万一タイル通信失敗時）
    const fallbackGrad = ctx.createLinearGradient(0, 0, sizePx, sizePx);
    fallbackGrad.addColorStop(0, '#0f2942');
    fallbackGrad.addColorStop(1, '#193b5c');
    ctx.fillStyle = fallbackGrad;
    ctx.fillRect(0, 0, sizePx, sizePx);

    const lat = Number(spot && spot.lat);
    const lng = Number(spot && spot.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return canvas;

    const zoom = getAerialZoom(spot);
    const template = getAerialTileTemplate(spot);
    const n = Math.pow(2, zoom);

    const exactX = ((lng + 180) / 360) * n;
    const latRad = (lat * Math.PI) / 180;
    const exactY =
      ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;

    const centerTileX = Math.floor(exactX);
    const centerTileY = Math.floor(exactY);
    const offsetPxX = (exactX - centerTileX) * 256;
    const offsetPxY = (exactY - centerTileY) * 256;

    // 3x3（768x768px）を組み立て、中心から sizePx を切り出す
    const gridCanvas = document.createElement('canvas');
    gridCanvas.width = 768;
    gridCanvas.height = 768;
    const gCtx = gridCanvas.getContext('2d');
    gCtx.fillStyle = '#0f2942';
    gCtx.fillRect(0, 0, 768, 768);

    const tasks = [];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const tx = centerTileX + dx;
        const ty = centerTileY + dy;
        const url = template
          .replace('{z}', String(zoom))
          .replace('{x}', String(tx))
          .replace('{y}', String(ty));
        tasks.push(
          loadCorsImage(url).then(img => {
            if (img) {
              gCtx.drawImage(img, (dx + 1) * 256, (dy + 1) * 256, 256, 256);
            }
          })
        );
      }
    }
    await Promise.all(tasks);

    const centerOnGridX = 256 + offsetPxX;
    const centerOnGridY = 256 + offsetPxY;
    const cropSize = Math.min(500, sizePx);
    const sx = Math.max(0, Math.min(768 - cropSize, centerOnGridX - cropSize / 2));
    const sy = Math.max(0, Math.min(768 - cropSize, centerOnGridY - cropSize / 2));

    ctx.drawImage(gridCanvas, sx, sy, cropSize, cropSize, 0, 0, sizePx, sizePx);
    return canvas;
  }

  // ==========================================================================
  // 5. Canvas 描画プリミティブ（シャドウ浮き出しカード・ベクター天気/UIアイコン）
  // ==========================================================================
  function roundedRectPath(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function drawElevatedWhiteCard(ctx, x, y, w, h, radius = 22) {
    ctx.save();
    ctx.shadowColor = 'rgba(25, 25, 112, 0.085)';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = '#ffffff';
    roundedRectPath(ctx, x, y, w, h, radius);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = 'rgba(25, 25, 112, 0.07)';
    ctx.lineWidth = 1.5;
    roundedRectPath(ctx, x, y, w, h, radius);
    ctx.stroke();
    ctx.restore();
  }

  // 天気アイコン（ベクター描画・端末フォント差を排除）
  function drawWeatherVectorIcon(ctx, code, cx, cy, size, isNight = false) {
    const type = getWeatherType(code);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const drawSun = (sx, sy, sr) => {
      ctx.save();
      ctx.fillStyle = '#f59e0b';
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = Math.max(2, sr * 0.22);
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fill();
      for (let i = 0; i < 8; i++) {
        const ang = (i * Math.PI) / 4;
        ctx.beginPath();
        ctx.moveTo(sx + Math.cos(ang) * (sr * 1.35), sy + Math.sin(ang) * (sr * 1.35));
        ctx.lineTo(sx + Math.cos(ang) * (sr * 1.75), sy + Math.sin(ang) * (sr * 1.75));
        ctx.stroke();
      }
      ctx.restore();
    };

    const drawMoon = (mx, my, mr) => {
      ctx.save();
      ctx.fillStyle = '#eab308';
      ctx.beginPath();
      ctx.arc(mx, my, mr, 0.25 * Math.PI, 1.75 * Math.PI);
      ctx.arc(mx + mr * 0.55, my - mr * 0.2, mr * 0.82, 1.65 * Math.PI, 0.35 * Math.PI, true);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };

    const drawCloud = (clx, cly, scale, fill = '#94a3b8') => {
      ctx.save();
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.arc(clx - scale * 0.34, cly + scale * 0.08, scale * 0.28, 0, Math.PI * 2);
      ctx.arc(clx - scale * 0.04, cly - scale * 0.08, scale * 0.36, 0, Math.PI * 2);
      ctx.arc(clx + scale * 0.32, cly + scale * 0.05, scale * 0.29, 0, Math.PI * 2);
      ctx.roundRect(
        clx - scale * 0.42,
        cly + scale * 0.02,
        scale * 0.84,
        scale * 0.34,
        scale * 0.16
      );
      ctx.fill();
      ctx.restore();
    };

    if (type === 'sunny' || type === 'mostly_sunny') {
      if (isNight) {
        drawMoon(cx, cy, size * 0.34);
      } else {
        drawSun(cx, cy, size * 0.23);
      }
    } else if (type === 'partly_cloudy') {
      if (isNight) {
        drawMoon(cx + size * 0.16, cy - size * 0.14, size * 0.24);
      } else {
        drawSun(cx - size * 0.14, cy - size * 0.14, size * 0.17);
      }
      drawCloud(cx + size * 0.06, cy + size * 0.08, size * 0.72, '#cbd5e1');
    } else if (type === 'cloudy') {
      drawCloud(cx, cy, size * 0.84, '#94a3b8');
    } else {
      // rain / heavy_rain
      drawCloud(cx, cy - size * 0.08, size * 0.8, '#64748b');
      ctx.strokeStyle = '#0969da';
      ctx.lineWidth = Math.max(2, size * 0.08);
      const drops = type === 'heavy_rain' ? [-0.22, 0, 0.22] : [-0.13, 0.13];
      drops.forEach(dx => {
        ctx.beginPath();
        ctx.moveTo(cx + size * dx, cy + size * 0.24);
        ctx.lineTo(cx + size * (dx - 0.08), cy + size * 0.44);
        ctx.stroke();
      });
    }

    ctx.restore();
  }

  // 風向矢印アイコン（風の吹いていく方向： meteorological deg + 180°）
  function drawWindArrow(ctx, deg, cx, cy, size) {
    if (deg == null || Number.isNaN(Number(deg))) return;
    const rad = ((Number(deg) + 180) * Math.PI) / 180;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rad);
    ctx.strokeStyle = '#191970';
    ctx.fillStyle = '#191970';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const half = size * 0.44;
    ctx.beginPath();
    ctx.moveTo(0, half);
    ctx.lineTo(0, -half);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, -half - 1);
    ctx.lineTo(-size * 0.26, -half + size * 0.28);
    ctx.lineTo(size * 0.26, -half + size * 0.28);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // サマリー行のミニマル線画アイコン
  function drawSummaryRowIcon(ctx, kind, cx, cy, size) {
    ctx.save();
    ctx.strokeStyle = '#191970';
    ctx.fillStyle = '#191970';
    ctx.lineWidth = 2.1;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const r = size * 0.45;

    if (kind === 'sun') {
      ctx.beginPath();
      ctx.arc(cx, cy + r * 0.25, r * 0.48, Math.PI, 0);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.9, cy + r * 0.25);
      ctx.lineTo(cx + r * 0.9, cy + r * 0.25);
      ctx.stroke();
      [ -Math.PI / 2, -Math.PI / 4, (-3 * Math.PI) / 4 ].forEach(a => {
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * r * 0.68, cy + r * 0.25 + Math.sin(a) * r * 0.68);
        ctx.lineTo(cx + Math.cos(a) * r * 0.95, cy + r * 0.25 + Math.sin(a) * r * 0.95);
        ctx.stroke();
      });
    } else if (kind === 'temp') {
      ctx.beginPath();
      ctx.roundRect(cx - r * 0.22, cy - r * 0.85, r * 0.44, r * 1.25, r * 0.22);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy + r * 0.52, r * 0.34, 0, Math.PI * 2);
      ctx.fill();
    } else if (kind === 'wind') {
      [-0.35, 0.05, 0.45].forEach((oy, idx) => {
        const w = idx === 1 ? r * 0.9 : r * 0.68;
        ctx.beginPath();
        ctx.moveTo(cx - r * 0.8, cy + r * oy);
        ctx.lineTo(cx - r * 0.8 + w * 1.6, cy + r * oy);
        ctx.stroke();
      });
    } else if (kind === 'wave') {
      [-0.22, 0.28].forEach(oy => {
        ctx.beginPath();
        ctx.moveTo(cx - r * 0.85, cy + r * oy);
        ctx.quadraticCurveTo(cx - r * 0.42, cy + r * (oy - 0.35), cx, cy + r * oy);
        ctx.quadraticCurveTo(cx + r * 0.42, cy + r * (oy + 0.35), cx + r * 0.85, cy + r * oy);
        ctx.stroke();
      });
    } else if (kind === 'water') {
      ctx.beginPath();
      ctx.moveTo(cx, cy - r * 0.85);
      ctx.bezierCurveTo(
        cx + r * 0.68,
        cy - r * 0.05,
        cx + r * 0.68,
        cy + r * 0.78,
        cx,
        cy + r * 0.78
      );
      ctx.bezierCurveTo(
        cx - r * 0.68,
        cy + r * 0.78,
        cx - r * 0.68,
        cy - r * 0.05,
        cx,
        cy - r * 0.85
      );
      ctx.stroke();
    } else if (kind === 'rain') {
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.65, cy + r * 0.05);
      ctx.arc(cx, cy + r * 0.05, r * 0.65, Math.PI, 0);
      ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx, cy + r * 0.05);
      ctx.lineTo(cx, cy + r * 0.72);
      ctx.arc(cx - r * 0.16, cy + r * 0.72, r * 0.16, 0, Math.PI);
      ctx.stroke();
    }
    ctx.restore();
  }

  // ==========================================================================
  // 6. 実データ抽出ヘルパー（沿岸 / 内陸 × hourly / daily）
  // ==========================================================================
  function extractDayWeatherModel(spot, dayIndex) {
    const w = spot && spot.whether;
    const isInland =
      typeof window.isInlandFishingSpot === 'function'
        ? window.isInlandFishingSpot(spot)
        : false;
    const dateMeta = getDateMeta(dayIndex);

    const hourlyList = Array.isArray(w && w.hourly) ? w.hourly : [];
    const rawDaily = Array.isArray(w && w.daily) ? w.daily : [];

    const hasHourly = dayIndex < hourlyList.length && hourlyList[dayIndex];
    const dailyIdx = dayIndex - hourlyList.length;
    const hasDaily = dailyIdx >= 0 && dailyIdx < rawDaily.length && rawDaily[dailyIdx];

    let sunriseMin = null;
    let sunsetMin = null;

    if (hasHourly && hourlyList[dayIndex].oneday) {
      sunriseMin = hourlyList[dayIndex].oneday.sunrise;
      sunsetMin = hourlyList[dayIndex].oneday.sunset;
    } else if (hasDaily && rawDaily[dailyIdx].dailyEx) {
      sunriseMin = rawDaily[dailyIdx].dailyEx.sunrise;
      sunsetMin = rawDaily[dailyIdx].dailyEx.sunset;
    }

    if (!sunriseMin || !sunsetMin) {
      const calcSun = calcSunMinutesJST(
        Number(spot.lat) || 35.6,
        Number(spot.lng) || 140.1,
        dateMeta.dateObj
      );
      sunriseMin = calcSun.sunrise;
      sunsetMin = calcSun.sunset;
    }

    if (hasHourly) {
      const dayObj = hourlyList[dayIndex];
      const rawSlots = Array.isArray(dayObj.hourly2)
        ? dayObj.hourly2
        : Array.isArray(dayObj.weather)
          ? dayObj.weather
          : [];
      const step = Math.floor(rawSlots.length / 12) || 1;
      const slots = [];
      let minTemp = Infinity;
      let maxTemp = -Infinity;
      let maxPop = 0;
      let maxWind = -Infinity;
      let maxWindDir = null;
      let maxWave = -Infinity;

      const codeCount = {};
      for (let i = 0; i < 12; i++) {
        const r = rawSlots[i * step] || null;
        if (!r) {
          slots.push(null);
          continue;
        }
        const adjCode = adjustWeatherCode(r[0], r[2]);
        codeCount[adjCode] = (codeCount[adjCode] || 0) + 1;

        const t = typeof r[1] === 'number' ? r[1] : null;
        if (t != null) {
          if (t < minTemp) minTemp = t;
          if (t > maxTemp) maxTemp = t;
        }
        const pop = normalizePop(r[2]);
        if (pop > maxPop) maxPop = pop;

        const rain = typeof r[3] === 'number' ? r[3] : 0;
        const wind = typeof r[4] === 'number' ? r[4] : null;
        const dir = typeof r[5] === 'number' && !Number.isNaN(r[5]) ? r[5] : null;
        if (wind != null && wind > maxWind) {
          maxWind = wind;
          maxWindDir = dir;
        }
        const wave = typeof r[6] === 'number' ? r[6] : null;
        if (wave != null && wave > maxWave) {
          maxWave = wave;
        }

        slots.push({
          hour: i * 2,
          code: adjCode,
          temp: t,
          pop,
          rain,
          wind,
          dir,
          wave
        });
      }

      let repCode = 0;
      let bestCnt = -1;
      Object.keys(codeCount).forEach(k => {
        if (codeCount[k] > bestCnt) {
          bestCnt = codeCount[k];
          repCode = Number(k);
        }
      });

      const waterAvg =
        !isInland && dayObj.oneday && typeof dayObj.oneday.avg === 'number'
          ? dayObj.oneday.avg
          : null;

      return {
        mode: 'hourly',
        isInland,
        dateMeta,
        sunriseMin,
        sunsetMin,
        repCode,
        minTemp: minTemp !== Infinity ? Math.round(minTemp) : null,
        maxTemp: maxTemp !== -Infinity ? Math.round(maxTemp) : null,
        maxPop,
        maxWind: maxWind !== -Infinity ? Math.round(maxWind) : null,
        maxWindDir: !isInland ? maxWindDir : null,
        maxWave: !isInland && maxWave !== -Infinity ? maxWave : null,
        waterAvg,
        slots
      };
    }

    // daily（4〜7日目）
    const dObj = hasDaily ? rawDaily[dailyIdx] : null;
    const dWeather = Array.isArray(dObj && dObj.weather) ? dObj.weather : [];
    const dEx = (dObj && dObj.dailyEx) || {};
    const repCode = dWeather[0] != null ? Number(dWeather[0]) : 0;
    const maxTemp = dWeather[1] != null ? Math.round(Number(dWeather[1])) : null;
    const waterAvg = !isInland && dEx.avg != null ? Number(dEx.avg) : null;
    const maxWave = !isInland && dEx.wave != null ? Number(dEx.wave) : null;

    // 内陸4〜7日目用に7日分の週間サマリー配列も組み立てる
    const weekDays = [];
    const totalDays = Math.min(7, hourlyList.length + rawDaily.length);
    for (let i = 0; i < totalDays; i++) {
      const dm = getDateMeta(i);
      if (i < hourlyList.length && hourlyList[i]) {
        const hSlots = hourlyList[i].hourly2 || hourlyList[i].weather || [];
        let mx = -Infinity;
        const cmap = {};
        hSlots.forEach(r => {
          if (!r) return;
          if (typeof r[1] === 'number' && r[1] > mx) mx = r[1];
          const ac = adjustWeatherCode(r[0], r[2]);
          cmap[ac] = (cmap[ac] || 0) + 1;
        });
        let bc = 0;
        let bcnt = -1;
        Object.keys(cmap).forEach(k => {
          if (cmap[k] > bcnt) {
            bcnt = cmap[k];
            bc = Number(k);
          }
        });
        weekDays.push({
          dayIndex: i,
          md: dm.shortLabel,
          code: bc,
          maxTemp: mx !== -Infinity ? Math.round(mx) : null
        });
      } else {
        const di = i - hourlyList.length;
        const dw = rawDaily[di] && rawDaily[di].weather ? rawDaily[di].weather : [];
        weekDays.push({
          dayIndex: i,
          md: dm.shortLabel,
          code: dw[0] != null ? Number(dw[0]) : 0,
          maxTemp: dw[1] != null ? Math.round(Number(dw[1])) : null
        });
      }
    }

    return {
      mode: 'daily',
      isInland,
      dateMeta,
      sunriseMin,
      sunsetMin,
      repCode,
      minTemp: null,
      maxTemp,
      maxPop: null,
      maxWind: null,
      maxWindDir: null,
      maxWave,
      waterAvg,
      slots: [],
      weekDays
    };
  }

  // ==========================================================================
  // 7. タイドグラフ描画（沿岸専用・白フェード塗り・時間軸完全同期）
  // ==========================================================================
  function buildSmoothPath(pts) {
    const path = new Path2D();
    if (!pts || pts.length === 0) return path;
    path.moveTo(pts[0].x, pts[0].y);
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i === 0 ? 0 : i - 1];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[i + 2 < pts.length ? i + 2 : i + 1];

      const cp1x = p1.x + (p2.x - p0.x) / 6;
      const cp1y = p1.y + (p2.y - p0.y) / 6;
      const cp2x = p2.x - (p3.x - p1.x) / 6;
      const cp2y = p2.y - (p3.y - p1.y) / 6;

      path.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, p2.x, p2.y);
    }
    return path;
  }

  function extractTidePeaksForCard(series) {
    if (!Array.isArray(series) || series.length < 4) return [];
    if (typeof window.extractTidePeaksV2 === 'function') {
      return window.extractTidePeaksV2(series);
    }
    const maxHour = series.length - 1;
    const peaks = [];
    for (let i = 1; i < series.length - 1; i++) {
      const prev = series[i - 1];
      const curr = series[i];
      const next = series[i + 1];
      const isHigh = (curr >= prev && curr > next) || (curr > prev && curr >= next);
      const isLow = (curr <= prev && curr < next) || (curr < prev && curr <= next);
      if (!isHigh && !isLow) continue;

      const denom = 2 * (prev - 2 * curr + next);
      let delta = denom !== 0 ? (prev - next) / denom : 0;
      delta = Math.max(-0.5, Math.min(0.5, delta));

      const exactHour = Math.max(0, Math.min(maxHour, i + delta));
      const exactLevel = Math.round(curr - 0.25 * (prev - next) * delta);
      const totalMin = Math.max(0, Math.min(1440, Math.round(exactHour * 60)));
      const timeStr =
        totalMin === 1440
          ? '24:00'
          : `${String(Math.floor(totalMin / 60)).padStart(2, '0')}:${String(
              totalMin % 60
            ).padStart(2, '0')}`;

      const last = peaks[peaks.length - 1];
      if (last && Math.abs(exactHour - last.hourFloat) < 2.0) {
        if ((isHigh && exactLevel > last.level) || (isLow && exactLevel < last.level)) {
          peaks[peaks.length - 1] = {
            type: isHigh ? 'high' : 'low',
            hourFloat: exactHour,
            timeStr,
            level: exactLevel
          };
        }
        continue;
      }
      peaks.push({
        type: isHigh ? 'high' : 'low',
        hourFloat: exactHour,
        timeStr,
        level: exactLevel
      });
    }
    return peaks;
  }

  function drawTideChartSection(ctx, opts) {
    const {
      chartX,
      chartY,
      chartW,
      chartH,
      tideDays,
      dayIndex,
      sunriseMin,
      sunsetMin
    } = opts;

    const rawDay = Array.isArray(tideDays && tideDays[dayIndex]) ? tideDays[dayIndex] : [];
    const series = rawDay.slice(0, 24).map(Number);
    const nextDay = Array.isArray(tideDays && tideDays[dayIndex + 1]) ? tideDays[dayIndex + 1] : null;
    if (series.length === 24 && nextDay && typeof nextDay[0] === 'number' && Number.isFinite(nextDay[0])) {
      series.push(Number(nextDay[0]));
    }
    const maxHour = Math.max(1, series.length - 1);

    // 8日共通スケール（-40cm〜230cm基準＋自動拡張）
    let minCm = -40;
    let maxCm = 230;
    let sMin = Infinity;
    let sMax = -Infinity;
    (tideDays || [series]).forEach(arr => {
      if (!Array.isArray(arr)) return;
      arr.forEach(v => {
        const n = Number(v);
        if (!Number.isFinite(n)) return;
        if (n < sMin) sMin = n;
        if (n > sMax) sMax = n;
      });
    });
    if (Number.isFinite(sMin) && sMin < minCm + 5) minCm = Math.floor((sMin - 15) / 10) * 10;
    if (Number.isFinite(sMax) && sMax > maxCm - 5) maxCm = Math.ceil((sMax + 15) / 10) * 10;

    const valToY = cm => {
      const clamped = Math.max(minCm, Math.min(maxCm, cm));
      const ratio = (clamped - minCm) / (maxCm - minCm);
      return chartY + chartH - ratio * chartH;
    };
    const hourToX = h => chartX + (h / 24) * chartW;

    // 水平ガイド線（極薄グレー）
    ctx.save();
    ctx.strokeStyle = 'rgba(25, 25, 112, 0.07)';
    ctx.lineWidth = 1.5;
    [0.25, 0.5, 0.75].forEach(r => {
      const gy = Math.round(chartY + chartH * r) + 0.5;
      ctx.beginPath();
      ctx.moveTo(chartX, gy);
      ctx.lineTo(chartX + chartW, gy);
      ctx.stroke();
    });
    ctx.restore();

    // 日の出・日の入り縦点線＋時刻ラベル
    const srX = hourToX((sunriseMin || 360) / 60);
    const ssX = hourToX((sunsetMin || 1080) / 60);

    ctx.save();
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = 'rgba(217, 119, 6, 0.55)';
    ctx.lineWidth = 2;
    [srX, ssX].forEach(lx => {
      ctx.beginPath();
      ctx.moveTo(lx, chartY + 4);
      ctx.lineTo(lx, chartY + chartH);
      ctx.stroke();
    });
    ctx.setLineDash([]);

    ctx.font = '700 20px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
    ctx.fillStyle = '#b45309';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(formatMinutesToHHMM(sunriseMin), srX, chartY - 4);
    ctx.fillText(formatMinutesToHHMM(sunsetMin), ssX, chartY - 4);
    ctx.restore();

    if (series.length < 2) {
      return [];
    }

    const pts = [];
    for (let h = 0; h <= maxHour; h++) {
      pts.push({ x: hourToX(h), y: valToY(series[h]) });
    }
    const linePath = buildSmoothPath(pts);

    // 曲線下エリア塗り（上：淡いマリンブルー → 下：純白へ溶け込む縦フェード）
    const areaPath = new Path2D(linePath);
    areaPath.lineTo(pts[pts.length - 1].x, chartY + chartH);
    areaPath.lineTo(pts[0].x, chartY + chartH);
    areaPath.closePath();

    const areaGrad = ctx.createLinearGradient(0, chartY, 0, chartY + chartH);
    areaGrad.addColorStop(0, 'rgba(9, 105, 218, 0.22)');
    areaGrad.addColorStop(0.65, 'rgba(56, 189, 248, 0.08)');
    areaGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');

    ctx.save();
    ctx.fillStyle = areaGrad;
    ctx.fill(areaPath);
    ctx.restore();

    // 曲線ストローク（昼は鮮やかマリンブルー、夜は濃紺、左右端は白へフェードアウト/フェードイン）
    const srRatio = Math.max(0.05, Math.min(0.95, (sunriseMin || 360) / 1440));
    const ssRatio = Math.max(srRatio + 0.05, Math.min(0.95, (sunsetMin || 1080) / 1440));
    const lineGrad = ctx.createLinearGradient(chartX, 0, chartX + chartW, 0);
    lineGrad.addColorStop(0, 'rgba(25, 25, 112, 0.15)');
    lineGrad.addColorStop(0.04, '#191970');
    lineGrad.addColorStop(Math.max(0.05, srRatio - 0.03), '#191970');
    lineGrad.addColorStop(Math.min(0.95, srRatio + 0.03), '#0969da');
    lineGrad.addColorStop(Math.max(0.05, ssRatio - 0.03), '#0969da');
    lineGrad.addColorStop(Math.min(0.95, ssRatio + 0.03), '#191970');
    lineGrad.addColorStop(0.96, '#191970');
    lineGrad.addColorStop(1, 'rgba(25, 25, 112, 0.15)');

    ctx.save();
    ctx.strokeStyle = lineGrad;
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke(linePath);
    ctx.restore();

    // 満潮・干潮ピークのピルバッジ
    const peaks = extractTidePeaksForCard(series);
    peaks.forEach(pk => {
      const px = hourToX(pk.hourFloat);
      const py = valToY(pk.level);
      const isHigh = pk.type === 'high';

      // 曲線上のドット
      ctx.save();
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = isHigh ? '#191970' : '#0969da';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(px, py, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // ピル吹き出し
      const pillW = 122;
      const pillH = 52;
      const clampedPx = Math.max(
        chartX + pillW / 2 + 2,
        Math.min(chartX + chartW - pillW / 2 - 2, px)
      );
      const pillX = clampedPx - pillW / 2;
      let pillY;
      if (isHigh) {
        pillY = py - pillH - 14;
        if (pillY < chartY + 2) {
          pillY = py + 14;
        }
      } else {
        pillY = py + 14;
        if (pillY + pillH > chartY + chartH - 4) {
          pillY = Math.max(chartY + 2, py - pillH - 14);
        }
      }

      ctx.save();
      ctx.fillStyle = '#191970';
      roundedRectPath(ctx, pillX, pillY, pillW, pillH, 10);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '700 18px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
      ctx.fillText(`${isHigh ? '満' : '干'} ${pk.timeStr}`, clampedPx, pillY + 17);
      ctx.font = '800 19px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
      ctx.fillText(`${pk.level}cm`, clampedPx, pillY + 37);
      ctx.restore();
    });

    // 底辺軸ライン＆目盛り（0:00〜24:00）
    const axisY = chartY + chartH;
    ctx.save();
    ctx.strokeStyle = 'rgba(25, 25, 112, 0.22)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(chartX, axisY);
    ctx.lineTo(chartX + chartW, axisY);
    ctx.stroke();

    const tickHours = [0, 4, 8, 12, 16, 20, 24];
    ctx.font = '700 21px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
    ctx.fillStyle = '#191970';
    ctx.textBaseline = 'top';
    tickHours.forEach((th, idx) => {
      const tx = hourToX(th);
      ctx.beginPath();
      ctx.moveTo(tx, axisY - 6);
      ctx.lineTo(tx, axisY);
      ctx.stroke();

      ctx.textAlign = idx === 0 ? 'left' : idx === tickHours.length - 1 ? 'right' : 'center';
      ctx.fillText(`${th}:00`, tx, axisY + 8);
    });
    ctx.restore();

    return peaks;
  }

  // ==========================================================================
  // 8. メインカード画像生成（4パターン統合レンダラー）
  // ==========================================================================
  async function renderShareCardCanvas(spot, dayIndex) {
    const model = extractDayWeatherModel(spot, dayIndex);
    const dictEntry =
      typeof window.getSpotDictionaryEntry === 'function'
        ? window.getSpotDictionaryEntry(spot)
        : null;

    const waterName = dictEntry && dictEntry.waterName ? String(dictEntry.waterName).trim() : '';
    const regionalName =
      dictEntry && dictEntry.regionalName ? String(dictEntry.regionalName).trim() : '';
    const prefName =
      (window.prefData && window.prefData.notes) ||
      (dictEntry && dictEntry.addressRegion) ||
      '';
    const areaLine = [waterName || prefName, regionalName].filter(Boolean).join(' ');

    // 沿岸1〜3日目は1080x1350、沿岸4〜7日目はタイドグラフ高さを固定したまま1080x1194へ最適化、
    // 内陸はグラフなし天気枠のみで1080x960
    const W = 1080;
    const H = model.isInland ? 960 : (model.mode === 'hourly' ? 1350 : 1194);
    const padX = 52;
    const topY = 52;

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    // 純白ベース背景
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);

    // ------------------------------------------------------------------------
    // 上段（2カラム）：左＝国土地理院 航空写真カード ／ 右＝タイトル＋浮き出しサマリー枠
    // ------------------------------------------------------------------------
    const photoSize = 440;
    const photoX = padX;
    const photoY = topY;

    const aerialCanvas = await buildAerialPhotoCanvas(spot, photoSize);

    // 写真カードのシャドウ＆角丸クリップ描画
    ctx.save();
    ctx.shadowColor = 'rgba(25, 25, 112, 0.14)';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = '#0f2942';
    roundedRectPath(ctx, photoX, photoY, photoSize, photoSize, 22);
    ctx.fill();
    ctx.restore();

    ctx.save();
    roundedRectPath(ctx, photoX, photoY, photoSize, photoSize, 22);
    ctx.clip();
    ctx.drawImage(aerialCanvas, photoX, photoY, photoSize, photoSize);

    // 下端ビネット＋「© 国土地理院」クレジット焼き込み
    const vigGrad = ctx.createLinearGradient(0, photoY + photoSize - 70, 0, photoY + photoSize);
    vigGrad.addColorStop(0, 'rgba(0,0,0,0)');
    vigGrad.addColorStop(1, 'rgba(0,0,0,0.62)');
    ctx.fillStyle = vigGrad;
    ctx.fillRect(photoX, photoY + photoSize - 70, photoSize, 70);

    ctx.font = '600 17px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText('© 国土地理院', photoX + photoSize - 14, photoY + photoSize - 11);
    ctx.restore();

    // 右カラム（座標計算）
    const rightX = photoX + photoSize + 34;
    const rightW = W - padX - rightX;

    // エリア名（waterName / regionalName）
    ctx.save();
    ctx.font = '700 23px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
    ctx.fillStyle = 'rgba(25, 25, 112, 0.68)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(areaLine || '釣りポイント予報', rightX, photoY + 2);

    // スポット名（長い場合は自動縮小）
    const titleY = photoY + 34;
    let titleFontSize = 44;
    const spotTitle = String(spot.name || '');
    ctx.font = `800 ${titleFontSize}px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif`;
    while (ctx.measureText(spotTitle).width > rightW && titleFontSize > 26) {
      titleFontSize -= 2;
      ctx.font = `800 ${titleFontSize}px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif`;
    }
    ctx.fillStyle = '#191970';
    ctx.fillText(spotTitle, rightX, titleY);

    // 日付ピル ＆ 潮名ピル（沿岸のみ）
    const pillY = titleY + titleFontSize + 16;
    const datePillW = 166;
    const pillH = 42;
    ctx.fillStyle = '#191970';
    roundedRectPath(ctx, rightX, pillY, datePillW, pillH, 999);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.font = '700 22px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(model.dateMeta.label, rightX + datePillW / 2, pillY + pillH / 2 + 1);

    if (!model.isInland && model.dateMeta.tideName) {
      const tidePillX = rightX + datePillW + 12;
      const tidePillW = 104;
      ctx.strokeStyle = 'rgba(25, 25, 112, 0.35)';
      ctx.lineWidth = 2;
      roundedRectPath(ctx, tidePillX, pillY, tidePillW, pillH, 999);
      ctx.stroke();

      ctx.fillStyle = model.dateMeta.tideName === '大潮' ? '#e60033' : '#191970';
      ctx.fillText(model.dateMeta.tideName, tidePillX + tidePillW / 2, pillY + pillH / 2 + 1);
    }
    ctx.restore();

    // 右カラム下側：記事カード風シャドウ浮き出しサマリー枠
    const sumY = pillY + pillH + 18;
    const sumH = photoY + photoSize - sumY;
    drawElevatedWhiteCard(ctx, rightX, sumY, rightW, sumH, 20);

    // サマリー行の組み立て（4パターン最適化）
    const summaryRows = [];
    if (model.mode === 'daily') {
      summaryRows.push({
        type: 'weather_head',
        code: model.repCode,
        label: getWeatherLabelJa(model.repCode),
        val: model.maxTemp != null ? `最高 ${model.maxTemp}℃` : ''
      });
    }

    summaryRows.push({
      icon: 'sun',
      label: '日の出 / 日の入',
      val: `${formatMinutesToHHMM(model.sunriseMin)} / ${formatMinutesToHHMM(model.sunsetMin)}`
    });

    if (model.mode === 'hourly') {
      const tempStr =
        model.minTemp != null && model.maxTemp != null
          ? `${model.minTemp}℃ 〜 ${model.maxTemp}℃`
          : '—';
      summaryRows.push({ icon: 'temp', label: '気温', val: tempStr });

      if (model.isInland) {
        summaryRows.push({
          icon: 'rain',
          label: '最大降水確率',
          val: `${model.maxPop != null ? model.maxPop : 0}%`
        });
        if (model.maxWind != null) {
          summaryRows.push({
            icon: 'wind',
            label: '最大風速',
            val: `${model.maxWind}m/s`
          });
        }
      } else {
        const windDirStr = model.maxWindDir != null ? `${degToJapaneseDir(model.maxWindDir)} ` : '';
        summaryRows.push({
          icon: 'wind',
          label: '最大風速',
          val: model.maxWind != null ? `${windDirStr}${model.maxWind}m/s` : '—'
        });
        summaryRows.push({
          icon: 'wave',
          label: '波高',
          val: model.maxWave != null ? `${model.maxWave.toFixed(1)}m` : '—'
        });
        summaryRows.push({
          icon: 'water',
          label: '水温',
          val: model.waterAvg != null ? `${model.waterAvg.toFixed(1)}℃` : '—'
        });
      }
    } else {
      // daily
      if (!model.isInland) {
        summaryRows.push({
          icon: 'wave',
          label: '波高',
          val: model.maxWave != null ? `${model.maxWave.toFixed(1)}m` : '—'
        });
        summaryRows.push({
          icon: 'water',
          label: '水温',
          val: model.waterAvg != null ? `${model.waterAvg.toFixed(1)}℃` : '—'
        });
      }
    }

    const rowH = sumH / summaryRows.length;
    const isDenseRows = summaryRows.length >= 5;
    const sumIconSize = isDenseRows ? 22 : 26;
    const sumLabelFont = isDenseRows ? 20 : 22;
    const sumValFont = isDenseRows ? 22 : 24;

    summaryRows.forEach((row, idx) => {
      const ry = sumY + idx * rowH;
      const midY = ry + rowH / 2;

      if (idx > 0) {
        ctx.save();
        ctx.strokeStyle = 'rgba(25, 25, 112, 0.08)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(rightX + 22, ry);
        ctx.lineTo(rightX + rightW - 22, ry);
        ctx.stroke();
        ctx.restore();
      }

      ctx.save();
      if (row.type === 'weather_head') {
        drawWeatherVectorIcon(ctx, row.code, rightX + 42, midY, 44, false);
        ctx.fillStyle = '#191970';
        ctx.font = '800 24px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(row.label, rightX + 74, midY + 1);

        ctx.textAlign = 'right';
        ctx.fillText(row.val, rightX + rightW - 24, midY + 1);
      } else {
        drawSummaryRowIcon(ctx, row.icon, rightX + 36, midY, sumIconSize);
        ctx.fillStyle = 'rgba(25, 25, 112, 0.78)';
        ctx.font = `600 ${sumLabelFont}px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(row.label, rightX + 62, midY + 1);

        ctx.fillStyle = '#191970';
        ctx.font = `800 ${sumValFont}px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif`;
        ctx.textAlign = 'right';
        ctx.fillText(row.val, rightX + rightW - 22, midY + 1);
      }
      ctx.restore();
    });

    // ------------------------------------------------------------------------
    // 下段：記事カード風シャドウ浮き出しメイン枠
    // ------------------------------------------------------------------------
    const mainCardX = padX;
    const mainCardY = photoY + photoSize + 34;
    const footerH = 74;
    const mainCardW = W - padX * 2;
    const mainCardH = H - mainCardY - footerH;

    drawElevatedWhiteCard(ctx, mainCardX, mainCardY, mainCardW, mainCardH, 24);

    // 左右端を1pxのズレもなく完全一致させる共通インナー領域
    const innerPadX = 34;
    const sharedX = mainCardX + innerPadX;
    const sharedW = mainCardW - innerPadX * 2;

    if (!model.isInland) {
      // ======================================================================
      // 【沿岸版】タイドグラフ ＋ 時間軸完全同期2時間おき12コマ（or 満干潮一覧）
      // ======================================================================
      const tideDays = await (typeof window.getSpotTideDaysV2 === 'function'
        ? window.getSpotTideDaysV2(spot.name, spot._prefCode || window.currentPref)
        : Promise.resolve(null));

      if (model.mode === 'hourly') {
        const chartY = mainCardY + 44;
        const chartH = 342;

        drawTideChartSection(ctx, {
          chartX: sharedX,
          chartY,
          chartW: sharedW,
          chartH,
          tideDays,
          dayIndex,
          sunriseMin: model.sunriseMin,
          sunsetMin: model.sunsetMin
        });

        // 2時間おき12コマ（見出し列なし・sharedX 〜 sharedX+sharedW を厳密に12等分・5段構成）
        const gridTopY = chartY + chartH + 42;
        const gridH = mainCardY + mainCardH - gridTopY - 20;
        const colW = sharedW / 12;

        for (let i = 0; i < 12; i++) {
          const slot = model.slots[i];
          const cx = sharedX + colW * (i + 0.5);
          const hourMid = i * 2 + 1;
          const isNight =
            hourMid * 60 < model.sunriseMin || hourMid * 60 > model.sunsetMin;

          // 偶数コマに極薄の縦ストライプ（視認性向上）
          if (i % 2 === 1) {
            ctx.save();
            ctx.fillStyle = 'rgba(25, 25, 112, 0.028)';
            roundedRectPath(
              ctx,
              sharedX + colW * i + 2,
              gridTopY,
              colW - 4,
              gridH,
              10
            );
            ctx.fill();
            ctx.restore();
          }

          if (!slot) continue;

          // ① 天気アイコン
          drawWeatherVectorIcon(
            ctx,
            slot.code,
            cx,
            gridTopY + gridH * 0.14,
            38,
            isNight
          );

          // ② 気温
          ctx.save();
          ctx.fillStyle = '#191970';
          ctx.font = '800 22px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(
            slot.temp != null ? `${Math.round(slot.temp)}°` : '—',
            cx,
            gridTopY + gridH * 0.36
          );
          ctx.restore();

          // ③ 降水確率（気温と風向の間）
          ctx.save();
          const popVal = slot.pop != null ? slot.pop : 0;
          ctx.fillStyle = popVal >= 50 ? '#0969da' : 'rgba(25, 25, 112, 0.72)';
          ctx.font = '700 18px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(`${popVal}%`, cx, gridTopY + gridH * 0.55);
          ctx.restore();

          // ④ 風向矢印
          drawWindArrow(ctx, slot.dir, cx, gridTopY + gridH * 0.73, 22);

          // ⑤ 風速
          ctx.save();
          const wVal = slot.wind != null ? Math.round(slot.wind) : 0;
          ctx.fillStyle = wVal >= 7 ? '#c2410c' : 'rgba(25, 25, 112, 0.82)';
          ctx.font = '700 19px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(`${wVal}m`, cx, gridTopY + gridH * 0.90);
          ctx.restore();
        }
      } else {
        // 沿岸 4〜7日目（daily）：1〜3日目と完全同一の固定高さタイドグラフ ＋ 満潮・干潮一覧
        const chartY = mainCardY + 44;
        const chartH = 342;

        const peaks = drawTideChartSection(ctx, {
          chartX: sharedX,
          chartY,
          chartW: sharedW,
          chartH,
          tideDays,
          dayIndex,
          sunriseMin: model.sunriseMin,
          sunsetMin: model.sunsetMin
        });

        const stripY = chartY + chartH + 46;
        const stripH = mainCardY + mainCardH - stripY - 24;

        ctx.save();
        ctx.strokeStyle = 'rgba(25, 25, 112, 0.1)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(sharedX, stripY);
        ctx.lineTo(sharedX + sharedW, stripY);
        ctx.stroke();
        ctx.restore();

        const displayPeaks = peaks.slice(0, 4);
        if (displayPeaks.length > 0) {
          const itemW = sharedW / displayPeaks.length;
          displayPeaks.forEach((pk, idx) => {
            const ix = sharedX + itemW * (idx + 0.5);
            if (idx > 0) {
              ctx.save();
              ctx.strokeStyle = 'rgba(25, 25, 112, 0.1)';
              ctx.lineWidth = 1.5;
              ctx.beginPath();
              ctx.moveTo(sharedX + itemW * idx, stripY + 18);
              ctx.lineTo(sharedX + itemW * idx, stripY + stripH - 12);
              ctx.stroke();
              ctx.restore();
            }
            ctx.save();
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.font = '700 21px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
            ctx.fillStyle = pk.type === 'high' ? '#191970' : '#0969da';
            ctx.fillText(pk.type === 'high' ? '満潮' : '干潮', ix, stripY + stripH * 0.28);

            ctx.font = '800 28px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
            ctx.fillStyle = '#191970';
            ctx.fillText(pk.timeStr, ix, stripY + stripH * 0.58);

            ctx.font = '600 20px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
            ctx.fillStyle = 'rgba(25, 25, 112, 0.72)';
            ctx.fillText(`(${pk.level}cm)`, ix, stripY + stripH * 0.84);
            ctx.restore();
          });
        }
      }
    } else {
      // ======================================================================
      // 【内陸版】グラフなし・天気枠のみ（誤認防止）
      // ======================================================================
      if (model.mode === 'hourly') {
        // 1〜3日目：0〜22時の2時間おき12コマ天気テーブル（天気・気温・降水確率・風速）
        const innerTop = mainCardY + 28;
        const innerH = mainCardH - 56;
        const colW = sharedW / 12;

        // 上部時刻ヘッダー帯
        const headH = 44;
        ctx.save();
        ctx.fillStyle = '#f4f7fd';
        roundedRectPath(ctx, sharedX, innerTop, sharedW, headH, 12);
        ctx.fill();
        ctx.restore();

        for (let i = 0; i < 12; i++) {
          const slot = model.slots[i];
          const cx = sharedX + colW * (i + 0.5);
          const hourMid = i * 2 + 1;
          const isNight =
            hourMid * 60 < model.sunriseMin || hourMid * 60 > model.sunsetMin;

          if (i % 2 === 1) {
            ctx.save();
            ctx.fillStyle = 'rgba(25, 25, 112, 0.025)';
            roundedRectPath(
              ctx,
              sharedX + colW * i + 2,
              innerTop + headH + 6,
              colW - 4,
              innerH - headH - 6,
              10
            );
            ctx.fill();
            ctx.restore();
          }

          // 時刻
          ctx.save();
          ctx.fillStyle = '#191970';
          ctx.font = '700 21px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(`${i * 2}時`, cx, innerTop + headH / 2 + 1);
          ctx.restore();

          if (!slot) continue;

          const bodyTop = innerTop + headH + 8;
          const bodyH = innerH - headH - 8;

          // 天気アイコン
          drawWeatherVectorIcon(
            ctx,
            slot.code,
            cx,
            bodyTop + bodyH * 0.2,
            44,
            isNight
          );

          // 気温
          ctx.save();
          ctx.fillStyle = '#191970';
          ctx.font = '800 25px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(
            slot.temp != null ? `${Math.round(slot.temp)}°` : '—',
            cx,
            bodyTop + bodyH * 0.5
          );

          // 降水確率
          ctx.fillStyle = slot.pop >= 50 ? '#0969da' : 'rgba(25, 25, 112, 0.72)';
          ctx.font = '700 20px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
          ctx.fillText(`${slot.pop}%`, cx, bodyTop + bodyH * 0.72);

          // 風速（内陸は風向なし・風速のみ）
          const wVal = slot.wind != null ? Math.round(slot.wind) : 0;
          ctx.fillStyle = wVal >= 7 ? '#c2410c' : 'rgba(25, 25, 112, 0.82)';
          ctx.font = '700 20px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
          ctx.fillText(`${wVal}m`, cx, bodyTop + bodyH * 0.9);
          ctx.restore();
        }
      } else {
        // 内陸 4〜7日目：対象日ハイライト付きの7日間週間天気枠のみ
        const days = model.weekDays || [];
        const count = Math.max(1, days.length);
        const colW = sharedW / count;
        const innerTop = mainCardY + 32;
        const innerH = mainCardH - 64;

        days.forEach((dItem, idx) => {
          const cx = sharedX + colW * (idx + 0.5);
          const isSelected = dItem.dayIndex === dayIndex;

          if (isSelected) {
            ctx.save();
            ctx.fillStyle = 'rgba(25, 25, 112, 0.08)';
            ctx.strokeStyle = 'rgba(25, 25, 112, 0.25)';
            ctx.lineWidth = 2;
            roundedRectPath(
              ctx,
              sharedX + colW * idx + 6,
              innerTop,
              colW - 12,
              innerH,
              16
            );
            ctx.fill();
            ctx.stroke();
            ctx.restore();
          }

          ctx.save();
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.font = `${isSelected ? '800' : '700'} 22px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif`;
          ctx.fillStyle = '#191970';
          ctx.fillText(dItem.md, cx, innerTop + innerH * 0.16);

          drawWeatherVectorIcon(
            ctx,
            dItem.code,
            cx,
            innerTop + innerH * 0.5,
            52,
            false
          );

          ctx.font = '800 28px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
          ctx.fillStyle = '#191970';
          ctx.fillText(
            dItem.maxTemp != null ? `${dItem.maxTemp}℃` : '—',
            cx,
            innerTop + innerH * 0.84
          );
          ctx.restore();
        });
      }
    }

    // ------------------------------------------------------------------------
    // フッター署名（純白背景上に直接配置）
    // ------------------------------------------------------------------------
    const footerY = H - footerH / 2 + 2;
    ctx.save();
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = '800 28px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
    ctx.fillStyle = '#191970';
    ctx.fillText('釣り行こNAVI', padX, footerY);

    ctx.textAlign = 'right';
    ctx.font = '600 22px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
    ctx.fillStyle = 'rgba(25, 25, 112, 0.55)';
    ctx.fillText('turiiko-navi.com', W - padX, footerY);
    ctx.restore();

    return canvas;
  }

  // ==========================================================================
  // 9. プレビューモーダルUI（既存共通モーダル #snsModal 等とデザイン統一）
  // ==========================================================================
  function ensureShareModalDom() {
    let modal = document.getElementById('spotShareModal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'spotShareModal';
    modal.className = 'modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', '釣行予報カード保存・シェア');

    modal.innerHTML = `
      <div class="modal-content">
        <div id="spotShareDaysBar" class="spot-share-days-bar"></div>
        <div id="spotSharePreviewBox" class="spot-share-preview-box">
          <div id="spotShareLoading" class="spot-share-loading">画像を生成しています...</div>
          <img id="spotSharePreviewImg" class="spot-share-preview-img" alt="釣行予報カード" style="display:none;" />
        </div>
        <div class="spot-share-actions">
          <button type="button" id="spotShareExecBtn" class="spot-share-exec-btn" disabled>
            画像を保存 / SNSでシェア
          </button>
          <div id="spotShareHint" class="spot-share-hint">
            ※ ボタンを押すとフォトライブラリへの保存やSNS共有が選べます（画像長押しでも保存可）
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(modal);

    // 暗幕・モーダル本体からのタッチ／ホイール／クリックが背景地図へ抜けるのを完全遮断
    const modalContent = modal.querySelector('.modal-content');
    if (modalContent) {
      ['touchstart', 'touchmove', 'touchend', 'wheel', 'mousedown', 'click'].forEach(evName => {
        modalContent.addEventListener(evName, e => {
          e.stopPropagation();
        }, { passive: true });
      });
    }

    modal.addEventListener('touchstart', e => {
      e.stopPropagation();
    }, { passive: true });

    modal.addEventListener('touchmove', e => {
      if (e.target === modal) {
        e.preventDefault();
      }
      e.stopPropagation();
    }, { passive: false });

    modal.addEventListener('wheel', e => {
      if (e.target === modal) {
        e.preventDefault();
      }
      e.stopPropagation();
    }, { passive: false });

    modal.addEventListener('mousedown', e => {
      e.stopPropagation();
    });

    // 外側（暗幕）タップで閉じる（閉じた直後の背景地図への貫通を防止）
    modal.addEventListener('click', e => {
      e.stopPropagation();
      if (e.target === modal) {
        e.preventDefault();
        closeSpotShareModal();
      }
    });

    // 保存 / シェア実行ボタン（iOS Safari対策：生成済みBlobを即座に navigator.share へ渡す）
    const execBtn = document.getElementById('spotShareExecBtn');
    if (execBtn) {
      execBtn.addEventListener('click', async () => {
        if (!currentShareBlob) return;
        const spot = getActiveSpot();
        const dateMeta = getDateMeta(currentShareDayIndex);
        const shareTitle = spot
          ? `${spot.name} ${dateMeta.shortLabel}の釣り予報｜釣り行こNAVI`
          : '釣り行こNAVI 釣行予報';

        const file = new File([currentShareBlob], currentShareFilename, {
          type: 'image/png'
        });

        try {
          if (
            navigator.share &&
            (!navigator.canShare || navigator.canShare({ files: [file] }))
          ) {
            await navigator.share({
              files: [file],
              title: shareTitle,
              text: `${shareTitle}\n${window.location.href}`
            });
            return;
          }
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }

        // フォールバック：PNGダウンロード
        const url = URL.createObjectURL(currentShareBlob);
        const a = document.createElement('a');
        a.href = url;
        a.download = currentShareFilename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      });
    }

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && modal.style.display === 'block') {
        closeSpotShareModal();
      }
    });

    return modal;
  }

  function renderShareDaysTabs(spot) {
    const bar = document.getElementById('spotShareDaysBar');
    if (!bar) return;
    const w = spot && spot.whether;
    const hLen = Array.isArray(w && w.hourly) ? w.hourly.length : 0;
    const dLen = Array.isArray(w && w.daily) ? w.daily.length : 0;
    const total = Math.max(1, Math.min(7, hLen + dLen));

    bar.innerHTML = '';
    for (let i = 0; i < total; i++) {
      const dm = getDateMeta(i);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'spot-share-day-pill' + (i === currentShareDayIndex ? ' is-active' : '');
      btn.textContent = dm.shortLabel;
      btn.addEventListener('click', () => {
        if (currentShareDayIndex === i) return;
        currentShareDayIndex = i;
        renderShareDaysTabs(spot);
        updateShareCardPreview(spot, i);
      });
      bar.appendChild(btn);
    }
  }

  async function updateShareCardPreview(spot, dayIndex) {
    const gen = ++renderGeneration;
    const loadingEl = document.getElementById('spotShareLoading');
    const imgEl = document.getElementById('spotSharePreviewImg');
    const execBtn = document.getElementById('spotShareExecBtn');

    if (loadingEl) loadingEl.style.display = 'flex';
    if (imgEl) imgEl.style.display = 'none';
    if (execBtn) execBtn.disabled = true;
    currentShareBlob = null;

    try {
      const canvas = await renderShareCardCanvas(spot, dayIndex);
      if (gen !== renderGeneration) return;

      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (gen !== renderGeneration || !blob) return;

      currentShareBlob = blob;
      const dateMeta = getDateMeta(dayIndex);
      const safeName = String(spot.name || 'spot').replace(/[\\/:*?"<>|]/g, '_');
      currentShareFilename = `tsuriiko_${safeName}_${dateMeta.ymd}.png`;

      const objUrl = URL.createObjectURL(blob);
      if (imgEl) {
        if (imgEl.dataset.prevUrl) {
          URL.revokeObjectURL(imgEl.dataset.prevUrl);
        }
        imgEl.dataset.prevUrl = objUrl;
        imgEl.src = objUrl;
        imgEl.style.display = 'block';
      }
      if (loadingEl) loadingEl.style.display = 'none';
      if (execBtn) execBtn.disabled = false;
    } catch (err) {
      console.error('シェアカード生成エラー:', err);
      if (loadingEl) loadingEl.textContent = '画像の生成に失敗しました';
    }
  }

  function lockBackgroundMap() {
    if (unlockMapTimer) {
      clearTimeout(unlockMapTimer);
      unlockMapTimer = null;
    }
    const map = window.map;
    if (!map) return;

    if (!savedMapInteractionState) {
      savedMapInteractionState = {
        dragging: !!(map.dragging && map.dragging.enabled()),
        touchZoom: !!(map.touchZoom && map.touchZoom.enabled()),
        scrollWheelZoom: !!(map.scrollWheelZoom && map.scrollWheelZoom.enabled()),
        doubleClickZoom: !!(map.doubleClickZoom && map.doubleClickZoom.enabled()),
        boxZoom: !!(map.boxZoom && map.boxZoom.enabled()),
        keyboard: !!(map.keyboard && map.keyboard.enabled()),
        tap: !!(map.tap && map.tap.enabled())
      };
    }

    if (typeof map.stop === 'function') map.stop();
    if (map.dragging) map.dragging.disable();
    if (map.touchZoom) map.touchZoom.disable();
    if (map.scrollWheelZoom) map.scrollWheelZoom.disable();
    if (map.doubleClickZoom) map.doubleClickZoom.disable();
    if (map.boxZoom) map.boxZoom.disable();
    if (map.keyboard) map.keyboard.disable();
    if (map.tap) map.tap.disable();
  }

  function unlockBackgroundMap() {
    const map = window.map;
    const prev = savedMapInteractionState;
    savedMapInteractionState = null;
    if (!map || !prev) return;

    if (prev.dragging && map.dragging) map.dragging.enable();
    if (prev.touchZoom && map.touchZoom) map.touchZoom.enable();
    if (prev.scrollWheelZoom && map.scrollWheelZoom) map.scrollWheelZoom.enable();
    if (prev.doubleClickZoom && map.doubleClickZoom) map.doubleClickZoom.enable();
    if (prev.boxZoom && map.boxZoom) map.boxZoom.enable();
    if (prev.keyboard && map.keyboard) map.keyboard.enable();
    if (prev.tap && map.tap) map.tap.enable();
  }

  async function openSpotShareModal() {
    const spot = getActiveSpot();
    if (!spot) return;

    const modal = ensureShareModalDom();
    const content = modal.querySelector('.modal-content');
    if (content) content.scrollTop = 0;

    lockBackgroundMap();
    modal.style.display = 'block';
    document.documentElement.classList.add('is-modal-open');

    const w = spot.whether || {};
    const maxCols = Math.max(
      1,
      Math.min(
        7,
        (Array.isArray(w.hourly) ? w.hourly.length : 0) +
          (Array.isArray(w.daily) ? w.daily.length : 0)
      )
    );
    const initialIdx =
      window.activeCol != null && window.activeCol >= 0 && window.activeCol < maxCols
        ? window.activeCol
        : 0;

    currentShareDayIndex = initialIdx;
    renderShareDaysTabs(spot);
    await updateShareCardPreview(spot, initialIdx);
  }

  function closeSpotShareModal() {
    const modal = document.getElementById('spotShareModal');
    if (modal) {
      modal.style.display = 'none';
    }
    if (unlockMapTimer) {
      clearTimeout(unlockMapTimer);
    }
    // 暗幕タップ直後のゴーストタッチが背景地図へ貫通するのを防ぐため極短時間後に解除
    unlockMapTimer = setTimeout(() => {
      unlockMapTimer = null;
      document.documentElement.classList.remove('is-modal-open');
      unlockBackgroundMap();
    }, 120);
  }

  window.addEventListener('popstate', () => {
    const modal = document.getElementById('spotShareModal');
    if (modal && modal.style.display === 'block') {
      closeSpotShareModal();
    }
  });

  window.openSpotShareModal = openSpotShareModal;
  window.closeSpotShareModal = closeSpotShareModal;
  window.__shareJsVersion = SHARE_SCRIPT_VERSION;
})();
