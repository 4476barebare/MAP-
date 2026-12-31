// ==========================================
// 逆引き辞書JSONローダー ＆ スポット詳細ロード管理（spotLoader.js）
//
// 方針（prefLoader.js の pref_management と同設計）
//  1. 対象スポットの所属県 location.json だけを loadPrefectureSpots(prefCode, 'select') で取得し、
//     対象スポットの座標・ズーム・タイルで drawLocation() を最優先開始・完了させる。
//  2. drawLocation() 完了後、所属県（select）の天気・魚種・釣具店データ取得と zoomToSpot() を開始。
//  3. 他県データの取得は行わず、所属県データと演出準備が揃ったタイミングで戻るボタン・タイル切替・投稿ボタンを同時フェードイン。
// ==========================================
// loadPrefDictionaryJson / getSpotDictionaryEntry は全画面共通化のため index.txt へ移設済み

// ==========================================
// スポット詳細情報（逆引き辞書＋周辺アクセス情報）をDOMに描画
// ==========================================
function escapeSpotHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function renderAccessInfo(spot) {
    const container = document.getElementById('accessInfoBox');
    if (!container || !spot || !spot.lat || !spot.lng) {
        if (container) container.style.display = 'none';
        return;
    }

    const dictEntry = getSpotDictionaryEntry(spot);
    const accessTexts = typeof calcAccessInfo === 'function' ? calcAccessInfo(spot.lat, spot.lng) : [];

    // 1. waterName + 半角スペース + regionalName（未設定・存在しなければ省略）
    const waterName = dictEntry && dictEntry.waterName ? String(dictEntry.waterName).trim() : '';
    const regionalName = dictEntry && dictEntry.regionalName ? String(dictEntry.regionalName).trim() : '';
    const waterRegionalText = [waterName, regionalName].filter(Boolean).join(' ');

    // 2. alternateName と fishingCooperative（1行改行し上に詰めて横並び・右揃え）
    let altText = '';
    if (dictEntry && dictEntry.alternateName) {
        if (Array.isArray(dictEntry.alternateName)) {
            altText = dictEntry.alternateName.map(a => String(a).trim()).filter(Boolean).join('・');
        } else {
            altText = String(dictEntry.alternateName).trim();
        }
    }
    const coopText = dictEntry && dictEntry.fishingCooperative ? String(dictEntry.fishingCooperative).trim() : '';

    // 3. description
    const descText = dictEntry && dictEntry.description ? String(dictEntry.description).trim() : '';

    const spotTags = typeof window.getSpotTagsList === 'function'
        ? window.getSpotTagsList(spot)
        : (Array.isArray(spot.tags) ? [...new Set(spot.tags.map(t => String(t || '').trim()).filter(Boolean))] : []);

    const altInTitleHtml = altText ? ` <span class="spot-title-alt">${escapeSpotHtml(altText)}</span>` : '';
    let html = '<div class="spot-header-wrap">';
    if (waterRegionalText) {
        html += `<div class="spot-water-regional">${escapeSpotHtml(waterRegionalText)}</div>`;
    }
    html += `<h1 class="spot-main-title"><span class="spot-main-name">${escapeSpotHtml(spot.name)}</span>${altInTitleHtml}</h1>`;
    if (spotTags.length > 0) {
        html += `<div class="spot-tags-row" aria-label="釣り場の特徴">${spotTags.map(t => `<span class="spot-tag-chip">${escapeSpotHtml(t)}</span>`).join('')}</div>`;
    }
    if (coopText) {
        html += '<div class="spot-sub-meta">';
        html += `<span class="spot-coop-name">${escapeSpotHtml(coopText)}</span>`;
        html += '</div>';
    }
    html += '</div>';

    if (descText) {
        const descClass = accessTexts.length > 0 ? 'spot-description has-access-list' : 'spot-description';
        html += `<p class="${descClass}">${escapeSpotHtml(descText)}</p>`;
    }

    if (accessTexts.length > 0) {
        html += '<ul class="spot-access-list">';
        accessTexts.forEach(text => {
            html += `<li>${text}</li>`;
        });
        html += '</ul>';
    }

    let mainBlock = document.getElementById('spot-access-main');
    if (!mainBlock || mainBlock.parentNode !== container) {
        mainBlock = document.createElement('div');
        mainBlock.id = 'spot-access-main';
        container.insertBefore(mainBlock, container.firstChild);
    }
    mainBlock.innerHTML = html;
    container.style.display = 'block';

    // SPOT画面表示中は「特徴と使い方」と「エリアガイド」を確実に非表示にする
    const siteGuideBox = document.getElementById('siteGuideBox');
    if (siteGuideBox) siteGuideBox.style.display = 'none';
    const areaGuide = document.getElementById('area-guide');
    if (areaGuide) areaGuide.style.display = 'none';

    if (typeof renderShopSection === 'function') {
        renderShopSection(spot);
    }
    try {
        if (typeof syncSpotTideCtaButton === 'function') syncSpotTideCtaButton(spot);
        if (typeof syncSpotFishMethodsLine === 'function') syncSpotFishMethodsLine(spot);
        if (typeof renderSpotSnsCatchSection === 'function') renderSpotSnsCatchSection(spot);
        if (typeof renderSpotYouTubeSection === 'function') renderSpotYouTubeSection(spot);
        if (typeof renderSpotDynamicAffiliateSection === 'function') renderSpotDynamicAffiliateSection(spot);
        if (typeof renderNearbySpotsSection === 'function') renderNearbySpotsSection(spot);
        if (typeof showSpotActionBar === 'function') showSpotActionBar(spot);
        if (typeof recordSpotHistory === 'function') recordSpotHistory(spot);
    } catch (e) {}
}
window.renderAccessInfo = renderAccessInfo;

// ==========================================
// スポット詳細画面のドラッグ境界・ズームガード更新ヘルパー
// ==========================================
function updateSpotMaxBounds(safe) {
    if (!window.map || !safe || !safe.zoom || String(safe.zoom).trim() === '') return;
    const typeParts = (safe.type || '').split('$');
    const isSpecial = typeParts.includes('special');

    window.map.setMaxBounds(null);
    let bounds = window.map.getBounds();
    let zoomLimit;

    if (isSpecial || safe.zoom < 14) {
        const paddingDiff = 14 - safe.zoom;
        bounds = bounds.pad(paddingDiff);
        zoomLimit = 14;
    } else {
        zoomLimit = safe.zoom;
    }

    if (safe.URL && typeof safe.URL === 'string' && safe.URL.trim() !== '') {
        const fishList = safe.URL.split(',');
        fishList.forEach(item => {
            const parts = item.split('|');
            const fLat = parseFloat(parts[1]);
            const fLng = parseFloat(parts[2]);
            if (!isNaN(fLat) && !isNaN(fLng)) {
                bounds.extend([fLat, fLng]);
            }
        });
    }

    bounds = bounds.pad(0.05);

    window.map.setMaxBounds(bounds);
    window.map.options.maxBoundsViscosity = 1.0;

    window._zoomGuardBase = zoomLimit;
    window._zoomGuardActive = true;
    window.map.setMinZoom(zoomLimit);
}
window.updateSpotMaxBounds = updateSpotMaxBounds;

// ==========================================
// spot_management：SPOT画面の最優先ロード管理（pref_management と同設計）
// ==========================================
async function spot_management(prefCode = window.currentPref, areaId = window.currentAreaId, spotId = window.currentSpotId) {
    if (!prefCode || !spotId) return false;

    const regionCode = window.currentRegion || 'KANTO';
    window.currentPref = prefCode;
    window.prefLocationUrl = `/${regionCode}/${prefCode}_location.json`;
    window.prefWeatherUrl = `/data/${prefCode}_weather_v2.json`;
    window.prefInlandWeatherUrl = `/data/${prefCode}_InLandwhether.json`;
    window.prefShopUrl = `/${regionCode}/${prefCode}_shop.json`;
    // drawLocation完了前に魚データの通信が走らないよう一旦nullにする
    window.fishUrl = null;

    if (window.nearestClickHandler && window.map) {
        window.map.off('click', window.nearestClickHandler);
    }
    window._nearestClickRegistered = false;

    const mapExistedBefore = !!window.map;
    if (window.map) {
        window.map.setMinZoom(0);
        window.map.setMaxZoom(18);
        window.map.setMaxBounds(null);
        window.map.options.maxBoundsViscosity = 0;
        window.map.stop();
    }

    // ---------- 1. 最優先：対象スポット所属県（select）の location.json（prefData）を必ず先に取得してターゲットを特定 ----------
    if (typeof loadPrefectureSpots === 'function') {
        await loadPrefectureSpots(prefCode, 'select');
    }
    if (typeof loadRegionCSV === 'function') {
        loadRegionCSV().catch(() => false);
    }
    if (typeof loadLocationJSON === 'function') {
        await loadLocationJSON();
    }

    const spotParts = String(spotId).split('_');
    const safeAreaId = areaId || '';
    const targetIndivId = spotParts[2] || spotParts[0];
    const list = (window.spotData || []).filter(s => String(s.areaId) === safeAreaId);
    const spot = list.find(s => String(s.individualId) === String(targetIndivId))
        || (window.spotData || []).find(s => String(s.individualId) === String(targetIndivId));

    if (!spot) {
        console.error('spot_management: 対象スポットが見つかりません:', prefCode, areaId, spotId);
        return false;
    }

    if (!window.currentAreaId && spot.areaId) {
        window.currentAreaId = spot.areaId;
    }
    const finalAreaId = window.currentAreaId || safeAreaId;
    const parentArea = (window.areaData || []).find(a => finalAreaId.endsWith(a.individualId));

    const hasSpotZoom = !!(spot.zoom && String(spot.zoom).trim() !== '');
    const typeParts = (spot.type || '').split('$');
    const isSpecial = typeParts.includes('special');
    const targetZoom = hasSpotZoom
        ? (isSpecial ? 14 : (Number(spot.zoom) < 14 ? 14 : Number(spot.zoom)))
        : 13;

    let tileUrl = window.TILE_URLS.ort;
    if (hasSpotZoom) {
        if (typeParts.includes('ort')) {
            tileUrl = window.TILE_URLS.ort;
        } else if (typeParts.includes('airphoto')) {
            tileUrl = window.TILE_URLS.airphoto;
        } else if (typeParts.includes('rinya')) {
            tileUrl = window.TILE_URLS.rinya;
        } else {
            tileUrl = window.TILE_URLS.photo;
        }
        window.currentSpotBaseTile = tileUrl;
    } else {
        window.currentSpotBaseTile = null;
    }

    // URLクエリを整えた直後に canonical・title・description を即時確定（50msタイマー待ちをしない）
    if (window.prefData) setIdealQuery('pref', window.prefData.notes);
    if (parentArea) setIdealQuery('area', parentArea.name);
    setIdealQuery('spot', spot.name);
    if (typeof updateSeoMeta === 'function') updateSeoMeta();

    // ---------- 2. drawLocation と並行して「逆引き辞書・県別SNS釣果JSONの取得・描画・SEO確定」を最優先完了 ----------
    renderAccessInfo(spot);
    const dictPromise = loadPrefDictionaryJson(prefCode).then(dict => {
        if (dict && window.currentSpotId && String(window.currentSpotId) === String(spot.individualId)) {
            renderAccessInfo(spot);
            if (typeof updateSeoMeta === 'function') updateSeoMeta();
        }
        return dict;
    });

    const spotSnsCatchPromise = typeof loadPrefSpotSnsCatchJson === 'function'
        ? loadPrefSpotSnsCatchJson(prefCode, { priority: 'high' }).then(data => {
            if (data && window.currentSpotId && String(window.currentSpotId) === String(spot.individualId)) {
                renderSpotSnsCatchSection(spot);
                if (typeof renderSpotYouTubeSection === 'function') renderSpotYouTubeSection(spot);
            }
            return data;
        })
        : Promise.resolve(null);

    const drawPromise = typeof drawLocation === 'function'
        ? drawLocation(spot.name, Number(spot.lat), Number(spot.lng), targetZoom)
        : Promise.resolve();

    await Promise.all([drawPromise, dictPromise]);
    if (mapExistedBefore && !window.isInitialMapLoad && typeof waitMapSettled === 'function') {
        await waitMapSettled();
    }

    // ---------- 3. drawLocation ＆ 辞書確定完了後：IC・天気・魚種・釣具店などの後続描画を開始 ----------
    const icPromise = typeof loadICData === 'function' ? loadICData() : Promise.resolve(null);
    window.fishUrl = `/${regionCode}/${prefCode}_fish.json`;

    if (window.map) {
        window.map.invalidateSize(false);
        window.map.getContainer().classList.add('is-spot-mode');
    }

    // 所属県（prefCode）の天気v2（沿岸・内陸統合）・魚種・釣具店データを取得
    const primaryWeatherPromise = typeof AddWeatherV2 === 'function'
        ? AddWeatherV2(prefCode, 'select')
        : (typeof AddWeather === 'function' ? AddWeather(prefCode, 'select') : Promise.resolve(0));

    const isCurrentTargetSpot = () => (
        window.currentPref === prefCode &&
        window.currentSpotId &&
        String(window.currentSpotId) === String(spot.individualId) &&
        (!window.currentAreaId || !spot.areaId || String(window.currentAreaId) === String(spot.areaId))
    );

    const fishPromise = typeof loadFishDataAsync === 'function'
        ? loadFishDataAsync(prefCode, window.fishUrl).then(fishData => {
            if (isCurrentTargetSpot()) {
                if (!spot.URL && fishData && typeof applyFishDataToSpots === 'function') {
                    applyFishDataToSpots([spot], fishData);
                }
                if (hasSpotZoom && spot.URL && typeof showFishMarkers === 'function') {
                    showFishMarkers(spot.URL);
                }
                updateSpotMaxBounds(spot);
                if (typeof updateSeoMeta === 'function') updateSeoMeta();
                if (typeof waitAndRenderSpotDetails === 'function') waitAndRenderSpotDetails(spot.name);
            }
            return fishData;
        })
        : Promise.resolve(null);

    primaryWeatherPromise.then(() => {
        if (window.currentPref === prefCode && window.currentSpotId && String(window.currentSpotId) === String(spot.individualId)) {
            if (typeof isInlandFishingSpot === 'function' && isInlandFishingSpot(spot)) {
                const tb = document.getElementById('map-tide-btn');
                if (tb) {
                    tb.classList.remove('active');
                    tb.style.display = 'none';
                    tb.style.opacity = '0';
                    tb.style.pointerEvents = 'none';
                }
                if (typeof closeTideGraphOverlay === 'function') closeTideGraphOverlay();
            }
            if (typeof syncSpotTideCtaButton === 'function') syncSpotTideCtaButton(spot);
            if (typeof isSeafloorSupportedSpot === 'function' && !isSeafloorSupportedSpot(spot)) {
                const sb = document.getElementById('map-seafloor-btn');
                if (sb) {
                    sb.classList.remove('active', 'is-loading');
                    sb.textContent = '水深グラデ';
                    sb.setAttribute('aria-pressed', 'false');
                    sb.style.display = 'none';
                    sb.style.opacity = '0';
                    sb.style.pointerEvents = 'none';
                }
                if (typeof toggleSeafloorMode === 'function') toggleSeafloorMode(false);
            }
            if (spot.whether && typeof renderSpotWeatherV2 === 'function') {
                renderSpotWeatherV2(spot.whether);
            }
        }
    });

    const secondaryWeatherPromise = Promise.resolve(0);

    const shopPromise = (window.markerControl && typeof window.markerControl.preloadShop01 === 'function')
        ? window.markerControl.preloadShop01(window.prefShopUrl).then(() => {
            if (window.currentPref === prefCode) {
                if (!hasSpotZoom && finalAreaId && typeof window.markerControl.showShop01 === 'function') {
                    window.markerControl.showShop01(finalAreaId);
                }
                if (window.currentSpotId && String(window.currentSpotId) === String(spot.individualId) && typeof renderShopSection === 'function') {
                    renderShopSection(spot);
                }
            }
        })
        : Promise.resolve(null);

    // Phase2復帰に必要な所属県データ（天気・釣具店）の準備完了Promise
    const prefReturnReadyPromise = Promise.allSettled([
        primaryWeatherPromise,
        secondaryWeatherPromise,
        shopPromise
    ]);

    // 周辺10kmリアルタイム釣果JSONも drawLocation 完了直後に並列先読み（ボット打ち切り前の取得率を向上）
    const catchPromise = typeof loadCompiledCatchData === 'function'
        ? loadCompiledCatchData()
        : Promise.resolve(null);

    const selectedPrefDonePromise = Promise.allSettled([
        dictPromise,
        spotSnsCatchPromise,
        icPromise,
        prefReturnReadyPromise,
        fishPromise,
        catchPromise
    ]).then(() => {
        if (window.currentPref === prefCode) {
            if (window.currentSpotId && String(window.currentSpotId) === String(spot.individualId)) {
                if (spot.whether && typeof renderSpotWeatherV2 === 'function' && window.activeCol == null) {
                    renderSpotWeatherV2(spot.whether);
                }
                if (typeof waitAndRenderSpotDetails === 'function') {
                    waitAndRenderSpotDetails(spot.name);
                }
            }
        }
    });

    window._prefBackgroundLoad = selectedPrefDonePromise;

    let resolveButtonsShown;
    const buttonsShownPromise = new Promise(resolve => { resolveButtonsShown = resolve; });

    if (hasSpotZoom) {
        // 戻るボタンはタイル切替・投稿ボタンと同様に、所属県データと演出準備が揃ってから同時フェードインさせる
        zoomToSpot(spot, {
            prefDataPromise: prefReturnReadyPromise,
            onButtonsShown: resolveButtonsShown
        });
    } else {
        const backBtn = document.getElementById('map-back-btn');
        if (backBtn) {
            backBtn.style.opacity = '0';
            backBtn.style.pointerEvents = 'none';
            backBtn.style.display = 'block';
        }
        renderAccessInfo(spot);
        // zoomなしスポットのURL直打ち時は Phase2 関数群（areaLoader.js）を揃えてから展開する
        if (typeof enablePhase2 !== 'function' && typeof window.ensureAreaLoader === 'function') {
            await window.ensureAreaLoader();
            if (window.prefShopUrl && window.markerControl && typeof window.markerControl.preloadShop01 === 'function') {
                window.markerControl.preloadShop01(window.prefShopUrl).then(() => {
                    if (window.currentPref === prefCode) {
                        if (finalAreaId && typeof window.markerControl.showShop02 === 'function') {
                            window.markerControl.showShop02(finalAreaId);
                        }
                        if (window.currentSpotId && String(window.currentSpotId) === String(spot.individualId) && typeof renderShopSection === 'function') {
                            renderShopSection(spot);
                        }
                    }
                });
            }
        }
        if (typeof showSpotsForArea === 'function') showSpotsForArea(finalAreaId);
        if (typeof phase1menu === 'function') phase1menu(finalAreaId);
        if (typeof enableDragForArea === 'function') enableDragForArea();
        if (typeof enablePhase2 === 'function') enablePhase2(window.map);
        if (typeof showFishPopup === 'function') showFishPopup(spot);

        // ズーム13スポットも所属県データ完了（最大3秒保険）で戻るボタンをフェードイン
        Promise.race([
            prefReturnReadyPromise,
            new Promise(resolve => setTimeout(resolve, 3000))
        ]).then(() => {
            if (window.currentPref !== prefCode) {
                resolveButtonsShown();
                return;
            }
            const btn = document.getElementById('map-back-btn');
            if (btn) {
                btn.style.display = 'block';
                btn.style.transition = 'opacity 0.4s ease';
                btn.style.pointerEvents = 'auto';
                requestAnimationFrame(() => {
                    btn.style.opacity = '1';
                });
            }
            if (!hasSpotZoom && finalAreaId && typeof phase1menu === 'function') {
                phase1menu(finalAreaId);
            }
            if (typeof loadNearbySpotTiles === 'function') {
                loadNearbySpotTiles(spot);
            }
            resolveButtonsShown();
        });
    }

    // ★ 等深線は「⑤天気・魚種・IC・釣果」＋「⑥ボタン表示」＋「裏JS先読み」がすべて終わった最後尾で開始
    //   （※途中で goBack されてもキャンセルせず完了後に自動表示する）
    const spotReadyForDepthPromise = Promise.allSettled([
        selectedPrefDonePromise,
        buttonsShownPromise
    ]);
    window._spotReadyForDepthPromise = spotReadyForDepthPromise;

    spotReadyForDepthPromise.then(() => {
        if (!window._depthDeferredForSpot) return;
        const triggerDepth = () => {
            if (typeof window.startDeferredDepthMap === 'function') {
                window.startDeferredDepthMap();
            }
        };
        const bgPromise = window._bgScriptsPreloadPromise;
        if (bgPromise && typeof bgPromise.then === 'function') {
            bgPromise.finally(triggerDepth);
        } else {
            triggerDepth();
        }
    });

    if (typeof renderSpotRanking === 'function') renderSpotRanking();
    if (typeof syncGuideSections === 'function') syncGuideSections();

    const jnnRow = document.getElementById('map-jma-alert');
    if (jnnRow && window.currentPref === prefCode) {
        jnnRow.style.display = 'flex';
    }
    if (window.currentPref === prefCode && window.prefData && typeof getAlertText === 'function') {
        getAlertText(window.prefData);
    }

    return true;
}
window.spot_management = spot_management;

// ==========================================
// スポット詳細画面へのズーム遷移
// ==========================================
function zoomToSpot(spot, options = {}) {
    if (!window.map || !spot) return;

    // ★ スポット所属県（または現在選択中の県）の逆引き辞書JSONを非同期でロードし、完了時に表示とSEO構造化データを更新
    const targetPrefCode = spot._prefCode || (spot.areaId ? String(spot.areaId).split('_')[0] : '') || window.currentPref;
    if (typeof loadPrefDictionaryJson === 'function' && targetPrefCode) {
        loadPrefDictionaryJson(targetPrefCode).then(dict => {
            if (dict && window.currentSpotId && String(window.currentSpotId) === String(spot.individualId)) {
                renderAccessInfo(spot);
                if (typeof updateSeoMeta === 'function') updateSeoMeta();
            }
        });
    }
    if (typeof loadPrefSpotSnsCatchJson === 'function' && targetPrefCode) {
        loadPrefSpotSnsCatchJson(targetPrefCode, { priority: 'high' }).then(data => {
            if (data && window.currentSpotId && String(window.currentSpotId) === String(spot.individualId)) {
                renderSpotSnsCatchSection(spot);
                if (typeof renderSpotYouTubeSection === 'function') renderSpotYouTubeSection(spot);
            }
        });
    }

    if (!spot.zoom || spot.zoom === '') {
        if (typeof showFishPopup === 'function') {
            showFishPopup(spot);
        }
        return;
    }

    window.goBackGuard = true;
    window._navUnlockGen = (window._navUnlockGen || 0) + 1;

    window.map.getContainer().classList.add('is-spot-mode');
    window.mapStateSnapshot = null;
    window.currentSpotBaseTile = null;

    if (typeof disablePhase2 === 'function') disablePhase2(window.map);
    if (typeof toggleTideGraphMode === 'function') toggleTideGraphMode(false);
    if (typeof toggleSeafloorMode === 'function') toggleSeafloorMode(false);
    if (typeof toggleFishMarkersVisible === 'function') toggleFishMarkersVisible(true);
    resetSpotLayers();
    if (window.phase2Group) window.phase2Group.clearLayers();
    if (window.phase1Group) window.phase1Group.clearLayers();
    if (typeof clearSub2Weather === 'function') clearSub2Weather();
    if (typeof removeCrowdImage === 'function') removeCrowdImage();

    renderAccessInfo(spot);

    const safe = spot;
    const typeParts = (safe.type || '').split('$');
    const isSpecial = typeParts.includes('special');

    const targetLat = safe.lat;
    const targetLng = safe.lng;

    let tileUrl;
    if (typeParts.includes('ort')) {
        tileUrl = window.TILE_URLS.ort;
    } else if (typeParts.includes('airphoto')) {
        tileUrl = window.TILE_URLS.airphoto;
    } else if (typeParts.includes('rinya')) {
        tileUrl = window.TILE_URLS.rinya;
    } else {
        tileUrl = window.TILE_URLS.photo;
    }

    window.currentSpotBaseTile = tileUrl;
    const hasOSM = window.osmLayer && window.map.hasLayer(window.osmLayer);

    const targetZoom = isSpecial ? 14 : (safe.zoom < 14 ? 14 : safe.zoom);

    let isMoveEnded = false;
    let isFadeEnded = !hasOSM;
    let isSpotPrepEnded = false;
    let isPrefDataReady = !(options && options.prefDataPromise && typeof options.prefDataPromise.then === 'function');

    // ★ スポット画面の遷移中に裏側で「IP+UUIDの生成（生成済みならスキップ）」と「切り替え用タイルのプリフェッチ」を同時実行
    if (typeof window.prepareSpotActionButtons === 'function') {
        window.prepareSpotActionButtons(safe, targetZoom).finally(() => {
            isSpotPrepEnded = true;
            checkAndUnlockGuard();
        });
    } else {
        isSpotPrepEnded = true;
    }

    // ★ URL直打ち時は所属県データ（天気・釣具店）の準備完了も待機してから戻るボタン等を同時フェードインさせる
    if (!isPrefDataReady) {
        options.prefDataPromise.finally(() => {
            isPrefDataReady = true;
            checkAndUnlockGuard();
        });
    }

    const safetyTimer = setTimeout(() => {
        isFadeEnded = true;
        isSpotPrepEnded = true;
        isPrefDataReady = true;
        checkAndUnlockGuard();
    }, 3000);

    let isSpotButtonsShown = false;
    const checkAndUnlockGuard = () => {
        if (isMoveEnded && isFadeEnded && isSpotPrepEnded && isPrefDataReady) {
            if (isSpotButtonsShown) return;
            isSpotButtonsShown = true;
            clearTimeout(safetyTimer);

            // ★ データ（所属県データ・IP+UUID・代替タイル・本採用/仮ピン）とカメラ遷移がすべて揃ったタイミングで
            //    戻るボタン・タイル切替ボタン・投稿ボタン・ピンを同時にフェードイン
            const backBtn = document.getElementById('map-back-btn');
            const tileWrap = document.getElementById('tile-btn-wrap');
            const tileBtn = document.getElementById('map-tile-btn');
            const seafloorBtn = typeof ensureSeafloorToggleBtn === 'function'
                ? ensureSeafloorToggleBtn()
                : document.getElementById('map-seafloor-btn');
            const fishBtn = typeof ensureFishToggleBtn === 'function'
                ? ensureFishToggleBtn()
                : document.getElementById('map-fish-btn');
            const tideBtn = typeof ensureTideToggleBtn === 'function'
                ? ensureTideToggleBtn()
                : document.getElementById('map-tide-btn');
            const postBtn = document.getElementById('map-post-btn');
            if (backBtn) {
                backBtn.style.display = 'block';
                backBtn.style.transition = 'opacity 0.4s ease';
                backBtn.style.pointerEvents = 'auto';
            }
            if (tileWrap && tileBtn) {
                tileWrap.style.display = 'flex';
                tileBtn.style.display = 'block';
                tileBtn.style.pointerEvents = 'auto';
                if (seafloorBtn) {
                    const canUseSeafloor = typeof isSeafloorSupportedSpot === 'function'
                        ? isSeafloorSupportedSpot(safe)
                        : !(typeof isInlandFishingSpot === 'function' && isInlandFishingSpot(safe));
                    seafloorBtn.classList.remove('active', 'is-loading');
                    seafloorBtn.textContent = '水深グラデ';
                    seafloorBtn.setAttribute('aria-pressed', 'false');
                    if (!canUseSeafloor) {
                        seafloorBtn.style.display = 'none';
                        seafloorBtn.style.opacity = '0';
                        seafloorBtn.style.pointerEvents = 'none';
                    } else {
                        seafloorBtn.style.display = 'block';
                        seafloorBtn.style.pointerEvents = 'auto';
                    }
                }
                if (fishBtn) {
                    fishBtn.style.display = 'inline-flex';
                    fishBtn.style.pointerEvents = 'auto';
                }
                if (tideBtn) {
                    const isInland = typeof isInlandFishingSpot === 'function' && isInlandFishingSpot(safe);
                    tideBtn.classList.remove('active');
                    tideBtn.textContent = 'タイドグラフ';
                    if (isInland) {
                        tideBtn.style.display = 'none';
                        tideBtn.style.opacity = '0';
                        tideBtn.style.pointerEvents = 'none';
                    } else {
                        tideBtn.style.display = 'block';
                        tideBtn.style.pointerEvents = 'auto';
                    }
                }
                if (postBtn) {
                    postBtn.style.display = 'block';
                    postBtn.style.pointerEvents = 'auto';
                    if (!isPostModeActive) {
                        postBtn.classList.remove('active');
                        postBtn.textContent = '投稿機能';
                    }
                }
            }
            requestAnimationFrame(() => {
                if (backBtn) backBtn.style.opacity = '1';
                if (tileBtn) tileBtn.style.opacity = '1';
                if (seafloorBtn && seafloorBtn.style.display !== 'none') seafloorBtn.style.opacity = '1';
                if (fishBtn && fishBtn.style.display !== 'none') fishBtn.style.opacity = '1';
                if (tideBtn && tideBtn.style.display !== 'none') tideBtn.style.opacity = '1';
                if (postBtn) postBtn.style.opacity = '1';
            });
            if (typeof window.fadeInUserAndTempPins === 'function') {
                window.fadeInUserAndTempPins(safe);
            }
            if (typeof loadNearbySpotTiles === 'function') {
                loadNearbySpotTiles(safe);
            }

            if (options && typeof options.onButtonsShown === 'function') {
                try { options.onButtonsShown(); } catch (e) {}
            }

            setTimeout(() => {
                window.goBackGuard = false;
                window.map.scrollWheelZoom.enable();
                window.map.doubleClickZoom.enable();
                window.map.touchZoom.enable();
            }, 100);
        }
    };

    if (hasOSM) {
        if (!window.gsiLayer) {
            window.gsiLayer = L.tileLayer(tileUrl, {
                attribution: '国土地理院',
                detectRetina: false,
                opacity: 0,
                zIndex: 100
            }).addTo(window.map);
        } else {
            if (window.gsiLayer._url !== tileUrl) {
                window.gsiLayer.setUrl(tileUrl);
            }
            window.gsiLayer.setOpacity(0);
            window.gsiLayer.setZIndex(100);
            if (!window.map.hasLayer(window.gsiLayer)) {
                window.gsiLayer.addTo(window.map);
            }
        }

        const fadeGen = (window._tileFadeGen = (window._tileFadeGen || 0) + 1);

        // ★ 修正：キャッシュ済みで load イベントが発火しない対策
        const doGsiFade = () => {
            if (window._tileFadeGen !== fadeGen) {
                isFadeEnded = true;
                checkAndUnlockGuard();
                return;
            }
            const gsiContainer = window.gsiLayer ? window.gsiLayer.getContainer() : null;
            const osmContainer = window.osmLayer ? window.osmLayer.getContainer() : null;

            if (gsiContainer) {
                gsiContainer.style.transition = 'opacity 2s ease';
                window.gsiLayer.setOpacity(1);

                if (osmContainer) {
                    osmContainer.style.transition = 'opacity 2s ease';
                    window.osmLayer.setOpacity(0);
                }
                setTimeout(() => {
                    if (window._tileFadeGen === fadeGen && window.osmLayer) {
                        window.osmLayer.setZIndex(1);
                    }
                    isFadeEnded = true;
                    checkAndUnlockGuard();
                }, 2000);
            } else {
                isFadeEnded = true;
                checkAndUnlockGuard();
            }
        };

        if (window.gsiLayer.isLoading && window.gsiLayer.isLoading()) {
            let isLoaded = false;
            window.gsiLayer.once('load', () => {
                if (isLoaded || window._tileFadeGen !== fadeGen) return;
                isLoaded = true;
                doGsiFade();
            });
            setTimeout(() => {
                if (!isLoaded && window._tileFadeGen === fadeGen) {
                    isLoaded = true;
                    doGsiFade();
                }
            }, 1000);
        } else {
            requestAnimationFrame(doGsiFade);
        }
    } else {
        if (!window.gsiLayer) {
            window.gsiLayer = L.tileLayer(tileUrl, {
                attribution: '国土地理院',
                detectRetina: false
            }).addTo(window.map);
        } else {
            // ★ spot_management の drawLocation で既に同じ tileUrl が設定済みの場合は再リクエストさせない
            if (window.gsiLayer._url !== tileUrl) {
                window.gsiLayer.setUrl(tileUrl);
            }
            if (!window.map.hasLayer(window.gsiLayer)) {
                window.gsiLayer.addTo(window.map);
            }
            window.gsiLayer.setZIndex(100);
            window.gsiLayer.setOpacity(1);
        }
    }

    window.map.setMaxBounds(null);
    window.map.options.maxBoundsViscosity = 0;
    window.map.dragging.disable();
    window.map.scrollWheelZoom.disable();
    window.map.doubleClickZoom.disable();
    window.map.touchZoom.disable();

    // ★ 遷移開始時は戻るボタン・両ボタン・ユーザーピンレイヤーを一旦透明・非活性で待機させておく（準備完了後に checkAndUnlockGuard で同時フェードイン）
    if (typeof window.clearUserAndTempPins === 'function') {
        window.clearUserAndTempPins();
    }
    const backBtnInit = document.getElementById('map-back-btn');
    if (backBtnInit) {
        backBtnInit.style.opacity = '0';
        backBtnInit.style.pointerEvents = 'none';
    }
    const tileWrap = document.getElementById('tile-btn-wrap');
    const tileBtn = document.getElementById('map-tile-btn');
    const seafloorBtnInit = typeof ensureSeafloorToggleBtn === 'function'
        ? ensureSeafloorToggleBtn()
        : document.getElementById('map-seafloor-btn');
    const fishBtnInit = typeof ensureFishToggleBtn === 'function'
        ? ensureFishToggleBtn()
        : document.getElementById('map-fish-btn');
    const tideBtnInit = typeof ensureTideToggleBtn === 'function'
        ? ensureTideToggleBtn()
        : document.getElementById('map-tide-btn');
    const postBtn = document.getElementById('map-post-btn');
    if (tileWrap && tileBtn) {
        tileBtn.style.opacity = '0';
        tileBtn.style.pointerEvents = 'none';
        if (seafloorBtnInit) {
            seafloorBtnInit.style.opacity = '0';
            seafloorBtnInit.style.pointerEvents = 'none';
            seafloorBtnInit.classList.remove('active', 'is-loading');
            seafloorBtnInit.textContent = '水深グラデ';
            seafloorBtnInit.setAttribute('aria-pressed', 'false');
        }
        if (fishBtnInit) {
            fishBtnInit.style.opacity = '0';
            fishBtnInit.style.pointerEvents = 'none';
        }
        if (tideBtnInit) {
            tideBtnInit.style.opacity = '0';
            tideBtnInit.style.pointerEvents = 'none';
            tideBtnInit.classList.remove('active');
            tideBtnInit.textContent = 'タイドグラフ';
        }
        if (postBtn) {
            postBtn.style.opacity = '0';
            postBtn.style.pointerEvents = 'none';
            postBtn.classList.remove('active');
            postBtn.textContent = '投稿機能';
        }
    }

    const el = document.getElementById("nearest-spot");
    if (el) el.textContent = '';

    if (safe?.individualId != null) {
        if (window.prefData) setIdealQuery('pref', window.prefData.notes);
        const parentArea = window.areaData.find(a => String(a.areaId + '_' + a.individualId) === String(safe.areaId));
        if (parentArea) setIdealQuery('area', parentArea.name);
        setIdealQuery('spot', safe.name);
        window.currentSpotId = safe.individualId;
    }
    if (typeof syncGuideSections === 'function') syncGuideSections();

    const finalizeZoomToSpot = () => {
        window.map.invalidateSize(false);
        if (window.phase2Group) window.phase2Group.clearLayers();
        if (window.phase1Group) window.phase1Group.clearLayers();
        showFishMarkers(safe.URL);
        if (typeof renderSpotWeatherV2 === 'function') {
            renderSpotWeatherV2(safe.whether);
        }

        window.map.setMaxZoom(18);
        updateSpotMaxBounds(safe);

        window.map.dragging.enable();
        // ★ 既に広域ドットが存在する場合のみ非表示化する（未生成時に showAllRegionSpots が暴発するのを防ぐ）
        if (window.regionSpotMarkers && window.regionSpotMarkers.length > 0 && typeof showPrefSpots === 'function') {
            showPrefSpots();
        }

        isMoveEnded = true;
        checkAndUnlockGuard();
    };

    const center = window.map.getCenter();
    const isSameLoc = center &&
        Math.abs(center.lat - Number(targetLat)) < 0.0001 &&
        Math.abs(center.lng - Number(targetLng)) < 0.0001 &&
        window.map.getZoom() === Number(targetZoom);

    if (isSameLoc) {
        finalizeZoomToSpot();
    } else {
        window.map.flyTo([targetLat, targetLng], targetZoom, { duration: 0.5 });
        window.map.once('moveend', finalizeZoomToSpot);
    }
}
window.zoomToSpot = zoomToSpot;

