// ==========================================
// prefLoader.js : PREF 画面のロード管理
//
// 方針
//  1. 選択県の location.json を loadPrefectureSpots(select) で取得し、drawLocation() を開始。
//  2. 描画と並行して他県データ（other）と選択県の天気・魚種データを取得。
//  3. 描画後に全県データ（all）を集約し、県マーカーを表示。
//  4. 他県の天気・魚種データはマーカー表示の裏で順次付与する。
//
// 依存（regionLoader.js・変更なし）:
//   loadRegionCSV / loadRegionCsvData / loadPrefectureSpots / rebuildAllSpotData
//   window.prefSpotData / window.prefSpotPromises / window._loadedPrefSet
// 依存（dataLoader.js）: drawLocation
// ==========================================

// 取得済みの県データ（location.json の parent 行）を返す
function getPrefParentRow(prefCode) {
    const rows = window.prefSpotData && window.prefSpotData[prefCode];
    if (!Array.isArray(rows)) return null;
    return rows.find(r => r.name === prefCode && r.individualId === 'parent') || null;
}

// drawLocation に渡す値を {name, lat, lng, zoom} で返す。無効なら null
function toDrawTarget(row, fallbackName) {
    if (!row) return null;
    const lat = parseFloat(row.lat);
    const lng = parseFloat(row.lng);
    const zoom = parseFloat(row.zoom);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(zoom)) return null;
    return { name: row.name || fallbackName, lat, lng, zoom };
}

// flyTo の完了待ち（moveend 未発火の同一座標ケース用にタイムアウト付き）
function waitMapSettled(timeoutMs = 1200) {
    return new Promise(resolve => {
        if (!window.map) { resolve(); return; }
        let done = false;
        let timer = null;
        const finish = () => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            window.map.off('moveend', finish);
            requestAnimationFrame(() => resolve());
        };
        window.map.on('moveend', finish);
        timer = setTimeout(finish, timeoutMs);
    });
}

// ==========================================
// pref_management：region_management() の PREF 版
// ==========================================
async function pref_management(prefCode = window.currentPref) {
    if (!prefCode) return false;

    const regionCode = window.currentRegion || 'KANTO';
    window.currentPref = prefCode;
    window.prefLocationUrl = `/${regionCode}/${prefCode}_location.json`;
    window._prefMarkersReady = false;
    if (typeof window.disableAreaFreeZoomClick === 'function') {
        window.disableAreaFreeZoomClick();
    }
    if (window.nearestClickHandler && window.map) {
        window.map.off('click', window.nearestClickHandler);
    }
    window._nearestClickRegistered = false;
    const menuEl = document.getElementById('map-menu');
    if (!menuEl || menuEl.style.display === 'none' || !window.nearestClickHandler) {
        window._prefAreaUIReady = false;
    }

    const mapExistedBefore = !!window.map;

    // 地図の操作制限を解除（region_management と同じ初期化）
    if (window.map) {
        window.map.setMinZoom(0);
        window.map.setMaxZoom(18);
        window.map.setMaxBounds(null);
        window.map.options.maxBoundsViscosity = 0;
        window.map.stop();
    }

    // ---------- 1. 最優先：選択県の表示準備 ----------
    const isRegionReady = await loadRegionCSV();       // キャッシュがあれば再利用
    if (!isRegionReady) return false;

    window._isPrefBooting = true;
    try {
        await loadPrefectureSpots(prefCode, 'select');      // 選択県だけ先行取得
        if (typeof loadLocationJSON === 'function') {
            await loadLocationJSON();                      // areaData / spotData を先に確実に展開
        }
    } finally {
        window._isPrefBooting = false;
    }
    const parent = getPrefParentRow(prefCode);
    const target = toDrawTarget(parent, prefCode);     // zoom は必ず location.json から
    if (!target) {
        console.error('pref_management: location.json から drawLocation 用データを確定できません:', prefCode);
        return false;
    }
    window.prefData = parent;

    // ---------- 2. 地図描画を開始し、他県取得・選択県の付帯データを並行開始 ----------
    const isBot = typeof window.isSearchBot === 'function' && window.isSearchBot();
    const isPrefOnlyRoute = !window.currentAreaId && !window.currentSpotId;
    const drawPromise = drawLocation(target.name, target.lat, target.lng, target.zoom);

    // ボット時のみ逆引き辞書を drawLocation と並列最優先取得して水系・漁協・JSON-LDまで確定させる
    const botDictPromise = (isBot && isPrefOnlyRoute && typeof window.loadPrefDictionaryJson === 'function')
        ? window.loadPrefDictionaryJson(prefCode, { priority: 'high' })
        : Promise.resolve(null);

    const otherPromise = isBot ? Promise.resolve([]) : loadPrefectureSpots(prefCode, 'other');

    const bgGen = (window._prefBgGen = (window._prefBgGen || 0) + 1);
    const selectedBgPromise = window._prefBgDone
        ? Promise.resolve()
        : applyPrefWeatherAndFish(prefCode, regionCode);

    // ---------- 3. 地図描画（ボット時は辞書も）を待って呼び出し元へ戻す ----------
    await Promise.all([drawPromise, botDictPromise]);
    if (mapExistedBefore && !window.isInitialMapLoad) {
        await waitMapSettled();
    }

    if (isPrefOnlyRoute) {
        if (typeof syncGuideSections === 'function') syncGuideSections();
        if (typeof updateSeoMeta === 'function') updateSeoMeta();
    }

    // 他県データの集約・マーカー生成・他県の天気魚種付与は裏で継続する。
    const markersReadyPromise = otherPromise
        .then(() => loadPrefectureSpots(prefCode, 'all'))
        .then(() => {
            const finalParent = getPrefParentRow(prefCode);
            if (finalParent) window.prefData = finalParent;
            return showPrefMarkers();
        });
    window._prefMarkersReadyPromise = markersReadyPromise.catch(() => null);

    window._prefBackgroundLoad = markersReadyPromise
        .then(() => {
            if (window._prefBgDone) {
                if (!window.currentAreaId && !window.currentSpotId) {
                    if (typeof initAreaUI === 'function') initAreaUI();
                    if (typeof renderPrefWeather === 'function') renderPrefWeather();
                }
                return;
            }
            return runPrefBackgroundLoads(prefCode, Promise.resolve(), bgGen, selectedBgPromise);
        })
        .catch(err => {
            console.error('都道府県バックグラウンド処理エラー:', err);
        });

    return !!window.prefData;
}


// ==========================================
// 4-a. 全県スポットマーカー表示（regionLoader.js の既存関数を再利用）
// showAllRegionSpots : 全県のドットを4ms分割で生成
// showPrefSpots      : 対象県を強調（他県は薄く・タップ不可）
// スポット画面（currentSpotId あり）ではドットが非表示になるため生成しない。
// ==========================================
async function showPrefMarkers() {
    if (window.currentSpotId) {
        window._prefMarkersReady = true;
        tryEnableNearestClick();
        return;
    }
    if (typeof showAllRegionSpots !== 'function') {
        return;
    }
    await showAllRegionSpots();
    if (typeof showPrefSpots === 'function') {
        showPrefSpots();
    }
    window._prefMarkersReady = true;
    tryEnableNearestClick();
}