// ==========================================
// スポット詳細画面 共通ユーティリティ・天気・潮汐・アクセス・魚種描画
// （dataLoader.js / index.txt から引っ越し）
// ==========================================
function safeSpotWeatherIcon(code) {
    if (typeof toWeatherIcon === 'function') return toWeatherIcon(code);
    if (code >= 70) return "☔️";
    if (code >= 60) return "☂️";
    if (code >= 30) return "☁️";
    if (code >= 10) return "⛅";
    if (code === 1) return "🌤";
    if (code === 2) return "⛅";
    return "☀️";
}

function showFishPopup(spot) {
    const title = spot.name || '';
    const address = spot.address || spot.notes || '';

    // 1. Googleマップ ルート案内URL (スポット名と補足情報を使って確実にセット)
    const routeKeyword = `${title} ${address}`.trim();
    const routeUrl = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(routeKeyword)}`;

    // 2. Google検索URL
    const searchKeyword = `${title} ${address}`.trim();
    const googleSearchUrl = `https://www.google.com/search?q=${encodeURIComponent(searchKeyword)}`;

    // 3. ChatGPT質問URL (釣りスポット専用のプロンプトに最適化)
    const chatGptPrompt = `釣りスポット「${title}」${address ? `（${address}）` : ''}で釣れる魚種、駐車場やトイレの有無、釣り場の特徴などの詳細情報を教えて`;
    const chatGptUrl = `https://chatgpt.com/?q=${encodeURIComponent(chatGptPrompt)}`;

    // ショップと同じCSSクラス（.shop-popup系）を使い回してデザインを完全統一
    const popupHtml = `
        <div class="shop-popup">
            <div class="shop-popup-title">${title}</div>
            <div class="shop-popup-address">${address}</div>
            <div class="shop-popup-footer">
                <a class="shop-popup-btn" href="${routeUrl}" target="_blank" rel="noopener noreferrer">
                    ルート案内
                </a>
                <a class="shop-popup-btn" href="${googleSearchUrl}" target="_blank" rel="noopener noreferrer">
                    Google検索
                </a>
                <a class="shop-popup-btn btn-chatgpt" href="${chatGptUrl}" target="_blank" rel="noopener noreferrer">
                    ChatGPT
                </a>
            </div>
        </div>
    `;

    // 既存のポップアップを安全に解除して新しいものをバインド
    spot.marker
        ?.closePopup?.();

    spot.marker
        ?.unbindPopup?.();

    spot.marker
        ?.bindPopup(popupHtml)
        ?.openPopup();
}



function showFishMarkers(url) {
  if (!window.map) return;

  // 同一URLの魚マーカーがすでに地図上に表示済みなら再描画をスキップ
  if (
    url &&
    typeof url === 'string' &&
    window.fishLayer &&
    window.map.hasLayer(window.fishLayer) &&
    window.fishLayer._renderedUrl === url
  ) {
    return;
  }

  // 1. 古い魚のマーカーが残っていればマップから削除する
  if (window.fishLayer) {
    window.map.removeLayer(window.fishLayer);
    window.fishLayer = null;
  }

  // URLデータが存在しない、または空文字の場合は安全に終了する
  if (!url || typeof url !== 'string' || url.trim() === '') {
    return;
  }

  window.fishLayer = L.layerGroup();
  window.fishLayer._renderedUrl = url;
  const fishList = url.split(',');

  // 緯度・経度が空の不正なデータをフィルタリング
  const markers = fishList.map(item => {
    const parts = item.split('|');
    return {
      name: parts[0],
      lat: parseFloat(parts[1]),
      lng: parseFloat(parts[2])
    };
  }).filter(fish => !isNaN(fish.lat) && !isNaN(fish.lng));

  // =====================================
  // ★ テキストサイズの固定化
  // =====================================
  const el = window.map.getContainer();
  // 拡大用クラスを剥がし、常に最小サイズ（zoom-16相当）に固定する
  el.classList.remove('zoom-18', 'zoom-17');
  el.classList.add('zoom-16');

  // =====================================
  // ★ マーカーの生成と間引きロジック
  // =====================================
  for (let i = 0; i < markers.length; i++) {
    const fish = markers[i];
    const currentLatLng = L.latLng(fish.lat, fish.lng);

    /* 
    // ▼▼▼ 分岐テスト用にコメントアウト中 ▼▼▼
    let hasSameNameWithin3m = false;
    let hasDiffNameWithin5m = false;

    // 他のすべてのマーカーとの距離を比較
    for (let j = 0; j < markers.length; j++) {
      if (i === j) continue; // 自分自身はスキップ
      
      const otherFish = markers[j];
      const dist = currentLatLng.distanceTo([otherFish.lat, otherFish.lng]); // 距離(メートル)

      if (fish.name === otherFish.name && dist <= 3) {
        hasSameNameWithin3m = true;
      }
      if (fish.name !== otherFish.name && dist <= 5) {
        hasDiffNameWithin5m = true;
      }
    }

    // 条件判定: 3m以内に同名があり、かつ5m以内に別名がない場合
    // const isDot = hasSameNameWithin3m && !hasDiffNameWithin5m;
    // ▲▲▲ コメントアウトここまで ▲▲▲ 
    */

    // ★ 現在は強制的にテキスト表示とするため false に固定
    const isDot = false;

    let icon;
    if (isDot) {
      // 間引き用ドットマーカー
      icon = L.divIcon({
        className: 'pref-dot fish1', // ← 色を変えたい場合はクラス名を変更
        html: '',
        iconSize: [5, 5],
        iconAnchor: [2.5, 2.5]
      });
    } else {
      // 通常のテキスト表示
      icon = L.divIcon({
        className: 'fish-label',
        html: `<div class="fish-text">${fish.name}</div>`,
        iconSize: null
      });
    }

    // マーカーの生成（タップ不可にして軽量化）
    const marker = L.marker([fish.lat, fish.lng], { 
        icon, 
        interactive: false,
        keyboard: false
    });
    
    window.fishLayer.addLayer(marker);
  }

  // 最後にまとめてマップへ追加
  window.map.addLayer(window.fishLayer);
}

window.activeCol = null;

function createWeekItem(weekData) {
    if (typeof weekData === "string" && weekData !== "") {
        try {
            weekData = JSON.parse(weekData);
        } catch (e) {
            console.error("JSONパースエラー:", e);
            return;
        }
    }

    if (!weekData || (!weekData.hourly && !weekData.daily)) return;
    
    const weekEl = document.querySelector(".week");
    if (!weekEl) return;

    weekEl.style.display = "flex";

    const labelsContainer = document.getElementById("weekLabels");
    const tableContainer = document.getElementById("weekTable");

    if (!labelsContainer || !tableContainer) return;

    labelsContainer.innerHTML = "";
    tableContainer.innerHTML = "";

    const hourlyList = weekData?.hourly || [];
    const rawDaily = weekData?.daily || [];
    const tideList = window.tideWeek || [];

    const dailyList = rawDaily.map(d => {
        if (!d) return null;
        if (Array.isArray(d)) return d;
        if (typeof d === "string") {
            return d.split("|").map(v => Number(v));
        }
        return d;
    });

    const list = [
        ...hourlyList.map(v => ({ type: "hourly", data: v })),
        ...dailyList.map(v => ({ type: "daily", data: v }))
    ].filter(v => v && v.data);

    // =========================
    // Util: 値と単位の生成 (Hourlyと共通)
    // =========================
    const createValueWrap = (value, unit) => {
        if (value == null || value === "—") {
            const dash = document.createElement("div");
            dash.textContent = "—";
            return dash;
        }
        const wrap = document.createElement("div");
        wrap.className = "value-wrap";

        const num = document.createElement("div");
        num.className = "num";
        num.textContent = value; // 既に丸め・桁処理済みの値が入る

        const u = document.createElement("div");
        u.className = "unit";
        u.textContent = unit;

        wrap.appendChild(num);
        wrap.appendChild(u);
        return wrap;
    };

    // =========================
    // ラベルの生成
    // =========================
    const labels = ["", "", "", "気温", "水温", "波高"];
    for (const text of labels) {
        const div = document.createElement("div");
        div.className = "week-label";
        
        const span = document.createElement("span");
        span.className = "label-text";
        span.textContent = text;
        
        div.appendChild(span);
        labelsContainer.appendChild(div);
    }

    const today = new Date();
    const getDate = (i) => {
        const d = new Date(today);
        d.setDate(today.getDate() + i);
        return `${d.getMonth() + 1}/${d.getDate()}`;
    };

    for (let row = 0; row < 6; row++) {
        const tr = document.createElement("div");
        tr.className = "week-row";

        for (let col = 0; col < 7; col++) {
            const cell = document.createElement("div");
            cell.className = "week-cell";
            const item = list[col];

            if (window.activeCol === col) {
                cell.classList.add("active");
            }

            // =========================
            // row0: 日付
            // =========================
            if (row === 0) {
                cell.classList.add("text-center");
                cell.textContent = getDate(col);
            }

            // =========================
            // row1: 潮
            // =========================
            if (row === 1) {
                cell.classList.add("text-center");
                const tide = tideList?.[col]?.tide ?? tideList?.[col];
                cell.textContent = tide ?? "—";

                if (tide === "大潮") {
                    cell.style.color = "#ff4500";
                    cell.style.fontWeight = "bold";
                }
            }

            // =========================
            // row2: 天気
            // =========================
            if (row === 2) {
                cell.classList.add("text-center");
                if (!item) {
                    cell.textContent = "—";
                } else {
                    const data = item.data;
                    if (item.type === "hourly") {
                        const weatherList = data?.hourly2 ?? data?.weather ?? [];
                        const adjustCode = (code, pop) => {
                            const p = Number(pop);
                            if (code >= 60) {
                                if (p >= 80) return 70;
                                if (p >= 60) return 60;
                                return 60;
                            }
                            if (p >= 70) return 30;
                            if (p >= 50) return 10;
                            return code;
                        };

                        const map = {};
                        let maxCount = -1;
                        let tied = [];

                        for (const r of weatherList) {
                            const rawCode = Number(r?.[0]);
                            const pop = r?.[3];
                            if (!Number.isFinite(rawCode)) continue;
                            const adjusted = adjustCode(rawCode, pop);
                            map[adjusted] = (map[adjusted] || 0) + 1;
                        }

                        for (const k in map) {
                            const count = map[k];
                            const code = Number(k);
                            if (count > maxCount) {
                                maxCount = count;
                                tied = [code];
                            } else if (count === maxCount) {
                                tied.push(code);
                            }
                        }
                        const best = tied.length > 1 ? Math.round(tied.reduce((a, b) => a + b, 0) / tied.length) : tied[0];
                        cell.textContent = safeSpotWeatherIcon(best ?? 0);
                    } else {
                        cell.textContent = safeSpotWeatherIcon(data?.weather?.[0] ?? 0);
                    }
                }
            }

            // =========================
            // row3: 気温 (単位: °C)
            // =========================
            if (row === 3) {
                let val = "—";
                if (item) {
                    const data = item.data;
                    if (item.type === "hourly") {
                        let max = -Infinity;
                        const list = data?.hourly2 ?? data?.weather ?? [];
                        for (const r of list) {
                            const t = r?.[1];
                            if (typeof t === "number" && t > max) max = t;
                        }
                        if (max !== -Infinity) val = Math.round(max);
                    } else {
                        const temp = data?.weather?.[1];
                        if (temp != null) val = Math.round(temp);
                    }
                }
                cell.appendChild(createValueWrap(val, "°C"));
            }

            // =========================
            // row4: 水温 (単位: °C)
            // =========================
            if (row === 4) {
                let val = "—";
                if (item) {
                    const data = item.data;
                    if (item.type === "hourly") {
                        const water = data?.oneday?.avg;
                        if (water != null) val = Math.round(water);
                    } else {
                        const water = data?.dailyEx?.avg;
                        if (water != null) val = Math.round(water);
                    }
                }
                cell.appendChild(createValueWrap(val, "°C"));
            }

            // =========================
            // row5: 波高 (単位: m)
            // =========================
            if (row === 5) {
                let val = "—";
                if (item) {
                    const data = item.data;
                    if (item.type === "hourly") {
                        let max = -Infinity;
                        const list = data?.hourly2 ?? data?.weather ?? [];
                        for (const r of list) {
                            const wave = r?.[6];
                            if (typeof wave === "number" && wave > max) max = wave;
                        }
                        if (max !== -Infinity) val = max.toFixed(1);
                    } else {
                        const wave = data?.dailyEx?.wave;
                        if (wave != null) val = wave.toFixed(1);
                    }
                }
                cell.appendChild(createValueWrap(val, "m"));
            }

            // =========================
            // clickイベント
            // =========================
            cell.style.cursor = "pointer";
            cell.addEventListener("click", () => {
                const it = list[col];
                if (!it) return;

                const isSame = window.activeCol === col;
                if (isSame) {
                    resetWeatherUI();
                    return;
                }

                window.activeCol = col;
                createWeekItem(weekData);

                const data = it.data;
                const sun = data?.oneday || data?.dailyEx;

                if (it.type === "hourly" || it.type === "daily") {
                    createHourlyWeather(data, it.type);
                    if (data?.tide) createTideGraph(data.tide, sun);
                }
            });

            tr.appendChild(cell);
        }
        tableContainer.appendChild(tr);
    }

    if (window.activeCol == null && list.length > 0) {
        window.activeCol = 0;
        const data = list[0].data;
        const sun = data?.oneday || data?.dailyEx;

        createHourlyWeather(data, "hourly");
        if (data?.tide) createTideGraph(data.tide, sun);

        requestAnimationFrame(() => {
            const rows = tableContainer.querySelectorAll(".week-row");
            rows.forEach(row => {
                const cells = row.querySelectorAll("div");
                if (cells[0]) cells[0].classList.add("active");
            });
        });
    }
}

function resetWeatherUI() {

  const weatherRoot = document.querySelector(".weather");
  if (weatherRoot) {
    weatherRoot.innerHTML = "";
  }

  // ==============================
  // ★変更：canvasではなくwrapperを制御対象に統一
  // ==============================
  const wrapper = document.querySelector(".tide-wrapper");
  if (wrapper) {
    wrapper.style.display = "none";
  }

  // ==============================
  // ★変更：canvasは初期化のみ（非表示制御しない）
  // ==============================
  const canvas = document.getElementById("tideCanvas");
  if (canvas) {
    const ctx = canvas.getContext("2d");

    // 破棄ではなくクリアだけにする（再表示時の事故防止）
    const rect = canvas.getBoundingClientRect();
    ctx.clearRect(0, 0, rect.width, rect.height);
  }

  window.activeCol = null;
}

function removeWeekItem() {
  const weekEl = document.querySelector(".week");
  if (!weekEl) return;

  weekEl.style.display = "none";

  const labelsContainer = document.getElementById("weekLabels");
  const tableContainer = document.getElementById("weekTable");

  if (labelsContainer) labelsContainer.innerHTML = "";
  if (tableContainer) tableContainer.innerHTML = "";
}

function withUnit(value, unit, round = true) {
  if (value == null || isNaN(value)) return "—";
  const v = round ? Math.round(value) : value;
  return `${v}<span class="unit">${unit}</span>`;
}

function createHourlyWeather(hourlyData,type) {

  const root = document.querySelector(".weather");
  if (!root || !hourlyData) return;

  root.innerHTML = "";

  const list = Array.isArray(hourlyData.hourly2)
    ? hourlyData.hourly2
    : Array.isArray(hourlyData.weather)
      ? hourlyData.weather
      : null;

  if (!Array.isArray(list)) return;

  const hours = [0,2,4,6,8,10,12,14,16,18,20,22];
  
  if (type === "daily") {
      const root = document.querySelector(".weather");
      if (!root || !hourlyData) return;

      root.innerHTML = "";

      const timeRow = document.createElement("div");
      timeRow.className = "weather-row time-row";

      const hours = [0,2,4,6,8,10,12,14,16,18,20,22];

      for (let i = 0; i < 12; i++) {
        const cell = document.createElement("div");
        cell.className = "weather-cell";
        cell.textContent = `${hours[i]}`;
        timeRow.appendChild(cell);
      }

      const tableEl = document.createElement("div");
      tableEl.className = "weather-table";
      tableEl.appendChild(timeRow);

      root.appendChild(tableEl);

      return;
  }

  const step = Math.floor(list.length / 12) || 1;

  const sliced = [];
  for (let i = 0; i < 12; i++) {
    sliced.push(list[i * step] ?? null);
  }

  // =====================================================
  // ★ 追加：1日のうちに有効な「風向データ（r[5]）」が1つでも存在するか判定
  // =====================================================
  const hasWindDir = sliced.some(r => r && r[5] != null && !isNaN(r[5]));

  // =========================
  // util
  // =========================

  const normalizePop = (pop) => {
    if (pop == null || pop === "—") return pop;
    if (pop <= 1) return Math.round(pop * 100);
    return Math.round(pop);
  };

  const createValueWrap = (value, unit) => {
    if (value == null || value === "—") {
      const dash = document.createElement("div");
      dash.textContent = "—";
      return dash;
    }

    const wrap = document.createElement("div");
    wrap.className = "value-wrap";

    const num = document.createElement("div");
    num.className = "num";
    num.textContent = Math.round(value);

    const u = document.createElement("div");
    u.className = "unit";
    u.textContent = unit;

    wrap.appendChild(num);
    wrap.appendChild(u);

    return wrap;
  };

  const degToDir = (deg) => {
    if (deg == null || isNaN(deg)) return "—";
    const d = (deg % 360 + 360) % 360;
    const dirs = ["↑","↗","→","↘","↓","↙","←","↖"];
    return dirs[Math.round(d / 45) % 8];
  };

  const adjustWeatherCodeForPop = (code, pop) => {
    const p = normalizePop(pop);

    if (code >= 60) {
      if (p >= 80) return 70;
      if (p >= 60) return 60;
      return 60;
    }

    if (p >= 70) return 30;
    if (p >= 50) return 10;

    return code;
  };

  // =========================
  // ラベル
  // =========================

  // ★ 修正：風向データが存在しない場合は、最後の "WIND" ラベルを配列から取り除く
  const labels = ["","","","雨","","風"];
  if (hasWindDir) {
      labels.push("");
  }

  const labelsEl = document.createElement("div");
  labelsEl.className = "weather-labels";

  for (const text of labels) {
      const div = document.createElement("div");
      div.className = "weather-label";

      const span = document.createElement("span");
      span.className = "label-text";
      span.textContent = text;

      div.appendChild(span);
      labelsEl.appendChild(div);
  }

  // =========================
  // テーブル
  // =========================

  // labels.length に連動して、風向がない場合は自動的に1行減る
  const tableEl = document.createElement("div");
  tableEl.className = "weather-table";

  const rows = Array.from({ length: labels.length - 1 }, () => {
    const row = document.createElement("div");
    row.className = "weather-row";
    return row;
  });

  const timeRow = document.createElement("div");
  timeRow.className = "weather-row time-row";

  // =========================
  // データ埋め
  // =========================

  for (let i = 0; i < 12; i++) {

    const r = sliced[i];
    if (!r) continue;

    const code = r?.[0];
    const temp = r?.[1];
    const pop  = r?.[2];
    const rain = r?.[3];
    const wind = r?.[4];
    const dir  = r?.[5];

    // TIME
    const c0 = document.createElement("div");
    c0.className = "weather-cell";
    c0.textContent = `${hours[i]}`;
    timeRow.appendChild(c0);

    // 天気
    const c1 = document.createElement("div");
    c1.className = "weather-cell";
    c1.textContent = safeSpotWeatherIcon(adjustWeatherCodeForPop(code, pop));
    rows[0].appendChild(c1);

    // 気温
    const c2 = document.createElement("div");
    c2.className = "weather-cell";
    c2.appendChild(createValueWrap(temp, "°C"));
    rows[1].appendChild(c2);

    // 降水量
    const c3 = document.createElement("div");
    c3.className = "weather-cell";
    c3.appendChild(createValueWrap(rain, "mm"));
    rows[2].appendChild(c3);

    // 降水確率
    const c4 = document.createElement("div");
    c4.className = "weather-cell";
    c4.appendChild(createValueWrap(normalizePop(pop), "%"));
    rows[3].appendChild(c4);

    // 風速
    const c5 = document.createElement("div");
    c5.className = "weather-cell";
    c5.appendChild(createValueWrap(wind, "m/s"));
    rows[4].appendChild(c5);

    // ★ 修正：風向データが存在する場合のみ、セルを生成して6行目（rows[5]）に追加する
    if (hasWindDir) {
        const c6 = document.createElement("div");
        c6.className = "weather-cell wind-dir";
        c6.textContent = degToDir(dir);
        rows[5].appendChild(c6);
    }
  }

  tableEl.appendChild(timeRow);
  rows.forEach(r => tableEl.appendChild(r));

  root.appendChild(labelsEl);
  root.appendChild(tableEl);
}

function createTideGraph(data, sun) {

  const canvas = document.getElementById("tideCanvas");
  if (!canvas) return;

  const wrapper = document.querySelector(".tide-wrapper");
  
  // =====================================================
  // ★ 追加ガード：データが無い、または中身がすべて null の場合は非表示にして終了
  // =====================================================
  const hasValidData = data && Array.isArray(data) && data.some(v => v !== null && !isNaN(v));
  if (!hasValidData || data.length < 3) {
      if (wrapper) wrapper.style.display = "none";
      return;
  }

  const ctx = canvas.getContext("2d");

  // データが正常な場合のみ枠を表示する
  if (wrapper) wrapper.style.display = "block";

  const rect = canvas.getBoundingClientRect();
  const w = rect.width;
  const h = rect.height;
  if (!w || !h) return;

  const dpr = window.devicePixelRatio || 1;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  canvas.style.width = w + "px";
  canvas.style.height = h + "px";

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  // =====================================================
  // スケール
  // =====================================================
  const MIN_LEVEL = -30;
  const MAX_LEVEL = 170;

  const SCALE = 0.7;
  const range = (MAX_LEVEL - MIN_LEVEL) / SCALE;
  const mid = (MAX_LEVEL + MIN_LEVEL) / 2;

  const scaleY = v =>
    h / 2 + ((v - mid) / range) * (h * 0.7);

  const hoursPerStep = 24 / (data.length - 1);

  // =====================================================
  // 1. 本物の「満潮点」と「干潮点」を精密に抽出する
  // =====================================================
  const peaks = [];
  
  // 0時の状態を最初の点として登録
  peaks.push({ hour: 0, level: data[0] });

  // 前後2時間を見て、そこが「地域最高値（満潮）」か「地域最安値（干潮）」かを判定
  const windowSize = 2;
  for (let i = 1; i < data.length - 1; i++) {
    const curr = data[i];
    let isMax = true;
    let isMin = true;

    for (let g = -windowSize; g <= windowSize; g++) {
      const idx = i + g;
      if (idx >= 0 && idx < data.length && idx !== i) {
        if (data[idx] > curr) isMax = false;
        if (data[idx] < curr) isMin = false;
      }
    }

    if (isMax || isMin) {
      // 隣り合う重複を平滑化するため、同じ値が並んでいたらその中央を採用
      let left = i;
      while (left > 0 && data[left - 1] === curr) left--;
      let right = i;
      while (right < data.length - 1 && data[right + 1] === curr) right++;
      const centerIdx = Math.floor((left + right) / 2);

      // すでに同じ時間が登録されていなければ追加
      const hour = centerIdx * hoursPerStep;
      if (!peaks.some(p => p.hour === hour)) {
        peaks.push({ hour: hour, level: data[centerIdx] });
      }
    }
  }

  // 24時の状態を最後の点として登録
  const lastHour = 24;
  if (!peaks.some(p => p.hour === lastHour)) {
    peaks.push({ hour: lastHour, level: data[data.length - 1] });
  }

  // 時間順にソート
  peaks.sort((a, b) => a.hour - b.hour);

  // 描画用の座標(x, y)に変換
  const pts = peaks.map(p => ({
    x: (p.hour / 24) * w,
    y: scaleY(Math.max(MIN_LEVEL, Math.min(MAX_LEVEL, p.level)))
  }));

  // =====================================================
  // 2. 極値ベースの完全平滑化ベジェ曲線 (Hermiteベース)
  // =====================================================
  const buildStrokePath = () => {
    const path = new Path2D();
    
    path.moveTo(pts[0].x, pts[0].y);

    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];

      // この区間の横幅
      const dx = p1.x - p0.x;

      const cp1x = p0.x + dx / 3;
      const cp1y = p0.y; // 傾き0

      const cp2x = p1.x - dx / 3;
      const cp2y = p1.y; // 傾き0

      path.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, p1.x, p1.y);
    }

    return path;
  };

  const strokePath = buildStrokePath();

  // =====================================================
  // 塗りパス
  // =====================================================
  const fillPath = new Path2D(strokePath);
  fillPath.lineTo(w, h);
  fillPath.lineTo(0, h);
  fillPath.closePath();

  // =====================================================
  // 昼夜（マズメ対応グラデーション・日の入り30分前倒し）
  // =====================================================
  const safeSun = (sun && typeof sun.sunrise === 'number' && typeof sun.sunset === 'number')
    ? sun
    : { sunrise: 360, sunset: 1080 };
  const baseStepX = w / 24; 
  const sunriseX = (safeSun.sunrise / 1440) * w + baseStepX;

  const adjustedSunset = Math.max(safeSun.sunrise, safeSun.sunset - 30); 
  const sunsetX  = (adjustedSunset / 1440) * w + baseStepX;

  const twilightWidth = (60 / 1440) * w; 

  const skyGrad = ctx.createLinearGradient(0, 0, w, 0);

  const nightColor = "rgba(0,0,0,0.5)";          
  const dayColor   = "rgba(255,220,150,0.08)";    

  skyGrad.addColorStop(0, nightColor);
  
  const sunriseStart = Math.max(0, (sunriseX - twilightWidth / 2) / w);
  const sunriseEnd   = Math.min(1, (sunriseX + twilightWidth / 2) / w);
  skyGrad.addColorStop(sunriseStart, nightColor);
  skyGrad.addColorStop(sunriseEnd, dayColor);

  const sunsetStart = Math.max(0, (sunsetX - twilightWidth / 2) / w);
  const sunsetEnd   = Math.min(1, (sunsetX + twilightWidth / 2) / w);
  skyGrad.addColorStop(sunsetStart, dayColor);
  skyGrad.addColorStop(sunsetEnd, nightColor);

  skyGrad.addColorStop(1, nightColor);

  ctx.save();
  ctx.fillStyle = skyGrad;
  ctx.fill(fillPath);
  ctx.restore();

  // =====================================================
  // フェード付き線
  // =====================================================
  const fadeCell = 2;
  const fade = (baseStepX * fadeCell) / w;

  const grad = ctx.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, "rgba(25,25,112,0)");
  grad.addColorStop(fade, "rgba(25,25,112,1)");
  grad.addColorStop(1 - fade, "rgba(25,25,112,1)");
  grad.addColorStop(1, "rgba(25,25,112,0)");

  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.lineWidth = 2.5;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.stroke(strokePath);

  ctx.strokeStyle = grad;
  ctx.lineWidth = 1.2;
  ctx.stroke(strokePath);
}

// ==========================================
// ★ 地図外展開：週間天気・2時間毎天気 v2（白背景 × #191970 サイトテーマ統一版）
// ※ 旧 createWeekItem / createHourlyWeather / createTideGraph は互換のため残置
// ==========================================
window._currentSpotWeatherV2Data = null;

function getSpotWaterTagsList(spot) {
    if (!spot) return [];
    if (typeof window.getSpotTagsList === 'function') {
        return window.getSpotTagsList(spot);
    }
    if (Array.isArray(spot.tags)) {
        return [...new Set(spot.tags.map(t => String(t || '').trim()).filter(Boolean))];
    }
    return [];
}

function isInlandFishingSpot(spot) {
    if (!spot) return false;
    const tags = getSpotWaterTagsList(spot);
    const hasSea = tags.includes('海水');
    const hasBrackish = tags.includes('汽水');
    const hasFresh = tags.includes('淡水');

    // tagsに水質区分があれば最優先で判定（海水・汽水は潮汐あり＝非内陸、淡水のみ内陸扱い）
    if (hasSea || hasBrackish) return false;
    if (hasFresh) return true;

    // 水質タグ未設定スポット向けの後方互換フォールバック
    const rawId = String(spot.individualId || spot.id || '').trim();
    if (rawId.startsWith('L')) return true;
    const w = spot.whether;
    if (w && Array.isArray(w.hourly) && w.hourly.length > 0) {
        const firstDay = w.hourly[0];
        if (firstDay && typeof firstDay === 'object' && !firstDay.oneday) {
            return true;
        }
    }
    return false;
}
window.isInlandFishingSpot = isInlandFishingSpot;

// 水深グラデーション対応判定：tagsで「海水」のみ対応（「汽水」「淡水」は非対応）
function isSeafloorSupportedSpot(spot) {
    if (!spot) return false;
    const tags = getSpotWaterTagsList(spot);
    const hasSea = tags.includes('海水');
    const hasBrackish = tags.includes('汽水');
    const hasFresh = tags.includes('淡水');

    if (hasSea || hasBrackish || hasFresh) {
        return hasSea && !hasBrackish && !hasFresh;
    }
    return !isInlandFishingSpot(spot);
}
window.isSeafloorSupportedSpot = isSeafloorSupportedSpot;

function renderSpotWeatherV2(weekData) {
    if (typeof weekData === "string" && weekData !== "") {
        try {
            weekData = JSON.parse(weekData);
        } catch (e) {
            console.error("JSONパースエラー:", e);
            return;
        }
    }

    const panel = document.getElementById("spot-weather-panel");
    const hourlyContainer = document.getElementById("spot-hourly-v2");
    const weekContainer = document.getElementById("spot-week-v2");
    if (!panel || !hourlyContainer || !weekContainer) return;

    if (!weekData || (!weekData.hourly && !weekData.daily)) {
        panel.style.display = "none";
        return;
    }

    window._currentSpotWeatherV2Data = weekData;
    panel.style.display = "block";

    const hourlyList = weekData?.hourly || [];
    const rawDaily = weekData?.daily || [];
    const tideList = window.tideWeek || [];

    const dailyList = rawDaily.map(d => {
        if (!d) return null;
        if (Array.isArray(d)) return d;
        if (typeof d === "string") return d.split("|").map(v => Number(v));
        return d;
    });

    const list = [
        ...hourlyList.map(v => ({ type: "hourly", data: v })),
        ...dailyList.map(v => ({ type: "daily", data: v }))
    ].filter(v => v && v.data);

    if (list.length === 0) {
        panel.style.display = "none";
        return;
    }

    const maxCols = Math.min(7, list.length);
    if (window.activeCol == null || window.activeCol < 0 || window.activeCol >= maxCols) {
        window.activeCol = 0;
    }

    const hasMarine = list.slice(0, maxCols).some(it =>
        it && (it.data?.oneday?.avg != null || it.data?.dailyEx?.avg != null)
    );

    const today = new Date();
    const wdays = ["日", "月", "火", "水", "木", "金", "土"];
    const getDateInfo = (i) => {
        const d = new Date(today);
        d.setDate(today.getDate() + i);
        return {
            md: `${d.getMonth() + 1}/${d.getDate()}`,
            wday: wdays[d.getDay()]
        };
    };

    const labels = ["日付", "潮", "天気", "気温"];
    if (hasMarine) {
        labels.push("水温", "波高");
    }

    const labelsEl = document.createElement("div");
    labelsEl.className = "sw2-week-labels";
    for (const text of labels) {
        const div = document.createElement("div");
        div.className = "sw2-week-label";
        div.textContent = text;
        labelsEl.appendChild(div);
    }

    const tableEl = document.createElement("div");
    tableEl.className = "sw2-week-table";

    const rowCount = labels.length;
    for (let row = 0; row < rowCount; row++) {
        const tr = document.createElement("div");
        tr.className = "sw2-week-row";
        tr.style.gridTemplateColumns = `repeat(${maxCols}, minmax(0, 1fr))`;

        for (let col = 0; col < maxCols; col++) {
            const cell = document.createElement("div");
            cell.className = "sw2-week-cell";
            cell.dataset.col = String(col);
            const item = list[col];

            if (window.activeCol === col) {
                cell.classList.add("is-active");
            }

            if (row === 0) {
                const di = getDateInfo(col);
                cell.classList.add("is-date");
                cell.textContent = di.md;
            } else if (row === 1) {
                cell.classList.add("is-tide");
                const tide = tideList?.[col]?.tide ?? tideList?.[col];
                cell.textContent = tide ?? "—";
                if (tide === "大潮") {
                    cell.classList.add("is-big-tide");
                }
            } else if (row === 2) {
                cell.classList.add("is-icon");
                if (!item) {
                    cell.textContent = "—";
                } else if (item.type === "hourly") {
                    const weatherList = item.data?.hourly2 ?? item.data?.weather ?? [];
                    const adjustCode = (code, pop) => {
                        const p = Number(pop);
                        if (code >= 60) {
                            if (p >= 80) return 70;
                            if (p >= 60) return 60;
                            return 60;
                        }
                        if (p >= 70) return 30;
                        if (p >= 50) return 10;
                        return code;
                    };
                    const map = {};
                    let maxCount = -1;
                    let tied = [];
                    for (const r of weatherList) {
                        const rawCode = Number(r?.[0]);
                        const pop = r?.[2];
                        if (!Number.isFinite(rawCode)) continue;
                        const adjusted = adjustCode(rawCode, pop);
                        map[adjusted] = (map[adjusted] || 0) + 1;
                    }
                    for (const k in map) {
                        const count = map[k];
                        const code = Number(k);
                        if (count > maxCount) {
                            maxCount = count;
                            tied = [code];
                        } else if (count === maxCount) {
                            tied.push(code);
                        }
                    }
                    const best = tied.length > 1
                        ? Math.round(tied.reduce((a, b) => a + b, 0) / tied.length)
                        : tied[0];
                    cell.textContent = safeSpotWeatherIcon(best ?? 0);
                } else {
                    cell.textContent = safeSpotWeatherIcon(item.data?.weather?.[0] ?? 0);
                }
            } else if (row === 3) {
                let val = "—";
                if (item) {
                    if (item.type === "hourly") {
                        let max = -Infinity;
                        const wList = item.data?.hourly2 ?? item.data?.weather ?? [];
                        for (const r of wList) {
                            const t = r?.[1];
                            if (typeof t === "number" && t > max) max = t;
                        }
                        if (max !== -Infinity) val = `${Math.round(max)}°`;
                    } else {
                        const temp = item.data?.weather?.[1];
                        if (temp != null) val = `${Math.round(temp)}°`;
                    }
                }
                cell.textContent = val;
            } else if (row === 4) {
                let val = "—";
                if (item) {
                    const water = item.type === "hourly"
                        ? item.data?.oneday?.avg
                        : item.data?.dailyEx?.avg;
                    if (water != null) val = `${Math.round(water)}°`;
                }
                cell.textContent = val;
            } else if (row === 5) {
                let val = "—";
                if (item) {
                    if (item.type === "hourly") {
                        let max = -Infinity;
                        const wList = item.data?.hourly2 ?? item.data?.weather ?? [];
                        for (const r of wList) {
                            const wave = r?.[6];
                            if (typeof wave === "number" && wave > max) max = wave;
                        }
                        if (max !== -Infinity) val = `${max.toFixed(1)}m`;
                    } else {
                        const wave = item.data?.dailyEx?.wave;
                        if (wave != null) val = `${Number(wave).toFixed(1)}m`;
                    }
                }
                cell.textContent = val;
            }

            cell.addEventListener("click", () => {
                const it = list[col];
                if (!it) return;

                window.activeCol = col;
                renderSpotWeatherV2(weekData);

                // タイドグラフがONの場合は選択日の波形へ逆再生→展開モーフィング連動
                if (window._tideGraphEnabled && window._tideOverlayState?.isOpen) {
                    const st = window._tideOverlayState;
                    if (st.spot && Array.isArray(st.tideDays) && st.tideDays[col]) {
                        openTideGraphOverlay(st.spot, st.tideDays, col, { morphFrom: "reverse" });
                    }
                }
            });

            tr.appendChild(cell);
        }
        tableEl.appendChild(tr);
    }

    weekContainer.innerHTML = "";
    weekContainer.appendChild(labelsEl);
    weekContainer.appendChild(tableEl);

    const activeItem = list[window.activeCol] || list[0];
    if (activeItem) {
        renderSpotHourlyV2(activeItem.data, activeItem.type, window.activeCol);
    }
}

function collapseSpotHourlyV2(root) {
    if (!root) return;
    root.classList.remove("is-open");
    root.classList.add("is-collapsed");
}

function renderSpotHourlyV2(hourlyData, type, dayIndex = 0) {
    const root = document.getElementById("spot-hourly-v2");
    if (!root || !hourlyData) return;

    // 4日目〜7日目（daily枠）は日付・気温・水温・波高が下表と全て重複するため上枠を完全に閉じる
    if (type === "daily") {
        collapseSpotHourlyV2(root);
        return;
    }

    const list = Array.isArray(hourlyData.hourly2)
        ? hourlyData.hourly2
        : Array.isArray(hourlyData.weather)
            ? hourlyData.weather
            : null;

    if (!Array.isArray(list) || list.length === 0) {
        collapseSpotHourlyV2(root);
        return;
    }

    const hours = [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22];
    const step = Math.floor(list.length / 12) || 1;
    const sliced = [];
    for (let i = 0; i < 12; i++) {
        sliced.push(list[i * step] ?? null);
    }

    const hasWindDir = sliced.some(r => r && r[5] != null && !isNaN(r[5]));

    const normalizePop = (pop) => {
        if (pop == null || pop === "—") return 0;
        if (pop <= 1 && pop > 0) return Math.round(pop * 100);
        return Math.round(pop);
    };

    const degToDir = (deg) => {
        if (deg == null || isNaN(deg)) return "—";
        const degNorm = (deg % 360 + 360) % 360;
        const dirs = ["↑", "↗", "→", "↘", "↓", "↙", "←", "↖"];
        return dirs[Math.round(degNorm / 45) % 8];
    };

    const adjustWeatherCodeForPop = (code, pop) => {
        const p = normalizePop(pop);
        if (code >= 60) {
            if (p >= 80) return 70;
            if (p >= 60) return 60;
            return 60;
        }
        if (p >= 70) return 30;
        if (p >= 50) return 10;
        return code;
    };

    const labels = ["時", "天気", "気温", "雨量", "降水", "風速"];
    if (hasWindDir) labels.push("風向");

    const labelsEl = document.createElement("div");
    labelsEl.className = "sw2-hourly-labels";
    labels.forEach((txt, idx) => {
        const div = document.createElement("div");
        div.className = idx === 0 ? "sw2-hourly-label is-head" : "sw2-hourly-label";
        div.textContent = txt;
        labelsEl.appendChild(div);
    });

    const tableEl = document.createElement("div");
    tableEl.className = "sw2-hourly-table";

    const timeRow = document.createElement("div");
    timeRow.className = "sw2-hourly-row is-time";

    const rowCount = labels.length - 1;
    const rows = Array.from({ length: rowCount }, () => {
        const rEl = document.createElement("div");
        rEl.className = "sw2-hourly-row";
        return rEl;
    });

    for (let i = 0; i < 12; i++) {
        const r = sliced[i];

        const c0 = document.createElement("div");
        c0.className = "sw2-hourly-cell is-time";
        c0.textContent = `${hours[i]}`;
        timeRow.appendChild(c0);

        if (!r) continue;

        const code = r?.[0] ?? 0;
        const temp = r?.[1];
        const pop  = normalizePop(r?.[2]);
        const rain = r?.[3];
        const wind = r?.[4];
        const dir  = r?.[5];

        // 天気
        const c1 = document.createElement("div");
        c1.className = "sw2-hourly-cell is-icon";
        c1.textContent = safeSpotWeatherIcon(adjustWeatherCodeForPop(code, pop));
        rows[0].appendChild(c1);

        // 気温
        const c2 = document.createElement("div");
        c2.className = "sw2-hourly-cell";
        c2.textContent = temp != null ? `${Math.round(temp)}°` : "—";
        rows[1].appendChild(c2);

        // 降水量
        const c3 = document.createElement("div");
        c3.className = "sw2-hourly-cell";
        const rainVal = rain != null ? Math.round(rain) : 0;
        c3.textContent = `${rainVal}mm`;
        if (rainVal > 0) c3.classList.add("is-rain-hit");
        rows[2].appendChild(c3);

        // 降水確率
        const c4 = document.createElement("div");
        c4.className = "sw2-hourly-cell";
        c4.textContent = `${pop}%`;
        if (pop >= 50) c4.classList.add("is-rain-hit");
        rows[3].appendChild(c4);

        // 風速
        const c5 = document.createElement("div");
        c5.className = "sw2-hourly-cell";
        const windVal = wind != null ? Math.round(wind) : 0;
        c5.textContent = `${windVal}m`;
        if (windVal >= 7) c5.classList.add("is-strong-wind");
        rows[4].appendChild(c5);

        // 風向（沿岸のみ）
        if (hasWindDir) {
            const c6 = document.createElement("div");
            c6.className = "sw2-hourly-cell is-wind-dir";
            c6.textContent = degToDir(dir);
            rows[5].appendChild(c6);
        }
    }

    tableEl.appendChild(timeRow);
    rows.forEach(r => tableEl.appendChild(r));

    const gridWrap = document.createElement("div");
    gridWrap.className = "sw2-hourly-grid-wrap";
    gridWrap.appendChild(labelsEl);
    gridWrap.appendChild(tableEl);

    const wasCollapsed = !root.classList.contains("is-open");
    root.innerHTML = "";
    root.appendChild(gridWrap);

    if (wasCollapsed) {
        // 閉じた状態からニュッと滑らかに伸びて開くアニメーション
        root.classList.add("is-collapsed");
        root.classList.remove("is-open");
        void root.offsetHeight;
        requestAnimationFrame(() => {
            root.classList.remove("is-collapsed");
            root.classList.add("is-open");
        });
    } else {
        root.classList.remove("is-collapsed");
        root.classList.add("is-open");
    }
}

function clearSpotWeatherV2() {
    const panel = document.getElementById("spot-weather-panel");
    if (panel) panel.style.display = "none";

    const hourlyContainer = document.getElementById("spot-hourly-v2");
    if (hourlyContainer) {
        hourlyContainer.classList.remove("is-open");
        hourlyContainer.classList.add("is-collapsed");
        hourlyContainer.innerHTML = "";
    }

    const weekContainer = document.getElementById("spot-week-v2");
    if (weekContainer) weekContainer.innerHTML = "";

    window._currentSpotWeatherV2Data = null;
    window.activeCol = null;
}

window.syncWeekTableActiveCol = function(colIdx) {
    if (!window._currentSpotWeatherV2Data) return;
    window.activeCol = colIdx;
    renderSpotWeatherV2(window._currentSpotWeatherV2Data);
};

// ============================================================================
// ★ タイドグラフ v2（パターンB：地図全体オーバーレイ・逆再生モーフィング・四角領域スワイプ＆単タップ閉じ）
// ============================================================================

function decode1DPolyline(encoded) {
  if (!encoded || typeof encoded !== 'string') return [];
  const values = [];
  let index = 0;
  let curr = 0;

  while (index < encoded.length) {
    let result = 0;
    let shift = 0;
    let byte;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);

    const diff = (result & 1) ? ~(result >> 1) : (result >> 1);
    curr += diff;
    values.push(curr);
  }
  return values;
}

window.prefTideV2Cache = window.prefTideV2Cache || {};
window.prefTideV2Promises = window.prefTideV2Promises || {};

function loadPrefTideV2(prefCode = window.currentPref) {
  if (!prefCode) return Promise.resolve(null);
  const cleanPref = String(prefCode).trim().toUpperCase();
  const regionCode = window.currentRegion || 'KANTO';
  const cacheKey = `${regionCode}_${cleanPref}`;

  if (window.prefTideV2Cache[cacheKey]) {
    return Promise.resolve(window.prefTideV2Cache[cacheKey]);
  }
  if (window.prefTideV2Promises[cacheKey]) {
    return window.prefTideV2Promises[cacheKey];
  }

  const url = `/data/${cleanPref}_tide_v2.json`;

  window.prefTideV2Promises[cacheKey] = fetch(url)
    .then(res => {
      if (!res.ok) throw new Error('Tide v2 JSON fetch failed: ' + res.status);
      return res.json();
    })
    .then(data => {
      if (!data || !data.spots || typeof data.spots !== 'object') {
        throw new Error('Invalid Tide v2 JSON format: ' + url);
      }
      const diffDays = (typeof calcWeatherDateDiffDays === 'function')
        ? calcWeatherDateDiffDays(data.date)
        : 0;

      if (diffDays > 0) {
        for (const spotName of Object.keys(data.spots)) {
          if (Array.isArray(data.spots[spotName])) {
            data.spots[spotName] = data.spots[spotName].slice(diffDays);
          }
        }
        if (typeof getTodayYmdJST === 'function') {
          data.date = getTodayYmdJST();
        }
      }

      window.prefTideV2Cache[cacheKey] = data;
      return data;
    })
    .catch(err => {
      delete window.prefTideV2Promises[cacheKey];
      console.warn('潮汐v2 JSON取得エラー:', cleanPref, err);
      return null;
    });

  return window.prefTideV2Promises[cacheKey];
}

async function getSpotTideDaysV2(spotName, prefCode = window.currentPref) {
  if (!spotName || !prefCode) return null;
  const tideJson = await loadPrefTideV2(prefCode);
  if (!tideJson || !tideJson.spots) return null;

  const encodedList = tideJson.spots[spotName];
  if (!Array.isArray(encodedList) || encodedList.length === 0) return null;

  return encodedList.map(enc => decode1DPolyline(enc));
}

function buildDayTideSeriesWithNextZero(tideDays, dayIndex) {
  if (!Array.isArray(tideDays) || !Array.isArray(tideDays[dayIndex])) {
    return { series: [], maxHour: 0, has24h: false };
  }

  const base24 = tideDays[dayIndex].slice(0, 24).map(Number);
  const nextDay = tideDays[dayIndex + 1];

  if (
    base24.length === 24 &&
    Array.isArray(nextDay) &&
    nextDay.length > 0 &&
    typeof nextDay[0] === 'number' &&
    Number.isFinite(nextDay[0])
  ) {
    base24.push(Number(nextDay[0]));
    return { series: base24, maxHour: 24, has24h: true };
  }

  return {
    series: base24,
    maxHour: Math.max(0, base24.length - 1),
    has24h: false
  };
}

window._tideGraphEnabled = false;
window._tideGraphDayIndex = 0;

function updateTideToggleBtnLabel(dayIndex = null) {
  const tideBtn = document.getElementById('map-tide-btn');
  if (!tideBtn) return;

  if (!window._tideGraphEnabled || dayIndex == null) {
    tideBtn.textContent = 'タイドグラフ';
    return;
  }

  const d = new Date();
  d.setDate(d.getDate() + Number(dayIndex));
  const dd = String(d.getDate()).padStart(2, '0');
  const tideRaw = window.tideWeek && window.tideWeek[dayIndex];
  const tideName = (tideRaw && typeof tideRaw === 'object') ? (tideRaw.tide || '') : (tideRaw || '');
  tideBtn.textContent = `${dd}日${tideName}`;
}

window._seafloorOverlayEnabled = false;
window._seafloorOverlayScriptPromise = null;
window._seafloorToggleGen = 0;

function loadSeafloorOverlayModule() {
  if (window.SeafloorOverlay && typeof window.SeafloorOverlay.show === 'function') {
    return Promise.resolve();
  }
  if (window._seafloorOverlayScriptPromise) {
    return window._seafloorOverlayScriptPromise;
  }
  window._seafloorOverlayScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/js/seafloorOverlay.js';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = (err) => {
      window._seafloorOverlayScriptPromise = null;
      reject(err);
    };
    document.head.appendChild(script);
  });
  return window._seafloorOverlayScriptPromise;
}

function ensureSeafloorToggleBtn() {
  const tileWrap = document.getElementById('tile-btn-wrap');
  const tileBtn = document.getElementById('map-tile-btn');
  if (!tileWrap || !tileBtn) return null;

  let btn = document.getElementById('map-seafloor-btn');
  if (!btn) {
    btn = document.createElement('button');
    btn.id = 'map-seafloor-btn';
    btn.type = 'button';
    btn.className = 'map-tool-btn map-seafloor-btn';
    btn.setAttribute('aria-label', '水深グラデーション表示切替');
    btn.setAttribute('aria-pressed', 'false');
    btn.textContent = '水深グラデ';
    btn.style.display = 'none';
    btn.style.opacity = '0';
    btn.style.transition = 'opacity 0.4s ease';
    tileBtn.insertAdjacentElement('afterend', btn);
  }

  if (!btn.dataset.seafloorListenerAdded) {
    btn.dataset.seafloorListenerAdded = 'true';
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleSeafloorMode();
    });
  }
  return btn;
}

async function toggleSeafloorMode(forceState) {
  const spot = getCurrentActiveSpotObj();
  const btn = ensureSeafloorToggleBtn();

  if (spot && typeof isSeafloorSupportedSpot === 'function' && !isSeafloorSupportedSpot(spot)) {
    window._seafloorOverlayEnabled = false;
    window._seafloorToggleGen++;
    if (btn) {
      btn.classList.remove('active', 'is-loading');
      btn.textContent = '水深グラデ';
      btn.setAttribute('aria-pressed', 'false');
      btn.style.display = 'none';
      btn.style.opacity = '0';
      btn.style.pointerEvents = 'none';
    }
    if (window.SeafloorOverlay && typeof window.SeafloorOverlay.hide === 'function') {
      window.SeafloorOverlay.hide();
    }
    return false;
  }

  const nextState = (typeof forceState === 'boolean')
    ? forceState
    : !window._seafloorOverlayEnabled;

  window._seafloorOverlayEnabled = nextState;
  const gen = ++window._seafloorToggleGen;

  if (!nextState) {
    if (btn) {
      btn.classList.remove('active', 'is-loading');
      btn.textContent = '水深グラデ';
      btn.setAttribute('aria-pressed', 'false');
    }
    if (window.SeafloorOverlay && typeof window.SeafloorOverlay.hide === 'function') {
      window.SeafloorOverlay.hide();
    }
    return false;
  }

  if (!window.map || !spot) {
    window._seafloorOverlayEnabled = false;
    if (btn) {
      btn.classList.remove('active', 'is-loading');
      btn.textContent = '水深グラデ';
      btn.setAttribute('aria-pressed', 'false');
    }
    return false;
  }

  if (btn) {
    btn.classList.add('active', 'is-loading');
    btn.textContent = '読込中...';
    btn.setAttribute('aria-pressed', 'true');
  }

  try {
    await loadSeafloorOverlayModule();
    if (gen !== window._seafloorToggleGen || !window._seafloorOverlayEnabled) return false;

    const prefCode = spot._prefCode || (spot.areaId ? String(spot.areaId).split('_')[0] : '') || window.currentPref;
    const regionCode = window.currentRegion || 'KANTO';
    const ok = window.SeafloorOverlay && typeof window.SeafloorOverlay.show === 'function'
      ? await window.SeafloorOverlay.show(window.map, { prefCode, regionCode, spot })
      : false;

    if (gen !== window._seafloorToggleGen || !window._seafloorOverlayEnabled) {
      if (window.SeafloorOverlay && typeof window.SeafloorOverlay.hide === 'function') {
        window.SeafloorOverlay.hide();
      }
      return false;
    }

    if (!ok) {
      window._seafloorOverlayEnabled = false;
      if (btn) {
        btn.classList.remove('active', 'is-loading');
        btn.textContent = '水深グラデ';
        btn.setAttribute('aria-pressed', 'false');
      }
      return false;
    }

    if (btn) {
      btn.classList.remove('is-loading');
      btn.classList.add('active');
      btn.textContent = '水深グラデ';
      btn.setAttribute('aria-pressed', 'true');
    }
    return true;
  } catch (err) {
    console.warn('水深グラデーション表示スキップ:', err);
    if (gen === window._seafloorToggleGen) {
      window._seafloorOverlayEnabled = false;
      if (btn) {
        btn.classList.remove('active', 'is-loading');
        btn.textContent = '水深グラデ';
        btn.setAttribute('aria-pressed', 'false');
      }
    }
    return false;
  }
}

window._fishMarkersVisible = true;

function updateFishToggleBtnUI(isVisible) {
  const fishBtn = document.getElementById('map-fish-btn');
  if (!fishBtn) return;
  const labelEl = fishBtn.querySelector('.map-tool-label');
  if (labelEl) {
    labelEl.textContent = isVisible ? 'ON' : 'OFF';
  } else {
    fishBtn.textContent = isVisible ? 'ON' : 'OFF';
  }
  fishBtn.classList.toggle('is-off', !isVisible);
  fishBtn.setAttribute('aria-pressed', isVisible ? 'true' : 'false');
}

function ensureFishToggleBtn() {
  const tileWrap = document.getElementById('tile-btn-wrap');
  const tileBtn = document.getElementById('map-tile-btn');
  if (!tileWrap || !tileBtn) return null;

  let fishBtn = document.getElementById('map-fish-btn');
  if (!fishBtn) {
    fishBtn = document.createElement('button');
    fishBtn.id = 'map-fish-btn';
    fishBtn.type = 'button';
    fishBtn.className = 'map-tool-btn map-fish-btn';
    fishBtn.setAttribute('aria-label', 'フィッシュマーカー表示切替');
    fishBtn.setAttribute('aria-pressed', window._fishMarkersVisible !== false ? 'true' : 'false');
    fishBtn.innerHTML = '<span class="map-tool-icon" aria-hidden="true"></span><span class="map-tool-label">ON</span>';
    fishBtn.style.display = 'none';
    fishBtn.style.opacity = '0';
    fishBtn.style.transition = 'opacity 0.4s ease';
    const seafloorBtn = document.getElementById('map-seafloor-btn');
    (seafloorBtn || tileBtn).insertAdjacentElement('afterend', fishBtn);
  }

  if (!fishBtn.dataset.fishToggleListenerAdded) {
    fishBtn.dataset.fishToggleListenerAdded = 'true';
    fishBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleFishMarkersVisible();
    });
  }

  updateFishToggleBtnUI(window._fishMarkersVisible !== false);
  return fishBtn;
}

function toggleFishMarkersVisible(forceState) {
  const nextVisible = (typeof forceState === 'boolean')
    ? forceState
    : (window._fishMarkersVisible === false);

  window._fishMarkersVisible = nextVisible;

  const mapEl = document.getElementById('lf-map');
  if (mapEl) {
    mapEl.classList.toggle('is-fish-hidden', !nextVisible);
  }

  if (!nextVisible && window.map && window._activeTempPinPopup) {
    window.map.closePopup(window._activeTempPinPopup);
    window._activeTempPinPopup = null;
  }

  updateFishToggleBtnUI(nextVisible);
  return nextVisible;
}

function ensureTideToggleBtn() {
  const tileWrap = document.getElementById('tile-btn-wrap');
  const tileBtn = document.getElementById('map-tile-btn');
  if (!tileWrap || !tileBtn) return null;

  let tideBtn = document.getElementById('map-tide-btn');
  if (!tideBtn) {
    tideBtn = document.createElement('button');
    tideBtn.id = 'map-tide-btn';
    tideBtn.type = 'button';
    tideBtn.className = 'map-tool-btn map-tide-btn';
    tideBtn.setAttribute('aria-label', 'タイドグラフ表示切替');
    tideBtn.textContent = 'タイドグラフ';
    tideBtn.style.display = 'none';
    tideBtn.style.opacity = '0';
    tideBtn.style.transition = 'opacity 0.4s ease';
    const fishBtn = document.getElementById('map-fish-btn');
    (fishBtn || tileBtn).insertAdjacentElement('afterend', tideBtn);
  }

  if (!tideBtn.dataset.tideListenerAdded) {
    tideBtn.dataset.tideListenerAdded = 'true';
    tideBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleTideGraphMode();
    });
  }
  return tideBtn;
}

async function toggleTideGraphMode(forceState) {
  const spot = getCurrentActiveSpotObj();

  // 内陸スポット（IDがL始まり等）ではタイドグラフボタンを非表示にし、グラフも開かない
  if (spot && isInlandFishingSpot(spot)) {
    window._tideGraphEnabled = false;
    const tideBtn = ensureTideToggleBtn();
    if (tideBtn) {
      tideBtn.classList.remove('active');
      tideBtn.textContent = 'タイドグラフ';
      tideBtn.style.display = 'none';
      tideBtn.style.opacity = '0';
    }
    closeTideGraphOverlay();
    return;
  }

  const nextState = (typeof forceState === 'boolean')
    ? forceState
    : !window._tideGraphEnabled;

  window._tideGraphEnabled = nextState;
  const tideBtn = ensureTideToggleBtn();

  if (!nextState) {
    if (tideBtn) {
      tideBtn.classList.remove('active');
      tideBtn.textContent = 'タイドグラフ';
    }
    closeTideGraphOverlay();
    return;
  }

  if (tideBtn) tideBtn.classList.add('active');

  if (!spot) {
    window._tideGraphEnabled = false;
    if (tideBtn) {
      tideBtn.classList.remove('active');
      tideBtn.textContent = 'タイドグラフ';
    }
    return;
  }

  const tideDays = await getSpotTideDaysV2(spot.name, spot._prefCode || window.currentPref);
  if (!tideDays || tideDays.length === 0) {
    window._tideGraphEnabled = false;
    if (tideBtn) {
      tideBtn.classList.remove('active');
      tideBtn.textContent = 'タイドグラフ';
    }
    return;
  }

  const initialIdx = (window.activeCol != null && window.activeCol >= 0)
    ? window.activeCol
    : (window._tideGraphDayIndex || 0);
  const dayIdx = Math.min(initialIdx, tideDays.length - 1);
  openTideGraphOverlay(spot, tideDays, dayIdx, { morphFrom: 'flat' });
}

// ============================================================================
// ★ 天気直下：タイドグラフ（潮見表）表示ショートカットボタン制御
//    ・対象：zoom あり ＆ 非内陸（海水・汽水）スポットのみ表示
//    ・タイミング：renderAccessInfo（最速処理組）で即時表示し、クローラーにも確実に認識させる
//    ・挙動：地図最上部へスムーズスクロールで戻り、タイドグラフを強制ONで展開
// ============================================================================
const SPOT_TIDE_CTA_LABEL = '↑ タイドグラフ（潮見表）を見る';
window._tideCtaOpenGen = window._tideCtaOpenGen || 0;
window._tideCtaScrollRafId = null;

function shouldShowSpotTideCta(spot) {
  if (!spot) return false;
  const hasSpotZoom = !!(spot.zoom != null && String(spot.zoom).trim() !== '');
  if (!hasSpotZoom) return false;
  if (typeof isInlandFishingSpot === 'function' && isInlandFishingSpot(spot)) return false;
  return true;
}

function cancelPendingTideCtaOpen() {
  window._tideCtaOpenGen = (window._tideCtaOpenGen || 0) + 1;
  if (window._tideCtaScrollRafId) {
    cancelAnimationFrame(window._tideCtaScrollRafId);
    window._tideCtaScrollRafId = null;
  }
}

function hideSpotTideCtaButton() {
  cancelPendingTideCtaOpen();
  const wrap = document.getElementById('spot-tide-cta-wrap');
  const btn = document.getElementById('spot-tide-cta-btn');
  if (wrap) wrap.style.display = 'none';
  if (btn) btn.textContent = '';
}

function ensureSpotTideCtaDom() {
  let wrap = document.getElementById('spot-tide-cta-wrap');
  let btn = document.getElementById('spot-tide-cta-btn');

  if (!wrap) {
    const weatherPanel = document.getElementById('spot-weather-panel');
    const accessBox = document.getElementById('accessInfoBox');
    const parent = (weatherPanel && weatherPanel.parentNode) || (accessBox && accessBox.parentNode);
    if (!parent) return { wrap: null, btn: null };

    wrap = document.createElement('div');
    wrap.id = 'spot-tide-cta-wrap';
    wrap.className = 'spot-tide-cta-wrap';
    wrap.style.display = 'none';

    btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'spot-tide-cta-btn';
    btn.className = 'spot-nav-card-btn spot-tide-cta-btn';
    btn.setAttribute('aria-label', '地図へ戻ってタイドグラフ（潮見表）を表示');
    wrap.appendChild(btn);

    if (weatherPanel && weatherPanel.parentNode) {
      weatherPanel.insertAdjacentElement('afterend', wrap);
    } else if (accessBox && accessBox.parentNode) {
      accessBox.parentNode.insertBefore(wrap, accessBox);
    }
  } else if (!btn) {
    btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'spot-tide-cta-btn';
    btn.className = 'spot-nav-card-btn spot-tide-cta-btn';
    btn.setAttribute('aria-label', '地図へ戻ってタイドグラフ（潮見表）を表示');
    wrap.appendChild(btn);
  }

  if (btn && !btn.dataset.tideCtaListenerAdded) {
    btn.dataset.tideCtaListenerAdded = 'true';
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openTideGraphFromCta();
    });
  }

  return { wrap, btn };
}

function syncSpotTideCtaButton(spot) {
  const { wrap, btn } = ensureSpotTideCtaDom();
  if (!wrap || !btn) return;

  if (!shouldShowSpotTideCta(spot)) {
    wrap.style.display = 'none';
    btn.textContent = '';
    return;
  }

  if (btn.textContent !== SPOT_TIDE_CTA_LABEL) {
    btn.textContent = SPOT_TIDE_CTA_LABEL;
  }
  wrap.style.display = 'block';
}

function waitScrollTopForTideCta(openGen, maxWaitMs = 420) {
  const startY = window.scrollY || window.pageYOffset || 0;
  if (startY <= 8) return Promise.resolve();

  try {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (e) {
    window.scrollTo(0, 0);
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const startedAt = performance.now();
    const minWaitMs = Math.min(280, Math.max(160, Math.round(startY * 0.35)));

    const tick = (now) => {
      if (window._tideCtaOpenGen !== openGen) {
        window._tideCtaScrollRafId = null;
        resolve();
        return;
      }
      const elapsed = now - startedAt;
      const curY = window.scrollY || window.pageYOffset || 0;
      if ((curY <= 6 && elapsed >= 120) || elapsed >= maxWaitMs || (curY <= 2 && elapsed >= minWaitMs)) {
        window._tideCtaScrollRafId = null;
        resolve();
        return;
      }
      window._tideCtaScrollRafId = requestAnimationFrame(tick);
    };

    window._tideCtaScrollRafId = requestAnimationFrame(tick);
  });
}

async function openTideGraphFromCta() {
  const spot = getCurrentActiveSpotObj();
  if (!shouldShowSpotTideCta(spot)) {
    hideSpotTideCtaButton();
    return false;
  }

  cancelPendingTideCtaOpen();
  const openGen = window._tideCtaOpenGen;

  // スクロールと並列で潮汐データを先行取得
  const tideDaysPromise = getSpotTideDaysV2(spot.name, spot._prefCode || window.currentPref);

  await waitScrollTopForTideCta(openGen, 420);
  if (window._tideCtaOpenGen !== openGen) return false;
  if (typeof window.isSpotScreen === 'function' && !window.isSpotScreen()) return false;

  const latestSpot = getCurrentActiveSpotObj();
  if (!latestSpot || String(latestSpot.individualId) !== String(spot.individualId) || !shouldShowSpotTideCta(latestSpot)) {
    return false;
  }

  const tideDays = await tideDaysPromise;
  if (window._tideCtaOpenGen !== openGen) return false;
  if (!tideDays || tideDays.length === 0) return false;

  const initialIdx = (window.activeCol != null && window.activeCol >= 0)
    ? window.activeCol
    : (window._tideGraphDayIndex || 0);
  const dayIdx = Math.min(initialIdx, tideDays.length - 1);

  const st = window._tideOverlayState;
  const alreadyOpen = !!(window._tideGraphEnabled && st && st.isOpen);

  window._tideGraphEnabled = true;
  const tideBtn = ensureTideToggleBtn();
  if (tideBtn) {
    tideBtn.classList.add('active');
  }

  if (alreadyOpen && st.dayIndex === dayIdx && st.spot && String(st.spot.individualId) === String(latestSpot.individualId)) {
    updateTideToggleBtnLabel(dayIdx);
    return true;
  }

  openTideGraphOverlay(latestSpot, tideDays, dayIdx, {
    morphFrom: alreadyOpen ? 'reverse' : 'flat'
  });
  return true;
}

function getCurrentActiveSpotObj() {
  if (!window.currentSpotId || !Array.isArray(window.spotData)) return null;
  const parts = String(window.currentSpotId).split('_');
  const spotKey = parts[parts.length - 1];
  return (window.currentAreaId
    ? window.spotData.find(s => String(s.areaId) === String(window.currentAreaId) && String(s.individualId) === String(spotKey))
    : null)
    || window.spotData.find(s => String(s.individualId) === String(spotKey))
    || null;
}

function extractTidePeaksV2(series) {
  if (!Array.isArray(series) || series.length < 4) return [];

  const maxHour = series.length - 1;
  const peaks = [];

  for (let i = 1; i < series.length - 1; i++) {
    const prev = series[i - 1];
    const curr = series[i];
    const next = series[i + 1];

    const isHigh = (curr >= prev && curr > next) || (curr > prev && curr >= next);
    const isLow  = (curr <= prev && curr < next) || (curr < prev && curr <= next);

    if (!isHigh && !isLow) continue;

    const denom = 2 * (prev - 2 * curr + next);
    let delta = 0;
    if (denom !== 0) {
      delta = (prev - next) / denom;
      delta = Math.max(-0.5, Math.min(0.5, delta));
    }

    const exactHour = Math.max(0, Math.min(maxHour, i + delta));
    const exactLevel = Math.round(curr - 0.25 * (prev - next) * delta);

    const last = peaks[peaks.length - 1];
    if (last && Math.abs(exactHour - last.hourFloat) < 2.0) {
      if ((isHigh && exactLevel > last.level) || (isLow && exactLevel < last.level)) {
        peaks[peaks.length - 1] = {
          type: isHigh ? 'high' : 'low',
          hourFloat: exactHour,
          timeStr: formatFloatHourToHHMM(exactHour),
          level: exactLevel
        };
      }
      continue;
    }

    peaks.push({
      type: isHigh ? 'high' : 'low',
      hourFloat: exactHour,
      timeStr: formatFloatHourToHHMM(exactHour),
      level: exactLevel
    });
  }

  return peaks;
}