// ==========================================
// 4-b. 天気・魚種の付与（マーカー表示の裏で実行）
// 付与先は window.prefSpotData[県] の行。window.spotData は同じ行オブジェクトを共有しているため、
// ここで付与しておけば既存の後続処理（loadPrefectureData など）からもそのまま見える。
// 既存処理との重複はそのまま残す（通信は各ローダーのキャッシュで共有される）。
// ==========================================

// 県別の沿岸天気JSONを取得して、その県の行へ付与。
// 内陸天気JSONは従来どおり、マーカー表示後に別途付与する。
function applyPrefWeather(prefCode) {
    return typeof AddWeatherV2 === 'function'
        ? AddWeatherV2(prefCode, 'select')
        : AddWeather(prefCode, 'select');
}

// 1県ぶんの天気＋魚種を並列で付与
function applyPrefWeatherAndFish(prefCode, regionCode) {
    const fishUrl = `/${regionCode}/${prefCode}_fish.json`;
    return Promise.all([
        applyPrefWeather(prefCode),
        typeof loadFishDataForPref === 'function'
            ? loadFishDataForPref(prefCode, fishUrl)
            : Promise.resolve(null)
    ]);
}

// 対象県 → （マーカー完了後）内陸CSVを1回だけ取得 → 他県を1県ずつ順番に
async function runPrefBackgroundLoads(prefCode, markersPromise, gen, selectedPromise) {
    const regionCode = window.currentRegion || 'KANTO';
    const isStale = () => window._prefBgGen !== gen;   // 新しい pref_management が走ったら中断
    const yieldFrame = () => (typeof window._yieldFrame === 'function' ? window._yieldFrame() : Promise.resolve());

    // 1. 対象県：天気＋魚種（通信はマーカー描画と並行）
    await (selectedPromise || applyPrefWeatherAndFish(prefCode, regionCode));
    if (isStale()) return;

    // 2. マーカー描画完了を待機（weather_v2は沿岸・内陸一括付与済み、旧ローダー時のみ内陸補完）
    await markersPromise;
    if (typeof AddWeatherV2 !== 'function' && typeof AddInLandWeather === 'function') {
        await AddInLandWeather(prefCode, 'select');
    }
    if (isStale()) return;

    // 選択県の沿岸・内陸天気JSONが揃ってからPREF画面UIを初期化する（エリア・スポット画面遷移後は上書きしない）。
    if (!window.currentAreaId && !window.currentSpotId) {
        if (typeof initAreaUI === 'function') initAreaUI();
        if (typeof renderPrefWeather === 'function') renderPrefWeather();
    }

    // 3. 他県：1県ずつ順番に、天気v2 JSON → 魚種JSONの付与を進める
    const csvData = await loadRegionCsvData();
    const otherCodes = (csvData.prefRows || [])
        .map(p => p.prefCode)
        .filter((code, i, arr) => code && code !== prefCode && arr.indexOf(code) === i);

    for (const code of otherCodes) {
        if (isStale()) return;
        await yieldFrame();
        await applyPrefWeatherAndFish(code, regionCode);
        if (typeof AddWeatherV2 !== 'function' && typeof AddInLandWeather === 'function') {
            await AddInLandWeather(code, 'select');
        }
    }

    // 中断されずに全県ぶん終えたら完了フラグを立てる
    if (!isStale()) window._prefBgDone = true;
}

// ==========================================
// PREF画面UI・天気・気象警報
// ==========================================

// マーカー表示とエリアUI描画の両方が完了した場合だけ地図クリックを有効化
function tryEnableNearestClick() {
    if (!window._prefMarkersReady || !window._prefAreaUIReady) return;
    if (!window.map || !window.nearestClickHandler || window._nearestClickRegistered) return;

    window.nearestClickEnabled = true;
    window.map.on('click', window.nearestClickHandler);
    window._nearestClickRegistered = true;
}

function initAreaUI() {

    const menu = document.getElementById('map-menu');
    if (!menu) return;

    menu.style.display = 'block';

    const ul = menu.querySelector('ul');
    if (!ul) return;

    const prefKey = String(window.currentPref || '');
    const existingAreaItems = ul.querySelectorAll('li[data-pref-area-item="true"]');
    if (
        menu.dataset.renderedAreaPref === prefKey &&
        Array.isArray(window.areaData) &&
        existingAreaItems.length === window.areaData.length &&
        existingAreaItems.length > 0
    ) {
        if (!window._nearestClickRegistered && typeof tryEnableNearestClick === 'function') {
            window._prefAreaUIReady = true;
            tryEnableNearestClick();
        }
        return;
    }

    // =====================
    // ■ リスト削除（スッキリ書き換え）
    // =====================
    const oldItems = ul.querySelectorAll('li'); 
    oldItems.forEach(el => el.remove());
    menu.dataset.renderedAreaPref = prefKey;

    // =====================
    // ■ エリアリスト
    // =====================
    window.areaData.forEach(area => {

        const li = document.createElement('li');
        li.dataset.prefAreaItem = 'true';

        const row = document.createElement('div');
        row.style.display = 'flex';
        row.style.alignItems = 'center';
        row.style.width = '100%';
        row.style.cursor = 'pointer';

        row.onclick = () => {
            // 1. クエリを更新（日本語名notesを使用）
            if (window.prefData) setIdealQuery('pref', window.prefData.notes);
            setIdealQuery('area', area.name);
            setIdealQuery('spot', null);

            // 2. システム変数を直接更新
            window.currentAreaId = area.areaId + '_' + area.individualId;
            window.currentSpotId = null;

            destroyAreaUI();
            
            // 3. 直接個別描画関数を呼び出して即座にマーカーを描画する
            selectArea(area);
        };

        const left = document.createElement('div');
        left.style.flex = '1';

        const btn = document.createElement('button');
        btn.textContent = area.name;
        btn.style.width = '100%';

        left.appendChild(btn);

        const right = document.createElement('div');
        right.id = area.areaId + '_' + area.individualId;
        right.className = 'pref-weather';
        right.textContent = "loading…";

        row.appendChild(left);
        row.appendChild(right);
        li.appendChild(row);
        ul.appendChild(li);
    });

    // =====================
    // ■ handler再設定
    // =====================
    if (window.nearestClickHandler) {
        if (window.map) window.map.off('click', window.nearestClickHandler);
        window._nearestClickRegistered = false;
    }

    window.nearestClickHandler = async function(e) {

        if (!window.nearestClickEnabled || window.goBackGuard || window._isCrossPrefSwitching) return;

        const origTarget = e && e.originalEvent ? e.originalEvent.target : null;
        if (origTarget && typeof origTarget.closest === 'function') {
            if (origTarget.closest('#map-menu, #map-tool-bar, .map-ui-top, .leaflet-popup, .sns-sonar-fish-hit, .pref-dot')) {
                return;
            }
        }

        const rect = menu.getBoundingClientRect();
        const x = e.originalEvent.clientX;
        const y = e.originalEvent.clientY;

        if (
            x >= rect.left &&
            x <= rect.right &&
            y >= rect.top &&
            y <= rect.bottom
        ) return;

        const tappedLatLng = e && e.latlng ? e.latlng : null;
        if (!tappedLatLng) return;

        // 全県横断でタッチ座標の所属県・所属エリアを逆引き
        const crossResolved = typeof window.resolvePrefAndAreaFromLatLng === 'function'
            ? window.resolvePrefAndAreaFromLatLng(tappedLatLng)
            : null;

        if (crossResolved && crossResolved.prefCode && crossResolved.prefCode !== window.currentPref) {
            window._isCrossPrefSwitching = true;
            destroyAreaUI();
            try {
                if (typeof window.switchPrefWithoutCamera === 'function') {
                    await window.switchPrefWithoutCamera(crossResolved.prefCode);
                } else if (typeof window.selectPrefecture === 'function') {
                    const regionCode = window.currentRegion || 'KANTO';
                    await window.selectPrefecture(`${regionCode}_${crossResolved.prefCode}`, null, { skipCamera: true });
                }
            } finally {
                window._isCrossPrefSwitching = false;
            }
        }

        // 切替後の最新 areaData から所属エリアを確定（最寄りスポット優先・未存在時のみエリア中心へフォールバック）
        let nearest = (crossResolved && crossResolved.areaId)
            ? (window.areaData || []).find(a => `${a.areaId}_${a.individualId}` === crossResolved.areaId)
            : null;

        if (!nearest && typeof window.resolveAreaFromLatLng === 'function') {
            nearest = window.resolveAreaFromLatLng(tappedLatLng);
        }

        if (!nearest) {
            let minDist = Infinity;
            for (const area of (window.areaData || [])) {
                const dLat = tappedLatLng.lat - area.lat;
                const dLng = tappedLatLng.lng - area.lng;
                const dist = dLat * dLat + dLng * dLng;
                if (dist < minDist) {
                    minDist = dist;
                    nearest = area;
                }
            }
        }

        if (!nearest) return;

        // 1. クエリを更新（日本語名notesを使用）
        if (window.prefData) setIdealQuery('pref', window.prefData.notes);
        setIdealQuery('area', nearest.name);
        setIdealQuery('spot', null);

        // 2. システム変数を直接更新
        window.currentAreaId = nearest.areaId + '_' + nearest.individualId;
        window.currentSpotId = null;

        destroyAreaUI();
        
        // 3. PREF→AREAはタッチ座標へフリー座標ズームし、逆引きした所属エリアを展開する
        selectArea(nearest, { latLng: tappedLatLng });
    };

    window._prefAreaUIReady = true;
    tryEnableNearestClick();
}

function destroyAreaUI() {
    const menu = document.getElementById('map-menu');
    if (menu) menu.dataset.renderedAreaPref = '';
    const menuUl = document.querySelector('#map-menu ul');

    // ★ headerを強制的に none にしていた古い記述を完全に削除しました

    // ★ リストだけ削除
    if (menuUl) {
        const items = menuUl.querySelectorAll('li'); // headerが外に出たので、単純に li を全部消すだけでOK
        items.forEach(el => el.remove());
    }

    if (window.nearestClickHandler) {
        window.map.off('click', window.nearestClickHandler);
        window.nearestClickHandler = null;
    }

    window._nearestClickRegistered = false;
    window._prefAreaUIReady = false;
    window.nearestClickEnabled = false;
    document.getElementById('map-menu').style.display = 'none';
}

function renderPrefWeather() {

    const elements = document.getElementsByClassName('pref-weather');

    for (let i = 0; i < elements.length; i++) {

        const el = elements[i];
        const areaId = el.id;

        const rep = window.spotData.find(s => {
            if (s.areaId !== areaId) return false;
            const typeParts = (s.type || '').split('$');
            return typeParts.includes('representative');
        });

        if (!rep || !rep.whether) {
            el.textContent = 'no data';
            continue;
        }

        const w = formatPrefWeather(rep.whether);
        const rows = rep.whether?.hourly?.[0]?.weather || [];

        const startHour = 0;

        const morningRows = [];
        const afternoonRows = [];

        for (let i = 0; i < rows.length; i++) {

            const hour = startHour + i * 2;

            if (hour >= 5 && hour <= 12) {
                morningRows.push(rows[i]);
            } else if (hour >= 13 && hour <= 20) {
                afternoonRows.push(rows[i]);
            }
        }

        const getIconSafe = (r) => {
            if (!Array.isArray(r) || r.length === 0) return null;
            return calcRepresentativeIcon(r);
        };

        const iconMorning = getIconSafe(morningRows);
        const iconAfternoon = getIconSafe(afternoonRows);

        let icon = '';

        if (iconMorning && iconAfternoon) {
            icon = iconMorning === iconAfternoon
                ? iconMorning
                : `${iconMorning}<span class="unit-text">→</span>${iconAfternoon}`;
        } else {
            icon = iconMorning || iconAfternoon || '';
        }

        const temp = w.temp;
        const pop = Math.min(99, Math.round(w.pop));
        const wind = w.wind;
        const name = rep.name;

el.innerHTML = `
    <span class="col-icon">${icon}</span>

<div class="col-temp">
    <span class="num-fixed">${temp}</span><span class="unit-text">°C</span>
</div>

<div class="col-label">
    <span class="unit-text">降水</span>
</div>

<div class="col-pop">
    <span class="num-fixed">${Math.min(pop, 99)}</span><span class="unit-text">%</span>
</div>

<div class="col-wind">
    <span class="num-fixed">${wind}</span><span class="unit-text">m/s</span>
</div>

    <span class="pref-name">${name}</span>
`;

    }
}

function formatPrefWeather(whether) {

    const today = whether?.hourly?.[0];
    if (!today || !Array.isArray(today.weather)) {
        return null;
    }

    let maxTemp = -Infinity;
    let maxPop = -Infinity;
    let maxWind = -Infinity;

    let codeSum = 0;
    let codeCount = 0;

    for (const row of today.weather) {

        if (!Array.isArray(row)) continue;

        const code = row[0];
        const temp = row[1];
        const pop = row[2];
        const wind = row[4];

        // 天気コード（補間対応で平均化）
        if (typeof code === "number") {
            codeSum += code;
            codeCount++;
        }

        // 気温（最大）
        if (typeof temp === "number") {
            maxTemp = Math.max(maxTemp, temp);
        }

        // 降水確率（最大）
        if (typeof pop === "number") {
            maxPop = Math.max(maxPop, pop);
        }

        // 風速（最大）
        if (typeof wind === "number") {
            maxWind = Math.max(maxWind, wind);
        }
    }

    if (codeCount === 0) return null;

    // ===== ここから追加 =====

    let displayPop = null;

    if (maxPop !== -Infinity) {

        // ★ ノイズカット（微小な確率は0扱い）
        if (maxPop < 5) {
            displayPop = 0;
        } else {
            // ★ 10%刻みに丸め（気象庁フォーマット）
            displayPop = Math.round(maxPop / 10) * 10;
        }
    }

    // ===== ここまで追加 =====

    return {
        icon: Math.round(codeSum / codeCount),
        temp: Math.round(maxTemp),
        pop: displayPop, // ★ 修正：maxPop → displayPop
        wind: Math.round(maxWind)
    };
}