function formatFloatHourToHHMM(hourFloat) {
  const totalMin = Math.max(0, Math.min(1440, Math.round(hourFloat * 60)));
  if (totalMin === 1440) return '24:00';
  const hh = String(Math.floor(totalMin / 60)).padStart(2, '0');
  const mm = String(totalMin % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

window._tideOverlayState = {
  isOpen: false,
  spot: null,
  tideDays: null,
  dayIndex: 0,
  maxHour: 24,
  currentYSlots: null,
  morphRafId: null,
  selectedHourFloat: null,
  samplePoints: [],
  peaks: [],
  isScrubbingLine: false,
  lastScrubEndTime: 0,
  mouseScrubCleanup: null,
  outsideTouchHandler: null
};

function ensureTideOverlayContainer() {
  const mapEl = document.getElementById('lf-map');
  if (!mapEl) return null;

  let overlay = document.getElementById('tide-overlay-v2');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'tide-overlay-v2';
    overlay.className = 'tide-overlay-v2';
    mapEl.appendChild(overlay);
  }
  return overlay;
}

function openTideGraphOverlay(spot, tideDays, dayIndex = 0, options = {}) {
  const overlay = ensureTideOverlayContainer();
  if (!overlay || !Array.isArray(tideDays) || !tideDays[dayIndex]) return;

  const safeIdx = Math.max(0, Math.min(tideDays.length - 1, dayIndex));
  window._tideGraphDayIndex = safeIdx;

  const { series, maxHour, has24h } = buildDayTideSeriesWithNextZero(tideDays, safeIdx);
  if (series.length < 2) return;

  const sun = resolveSunTimesForDay(spot, safeIdx);
  const dateInfo = getDateLabelForDayIndex(safeIdx);

  window._tideOverlayState.isOpen = true;
  window._tideOverlayState.spot = spot;
  window._tideOverlayState.tideDays = tideDays;
  window._tideOverlayState.dayIndex = safeIdx;
  window._tideOverlayState.maxHour = maxHour;

  // ON中の「タイドグラフ」ボタンに日付＋潮回り（dd日中潮）を表示
  updateTideToggleBtnLabel(safeIdx);

  renderTideSvgWithMorph(overlay, {
    spotName: spot.name,
    series,
    maxHour,
    has24h,
    sun,
    dayIndex: safeIdx,
    totalDays: tideDays.length,
    dateLabel: dateInfo.label,
    tideName: dateInfo.tideName,
    morphFrom: options.morphFrom || 'reverse'
  });

  bindTideOutsideCloseListener();
}

function closeTideGraphOverlay() {
  if (typeof cancelPendingTideCtaOpen === 'function') cancelPendingTideCtaOpen();
  if (window._tideOverlayState.morphRafId) {
    cancelAnimationFrame(window._tideOverlayState.morphRafId);
    window._tideOverlayState.morphRafId = null;
  }
  if (typeof window._tideOverlayState.mouseScrubCleanup === 'function') {
    window._tideOverlayState.mouseScrubCleanup();
    window._tideOverlayState.mouseScrubCleanup = null;
  }
  const overlay = document.getElementById('tide-overlay-v2');
  if (overlay) {
    overlay.classList.remove('is-visible');
    overlay.innerHTML = '';
    overlay.style.display = 'none';
  }
  window._tideOverlayState.isOpen = false;
  window._tideOverlayState.currentYSlots = null;
  window._tideOverlayState.selectedHourFloat = null;
  window._tideOverlayState.samplePoints = [];
  window._tideOverlayState.isScrubbingLine = false;
  updateTideToggleBtnLabel(null);
  unbindTideOutsideCloseListener();
}

function resolveSunTimesForDay(spot, dayIndex) {
  const w = spot && spot.whether;
  if (!w) return { sunrise: 360, sunset: 1080 };

  if (dayIndex < 3 && Array.isArray(w.hourly) && w.hourly[dayIndex]?.oneday) {
    const od = w.hourly[dayIndex].oneday;
    if (typeof od.sunrise === 'number' && typeof od.sunset === 'number') {
      return { sunrise: od.sunrise, sunset: od.sunset };
    }
  }
  const dIdx = dayIndex - 3;
  if (dIdx >= 0 && Array.isArray(w.daily) && w.daily[dIdx]?.dailyEx) {
    const ex = w.daily[dIdx].dailyEx;
    if (typeof ex.sunrise === 'number' && typeof ex.sunset === 'number') {
      return { sunrise: ex.sunrise, sunset: ex.sunset };
    }
  }
  return { sunrise: 360, sunset: 1080 };
}

function getDateLabelForDayIndex(dayIndex) {
  const d = new Date();
  d.setDate(d.getDate() + dayIndex);
  const wdays = ['日', '月', '火', '水', '木', '金', '土'];
  const label = `${d.getMonth() + 1}/${d.getDate()}(${wdays[d.getDay()]})`;
  const tideRaw = window.tideWeek && window.tideWeek[dayIndex];
  const tideName = (tideRaw && typeof tideRaw === 'object') ? (tideRaw.tide || '') : (tideRaw || '');
  return { label, tideName };
}

function renderTideSvgWithMorph(overlay, cfg) {
  overlay.style.display = 'block';
  const rect = overlay.getBoundingClientRect();
  const W = rect.width || window.innerWidth;
  const H = rect.height || Math.round(window.innerHeight * 0.8);

  const padL = 14;
  const padR = 14;
  const plotW = W - padL - padR;

  const topY = Math.round(H * 0.34);
  const bottomY = Math.round(H * 0.84);
  const plotH = bottomY - topY;
  const midY = topY + plotH * 0.55;

  // 基本レンジは -40cm〜230cm 固定（関東の現実的な潮位に対して余裕を確保し、大潮と小潮の差を明確に表示）
  // 範囲に迫る／超えるデータがある場合のみ、そのスポットの8日分共通スケールを余裕付きで自動拡張
  let MIN_CM = -40;
  let MAX_CM = 230;
  const allDaysForScale = Array.isArray(window._tideOverlayState.tideDays)
    ? window._tideOverlayState.tideDays
    : [cfg.series];
  let scaleMin = Infinity;
  let scaleMax = -Infinity;
  for (let d = 0; d < allDaysForScale.length; d++) {
    const dayArr = allDaysForScale[d];
    if (!Array.isArray(dayArr)) continue;
    for (let i = 0; i < dayArr.length; i++) {
      const v = Number(dayArr[i]);
      if (!Number.isFinite(v)) continue;
      if (v < scaleMin) scaleMin = v;
      if (v > scaleMax) scaleMax = v;
    }
  }
  if (Number.isFinite(scaleMin) && scaleMin < MIN_CM + 5) {
    MIN_CM = Math.floor((scaleMin - 15) / 10) * 10;
  }
  if (Number.isFinite(scaleMax) && scaleMax > MAX_CM - 5) {
    MAX_CM = Math.ceil((scaleMax + 15) / 10) * 10;
  }

  const valToY = (cm) => {
    const clamped = Math.max(MIN_CM, Math.min(MAX_CM, cm));
    const ratio = (clamped - MIN_CM) / (MAX_CM - MIN_CM);
    return bottomY - ratio * plotH;
  };
  const hourToX = (h) => padL + (h / 24) * plotW;

  const targetYSlots = new Array(25);
  for (let h = 0; h <= 24; h++) {
    const srcIdx = Math.min(h, cfg.series.length - 1);
    targetYSlots[h] = valToY(cfg.series[srcIdx]);
  }

  const flatYSlots = new Array(25).fill(midY);
  const hasPrevWave = Array.isArray(window._tideOverlayState.currentYSlots) &&
    window._tideOverlayState.currentYSlots.length === 25;

  const useReverseFirst = (cfg.morphFrom === 'reverse' && hasPrevWave);
  const startYSlots = useReverseFirst
    ? window._tideOverlayState.currentYSlots.slice()
    : (cfg.morphFrom === 'prev' && hasPrevWave
        ? window._tideOverlayState.currentYSlots.slice()
        : (cfg.morphFrom === 'flat' ? flatYSlots.slice() : targetYSlots.slice()));

  const srPct = Math.max(0, Math.min(100, (cfg.sun.sunrise / 1440) * 100));
  const ssPct = Math.max(srPct + 5, Math.min(100, (cfg.sun.sunset / 1440) * 100));
  const dawnStart = Math.max(0, srPct - 3.5);
  const dawnEnd   = Math.min(100, srPct + 3.5);
  const duskStart = Math.max(0, ssPct - 4.0);
  const duskEnd   = Math.min(100, ssPct + 3.0);

  const peaks = extractTidePeaksV2(cfg.series);
  window._tideOverlayState.peaks = peaks;

  let svgEl = document.getElementById('tideV2Svg');
  if (!svgEl) {
    overlay.innerHTML = `
      <svg id="tideV2Svg" class="tide-v2-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
        <defs>
          <linearGradient id="tideLineSunGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="#191970" />
            <stop id="tideStopDawnStart" offset="${dawnStart.toFixed(1)}%" stop-color="#191970" />
            <stop id="tideStopSunrise"   offset="${srPct.toFixed(1)}%" stop-color="#ff8c00" />
            <stop id="tideStopDawnEnd"   offset="${dawnEnd.toFixed(1)}%" stop-color="#0969da" />
            <stop id="tideStopDuskStart" offset="${duskStart.toFixed(1)}%" stop-color="#0969da" />
            <stop id="tideStopSunset"    offset="${ssPct.toFixed(1)}%" stop-color="#ff5722" />
            <stop id="tideStopDuskEnd"   offset="${duskEnd.toFixed(1)}%" stop-color="#191970" />
            <stop offset="100%" stop-color="#191970" />
          </linearGradient>

          <linearGradient id="tideAreaFillGrad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="rgba(9, 105, 218, 0.22)" />
            <stop offset="100%" stop-color="rgba(25, 25, 112, 0.02)" />
          </linearGradient>

          <filter id="tideLineShadow" x="-10%" y="-10%" width="120%" height="120%">
            <feDropShadow dx="0" dy="2" stdDeviation="2.5" flood-color="rgba(0,0,0,0.45)" />
          </filter>
        </defs>

        <!-- 四角いグラフ描画エリア全体（横スワイプ日付切替＆単タップ閉じ受付用） -->
        <rect id="tideV2SwipeBox" x="${padL}" y="${topY - 24}" width="${plotW}" height="${plotH + 48}"
              fill="transparent" class="tide-v2-swipe-box" />

        <line id="tideV2SunriseLine" y1="${topY}" y2="${bottomY}" class="tide-v2-sun-line is-sunrise" />
        <line id="tideV2SunsetLine"  y1="${topY}" y2="${bottomY}" class="tide-v2-sun-line is-sunset" />

        <path id="tideV2AreaPath" fill="url(#tideAreaFillGrad)" class="tide-v2-area-path" />
        <path id="tideV2LineHalo" fill="none" stroke="rgba(255,255,255,0.85)"
              stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" />
        <path id="tideV2LinePath" fill="none" stroke="url(#tideLineSunGrad)"
              stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"
              filter="url(#tideLineShadow)" />
        <path id="tideV2HitPath" fill="none" stroke="transparent"
              stroke-width="36" stroke-linecap="round" class="tide-v2-hit-path" />

        <line id="tideV2CursorLine" x1="0" y1="${topY}" x2="0" y2="${bottomY}"
              class="tide-v2-cursor-line" style="display:none;" />
        <circle id="tideV2CursorDot" cx="0" cy="0" r="6"
                class="tide-v2-cursor-dot" style="display:none;" />

        <g id="tideV2PeaksGroup" class="tide-v2-peaks-group"></g>
      </svg>

      <div id="tideV2Tooltip" class="tide-v2-tooltip" style="display:none;"></div>
    `;

    bindTideInteractiveEvents(overlay, padL, plotW, topY, bottomY);
  }

  const updateStop = (id, pct) => {
    const el = document.getElementById(id);
    if (el) el.setAttribute('offset', `${pct.toFixed(1)}%`);
  };
  updateStop('tideStopDawnStart', dawnStart);
  updateStop('tideStopSunrise',   srPct);
  updateStop('tideStopDawnEnd',   dawnEnd);
  updateStop('tideStopDuskStart', duskStart);
  updateStop('tideStopSunset',    ssPct);
  updateStop('tideStopDuskEnd',   duskEnd);

  const srLine = document.getElementById('tideV2SunriseLine');
  const ssLine = document.getElementById('tideV2SunsetLine');
  if (srLine) {
    const xSr = hourToX(cfg.sun.sunrise / 60).toFixed(1);
    srLine.setAttribute('x1', xSr);
    srLine.setAttribute('x2', xSr);
  }
  if (ssLine) {
    const xSs = hourToX(cfg.sun.sunset / 60).toFixed(1);
    ssLine.setAttribute('x1', xSs);
    ssLine.setAttribute('x2', xSs);
  }

  requestAnimationFrame(() => {
    overlay.classList.add('is-visible');
  });

  if (window._tideOverlayState.morphRafId) {
    cancelAnimationFrame(window._tideOverlayState.morphRafId);
    window._tideOverlayState.morphRafId = null;
  }

  const linePathEl = document.getElementById('tideV2LinePath');
  const haloPathEl = document.getElementById('tideV2LineHalo');
  const areaPathEl = document.getElementById('tideV2AreaPath');
  const hitPathEl  = document.getElementById('tideV2HitPath');
  const peaksGroup = document.getElementById('tideV2PeaksGroup');

  const applyYSlotsToPaths = (ySlots) => {
    window._tideOverlayState.currentYSlots = ySlots;
    const pts = [];
    for (let h = 0; h <= cfg.maxHour; h++) {
      pts.push({ x: hourToX(h), y: ySlots[h] });
    }
    const dLine = buildSmoothSvgPath(pts);
    const lastPt = pts[pts.length - 1];
    const firstPt = pts[0];
    const dArea = `${dLine} L ${lastPt.x.toFixed(1)} ${bottomY} L ${firstPt.x.toFixed(1)} ${bottomY} Z`;

    if (linePathEl) linePathEl.setAttribute('d', dLine);
    if (haloPathEl) haloPathEl.setAttribute('d', dLine);
    if (areaPathEl) areaPathEl.setAttribute('d', dArea);
    if (hitPathEl)  hitPathEl.setAttribute('d', dLine);
  };

  if (peaksGroup) {
    peaksGroup.style.opacity = '0';
    peaksGroup.style.transition = 'none';
  }

  // 2段階モーフィング（逆再生：前日の波形 → 水平直線へ収束 → 翌日の波形へ立ち上がり）
  const flattenMs = useReverseFirst ? 220 : 0;
  const riseMs    = useReverseFirst ? 380 : (cfg.morphFrom === 'flat' ? 560 : 440);
  const totalMs   = flattenMs + riseMs;
  const startTime = performance.now();

  const easeInQuad = (t) => t * t;
  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);

  const stepMorph = (now) => {
    const elapsed = now - startTime;

    if (useReverseFirst && elapsed < flattenMs) {
      const p1 = easeInQuad(Math.min(1, elapsed / flattenMs));
      const interpY = new Array(25);
      for (let h = 0; h <= 24; h++) {
        interpY[h] = startYSlots[h] + (flatYSlots[h] - startYSlots[h]) * p1;
      }
      applyYSlotsToPaths(interpY);
      window._tideOverlayState.morphRafId = requestAnimationFrame(stepMorph);
      return;
    }

    const fromSlots = useReverseFirst ? flatYSlots : startYSlots;
    const rawT = Math.min(1, (elapsed - flattenMs) / riseMs);
    const eased = easeOutCubic(rawT);

    const interpY = new Array(25);
    for (let h = 0; h <= 24; h++) {
      interpY[h] = fromSlots[h] + (targetYSlots[h] - fromSlots[h]) * eased;
    }
    applyYSlotsToPaths(interpY);

    if (elapsed < totalMs) {
      window._tideOverlayState.morphRafId = requestAnimationFrame(stepMorph);
    } else {
      window._tideOverlayState.morphRafId = null;
      applyYSlotsToPaths(targetYSlots);

      buildCurveSamplePoints(cfg.series, hourToX, valToY, cfg.maxHour, cfg.dayIndex);
      renderPeakMarkers(peaks, hourToX, valToY, W);
      if (peaksGroup) {
        requestAnimationFrame(() => {
          peaksGroup.style.transition = 'opacity 0.25s ease';
          peaksGroup.style.opacity = '1';
        });
      }

      if (window._tideOverlayState.selectedHourFloat != null) {
        updateTooltipAtHour(overlay, window._tideOverlayState.selectedHourFloat);
      }
    }
  };

  window._tideOverlayState.morphRafId = requestAnimationFrame(stepMorph);
}

function buildSmoothSvgPath(pts) {
  if (!pts || pts.length === 0) return '';
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i === 0 ? 0 : i - 1];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2 < pts.length ? i + 2 : i + 1];

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;

    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

function buildCurveSamplePoints(series, hourToX, valToY, maxHour = 24, dayIndex = 0) {
  const samples = [];
  if (!Array.isArray(series) || series.length === 0) {
    window._tideOverlayState.samplePoints = samples;
    return;
  }

  // 0時の前ブロック差分用に、前日23時の実データがあれば参照する
  const tideDays = window._tideOverlayState.tideDays;
  const prevDayLast = (
    dayIndex > 0 &&
    Array.isArray(tideDays) &&
    Array.isArray(tideDays[dayIndex - 1]) &&
    typeof tideDays[dayIndex - 1][23] === 'number' &&
    Number.isFinite(tideDays[dayIndex - 1][23])
  ) ? Number(tideDays[dayIndex - 1][23]) : null;

  const limit = Math.min(maxHour, series.length - 1);
  for (let h = 0; h <= limit; h++) {
    const level = Math.round(Number(series[h]));
    const prevLevel = h > 0 ? Math.round(Number(series[h - 1])) : prevDayLast;
    const diffFromPrev = (prevLevel != null && Number.isFinite(prevLevel))
      ? (level - prevLevel)
      : null;

    samples.push({
      x: hourToX(h),
      y: valToY(level),
      hourFloat: h,
      timeStr: `${String(h).padStart(2, '0')}:00`,
      level,
      diffFromPrev
    });
  }
  window._tideOverlayState.samplePoints = samples;
}

function renderPeakMarkers(peaks, hourToX, valToY, svgWidth) {
  const group = document.getElementById('tideV2PeaksGroup');
  if (!group) return;
  group.innerHTML = '';

  peaks.forEach(pk => {
    const cx = hourToX(pk.hourFloat);
    const cy = valToY(pk.level);
    const isHigh = pk.type === 'high';
    const labelY = isHigh ? cy - 12 : cy + 20;
    const anchor = cx < 46 ? 'start' : (cx > svgWidth - 46 ? 'end' : 'middle');

    const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    g.setAttribute('class', `tide-v2-peak-item ${isHigh ? 'is-high' : 'is-low'}`);

    g.innerHTML = `
      <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4"
              fill="#ffffff" stroke="${isHigh ? '#e60033' : '#0969da'}" stroke-width="2" />
      <text x="${cx.toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="${anchor}"
            class="tide-v2-peak-text">
        ${isHigh ? '満' : '干'} ${pk.timeStr} (${pk.level}cm)
      </text>
    `;
    group.appendChild(g);
  });
}

function renderTooltipFromSample(overlay, nearest) {
  const rect = overlay.getBoundingClientRect();
  const cursorLine = document.getElementById('tideV2CursorLine');
  const cursorDot  = document.getElementById('tideV2CursorDot');
  const tooltip    = document.getElementById('tideV2Tooltip');
  if (!cursorLine || !cursorDot || !tooltip || !nearest) return;

  const state = window._tideOverlayState;
  state.selectedHourFloat = nearest.hourFloat;

  cursorLine.setAttribute('x1', nearest.x.toFixed(1));
  cursorLine.setAttribute('x2', nearest.x.toFixed(1));
  cursorLine.style.display = 'block';

  cursorDot.setAttribute('cx', nearest.x.toFixed(1));
  cursorDot.setAttribute('cy', nearest.y.toFixed(1));
  cursorDot.style.display = 'block';

  // 次満潮／次干潮の時刻を取得（当日最終ピーク以降は翌日最初のピークを参照）
  let nextPeak = (state.peaks || []).find(p => p.hourFloat >= nearest.hourFloat) || null;
  if (!nextPeak && Array.isArray(state.tideDays) && state.tideDays[state.dayIndex + 1]) {
    const nextDayInfo = buildDayTideSeriesWithNextZero(state.tideDays, state.dayIndex + 1);
    const nextDayPeaks = extractTidePeaksV2(nextDayInfo.series);
    if (nextDayPeaks.length > 0) nextPeak = nextDayPeaks[0];
  }

  const nextPeakText = nextPeak
    ? `<span class="tide-v2-tt-next">次${nextPeak.type === 'high' ? '満潮' : '干潮'} <strong>${nextPeak.timeStr}</strong></span>`
    : '<span class="tide-v2-tt-next"></span>';

  let diffHtml = '';
  if (typeof nearest.diffFromPrev === 'number' && Number.isFinite(nearest.diffFromPrev)) {
    if (nearest.diffFromPrev > 0) {
      diffHtml = `<span class="tide-v2-tt-diff is-up">${nearest.diffFromPrev}cm↑</span>`;
    } else if (nearest.diffFromPrev < 0) {
      diffHtml = `<span class="tide-v2-tt-diff is-down">${Math.abs(nearest.diffFromPrev)}cm↓</span>`;
    } else {
      diffHtml = `<span class="tide-v2-tt-diff is-flat">0cm</span>`;
    }
  }

  const subRowHtml = (nextPeak || diffHtml)
    ? `<div class="tide-v2-tt-sub">${nextPeakText}${diffHtml}</div>`
    : '';

  tooltip.innerHTML = `
    <div class="tide-v2-tt-top">
      <span class="tide-v2-tt-time">${nearest.timeStr}</span>
      <span class="tide-v2-tt-cm">${nearest.level}cm</span>
    </div>
    ${subRowHtml}
  `;
  tooltip.style.display = 'block';

  const ttW = tooltip.offsetWidth || 132;
  const leftPos = Math.max(10, Math.min(rect.width - ttW - 10, nearest.x - ttW / 2));
  const topPos = Math.max(40, nearest.y - (tooltip.offsetHeight || 56) - 14);
  tooltip.style.left = `${leftPos}px`;
  tooltip.style.top = `${topPos}px`;
}

function updateTooltipAtHour(overlay, targetHour) {
  const samples = window._tideOverlayState.samplePoints;
  if (!samples || samples.length === 0) return;

  let nearest = samples[0];
  let minDh = Infinity;
  for (let i = 0; i < samples.length; i++) {
    const dh = Math.abs(samples[i].hourFloat - targetHour);
    if (dh < minDh) {
      minDh = dh;
      nearest = samples[i];
    }
  }
  renderTooltipFromSample(overlay, nearest);
}

function bindTideInteractiveEvents(overlay, padL, plotW, topY, bottomY) {
  const hitPath  = document.getElementById('tideV2HitPath');
  const swipeBox = document.getElementById('tideV2SwipeBox');
  if (!hitPath) return;

  const st = window._tideOverlayState;

  const updateTooltipAtClientX = (clientX) => {
    const rect = overlay.getBoundingClientRect();
    const localX = clientX - rect.left;
    const samples = st.samplePoints;
    if (!samples || samples.length === 0) return;

    let nearest = samples[0];
    let minDx = Infinity;
    for (let i = 0; i < samples.length; i++) {
      const dx = Math.abs(samples[i].x - localX);
      if (dx < minDx) {
        minDx = dx;
        nearest = samples[i];
      }
    }
    renderTooltipFromSample(overlay, nearest);
  };

  // ① 線の上でのタッチ／ドラッグ操作（なぞり専用：横スワイプ日付切替は完全に無効化）
  hitPath.addEventListener('touchstart', (e) => {
    if (!e.touches || e.touches.length !== 1) return;
    e.stopPropagation();
    e.preventDefault();
    st.isScrubbingLine = true;
    updateTooltipAtClientX(e.touches[0].clientX);
  }, { passive: false });

  hitPath.addEventListener('touchmove', (e) => {
    if (!st.isScrubbingLine || !e.touches || e.touches.length !== 1) return;
    e.stopPropagation();
    e.preventDefault();
    updateTooltipAtClientX(e.touches[0].clientX);
  }, { passive: false });

  const finishLineScrub = (e) => {
    if (!st.isScrubbingLine) return;
    e.stopPropagation();
    st.isScrubbingLine = false;
    st.lastScrubEndTime = Date.now();
  };
  hitPath.addEventListener('touchend', finishLineScrub, { passive: true });
  hitPath.addEventListener('touchcancel', finishLineScrub, { passive: true });

  // PCマウスでの線上なぞり操作にも対応
  let isMouseScrubbing = false;
  const onWinMouseMove = (e) => {
    if (!isMouseScrubbing) return;
    e.stopPropagation();
    updateTooltipAtClientX(e.clientX);
  };
  const onWinMouseUp = () => {
    if (!isMouseScrubbing) return;
    isMouseScrubbing = false;
    st.isScrubbingLine = false;
    st.lastScrubEndTime = Date.now();
  };
  hitPath.addEventListener('mousedown', (e) => {
    e.stopPropagation();
    e.preventDefault();
    isMouseScrubbing = true;
    st.isScrubbingLine = true;
    updateTooltipAtClientX(e.clientX);
  });
  hitPath.addEventListener('click', (e) => {
    e.stopPropagation();
    updateTooltipAtClientX(e.clientX);
  });
  window.addEventListener('mousemove', onWinMouseMove);
  window.addEventListener('mouseup', onWinMouseUp);
  st.mouseScrubCleanup = () => {
    window.removeEventListener('mousemove', onWinMouseMove);
    window.removeEventListener('mouseup', onWinMouseUp);
  };

  // ② 線以外の四角いグラフ描画領域全体（横スワイプ日付切替 ＆ 単タップで閉じる）
  if (swipeBox) {
    let boxStartX = 0;
    let boxStartY = 0;
    let boxTouchActive = false;

    swipeBox.addEventListener('touchstart', (e) => {
      if (st.isScrubbingLine || !e.touches || e.touches.length !== 1) return;
      e.stopPropagation();
      boxStartX = e.touches[0].clientX;
      boxStartY = e.touches[0].clientY;
      boxTouchActive = true;
    }, { passive: true });

    swipeBox.addEventListener('touchmove', (e) => {
      if (!boxTouchActive || st.isScrubbingLine || !e.touches || e.touches.length !== 1) return;
      const dx = Math.abs(e.touches[0].clientX - boxStartX);
      const dy = Math.abs(e.touches[0].clientY - boxStartY);
      // 横スワイプ動作中は背後マップのパンを抑止
      if (dx > 8 && dx > dy) {
        e.stopPropagation();
        e.preventDefault();
      }
    }, { passive: false });

    const cancelBoxTouch = () => {
      boxTouchActive = false;
    };
    swipeBox.addEventListener('touchcancel', cancelBoxTouch, { passive: true });

    swipeBox.addEventListener('touchend', (e) => {
      if (!boxTouchActive) return;
      boxTouchActive = false;
      if (st.isScrubbingLine || (Date.now() - st.lastScrubEndTime) < 180) return;

      e.stopPropagation();
      const t = e.changedTouches && e.changedTouches[0];
      if (!t) return;
      const dx = t.clientX - boxStartX;
      const dy = t.clientY - boxStartY;
      const dist = Math.hypot(dx, dy);

      // 四角いグラフ領域内の横スワイプ（38px以上の横移動）で日付切替
      if (Math.abs(dx) > 38 && Math.abs(dx) > Math.abs(dy) * 1.15) {
        shiftTideOverlayDay(dx < 0 ? 1 : -1);
        return;
      }

      // 単タップ（移動12px以下）ならタイドグラフを閉じる
      if (dist <= 12) {
        toggleTideGraphMode(false);
      }
    }, { passive: true });

    swipeBox.addEventListener('click', (e) => {
      if (st.isScrubbingLine || (Date.now() - st.lastScrubEndTime) < 220) return;
      e.stopPropagation();
      toggleTideGraphMode(false);
    });
  }
}

function shiftTideOverlayDay(delta) {
  const st = window._tideOverlayState;
  if (!st.isOpen || !st.spot || !Array.isArray(st.tideDays)) return;

  const nextIdx = st.dayIndex + delta;
  if (nextIdx < 0 || nextIdx >= st.tideDays.length) return;

  openTideGraphOverlay(st.spot, st.tideDays, nextIdx, {
    morphFrom: 'reverse'
  });

  if (typeof window.syncWeekTableActiveCol === 'function') {
    window.syncWeekTableActiveCol(nextIdx);
  }
}

/**
 * グラフ外側（マップ上部・下部等）での単タップ閉じ ＆ グラフ帯高さでの横スワイプ補助
 * ※ 線をなぞっている最中・直後は完全に無視する
 */
function bindTideOutsideCloseListener() {
  unbindTideOutsideCloseListener();

  const mapEl = document.getElementById('lf-map');
  if (!mapEl) return;

  let downX = 0;
  let downY = 0;
  let mouseDownX = 0;
  let mouseDownY = 0;

  const evalOutsideAction = (startX, startY, endX, endY, targetEl, allowSwipe) => {
    const st = window._tideOverlayState;
    if (!st.isOpen) return;
    if (st.isScrubbingLine || (Date.now() - (st.lastScrubEndTime || 0)) < 220) return;
    if (targetEl && targetEl.closest('#map-tool-bar, #tideV2Tooltip, #tideV2HitPath, #tideV2SwipeBox')) return;

    const dx = endX - startX;
    const dy = endY - startY;
    const moveDist = Math.hypot(dx, dy);

    const overlay = document.getElementById('tide-overlay-v2');
    if (allowSwipe && overlay && Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.15) {
      const rect = overlay.getBoundingClientRect();
      const relY = startY - rect.top;
      if (relY >= rect.height * 0.25 && relY <= rect.height * 0.92) {
        shiftTideOverlayDay(dx < 0 ? 1 : -1);
        return;
      }
    }

    // 単タップ（移動12px以下）ならタイドグラフを閉じる
    if (moveDist <= 12) {
      toggleTideGraphMode(false);
    }
  };

  const onTouchStart = (e) => {
    if (window._tideOverlayState.isScrubbingLine) return;
    if (!e.touches || e.touches.length !== 1) return;
    downX = e.touches[0].clientX;
    downY = e.touches[0].clientY;
  };

  const onTouchEnd = (e) => {
    if (window._tideOverlayState.isScrubbingLine) return;
    const t = e.changedTouches && e.changedTouches[0];
    if (!t) return;
    evalOutsideAction(downX, downY, t.clientX, t.clientY, e.target, true);
  };

  const onMouseDown = (e) => {
    if (window._tideOverlayState.isScrubbingLine) return;
    mouseDownX = e.clientX;
    mouseDownY = e.clientY;
  };

  const onClick = (e) => {
    evalOutsideAction(mouseDownX, mouseDownY, e.clientX, e.clientY, e.target, false);
  };

  mapEl.addEventListener('touchstart', onTouchStart, { passive: true });
  mapEl.addEventListener('touchend', onTouchEnd, { passive: true });
  mapEl.addEventListener('mousedown', onMouseDown, { passive: true });
  mapEl.addEventListener('click', onClick);

  window._tideOverlayState.outsideTouchHandler = {
    mapEl,
    onTouchStart,
    onTouchEnd,
    onMouseDown,
    onClick
  };
}

function unbindTideOutsideCloseListener() {
  const h = window._tideOverlayState.outsideTouchHandler;
  if (h && h.mapEl) {
    h.mapEl.removeEventListener('touchstart', h.onTouchStart);
    h.mapEl.removeEventListener('touchend', h.onTouchEnd);
    h.mapEl.removeEventListener('mousedown', h.onMouseDown);
    h.mapEl.removeEventListener('click', h.onClick);
  }
  window._tideOverlayState.outsideTouchHandler = null;
}

function drawSmooth(ctx, pts) {
  ctx.beginPath();

  for (let i = 0; i < pts.length; i++) {

    const p = pts[i];

    if (i === 0) {
      ctx.moveTo(p.x, p.y);
      continue;
    }

    const p0 = pts[i - 1];
    const p1 = pts[i];
    const p_1 = pts[i - 2] || p0;
    const p2 = pts[i + 1] || p1;

    const cp1x = p0.x + (p1.x - p_1.x) / 6;
    const cp1y = p0.y + (p1.y - p_1.y) / 6;

    const cp2x = p1.x - (p2.x - p0.x) / 6;
    const cp2y = p1.y - (p2.y - p0.y) / 6;

    ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, p1.x, p1.y);
  }
}

// ==========================================
// ★ アクセス情報算出ロジック (方位と距離を計算)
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
    if (typeof L !== 'undefined' && typeof L.latLng === 'function') {
        return L.latLng(lat1, lng1).distanceTo(L.latLng(lat2, lng2));
    }
    const rad = Math.PI / 180;
    const dLat = (lat2 - lat1) * rad;
    const dLng = (lng2 - lng1) * rad;
    const a = Math.sin(dLat / 2) ** 2 +
        Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
    return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
window.calcDistanceMeters = calcDistanceMeters;

function calcAccessInfo(spotLat, spotLng) {
    if (!window.icData || window.icData.length === 0) return [];

    const mappedData = window.icData.map(item => {
        const distance = calcDistanceMeters(spotLat, spotLng, Number(item.lat), Number(item.lng));
        const bearing = getBearing(spotLat, spotLng, item.lat, item.lng);
        return { ...item, distance, bearing };
    });

    mappedData.sort((a, b) => a.distance - b.distance);

    const icList = mappedData.filter(d => d.category && d.category.includes('IC'));
    const stationList = mappedData.filter(d => d.category && d.category.includes('駅'));
    const mallList = mappedData.filter(d => d.category && (d.category.includes('商業') || d.category.includes('道の駅')));

    const results = [];
    const firstIC = icList[0];
    
    if (firstIC) {
        results.push(firstIC); 
        
        if (firstIC.distance <= 15000) {
            const secondIC = icList.find(ic => getAngleDiff(firstIC.bearing, ic.bearing) >= 90);
            
            // 20km以上の対岸IC弾き処理
            if (secondIC && (secondIC.distance - firstIC.distance) < 20000) {
                results.push(secondIC); 
            } else {
                if (mallList.length > 0) results.push(mallList[0]);
            }
        } else {
            if (mallList.length > 0) results.push(mallList[0]);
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

    // テキストとアイコンの変換
    return results.map(item => {
        const realDistKm = (item.distance * 1.35) / 1000; 
        
        let displayName = item.name;
        if (item.category === '駅' && !displayName.endsWith('駅')) {
            displayName += '駅';
        } else if (item.category === 'IC' && !displayName.includes('IC')) {
            displayName += 'IC';
        }

        if (item.category === '駅') {
            const time = Math.round(realDistKm * 15);
            return `🚶‍♂️ ${displayName}から徒歩 約${time}分`;
        } else if (item.category === '商業施設') {
            const time = Math.round(realDistKm * 1.5);
            return `🛍️ ${displayName}から車で 約${time}分 (${realDistKm.toFixed(1)}km)`;
        } else if (item.category === '道の駅') {
            const time = Math.round(realDistKm * 1.5);
            return `🅿️ ${displayName}から車で 約${time}分 (${realDistKm.toFixed(1)}km)`;
        } else {
            const time = Math.round(realDistKm * 1.5);
            return `🚗 ${displayName}から約${time}分 (${realDistKm.toFixed(1)}km)`;
        }
    });
}

// ==========================================
// ★ 新規：最寄りの釣具店を描画する関数（ロジック修正・番号なし版）
// ==========================================
function renderShopSection(spot) {
    const accessBox = document.getElementById('accessInfoBox');
    if (!accessBox || !spot || !spot.lat || !spot.lng) return;

    // 既存の釣具店エリアがあれば削除（重複防止）
    const oldShopArea = document.getElementById('spot-shop-section');
    if (oldShopArea) oldShopArea.remove();

    // ショップデータがまだ無い場合は終了
    if (!window.markerControl || !window.markerControl.allShops || window.markerControl.allShops.length === 0) return;

    // 1. 有効な全店舗（座標あり）を抽出し、距離を計算して近い順にソートしておく
    const allValidShops = window.markerControl.allShops
        .filter(s => !isNaN(s.lat) && !isNaN(s.lng))
        .map(s => {
            const dist = calcDistanceMeters(Number(spot.lat), Number(spot.lng), Number(s.lat), Number(s.lng));
            return { ...s, distance: dist };
        })
        .sort((a, b) => a.distance - b.distance);

    if (allValidShops.length === 0) return;

    const displayShops = [];

    // 2. まずは既存の「ショップicon縛り(shop4以外)」をした最寄りの1件を探して追加
    const firstShop = allValidShops.find(s => s.icon !== 'shop4');
    if (firstShop) {
        displayShops.push(firstShop);
    }

    // 3. .type ロジックを用いた条件分岐
    const typeParts = (spot.type || "").split('$');
    const isMainSpot = typeParts.includes("representative") || 
                       typeParts.includes("assistant") || 
                       typeParts.includes("substitute");

    if (isMainSpot) {
        // 追加で「ショップicon縛りを無くした2件」を、1件目と被らないように追加
        let addedCount = 0;
        for (const shop of allValidShops) {
            if (addedCount >= 2) break; // 2件追加したら終了
            
            // 既に表示リストに入っている店舗（1件目で選ばれた店舗）はスキップ
            if (displayShops.some(s => s.name === shop.name && s.lat === shop.lat && s.lng === shop.lng)) {
                continue;
            }
            displayShops.push(shop);
            addedCount++;
        }
    }

    if (displayShops.length === 0) return;

    // HTML組み立て
    const shopDiv = document.createElement('div');
    shopDiv.id = 'spot-shop-section';
    shopDiv.style.marginTop = '12px';
    shopDiv.style.paddingTop = '10px';
    shopDiv.style.borderTop = '1px dashed rgba(25, 25, 112, 0.2)';

    let html = `<div style="font-weight: bold; font-size: 13px; margin-bottom: 4px;">🎣 最寄りの釣具店</div>`;
    html += `<div style="font-size: 13px; line-height: 1.5;">`;

    displayShops.forEach((shop) => {
        const realDistKm = (shop.distance * 1.35) / 1000;
        const time = Math.round(realDistKm * 1.5); 
        
        const shopName = shop.group && shop.group !== '個人商店' && shop.group !== 'shop'
            ? `${shop.group} ${shop.name}`
            : shop.name;

        // 番号(1. 2. 3.)を無くし、スッキリと表示
        html += `<div style="margin-bottom: 4px;">${shopName} まで車で 約${time}分 (${realDistKm.toFixed(1)}km)</div>`;
    });

    html += `</div>`;
    shopDiv.innerHTML = html;
    const nextSection = document.getElementById('spot-fish-section') || document.getElementById('spot-sns-catch-section') || document.getElementById('spot-catch-section');
    if (nextSection && nextSection.parentNode === accessBox) {
        accessBox.insertBefore(shopDiv, nextSection);
    } else {
        accessBox.appendChild(shopDiv);
    }
}
// ==========================================
// ★ リアルタイム釣果JSON (/data/compiled_data.json) 取得ヘルパー
// （Promise共有・一時切断時の1回自動リトライ・失敗時の静かなスキップ）
// ==========================================
function loadCompiledCatchData(retries = 1) {
    if (window.compiledCatchData) {
        return Promise.resolve(window.compiledCatchData);
    }
    if (window._compiledCatchDataPromise) {
        return window._compiledCatchDataPromise;
    }

    const doFetch = (attempt) => fetch('/data/compiled_data.json', { priority: 'low' })
        .then(res => {
            if (!res.ok) throw new Error('HTTP ' + res.status);
            return res.json();
        })
        .then(json => {
            window.compiledCatchData = json;
            return json;
        })
        .catch(() => {
            if (attempt < retries) {
                return new Promise(resolve => setTimeout(resolve, 300))
                    .then(() => doFetch(attempt + 1));
            }
            window._compiledCatchDataPromise = null;
            return null;
        });

    window._compiledCatchDataPromise = doFetch(0);
    return window._compiledCatchDataPromise;
}

// ==========================================
// ★ 県別・軽量SNS釣果JSON (/ai-data/{PREF}_spot_sns_catch.json) 取得＆スポット画面描画
//   ・ランキング計上と同一条件（10km圏内・直近14日・水域整合・同一URL統合・最新日付順/同日近い順・最大5件）
//   ・ヘッダーSNS一覧 (.sns-modal-row) と統一した2段スリムカード
//   ・最新日（最大2件）を初期表示し、残りは <details> で折りたたみ
// ==========================================
window.prefSpotSnsCatchCache = window.prefSpotSnsCatchCache || {};
window.prefSpotSnsCatchPromises = window.prefSpotSnsCatchPromises || {};
const SPOT_SNS_CATCH_MAX_DISPLAY = 5;
const SPOT_SNS_CATCH_INITIAL_MAX_SAME_DAY = 2;

function normalizeSpotSnsPrefCode(rawPref) {
    let clean = String(rawPref || '').trim();
    if (!clean) return '';
    if (clean.includes('/')) {
        clean = clean.split('/').pop().split('_')[0];
    } else if (clean.includes('_')) {
        const parts = clean.split('_');
        clean = (parts[0].toUpperCase() === 'KANTO') ? parts[1] : parts[0];
    }
    return clean.trim().toUpperCase();
}

function loadPrefSpotSnsCatchJson(prefCode = window.currentPref, options = {}) {
    const cleanPref = normalizeSpotSnsPrefCode(prefCode);
    if (!cleanPref) return Promise.resolve(null);

    if (Object.prototype.hasOwnProperty.call(window.prefSpotSnsCatchCache, cleanPref)) {
        return Promise.resolve(window.prefSpotSnsCatchCache[cleanPref]);
    }
    if (window.prefSpotSnsCatchPromises[cleanPref]) {
        return window.prefSpotSnsCatchPromises[cleanPref];
    }

    const url = `/ai-data/${cleanPref}_spot_sns_catch.json`;
    const priority = (options && options.priority) ? options.priority : 'high';

    const doFetch = (attempt) => fetch(url, { priority })
        .then(res => {
            if (res.status === 404) {
                return { v: 1, pref: cleanPref, posts: [], spots: {}, yt: {} };
            }
            if (!res.ok) throw new Error('spot_sns_catch HTTP ' + res.status);
            return res.json();
        })
        .then(data => {
            const normalized = (data && typeof data === 'object' && Array.isArray(data.posts) && data.spots && typeof data.spots === 'object')
                ? data
                : { v: 1, pref: cleanPref, posts: [], spots: {}, yt: {} };
            window.prefSpotSnsCatchCache[cleanPref] = normalized;
            return normalized;
        })
        .catch(() => {
            if (attempt < 1) {
                return new Promise(resolve => setTimeout(resolve, 250))
                    .then(() => doFetch(attempt + 1));
            }
            delete window.prefSpotSnsCatchPromises[cleanPref];
            return null;
        });

    window.prefSpotSnsCatchPromises[cleanPref] = doFetch(0);
    return window.prefSpotSnsCatchPromises[cleanPref];
}

function resolveSpotSnsColorClass(source) {
    const s = String(source || '').toLowerCase();
    if (s.includes('instagram')) return 'sns-instagram';
    if (s === 'x' || s.includes('twitter')) return 'sns-x';
    if (s.includes('facebook')) return 'sns-facebook';
    if (s.includes('threads')) return 'sns-threads';
    return 'sns-default';
}

function resolveSpotSnsDisplayName(source) {
    const s = String(source || '').toLowerCase();
    if (s.includes('instagram')) return 'Instagram';
    if (s === 'x' || s.includes('twitter')) return 'X';
    if (s.includes('facebook')) return 'Facebook';
    if (s.includes('threads')) return 'Threads';
    return source ? String(source) : 'SNS';
}

function getSpotSnsCatchEntries(spot, prefData) {
    if (!spot || !spot.name || !prefData || !Array.isArray(prefData.posts) || !prefData.spots) {
        return [];
    }
    const refs = prefData.spots[spot.name];
    if (!Array.isArray(refs) || refs.length === 0) return [];

    const out = [];
    for (let i = 0; i < refs.length && out.length < SPOT_SNS_CATCH_MAX_DISPLAY; i++) {
        const ref = refs[i];
        if (!Array.isArray(ref) || ref.length < 1) continue;
        const post = prefData.posts[ref[0]];
        if (!post || typeof post !== 'object') continue;
        const distNum = Number(ref[1]);
        out.push({
            date: String(post.d || '').trim(),
            fishes: Array.isArray(post.f) ? post.f.filter(Boolean) : [],
            areaName: String(post.a || '').trim(),
            source: String(post.s || 'SNS').trim(),
            url: String(post.u || '').trim(),
            distanceKm: Number.isFinite(distNum) ? distNum : null
        });
    }
    return out;
}

function buildSpotSnsRowsHtml(entries, prevDateKeyInit = null) {
    let html = '';
    let prevDateKey = prevDateKeyInit;

    for (let i = 0; i < entries.length; i++) {
        const item = entries[i];
        const rawDate = item.date || '';
        const dateKey = rawDate.replace(/-/g, '/').slice(0, 10);
        const dateDisplay = dateKey || '-';

        if (prevDateKey !== null && dateKey && dateKey !== prevDateKey) {
            html += '<div class="spot-sns-date-divider" aria-hidden="true"></div>';
        }
        if (dateKey) prevDateKey = dateKey;

        const fishText = item.fishes.length > 0 ? item.fishes.join('・') : '釣果あり';
        const placeText = item.areaName || '周辺エリア';
        const distText = item.distanceKm != null
            ? (item.distanceKm < 0.1 ? '0.1km未満' : `約${item.distanceKm.toFixed(1)}km`)
            : '';
        const snsClass = resolveSpotSnsColorClass(item.source);
        const snsName = resolveSpotSnsDisplayName(item.source);
        const safeUrl = item.url && /^https?:\/\//i.test(item.url) ? item.url : '';
        const linkHtml = safeUrl
            ? `<a class="sns-col-link ${snsClass}" href="${escapeSpotHtml(safeUrl)}" target="_blank" rel="noopener noreferrer nofollow">リンク↗</a>`
            : '';

        html += `
          <div class="sns-modal-row spot-sns-catch-row">
            <span class="sns-col-fish" title="${escapeSpotHtml(fishText)}">${escapeSpotHtml(fishText)}</span>
            <span class="sns-col-source ${snsClass}">${escapeSpotHtml(snsName)}</span>
            ${linkHtml}
            <span class="sns-col-date">${escapeSpotHtml(dateDisplay)}</span>
            <span class="sns-col-place" title="${escapeSpotHtml(placeText)}">${escapeSpotHtml(placeText)}</span>
            ${distText ? `<span class="spot-sns-col-dist">${escapeSpotHtml(distText)}</span>` : ''}
          </div>
        `;
    }

    return { html, lastDateKey: prevDateKey };
}

function renderSpotSnsCatchSection(spot) {
    const accessBox = document.getElementById('accessInfoBox');
    if (!accessBox || !spot || !spot.name) return;

    const prefCode = normalizeSpotSnsPrefCode(
        spot._prefCode ||
        (spot.areaId ? String(spot.areaId).split('_')[0] : '') ||
        window.currentPref
    );
    if (!prefCode) return;

    const spotKey = `${prefCode}|${String(spot.individualId || spot.name || '')}`;

    const existingBefore = document.getElementById('spot-sns-catch-section');
    if (existingBefore && existingBefore.dataset.spotKey !== spotKey) {
        existingBefore.remove();
    }

    // 未取得の場合は非同期取得して到着後に再描画
    if (!Object.prototype.hasOwnProperty.call(window.prefSpotSnsCatchCache, prefCode)) {
        loadPrefSpotSnsCatchJson(prefCode, { priority: 'high' }).then(data => {
            if (!data) return;
            if (typeof window.isSpotScreen === 'function' && !window.isSpotScreen()) return;
            if (window.currentSpotId && spot.individualId != null && String(window.currentSpotId) !== String(spot.individualId)) return;
            renderSpotSnsCatchSection(spot);
        });
        return;
    }

    const prefData = window.prefSpotSnsCatchCache[prefCode];
    const entries = getSpotSnsCatchEntries(spot, prefData);
    const existing = document.getElementById('spot-sns-catch-section');

    if (entries.length === 0) {
        if (existing) existing.remove();
        return;
    }

    const renderSig = `${spotKey}::${entries.map(e => `${e.date}|${e.url}|${e.fishes.join(',')}`).join(';')}`;
    if (existing && existing.dataset.renderSig === renderSig) {
        return;
    }
    if (existing) existing.remove();

    // 最新日（最大2件）を初期表示し、それ以外（過去日または同日3件目以降）を折りたたみ
    const latestDateKey = entries[0].date.replace(/-/g, '/').slice(0, 10);
    const visibleEntries = [];
    const hiddenEntries = [];
    for (let i = 0; i < entries.length; i++) {
        const curDateKey = entries[i].date.replace(/-/g, '/').slice(0, 10);
        if (curDateKey === latestDateKey && visibleEntries.length < SPOT_SNS_CATCH_INITIAL_MAX_SAME_DAY) {
            visibleEntries.push(entries[i]);
        } else {
            hiddenEntries.push(entries[i]);
        }
    }

    const visibleBuilt = buildSpotSnsRowsHtml(visibleEntries, null);
    let moreHtml = '';
    if (hiddenEntries.length > 0) {
        const hiddenBuilt = buildSpotSnsRowsHtml(hiddenEntries, null);
        moreHtml = `
          <details class="spot-sns-more-details">
            <summary class="spot-sns-more-summary">他の周辺SNS釣果（あと${hiddenEntries.length}件）を見る</summary>
            <div class="spot-sns-catch-list is-more">${hiddenBuilt.html}</div>
          </details>
        `;
    }

    const radiusKm = Number(prefData.radiusKm) || 10;
    const maxDays = Number(prefData.maxDays) || 14;

    const snsDiv = document.createElement('div');
    snsDiv.id = 'spot-sns-catch-section';
    snsDiv.className = 'spot-sns-catch-section';
    snsDiv.dataset.spotKey = spotKey;
    snsDiv.dataset.renderSig = renderSig;
    snsDiv.innerHTML = `
      <div class="spot-sns-catch-head">
        <span class="spot-sns-catch-title">📡 周辺の最新SNS釣果</span>
        <span class="spot-sns-catch-meta">${radiusKm}km圏内・直近${maxDays}日</span>
      </div>
      <div class="spot-sns-catch-list">${visibleBuilt.html}</div>
      ${moreHtml}
    `;

    const blogSection = document.getElementById('spot-catch-section');
    const fishSection = document.getElementById('spot-fish-section');
    const shopSection = document.getElementById('spot-shop-section');

    if (blogSection && blogSection.parentNode === accessBox) {
        accessBox.insertBefore(snsDiv, blogSection);
    } else if (fishSection && fishSection.parentNode === accessBox) {
        fishSection.parentNode.insertBefore(snsDiv, fishSection.nextSibling);
    } else if (shopSection && shopSection.parentNode === accessBox) {
        shopSection.parentNode.insertBefore(snsDiv, shopSection.nextSibling);
    } else {
        accessBox.appendChild(snsDiv);
    }
}

// ==========================================
// ★ ブログ由来：10km圏内の周辺最新釣果（小さめテキスト別枠・将来独立廃止可能）
// ==========================================
async function renderRecentCatches(spot) {
    const accessBox = document.getElementById('accessInfoBox');
    if (!accessBox || !spot || !spot.lat || !spot.lng) return;

    const spotKey = String(spot.individualId || spot.name || '');

    // 同じスポットの釣果欄が既に挿入済みなら即リターン
    const existingBefore = document.getElementById('spot-catch-section');
    if (existingBefore) {
        if (existingBefore.dataset.spotKey === spotKey) return;
        existingBefore.remove();
    }

    const data = window.compiledCatchData || (await loadCompiledCatchData());
    if (!data) return;

    // 非同期取得完了後：スポット画面から離脱済み、または既に同スポットが挿入済みなら即リターン
    if ((typeof window.isSpotScreen === 'function' && !window.isSpotScreen()) || accessBox.style.display === 'none') return;
    if (window.currentSpotId && spot.individualId != null && String(window.currentSpotId) !== String(spot.individualId)) {
        return;
    }
    const existingAfter = document.getElementById('spot-catch-section');
    if (existingAfter) {
        if (existingAfter.dataset.spotKey === spotKey) return;
        existingAfter.remove();
    }

    const allCatches = [...(data.map_data || []), ...(data.blog_data || [])];

    // 10km以内の釣果を抽出（L未定義時も純粋JSで距離計算）
    const nearbyCatches = allCatches.filter(c => {
        if (!c.lat || !c.lng || !c.fish) return false;
        const dist = calcDistanceMeters(Number(spot.lat), Number(spot.lng), Number(c.lat), Number(c.lng));
        return dist <= 10000;
    });

    if (nearbyCatches.length === 0) return;

    // 魚種を抽出し、重複を削除してから「五十音順」にソート
    const fishNames = [...new Set(nearbyCatches.map(c => c.fish))];
    fishNames.sort((a, b) => a.localeCompare(b, 'ja'));

    // サブ枠として小さめテキストで独立生成（将来廃止する場合はこの関数呼び出しだけ削除）
    const catchDiv = document.createElement('div');
    catchDiv.id = 'spot-catch-section';
    catchDiv.className = 'spot-blog-catch-section';
    catchDiv.dataset.spotKey = spotKey;
    catchDiv.innerHTML = `
      <div class="spot-blog-catch-heading">他、周辺最新釣果</div>
      <div class="spot-blog-catch-text">周辺10km圏内の釣果報告：${escapeSpotHtml(fishNames.join('、'))}</div>
    `;

    const snsSection = document.getElementById('spot-sns-catch-section');
    const fishSection = document.getElementById('spot-fish-section');
    const shopSection = document.getElementById('spot-shop-section');

    if (snsSection && snsSection.parentNode === accessBox) {
        snsSection.parentNode.insertBefore(catchDiv, snsSection.nextSibling);
    } else if (fishSection && fishSection.parentNode === accessBox) {
        fishSection.parentNode.insertBefore(catchDiv, fishSection.nextSibling);
    } else if (shopSection && shopSection.parentNode === accessBox) {
        shopSection.parentNode.insertBefore(catchDiv, shopSection.nextSibling);
    } else {
        accessBox.appendChild(catchDiv);
    }
}
// ★ スポット詳細情報枠をクリアして非表示にする（「特徴と使い方」は #siteGuideBox で独立管理）
function clearAccessInfo() {
    const container = document.getElementById('accessInfoBox');
    if (container) {
        container.innerHTML = '';
        container.style.display = 'none';
    }
    try {
        if (typeof hideSpotTideCtaButton === 'function') hideSpotTideCtaButton();
        if (typeof clearSpotYouTubeSection === 'function') clearSpotYouTubeSection();
        if (typeof clearSpotDynamicAffiliateSection === 'function') clearSpotDynamicAffiliateSection();
        if (typeof clearNearbySpotsSection === 'function') clearNearbySpotsSection();
        if (typeof hideSpotActionBar === 'function') hideSpotActionBar();
    } catch (e) {}
}

function resetSpotLayers() {

    if (window.phase1Group) {
        window.phase1Group.clearLayers();
    }

    if (window.phase2Group) {
        window.phase2Group.clearLayers();
    }

    if (window.areaSpotLayer) {
        window.areaSpotLayer.clearLayers();
        window.map.removeLayer(window.areaSpotLayer);
        window.areaSpotLayer = null;
    }

    if (window.prefSpotLayer) {
        window.map.removeLayer(window.prefSpotLayer);
        window.prefSpotLayer = null;
    }
}

// ==========================================
// ★ スポット詳細UI・レイヤーの一括削除
// ==========================================
function clearSpotUI() {
    // -------------------------
    // UI
    // -------------------------
    if (typeof hideSpotTideCtaButton === 'function') {hideSpotTideCtaButton();}
    if (typeof clearSpotWeatherV2 === 'function') {clearSpotWeatherV2();}
    if (typeof toggleTideGraphMode === 'function') {toggleTideGraphMode(false);}
    if (typeof toggleSeafloorMode === 'function') {toggleSeafloorMode(false);}
    if (typeof toggleFishMarkersVisible === 'function') {toggleFishMarkersVisible(true);}
    try {
        if (typeof clearSpotYouTubeSection === 'function') clearSpotYouTubeSection();
        if (typeof clearSpotDynamicAffiliateSection === 'function') clearSpotDynamicAffiliateSection();
        if (typeof clearNearbySpotsSection === 'function') clearNearbySpotsSection();
        if (typeof hideSpotActionBar === 'function') hideSpotActionBar();
    } catch (e) {}
    if (typeof removeWeekItem === 'function') {removeWeekItem();}
    if (typeof resetWeatherUI === 'function') {resetWeatherUI();}
    if (typeof clearSub2Weather === 'function') {clearSub2Weather();}
    if (typeof clearAccessInfo === 'function') {clearAccessInfo();}
    // -------------------------
    // スポット詳細レイヤー
    // -------------------------
    if (window.map && window.fishLayer) {
        window.map.removeLayer(window.fishLayer);
        window.fishLayer = null;
    }
    if (typeof window.clearUserAndTempPins === 'function') {
        window.clearUserAndTempPins();
    }
}

function buildSpotRestoreObject() {
    const spotId = window.currentSpotId;

    if (!spotId) return null;

    const parts = String(spotId).split('_');
    const spotKey = parts[parts.length - 1]; 

    // ★ areaId一致を優先し、無ければ全スポットからIDで検索する
    const spot = (window.currentAreaId
        ? window.spotData.find(s => String(s.areaId) === String(window.currentAreaId) && String(s.individualId) === String(spotKey))
        : null)
        || window.spotData.find(s => String(s.individualId) === String(spotKey));

    if (!spot) return null;

    return {
        name: spot.name,
        lat: Number(spot.lat),
        lng: Number(spot.lng),
        zoom: 13,
        individualId: spot.individualId || spot.id || '',
        areaId: spot.areaId || '', // ★ 追加：戻る時にエリアを更新するため
        type: spot.type || ''
    };
}


// ==========================================
// ★ スポット詳細の「主な対象魚」「最新の釣果情報」を準備完了まで待機して描画する関数
// ==========================================
let _spotDetailsRenderTimer = null;

function waitAndRenderSpotDetails(spotName, retryCount = 0) {
    if (_spotDetailsRenderTimer) {
        clearTimeout(_spotDetailsRenderTimer);
        _spotDetailsRenderTimer = null;
    }

    // URLのspotパラメータが変わっていたら（別画面へ遷移していたら）中止
    const params = new URLSearchParams(window.location.search);
    const currentSpotParam = params.get('spot');
    if (!currentSpotParam || currentSpotParam !== spotName) return;

    // 1. スポットデータの準備確認（areaId一致を優先）
    const targetSpot = (window.spotData && window.spotData.length > 0)
        ? ((window.currentAreaId
            ? window.spotData.find(s => String(s.areaId) === String(window.currentAreaId) && s.name === spotName)
            : null) || window.spotData.find(s => s.name === spotName))
        : null;

    // 2. アクセス情報枠 (#accessInfoBox) の準備確認
    const accessBox = document.getElementById('accessInfoBox');
    const titleEl = accessBox ? accessBox.querySelector('.spot-main-title, h1, h3') : null;
    const isAccessBoxRendered = !!(
        accessBox &&
        accessBox.style.display !== 'none' &&
        titleEl &&
        titleEl.textContent.includes(spotName)
    );

    // 3. スポットへのズーム遷移 (zoomToSpot内のrenderAccessInfo) が完了しているか確認
    const hasSpotZoom = !!(targetSpot && targetSpot.zoom && String(targetSpot.zoom).trim() !== '');
    const isZoomToSpotDone = !hasSpotZoom || !!window.currentSpotBaseTile;

    // 4. 魚データ (window.fishData / targetSpot.URL) の到着確認（2.5秒経過時はタイムアウト許容）
    //    ※ 釣具店・ICデータは到着時に独立挿入されるため、魚種テキスト描画を2.5秒待たせない
    const isFishDataReady = !!window.fishData || !!(targetSpot && targetSpot.URL) || retryCount >= 25;

    // 必須条件が揃っていなければ 100ms 後に非同期リトライ（最大50回＝5秒）
    if ((!targetSpot || !isAccessBoxRendered || !isZoomToSpotDone || !isFishDataReady) && retryCount < 50) {
        _spotDetailsRenderTimer = setTimeout(() => {
            waitAndRenderSpotDetails(spotName, retryCount + 1);
        }, 100);
        return;
    }

    if (!targetSpot || !accessBox) return;

    // 準備完了後、最新の targetSpot.URL から魚種リストを抽出
    let uniqueNames = [];
    if (targetSpot.URL && typeof targetSpot.URL === 'string') {
        const items = targetSpot.URL.split(',');
        const names = items.map(item => item.split('|')[0]).filter(Boolean);
        uniqueNames = [...new Set(names)];
    }

    // ① 主な対象魚（＋最終行右揃えのmethod名称）を描画
    if (typeof renderFishSection === 'function') {
        renderFishSection(uniqueNames, targetSpot);
    }

    // ② 最新の釣果情報を描画（対象魚が無いスポットでも独立して実行）
    if (typeof renderRecentCatches === 'function') {
        renderRecentCatches(targetSpot);
    }

    // ③ 魚データや逆引き辞書が後から届いた場合のために title・meta description・OGP・JSON-LD も最新化
    const dictEntry = typeof getSpotDictionaryEntry === 'function' ? getSpotDictionaryEntry(targetSpot) : null;
    const spotTags = typeof window.getSpotTagsList === 'function'
        ? window.getSpotTagsList(targetSpot)
        : (Array.isArray(targetSpot.tags) ? [...new Set(targetSpot.tags.map(t => String(t || '').trim()).filter(Boolean))] : []);
    if (targetSpot) {
        const pref = params.get('pref') || '';
        const area = params.get('area') || '';
        let fullTitle = '';
        let fullDesc = '';

        if (typeof window.buildSpotSeoMeta === 'function') {
            const spotMeta = window.buildSpotSeoMeta(targetSpot, spotName, pref, area, uniqueNames);
            fullTitle = spotMeta.title;
            fullDesc = spotMeta.desc;
        } else {
            const isFresh = spotTags.includes('淡水') && !spotTags.includes('海水') && !spotTags.includes('汽水');
            fullTitle = isFresh
                ? `${spotName}の釣り場・最新釣果・天気・風予報 | 釣り行こNAVI`
                : `${spotName}の釣り場・最新釣果・天気・潮見表 | 釣り行こNAVI`;
            const ctaSuffix = isFresh
                ? '最新釣果・ピンポイント天気・風予報を写真地図で掲載。'
                : '最新釣果・ピンポイント天気・潮見表を写真地図で掲載。';
            const rawDictDesc = (dictEntry && dictEntry.description) ? String(dictEntry.description).trim() : '';
            const baseDesc = rawDictDesc
                ? ((/[。．.！!？?]$/.test(rawDictDesc) ? rawDictDesc : `${rawDictDesc}。`) + ctaSuffix)
                : `${pref}${area}にある「${spotName}」の釣りポイント、対象魚やアクセス情報を空撮マップで解説。${ctaSuffix}`;
            const tagPrefix = typeof window.formatSpotTagsPrefix === 'function'
                ? window.formatSpotTagsPrefix(spotTags)
                : (spotTags.length > 0 ? `【${spotTags.join('・')}】` : '');
            const extraPrefix = uniqueNames.length > 0 ? `対象魚や周辺情報: ${uniqueNames.join('、')}など。` : '';
            fullDesc = tagPrefix + extraPrefix + baseDesc;
        }

        document.title = fullTitle;
        const ogTitleMeta = document.querySelector('meta[property="og:title"]');
        if (ogTitleMeta) ogTitleMeta.setAttribute('content', fullTitle);
        const twTitleMeta = document.querySelector('meta[name="twitter:title"]');
        if (twTitleMeta) twTitleMeta.setAttribute('content', fullTitle);

        const descMeta = document.querySelector('meta[name="description"]');
        if (descMeta) descMeta.setAttribute('content', fullDesc);
        const ogDescMeta = document.querySelector('meta[property="og:description"]');
        if (ogDescMeta) ogDescMeta.setAttribute('content', fullDesc);
        const twDescMeta = document.querySelector('meta[name="twitter:description"]');
        if (twDescMeta) twDescMeta.setAttribute('content', fullDesc);

        const ldScript = document.getElementById('seo-json-ld');
        if (ldScript && targetSpot.lat && targetSpot.lng) {
            try {
                const ldData = JSON.parse(ldScript.textContent);
                ldData.description = (dictEntry && dictEntry.description) ? dictEntry.description : fullDesc;
                if (dictEntry) {
                    if (dictEntry.alternateName) ldData.alternateName = dictEntry.alternateName;
                    if (dictEntry.addressRegion || dictEntry.addressLocality) {
                        ldData.address = {
                            "@type": "PostalAddress",
                            "addressCountry": "JP",
                            "addressRegion": dictEntry.addressRegion || pref || "",
                            "addressLocality": dictEntry.addressLocality || ""
                        };
                    }
                }
                if (typeof window.applySpotTagsToJsonLd === 'function') {
                    window.applySpotTagsToJsonLd(ldData, spotTags);
                } else if (spotTags.length > 0) {
                    ldData.keywords = spotTags.join(', ');
                    ldData.additionalProperty = spotTags.map(tag => ({
                        "@type": "PropertyValue",
                        "name": "環境・地形",
                        "value": tag
                    }));
                }
                const spotMethods = resolveSpotMethodsForDisplay(targetSpot, dictEntry);
                if (typeof window.applySpotMethodsToJsonLd === 'function') {
                    window.applySpotMethodsToJsonLd(ldData, spotMethods);
                } else if (spotMethods.length > 0) {
                    const existingKw = typeof ldData.keywords === 'string'
                        ? ldData.keywords.split(/[,、]/).map(s => s.trim()).filter(Boolean)
                        : [];
                    ldData.keywords = [...new Set([...existingKw, ...spotMethods])].join(', ');
                    const baseProps = Array.isArray(ldData.additionalProperty)
                        ? ldData.additionalProperty.filter(p => !(p && p.name === '主な釣法'))
                        : [];
                    ldData.additionalProperty = [
                        ...baseProps,
                        ...spotMethods.map(m => ({
                            "@type": "PropertyValue",
                            "name": "主な釣法",
                            "value": m
                        }))
                    ];
                }
                ldScript.textContent = JSON.stringify(ldData);
            } catch (e) {}
        }
    }
}

window.icData = [];
window.isIcLoaded = false;
let icDataPromise = null;
function loadICData(retries = 1) {
    if (window.isIcLoaded) return Promise.resolve(window.icData);
    if (icDataPromise) return icDataPromise;
    const doFetch = (attempt) => fetch('data/KANTO_geo.json', { priority: 'low' })
        .then(res => {
            if (!res.ok) throw new Error('IC JSON fetch failed: ' + res.status);
            return res.json();
        })
        .then(data => {
            window.icData = data;
            window.isIcLoaded = true;
            if (window.currentSpotId && window.spotData && typeof renderAccessInfo === 'function') {
                const activeSpot = (window.currentAreaId
                    ? window.spotData.find(s => String(s.areaId) === String(window.currentAreaId) && String(s.individualId) === String(window.currentSpotId))
                    : null)
                    || window.spotData.find(s => String(s.individualId) === String(window.currentSpotId));
                if (activeSpot) {
                    renderAccessInfo(activeSpot);
                    if (typeof waitAndRenderSpotDetails === 'function') waitAndRenderSpotDetails(activeSpot.name);
                }
            }
            return data;
        })
        .catch(() => {
            if (attempt < retries) {
                return new Promise(resolve => setTimeout(resolve, 300))
                    .then(() => doFetch(attempt + 1));
            }
            icDataPromise = null;
            return null;
        });
    icDataPromise = doFetch(0);
    return icDataPromise;
}

// ==========================================
// ★ 対象魚種データ（＋最終行右揃えのmethod名称）を描画する関数
// ==========================================
function resolveSpotMethodsForDisplay(spot, dictEntry = null) {
    const targetSpot = spot || (typeof getCurrentActiveSpotObj === 'function' ? getCurrentActiveSpotObj() : null);
    if (typeof window.getSpotMethodsList === 'function') {
        return window.getSpotMethodsList(targetSpot, dictEntry);
    }
    const entry = dictEntry || (targetSpot && typeof getSpotDictionaryEntry === 'function' ? getSpotDictionaryEntry(targetSpot) : null);
    const raw = (entry && entry.method != null && entry.method !== '')
        ? entry.method
        : (targetSpot && targetSpot.method != null ? targetSpot.method : null);
    if (!raw) return [];
    const arr = Array.isArray(raw) ? raw : String(raw).split(/[、,，/／・\n]+/);
    return [...new Set(arr.map(m => String(m || '').trim()).filter(Boolean))];
}

function formatSpotFishMethodsText(methods) {
    if (!Array.isArray(methods) || methods.length === 0) return '';
    return `おすすめ：${methods.join('・')}など`;
}

function syncSpotFishMethodsLine(spot) {
    const fishDiv = document.getElementById('spot-fish-section');
    if (!fishDiv) return;
    const methods = resolveSpotMethodsForDisplay(spot);
    let methodEl = fishDiv.querySelector('.spot-fish-methods');
    if (methods.length === 0) {
        if (methodEl) methodEl.remove();
        if (fishDiv.classList.contains('is-methods-only')) {
            fishDiv.remove();
        }
        return;
    }
    const methodText = formatSpotFishMethodsText(methods);
    if (!methodEl) {
        methodEl = document.createElement('div');
        methodEl.className = 'spot-fish-methods';
        fishDiv.appendChild(methodEl);
    }
    if (methodEl.textContent !== methodText) {
        methodEl.textContent = methodText;
    }
}

function renderFishSection(uniqueNames, targetSpot = null) {
    const accessBox = document.getElementById('accessInfoBox');
    if (!accessBox) return;

    // 既存の魚種エリアがあれば削除（重複防止）
    const oldFishArea = document.getElementById('spot-fish-section');
    if (oldFishArea) oldFishArea.remove();

    // 1. 全角カタカナ（と長音符）のみにフィルターし、ボート店・漁協などを弾く
    const fishOnly = Array.isArray(uniqueNames)
        ? uniqueNames
            .map(name => String(name || '').trim())
            .filter(name => /^[ァ-ヴー]+$/.test(name))
        : [];

    // 2. 重複を除外し、元データの魚種名をそのまま五十音順にソートする
    const finalFishList = [...new Set(fishOnly)];
    finalFishList.sort((a, b) => a.localeCompare(b, 'ja'));

    // 3. 逆引き辞書の method 名称を取得（同じ枠内の最終行に右揃えで控えめに追記）
    const methods = resolveSpotMethodsForDisplay(targetSpot);

    // 魚種もmethodも無い場合は表示せずに終了
    if (finalFishList.length === 0 && methods.length === 0) return;

    // 魚種表示用のコンテナを生成
    const fishDiv = document.createElement('div');
    fishDiv.id = 'spot-fish-section';
    fishDiv.style.marginTop = '12px';
    fishDiv.style.paddingTop = '10px';
    fishDiv.style.borderTop = '1px dashed rgba(25, 25, 112, 0.2)';

    let html = '';
    if (finalFishList.length > 0) {
        html += `<div style="font-weight: bold; font-size: 13px; margin-bottom: 4px;">🐟 主な対象魚</div>`;
        html += `<div style="font-size: 13px; line-height: 1.5;">${finalFishList.join('、')}</div>`;
    } else {
        fishDiv.classList.add('is-methods-only');
    }
    if (methods.length > 0) {
        html += `<div class="spot-fish-methods">${escapeSpotHtml(formatSpotFishMethodsText(methods))}</div>`;
    }

    fishDiv.innerHTML = html;
    const catchSection = document.getElementById('spot-sns-catch-section') || document.getElementById('spot-catch-section');
    if (catchSection && catchSection.parentNode === accessBox) {
        accessBox.insertBefore(fishDiv, catchSection);
    } else {
        accessBox.appendChild(fishDiv);
    }
}

// =======================
// ZOOM GUARD
// =======================
function startZoomGuard() {
    if (!window.map) return;
    window._zoomGuardBase = window.map.getZoom();
    window._zoomGuardActive = true;
}

function isZoomGuardFailed(threshold = 0.3) {
    if (!window._zoomGuardActive || !window.map) return false;
    return (window.map.getZoom() - window._zoomGuardBase) > threshold;
}

function stopZoomGuard() {
    window._zoomGuardActive = false;
    window._zoomGuardBase = null;
}

// タイル切り替えボタンのクリックイベント（動的ロード・重複登録対策済み）
(function bindMapTileBtn() {
    const bind = () => {
        const tileBtn = document.getElementById('map-tile-btn');
        if (!tileBtn || tileBtn.dataset.tileListenerAdded) return;
        tileBtn.dataset.tileListenerAdded = 'true';
        tileBtn.addEventListener('click', () => {
            if (!window.map || !window.gsiLayer) return;

            // ★ 管理変数から取得
            const osmUrl = window.TILE_URLS.osm;
            const currentUrl = window.gsiLayer._url;

            if (currentUrl === osmUrl) {
                // 1. OSMから、記憶しているスポット本来のタイル（ort か photo）に戻す
                const baseTile = window.currentSpotBaseTile || window.TILE_URLS.photo;
                window.gsiLayer.setUrl(baseTile);
                
                window.map.attributionControl.removeAttribution('© OpenStreetMap contributors');
                window.map.attributionControl.addAttribution('国土地理院');
            } else {
                // 2. 本来のタイルからOSMに切り替える
                window.gsiLayer.setUrl(osmUrl);
                
                window.map.attributionControl.removeAttribution('国土地理院');
                window.map.attributionControl.addAttribution('© OpenStreetMap contributors');
            }

            // =====================================
            // ★ 最強の強制リフレッシュ
            // =====================================
            setTimeout(() => {
                // Leafletの内部メソッドを使ってコンテナを強制再構築
                window.map._resetView(window.map.getCenter(), window.map.getZoom());
            }, 50);
        });
    };
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bind);
    } else {
        bind();
    }
})();