function updateMapAlert(html) {
  var alertDiv = document.getElementById('map-jma-alert');
  if (!alertDiv) return;

  if (!window.currentPref) {
    alertDiv.style.display = 'none';
    return;
  }

  var viewport = alertDiv.querySelector('.jma-alert-viewport');
  var track = alertDiv.querySelector('.jma-alert-track');
  if (!viewport || !track) return;

  track.innerHTML = html || '';
  track.classList.remove('is-scrolling');
  track.style.animationDuration = '';
  alertDiv.style.display = 'flex';

  if (html) {
    requestAnimationFrame(function() {
      if (track.scrollWidth > viewport.clientWidth) {
        track.style.animationDuration =
          Math.max(24, (track.scrollWidth + viewport.clientWidth) / 12) + 's';
        track.classList.add('is-scrolling');
      }
    });
  }
}

function clearMapAlert() {
  var alertDiv = document.getElementById('map-jma-alert');
  if (alertDiv) {
    var track = alertDiv.querySelector('.jma-alert-track');
    if (track) {
      track.innerHTML = "";
      track.classList.remove('is-scrolling');
      track.style.animationDuration = '';
    }
    alertDiv.style.display = window.currentPref ? 'flex' : 'none';
  }
  if (!window.currentPref) {
    window._currentAlertUrl = null;
    window._jmaAlertRequestId = (window._jmaAlertRequestId || 0) + 1;
  }
}