// ==========================================
// ★ スポット詳細画面：釣果ピン投稿モード (doPost専用・3連続上限＋4件目以降クールタイム待機制＋半径3m重複ガード版)
// ==========================================

// 1. 設定エリア（後からいつでも編集可能）
const GAS_TEMP_PIN_URL = 'https://script.google.com/macros/s/AKfycbw2GAO-bqXb_SqveXbEpvytsBqXQEuTEVMUNeKYGWl7asMolQzeLz5-e4UsAWkAO-AoQw/exec';

// 同じ座標の周囲に同一魚種があるか判定する閾値（メートル）
const DUPLICATE_FISH_RADIUS_M = 3.0;

// 連続投稿できる上限数（3件までは連続投稿可、4件目からは過去3件前＝2件目の+5分クールタイム消化を待つ）
const MAX_BURST_POSTS = 3;

// 投稿用魚種リスト取得ヘルパー（正本は header.js の window.POST_FISH_LIST）
function getPostFishList() {
  if (Array.isArray(window.POST_FISH_LIST) && window.POST_FISH_LIST.length > 0) {
    return window.POST_FISH_LIST;
  }
  return ['アジ', 'イワシ', 'サバ', 'シロギス', 'ハゼ', 'スズキ', 'クロダイ'];
}

// ★ ダミーデータ兼ローカルキャッシュ（sessionStorageと連動し、リロードしても自分が投稿したデータを保持して比較可能にする）
const TEMP_PINS_STORAGE_KEY = 'fishing_temp_pins_dummy_cache';

function loadTempPinsCache() {
  if (Array.isArray(window.tempFishPins) && window.tempFishPins.length > 0) {
    return window.tempFishPins;
  }
  try {
    const raw = sessionStorage.getItem(TEMP_PINS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        window.tempFishPins = parsed;
        return window.tempFishPins;
      }
    }
  } catch (e) {}
  window.tempFishPins = [];
  return window.tempFishPins;
}

function saveTempPinsCache(pins) {
  window.tempFishPins = Array.isArray(pins) ? pins : [];
  try {
    sessionStorage.setItem(TEMP_PINS_STORAGE_KEY, JSON.stringify(window.tempFishPins));
  } catch (e) {}
}

// 初期ロード時にキャッシュを展開
loadTempPinsCache();

let isPostModeActive = false;
let savedNormalBounds = null;
let lastTempPinPostTime = 0; // 10秒連打ブロック用キャッシュ
let postStatusTimer = null;

// ★ セッション中の「IP+UUID」メモリキャッシュ＆重複生成防止ガード
window._cachedUserIdentity = null;
window._userIdentityPromise = null;
window._prefetchedAltTileSpots = new Set();

// 2. 端末固有UUIDの取得・発行（LocalStorage永続化）
function getBaseUuid() {
  let uuid = localStorage.getItem('fishing_user_uuid');
  if (!uuid) {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
      uuid = 'u_' + crypto.randomUUID();
    } else {
      uuid = 'u_' + ([1e7]+-1e3+-4e3+-8e3+-1e11).replace(/[018]/g, c =>
        (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16)
      );
    }
    localStorage.setItem('fishing_user_uuid', uuid);
  }
  return uuid;
}

// 2-2. IPアドレス＋UUIDの非同期生成（生成済みなら通信せず即座にスキップ）
function ensureUserIdentityAsync() {
  if (window._cachedUserIdentity) {
    return Promise.resolve(window._cachedUserIdentity);
  }
  if (window._userIdentityPromise) {
    return window._userIdentityPromise;
  }

  window._userIdentityPromise = (async () => {
    const baseUuid = getBaseUuid();
    let ipStr = sessionStorage.getItem('fishing_user_ip');

    if (!ipStr) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 1500);
        const res = await fetch('https://api.ipify.org?format=json', {
          signal: controller.signal
        });
        clearTimeout(timer);
        if (res.ok) {
          const data = await res.json();
          if (data && data.ip) {
            ipStr = String(data.ip).trim();
            sessionStorage.setItem('fishing_user_ip', ipStr);
          }
        }
      } catch (e) {
        ipStr = 'noip';
      }
    }

    window._cachedUserIdentity = `${ipStr || 'noip'}_${baseUuid}`;
    return window._cachedUserIdentity;
  })();

  return window._userIdentityPromise;
}

// 同期取得ヘルパー
function getMyUuid() {
  return window._cachedUserIdentity || `noip_${getBaseUuid()}`;
}

// 2-3. 周囲3m以内に同じ魚種（同一グループ含む）が既に存在するかチェックするガード関数
//      グループ判定の正本は header.js の window.isSameFishGroup を参照
function hasSameFishNearby(centerLatLng, fishName, radiusMeters = DUPLICATE_FISH_RADIUS_M) {
  if (!centerLatLng || !fishName || typeof L === 'undefined') return false;

  const cLat = Number(centerLatLng.lat.toFixed(6));
  const cLng = Number(centerLatLng.lng.toFixed(6));
  const targetPoint = L.latLng(cLat, cLng);
  const targetRaw = String(fishName).trim();

  const isSameFish = (otherName) => {
    if (!otherName) return false;
    if (typeof window.isSameFishGroup === 'function') {
      return window.isSameFishGroup(targetRaw, otherName);
    }
    return targetRaw === String(otherName).trim();
  };

  // ① ダミーデータ兼仮ピン配列（window.tempFishPins）を最優先でチェック
  const tempPins = loadTempPinsCache();
  for (let i = 0; i < tempPins.length; i++) {
    const pin = tempPins[i];
    if (!pin) continue;
    if (Array.isArray(pin.bad) && pin.bad.length >= 10) continue;

    const lat = Number(pin.lat);
    const lng = Number(pin.lng);
    if (Number.isFinite(lat) && Number.isFinite(lng) && isSameFish(pin.fish)) {
      const dist = targetPoint.distanceTo(L.latLng(lat, lng));
      if (dist <= radiusMeters) {
        return true;
      }
    }
  }

  // ② 現在マップ上に表示されている既存魚種マーカー（window.fishLayer）をチェック
  if (window.fishLayer && typeof window.fishLayer.eachLayer === 'function') {
    let foundInLayer = false;
    window.fishLayer.eachLayer(layer => {
      if (foundInLayer || typeof layer.getLatLng !== 'function') return;
      const ll = layer.getLatLng();
      if (!ll || targetPoint.distanceTo(ll) > radiusMeters) return;

      const html = layer.options?.icon?.options?.html || '';
      const textName = html.replace(/<[^>]*>/g, '').trim();
      if (isSameFish(textName)) {
        foundInLayer = true;
      }
    });
    if (foundInLayer) return true;
  }

  // ③ 本採用ピン配列（window.approvedUserPins）もチェック
  if (Array.isArray(window.approvedUserPins)) {
    for (let i = 0; i < window.approvedUserPins.length; i++) {
      const pin = window.approvedUserPins[i];
      if (!pin) continue;
      const lat = Number(pin.lat);
      const lng = Number(pin.lng);
      if (Number.isFinite(lat) && Number.isFinite(lng) && isSameFish(pin.fish)) {
        if (targetPoint.distanceTo(L.latLng(lat, lng)) <= radiusMeters) {
          return true;
        }
      }
    }
  }

  // ④ 現在選択中のスポットデータ（spot.URL）に紐づく魚種座標もチェック
  if (window.currentSpotId && Array.isArray(window.spotData)) {
    const parts = String(window.currentSpotId).split('_');
    const spotKey = parts[parts.length - 1];
    const activeSpot = window.spotData.find(s => String(s.individualId) === String(spotKey));
    if (activeSpot && typeof activeSpot.URL === 'string' && activeSpot.URL.trim() !== '') {
      const items = activeSpot.URL.split(',');
      for (let i = 0; i < items.length; i++) {
        const [fName, latStr, lngStr] = items[i].split('|');
        const lat = parseFloat(latStr);
        const lng = parseFloat(lngStr);
        if (!isNaN(lat) && !isNaN(lng) && isSameFish(fName)) {
          if (targetPoint.distanceTo(L.latLng(lat, lng)) <= radiusMeters) {
            return true;
          }
        }
      }
    }
  }

  return false;
}

// 2-5. IP+UUID / IP一致による「3連続投稿上限チェック」＆「投稿時間（time）のペナルティ加算計算」
function evaluatePostCooldownAndTime(myIdentity, nowMs) {
  const pins = loadTempPinsCache();

  const splitIdx = myIdentity.indexOf('_u_');
  const myIp = splitIdx !== -1 ? myIdentity.slice(0, splitIdx) : 'noip';
  const myUuidPart = splitIdx !== -1 ? myIdentity.slice(splitIdx + 1) : myIdentity;

  const userMatchedPins = [];
  let exactMatchCount = 0;
  let ipOnlyMatchCount = 0;

  for (let i = 0; i < pins.length; i++) {
    const pin = pins[i];
    const pUuid = String(pin?.uuid || '');
    if (!pUuid) continue;

    const pSplitIdx = pUuid.indexOf('_u_');
    const pIp = pSplitIdx !== -1 ? pUuid.slice(0, pSplitIdx) : 'noip';
    const pUuidPart = pSplitIdx !== -1 ? pUuid.slice(pSplitIdx + 1) : pUuid;

    const isExactMatch = (pUuid === myIdentity) || (pUuidPart === myUuidPart);
    const isIpMatch = (myIp !== 'noip' && pIp !== 'noip' && pIp === myIp);

    if (isExactMatch) {
      exactMatchCount++;
      userMatchedPins.push(pin);
    } else if (isIpMatch) {
      ipOnlyMatchCount++;
      userMatchedPins.push(pin);
    }
  }

  // 投稿時刻(time)の昇順でソート
  userMatchedPins.sort((a, b) => Number(a.time || 0) - Number(b.time || 0));

  // ★ 3件までは連続で投稿でき、4件目からは「2件目（直近から2つ前＝後ろから2番目）の +5分クールタイム」が経過するまで投稿不可にする
  // 例: 1件目(t+0)、2件目(t+5分)、3件目(t+10分) → 4件目を打つには2件目の time (t+5分) を過ぎている必要がある
  //     4件目(t+15分)を打った後、5件目を打つには3件目の time (t+10分) を過ぎている必要がある
  if (userMatchedPins.length >= MAX_BURST_POSTS) {
    const gatePinIndex = userMatchedPins.length - (MAX_BURST_POSTS - 1); // 4件目なら index=1 (2件目のピン)
    const gatePin = userMatchedPins[gatePinIndex];
    const unlockTimeMs = Number(gatePin?.time || 0);

    if (nowMs < unlockTimeMs) {
      const waitSec = Math.ceil((unlockTimeMs - nowMs) / 1000);
      return {
        blocked: true,
        waitSeconds: waitSec,
        unlockTimeMs: unlockTimeMs
      };
    }
  }

  // クールタイムを通過した場合、今回の投稿時間（time）を計算
  let delayMinutes = 0;
  if (exactMatchCount > 0) {
    // IP+UUID全一致が既にあれば、1件あるごとに +5分 × 件数
    delayMinutes += exactMatchCount * 5;
  }
  if (ipOnlyMatchCount > 0) {
    // IPだけ一致があれば +5分
    delayMinutes += 5;
  }

  return {
    blocked: false,
    waitSeconds: 0,
    adjustedTime: nowMs + (delayMinutes * 60 * 1000),
    delayMinutes: delayMinutes,
    exactMatchCount: exactMatchCount,
    ipOnlyMatchCount: ipOnlyMatchCount
  };
}

// 2-6. タイル切り替えボタン用の代替タイル（OSM等）をバックグラウンドでプリフェッチ
function prefetchAlternateSpotTiles(spot, targetZoom) {
  if (!spot || !window.TILE_URLS) return Promise.resolve();

  const spotKey = `${spot.individualId || spot.name}_${targetZoom}`;
  if (window._prefetchedAltTileSpots.has(spotKey)) {
    return Promise.resolve();
  }
  window._prefetchedAltTileSpots.add(spotKey);

  const lat = Number(spot.lat);
  const lng = Number(spot.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return Promise.resolve();

  const fetchZoom = Math.floor(targetZoom || 14);
  const n = Math.pow(2, fetchZoom);
  const tileX = Math.floor(((lng + 180) / 360) * n);
  const latRad = (lat * Math.PI) / 180;
  const tileY = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n
  );

  const altTemplate = window.TILE_URLS.osm || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const subdomains = ['a', 'b', 'c'];
  const promises = [];

  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      const tx = tileX + dx;
      const ty = tileY + dy;
      const sub = subdomains[Math.abs(tx + ty) % subdomains.length];
      const url = altTemplate
        .replace('{s}', sub)
        .replace('{z}', fetchZoom)
        .replace('{x}', tx)
        .replace('{y}', ty);

      promises.push(
        new Promise(resolve => {
          const img = new Image();
          const timer = setTimeout(resolve, 1200);
          img.onload = img.onerror = () => {
            clearTimeout(timer);
            resolve();
          };
          img.src = url;
        })
      );
    }
  }

  return Promise.all(promises);
}

// 2-7. スポット画面用の「IP+UUID生成」「切り替え用タイル先読み」「本採用・仮ピンデータ取得」を一括実行する準備関数
window.prepareSpotActionButtons = function(spot, targetZoom) {
  if (typeof window.isSearchBot === 'function' && window.isSearchBot()) {
    return Promise.resolve();
  }
  return Promise.all([
    ensureUserIdentityAsync(),
    prefetchAlternateSpotTiles(spot, targetZoom),
    window.loadTempFishPinsOnce ? window.loadTempFishPinsOnce() : Promise.resolve(),
    window.loadApprovedUserPinsOnce ? window.loadApprovedUserPinsOnce() : Promise.resolve()
  ]);
};

// 3. パネル内のステータスメッセージ表示（alert廃止）
function showPostStatus(message, autoHideMs = 2500) {
  const msgEl = document.getElementById('post-status-msg');
  if (!msgEl) return;

  if (postStatusTimer) {
    clearTimeout(postStatusTimer);
    postStatusTimer = null;
  }

  if (!message) {
    msgEl.textContent = '';
    msgEl.classList.remove('is-visible');
    return;
  }

  msgEl.textContent = message;
  msgEl.classList.add('is-visible');

  if (autoHideMs > 0) {
    postStatusTimer = setTimeout(() => {
      msgEl.classList.remove('is-visible');
    }, autoHideMs);
  }
}

// 4. 投稿モード用のDOM（中心照準 ＆ 投稿ボタン左横パネル）を生成
function ensurePostModeDom() {
  const mapEl = document.getElementById('lf-map');
  const postBtnRow = document.getElementById('post-btn-row');
  if (!mapEl || document.getElementById('post-center-crosshair')) return;

  // ① 画面中心の「＋」照準（白線＋濃紺シャドウ）
  const crosshair = document.createElement('div');
  crosshair.id = 'post-center-crosshair';
  crosshair.className = 'post-center-crosshair';
  mapEl.appendChild(crosshair);

  // ② 投稿ボタンのすぐ左に展開するコンパクトパネル
  if (postBtnRow && !document.getElementById('post-mode-panel')) {
    const panel = document.createElement('div');
    panel.id = 'post-mode-panel';
    panel.className = 'post-mode-panel';

    const optionsHtml = getPostFishList().map(f => `<option value="${f}">${f}</option>`).join('');

    panel.innerHTML = `
      <select id="post-fish-select" class="post-fish-select">
        ${optionsHtml}
      </select>
      <button id="post-submit-btn" class="post-submit-btn">投稿</button>
      <span id="post-status-msg" class="post-status-msg"></span>
    `;

    if (typeof L !== 'undefined' && L.DomEvent) {
      L.DomEvent.disableClickPropagation(panel);
      L.DomEvent.disableScrollPropagation(panel);
    }

    postBtnRow.insertBefore(panel, postBtnRow.firstChild);

    document.getElementById('post-submit-btn').addEventListener('click', submitCenterTempPin);
  }
}

// 5. 投稿モードのON / OFF切り替え
function togglePostMode(forceState) {
  if (!window.map) return;
  ensurePostModeDom();

  const nextState = (typeof forceState === 'boolean') ? forceState : !isPostModeActive;
  isPostModeActive = nextState;

  const crosshair = document.getElementById('post-center-crosshair');
  const panel     = document.getElementById('post-mode-panel');
  const postBtn   = document.getElementById('map-post-btn');

  if (isPostModeActive) {
    if (window._fishMarkersVisible === false && typeof toggleFishMarkersVisible === 'function') {
      toggleFishMarkersVisible(true);
    }
    if (window.map.options.maxBounds && !savedNormalBounds) {
      savedNormalBounds = window.map.options.maxBounds;
      window.map.setMaxBounds(savedNormalBounds.pad(0.5));
    }
    showPostStatus('');
    if (crosshair) crosshair.classList.add('is-open');
    if (panel) panel.classList.add('is-open');
    if (postBtn) {
      postBtn.classList.add('active');
      postBtn.textContent = '閉じる';
    }
  } else {
    if (savedNormalBounds) {
      window.map.setMaxBounds(savedNormalBounds);
      savedNormalBounds = null;
    }
    showPostStatus('');
    if (crosshair) crosshair.classList.remove('is-open');
    if (panel) panel.classList.remove('is-open');
    if (postBtn) {
      postBtn.classList.remove('active');
      postBtn.textContent = '投稿機能';
    }
  }
}

// 6. 中心座標（＋マークの位置）をGASへPOST送信（3連続上限＋4件目クールタイム待機 ＆ 半径3m重複ガード）
async function submitCenterTempPin() {
  if (!window.map) return;

  const selectEl = document.getElementById('post-fish-select');
  const submitBtn = document.getElementById('post-submit-btn');
  const fishName = selectEl ? selectEl.value : getPostFishList()[0];
  const center = window.map.getCenter();

  // ★ ガード①：半径3m以内に同じ魚種が既に存在する場合は送信前にブロック
  if (hasSameFishNearby(center, fishName, DUPLICATE_FISH_RADIUS_M)) {
    showPostStatus('付近に同魚種あり', 2500);
    return;
  }

  // ★ ガード②：物理的な誤連打ガード（10秒）
  const now = Date.now();
  if (now - lastTempPinPostTime < 10000) {
    const remain = Math.ceil((10000 - (now - lastTempPinPostTime)) / 1000);
    showPostStatus(`あと${remain}秒`, 2000);
    return;
  }

  const myUuid = window._cachedUserIdentity || (await ensureUserIdentityAsync());

  // ★ ガード③：3件までは連続投稿可、4件目からは「2件目の+5分クールタイム」が経過するまで投稿自体をブロック
  const evalResult = evaluatePostCooldownAndTime(myUuid, now);
  if (evalResult.blocked) {
    const min = Math.floor(evalResult.waitSeconds / 60);
    const sec = evalResult.waitSeconds % 60;
    const waitLabel = min > 0 ? `あと${min}分${sec}秒` : `あと${sec}秒`;
    showPostStatus(`連投制限(${waitLabel})`, 3000);
    return;
  }

  const { adjustedTime, delayMinutes } = evalResult;

  const newPin = {
    id: 'p_' + now + '_' + Math.random().toString(36).substring(2, 6),
    fish: fishName,
    lat: Number(center.lat.toFixed(6)),
    lng: Number(center.lng.toFixed(6)),
    uuid: myUuid,
    time: adjustedTime,
    good: [],
    bad: []
  };

  // 送信開始の瞬間にダミーデータ（window.tempFishPins ＆ sessionStorage）へ即座に格納し、画面にも即座に描画
  const currentPins = loadTempPinsCache();
  currentPins.push(newPin);
  saveTempPinsCache(currentPins);
  if (typeof window.fadeInUserAndTempPins === 'function') {
    window.fadeInUserAndTempPins();
  }

  lastTempPinPostTime = now;
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = '送信中';
  }
  showPostStatus('');

  try {
    const res = await fetch(GAS_TEMP_PIN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ action: 'add', ...newPin })
    });
    const result = await res.json();

    if (result.status === 'success') {
      if (submitBtn) submitBtn.textContent = '完了';
      const msg = delayMinutes > 0 ? `投稿完了(+${delayMinutes}分)` : '投稿完了';
      showPostStatus(msg, 1200);
      setTimeout(() => {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = '投稿';
        }
        togglePostMode(false);
      }, 900);
    } else {
      const rolledBack = loadTempPinsCache().filter(p => p.id !== newPin.id);
      saveTempPinsCache(rolledBack);
      if (typeof window.renderUserAndTempPins === 'function') {
        window.renderUserAndTempPins();
      }

      showPostStatus(result.message || '送信失敗', 3000);
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = '投稿';
      }
    }
  } catch (err) {
    console.error('GAS送信失敗:', err);
    showPostStatus('通信エラー', 3000);
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = '投稿';
    }
  }
}

// 専用アイコンのクリックイベント登録（動的ロード時も確実にバインド）
(function bindMapPostBtn() {
  const bind = () => {
    const postBtn = document.getElementById('map-post-btn');
    if (postBtn && !postBtn.dataset.postListenerAdded) {
      postBtn.dataset.postListenerAdded = 'true';
      postBtn.addEventListener('click', () => togglePostMode());
    }
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind);
  } else {
    bind();
  }
})();


// ★ GASのdoGetで仮ピン一覧を初回1回のみロードする独立関数（取得済み・通信中はスキップ）
window._isTempPinsLoaded = false;
window._tempPinsLoadingPromise = null;

window.loadTempFishPinsOnce = function() {
  // 1. すでにGASから取得済みなら通信をスキップして即座に現在のキャッシュを返す
  if (window._isTempPinsLoaded) {
    return Promise.resolve(loadTempPinsCache());
  }

  // 2. 現在通信中であれば二重リクエストを防ぎ、進行中のPromiseを返す
  if (window._tempPinsLoadingPromise) {
    return window._tempPinsLoadingPromise;
  }

  window._tempPinsLoadingPromise = fetch(GAS_TEMP_PIN_URL, {
    method: 'GET',
    priority: 'low'
  })
    .then(res => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    })
    .then(data => {
      // お掃除タイマー実行中（status: 'cleaning'）はフラグを立てずローカルキャッシュを維持
      if (!data || data.status !== 'ok' || !Array.isArray(data.pins)) {
        return loadTempPinsCache();
      }

      // GAS側の最新配列を正（マスター）としてローカルキャッシュを上書き（リセット・お掃除済みピンの復活を防止）
      const mergedPins = data.pins;
      saveTempPinsCache(mergedPins);

      // 取得済みフラグをON（これ以降この関数が呼ばれてもGAS通信は発生しない）
      window._isTempPinsLoaded = true;
      return mergedPins;
    })
    .catch(err => {
      console.warn('仮ピンデータの読み込みスキップ:', err);
      return loadTempPinsCache();
    })
    .finally(() => {
      window._tempPinsLoadingPromise = null;
    });

  return window._tempPinsLoadingPromise;
};



// ==========================================
// ★ 本採用ピン (KANTO/user_pins.json) ＆ 仮ピン (doGet) の表示・フェードイン・投票制御
// （本採用レイヤーと仮ピンレイヤー完全分離 ＆ 潮汐ラッパー透過対応版）
// ==========================================

window.approvedUserPins = [];
window._isApprovedPinsLoaded = false;
window._approvedPinsLoadingPromise = null;
window.userApprovedPinLayer = null;
window.tempFishPinLayer = null;
window._isTempPinLayerVisible = false;
window._activeTempPinPopup = null;

// 本採用ピン用Pane (approvedPinPane) と 仮ピン専用Pane (tempPinPane) を別々に生成
function ensureUserPinPanes() {
  if (!window.map) return { approvedPane: null, tempPane: null };

  // スポット画面で .tide-wrapper (z-index:8000) が地図全体のクリックを塞ぐのを防止
  const tideWrapper = document.querySelector('.tide-wrapper');
  if (tideWrapper) {
    tideWrapper.style.pointerEvents = 'none';
  }

  // ① 本採用ピン専用Pane（クリック判定なし・z-index: 620）
  let approvedPane = window.map.getPane('approvedPinPane');
  if (!approvedPane) {
    approvedPane = window.map.createPane('approvedPinPane');
    approvedPane.style.zIndex = 620;
    approvedPane.style.opacity = '0';
    approvedPane.style.pointerEvents = 'none';
    approvedPane.style.transition = 'opacity 0.4s ease';
  }

  // ② 仮ピン専用Pane（本採用や既存魚種より上の独立レイヤー・z-index: 665）
  let tempPane = window.map.getPane('tempPinPane');
  if (!tempPane) {
    tempPane = window.map.createPane('tempPinPane');
    tempPane.style.zIndex = 665;
    tempPane.style.opacity = '0';
    tempPane.style.pointerEvents = 'none';
    tempPane.style.transition = 'opacity 0.4s ease';
  }

  return { approvedPane, tempPane };
}

// ズーム遷移開始時や戻るボタン押下時に透明化・ポップアップ消去する関数
window.hideUserAndTempPins = function() {
  window._isTempPinLayerVisible = false;
  if (!window.map) return;

  const approvedPane = window.map.getPane('approvedPinPane');
  if (approvedPane) {
    approvedPane.style.opacity = '0';
    approvedPane.style.pointerEvents = 'none';
  }

  const tempPane = window.map.getPane('tempPinPane');
  if (tempPane) {
    tempPane.style.opacity = '0';
    tempPane.style.pointerEvents = 'none';
  }

  if (window._activeTempPinPopup) {
    window.map.closePopup(window._activeTempPinPopup);
    window._activeTempPinPopup = null;
  }
};

// レイヤー完全消去（スポット詳細離脱時）
window.clearUserAndTempPins = function() {
  window.hideUserAndTempPins();
  if (window.userApprovedPinLayer) window.userApprovedPinLayer.clearLayers();
  if (window.tempFishPinLayer) window.tempFishPinLayer.clearLayers();
};

// 本採用ピンデータの初回ロード
window.loadApprovedUserPinsOnce = function(regionCode) {
  if (window._isApprovedPinsLoaded) {
    return Promise.resolve(window.approvedUserPins);
  }
  if (window._approvedPinsLoadingPromise) {
    return window._approvedPinsLoadingPromise;
  }

  const targetRegion = regionCode || window.currentRegion || 'KANTO';
  const url = `/${targetRegion}/user_pins.json`;

  window._approvedPinsLoadingPromise = fetch(url, { priority: 'low' })
    .then(res => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    })
    .then(data => {
      window.approvedUserPins = Array.isArray(data) ? data : [];
      window._isApprovedPinsLoaded = true;
      return window.approvedUserPins;
    })
    .catch(err => {
      console.warn('本採用ピンデータの読み込みスキップ:', err);
      window.approvedUserPins = [];
      return [];
    })
    .finally(() => {
      window._approvedPinsLoadingPromise = null;
    });

  return window._approvedPinsLoadingPromise;
};

// 本人・投票者UUID照合ヘルパー (IP部分・UUID部分の一致も判定)
function isMatchingIdentity(storedIdentity, currentIdentity) {
  if (!storedIdentity || !currentIdentity) return false;
  if (storedIdentity === currentIdentity) return true;

  const curSplit = currentIdentity.indexOf('_u_');
  const curIp = curSplit !== -1 ? currentIdentity.slice(0, curSplit) : 'noip';
  const curUuid = curSplit !== -1 ? currentIdentity.slice(curSplit + 1) : currentIdentity;

  const stSplit = String(storedIdentity).indexOf('_u_');
  const stIp = stSplit !== -1 ? storedIdentity.slice(0, stSplit) : 'noip';
  const stUuid = stSplit !== -1 ? storedIdentity.slice(stSplit + 1) : storedIdentity;

  if (curUuid && stUuid && curUuid === stUuid) return true;
  if (curIp !== 'noip' && stIp !== 'noip' && curIp === stIp) return true;
  return false;
}

// 投稿ボタンのフェードインと同じタイミングで呼び出す表示＆フェードイン関数
window.fadeInUserAndTempPins = function(centerLatLng, radiusMeters = 1500) {
  if (!window.map) return;
  const { approvedPane, tempPane } = ensureUserPinPanes();
  window._isTempPinLayerVisible = true;
  window.renderUserAndTempPins(centerLatLng, radiusMeters);

  requestAnimationFrame(() => {
    if (approvedPane) approvedPane.style.opacity = '1';
    if (tempPane) tempPane.style.opacity = '1';
  });
};

// 単独呼び出し用（データ未取得なら取得してからフェードイン表示）
window.showUserAndTempPins = async function(centerLatLng, radiusMeters = 1500) {
  if (!window.map) return;

  await Promise.all([
    window.loadApprovedUserPinsOnce(),
    window.loadTempFishPinsOnce(),
    ensureUserIdentityAsync()
  ]);

  window.fadeInUserAndTempPins(centerLatLng, radiusMeters);
};

// 描画実行関数（本採用レイヤーと仮ピンレイヤーを別々に構築）
window.renderUserAndTempPins = function(centerLatLng, radiusMeters = 1500) {
  if (!window.map) return;

  ensureUserPinPanes();

  // ① 本採用ピン用レイヤーグループ
  if (!window.userApprovedPinLayer) {
    window.userApprovedPinLayer = L.layerGroup().addTo(window.map);
  } else {
    window.userApprovedPinLayer.clearLayers();
    if (!window.map.hasLayer(window.userApprovedPinLayer)) {
      window.userApprovedPinLayer.addTo(window.map);
    }
  }

  // ② 仮ピン専用レイヤーグループ
  if (!window.tempFishPinLayer) {
    window.tempFishPinLayer = L.layerGroup().addTo(window.map);
  } else {
    window.tempFishPinLayer.clearLayers();
    if (!window.map.hasLayer(window.tempFishPinLayer)) {
      window.tempFishPinLayer.addTo(window.map);
    }
  }

  const basePoint = centerLatLng && centerLatLng.lat != null && centerLatLng.lng != null
    ? L.latLng(centerLatLng.lat, centerLatLng.lng)
    : window.map.getCenter();

  const approvedIds = new Set();

  // ==========================================
  // 1. 本採用ピンの描画 (approvedPinPane / 非インタラクティブ)
  // ==========================================
  const approvedList = Array.isArray(window.approvedUserPins) ? window.approvedUserPins : [];
  approvedList.forEach(pin => {
    if (!pin) return;
    const lat = Number(pin.lat);
    const lng = Number(pin.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

    if (pin.id) approvedIds.add(pin.id);
    if (basePoint && basePoint.distanceTo(L.latLng(lat, lng)) > radiusMeters) return;

    const safeFish = String(pin.fish || '').replace(/[<>&"']/g, '');
    if (!safeFish) return;

    const marker = L.marker([lat, lng], {
      icon: L.divIcon({
        className: 'fish-label',
        html: `<span class="fish-text approved-fish">${safeFish}</span>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0]
      }),
      pane: 'approvedPinPane',
      interactive: false,
      keyboard: false
    });

    marker.addTo(window.userApprovedPinLayer);
  });

  // ==========================================
  // 2. 仮ピンの描画 (tempPinPane / 独立レイヤー＆確実ポップアップ)
  // ==========================================
  const tempList = loadTempPinsCache();
  const myIdentity = getMyUuid();
  const now = Date.now();
  const ONE_HOUR_MS = 60 * 60 * 1000;

  tempList.forEach(pin => {
    if (!pin) return;
    if (pin.id && approvedIds.has(pin.id)) return;

    const lat = Number(pin.lat);
    const lng = Number(pin.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

    if (basePoint && basePoint.distanceTo(L.latLng(lat, lng)) > radiusMeters) return;

    const goodList = Array.isArray(pin.good) ? pin.good : [];
    const badList  = Array.isArray(pin.bad)  ? pin.bad  : [];

    if (badList.length >= 10) return;

    // 自分の投稿または1時間経過後のみ表示
    const isMine = isMatchingIdentity(pin.uuid, myIdentity);
    const isOneHourPassed = (now - Number(pin.time || 0)) >= ONE_HOUR_MS;
    if (!isMine && !isOneHourPassed) return;

    const safeFish = String(pin.fish || '').replace(/[<>&"']/g, '');
    if (!safeFish) return;

    const tempMarker = L.marker([lat, lng], {
      icon: L.divIcon({
        className: 'temp-pin-wrapper fish-label',
        html: `<span class="fish-text temp-fish">${safeFish}</span>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0]
      }),
      pane: 'tempPinPane',
      interactive: true,
      bubblingMouseEvents: false,
      keyboard: false
    });

    tempMarker.on('add', () => {
      const el = tempMarker.getElement();
      const hitEl = el ? el.querySelector('.temp-fish') : null;
      if (!hitEl) return;

      L.DomEvent.disableClickPropagation(hitEl);
      L.DomEvent.disableScrollPropagation(hitEl);

      L.DomEvent.on(hitEl, 'click', (ev) => {
        L.DomEvent.stop(ev);
        if (!window.map || !window._isTempPinLayerVisible) return;

        window._activeTempPinPopup = L.popup({
          className: 'temp-vote-leaflet-popup',
          offset: [0, -4],
          closeButton: false,
          autoPanPadding: [16, 16]
        })
          .setLatLng([lat, lng])
          .setContent(createTempPinVotePopup(pin))
          .openOn(window.map);
      });
    });

    tempMarker.addTo(window.tempFishPinLayer);
  });
};

// ポップアップ生成: テキスト情報一切なし、👍(カウント数) 👎(カウント数) の横並びのみ（自身のIP+UUIDと同じであれば「いいね」押下不可）
function createTempPinVotePopup(pin) {
  const myIdentity = getMyUuid();
  const goodList = Array.isArray(pin.good) ? pin.good : [];
  const badList  = Array.isArray(pin.bad)  ? pin.bad  : [];

  // 自身のIP+UUIDと同一かチェック
  const isMine = isMatchingIdentity(pin.uuid, myIdentity);
  const alreadyGood = goodList.some(u => isMatchingIdentity(u, myIdentity));
  const alreadyBad  = badList.some(u => isMatchingIdentity(u, myIdentity));
  const isSettled   = (goodList.length >= 10 || badList.length >= 10);

  // いいねボタン: 自身の投稿である場合(isMine)、すでに評価済みの場合、決着済みなら押せない
  const canGood = !isMine && !alreadyGood && !alreadyBad && !isSettled;
  // バッドボタン: すでに評価済みまたは決着済みなら押せない
  const canBad  = !alreadyGood && !alreadyBad && !isSettled;

  const wrap = document.createElement('div');
  wrap.className = 'temp-pin-popup';
  wrap.innerHTML = `
    <button type="button" class="temp-vote-btn btn-vote-good" ${canGood ? '' : 'disabled'}>👍(${goodList.length})</button>
    <button type="button" class="temp-vote-btn btn-vote-bad" ${canBad ? '' : 'disabled'}>👎(${badList.length})</button>
  `;

  L.DomEvent.disableClickPropagation(wrap);

  const goodBtn = wrap.querySelector('.btn-vote-good');
  const badBtn  = wrap.querySelector('.btn-vote-bad');

  if (canGood && goodBtn) {
    goodBtn.addEventListener('click', (e) => {
      L.DomEvent.stop(e);
      submitTempPinVote(pin.id, 'good');
    });
  }
  if (canBad && badBtn) {
    badBtn.addEventListener('click', (e) => {
      L.DomEvent.stop(e);
      submitTempPinVote(pin.id, 'bad');
    });
  }

  return wrap;
}

// いいね / バッド投票送信
async function submitTempPinVote(pinId, voteType) {
  const pins = loadTempPinsCache();
  const targetPin = pins.find(p => p && p.id === pinId);
  if (!targetPin) return;

  const myIdentity = window._cachedUserIdentity || (await ensureUserIdentityAsync());

  if (!Array.isArray(targetPin.good)) targetPin.good = [];
  if (!Array.isArray(targetPin.bad)) targetPin.bad = [];

  if (
    targetPin.good.some(u => isMatchingIdentity(u, myIdentity)) ||
    targetPin.bad.some(u => isMatchingIdentity(u, myIdentity))
  ) {
    return;
  }

  if (voteType === 'good') {
    if (isMatchingIdentity(targetPin.uuid, myIdentity)) return; // 自身のピンにはいいね不可
    targetPin.good.push(myIdentity);
  } else if (voteType === 'bad') {
    targetPin.bad.push(myIdentity);
  }
  saveTempPinsCache(pins);

  if (window.map && window._activeTempPinPopup) {
    window.map.closePopup(window._activeTempPinPopup);
    window._activeTempPinPopup = null;
  }
  window.renderUserAndTempPins();

  try {
    await fetch(GAS_TEMP_PIN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({
        action: 'vote',
        id: pinId,
        voteType: voteType,
        uuid: myIdentity
      })
    });
  } catch (err) {
    console.error('投票送信エラー:', err);
  }
}

// グローバル公開（他ファイル・フォールバックからの参照互換）
window.showFishPopup = showFishPopup;
window.showFishMarkers = showFishMarkers;
window.createWeekItem = createWeekItem;
window.resetWeatherUI = resetWeatherUI;
window.removeWeekItem = removeWeekItem;
window.createHourlyWeather = createHourlyWeather;
window.createTideGraph = createTideGraph;
window.renderSpotWeatherV2 = renderSpotWeatherV2;
window.renderSpotHourlyV2 = renderSpotHourlyV2;
window.clearSpotWeatherV2 = clearSpotWeatherV2;
window.decode1DPolyline = decode1DPolyline;
window.loadPrefTideV2 = loadPrefTideV2;
window.getSpotTideDaysV2 = getSpotTideDaysV2;
window.updateTideToggleBtnLabel = updateTideToggleBtnLabel;
window.ensureSeafloorToggleBtn = ensureSeafloorToggleBtn;
window.toggleSeafloorMode = toggleSeafloorMode;
window.ensureFishToggleBtn = ensureFishToggleBtn;
window.toggleFishMarkersVisible = toggleFishMarkersVisible;
window.ensureTideToggleBtn = ensureTideToggleBtn;
window.toggleTideGraphMode = toggleTideGraphMode;
window.shouldShowSpotTideCta = shouldShowSpotTideCta;
window.syncSpotTideCtaButton = syncSpotTideCtaButton;
window.hideSpotTideCtaButton = hideSpotTideCtaButton;
window.openTideGraphFromCta = openTideGraphFromCta;
window.openTideGraphOverlay = openTideGraphOverlay;
window.closeTideGraphOverlay = closeTideGraphOverlay;
window.calcAccessInfo = calcAccessInfo;
window.renderShopSection = renderShopSection;
window.loadCompiledCatchData = loadCompiledCatchData;
window.loadPrefSpotSnsCatchJson = loadPrefSpotSnsCatchJson;
window.renderSpotSnsCatchSection = renderSpotSnsCatchSection;
window.renderRecentCatches = renderRecentCatches;
window.clearAccessInfo = clearAccessInfo;
window.resetSpotLayers = resetSpotLayers;
window.clearSpotUI = clearSpotUI;
window.buildSpotRestoreObject = buildSpotRestoreObject;
window.waitAndRenderSpotDetails = waitAndRenderSpotDetails;
window.loadICData = loadICData;
window.renderFishSection = renderFishSection;
window.syncSpotFishMethodsLine = syncSpotFishMethodsLine;
window.startZoomGuard = startZoomGuard;
window.isZoomGuardFailed = isZoomGuardFailed;
window.stopZoomGuard = stopZoomGuard;
window.togglePostMode = togglePostMode;
// ============================================================================
// ★ スポット詳細画面：下部アクションバー（履歴SVG ＋ シェアSVG）＆ 閲覧履歴モーダル
//    配置：#fishing-recommend-section の直下 ／ .spot-back-to-area-wrap の直上（右揃え）
//    ※ 地図遷移・表示ロジック（spot_management / zoomToSpot）には一切介入しない
// ============================================================================
const SPOT_HISTORY_STORAGE_KEY = 'tsuriiko_spot_history_v1';
const SPOT_HISTORY_MAX_STORED = 6;
const SPOT_HISTORY_MAX_DISPLAY = 5;

window._shareScriptPromise = null;
let _historySavedMapState = null;
let _historyUnlockMapTimer = null;
let _spotActionBarAlignTimer = null;

function loadSpotShareModule() {
  if (typeof window.openSpotShareModal === 'function') {
    return Promise.resolve();
  }
  if (window._shareScriptPromise) {
    return window._shareScriptPromise;
  }
  window._shareScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/js/share.js';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = (err) => {
      window._shareScriptPromise = null;
      reject(err);
    };
    document.head.appendChild(script);
  });
  return window._shareScriptPromise;
}

function readSpotHistoryList() {
  try {
    const raw = localStorage.getItem(SPOT_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function writeSpotHistoryList(list) {
  try {
    localStorage.setItem(SPOT_HISTORY_STORAGE_KEY, JSON.stringify(list));
  } catch (e) {}
}

function resolveSpotHistoryEntry(spot) {
  if (!spot || !spot.name) return null;

  const dictEntry =
    typeof getSpotDictionaryEntry === 'function' ? getSpotDictionaryEntry(spot) : null;
  const prefCode = String(
    spot._prefCode ||
      (spot.areaId ? String(spot.areaId).split('_')[0] : '') ||
      window.currentPref ||
      ''
  ).trim();
  const spotId = String(spot.individualId || spot.id || '').trim();
  const areaId = String(spot.areaId || window.currentAreaId || '').trim();

  const urlParams = new URLSearchParams(window.location.search);
  const regionName = urlParams.get('region') || '関東地方';
  const prefName = String(
    (window.prefData && window.prefData.notes) ||
      (dictEntry && dictEntry.addressRegion) ||
      urlParams.get('pref') ||
      ''
  ).trim();

  let areaName = '';
  if (Array.isArray(window.areaData) && areaId) {
    const parentArea = window.areaData.find(
      a =>
        String(a.areaId + '_' + a.individualId) === areaId ||
        areaId.endsWith(String(a.individualId))
    );
    if (parentArea && parentArea.name) {
      areaName = String(parentArea.name).trim();
    }
  }
  if (!areaName && dictEntry && dictEntry.regionalName) {
    areaName = String(dictEntry.regionalName).trim();
  }
  if (!areaName && urlParams.get('area')) {
    areaName = String(urlParams.get('area')).trim();
  }

  const nextParams = new URLSearchParams();
  if (regionName) nextParams.set('region', regionName);
  if (prefName) nextParams.set('pref', prefName);
  if (areaName) nextParams.set('area', areaName);
  nextParams.set('spot', String(spot.name).trim());

  const spotUrl = prefName
    ? `/?${nextParams.toString()}`
    : `${window.location.pathname || '/'}${window.location.search || ''}`;

  return {
    prefCode,
    prefName,
    areaId,
    areaName,
    spotId,
    spotName: String(spot.name).trim(),
    url: spotUrl,
    visitedAt: Date.now()
  };
}

function isSameSpotHistoryEntry(a, b) {
  if (!a || !b) return false;
  if (a.prefCode && b.prefCode && a.spotId && b.spotId) {
    return String(a.prefCode) === String(b.prefCode) && String(a.spotId) === String(b.spotId);
  }
  return (
    String(a.spotName || '') === String(b.spotName || '') &&
    String(a.prefName || '') === String(b.prefName || '')
  );
}

function recordSpotHistory(spot) {
  const entry = resolveSpotHistoryEntry(spot);
  if (!entry || !entry.spotName) return;

  const list = readSpotHistoryList();
  const filtered = list.filter(item => !isSameSpotHistoryEntry(item, entry));
  filtered.unshift(entry);
  writeSpotHistoryList(filtered.slice(0, SPOT_HISTORY_MAX_STORED));
}

function placeSpotActionBar(bar) {
  if (!bar) return;

  const relatedWrap = document.getElementById('spot-related-articles-wrap');
  const backWrap = document.querySelector('.spot-back-to-area-wrap');
  const anchorEl = relatedWrap || backWrap;
  const recSection = document.getElementById('fishing-recommend-section');
  const accessBox = document.getElementById('accessInfoBox');

  if (anchorEl && anchorEl.parentNode) {
    if (bar.nextElementSibling !== anchorEl) {
      anchorEl.parentNode.insertBefore(bar, anchorEl);
    }
    return;
  }

  if (recSection && recSection.parentNode) {
    if (recSection.nextElementSibling !== bar) {
      recSection.insertAdjacentElement('afterend', bar);
    }
    return;
  }

  if (accessBox && accessBox.parentNode) {
    if (accessBox.nextElementSibling !== bar) {
      accessBox.insertAdjacentElement('afterend', bar);
    }
  }
}

function ensureSpotActionBar() {
  let bar = document.getElementById('spot-action-bar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'spot-action-bar';
    bar.className = 'spot-action-bar';
    bar.style.display = 'none';
    bar.innerHTML = `
      <button type="button" id="spot-history-btn" class="spot-action-icon-btn" aria-label="閲覧履歴を表示" title="閲覧履歴">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#191970" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M3 12a9 9 0 1 0 3-6.7L3 8"/>
          <path d="M3 3v5h5"/>
          <path d="M12 7v5l3 2"/>
        </svg>
      </button>
      <button type="button" id="spot-share-btn" class="spot-action-icon-btn" aria-label="釣行予報を画像保存・シェア" title="予報カードを保存・シェア">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#191970" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/>
          <polyline points="16 6 12 2 8 6"/>
          <line x1="12" y1="2" x2="12" y2="15"/>
        </svg>
      </button>
    `;

    const historyBtn = bar.querySelector('#spot-history-btn');
    if (historyBtn) {
      historyBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openSpotHistoryModal();
      });
    }

    const shareBtn = bar.querySelector('#spot-share-btn');
    if (shareBtn) {
      shareBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        try {
          await loadSpotShareModule();
          if (typeof window.openSpotShareModal === 'function') {
            window.openSpotShareModal();
          }
        } catch (err) {
          console.error('share.js ロード失敗:', err);
        }
      });
    }
  }

  placeSpotActionBar(bar);
  return bar;
}

function showSpotActionBar() {
  const bar = ensureSpotActionBar();
  if (!bar) return;
  placeSpotActionBar(bar);
  bar.style.display = 'flex';
  if (_spotActionBarAlignTimer) {
    clearTimeout(_spotActionBarAlignTimer);
  }
  _spotActionBarAlignTimer = setTimeout(() => {
    _spotActionBarAlignTimer = null;
    const curBar = document.getElementById('spot-action-bar');
    if (curBar && curBar.style.display !== 'none') {
      placeSpotActionBar(curBar);
    }
  }, 250);
}

function hideSpotActionBar() {
  if (_spotActionBarAlignTimer) {
    clearTimeout(_spotActionBarAlignTimer);
    _spotActionBarAlignTimer = null;
  }
  const bar = document.getElementById('spot-action-bar');
  if (bar) {
    bar.style.display = 'none';
  }
  closeSpotHistoryModal();
}