function getAlertText(pref, callback) {
  var oldWrap = document.querySelector('.alert-wrap');
  if (oldWrap) oldWrap.style.display = 'none';

  if (!pref || (!pref.url && !pref.URL)) {
    window._currentAlertUrl = null;
    clearMapAlert();
    if (callback) callback({ text: "", color: "" });
    return;
  }

  var targetUrl = pref.url || pref.URL || "";
  if (window._currentAlertUrl === targetUrl) {
    if (callback) callback({ text: "", color: "" });
    return;
  }

  updateMapAlert("");
  window._currentAlertUrl = targetUrl;
  var requestId = (window._jmaAlertRequestId || 0) + 1;
  window._jmaAlertRequestId = requestId;
  var requestPrefCode = window.currentPref;
  var areaIds = targetUrl.split('$').map(function(id) {
    return String(id).trim();
  }).filter(Boolean).map(function(id) {
    return id.padStart(6, '0');
  });
  var prefix = (typeof pref.notes === "string") ? pref.notes + ": " : "";

  var codeMap = {
    "03": "大雨警報", "04": "洪水警報", "05": "暴風警報", "07": "波浪警報", "08": "高潮警報",
    "09": "土砂災害警戒情報",
    "10": "大雨注意報", "14": "雷注意報", "15": "強風注意報", "16": "波浪注意報", "20": "濃霧注意報"
  };

  if (areaIds.length === 0) {
    clearMapAlert();
    if (callback) callback({ text: "", color: "" });
    return;
  }

  Promise.all(areaIds.map(function(areaId) {
    return fetch("https://www.jma.go.jp/bosai/warning/data/r8/" + areaId + ".json")
      .then(function(res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then(function(data) {
        if (!Array.isArray(data)) return { state: "error" };
        data.sort(function(a, b) { return new Date(a.reportDatetime) - new Date(b.reportDatetime); });

        var statusMap = {};
        var hasWarningData = false;
        data.forEach(function(report) {
          if (report.warning && report.warning.class10Items) {
            hasWarningData = true;
            report.warning.class10Items.forEach(function(area) {
              (area.kinds || []).forEach(function(kind) {
                if (kind.status === "発表" || kind.status === "継続") {
                  statusMap[kind.code] = true;
                } else if (kind.status === "解除") {
                  statusMap[kind.code] = false;
                }
              });
            });
          }
        });

        // どのreportにも警報データの構造がない場合は、正常に処理できていないと判断する
        if (!hasWarningData) return { state: "error" };

        var warnings = [];
        var advisories = [];
        for (var code in statusMap) {
          if (statusMap[code] === true && codeMap[code]) {
            var name = codeMap[code];
            if (name.indexOf("警報") !== -1 || name.indexOf("警戒") !== -1) {
              warnings.push(name);
            } else {
              advisories.push(name);
            }
          }
        }

        if (warnings.length === 0 && advisories.length === 0) {
          return { state: "none" };
        }

        var finalMsgs = (warnings.length > 0) ? warnings : advisories.slice(0, 3);
        var color = (warnings.length > 0) ? "#ff4d4d" : "#ffea00";
        return { state: "alert", text: finalMsgs.join(" / "), color: color };
      })
      .catch(function() {
        return { state: "error" };
      });
  })).then(function(results) {
    if (requestId !== window._jmaAlertRequestId ||
        window.currentPref !== requestPrefCode ||
        !window.currentPref ||
        (window.prefData && (window.prefData.url || window.prefData.URL || "") !== targetUrl)) return;

    var validResults = results.filter(function(r) { return r && r.state === "alert"; });
    var errorCount = results.filter(function(r) { return !r || r.state === "error"; }).length;

    var buildMessage = function(text, color) {
      return '<span class="jma-alert-message" style="display:inline-block; color: ' + color + '; text-shadow: 0 1px 3px rgba(0,0,0,0.8); font-size: 11px; font-weight: bold; letter-spacing: 0.3px; margin-right: 12px;">' + prefix + text + '</span>';
    };

    if (validResults.length > 0) {
      // 一部の地域で取得に失敗していても、取得できた警報・注意報は表示する
      updateMapAlert(validResults.map(function(res) {
        return buildMessage(res.text, res.color);
      }).join(""));
    } else if (errorCount > 0) {
      // データ処理に失敗した場合はエラーメッセージを表示し、次回の呼び出しで再取得できるようにする
      window._currentAlertUrl = null;
      updateMapAlert(buildMessage("警報・注意報の取得に失敗しました", "#ffa940"));
    } else {
      updateMapAlert(buildMessage("現在警報注意報はありません", "#ffffff"));
    }

    if (callback) callback({ text: "", color: "" });
  });
}
window.getAlertText = getAlertText;
window.updateMapAlert = updateMapAlert;
window.clearMapAlert = clearMapAlert;

// ==========================================
// ★ Prefスワイプ用①：RegionのCSVから県リストと位置関係を取得・グラフ化する関数
// ==========================================
async function getPrefListFromRegion() {
    if (!window.regionUrl) return [];
    
    // x:1, y:2 の形式をパース
    function parseGrid(str) {
        if (!str) return { x: null, y: null };
        const x = str.match(/x\s*:\s*(-?\d+)/);
        const y = str.match(/y\s*:\s*(-?\d+)/);
        return {
            x: x ? parseInt(x[1]) : null,
            y: y ? parseInt(y[1]) : null
        };
    }

    try {
        const res = await fetch(window.regionUrl);
        if (!res.ok) throw new Error("Region CSV fetch failed");
        const text = await res.text();
        const lines = text.trim().split('\n');
        
        if (lines.length < 2) return [];

        const headers = lines[0].split(',').map(h => h.trim().toLowerCase());
        const typeIdx   = headers.indexOf('type');
        const urlIdx    = headers.indexOf('url');
        const notesIdx  = headers.indexOf('notes');
        const areaIdIdx = headers.indexOf('areaid'); // ★ areaId列を探索

        if (typeIdx === -1 || urlIdx === -1 || notesIdx === -1) return [];

        const prefList = [];
        for (let i = 1; i < lines.length; i++) {
            if (!lines[i]) continue;
            const cols = lines[i].split(',').map(c => c.trim());
            
            if (cols[typeIdx] === 'pref') {
                const urlVal = cols[urlIdx];
                const prefName = cols[notesIdx];
                const areaIdVal = areaIdIdx !== -1 ? cols[areaIdIdx] : null;
                if (!urlVal) continue;
                
                // ★ 修正：パスの階層に依存せず、確実に県コード(CHIBA等)を抜き出す
                const prefCode = urlVal.split('/')[1]?.split('_')[0] || urlVal.split('/')[0].split('_')[0];
                let regionCode = window.currentRegion || 'KANTO';
                
                if (prefCode) {
                    // グリッド座標をパースして持たせる
                    const grid = parseGrid(areaIdVal);
                    prefList.push({ 
                        regionCode, 
                        prefCode, 
                        prefName,
                        squareX: grid.x,
                        squareY: grid.y
                    });
                }
            }
        }
        
        // ★ 取得したリストから隣接グラフを構築し、グローバルにキャッシュ
        buildPrefGraphFromGrid(prefList);
        window.prefListCache = prefList;

        return prefList;
    } catch (err) {
        console.error("Prefリスト取得エラー:", err);
        return [];
    }
}


// ==========================================
// ★ Prefスワイプ用②：グリッド座標から県同士の隣接関係（グラフ）を構築
// ==========================================
function buildPrefGraphFromGrid(prefList) {
    const gridMap = {};
    const graph = {};

    // 座標 → 県データ のマッピング
    prefList.forEach(row => {
        if (row.squareX == null || row.squareY == null) return;
        gridMap[row.squareX + "," + row.squareY] = row;
    });

    // 上下左右の隣接県を判定
    prefList.forEach(row => {
        if (row.squareX == null || row.squareY == null) return;
        const x = row.squareX;
        const y = row.squareY;

        graph[row.prefCode] = {
            up:    gridMap[x + "," + (y-1)]?.prefCode || null,
            down:  gridMap[x + "," + (y+1)]?.prefCode || null,
            left:  gridMap[(x-1) + "," + y]?.prefCode || null,
            right: gridMap[(x+1) + "," + y]?.prefCode || null
        };
    });

    window.prefGraph = graph; // 完成したグラフを保存
}

// ==========================================
// ★ Prefスワイプ用③：状態リフレッシュ
// ==========================================
function refreshPrefGlobals(regionCode, prefCode, prefName) {
    window.currentRegion = regionCode;
    window.currentPref = prefCode;
    window.currentAreaId = null;
    window.currentSpotId = null;
    window.prefBounds = null;
    window.areaBounds = null;
    
    // 👇 古いデータを空っぽにしないと、新しいJSONを読み込みに行きません
    window.prefData = null;
    if (typeof clearMapAlert === 'function') clearMapAlert();
    window.areaData = [];
    window.spotData = [];
    window.fishData = null; 
    
    if (typeof clearSpotUI === 'function') clearSpotUI();
    if (typeof window.disableAreaFreeZoomClick === 'function') window.disableAreaFreeZoomClick();
    if (window.phase1Group) window.phase1Group.clearLayers();
    if (window.phase2Group) window.phase2Group.clearLayers();
    if (window.areaSpotLayer) window.areaSpotLayer.clearLayers();
    window._areaSpotMarkerMap = null;
    window._areaSpotLayerPref = null;
    window._areaSpotBuildGen = (window._areaSpotBuildGen || 0) + 1;
    window._shop01Pref = null;
    window._shop02Pref = null;
    if (typeof destroyAreaUI === 'function') destroyAreaUI();


    window.prefLocationUrl      = `/${regionCode}/${prefCode}_location.json`;
    window.prefWeatherUrl       = `/data/${prefCode}_weather_v2.json`;
    window.prefInlandWeatherUrl = `/data/${prefCode}_InLandwhether.json`;
    window.fishUrl              = `/${regionCode}/${prefCode}_fish.json`;
    window.prefShopUrl          = `/${regionCode}/${prefCode}_shop.json`;

    setIdealQuery('pref', prefName || prefCode);
    setIdealQuery('area', null);
    setIdealQuery('spot', null);
}

// ==========================================
// ★ Prefスワイプ用④：スワイプの有効化・無効化
// ==========================================
function enablePrefSwipe() {
    if (window._prefSwipeEnabled) return;

    let startX = 0;
    let startY = 0;

    const el = window.map.getContainer();

    function onStart(e) {
        const t = e.touches[0];
        startX = t.clientX;
        startY = t.clientY;
    }

    async function onEnd(e) {
        const t = e.changedTouches[0];
        const dx = t.clientX - startX;
        const dy = t.clientY - startY;

        // スワイプ距離が短ければ無視
        if (Math.abs(dx) < 50 && Math.abs(dy) < 50) return;

        // 県リストとグラフがまだ無ければ裏で取得する
        if (!window.prefGraph || !window.prefListCache) {
            await getPrefListFromRegion();
        }

        const currentPrefCode = window.currentPref;
        if (!currentPrefCode || !window.prefGraph[currentPrefCode]) return;

        const graph = window.prefGraph[currentPrefCode];
        let nextPrefCode = null;

        // フリックの方向判定
        if (Math.abs(dx) > Math.abs(dy)) {
            nextPrefCode = dx > 0 ? graph.left : graph.right;
        } else {
            nextPrefCode = dy > 0 ? graph.down : graph.up;
        }

        if (!nextPrefCode) return; // 端っこなら何もしない

        // 次の県の情報をキャッシュから取得
        const nextPrefData = window.prefListCache.find(p => p.prefCode === nextPrefCode);
        if (!nextPrefData) return;

        // 誤動作防止のためスワイプを一時無効化
        disablePrefSwipe();
        
        // 状態をリセットして次の県をロード（描画・ロード・UI展開は selectPrefecture に統一）
        refreshPrefGlobals(nextPrefData.regionCode, nextPrefData.prefCode, nextPrefData.prefName);

        window.map.setMaxBounds(null);
        window.map.options.maxBoundsViscosity = 0;
        window.prefBounds = null;
        window.areaBounds = null;
        window.goBackGuard = true;

        try {
            // ★ keepRadar: スワイプでは従来どおり雨雲レーダーを再描画しない
            await window.selectPrefecture(
                nextPrefData.regionCode + '_' + nextPrefData.prefCode,
                nextPrefData.prefName,
                { keepRadar: true }
            );

            // 県データを確定できなかった場合は、スワイプとガードを元に戻す
            if (!window.prefData) {
                window.goBackGuard = false;
                enablePrefSwipe();
            }
        } catch (err) {
            console.error("スワイプ時のロードエラー:", err);
            window.goBackGuard = false;
            enablePrefSwipe();
        }
    }

    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchend', onEnd, { passive: true });

    window._prefSwipeStart = onStart;
    window._prefSwipeEnd = onEnd;
    window._prefSwipeEnabled = true;
}


function disablePrefSwipe() {
    if (!window._prefSwipeEnabled) return;
    const el = window.map.getContainer();
    el.removeEventListener('touchstart', window._prefSwipeStart);
    el.removeEventListener('touchend', window._prefSwipeEnd);
    window._prefSwipeEnabled = false;
}


// ==========================================
// ★ PREF画面専用：水系・海域・漁協の逆引き集計 ＆ SEO・ハブUI描画
//   - エリア紹介文は出さず（AREA画面との重複排除）、エリアタイトルリンク＋水系・漁協まとめに特化
//   - 通常ブラウザは location_v2.json のみで0ms先行描画し、逆引き辞書はベースタイル後に低優先差し込み
// ==========================================
function safePrefEscapeHtml(str) {
    if (typeof window.escapeSeoHtml === 'function') return window.escapeSeoHtml(str);
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function getPrefZoomedSpots(spotsData = window.spotData) {
    if (!Array.isArray(spotsData)) return [];
    return spotsData.filter(s =>
        s &&
        s.icon && String(s.icon).trim() !== '' &&
        s.zoom != null && String(s.zoom).trim() !== ''
    );
}

// 漁協名の画面表示用短縮ヘルパー（例：「那珂湊漁業協同組合」→「那珂湊漁協」）
// ※ JSON-LD / meta description には正式名称を残し、画面表示のみコンパクトに短縮する
function shortenFishingCoopName(rawName) {
    const s = String(rawName || '').trim();
    if (!s) return '';
    return s
        .replace(/漁業協同組合連合会$/g, '漁連')
        .replace(/漁業協同組合$/g, '漁協')
        .replace(/漁業共同組合$/g, '漁協');
}

// 水系・海域のカテゴリ優先順位（0: 末尾が沖/湾/灘 → 1: その他 → 2: 末尾が系 → 3: 末尾が川）
function getWaterSortGroup(name) {
    const s = String(name || '').trim();
    if (!s) return 1;
    if (/[沖湾灘]$/.test(s)) return 0;
    if (/系$/.test(s)) return 2;
    if (/川$/.test(s)) return 3;
    return 1;
}

// 水系・海域の重複統合（親が存在する場合のみ子を除外し、新中川/旧中川などの別河川は保持）
function deduplicateWaterMap(waterCounts) {
    const names = [...waterCounts.keys()];
    const nameSet = new Set(names);
    const merged = new Map(waterCounts);

    for (const name of names) {
        if (!merged.has(name)) continue;

        // ① 「〇〇水系」が存在する場合、単体側「〇〇」を水系側へ統合（例：鬼怒川 → 鬼怒川水系）
        if (!/水系$/.test(name) && nameSet.has(`${name}水系`)) {
            const parentKey = `${name}水系`;
            merged.set(parentKey, (merged.get(parentKey) || 0) + (merged.get(name) || 0));
            merged.delete(name);
            continue;
        }

        // ② 海域の細分化接尾語を外した親が存在する場合、細分化側を除外（例：東京湾奥 → 東京湾）
        const seaSubMatch = name.match(/^(.+[湾沖灘])(奥|口|岸|沖合|北部|南部|東部|西部)$/);
        if (seaSubMatch && nameSet.has(seaSubMatch[1])) {
            const parentKey = seaSubMatch[1];
            merged.set(parentKey, (merged.get(parentKey) || 0) + (merged.get(name) || 0));
            merged.delete(name);
            continue;
        }
    }

    return merged;
}

// 指定スポット配列から水系・海域（waterName）と関係漁協（fishingCooperative）を重複整理＆カテゴリ別・五十音順で集計
function collectWatersAndCoopsFromSpots(spots) {
    const getDict = typeof window.getSpotDictionaryEntry === 'function' ? window.getSpotDictionaryEntry : () => null;
    const list = Array.isArray(spots) ? spots : [];
    const waterCounts = new Map();
    const coopByShort = new Map();
    const invalidTokens = new Set(['', '-', '―', 'なし', '無し', '不明', 'null', 'undefined']);

    list.forEach(spot => {
        const entry = getDict(spot);
        if (!entry || typeof entry !== 'object') return;

        if (entry.waterName) {
            const rawWater = String(entry.waterName).trim();
            if (rawWater && !invalidTokens.has(rawWater.toLowerCase())) {
                rawWater.split(/[・、,/／]/).forEach(part => {
                    const w = part.trim();
                    if (!w || invalidTokens.has(w.toLowerCase())) return;
                    waterCounts.set(w, (waterCounts.get(w) || 0) + 1);
                });
            }
        }

        if (entry.fishingCooperative) {
            const rawCoop = String(entry.fishingCooperative).trim();
            if (rawCoop && !invalidTokens.has(rawCoop.toLowerCase())) {
                rawCoop.split(/[・、,/／]/).forEach(part => {
                    const c = part.trim();
                    if (!c || invalidTokens.has(c.toLowerCase())) return;
                    const shortName = shortenFishingCoopName(c);
                    const dedupeKey = shortName.replace(/\s+/g, '');
                    const existing = coopByShort.get(dedupeKey);
                    if (!existing) {
                        coopByShort.set(dedupeKey, { name: c, shortName, count: 1 });
                    } else {
                        existing.count += 1;
                        // 正式名称（より長い表記）を優先保持
                        if (c.length > existing.name.length) {
                            existing.name = c;
                        }
                    }
                });
            }
        }
    });

    // 水系：重複統合 → カテゴリ別（沖/湾/灘 → その他 → 系 → 川）＋各カテゴリ内五十音順
    const dedupedWaters = deduplicateWaterMap(waterCounts);
    const waters = [...dedupedWaters.entries()]
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => {
            const ga = getWaterSortGroup(a.name);
            const gb = getWaterSortGroup(b.name);
            if (ga !== gb) return ga - gb;
            return a.name.localeCompare(b.name, 'ja');
        });

    // 漁協：短縮名ベースで重複排除済み → 五十音順ソート
    const coops = [...coopByShort.values()]
        .sort((a, b) => a.shortName.localeCompare(b.shortName, 'ja'));

    return {
        waters,
        coops,
        totalSpots: list.length
    };
}

// 県全体の水系・海域・関係漁協を集計
function collectPrefWatersAndCoops(spotsData = window.spotData) {
    return collectWatersAndCoopsFromSpots(getPrefZoomedSpots(spotsData));
}

// 指定エリア単位の水系・海域・関係漁協を集計
function collectAreaWatersAndCoops(areaKey, spotsData = window.spotData) {
    const keyStr = String(areaKey || '').trim();
    const areaSpots = getPrefZoomedSpots(spotsData).filter(s => String(s.areaId || '').trim() === keyStr);
    return collectWatersAndCoopsFromSpots(areaSpots);
}

// PREF画面の title / meta description / CollectionPage + エリア別水系・漁協紐付きItemList JSON-LD を構築
function buildPrefSeoMeta(prefName, currentUrl) {
    const areas = Array.isArray(window.areaData) ? window.areaData : [];
    const zoomedSpots = getPrefZoomedSpots(window.spotData);
    const summary = collectPrefWatersAndCoops(window.spotData);

    const areaNames = areas.map(a => a && a.name).filter(Boolean);
    const topWaters = summary.waters.slice(0, 5).map(w => w.name);
    const topCoops = summary.coops.slice(0, 3).map(c => c.name);

    const countBadge = (areas.length > 0 && zoomedSpots.length > 0)
        ? `（全${areas.length}エリア・${zoomedSpots.length}スポット）`
        : '';

    const title = `${prefName}の釣り場マップ${countBadge}・最新SNS釣果＆天気・潮見表【釣り行こNAVI】`;

    const areaPart = areaNames.length > 0 ? `${areaNames.join('・')}の全${zoomedSpots.length}釣りスポットを網羅。` : '';
    const waterPart = topWaters.length > 0 ? `主な水系・海域：${topWaters.join('・')}。` : '';
    const coopPart = topCoops.length > 0 ? `関係漁協：${topCoops.join('・')}など。` : '';
    const desc = `「明日${prefName}で釣りに行くんだけどいい場所ある？」に答える${prefName}のリアルタイム釣果さかな地図。${areaPart}${waterPart}${coopPart}ピンポイント天気・風向・波高・タイドグラフ（潮見表）を写真地図で確認できます。`;
    const mapAltText = `${prefName}の釣りスポット・最新釣果さかな地図`;

    const siteOrigin = (window.location.origin && /^https?:/i.test(window.location.origin))
        ? window.location.origin
        : 'https://turiiko-navi.com';
    const regionLabel = typeof getRegionDisplayName === 'function' ? getRegionDisplayName() : '関東地方';
    const encRegion = encodeURIComponent(regionLabel);
    const encPref = encodeURIComponent(prefName || (window.prefData && window.prefData.notes) || '');

    const itemListElements = areas.map((areaObj, idxPos) => {
        const areaUrl = (typeof window.buildGuideAreaUrl === 'function' && window.buildGuideAreaUrl(areaObj.name, siteOrigin))
            || `${siteOrigin}/?region=${encRegion}&pref=${encPref}&area=${encodeURIComponent(areaObj.name)}`;
        const areaKey = `${areaObj.areaId}_${areaObj.individualId}`;
        const areaSummary = collectAreaWatersAndCoops(areaKey, zoomedSpots);
        const areaWaters = areaSummary.waters.map(w => w.name);
        const areaCoops = areaSummary.coops.map(c => c.name);

        const descParts = [`${prefName}${areaObj.name}の釣り場マップ（全${areaSummary.totalSpots}スポット）`];
        if (areaWaters.length > 0) descParts.push(`水系・海域：${areaWaters.join('・')}`);
        if (areaCoops.length > 0) descParts.push(`関係漁協：${areaCoops.join('・')}`);

        const placeItem = {
            "@type": "Place",
            "name": areaObj.name,
            "url": areaUrl,
            "description": descParts.join('。')
        };
        const areaKeywords = [...areaWaters, ...areaCoops];
        if (areaKeywords.length > 0) {
            placeItem.keywords = areaKeywords.join(', ');
        }
        if (areaObj.lat != null && areaObj.lng != null) {
            placeItem.geo = {
                "@type": "GeoCoordinates",
                "latitude": parseFloat(areaObj.lat),
                "longitude": parseFloat(areaObj.lng)
            };
        }
        return {
            "@type": "ListItem",
            "position": idxPos + 1,
            "url": areaUrl,
            "name": areaObj.name,
            "item": placeItem
        };
    });

    const jsonLd = {
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        "name": title,
        "description": desc,
        "url": currentUrl
    };
    const prefKeywords = [...areaNames, ...topWaters, ...topCoops];
    if (prefKeywords.length > 0) {
        jsonLd.keywords = prefKeywords.join(', ');
    }
    if (itemListElements.length > 0) {
        jsonLd.mainEntity = {
            "@type": "ItemList",
            "name": `${prefName}の釣りエリア一覧`,
            "numberOfItems": itemListElements.length,
            "itemListElement": itemListElements
        };
    }

    return { title, desc, mapAltText, jsonLd };
}
window.buildPrefSeoMeta = buildPrefSeoMeta;

// PREF画面の最上部ブロック：エリアごとに水系・海域と短縮漁協名を紐づけたコンパクト一覧
function renderPrefHubGuide(options = {}) {
    const container = document.getElementById('area-guide');
    if (!container) return;

    if (!window.prefData || !window.currentPref || (typeof window.isSpotScreen === 'function' && window.isSpotScreen())) {
        container.style.display = 'none';
        return;
    }

    const prefCode = String(window.currentPref || window.prefData.name || '').trim();
    const prefName = String(window.prefData.notes || prefCode);
    const regionCode = window.currentRegion || 'KANTO';
    const regionName = typeof getRegionDisplayName === 'function' ? getRegionDisplayName() : '関東地方';
    const dictKey = `${regionCode}_${prefCode}`;
    const hasDict = !!(window.prefDictionaryCache && window.prefDictionaryCache[dictKey]);
    const areas = Array.isArray(window.areaData) ? window.areaData : [];
    const zoomedSpots = getPrefZoomedSpots(window.spotData);

    const renderKey = `pref-hub-v3::${prefCode}::${areas.length}::${zoomedSpots.length}::${hasDict ? 'd1' : 'd0'}`;
    container.style.display = 'block';
    container.classList.remove('is-single-area-guide', 'collapsed-mode', 'active-mode');
    container.classList.add('is-pref-hub');
    container.dataset.renderedPref = prefCode;
    container.dataset.renderedMode = 'pref';

    if (!options.force && container.dataset.prefHubKey === renderKey && container.innerHTML) {
        return;
    }

    const encRegion = encodeURIComponent(regionName);
    const encPref = encodeURIComponent(prefName);

    let html = `<h2>${safePrefEscapeHtml(prefName)}の釣りエリア・水系ガイド</h2>`;

    // エリア別に「エリアリンク（件数）＋水系・海域＋短縮漁協（中黒テキスト）」をコンパクトに紐付け表示
    if (areas.length > 0) {
        html += '<ul class="pref-hub-area-list" aria-label="県内エリア別水系・漁協一覧">';
        areas.forEach(area => {
            const areaKey = `${area.areaId}_${area.individualId}`;
            const areaSpots = zoomedSpots.filter(s => String(s.areaId || '').trim() === areaKey);
            const areaSummary = hasDict ? collectWatersAndCoopsFromSpots(areaSpots) : { waters: [], coops: [] };
            const areaUrl = (typeof window.buildGuideAreaUrl === 'function' && window.buildGuideAreaUrl(area.name))
                || `/?region=${encRegion}&pref=${encPref}&area=${encodeURIComponent(area.name)}`;

            const waterListText = areaSummary.waters.map(w => w.name).join('・');
            const shortCoopsUnique = [...new Set(areaSummary.coops.map(c => c.shortName).filter(Boolean))];
            const coopListText = shortCoopsUnique.join('・');

            html += '<li class="pref-hub-area-item">';
            html += '<div class="pref-hub-area-head">';
            html += `<a href="${areaUrl}" class="pref-hub-area-link" data-area-indiv-id="${safePrefEscapeHtml(area.individualId)}">`;
            html += `<span class="pref-hub-area-name">${safePrefEscapeHtml(area.name)}</span>`;
            html += '</a>';
            if (areaSpots.length > 0) {
                html += `<span class="pref-hub-area-count">${areaSpots.length}件</span>`;
            }
            html += '</div>';

            if (waterListText || coopListText) {
                html += '<div class="pref-hub-area-meta">';
                if (waterListText) {
                    html += `<div class="pref-hub-area-meta-row"><span class="pref-hub-area-label">水系</span><span class="pref-hub-area-text">${safePrefEscapeHtml(waterListText)}</span></div>`;
                }
                if (coopListText) {
                    html += `<div class="pref-hub-area-meta-row"><span class="pref-hub-area-label">漁協</span><span class="pref-hub-area-text">${safePrefEscapeHtml(coopListText)}</span></div>`;
                }
                html += '</div>';
            }
            html += '</li>';
        });
        html += '</ul>';
    }

    container.innerHTML = html;
    container.dataset.prefHubKey = renderKey;

    // エリアリンクのSPA遷移バインド（右クリック・新規タブ・クローラーはhrefそのまま有効）
    container.querySelectorAll('.pref-hub-area-link').forEach(linkEl => {
        linkEl.addEventListener('click', async (ev) => {
            if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
            ev.preventDefault();
            const targetIndivId = linkEl.dataset.areaIndivId;
            const targetArea = (window.areaData || []).find(a => String(a.individualId) === String(targetIndivId));
            if (!targetArea) return;

            if (typeof selectArea !== 'function' && typeof window.ensureAreaLoader === 'function') {
                await window.ensureAreaLoader();
            }
            if (typeof destroyAreaUI === 'function' && window._nearestClickRegistered) {
                destroyAreaUI();
            }
            if (window.prefData && typeof setIdealQuery === 'function') setIdealQuery('pref', window.prefData.notes);
            if (typeof setIdealQuery === 'function') {
                setIdealQuery('area', targetArea.name);
                setIdealQuery('spot', null);
            }
            window.currentAreaId = `${targetArea.areaId}_${targetArea.individualId}`;
            window.currentSpotId = null;

            if (typeof selectArea === 'function') selectArea(targetArea);
            if (typeof syncGuideSections === 'function') syncGuideSections();
        });
    });

    // 逆引き辞書が未取得なら、通常ブラウザはベースタイル完了後に低優先で取得し、水系・漁協＋SEOメタを差し込む
    if (!options.skipDictFetch && prefCode && !hasDict && typeof window.loadPrefDictionaryJson === 'function') {
        const triggerPrefDictFetch = () => {
            if (window.prefDictionaryCache && window.prefDictionaryCache[dictKey]) return;
            const isBot = typeof window.isSearchBot === 'function' && window.isSearchBot();
            window.loadPrefDictionaryJson(prefCode, { priority: isBot ? 'high' : 'low' }).then(dict => {
                if (!dict) return;
                const stillSamePref =
                    String(window.currentPref || '').trim() === prefCode &&
                    !window.currentAreaId &&
                    !window.currentSpotId;
                if (stillSamePref) {
                    renderPrefHubGuide({ force: true, skipDictFetch: true });
                    if (typeof updateSeoMeta === 'function') updateSeoMeta();
                }
            });
        };

        const isBot = typeof window.isSearchBot === 'function' && window.isSearchBot();
        if (isBot || window._firstTileLoaded || typeof window.runAfterTileLoad !== 'function') {
            triggerPrefDictFetch();
        } else {
            window.runAfterTileLoad(triggerPrefDictFetch);
        }
    }
}
window.renderPrefHubGuide = renderPrefHubGuide;

// 旧呼び出し互換（renderAreaGuide / resetAreaGuide）
function renderAreaGuide() {
    renderPrefHubGuide({ force: true });
}
window.renderAreaGuide = renderAreaGuide;

function resetAreaGuide() {
    const container = document.getElementById('area-guide');
    if (!container) return;
    if (!window.currentPref || !window.prefData) {
        if (typeof syncGuideSections === 'function') syncGuideSections();
        return;
    }
    renderPrefHubGuide({ force: true });
}
window.resetAreaGuide = resetAreaGuide;

// PREF画面の3番目ブロック（ランキング直下）：他県へのリンク（ピル群＋SPA遷移）
function renderPrefOtherLinksList(options = {}) {
    const detailsEl = document.getElementById('seo-spot-list') || document.querySelector('.seo-spot-list');
    const titleSpan = document.getElementById('seo-list-title');
    const container = document.getElementById('seo-link-container');
    if (!detailsEl || !titleSpan || !container) return;

    const currentPrefCode = String(window.currentPref || '').trim();
    const regionName = typeof getRegionDisplayName === 'function' ? getRegionDisplayName() : '関東地方';
    const prefList = Array.isArray(window.regionPrefData) ? window.regionPrefData : [];

    // regionPrefData が未取得の場合は裏で取得してから再描画
    if (prefList.length === 0 && !options.retried && typeof loadRegionCSV === 'function') {
        loadRegionCSV().then(ok => {
            if (ok && !window.currentAreaId && !window.currentSpotId && String(window.currentPref || '').trim() === currentPrefCode) {
                renderPrefOtherLinksList({ force: true, retried: true });
            }
        });
        return;
    }

    const otherPrefs = prefList.filter(p => p && p.prefCode && String(p.prefCode).trim() !== currentPrefCode);
    const renderKey = `pref-others::${currentPrefCode}::${otherPrefs.length}`;

    detailsEl.classList.add('is-pref-mode');
    if (!detailsEl.open) {
        detailsEl.open = true;
        detailsEl.dataset.autoOpenedByPref = 'true';
    }

    if (
        !options.force &&
        container.dataset.seoListKey === renderKey &&
        container.querySelector('.pref-other-links-wrap')
    ) {
        return;
    }

    titleSpan.textContent = `${regionName}の他の都道府県から釣り場を探す`;

    const encRegion = encodeURIComponent(regionName);
    let html = '<div class="pref-other-links-wrap">';
    otherPrefs.forEach(p => {
        const prefUrl = `/?region=${encRegion}&pref=${encodeURIComponent(p.prefName)}`;
        html += `<a href="${prefUrl}" class="pref-other-link-pill" data-region-code="${safePrefEscapeHtml(p.regionCode || window.currentRegion || 'KANTO')}" data-pref-code="${safePrefEscapeHtml(p.prefCode)}" data-pref-name="${safePrefEscapeHtml(p.prefName)}">${safePrefEscapeHtml(p.prefName)}</a>`;
    });
    html += `<a href="/" class="pref-other-link-pill is-region-top" data-go-region-top="true">${safePrefEscapeHtml(regionName)}トップ</a>`;
    html += '</div>';

    container.innerHTML = html;
    container.dataset.seoListKey = renderKey;

    container.querySelectorAll('.pref-other-link-pill').forEach(linkEl => {
        linkEl.addEventListener('click', (ev) => {
            if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
            ev.preventDefault();
            if (linkEl.dataset.goRegionTop === 'true') {
                if (typeof goBack === 'function') goBack();
                return;
            }
            const rCode = linkEl.dataset.regionCode || window.currentRegion || 'KANTO';
            const pCode = linkEl.dataset.prefCode;
            const pName = linkEl.dataset.prefName;
            if (!pCode) return;
            if (typeof window.selectPrefecture === 'function') {
                window.selectPrefecture(`${rCode}_${pCode}`, pName);
            }
        });
    });
}
window.renderPrefOtherLinksList = renderPrefOtherLinksList;