function lockMapForHistoryModal() {
  if (_historyUnlockMapTimer) {
    clearTimeout(_historyUnlockMapTimer);
    _historyUnlockMapTimer = null;
  }
  const map = window.map;
  if (!map) return;

  if (!_historySavedMapState) {
    _historySavedMapState = {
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

function unlockMapForHistoryModal() {
  const map = window.map;
  const prev = _historySavedMapState;
  _historySavedMapState = null;
  if (!map || !prev) return;

  if (prev.dragging && map.dragging) map.dragging.enable();
  if (prev.touchZoom && map.touchZoom) map.touchZoom.enable();
  if (prev.scrollWheelZoom && map.scrollWheelZoom) map.scrollWheelZoom.enable();
  if (prev.doubleClickZoom && map.doubleClickZoom) map.doubleClickZoom.enable();
  if (prev.boxZoom && map.boxZoom) map.boxZoom.enable();
  if (prev.keyboard && map.keyboard) map.keyboard.enable();
  if (prev.tap && map.tap) map.tap.enable();
}

function ensureSpotHistoryModalDom() {
  let modal = document.getElementById('spotHistoryModal');
  if (modal) return modal;

  modal = document.createElement('div');
  modal.id = 'spotHistoryModal';
  modal.className = 'modal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', '最近見た釣り場');
  modal.innerHTML = `
    <div class="modal-content">
      <div id="spotHistoryList" class="spot-history-list"></div>
    </div>
  `;
  document.body.appendChild(modal);

  const modalContent = modal.querySelector('.modal-content');
  if (modalContent) {
    ['touchstart', 'touchmove', 'touchend', 'wheel', 'mousedown', 'click'].forEach(evName => {
      modalContent.addEventListener(evName, (e) => {
        e.stopPropagation();
      }, { passive: true });
    });
  }

  modal.addEventListener('touchstart', (e) => {
    e.stopPropagation();
  }, { passive: true });

  modal.addEventListener('touchmove', (e) => {
    if (e.target === modal) e.preventDefault();
    e.stopPropagation();
  }, { passive: false });

  modal.addEventListener('wheel', (e) => {
    if (e.target === modal) e.preventDefault();
    e.stopPropagation();
  }, { passive: false });

  modal.addEventListener('mousedown', (e) => {
    e.stopPropagation();
  });

  modal.addEventListener('click', (e) => {
    e.stopPropagation();
    if (e.target === modal) {
      e.preventDefault();
      closeSpotHistoryModal();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.style.display === 'block') {
      closeSpotHistoryModal();
    }
  });

  return modal;
}

function openSpotHistoryModal() {
  const modal = ensureSpotHistoryModalDom();
  const listEl = document.getElementById('spotHistoryList');
  if (!listEl) return;

  const activeSpot = typeof getCurrentActiveSpotObj === 'function' ? getCurrentActiveSpotObj() : null;
  const activeEntry = activeSpot ? resolveSpotHistoryEntry(activeSpot) : null;

  const rawList = readSpotHistoryList();
  const displayList = rawList
    .filter(item => item && item.spotName && item.url && !isSameSpotHistoryEntry(item, activeEntry))
    .slice(0, SPOT_HISTORY_MAX_DISPLAY);

  if (displayList.length === 0) {
    listEl.innerHTML = `<div class="spot-history-empty">まだ他に閲覧した釣り場はありません</div>`;
  } else {
    listEl.innerHTML = displayList
      .map(item => {
        const subText = [item.prefName, item.areaName].filter(Boolean).join('・');
        return `
          <a class="spot-history-item" href="${escapeSpotHtml(item.url)}">
            <span class="spot-history-text">
              <span class="spot-history-name">${escapeSpotHtml(item.spotName)}</span>
              ${subText ? `<span class="spot-history-sub">${escapeSpotHtml(subText)}</span>` : ''}
            </span>
            <span class="spot-history-arrow" aria-hidden="true">›</span>
          </a>
        `;
      })
      .join('');
  }

  const content = modal.querySelector('.modal-content');
  if (content) content.scrollTop = 0;

  lockMapForHistoryModal();
  modal.style.display = 'block';
  document.documentElement.classList.add('is-modal-open');
}

function closeSpotHistoryModal() {
  const modal = document.getElementById('spotHistoryModal');
  if (!modal || modal.style.display !== 'block') return;

  modal.style.display = 'none';
  if (_historyUnlockMapTimer) {
    clearTimeout(_historyUnlockMapTimer);
  }
  _historyUnlockMapTimer = setTimeout(() => {
    _historyUnlockMapTimer = null;
    document.documentElement.classList.remove('is-modal-open');
    unlockMapForHistoryModal();
  }, 120);
}

window.ensureSpotActionBar = ensureSpotActionBar;
window.showSpotActionBar = showSpotActionBar;
window.hideSpotActionBar = hideSpotActionBar;
window.recordSpotHistory = recordSpotHistory;
window.openSpotHistoryModal = openSpotHistoryModal;
window.closeSpotHistoryModal = closeSpotHistoryModal;
// ============================================================================
// ★ スポット詳細画面：周辺の釣り場スポットリンクカード
//    ・配置：#accessInfoBox 直下 ／ #fishing-recommend-section 直上
//    ・抽出：同県内（エリア跨ぎ可）・zoom値あり限定
//            10km以内を近い順に最大2件（0件の場合のみ県内最寄り1件）
//    ・描画：外枠・正規リンク・テキストDOMは0ms先行確定＋辞書到着で自動更新
//    ・タイル：戻るボタン等のフェードイン後に通常ブラウザのみ読込開始
//            （中心タイル1枚表示＋周辺2×2の残り3枚＝計4枚をキャッシュ先読み／BOT時はスキップ）
// ============================================================================
const NEARBY_SPOT_MAX_DIST_METERS = 10000;
const NEARBY_SPOT_MAX_COUNT = 2;
const NEARBY_SPOT_HEADING_TEXT = '周辺の釣り場スポット';
const NEARBY_SPOT_TILE_URLS_FALLBACK = {
  ort: 'https://cyberjapandata.gsi.go.jp/xyz/ort/{z}/{x}/{y}.jpg',
  airphoto: 'https://cyberjapandata.gsi.go.jp/xyz/airphoto/{z}/{x}/{y}.png',
  rinya: 'https://cyberjapandata.gsi.go.jp/xyz/rinya_m/{z}/{x}/{y}.png',
  photo: 'https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg'
};

window._nearbySpotsGen = window._nearbySpotsGen || 0;
window._nearbySpotsState = window._nearbySpotsState || {
  spotKey: '',
  gen: 0,
  tilesUnlocked: false,
  tilesLoaded: false,
  items: []
};
window._preloadedNearbySpotTiles = window._preloadedNearbySpotTiles || new Set();

function getNearbySpotKey(spot) {
  if (!spot) return '';
  const prefCode = String(
    spot._prefCode ||
      (spot.areaId ? String(spot.areaId).split('_')[0] : '') ||
      window.currentPref ||
      ''
  ).trim();
  const areaId = String(spot.areaId || window.currentAreaId || '').trim();
  const indivId = String(spot.individualId || spot.id || '').trim();
  const name = String(spot.name || '').trim();
  return `${prefCode}|${areaId}|${indivId}|${name}`;
}

function buildNearbySpotTileData(spot) {
  const lat = Number(spot && spot.lat);
  const lng = Number(spot && spot.lng);
  const rawZoom = Number(spot && spot.zoom);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(rawZoom)) return null;

  const typeParts = String((spot && spot.type) || '').split('$');
  const isSpecial = typeParts.includes('special');
  const tileUrls = window.TILE_URLS || NEARBY_SPOT_TILE_URLS_FALLBACK;

  let baseTileUrl;
  let isOrt = false;
  if (typeParts.includes('ort')) {
    baseTileUrl = tileUrls.ort || NEARBY_SPOT_TILE_URLS_FALLBACK.ort;
    isOrt = true;
  } else if (typeParts.includes('airphoto')) {
    baseTileUrl = tileUrls.airphoto || NEARBY_SPOT_TILE_URLS_FALLBACK.airphoto;
  } else if (typeParts.includes('rinya')) {
    baseTileUrl = tileUrls.rinya || NEARBY_SPOT_TILE_URLS_FALLBACK.rinya;
  } else {
    baseTileUrl = tileUrls.photo || NEARBY_SPOT_TILE_URLS_FALLBACK.photo;
  }

  const targetZoom = isSpecial ? 14 : (rawZoom < 14 ? 14 : rawZoom);
  const fetchZoom = Math.min(18, Math.ceil(targetZoom));

  const n = Math.pow(2, fetchZoom);
  const exactX = ((lng + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  const exactY = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;

  const tileX = Math.floor(exactX);
  const tileY = Math.floor(exactY);

  const offsetXPercent = Math.round((exactX - tileX) * 100);
  const offsetYPercent = Math.round((exactY - tileY) * 100);

  const baseUrl = baseTileUrl.replace('{z}', fetchZoom);
  const thumbUrl = baseUrl.replace('{x}', tileX).replace('{y}', tileY);

  let fallbackThumbUrl = '';
  if (!isOrt) {
    const ortTemplate = tileUrls.ort || NEARBY_SPOT_TILE_URLS_FALLBACK.ort;
    fallbackThumbUrl = ortTemplate
      .replace('{z}', fetchZoom)
      .replace('{x}', tileX)
      .replace('{y}', tileY);
  }

  // 中心タイル(1枚目) + 周辺2×2の残り3枚 ＝ 計4枚を遷移先キャッシュとして先読み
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
    fallbackThumbUrl,
    objectPosition: `${offsetXPercent}% ${offsetYPercent}%`,
    preloadUrls
  };
}

function resolveNearbyRegionAndPrefNames() {
  const params = new URLSearchParams(window.location.search);
  const rawRegion = String(
    (window.regionData && window.regionData.name) ||
      params.get('region') ||
      '関東地方'
  ).trim();
  const regionName =
    !rawRegion || rawRegion.toUpperCase() === 'KANTO' ? '関東地方' : rawRegion;

  const prefName = String(
    (window.prefData && window.prefData.notes) ||
      params.get('pref') ||
      ''
  ).trim();

  return { regionName, prefName };
}

function buildNearbyAreaNameMap() {
  const map = Object.create(null);
  const areas = Array.isArray(window.areaData) ? window.areaData : [];
  for (let i = 0; i < areas.length; i++) {
    const a = areas[i];
    if (!a || !a.name) continue;
    const name = String(a.name).trim();
    if (!name) continue;
    const indiv = a.individualId != null ? String(a.individualId).trim() : '';
    const parent = a.areaId != null ? String(a.areaId).trim() : '';
    if (parent && indiv) {
      map[`${parent}_${indiv}`] = name;
    }
    if (indiv) {
      map[indiv] = name;
    }
  }
  return map;
}

function resolveNearbySpotAreaName(cand, areaNameMap) {
  const areaIdStr = String((cand && cand.areaId) || '').trim();
  if (!areaIdStr) return '';
  if (areaNameMap[areaIdStr]) return areaNameMap[areaIdStr];
  const lastUnderscore = areaIdStr.lastIndexOf('_');
  if (lastUnderscore !== -1) {
    const tail = areaIdStr.slice(lastUnderscore + 1);
    if (areaNameMap[tail]) return areaNameMap[tail];
  }
  return '';
}

function selectNearbySpotsForCard(currentSpot) {
  if (!currentSpot) return [];
  const baseLat = Number(currentSpot.lat);
  const baseLng = Number(currentSpot.lng);
  if (!Number.isFinite(baseLat) || !Number.isFinite(baseLng)) return [];

  const allSpots = Array.isArray(window.spotData) ? window.spotData : [];
  if (allSpots.length === 0) return [];

  const { regionName, prefName } = resolveNearbyRegionAndPrefNames();
  if (!prefName) return [];

  const areaNameMap = buildNearbyAreaNameMap();
  const curIndivId = String(currentSpot.individualId || currentSpot.id || '').trim();
  const curAreaId = String(currentSpot.areaId || '').trim();
  const curName = String(currentSpot.name || '').trim();

  const candidates = [];
  const seenKeys = new Set();

  for (let i = 0; i < allSpots.length; i++) {
    const cand = allSpots[i];
    if (!cand || !cand.name) continue;

    // ズーム値あり（個別ページが存在するスポット）のみ対象
    if (cand.zoom == null || String(cand.zoom).trim() === '' || !Number.isFinite(Number(cand.zoom))) {
      continue;
    }

    const cLat = Number(cand.lat);
    const cLng = Number(cand.lng);
    if (!Number.isFinite(cLat) || !Number.isFinite(cLng)) continue;

    const cIndivId = String(cand.individualId || cand.id || '').trim();
    const cAreaId = String(cand.areaId || '').trim();
    const cName = String(cand.name || '').trim();

    // 現在表示中スポット自身を除外
    if (curIndivId && cIndivId && curIndivId === cIndivId && (!curAreaId || !cAreaId || curAreaId === cAreaId)) {
      continue;
    }
    if (cName === curName && Math.abs(cLat - baseLat) < 0.0001 && Math.abs(cLng - baseLng) < 0.0001) {
      continue;
    }

    const areaName = resolveNearbySpotAreaName(cand, areaNameMap);
    if (!areaName) continue;

    const dedupKey = `${cAreaId}|${cName}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    const distMeters = calcDistanceMeters(baseLat, baseLng, cLat, cLng);
    if (!Number.isFinite(distMeters)) continue;

    const tileInfo = buildNearbySpotTileData(cand);
    if (!tileInfo || !tileInfo.thumbUrl) continue;

    const params = new URLSearchParams();
    params.set('region', regionName);
    params.set('pref', prefName);
    params.set('area', areaName);
    params.set('spot', cName);

    candidates.push({
      spot: cand,
      spotName: cName,
      areaName,
      href: `/?${params.toString()}`,
      distMeters,
      tileInfo
    });
  }

  if (candidates.length === 0) return [];
  candidates.sort((a, b) => a.distMeters - b.distMeters);

  // 10km以内があれば近い順に最大2件、0件の場合のみ同県内で最も近い1件
  const within10km = candidates.filter(c => c.distMeters <= NEARBY_SPOT_MAX_DIST_METERS);
  if (within10km.length > 0) {
    return within10km.slice(0, NEARBY_SPOT_MAX_COUNT);
  }
  return candidates.slice(0, 1);
}

function buildNearbySpotCardTextHtml(item) {
  const dictEntry =
    typeof getSpotDictionaryEntry === 'function' ? getSpotDictionaryEntry(item.spot) : null;

  const waterName = dictEntry && dictEntry.waterName ? String(dictEntry.waterName).trim() : '';
  const regionalName = dictEntry && dictEntry.regionalName ? String(dictEntry.regionalName).trim() : '';
  const waterRegionalText = [waterName, regionalName].filter(Boolean).join(' ');
  const topMetaText = dictEntry ? waterRegionalText : item.areaName;

  let altText = '';
  if (dictEntry && dictEntry.alternateName) {
    altText = Array.isArray(dictEntry.alternateName)
      ? dictEntry.alternateName.map(a => String(a).trim()).filter(Boolean).join('・')
      : String(dictEntry.alternateName).trim();
  }
  const coopText =
    dictEntry && dictEntry.fishingCooperative ? String(dictEntry.fishingCooperative).trim() : '';

  const topMetaHtml = topMetaText
    ? `<div class="spot-nearby-water-regional">${escapeSpotHtml(topMetaText)}</div>`
    : '';

  const subParts = [];
  if (altText) {
    subParts.push(`<span class="spot-nearby-alt-name">${escapeSpotHtml(altText)}</span>`);
  }
  if (coopText) {
    subParts.push(`<span class="spot-nearby-coop-name">${escapeSpotHtml(coopText)}</span>`);
  }
  const subMetaHtml =
    subParts.length > 0 ? `<div class="spot-nearby-sub-meta">${subParts.join('')}</div>` : '';

  return `${topMetaHtml}<h3 class="spot-nearby-title">${escapeSpotHtml(item.spotName)}</h3>${subMetaHtml}`;
}

function ensureNearbySpotsContainer() {
  let container = document.getElementById('spot-nearby-section');
  if (!container) {
    const accessBox = document.getElementById('accessInfoBox');
    if (!accessBox || !accessBox.parentNode) return null;
    container = document.createElement('aside');
    container.id = 'spot-nearby-section';
    container.className = 'spot-nearby-section';
    container.setAttribute('aria-label', NEARBY_SPOT_HEADING_TEXT);
    container.style.display = 'none';
    accessBox.insertAdjacentElement('afterend', container);
  }
  return container;
}

function renderNearbySpotsSection(spot) {
  const container = ensureNearbySpotsContainer();
  if (!container) return;

  if (!spot || !spot.lat || !spot.lng) {
    clearNearbySpotsSection();
    return;
  }

  const spotKey = getNearbySpotKey(spot);
  const st = window._nearbySpotsState;

  // 同じスポットが既に描画済みなら、サムネイル枠を維持したままテキスト部（逆引き辞書反映）だけ更新
  if (
    st &&
    st.spotKey === spotKey &&
    Array.isArray(st.items) &&
    st.items.length > 0 &&
    container.dataset.spotKey === spotKey &&
    container.querySelector('.spot-nearby-card')
  ) {
    const textEls = container.querySelectorAll('.spot-nearby-text');
    if (textEls.length === st.items.length) {
      st.items.forEach((item, idx) => {
        textEls[idx].innerHTML = buildNearbySpotCardTextHtml(item);
      });
      container.style.display = 'block';
      return;
    }
  }

  const selected = selectNearbySpotsForCard(spot);
  if (selected.length === 0) {
    clearNearbySpotsSection();
    return;
  }

  const wasUnlockedForSameSpot = !!(st && st.spotKey === spotKey && st.tilesUnlocked);
  const nextGen = ++window._nearbySpotsGen;

  window._nearbySpotsState = {
    spotKey,
    gen: nextGen,
    tilesUnlocked: wasUnlockedForSameSpot,
    tilesLoaded: false,
    items: selected
  };

  const cardsHtml = selected
    .map((item, idx) => {
      const textHtml = buildNearbySpotCardTextHtml(item);
      return `
        <a href="${escapeSpotHtml(item.href)}" class="menu-card spot-nearby-card" data-nearby-idx="${idx}">
          <div class="menu-thumb spot-nearby-thumb" data-nearby-thumb-idx="${idx}"></div>
          <div class="menu-text spot-nearby-text">
            ${textHtml}
          </div>
        </a>
      `;
    })
    .join('');

  container.dataset.spotKey = spotKey;
  container.innerHTML = `
    <h2 class="spot-nearby-heading">${escapeSpotHtml(NEARBY_SPOT_HEADING_TEXT)}</h2>
    <div class="spot-nearby-list">${cardsHtml}</div>
  `;
  container.style.display = 'block';

  // 既にこのスポットでフェードイン後タイル読込が解禁済みであれば即座にタイルを流し込む
  if (wasUnlockedForSameSpot) {
    loadNearbySpotTiles(spot);
  }
}

function loadNearbySpotTiles(spot) {
  // BOTクロール時はタイル通信を完全にスキップ（外枠＋リンクDOM＋テキストのみ）
  if (typeof window.isSearchBot === 'function' && window.isSearchBot()) {
    return;
  }

  const st = window._nearbySpotsState;
  const container = document.getElementById('spot-nearby-section');
  if (!st || !container || container.style.display === 'none') return;

  const targetKey = spot ? getNearbySpotKey(spot) : st.spotKey;
  if (!targetKey || st.spotKey !== targetKey) return;

  st.tilesUnlocked = true;
  if (st.tilesLoaded) return;

  // スポット画面から離脱済みなら読み込みを中止
  if (typeof window.isSpotScreen === 'function' && !window.isSpotScreen()) return;
  if (spot && spot.individualId != null && window.currentSpotId && String(window.currentSpotId) !== String(spot.individualId)) {
    return;
  }

  const items = Array.isArray(st.items) ? st.items : [];
  if (items.length === 0) return;

  st.tilesLoaded = true;
  const currentGen = st.gen;

  items.forEach((item, idx) => {
    if (window._nearbySpotsGen !== currentGen) return;
    const tileInfo = item && item.tileInfo;
    if (!tileInfo || !tileInfo.thumbUrl) return;

    const thumbBox = container.querySelector(`.spot-nearby-thumb[data-nearby-thumb-idx="${idx}"]`);
    if (thumbBox && !thumbBox.querySelector('img.spot-nearby-thumb-img')) {
      const img = document.createElement('img');
      img.className = 'spot-nearby-thumb-img';
      img.alt = `${item.spotName}の航空写真`;
      img.decoding = 'async';
      try { img.setAttribute('fetchpriority', 'low'); } catch (e) {}
      if (tileInfo.objectPosition) {
        img.style.objectPosition = tileInfo.objectPosition;
      }

      const markLoaded = () => {
        if (window._nearbySpotsGen !== currentGen) return;
        img.classList.add('is-loaded');
      };
      img.addEventListener('load', markLoaded, { once: true });
      if (tileInfo.fallbackThumbUrl) {
        img.addEventListener('error', function onErr() {
          img.removeEventListener('error', onErr);
          if (window._nearbySpotsGen !== currentGen) return;
          img.src = tileInfo.fallbackThumbUrl;
        }, { once: true });
      }

      img.src = tileInfo.thumbUrl;
      if (img.complete && img.naturalWidth > 0) {
        img.classList.add('is-loaded');
      }

      const attrSpan = document.createElement('span');
      attrSpan.className = 'spot-nearby-attribution';
      attrSpan.textContent = 'Leaflet | © 国土地理院';

      thumbBox.innerHTML = '';
      thumbBox.appendChild(img);
      thumbBox.appendChild(attrSpan);
    }

    // 周辺2×2の残り3枚もバックグラウンドでキャッシュ先読み（中心1枚＋残り3枚＝計4枚）
    const preloadUrls = Array.isArray(tileInfo.preloadUrls) ? tileInfo.preloadUrls : [];
    preloadUrls.forEach(u => {
      if (!u || window._nearbySpotsGen !== currentGen) return;
      if (window._preloadedNearbySpotTiles.has(u)) return;
      window._preloadedNearbySpotTiles.add(u);
      const preloadImg = new Image();
      preloadImg.decoding = 'async';
      try { preloadImg.setAttribute('fetchpriority', 'low'); } catch (e) {}
      preloadImg.src = u;
    });
  });
}

function clearNearbySpotsSection() {
  window._nearbySpotsGen = (window._nearbySpotsGen || 0) + 1;
  window._nearbySpotsState = {
    spotKey: '',
    gen: window._nearbySpotsGen,
    tilesUnlocked: false,
    tilesLoaded: false,
    items: []
  };
  const container = document.getElementById('spot-nearby-section');
  if (container) {
    container.innerHTML = '';
    container.style.display = 'none';
    delete container.dataset.spotKey;
  }
}

window.renderNearbySpotsSection = renderNearbySpotsSection;
window.loadNearbySpotTiles = loadNearbySpotTiles;
window.clearNearbySpotsSection = clearNearbySpotsSection;
// ============================================================================
// ★ スポット詳細画面：method連動 動的アフィリエイト（2商品縦並び）＋関連記事カード
//    ・配置：#accessInfoBox 直下 ／ #spot-nearby-section 直上（#spot-dynamic-af-section）
//    ・データ：/data/dynamic_affiliate.json（1セッション1回メモリキャッシュ）
//    ・選出ルール：
//        1. スポットの method を「記事あり優先・記事未実装は後ろへ降格」に安定ソート
//        2. 先頭（1件目）メソッドの候補ペア配列から「日付(JST)＋スポット名＋メソッド名」で
//           日替わり固定の1ペア（2商品）を .af-inline-item.is-multi で表示（タグは1文字も非改変）
//        3. 直後に記事ありメソッドの1件目・2件目の記事カードを sitemap-articles.xml から表示
//        4. 未実装メソッドのみの場合は該当メソッドのアフィリエイトのみ表示（記事カードなし）
//        5. method 空欄スポットは season ペアを表示（記事カードなし）
//    ・規約・二重発火防止：
//        - 所属県の逆引き辞書JSON確定前は描画を保留し、season の一瞬誤表示・1×1計測タグの
//          二重発火を防止。同一描画キーならDOM再生成をスキップ。
// ============================================================================
window._dynamicAffiliateCache = window._dynamicAffiliateCache || null;
window._dynamicAffiliatePromise = window._dynamicAffiliatePromise || null;
window._spotDynamicAfGen = window._spotDynamicAfGen || 0;
window._spotDynamicAfRenderedKey = window._spotDynamicAfRenderedKey || '';

function loadDynamicAffiliateData(retries = 1) {
  if (window._dynamicAffiliateCache) {
    return Promise.resolve(window._dynamicAffiliateCache);
  }
  if (window._dynamicAffiliatePromise) {
    return window._dynamicAffiliatePromise;
  }

  const fetchWithRetry = (attempt) => fetch('/data/dynamic_affiliate.json')
    .then(res => {
      if (!res.ok) throw new Error('dynamic_affiliate.json HTTP ' + res.status);
      return res.json();
    })
    .catch(err => {
      if (attempt < retries) {
        return new Promise(resolve => setTimeout(resolve, 300))
          .then(() => fetchWithRetry(attempt + 1));
      }
      throw err;
    });

  window._dynamicAffiliatePromise = (async () => {
    try {
      if (window._dynamicAffiliatePrefetchPromise) {
        const prefetched = await window._dynamicAffiliatePrefetchPromise;
        window._dynamicAffiliatePrefetchPromise = null;
        if (prefetched && Array.isArray(prefetched.pairs) && prefetched.methods) {
          window._dynamicAffiliateCache = prefetched;
          return prefetched;
        }
      }
      const data = await fetchWithRetry(0);
      if (data && Array.isArray(data.pairs) && data.methods && typeof data.methods === 'object') {
        window._dynamicAffiliateCache = data;
        return data;
      }
      return null;
    } catch (err) {
      window._dynamicAffiliatePromise = null;
      console.warn('動的アフィリエイトJSON取得スキップ:', err && err.message ? err.message : err);
      return null;
    }
  })();

  return window._dynamicAffiliatePromise;
}

function normalizeSpotMethodsList(rawMethod) {
  if (!rawMethod) return [];
  const arr = Array.isArray(rawMethod)
    ? rawMethod
    : String(rawMethod).split(/[、,，/／・\n]+/);
  const out = [];
  for (let i = 0; i < arr.length; i++) {
    const m = String(arr[i] == null ? '' : arr[i]).trim();
    if (m && !out.includes(m)) out.push(m);
  }
  return out;
}

function hashDynamicAfSeed(str) {
  let h = 2166136261 >>> 0;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function getDynamicAfTodayJst() {
  if (typeof getTodayYmdJST === 'function') {
    return getTodayYmdJST();
  }
  const now = new Date();
  const jst = new Date(now.getTime() + (now.getTimezoneOffset() + 540) * 60000);
  const y = jst.getFullYear();
  const m = String(jst.getMonth() + 1).padStart(2, '0');
  const d = String(jst.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function normalizeDynamicAfThumbUrl(rawImg) {
  const img = String(rawImg || '').trim();
  if (!img) return '';
  if (/^(https?:)?\/\//i.test(img) || img.startsWith('/') || img.startsWith('../') || img.startsWith('./')) {
    return img;
  }
  return '/' + img;
}

function extractArticleFilenameFromUrl(rawUrl) {
  const clean = String(rawUrl || '').trim().split(/[?#]/)[0];
  if (!clean) return '';
  const parts = clean.split('/').filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : '';
}

function resolveSpotDynamicAffiliatePlan(spot, dictEntry, afData) {
  if (!spot || !afData || !Array.isArray(afData.pairs) || !afData.methods) {
    return null;
  }

  const rawMethods = normalizeSpotMethodsList(
    (dictEntry && dictEntry.method != null && dictEntry.method !== '')
      ? dictEntry.method
      : (spot.method || '')
  );

  // dynamic_affiliate.json に定義されている有効メソッドのみ抽出
  const validMethods = rawMethods.filter(m => {
    const info = afData.methods[m];
    return info && Array.isArray(info.pairs) && info.pairs.length > 0;
  });

  // 記事ありメソッドを優先し、未実装メソッドは後ろへ降格（元の登録順は維持）
  const withArticle = [];
  const withoutArticle = [];
  for (let i = 0; i < validMethods.length; i++) {
    const m = validMethods[i];
    const art = String((afData.methods[m] && afData.methods[m].article) || '').trim();
    if (art) {
      withArticle.push(m);
    } else {
      withoutArticle.push(m);
    }
  }
  const orderedMethods = [...withArticle, ...withoutArticle];
  const primaryMethod = orderedMethods[0] || '';

  let candidatePairs = [];
  if (primaryMethod && afData.methods[primaryMethod] && Array.isArray(afData.methods[primaryMethod].pairs)) {
    candidatePairs = afData.methods[primaryMethod].pairs.filter(
      idx => Number.isInteger(idx) && Array.isArray(afData.pairs[idx]) && afData.pairs[idx].length > 0
    );
  }
  if (candidatePairs.length === 0 && Array.isArray(afData.season)) {
    candidatePairs = afData.season.filter(
      idx => Number.isInteger(idx) && Array.isArray(afData.pairs[idx]) && afData.pairs[idx].length > 0
    );
  }
  if (candidatePairs.length === 0) return null;

  // 日替わり固定選出（スポット名＋JST日付＋採用メソッドで決定）
  const todayKey = getDynamicAfTodayJst();
  const seedKey = `${todayKey}|${String(spot.name || '').trim()}|${primaryMethod || 'season'}`;
  const chosenPairIdx = candidatePairs[hashDynamicAfSeed(seedKey) % candidatePairs.length];
  const pairHtmls = afData.pairs[chosenPairIdx];
  if (!Array.isArray(pairHtmls) || pairHtmls.length === 0) return null;

  // 関連記事ファイル名（記事ありメソッドの1件目・2件目のみ、重複除外）
  const articleFiles = [];
  for (let i = 0; i < withArticle.length && articleFiles.length < 2; i++) {
    const artFile = String((afData.methods[withArticle[i]] && afData.methods[withArticle[i]].article) || '').trim();
    if (artFile && !articleFiles.includes(artFile)) {
      articleFiles.push(artFile);
    }
  }

  return {
    primaryMethod: primaryMethod || 'season',
    pairIndex: chosenPairIdx,
    pairHtmls,
    articleFiles
  };
}

function resolveSitemapArticlesByFilenames(articleFiles, articlesData) {
  if (!Array.isArray(articleFiles) || articleFiles.length === 0) return [];
  const list = articlesData && Array.isArray(articlesData.articles) ? articlesData.articles : [];
  if (list.length === 0) return [];

  const byFile = Object.create(null);
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item || !item.url) continue;
    const fname = extractArticleFilenameFromUrl(item.url);
    if (fname && !byFile[fname]) {
      byFile[fname] = item;
    }
  }

  const matched = [];
  const seenUrls = new Set();
  for (let i = 0; i < articleFiles.length; i++) {
    const targetFile = extractArticleFilenameFromUrl(articleFiles[i]);
    const hit = targetFile ? byFile[targetFile] : null;
    if (hit && hit.url && !seenUrls.has(hit.url)) {
      seenUrls.add(hit.url);
      matched.push(hit);
    }
  }
  return matched;
}

function ensureSpotDynamicAffiliateContainer() {
  let container = document.getElementById('spot-dynamic-af-section');
  if (!container) {
    const accessBox = document.getElementById('accessInfoBox');
    if (!accessBox || !accessBox.parentNode) return null;
    container = document.createElement('aside');
    container.id = 'spot-dynamic-af-section';
    container.className = 'spot-dynamic-af-section';
    container.setAttribute('aria-label', 'おすすめ釣具・関連ガイド');
    container.style.display = 'none';
    accessBox.insertAdjacentElement('afterend', container);
  }
  return container;
}

function isSpotStillActiveForDynamicAf(spot, reqGen) {
  if (window._spotDynamicAfGen !== reqGen) return false;
  if (typeof window.isSpotScreen === 'function' && !window.isSpotScreen()) return false;
  if (spot && spot.individualId != null && window.currentSpotId != null) {
    if (String(window.currentSpotId) !== String(spot.individualId)) return false;
  }
  return true;
}

async function renderSpotDynamicAffiliateSection(spot) {
  const container = ensureSpotDynamicAffiliateContainer();
  if (!container) return;

  if (!spot || !spot.name) {
    clearSpotDynamicAffiliateSection();
    return;
  }

  const reqGen = ++window._spotDynamicAfGen;
  const regionCode = window.currentRegion || 'KANTO';
  const rawPref = spot._prefCode
    || (spot.areaId ? String(spot.areaId).split('_')[0] : '')
    || window.currentPref
    || '';
  const cleanPref = String(rawPref).trim().split('/').pop().split('_')[0];
  const dictCacheKey = cleanPref ? `${regionCode}_${cleanPref}` : '';

  // 辞書キャッシュ未確定の場合は、season誤表示と1×1計測タグ二重発火を防ぐため辞書到着とJSON取得を並列待機
  const needsDictWait = !!(
    cleanPref &&
    typeof loadPrefDictionaryJson === 'function' &&
    (!window.prefDictionaryCache || !Object.prototype.hasOwnProperty.call(window.prefDictionaryCache, dictCacheKey))
  );

  const [afData] = await Promise.all([
    loadDynamicAffiliateData(),
    needsDictWait ? loadPrefDictionaryJson(cleanPref).catch(() => null) : Promise.resolve(null)
  ]);

  if (!isSpotStillActiveForDynamicAf(spot, reqGen)) return;
  if (!afData) {
    container.style.display = 'none';
    return;
  }

  const dictEntry = typeof getSpotDictionaryEntry === 'function' ? getSpotDictionaryEntry(spot) : null;
  const plan = resolveSpotDynamicAffiliatePlan(spot, dictEntry, afData);
  if (!plan) {
    clearSpotDynamicAffiliateSection();
    return;
  }

  // 記事ありメソッドが1件以上ある場合のみ sitemap-articles.xml キャッシュから記事カード情報を解決
  let articleCards = [];
  if (plan.articleFiles.length > 0) {
    let articlesData = window._sitemapArticlesCache || null;
    if (!articlesData && typeof window.loadSitemapArticles === 'function') {
      try {
        articlesData = await window.loadSitemapArticles({ priority: 'high' });
      } catch (e) {
        articlesData = null;
      }
    }
    if (!isSpotStillActiveForDynamicAf(spot, reqGen)) return;
    articleCards = resolveSitemapArticlesByFilenames(plan.articleFiles, articlesData);
  }

  const spotKey = typeof getNearbySpotKey === 'function' ? getNearbySpotKey(spot) : String(spot.name || '');
  const renderKey = `${spotKey}::${plan.primaryMethod}::${plan.pairIndex}::${articleCards.map(a => a.url).join('|')}`;

  // 同一スポット・同一ペア・同一記事カードが既に描画済みならDOM再生成せずスキップ（1×1計測タグ再発火防止）
  if (
    window._spotDynamicAfRenderedKey === renderKey &&
    container.dataset.dynamicAfKey === renderKey &&
    container.querySelector('.af-inline-item')
  ) {
    container.style.display = 'block';
    return;
  }

  const frag = document.createDocumentFragment();

  // 1. 動的アフィリエイト枠（.af-inline-item.is-multi 内に .af-inline-row を2段縦並び・HTMLタグ非改変）
  const afBox = document.createElement('div');
  afBox.className = 'af-inline-item is-multi';
  afBox.setAttribute('data-af-box', 'dynamic-method');
  afBox.setAttribute('data-af-method', plan.primaryMethod);

  for (let i = 0; i < plan.pairHtmls.length; i++) {
    const rawTag = plan.pairHtmls[i];
    if (!rawTag) continue;
    const row = document.createElement('div');
    row.className = 'af-inline-row';
    row.innerHTML = rawTag;
    afBox.appendChild(row);
  }
  frag.appendChild(afBox);

  // 2. 直後に関連記事リンクカード（記事ありメソッドの1件目・2件目のみ表示）
  if (articleCards.length > 0) {
    const articlesHeading = document.createElement('h2');
    articlesHeading.className = 'spot-method-articles-heading';
    articlesHeading.textContent = 'このスポットの関連記事';
    frag.appendChild(articlesHeading);

    const articlesWrap = document.createElement('div');
    articlesWrap.className = 'spot-method-articles';

    let cardsHtml = '';
    for (let i = 0; i < articleCards.length; i++) {
      const item = articleCards[i];
      const imgSrc = normalizeDynamicAfThumbUrl(item.image);
      cardsHtml += `
        <a href="${escapeSpotHtml(item.url)}" class="menu-card spot-method-article-card">
          <div class="menu-thumb">
            <img src="${escapeSpotHtml(imgSrc)}" alt="${escapeSpotHtml(item.title)}" width="60" height="60" loading="lazy" decoding="async" fetchpriority="low">
          </div>
          <div class="menu-text">
            <h3>${escapeSpotHtml(item.title)}</h3>
          </div>
        </a>`;
    }
    articlesWrap.innerHTML = cardsHtml;
    frag.appendChild(articlesWrap);
  }

  container.innerHTML = '';
  container.appendChild(frag);
  container.dataset.dynamicAfKey = renderKey;
  window._spotDynamicAfRenderedKey = renderKey;
  container.style.display = 'block';
}

function clearSpotDynamicAffiliateSection() {
  window._spotDynamicAfGen = (window._spotDynamicAfGen || 0) + 1;
  window._spotDynamicAfRenderedKey = '';
  const container = document.getElementById('spot-dynamic-af-section');
  if (container) {
    container.innerHTML = '';
    container.style.display = 'none';
    delete container.dataset.dynamicAfKey;
  }
}

window.loadDynamicAffiliateData = loadDynamicAffiliateData;
window.resolveSpotDynamicAffiliatePlan = resolveSpotDynamicAffiliatePlan;
window.renderSpotDynamicAffiliateSection = renderSpotDynamicAffiliateSection;
window.clearSpotDynamicAffiliateSection = clearSpotDynamicAffiliateSection;
// ============================================================================
// ★ スポット詳細画面：専用YouTube釣行動画セクション（#spot-youtube-section）
//    ・配置：#accessInfoBox の直下（案A）／ #spot-dynamic-af-section の直上
//    ・初期表示：/ai-data/{PREF}_spot_sns_catch.json 同梱の yt[spotName] を使用（追加通信ゼロ）
//      - 16:9 固定枠でCLSゼロ。IntersectionObserver で視界手前まで iframe 生成を遅延（初期LCP影響ゼロ）
//      - 通常の www.youtube.com/embed/{id}?rel=0&playsinline=1 を使用（「後で見る」ボタン表示＆同チャンネル関連動画）
//      - 検索ボット時は iframe を生成せず、事実メタデータ（魚種・釣法・日付・場所・チャンネル名）のみ出力
//    ・2本目以降：「他の釣行動画（あと○件）を見る」押下時のみ /ai-data/{PREF}_spot_youtube.json をオンデマンド取得
//      - リスト行タップで上の埋め込みプレイヤーを差し替え（サイト内連続視聴で滞在時間最大化）
//      - 動画タイトルは非表示とし、魚種・釣法・実釣日・エリア・距離・チャンネル名の事実メタデータで統一
// ============================================================================
window.prefSpotYouTubeCache = window.prefSpotYouTubeCache || {};
window.prefSpotYouTubePromises = window.prefSpotYouTubePromises || {};
window._spotYouTubeObserver = null;
window._spotYouTubeState = {
  spotKey: '',
  prefCode: '',
  spotName: '',
  activeVideoId: '',
  isListOpen: false,
  isListLoaded: false,
  videos: []
};

function loadPrefSpotYouTubeJson(prefCode = window.currentPref) {
  const cleanPref = normalizeSpotSnsPrefCode(prefCode);
  if (!cleanPref) return Promise.resolve(null);

  if (Object.prototype.hasOwnProperty.call(window.prefSpotYouTubeCache, cleanPref)) {
    return Promise.resolve(window.prefSpotYouTubeCache[cleanPref]);
  }
  if (window.prefSpotYouTubePromises[cleanPref]) {
    return window.prefSpotYouTubePromises[cleanPref];
  }

  const url = `/ai-data/${cleanPref}_spot_youtube.json`;
  const doFetch = (attempt) => fetch(url)
    .then(res => {
      if (res.status === 404) {
        return { v: 1, pref: cleanPref, videos: [], spots: {} };
      }
      if (!res.ok) throw new Error('spot_youtube HTTP ' + res.status);
      return res.json();
    })
    .then(data => {
      const normalized = (data && typeof data === 'object' && Array.isArray(data.videos) && data.spots && typeof data.spots === 'object')
        ? data
        : { v: 1, pref: cleanPref, videos: [], spots: {} };
      window.prefSpotYouTubeCache[cleanPref] = normalized;
      return normalized;
    })
    .catch(() => {
      if (attempt < 1) {
        return new Promise(resolve => setTimeout(resolve, 250))
          .then(() => doFetch(attempt + 1));
      }
      delete window.prefSpotYouTubePromises[cleanPref];
      return null;
    });

  window.prefSpotYouTubePromises[cleanPref] = doFetch(0);
  return window.prefSpotYouTubePromises[cleanPref];
}

function ensureSpotYouTubeContainer() {
  let container = document.getElementById('spot-youtube-section');
  if (!container) {
    const accessBox = document.getElementById('accessInfoBox');
    if (!accessBox || !accessBox.parentNode) return null;
    container = document.createElement('aside');
    container.id = 'spot-youtube-section';
    container.className = 'spot-youtube-section';
    container.setAttribute('aria-label', '周辺の釣行動画');
    container.style.display = 'none';
    accessBox.insertAdjacentElement('afterend', container);
  }
  return container;
}

function buildSpotYtEmbedUrl(videoId, autoplay = false) {
  const cleanId = encodeURIComponent(String(videoId || '').trim());
  return `https://www.youtube.com/embed/${cleanId}?rel=0&playsinline=1${autoplay ? '&autoplay=1' : ''}`;
}

function buildSpotYtWatchUrl(videoId) {
  const cleanId = encodeURIComponent(String(videoId || '').trim());
  return `https://www.youtube.com/watch?v=${cleanId}`;
}

function formatSpotYtDistLabel(km) {
  const n = Number(km);
  if (!Number.isFinite(n)) return '';
  if (n <= 0.05) return '現地';
  if (n < 0.1) return '0.1km未満';
  return `約${n.toFixed(1)}km`;
}

function buildSpotYtMetaHtml(item) {
  const fishes = Array.isArray(item.f) ? item.f.filter(Boolean) : [];
  const methods = Array.isArray(item.m) ? item.m.filter(Boolean) : [];
  const fishText = fishes.length > 0 ? fishes.join('・') : '釣果動画';
  const methodChipsHtml = methods.slice(0, 2)
    .map(m => `<span class="spot-yt-method-chip">${escapeSpotHtml(m)}</span>`)
    .join('');
  const watchUrl = buildSpotYtWatchUrl(item.v);

  const dateText = String(item.d || '').trim().replace(/-/g, '/') || '-';
  const areaText = String(item.a || '').trim() || '周辺エリア';
  const distText = formatSpotYtDistLabel(item.km);
  const placeWithDist = distText ? `${areaText}（${distText}）` : areaText;
  const channelText = String(item.c || '').trim();

  return `
    <div class="spot-yt-fish-row">
      <div class="spot-yt-fish-main">
        <span class="spot-yt-fish-name">${escapeSpotHtml(fishText)}</span>
        ${methodChipsHtml}
      </div>
      <a class="spot-yt-ext-link" href="${escapeSpotHtml(watchUrl)}" target="_blank" rel="noopener noreferrer nofollow">YouTube ↗</a>
    </div>
    <div class="spot-yt-sub-row">
      <span class="spot-yt-date">${escapeSpotHtml(dateText)}</span>
      <span class="spot-yt-place" title="${escapeSpotHtml(placeWithDist)}">${escapeSpotHtml(placeWithDist)}</span>
      ${channelText ? `<span class="spot-yt-channel" title="${escapeSpotHtml(channelText)}">${escapeSpotHtml(channelText)}</span>` : ''}
    </div>
  `;
}

function mountSpotYtIframe(playerWrap, videoId, autoplay = false) {
  if (!playerWrap || !videoId) return;
  const isBot = typeof window.isSearchBot === 'function' && window.isSearchBot();
  if (isBot) return;

  const existing = playerWrap.querySelector('iframe.spot-yt-iframe');
  const nextSrc = buildSpotYtEmbedUrl(videoId, autoplay);
  if (existing) {
    if (existing.dataset.videoId === videoId && !autoplay) return;
    existing.dataset.videoId = videoId;
    existing.src = nextSrc;
    return;
  }

  const iframe = document.createElement('iframe');
  iframe.className = 'spot-yt-iframe';
  iframe.dataset.videoId = videoId;
  iframe.src = nextSrc;
  iframe.title = '周辺の釣行動画（YouTube）';
  iframe.loading = 'lazy';
  iframe.setAttribute('frameborder', '0');
  iframe.setAttribute('allow', 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share');
  iframe.setAttribute('allowfullscreen', '');
  iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');

  playerWrap.innerHTML = '';
  playerWrap.appendChild(iframe);
}

function renderSpotYtFallbackPlayer(playerWrap, item) {
  if (!playerWrap || !item || !item.v) return;
  const watchUrl = buildSpotYtWatchUrl(item.v);
  const channelText = String(item.c || '').trim();
  playerWrap.innerHTML = `
    <a class="spot-yt-fallback-link" href="${escapeSpotHtml(watchUrl)}" target="_blank" rel="noopener noreferrer nofollow">
      <span class="spot-yt-play-badge" aria-hidden="true">▶</span>
      <span class="spot-yt-fallback-text">YouTubeで釣行動画を見る ↗</span>
      ${channelText ? `<span class="spot-yt-fallback-sub">${escapeSpotHtml(channelText)}</span>` : ''}
    </a>
  `;
}

function switchSpotYouTubeActiveVideo(item, autoplay = true, scrollIntoView = false) {
  const container = document.getElementById('spot-youtube-section');
  if (!container || !item || !item.v) return;

  const playerWrap = container.querySelector('.spot-yt-player-wrap');
  const metaBox = container.querySelector('.spot-yt-meta');
  if (!playerWrap || !metaBox) return;

  const isSameActive = window._spotYouTubeState.activeVideoId === item.v && !!playerWrap.querySelector('iframe.spot-yt-iframe');
  if (isSameActive) {
    if (scrollIntoView) {
      const rect = container.getBoundingClientRect();
      if (rect.top < 0 || rect.top > window.innerHeight * 0.5) {
        try { container.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) {}
      }
    }
    return;
  }

  if (window._spotYouTubeObserver) {
    window._spotYouTubeObserver.disconnect();
    window._spotYouTubeObserver = null;
  }

  window._spotYouTubeState.activeVideoId = item.v;
  metaBox.innerHTML = buildSpotYtMetaHtml(item);

  const isEmbeddable = item.e !== 0;
  const isBot = typeof window.isSearchBot === 'function' && window.isSearchBot();
  if (isEmbeddable && !isBot) {
    mountSpotYtIframe(playerWrap, item.v, autoplay);
  } else {
    renderSpotYtFallbackPlayer(playerWrap, item);
  }

  container.querySelectorAll('.spot-yt-row').forEach(row => {
    const isPlaying = row.dataset.videoId === item.v;
    row.classList.toggle('is-playing', isPlaying);
    const badge = row.querySelector('.spot-yt-row-status');
    if (badge) {
      if (row.dataset.embeddable === '0') {
        badge.textContent = '外部 ↗';
      } else {
        badge.textContent = isPlaying ? '再生中' : '▶ 再生';
      }
    }
  });

  if (scrollIntoView) {
    const rect = container.getBoundingClientRect();
    if (rect.top < 0 || rect.top > window.innerHeight * 0.5) {
      try {
        container.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch (e) {}
    }
  }
}

function buildSpotYtListHtml(videos, activeVideoId) {
  if (!Array.isArray(videos) || videos.length === 0) {
    return '<div class="spot-yt-empty">動画データが見つかりませんでした。</div>';
  }
  return videos.map((item, idx) => {
    const fishes = Array.isArray(item.f) ? item.f.filter(Boolean) : [];
    const methods = Array.isArray(item.m) ? item.m.filter(Boolean) : [];
    const fishText = fishes.length > 0 ? fishes.join('・') : '釣果動画';
    const methodHtml = methods.length > 0
      ? `<span class="spot-yt-method-chip">${escapeSpotHtml(methods[0])}</span>`
      : '';
    const dateText = String(item.d || '').trim().replace(/-/g, '/') || '-';
    const areaText = String(item.a || '').trim() || '周辺エリア';
    const distText = formatSpotYtDistLabel(item.km);
    const placeText = distText ? `${areaText}（${distText}）` : areaText;
    const channelText = String(item.c || '').trim();
    const watchUrl = buildSpotYtWatchUrl(item.v);
    const isEmbeddable = item.e !== 0;
    const isPlaying = item.v === activeVideoId;
    const statusText = !isEmbeddable ? '外部 ↗' : (isPlaying ? '再生中' : '▶ 再生');

    return `
      <div class="spot-yt-row${isPlaying ? ' is-playing' : ''}" role="button" tabindex="0" data-yt-idx="${idx}" data-video-id="${escapeSpotHtml(item.v)}" data-embeddable="${isEmbeddable ? '1' : '0'}">
        <div class="spot-yt-row-top">
          <div class="spot-yt-row-fish-wrap">
            <span class="spot-yt-row-fish">${escapeSpotHtml(fishText)}</span>
            ${methodHtml}
          </div>
          <div class="spot-yt-row-actions">
            <span class="spot-yt-row-status">${statusText}</span>
            <a class="spot-yt-row-ext" href="${escapeSpotHtml(watchUrl)}" target="_blank" rel="noopener noreferrer nofollow" aria-label="YouTubeで開く">↗</a>
          </div>
        </div>
        <div class="spot-yt-row-sub">
          <span class="spot-yt-row-date">${escapeSpotHtml(dateText)}</span>
          <span class="spot-yt-row-place" title="${escapeSpotHtml(placeText)}">${escapeSpotHtml(placeText)}</span>
          ${channelText ? `<span class="spot-yt-row-channel" title="${escapeSpotHtml(channelText)}">${escapeSpotHtml(channelText)}</span>` : ''}
        </div>
      </div>
    `;
  }).join('');
}

async function handleSpotYouTubeMoreToggle(btn, listContainer, prefCode, spotName, moreCount) {
  const st = window._spotYouTubeState;
  if (!btn || !listContainer) return;

  if (st.isListOpen) {
    st.isListOpen = false;
    listContainer.style.display = 'none';
    btn.classList.remove('is-open');
    btn.setAttribute('aria-expanded', 'false');
    btn.textContent = `他の釣行動画（あと${moreCount}件）を見る`;
    return;
  }

  st.isListOpen = true;
  btn.classList.add('is-open');
  btn.setAttribute('aria-expanded', 'true');

  if (st.isListLoaded && st.videos.length > 0) {
    listContainer.style.display = 'flex';
    btn.textContent = '釣行動画一覧を閉じる';
    return;
  }

  btn.textContent = '動画一覧を読み込み中...';
  const expectedSpotKey = st.spotKey;
  const ytData = await loadPrefSpotYouTubeJson(prefCode);

  if (window._spotYouTubeState.spotKey !== expectedSpotKey || !window._spotYouTubeState.isListOpen) {
    return;
  }

  const refs = (ytData && ytData.spots && Array.isArray(ytData.spots[spotName])) ? ytData.spots[spotName] : [];
  const allVideos = Array.isArray(ytData && ytData.videos) ? ytData.videos : [];
  const resolved = [];
  for (let i = 0; i < refs.length; i++) {
    const ref = refs[i];
    if (!Array.isArray(ref) || ref.length < 1) continue;
    const v = allVideos[ref[0]];
    if (!v || !v.v) continue;
    resolved.push({
      ...v,
      km: Number.isFinite(Number(ref[1])) ? Number(ref[1]) : null
    });
  }

  st.videos = resolved;
  st.isListLoaded = true;
  listContainer.innerHTML = buildSpotYtListHtml(resolved, st.activeVideoId);
  listContainer.style.display = 'flex';
  btn.textContent = '釣行動画一覧を閉じる';

  if (!listContainer.dataset.ytClickBound) {
    listContainer.dataset.ytClickBound = 'true';
    const activateRow = (row) => {
      if (!row) return;
      const idx = Number(row.dataset.ytIdx);
      const target = window._spotYouTubeState.videos[idx];
      if (!target || !target.v) return;
      if (target.e === 0) {
        window.open(buildSpotYtWatchUrl(target.v), '_blank', 'noopener,noreferrer');
        return;
      }
      switchSpotYouTubeActiveVideo(target, true, true);
    };
    listContainer.addEventListener('click', (e) => {
      if (e.target && e.target.closest('a.spot-yt-row-ext')) return;
      const row = e.target && e.target.closest('.spot-yt-row');
      if (row) activateRow(row);
    });
    listContainer.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (e.target && e.target.closest('a.spot-yt-row-ext')) return;
      const row = e.target && e.target.closest('.spot-yt-row');
      if (row) {
        e.preventDefault();
        activateRow(row);
      }
    });
  }
}

function renderSpotYouTubeSection(spot) {
  const container = ensureSpotYouTubeContainer();
  if (!container) return;

  if (!spot || !spot.name) {
    clearSpotYouTubeSection();
    return;
  }

  const prefCode = normalizeSpotSnsPrefCode(
    spot._prefCode ||
    (spot.areaId ? String(spot.areaId).split('_')[0] : '') ||
    window.currentPref
  );
  if (!prefCode) return;

  const spotKey = `${prefCode}|${String(spot.individualId || spot.name || '')}`;

  // 別スポットに切り替わった場合は一旦クリア
  if (container.dataset.spotKey && container.dataset.spotKey !== spotKey) {
    clearSpotYouTubeSection();
  }

  // 軽量SNS JSON（yt同梱）がまだキャッシュになければ取得完了後に再描画
  if (!Object.prototype.hasOwnProperty.call(window.prefSpotSnsCatchCache, prefCode)) {
    loadPrefSpotSnsCatchJson(prefCode, { priority: 'high' }).then(data => {
      if (!data) return;
      if (typeof window.isSpotScreen === 'function' && !window.isSpotScreen()) return;
      if (window.currentSpotId && spot.individualId != null && String(window.currentSpotId) !== String(spot.individualId)) return;
      renderSpotYouTubeSection(spot);
    });
    return;
  }

  const prefData = window.prefSpotSnsCatchCache[prefCode];
  const ytEntry = prefData && prefData.yt && prefData.yt[spot.name];

  if (!ytEntry || !ytEntry.v) {
    clearSpotYouTubeSection();
    return;
  }

  // 同一スポットが既に描画済みなら再生成しない（再生中プレイヤーの中断を防止）
  if (container.dataset.spotKey === spotKey && container.querySelector('.spot-yt-card')) {
    container.style.display = 'block';
    return;
  }

  if (window._spotYouTubeObserver) {
    window._spotYouTubeObserver.disconnect();
    window._spotYouTubeObserver = null;
  }

  const moreCount = Number(ytEntry.more) > 0 ? Number(ytEntry.more) : 0;
  const totalCount = moreCount + 1;
  const radiusKm = Number(prefData.radiusKm) || 10;
  const isEmbeddable = ytEntry.e !== 0;
  const isBot = typeof window.isSearchBot === 'function' && window.isSearchBot();

  window._spotYouTubeState = {
    spotKey,
    prefCode,
    spotName: spot.name,
    activeVideoId: ytEntry.v,
    isListOpen: false,
    isListLoaded: false,
    videos: []
  };

  let initialPlayerHtml = '';
  if (isBot) {
    initialPlayerHtml = `
      <div class="spot-yt-bot-note">
        <span>🎬 YouTube実釣動画（${escapeSpotHtml(spot.name)}周辺 ${totalCount}本）</span>
      </div>
    `;
  } else if (isEmbeddable) {
    initialPlayerHtml = `<div class="spot-yt-placeholder" aria-hidden="true">動画を読み込み中...</div>`;
  }

  const moreBtnHtml = moreCount > 0
    ? `
      <button type="button" class="spot-yt-more-btn" aria-expanded="false">他の釣行動画（あと${moreCount}件）を見る</button>
      <div class="spot-yt-list" style="display: none;"></div>
    `
    : '';

  container.dataset.spotKey = spotKey;
  container.innerHTML = `
    <div class="spot-yt-card">
      <div class="spot-yt-head">
        <h2 class="spot-yt-heading">🎬 周辺の釣行動画</h2>
        <span class="spot-yt-head-meta">${radiusKm}km圏内・全${totalCount}本</span>
      </div>
      <div class="spot-yt-player-wrap${isBot ? ' is-bot' : ''}">${initialPlayerHtml}</div>
      <div class="spot-yt-meta">${buildSpotYtMetaHtml(ytEntry)}</div>
      ${moreBtnHtml}
    </div>
  `;
  container.style.display = 'block';

  const playerWrap = container.querySelector('.spot-yt-player-wrap');
  if (!isBot) {
    if (!isEmbeddable) {
      renderSpotYtFallbackPlayer(playerWrap, ytEntry);
    } else if ('IntersectionObserver' in window) {
      const targetVid = ytEntry.v;
      const obs = new IntersectionObserver((entries) => {
        if (entries.some(en => en.isIntersecting)) {
          obs.disconnect();
          if (window._spotYouTubeObserver === obs) window._spotYouTubeObserver = null;
          if (window._spotYouTubeState.spotKey === spotKey && window._spotYouTubeState.activeVideoId === targetVid) {
            mountSpotYtIframe(playerWrap, targetVid, false);
          }
        }
      }, { rootMargin: '250px 0px' });
      window._spotYouTubeObserver = obs;
      obs.observe(playerWrap);
    } else {
      mountSpotYtIframe(playerWrap, ytEntry.v, false);
    }
  }

  if (moreCount > 0) {
    const moreBtn = container.querySelector('.spot-yt-more-btn');
    const listBox = container.querySelector('.spot-yt-list');
    if (moreBtn && listBox) {
      moreBtn.addEventListener('click', () => {
        handleSpotYouTubeMoreToggle(moreBtn, listBox, prefCode, spot.name, moreCount);
      });
    }
  }
}

function clearSpotYouTubeSection() {
  if (window._spotYouTubeObserver) {
    window._spotYouTubeObserver.disconnect();
    window._spotYouTubeObserver = null;
  }
  window._spotYouTubeState = {
    spotKey: '',
    prefCode: '',
    spotName: '',
    activeVideoId: '',
    isListOpen: false,
    isListLoaded: false,
    videos: []
  };
  const container = document.getElementById('spot-youtube-section');
  if (container) {
    container.innerHTML = '';
    container.style.display = 'none';
    delete container.dataset.spotKey;
  }
}

window.loadPrefSpotYouTubeJson = loadPrefSpotYouTubeJson;
window.renderSpotYouTubeSection = renderSpotYouTubeSection;
window.clearSpotYouTubeSection = clearSpotYouTubeSection;
