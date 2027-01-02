// ==========================================
// REGION 天気表示用アイコン関数
// ==========================================
function calcRepresentativeIcon(rows) {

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

    for (const r of rows) {

        const code = Number(r?.[0]);
        const pop  = Number(r?.[2]);

        if (!Number.isFinite(code)) continue;

        const adjusted = adjustCode(code, pop);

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

    const iconCode =
        tied.length > 1
            ? Math.round(tied.reduce((a,b)=>a+b,0)/tied.length)
            : tied[0];

    return toWeatherIcon(iconCode);
}

function toWeatherIcon(code) {
    if (code >= 70) return "☔️";
    if (code >= 60) return "☂️";   // 雨
    if (code >= 30) return "☁️";  // 曇り
    if (code >= 10) return "⛅";  // 晴れ時々曇り
    if (code === 1) return "🌤";  // 主に晴れ
    if (code === 2) return "⛅";  // 薄曇り
    return "☀️"; // 0 = 快晴
}

// ==========================================
// REGION関連データ取得・表示処理
// ==========================================
// ==========================================
// REGION 天気データ取得・スポット適用
// ==========================================
window.prefWhetherPromises = window.prefWhetherPromises || {};


// ==========================================
// REGION 初期表示：CSV取得・解析
// ==========================================
async function loadRegionCSV() {
    const regionCode = window.currentRegion || 'KANTO';

    if (window.regionCsvLoadedRegion === regionCode &&
        window.regionData &&
        Array.isArray(window.regionPrefData)) {
        return true;
    }

    if (window.regionCsvLoadPromise && window.regionCsvLoadingRegion === regionCode) {
        return window.regionCsvLoadPromise;
    }

    window.regionCsvLoadingRegion = regionCode;
    window.regionCsvLoadPromise = (async () => {
        try {
            const csvData = await loadRegionCsvData();
            if (!csvData || !csvData.headers.includes('type')) return false;

            const headers = csvData.headers;
            const latIdx = headers.indexOf('lat');
            const lngIdx = headers.indexOf('lng');
            const zoomIdx = headers.indexOf('zoom');
            const nameIdx = headers.indexOf('name');

            window.regionData = null;
            window.regionPrefData = [];

            const regionDisplayMap = { KANTO: '関東地方' };
            const resolveRegionDisplayName = (rawName, notesVal, code) => {
                const n = String(rawName || '').trim();
                const nt = String(notesVal || '').trim();
                const c = String(code || '').trim().toUpperCase();
                if (n && !/^[A-Za-z0-9_-]+$/.test(n)) return n;
                if (nt && !/^[A-Za-z0-9_-]+$/.test(nt)) return nt;
                if (regionDisplayMap[n.toUpperCase()]) return regionDisplayMap[n.toUpperCase()];
                if (regionDisplayMap[c]) return regionDisplayMap[c];
                return n || '関東地方';
            };

            for (const row of csvData.rows) {
                if (row.type === 'region' && latIdx !== -1 && lngIdx !== -1 && zoomIdx !== -1) {
                    window.regionData = {
                        name: resolveRegionDisplayName(nameIdx !== -1 ? row.name : '', row.notes, regionCode),
                        lat: parseFloat(row.lat),
                        lng: parseFloat(row.lng),
                        zoom: parseFloat(row.zoom)
                    };
                }
            }

            for (const pref of csvData.prefRows || []) {
                if (isNaN(pref.lat) || isNaN(pref.lng)) continue;

                window.regionPrefData.push({
                    regionCode,
                    prefCode: pref.prefCode,
                    prefName: pref.prefName,
                    lat: pref.lat,
                    lng: pref.lng
                });
            }

            window.regionCsvLoadedRegion = regionCode;
            return !!window.regionData;
        } catch (err) {
            console.error("Region CSVの読み込みエラー:", err);
            return false;
        } finally {
            if (window.regionCsvLoadingRegion === regionCode) {
                window.regionCsvLoadPromise = null;
                window.regionCsvLoadingRegion = null;
            }
        }
    })();

    return window.regionCsvLoadPromise;
}


// ==========================================
// ★ Region CSVを1回取得・共通解析して使い回す
// ==========================================
window.regionCsvParsedData = null;
window.regionCsvParsedPromise = null;
window.regionCsvParsedRegion = null;
window.regionCsvParsedUrl = null;

function loadRegionCsvData() {
    const regionCode = window.currentRegion || 'KANTO';
    const rUrl = window.regionUrl || `/${regionCode}/${regionCode}_region.csv`;

    if (window.regionCsvParsedData &&
        window.regionCsvParsedRegion === regionCode &&
        window.regionCsvParsedUrl === rUrl) {
        return Promise.resolve(window.regionCsvParsedData);
    }

    if (window.regionCsvParsedPromise &&
        window.regionCsvParsedRegion === regionCode &&
        window.regionCsvParsedUrl === rUrl) {
        return window.regionCsvParsedPromise;
    }

    window.regionCsvParsedData = null;
    window.regionCsvParsedRegion = regionCode;
    window.regionCsvParsedUrl = rUrl;

    window.regionCsvParsedPromise = fetch(rUrl)
        .then(res => {
            if (!res.ok) throw new Error("Region CSV fetch failed: " + res.status);
            return res.text();
        })
        .then(text => {
            const lines = text.trim().split('\n');
            if (lines.length < 2) throw new Error("Region CSV is empty: " + rUrl);

            const headers = lines[0].split(',').map(h => h.trim().toLowerCase());
            const rows = [];

            for (let i = 1; i < lines.length; i++) {
                if (!lines[i]) continue;
                const cols = lines[i].split(',').map(c => c.trim());
                const row = {};
                headers.forEach((header, index) => {
                    row[header] = cols[index] || '';
                });
                rows.push(row);
            }

            // 都道府県行のURL情報をここで一度だけ正規化して保持する。
            const prefRows = [];
            for (const row of rows) {
                if (row.type !== 'pref' || !row.url) continue;

                const parts = row.url.split('/');
                let prefCode = '';
                let lat = NaN;
                let lng = NaN;

                if (parts.length >= 4) {
                    prefCode = parts[1].split('_')[0];
                    lat = parseFloat(parts[2]);
                    lng = parseFloat(parts[3]);
                } else if (parts.length === 3) {
                    prefCode = parts[0].split('_')[0];
                    lat = parseFloat(parts[1]);
                    lng = parseFloat(parts[2]);
                } else {
                    continue;
                }

                if (!prefCode) continue;

                prefRows.push({
                    prefCode,
                    prefName: row.notes || '',
                    lat,
                    lng,
                    row
                });
            }

            const parsedData = { regionCode, url: rUrl, headers, rows, prefRows };
            if (window.regionCsvParsedRegion === regionCode &&
                window.regionCsvParsedUrl === rUrl) {
                window.regionCsvParsedData = parsedData;
            }
            return parsedData;
        })
        .catch(err => {
            if (window.regionCsvParsedRegion === regionCode &&
                window.regionCsvParsedUrl === rUrl) {
                window.regionCsvParsedPromise = null;
                window.regionCsvParsedData = null;
                window.regionCsvParsedRegion = null;
                window.regionCsvParsedUrl = null;
            }
            throw err;
        });

    return window.regionCsvParsedPromise;
}

// ==========================================
// ★ 都道府県 location.json の共通ロード管理
// mode:
//   select = 選択県のみ
//   other  = 選択県を除く同一地方の全県
//   all    = 同一地方の全県（選択県を含む）
// 県別データは個別に保持し、all の場合だけ全県配列を再構築する。
// ==========================================
window._loadedPrefSet = window._loadedPrefSet || new Set();
window.prefSpotData = window.prefSpotData || {};
window.prefSpotPromises = window.prefSpotPromises || {};
window.prefLocationV2 = window.prefLocationV2 || {};
window._isAllRegionLoaded = window._isAllRegionLoaded || false;

function rebuildAllSpotData() {
    window.allspotData = Object.values(window.prefSpotData).flat();
    window.ALL_REGION_SPOTS = window.allspotData;
    return window.allspotData;
}

function parseAreaGridStr(str) {
    if (!str) return { x: null, y: null };
    const s = String(str);
    const mx = s.match(/x\s*:\s*(-?\d+)/i);
    const my = s.match(/y\s*:\s*(-?\d+)/i);
    return {
        x: mx ? parseInt(mx[1], 10) : null,
        y: my ? parseInt(my[1], 10) : null
    };
}

// location_v2.json（オブジェクト構造）または旧 location.json（配列構造）を
// O(1)早引き構造（window.prefLocationV2[prefCode]）＋既存互換配列へ正規化
function normalizePrefLocationPayload(prefCode, rawData) {
    if (!rawData) return null;

    // パターンA：v2オブジェクト構造 { v: 2, pref, areas, spots }
    if (!Array.isArray(rawData) && typeof rawData === 'object' && rawData.spots && typeof rawData.spots === 'object') {
        const p = rawData.pref || {};
        const prefRow = {
            name: p.code || prefCode,
            zoom: p.zoom,
            individualId: 'parent',
            lat: p.lat,
            lng: p.lng,
            url: p.jmaCode || p.url || '',
            notes: p.name || prefCode,
            squareX: null,
            squareY: null,
            _prefCode: prefCode
        };

        const areaRows = [];
        const areaMap = {};
        const areaByName = {};
        if (rawData.areas && typeof rawData.areas === 'object') {
            for (const [areaKey, a] of Object.entries(rawData.areas)) {
                if (!a || typeof a !== 'object') continue;
                const indivId = a.id != null ? String(a.id) : (areaKey.includes('_') ? areaKey.slice(areaKey.lastIndexOf('_') + 1) : areaKey);
                const areaPrefix = (indivId && areaKey.endsWith('_' + indivId))
                    ? areaKey.slice(0, -(indivId.length + 1))
                    : (areaKey.includes('_') ? areaKey.slice(0, areaKey.lastIndexOf('_')) : prefCode);
                const gx = (a.grid && Number.isFinite(Number(a.grid.x))) ? Number(a.grid.x) : null;
                const gy = (a.grid && Number.isFinite(Number(a.grid.y))) ? Number(a.grid.y) : null;
                const desc = a.desc != null ? String(a.desc) : (a.notes != null ? String(a.notes) : '');

                const areaRow = {
                    name: a.name || '',
                    zoom: a.zoom,
                    individualId: indivId,
                    lat: a.lat,
                    lng: a.lng,
                    areaId: areaPrefix,
                    url: (gx != null && gy != null) ? `x:${gx};y:${gy}` : '',
                    notes: desc,
                    desc: desc,
                    squareX: gx,
                    squareY: gy,
                    _areaKey: areaKey,
                    _prefCode: prefCode
                };
                areaRows.push(areaRow);
                areaMap[areaKey] = areaRow;
                if (areaRow.name) areaByName[areaRow.name] = areaRow;
            }
        }

        const spotRows = [];
        const spotMap = {};
        for (const [spotName, s] of Object.entries(rawData.spots)) {
            if (!s || typeof s !== 'object') continue;
            const indivId = s.id != null ? String(s.id) : (s.individualId != null ? String(s.individualId) : '');
            const cleanTags = Array.isArray(s.tags)
                ? [...new Set(s.tags.map(t => String(t || '').trim()).filter(Boolean))]
                : [];
            const addressStr = s.address != null ? String(s.address) : (s.notes != null ? String(s.notes) : '');

            const spotRow = {
                name: spotName,
                id: indivId,
                individualId: indivId,
                lat: s.lat,
                lng: s.lng,
                areaId: s.areaId || '',
                icon: s.icon || '',
                tags: cleanTags,
                squareX: null,
                squareY: null,
                _prefCode: prefCode
            };
            if (s.zoom != null && String(s.zoom).trim() !== '') {
                spotRow.zoom = s.zoom;
            }
            if (s.type) {
                spotRow.type = s.type;
            }
            if (addressStr) {
                spotRow.address = addressStr;
                spotRow.notes = addressStr;
            }
            spotRows.push(spotRow);
            spotMap[spotName] = spotRow;
        }

        const rows = [prefRow, ...areaRows, ...spotRows];
        return {
            v: 2,
            isV2: true,
            pref: prefRow,
            areas: areaRows,
            spots: spotRows,
            areaMap,
            areaByName,
            spotMap,
            rows
        };
    }

    // パターンB：旧配列形式 location.json（フォールバック互換）
    if (Array.isArray(rawData)) {
        let prefRow = null;
        const areaRows = [];
        const spotRows = [];
        const areaMap = {};
        const areaByName = {};
        const spotMap = {};

        for (const row of rawData) {
            if (!row || typeof row !== 'object') continue;
            row._prefCode = prefCode;
            if (row.squareX === undefined) row.squareX = null;
            if (row.squareY === undefined) row.squareY = null;

            if ((!row.areaId || row.individualId === 'parent') && (row.name === prefCode || row._prefCode === prefCode)) {
                prefRow = row;
            } else if ((row.areaId || '').trim() === prefCode && row.individualId && row.individualId !== 'parent') {
                if (row.url && String(row.url).includes('x:') && String(row.url).includes('y:')) {
                    const g = parseAreaGridStr(row.url);
                    row.squareX = g.x;
                    row.squareY = g.y;
                }
                const areaKey = `${row.areaId}_${row.individualId}`;
                row._areaKey = areaKey;
                areaRows.push(row);
                areaMap[areaKey] = row;
                if (row.name) areaByName[row.name] = row;
            } else if (row.type !== 'pref' && row.type !== 'area' && row.icon && String(row.icon).trim() !== '') {
                if (!Array.isArray(row.tags)) row.tags = [];
                spotRows.push(row);
                if (row.name) spotMap[row.name] = row;
            }
        }

        return {
            v: 1,
            isV2: false,
            pref: prefRow,
            areas: areaRows,
            spots: spotRows,
            areaMap,
            areaByName,
            spotMap,
            rows: rawData
        };
    }

    return null;
}
window.normalizePrefLocationPayload = normalizePrefLocationPayload;

function fetchAndStorePrefSpots(prefCode, priority = 'low') {
    if (!prefCode) return Promise.resolve([]);
    if (Array.isArray(window.prefSpotData[prefCode]) && window.prefLocationV2[prefCode]) {
        return Promise.resolve(window.prefSpotData[prefCode]);
    }
    if (window.prefSpotPromises[prefCode]) return window.prefSpotPromises[prefCode];

    const regionCode = window.currentRegion || 'KANTO';
    const v2Url = `/${regionCode}/${prefCode}_location_v2.json`;
    const legacyUrl = `/${regionCode}/${prefCode}_location.json`;
    const maxRetries = priority === 'high' ? 2 : 0;

    const fetchJsonWithRetry = (url, attempt) => fetch(url, { priority })
        .then(res => {
            if (!res.ok) {
                const err = new Error("location fetch failed: " + res.status);
                err.status = res.status;
                throw err;
            }
            return res.json();
        })
        .catch(error => {
            if (attempt < maxRetries && (!error || error.status !== 404)) {
                return new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)))
                    .then(() => fetchJsonWithRetry(url, attempt + 1));
            }
            throw error;
        });

    const promise = fetchJsonWithRetry(v2Url, 0)
        .catch(err => {
            // 未移行県（404等）のみ旧 _location.json へ自動フォールバック
            return fetchJsonWithRetry(legacyUrl, 0).catch(legacyErr => {
                throw legacyErr || err;
            });
        })
        .then(rawData => {
            const normalized = normalizePrefLocationPayload(prefCode, rawData);
            if (!normalized || !Array.isArray(normalized.rows)) {
                throw new Error("location形式エラー: " + prefCode);
            }
            window.prefLocationV2[prefCode] = normalized;
            window.prefSpotData[prefCode] = normalized.rows;
            window._loadedPrefSet.add(prefCode);
            return normalized.rows;
        })
        .catch(error => {
            delete window.prefSpotPromises[prefCode];
            console.warn("都道府県JSON取得スキップ:", prefCode, error && error.message ? error.message : error);
            return [];
        });

    window.prefSpotPromises[prefCode] = promise;
    return promise;
}

window.loadPrefectureSpots = async function(prefCode, mode = 'select') {
    if (!['select', 'other', 'all'].includes(mode)) {
        throw new Error('loadPrefectureSpots: mode は select / other / all のいずれかを指定してください');
    }
    if (mode === 'select') {
        if (!prefCode) return [];
        await fetchAndStorePrefSpots(prefCode, 'high');
        rebuildAllSpotData();
        return window.prefSpotData[prefCode] || [];
    }

    const csvData = await loadRegionCsvData();
    if (!csvData || !Array.isArray(csvData.prefRows)) return [];

    const prefList = [...new Set(
        csvData.prefRows.map(row => row.prefCode).filter(Boolean)
    )];

    let targetList = prefList;
    if (mode === 'select') targetList = [prefCode];
    if (mode === 'other') targetList = prefList.filter(code => code !== prefCode);

    const fetchPriority = mode === 'select' ? 'high' : 'low';
    const loadedRows = await Promise.all(targetList.map(code => fetchAndStorePrefSpots(code, fetchPriority)));

    if (mode === 'all') {
        window._isAllRegionLoaded = prefList.every(code => Array.isArray(window.prefSpotData[code]));
        return rebuildAllSpotData();
    }

    if (mode === 'other') {
        window._isAllRegionLoaded = prefList.every(code => Array.isArray(window.prefSpotData[code]));
        return loadedRows.flat();
    }

    // loadLocationJSON() は allspotData を参照するため、
    // select 取得後も現在ロード済みの県データを必ず集約しておく。
    rebuildAllSpotData();
    return window.prefSpotData[prefCode] || loadedRows[0] || [];
};

// =====================================================
// ■ スポットドット（.pref-dot）マーカー共通生成ヘルパー
// =====================================================
window._allRegionMarkersBuilt = window._allRegionMarkersBuilt || false;

function createRegionSpotDotMarker(spot, fallbackPrefCode = '') {
    if (!spot || typeof L === 'undefined') return null;
    const lat = Number(spot.lat);
    const lng = Number(spot.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

    let type = 'spot';
    if (spot.icon && spot.icon.startsWith('fish')) {
        const match = spot.icon.match(/fish\d+/);
        if (match) type = match[0];
    }

    const marker = L.marker(
        [lat, lng],
        {
            icon: L.divIcon({
                className: `pref-dot ${type}`,
                html: '',
                iconSize: [5, 5],
                iconAnchor: [2.5, 2.5]
            }),
            interactive: true,
            keyboard: false
        }
    );

    const resolvedPref = spot._prefCode
        || (spot.areaId ? String(spot.areaId).split('_')[0] : '')
        || fallbackPrefCode
        || window.currentPref
        || '';

    marker._spotData = spot;
    marker._prefCode = resolvedPref;

    marker._spotClickHandler = async function (ev) {
        if (ev && ev.originalEvent && typeof L !== 'undefined' && L.DomEvent) {
            L.DomEvent.stopPropagation(ev.originalEvent);
        }
        if (window.goBackGuard || window._isCrossPrefSwitching) return;

        const tappedLatLng = marker.getLatLng();
        const markerPref = String(marker._prefCode || spot._prefCode || '').trim();
        const isOtherPref = !!(markerPref && markerPref !== String(window.currentPref || '').trim());

        // AREA(Phase1)またはPhase2でドットをタップした場合は、他県なら無移動切替した上でそのままPhase2/スポット詳細へ進む
        if (window.currentAreaId || window.phase2Initialized) {
            let targetSpot = spot;
            if (isOtherPref) {
                window._isCrossPrefSwitching = true;
                try {
                    if (typeof window.switchPrefWithoutCamera === 'function') {
                        await window.switchPrefWithoutCamera(markerPref);
                    } else if (typeof window.selectPrefecture === 'function') {
                        const regionCode = window.currentRegion || 'KANTO';
                        await window.selectPrefecture(`${regionCode}_${markerPref}`, null, { skipCamera: true });
                    }
                    targetSpot = typeof window.findLoadedSpot === 'function' ? window.findLoadedSpot(spot) : spot;
                    if (targetSpot && targetSpot.areaId) {
                        window.currentAreaId = targetSpot.areaId;
                        const nextArea = (window.areaData || []).find(
                            a => `${a.areaId}_${a.individualId}` === String(targetSpot.areaId).trim()
                        );
                        if (nextArea && window.prefData && typeof setIdealQuery === 'function') {
                            setIdealQuery('pref', window.prefData.notes);
                            setIdealQuery('area', nextArea.name);
                            setIdealQuery('spot', null);
                        }
                        if (typeof showSpotsForArea === 'function') showSpotsForArea(window.currentAreaId);
                        if (typeof phase1menu === 'function') phase1menu(window.currentAreaId);
                        if (typeof syncGuideSections === 'function') syncGuideSections();
                    }
                } finally {
                    window._isCrossPrefSwitching = false;
                }
            } else {
                targetSpot = typeof window.findLoadedSpot === 'function' ? window.findLoadedSpot(spot) : spot;
                if (!window.phase2Initialized && targetSpot && targetSpot.areaId && String(targetSpot.areaId).trim() !== String(window.currentAreaId)) {
                    const nextArea = (window.areaData || []).find(
                        a => `${a.areaId}_${a.individualId}` === String(targetSpot.areaId).trim()
                    );
                    if (nextArea) {
                        window.currentAreaId = `${nextArea.areaId}_${nextArea.individualId}`;
                        if (window.prefData && typeof setIdealQuery === 'function') {
                            setIdealQuery('pref', window.prefData.notes);
                            setIdealQuery('area', nextArea.name);
                            setIdealQuery('spot', null);
                        }
                        if (typeof phase1menu === 'function') phase1menu(window.currentAreaId);
                        if (typeof syncGuideSections === 'function') syncGuideSections();
                    }
                }
            }
            if (typeof selectSpot === 'function') selectSpot(targetSpot);
            return;
        }

        // PREF画面で他県ドットをタップした場合もカメラを動かさずに県切替し、そのまま隣県AREAへ直行ズーム
        if (isOtherPref) {
            window._isCrossPrefSwitching = true;
            if (typeof destroyAreaUI === 'function' && window._nearestClickRegistered) {
                destroyAreaUI();
            }
            try {
                if (typeof window.switchPrefWithoutCamera === 'function') {
                    await window.switchPrefWithoutCamera(markerPref);
                } else if (typeof window.selectPrefecture === 'function') {
                    const regionCode = window.currentRegion || 'KANTO';
                    await window.selectPrefecture(`${regionCode}_${markerPref}`, null, { skipCamera: true });
                }
            } finally {
                window._isCrossPrefSwitching = false;
            }
        }

        const spotAreaId = String(spot.areaId || '').trim();
        let area = (window.areaData || []).find(
            a => `${a.areaId}_${a.individualId}` === spotAreaId
        );
        if (!area) {
            const areaIndividualId = spotAreaId.replace(`${window.currentPref}_`, '');
            area = (window.areaData || []).find(
                a => String(a.individualId || '').trim() === areaIndividualId
            );
        }
        if (!area && typeof window.resolveAreaFromLatLng === 'function') {
            area = window.resolveAreaFromLatLng(tappedLatLng);
        }
        if (!area) return;
        if (window.prefData && typeof setIdealQuery === 'function') {
            setIdealQuery('pref', window.prefData.notes);
            setIdealQuery('area', area.name);
            setIdealQuery('spot', null);
        }
        window.currentAreaId = `${area.areaId}_${area.individualId}`;
        window.currentSpotId = null;
        if (typeof destroyAreaUI === 'function' && window._nearestClickRegistered) {
            destroyAreaUI();
        }
        // PREF→AREAはドット座標へそのままフリー座標ズームし、所属エリアを展開する
        if (typeof selectArea === 'function') selectArea(area, { latLng: tappedLatLng });
    };

    marker._regionClickHandler = function () {
        handleRegionNearest(marker.getLatLng());
    };

    return marker;
}

// =====================================================
// ■ 広域マップで全県のドットを描画する関数
// =====================================================
async function showAllRegionSpots() {
    if (!window.map) return;

    if (
        window._allRegionMarkersBuilt &&
        window.regionSpotMarkers &&
        window.regionSpotMarkers.length > 0 &&
        window.regionAllSpotLayer &&
        window._isAllRegionLoaded
    ) {
        if (!window.map.hasLayer(window.regionAllSpotLayer)) {
            window.regionAllSpotLayer.addTo(window.map);
        }
        return;
    }

    if (window._buildingRegionSpotsPromise) {
        return window._buildingRegionSpotsPromise;
    }

    window._buildingRegionSpotsPromise = (async () => {
        try {
            window._allRegionMarkersBuilt = false;
            await loadPrefectureSpots(window.currentPref, 'all');
            const allSpots = Object.values(window.prefSpotData || {}).flat();
            const targetSpots = allSpots.filter(
                s => s &&
                    s.type !== 'pref' &&
                    s.type !== 'area' &&
                    s.individualId !== 'parent' &&
                    s.icon && String(s.icon).trim() !== ''
            );

            if (window.regionAllSpotLayer) {
                window.map.removeLayer(window.regionAllSpotLayer);
            }

            window.regionSpotMarkers = [];
            window.regionSpotMarkerMap = new Map();
            window.regionAllSpotLayer = L.layerGroup().addTo(window.map);

            // ★ 1フレームあたり4ms以内に収まる数だけドットを生成し、次フレームへバトンを渡す（カクつきゼロ）
            await new Promise(resolve => {
                let i = 0;
                function addSlice() {
                    const start = performance.now();
                    while (i < targetSpots.length && (performance.now() - start) < 4) {
                        const spot = targetSpots[i++];
                        const marker = createRegionSpotDotMarker(spot);
                        if (!marker) continue;

                        window.regionSpotMarkers.push(marker);
                        window.regionSpotMarkerMap.set(spot, marker);
                        window.regionAllSpotLayer.addLayer(marker);
                    }

                    if (i < targetSpots.length) {
                        requestAnimationFrame(addSlice);
                    } else {
                        resolve();
                    }
                }
                requestAnimationFrame(addSlice);
            });

            if (window.regionMarkers && window.regionMarkers.length > 0) {
                window.regionMarkers.forEach(m => {
                    if (m.setZIndexOffset) {
                        m.setZIndexOffset(1000);
                    }
                });
            }

            window._allRegionMarkersBuilt = window.regionSpotMarkers.length > 0 && !!window._isAllRegionLoaded;
        } finally {
            window._buildingRegionSpotsPromise = null;
        }
    })();

    return window._buildingRegionSpotsPromise;
}

function showPrefSpots() {
    const isSpotMode = (typeof window.isSpotScreen === 'function')
        ? window.isSpotScreen()
        : !!(window.currentSpotId || new URLSearchParams(window.location.search).get('spot'));

    // スポット詳細画面ではドットを隠すだけ（未生成時に全県ロードを暴発させない）
    if (isSpotMode) {
        if (Array.isArray(window.regionSpotMarkers) && window.regionSpotMarkers.length > 0) {
            window.regionSpotMarkers.forEach(marker => {
                const el = marker.getElement();
                if (!el) return;
                if (marker._regionClickHandler) marker.off('click', marker._regionClickHandler);
                if (marker._spotClickHandler) marker.off('click', marker._spotClickHandler);
                el.style.opacity = '0';
                el.style.pointerEvents = 'none';
                marker._regionRepresentative = false;
            });
        }
        return;
    }

    // 全県ドットが未構築であれば、必ず showAllRegionSpots() を完走させてから表示状態を反映する
    if (
        !window._allRegionMarkersBuilt ||
        !window.regionSpotMarkers ||
        window.regionSpotMarkers.length === 0 ||
        !window.regionAllSpotLayer
    ) {
        if (typeof showAllRegionSpots === 'function') {
            const buildAndShow = async () => {
                await showAllRegionSpots();
                if (window.regionSpotMarkers && window.regionSpotMarkers.length > 0) {
                    showPrefSpots();
                }
            };
            if (window._firstTileLoaded || typeof window.runAfterTileLoad !== 'function') {
                buildAndShow();
            } else {
                window.runAfterTileLoad(buildAndShow);
            }
        }
        return;
    }

    if (window.map && !window.map.hasLayer(window.regionAllSpotLayer)) {
        window.regionAllSpotLayer.addTo(window.map);
    }

    const selectedPref = String(window.currentPref || '');

    const mapContainer = (window.map && typeof window.map.getContainer === 'function')
        ? window.map.getContainer()
        : null;
    const isPhase2Mode = !!(
        window.phase2Initialized ||
        window._isRestoringSpot ||
        (mapContainer && mapContainer.classList.contains('is-spot-mode'))
    );

    if (!window.currentPref) {
        window.regionSpotMarkers.forEach(marker => {
            const el = marker.getElement();
            if (!el) return;
            if (marker._regionClickHandler) marker.off('click', marker._regionClickHandler);
            if (marker._spotClickHandler) marker.off('click', marker._spotClickHandler);
            el.style.opacity = '1';
            el.style.pointerEvents = 'none';
            marker._regionRepresentative = false;
        });
        if (!isPhase2Mode && typeof showRoadLayers === 'function') showRoadLayers();
        return;
    }

    window.regionSpotMarkers.forEach(marker => {
        const spot = marker._spotData;
        const el = marker.getElement();
        if (!spot || !el) return;

        const markerPref = String(marker._prefCode || '');
        if (marker._regionClickHandler) marker.off('click', marker._regionClickHandler);
        if (marker._spotClickHandler) marker.off('click', marker._spotClickHandler);

        if (markerPref === selectedPref) {
            el.style.opacity = '1';
            el.style.pointerEvents = 'auto';
            marker.on('click', marker._spotClickHandler);
        } else {
            // 他県ドットも薄く表示しつつタップ可能にして、そのまま隣県へ直行できるようにする
            el.style.opacity = '0.45';
            el.style.pointerEvents = 'auto';
            marker.on('click', marker._spotClickHandler);
        }
        marker._regionRepresentative = false;
    });
    if (!isPhase2Mode && typeof showRoadLayers === 'function') showRoadLayers();
}

function handleRegionNearest(latlng) {
    if (!window.map) return;
    if (!window.regionPrefData || !window.regionPrefData.length) return;

    let nearest = null;
    let minDist = Infinity;

    for (const pref of window.regionPrefData) {
        const dist = window.map.distance(latlng, L.latLng(pref.lat, pref.lng));
        if (dist < minDist) {
            minDist = dist;
            nearest = pref;
        }
    }

    if (!nearest) return;

    if (window.regionNearestClickHandler) {
        window.map.off('click', window.regionNearestClickHandler);
    }

    window.selectPrefecture(`${nearest.regionCode}_${nearest.prefCode}`);
}


// ==========================================
// REGION 初期表示：SEO・マーカー・レイヤー等
// ==========================================
function renderRegion() {
    const rawRegionName = window.regionData ? window.regionData.name : '関東地方';
    const regionName = String(rawRegionName).trim().toUpperCase() === 'KANTO' ? '関東地方' : (rawRegionName || '関東地方');
    let regionHtml = '<ul style="list-style-type:none; padding-left:5px; margin:0;">';

    (window.regionPrefData || []).forEach(pref => {
        const linkUrl = `/?region=${encodeURIComponent(regionName)}&pref=${encodeURIComponent(pref.prefName)}`;
        regionHtml += `<li style="margin:8px 0; font-size:14px;"><a href="${linkUrl}" style="color:#191970; text-decoration:none; position:relative; padding-left:12px; transition:opacity 0.2s ease;"><span style="position:absolute; left:0; top:50%; transform:translateY(-50%); font-size:8px; opacity:0.6;">▶</span>${pref.prefName}の釣り場一覧を見る</a></li>`;
    });

    regionHtml += '</ul>';
    const regionTitle = regionName + 'の釣りエリア一覧';
    window.regionSeoHtml = regionHtml;
    window.regionSeoTitle = regionTitle;

    const titleSpan = document.getElementById('seo-list-title');
    const linkContainer = document.getElementById('seo-link-container');
    if (titleSpan) titleSpan.textContent = regionTitle;
    if (linkContainer) linkContainer.innerHTML = regionHtml;

    // マーカー生成・ソナー表示まで完了するPromiseを返す。
    // runAfterTileLoad のキューを利用し、タイル表示後に実行する。
    const buildRegionMarkers = async () => {
        try {
            if (typeof showAllRegionSpots === 'function') {
                await showAllRegionSpots();
            }
        } finally {
            if (typeof renderCrowdImage === 'function') {
                renderCrowdImage();
            }
        }
    };

    let markerPromise;
    if (typeof window.runAfterTileLoad === 'function') {
        markerPromise = new Promise((resolve, reject) => {
            window.runAfterTileLoad(() => buildRegionMarkers().then(resolve, reject));
        });
    } else {
        markerPromise = buildRegionMarkers();
    }

    if (typeof showRoadLayers === 'function') showRoadLayers();

    return markerPromise;
}


// ==========================================
// 新JSON天気データ取得・付与
// AddWeather(prefCode, mode)       : 沿岸部
// AddInLandWeather(prefCode, mode) : 内陸部
// mode = select / other / all
// ==========================================
window.prefWeatherJsonCache = window.prefWeatherJsonCache || {};
window.prefWeatherJsonPromises = window.prefWeatherJsonPromises || {};
window.prefWeatherJsonApplied = window.prefWeatherJsonApplied || {};
window.prefWeatherJsonApplyPromises = window.prefWeatherJsonApplyPromises || {};
window.regionWeatherAllDone = window.regionWeatherAllDone || {};
window.regionWeatherAllPromises = window.regionWeatherAllPromises || {};
window.regionWeatherAllResults = window.regionWeatherAllResults || {};

function getTodayYmdJST() {
    const now = new Date();
    const jst = new Date(now.getTime() + (now.getTimezoneOffset() + 540) * 60000);
    const y = jst.getFullYear();
    const m = String(jst.getMonth() + 1).padStart(2, '0');
    const d = String(jst.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function calcWeatherDateDiffDays(jsonDateStr) {
    if (!jsonDateStr || typeof jsonDateStr !== 'string') return 0;
    const m = jsonDateStr.trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (!m) return 0;
    const jsonUtc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));

    const now = new Date();
    const jst = new Date(now.getTime() + (now.getTimezoneOffset() + 540) * 60000);
    const todayUtc = Date.UTC(jst.getFullYear(), jst.getMonth(), jst.getDate());

    const diff = Math.floor((todayUtc - jsonUtc) / 86400000);
    return diff > 0 ? diff : 0;
}

function normalizeWeatherJsonByDate(data) {
    if (!data || !data.spots || typeof data.spots !== 'object') return data;
    for (const spotName of Object.keys(data.spots)) {
        const raw = data.spots[spotName];
        if (raw && (Array.isArray(raw.h) || Array.isArray(raw.d)) && !Array.isArray(raw.hourly)) {
            data.spots[spotName] = expandSpotWeatherV2(raw);
        }
    }
    const diffDays = calcWeatherDateDiffDays(data.date);
    if (diffDays <= 0) return data;

    for (const spotName of Object.keys(data.spots)) {
        const w = data.spots[spotName];
        if (!w || typeof w !== 'object') continue;

        if (Array.isArray(w.hourly)) {
            const hourlyLen = w.hourly.length;
            if (diffDays < hourlyLen) {
                w.hourly = w.hourly.slice(diffDays);
            } else {
                const dailySkip = diffDays - hourlyLen;
                w.hourly = [];
                if (Array.isArray(w.daily) && dailySkip > 0) {
                    w.daily = w.daily.slice(dailySkip);
                }
            }
        }
    }

    data.date = getTodayYmdJST();
    return data;
}

function loadPrefWeatherJson(prefCode, inland = false) {
    if (!prefCode) return Promise.resolve(null);
    const regionCode = window.currentRegion || 'KANTO';
    const key = regionCode + '_' + (inland ? 'inland_' : 'coastal_') + prefCode;
    if (window.prefWeatherJsonCache[key]) {
        return Promise.resolve(normalizeWeatherJsonByDate(window.prefWeatherJsonCache[key]));
    }
    if (window.prefWeatherJsonPromises[key]) return window.prefWeatherJsonPromises[key];

    const fileName = inland ? prefCode + '_InLandwhether.json' : prefCode + '_whether.json';
    const url = '/data/' + fileName;

    window.prefWeatherJsonPromises[key] = fetch(url)
        .then(res => {
            if (!res.ok) throw new Error("Weather JSON fetch failed: " + res.status);
            return res.json();
        })
        .then(data => {
            if (!data || !data.spots || typeof data.spots !== 'object') {
                throw new Error("Weather JSON の spots が見つかりません: " + url);
            }
            normalizeWeatherJsonByDate(data);
            window.prefWeatherJsonCache[key] = data;
            return data;
        })
        .catch(error => {
            delete window.prefWeatherJsonPromises[key];
            console.error("天気JSON取得エラー:", prefCode, inland ? '内陸' : '沿岸', error);
            return null;
        });
    return window.prefWeatherJsonPromises[key];
}

function applyPrefWeatherJson(prefCode, inland = false) {
    if (!prefCode) return Promise.resolve(0);
    const regionCode = window.currentRegion || 'KANTO';
    const applyKey = regionCode + '_' + (inland ? 'inland_' : 'coastal_') + prefCode;

    if (window.prefWeatherJsonApplied[applyKey]) return Promise.resolve(0);
    if (window.prefWeatherJsonApplyPromises[applyKey]) return window.prefWeatherJsonApplyPromises[applyKey];

    const rows = window.prefSpotData && window.prefSpotData[prefCode];
    if (!Array.isArray(rows)) return Promise.resolve(0);

    const applyPromise = loadPrefWeatherJson(prefCode, inland).then(data => {
        if (!data || !data.spots || typeof data.spots !== 'object') return 0;
        let applied = 0;
        for (const spot of rows) {
            if (inland) {
                const spotId = String(spot.individualId || spot.id || "");
                if (!spotId.startsWith("L")) continue;
            }
            const weather = data.spots[spot.name];
            if (!weather) continue;
            spot.whether = weather;
            applied++;
        }
        window.prefWeatherJsonApplied[applyKey] = true;
        return applied;
    });

    window.prefWeatherJsonApplyPromises[applyKey] = applyPromise.then(result => {
        delete window.prefWeatherJsonApplyPromises[applyKey];
        return result;
    }).catch(error => {
        delete window.prefWeatherJsonApplyPromises[applyKey];
        console.error("天気JSON付与エラー:", prefCode, inland ? '内陸' : '沿岸', error);
        return 0;
    });
    return window.prefWeatherJsonApplyPromises[applyKey];
}

function runPrefWeatherJson(prefCode, mode, inland) {
    if (!['select', 'other', 'all'].includes(mode) || (mode !== 'all' && !prefCode)) {
        return Promise.reject(new Error("天気JSONの mode は select / other / all を指定してください"));
    }
    const regionCode = window.currentRegion || 'KANTO';
    const allKey = regionCode + '_' + (inland ? 'inland' : 'coastal');

    if (mode === 'all') {
        if (window.regionWeatherAllDone[allKey]) return Promise.resolve(window.regionWeatherAllResults[allKey] || 0);
        if (window.regionWeatherAllPromises[allKey]) return window.regionWeatherAllPromises[allKey];
    }

    const runPromise = (async () => {
        const csvData = await loadRegionCsvData();
        const prefList = [...new Set((csvData && csvData.prefRows || []).map(row => row.prefCode).filter(Boolean))];
        const targetList = mode === 'select'
            ? [prefCode]
            : mode === 'other'
                ? prefList.filter(code => code !== prefCode)
                : prefList;

        let totalApplied = 0;
        let allSucceeded = true;
        for (const code of targetList) {
            if (!Array.isArray(window.prefSpotData && window.prefSpotData[code])) {
                // このリポジトリの県別location管理関数を利用して取得する。
                await loadPrefectureSpots(code, 'select');
            }
            totalApplied += await applyPrefWeatherJson(code, inland);
            const applyKey = regionCode + '_' + (inland ? 'inland_' : 'coastal_') + code;
            if (!window.prefWeatherJsonApplied[applyKey]) allSucceeded = false;
        }
        return { totalApplied, allSucceeded };
    })();

    if (mode !== 'all') return runPromise.then(result => result.totalApplied);

    const allPromise = runPromise.then(result => {
        if (!result.allSucceeded) {
            throw new Error("全県の天気JSON付与が完了していません。失敗した県は再試行できます: " + allKey);
        }
        window.regionWeatherAllDone[allKey] = true;
        window.regionWeatherAllResults[allKey] = result.totalApplied;
        return result.totalApplied;
    }).finally(() => {
        delete window.regionWeatherAllPromises[allKey];
    });
    window.regionWeatherAllPromises[allKey] = allPromise;
    return allPromise;
}

function AddWeather(prefCode, mode = 'select') {
    return runPrefWeatherJson(prefCode, mode, false);
}

function AddInLandWeather(prefCode, mode = 'select') {
    return runPrefWeatherJson(prefCode, mode, true);
}

// ==========================================
// 新天気v2 JSON取得・列指向展開＆付与（沿岸・内陸統合1ファイル版）
// AddWeatherV2(prefCode, mode) : mode = select / other / all
// ==========================================
window.prefWeatherV2Cache = window.prefWeatherV2Cache || {};
window.prefWeatherV2Promises = window.prefWeatherV2Promises || {};
window.prefWeatherV2Applied = window.prefWeatherV2Applied || {};
window.prefWeatherV2ApplyPromises = window.prefWeatherV2ApplyPromises || {};
window.regionWeatherV2AllDone = window.regionWeatherV2AllDone || {};
window.regionWeatherV2AllPromises = window.regionWeatherV2AllPromises || {};
window.regionWeatherV2AllResults = window.regionWeatherV2AllResults || {};

function expandSpotWeatherV2(rawSpot) {
    if (!rawSpot || typeof rawSpot !== 'object') return null;
    if (Array.isArray(rawSpot.hourly) || Array.isArray(rawSpot.daily)) return rawSpot;

    const hRaw = Array.isArray(rawSpot.h) ? rawSpot.h : [];
    const dRaw = Array.isArray(rawSpot.d) ? rawSpot.d : [];

    const hourly = hRaw.map(dayArr => {
        if (!Array.isArray(dayArr) || dayArr.length < 5) return null;
        const isCoastal = dayArr.length >= 10;
        const codes   = dayArr[0] || [];
        const temps   = dayArr[1] || [];
        const pops    = dayArr[2] || [];
        const precips = dayArr[3] || [];
        const wspds   = dayArr[4] || [];
        const wdirs   = isCoastal ? (dayArr[5] || []) : null;
        const waves   = isCoastal ? (dayArr[6] || []) : null;

        const len = codes.length;
        const rows = new Array(len);
        for (let i = 0; i < len; i++) {
            if (isCoastal) {
                rows[i] = [
                    codes[i] ?? 0,
                    temps[i] ?? 0,
                    pops[i] ?? 0,
                    precips[i] ?? 0,
                    wspds[i] ?? 0,
                    wdirs[i] ?? 0,
                    waves[i] ?? 0
                ];
            } else {
                rows[i] = [
                    codes[i] ?? 0,
                    temps[i] ?? 0,
                    pops[i] ?? 0,
                    precips[i] ?? 0,
                    wspds[i] ?? 0
                ];
            }
        }

        if (isCoastal) {
            return {
                weather: rows,
                oneday: {
                    avg: Number(dayArr[7] ?? 0),
                    sunrise: Number(dayArr[8] ?? 360),
                    sunset: Number(dayArr[9] ?? 1080)
                }
            };
        }
        return { weather: rows };
    }).filter(Boolean);

    const daily = dRaw.map(dayArr => {
        if (!Array.isArray(dayArr) || dayArr.length < 2) return null;
        const isCoastal = dayArr.length >= 6;
        if (isCoastal) {
            return {
                weather: [dayArr[0] ?? 0, dayArr[1] ?? 0],
                dailyEx: {
                    avg: Number(dayArr[2] ?? 0),
                    wave: Number(dayArr[3] ?? 0),
                    sunrise: Number(dayArr[4] ?? 360),
                    sunset: Number(dayArr[5] ?? 1080)
                }
            };
        }
        return {
            weather: [dayArr[0] ?? 0, dayArr[1] ?? 0]
        };
    }).filter(Boolean);

    return { hourly, daily };
}
window.expandSpotWeatherV2 = expandSpotWeatherV2;

function loadPrefWeatherV2Json(prefCode) {
    if (!prefCode) return Promise.resolve(null);
    const cleanPref = String(prefCode).trim().toUpperCase();
    const regionCode = window.currentRegion || 'KANTO';
    const key = `${regionCode}_v2_${cleanPref}`;

    if (window.prefWeatherV2Cache[key]) {
        return Promise.resolve(normalizeWeatherJsonByDate(window.prefWeatherV2Cache[key]));
    }
    if (window.prefWeatherV2Promises[key]) return window.prefWeatherV2Promises[key];

    const url = `/data/${cleanPref}_weather_v2.json`;

    window.prefWeatherV2Promises[key] = fetch(url)
        .then(res => {
            if (!res.ok) throw new Error('Weather v2 JSON fetch failed: ' + res.status);
            return res.json();
        })
        .then(data => {
            if (!data || !data.spots || typeof data.spots !== 'object') {
                throw new Error('Weather v2 JSON の spots が見つかりません: ' + url);
            }
            for (const spotName of Object.keys(data.spots)) {
                data.spots[spotName] = expandSpotWeatherV2(data.spots[spotName]);
            }
            normalizeWeatherJsonByDate(data);
            window.prefWeatherV2Cache[key] = data;
            return data;
        })
        .catch(error => {
            delete window.prefWeatherV2Promises[key];
            console.error('天気v2 JSON取得エラー:', cleanPref, error);
            return null;
        });

    return window.prefWeatherV2Promises[key];
}
window.loadPrefWeatherV2Json = loadPrefWeatherV2Json;

function applyPrefWeatherV2Json(prefCode) {
    if (!prefCode) return Promise.resolve(0);
    const cleanPref = String(prefCode).trim().toUpperCase();
    const regionCode = window.currentRegion || 'KANTO';
    const applyKey = `${regionCode}_v2_${cleanPref}`;

    if (window.prefWeatherV2Applied[applyKey]) return Promise.resolve(0);
    if (window.prefWeatherV2ApplyPromises[applyKey]) return window.prefWeatherV2ApplyPromises[applyKey];

    const v2Entry = window.prefLocationV2 && window.prefLocationV2[cleanPref];
    const spotMap = v2Entry && v2Entry.spotMap ? v2Entry.spotMap : null;
    const rows = window.prefSpotData && window.prefSpotData[cleanPref];
    if (!spotMap && !Array.isArray(rows)) return Promise.resolve(0);

    const applyPromise = loadPrefWeatherV2Json(cleanPref).then(data => {
        if (!data || !data.spots || typeof data.spots !== 'object') return 0;
        let applied = 0;
        if (spotMap) {
            for (const spotName of Object.keys(data.spots)) {
                const spot = spotMap[spotName];
                if (!spot) continue;
                spot.whether = data.spots[spotName];
                applied++;
            }
        } else {
            for (const spot of rows) {
                const weather = data.spots[spot.name];
                if (!weather) continue;
                spot.whether = weather;
                applied++;
            }
        }
        window.prefWeatherV2Applied[applyKey] = true;
        return applied;
    });

    window.prefWeatherV2ApplyPromises[applyKey] = applyPromise.then(result => {
        delete window.prefWeatherV2ApplyPromises[applyKey];
        return result;
    }).catch(error => {
        delete window.prefWeatherV2ApplyPromises[applyKey];
        console.error('天気v2 JSON付与エラー:', cleanPref, error);
        return 0;
    });

    return window.prefWeatherV2ApplyPromises[applyKey];
}

function runPrefWeatherV2Json(prefCode, mode = 'select') {
    if (!['select', 'other', 'all'].includes(mode) || (mode !== 'all' && !prefCode)) {
        return Promise.reject(new Error('天気v2 JSONの mode は select / other / all を指定してください'));
    }
    const regionCode = window.currentRegion || 'KANTO';
    const allKey = `${regionCode}_v2_all`;

    if (mode === 'all') {
        if (window.regionWeatherV2AllDone[allKey]) return Promise.resolve(window.regionWeatherV2AllResults[allKey] || 0);
        if (window.regionWeatherV2AllPromises[allKey]) return window.regionWeatherV2AllPromises[allKey];
    }

    const runPromise = (async () => {
        const csvData = await loadRegionCsvData();
        const prefList = [...new Set((csvData && csvData.prefRows || []).map(row => row.prefCode).filter(Boolean))];
        const targetList = mode === 'select'
            ? [prefCode]
            : mode === 'other'
                ? prefList.filter(code => code !== prefCode)
                : prefList;

        let totalApplied = 0;
        let allSucceeded = true;
        for (const code of targetList) {
            if (!Array.isArray(window.prefSpotData && window.prefSpotData[code])) {
                await loadPrefectureSpots(code, 'select');
            }
            totalApplied += await applyPrefWeatherV2Json(code);
            const applyKey = `${regionCode}_v2_${String(code).trim().toUpperCase()}`;
            if (!window.prefWeatherV2Applied[applyKey]) allSucceeded = false;
        }
        return { totalApplied, allSucceeded };
    })();

    if (mode !== 'all') return runPromise.then(result => result.totalApplied);

    const allPromise = runPromise.then(result => {
        if (!result.allSucceeded) {
            throw new Error('全県の天気v2 JSON付与が完了していません。失敗した県は再試行できます: ' + allKey);
        }
        window.regionWeatherV2AllDone[allKey] = true;
        window.regionWeatherV2AllResults[allKey] = result.totalApplied;
        return result.totalApplied;
    }).finally(() => {
        delete window.regionWeatherV2AllPromises[allKey];
    });
    window.regionWeatherV2AllPromises[allKey] = allPromise;
    return allPromise;
}

function AddWeatherV2(prefCode, mode = 'select') {
    return runPrefWeatherV2Json(prefCode, mode);
}
window.AddWeatherV2 = AddWeatherV2;

// ==========================================
// REGION 初期ロード管理
// ==========================================
async function region_management() {
    const btn = document.getElementById('map-back-btn');
    if (btn) btn.style.display = 'none';

    if (window.map) {
        window.map.setMinZoom(0);
        window.map.setMaxZoom(18);
        window.map.setMaxBounds(null);
        window.map.dragging.enable();
        window.map.scrollWheelZoom.enable();
        window.map.doubleClickZoom.enable();
        window.map.touchZoom.enable();
        window.map.stop();

        if (typeof window.disableAreaFreeZoomClick === 'function') {
            window.disableAreaFreeZoomClick();
        }
        if (window.nearestClickHandler) {
            window.map.off('click', window.nearestClickHandler);
            window.nearestClickEnabled = false;
        }

        // 前回のREGION画面で登録したクリックイベントを先に解除する。
        if (window.regionNearestClickHandler) {
            window.map.off('click', window.regionNearestClickHandler);
        }
    }

    const isRegionReady = await loadRegionCSV();
    if (!isRegionReady) return;

    if (typeof updateSeoMeta === 'function') updateSeoMeta();
    if (typeof renderSpotRanking === 'function') renderSpotRanking();
    if (typeof syncGuideSections === 'function') syncGuideSections();

    const prefList = [...new Set(
        (window.regionPrefData || []).map(item => item.prefCode).filter(Boolean)
    )];
    const regionCode = window.currentRegion || 'KANTO';

    // 地図描画と全県のlocation.json取得を並行して進める。
    const drawPromise = window.regionData
        ? drawLocation(
            window.regionData.name,
            window.regionData.lat,
            window.regionData.lng,
            window.regionData.zoom
        )
        : Promise.resolve();

    const spotsPromise = loadPrefectureSpots(null, 'other');

    // drawLocation完了後、全件マーカー表示と沿岸・内陸の天気JSON取得を同時に開始する。
    await Promise.all([drawPromise, spotsPromise]);

    const markerPromise = renderRegion();

    const commonPromise = Promise.all([
        typeof window.loadRoadData === 'function' ? window.loadRoadData() : Promise.resolve(null),
        typeof DepthMapController !== 'undefined' ? DepthMapController.loadData() : Promise.resolve(null),
        typeof loadICData === 'function' ? loadICData() : Promise.resolve(null)
    ]).catch(error => {
        console.error('共通データ先行取得エラー:', error);
        return null;
    });

    const weatherPromise = AddWeatherV2(null, 'all').then(() => {
        if (typeof rebuildAllSpotData === 'function') rebuildAllSpotData();
    }).catch(error => {
        console.error('全県天気JSON読み込みエラー:', error);
    });

    const fishPromises = prefList.map(prefCode => {
        const fishUrl = `/${regionCode}/${prefCode}_fish.json`;
        return typeof loadFishDataForPref === 'function'
            ? loadFishDataForPref(prefCode, fishUrl)
            : Promise.resolve(null);
    });

    const fishPromise = Promise.all(fishPromises).catch(error => {
        console.error('全県魚種データ読み込みエラー:', error);
    });

    // マーカー・天気・魚種・共通レイヤーの処理完了後に地図クリックを有効化する。
    await Promise.allSettled([markerPromise, commonPromise, weatherPromise, fishPromise]);

    if (window.map) {
        window.regionNearestClickHandler = function(e) {
            handleRegionNearest(e.latlng);
        };
        window.map.off('click', window.regionNearestClickHandler);
        window.map.on('click', window.regionNearestClickHandler);
    }

    return true;
}

// ==========================================
// 魚種データ処理
// ==========================================

// ==========================================
// ★ 魚種データ取得・付与
// ==========================================
window.fishDataCache = window.fishDataCache || {};
window.fishDataPromises = window.fishDataPromises || {};

function loadFishDataForPref(pref, fishUrl) {
    if (!pref || !fishUrl) return Promise.resolve(null);
    if (window.fishDataCache[pref]) {
        const cachedSpots = window.prefSpotData?.[pref];
        if (Array.isArray(cachedSpots)) applyFishDataToSpots(cachedSpots, window.fishDataCache[pref]);
        return Promise.resolve(window.fishDataCache[pref]);
    }
    if (window.fishDataPromises[pref]) return window.fishDataPromises[pref];

    window.fishDataPromises[pref] = fetch(fishUrl)
        .then(res => {
            if (!res.ok) throw new Error("fish.json fetch failed: " + res.status);
            return res.json();
        })
        .then(fishData => {
            if (fishData && typeof fishData === 'object') {
                window.fishDataCache[pref] = fishData;
                const targetSpots = window.prefSpotData?.[pref];
                if (Array.isArray(targetSpots)) applyFishDataToSpots(targetSpots, fishData);
            }
            return fishData;
        })
        .catch(error => {
            delete window.fishDataPromises[pref];
            console.error('魚データ読み込みエラー:', pref, error);
            return null;
        });

    return window.fishDataPromises[pref];
}

function loadFishDataAsync(pref, fishUrl) {
    if (!pref || !fishUrl) return Promise.resolve(null);
    const promise = loadFishDataForPref(pref, fishUrl);
    return promise.then(fishData => {
        if (fishData && window.currentPref === pref) {
            window.fishData = fishData;
            if (window.spotData) applyFishDataToSpots(window.spotData, fishData);
            if (window.currentSpotId && window.spotData) {
                const activeSpot = (window.currentAreaId
                    ? window.spotData.find(s => String(s.areaId) === String(window.currentAreaId) && String(s.individualId) === String(window.currentSpotId))
                    : null)
                    || window.spotData.find(s => String(s.individualId) === String(window.currentSpotId));
                if (activeSpot && activeSpot.URL) {
                    const hasZoom = !!(activeSpot.zoom && String(activeSpot.zoom).trim() !== '');
                    if (hasZoom && typeof showFishMarkers === 'function') showFishMarkers(activeSpot.URL);
                    if (typeof updateSeoMeta === 'function') updateSeoMeta();
                }
            }
        }
        return fishData;
    });
}

const fishDataDictionaryCache = new WeakMap();

function getFishDataDictionary(fishData) {
    if (!fishData || typeof fishData !== 'object') return null;
    if (fishDataDictionaryCache.has(fishData)) return fishDataDictionaryCache.get(fishData);

    const fishDict = {};
    for (const regKey in fishData) {
        const areaSpots = fishData[regKey];
        if (!areaSpots || typeof areaSpots !== 'object') continue;
        for (const spotName in areaSpots) {
            fishDict[spotName] = areaSpots[spotName];
        }
    }

    fishDataDictionaryCache.set(fishData, fishDict);
    return fishDict;
}

function applyFishDataToSpots(spots, fishData) {
    if (!Array.isArray(spots)) return;

    if (!fishData || typeof fishData !== 'object') {
        spots.forEach(spot => {
            spot.URL = "";
        });
        return;
    }

    const fishDict = getFishDataDictionary(fishData);

    spots.forEach(spot => {
        const spotFishData = fishDict[spot.name];
        if (!spotFishData) {
            spot.URL = "";
            return;
        }

        const fishList = [];
        for (const fishName in spotFishData) {
            const info = spotFishData[fishName];
            if (info && typeof info.coords === 'string' && info.coords !== '') {
                const points = info.coords.split('|');
                points.forEach(pt => {
                    const [lat, lng] = pt.split(',');
                    if (lat && lng) fishList.push(`${fishName}|${lat}|${lng}`);
                });
            }
        }
        spot.URL = fishList.join(',');
    });
}

// ==========================================
// ★ SNS釣果データ (integrated_catch.json) 読み込み＆ソナー表示
// （ズーム12以下で表示 ／ 12.5以上で非表示＆確実ポップアップ表示対応版）
// ==========================================

const DEFAULT_SNS_SONAR_OPTIONS = {
  targetFish: null,     // 特定魚種のみ表示する場合は魚種名を指定
  maxSonars: 18,        // 表示するソナーの最大数
  minDistanceKm: 10.0,  // ソナー同士の最小間隔（km）
  maxVisibleZoom: 12.0, // ズーム12以下のみ表示
  // ★ ズームレベルごとの基準ソナーサイズ（px）：縮尺に合わせて一回り大きく調整
  sizeByZoom: {
    0: 48,   // 広域（Zoom 8以下）
    9: 64,   // Zoom 9〜10
    11: 82,  // Zoom 11
    12: 96   // Zoom 12
  },
  onSonarClick: null
};

window.snsCatchData = window.snsCatchData || [];
window.isSnsCatchLoaded = window.isSnsCatchLoaded || false;
window._isSnsCatchLoading = window._isSnsCatchLoading || false;
window.snsSonarLayerGroup = null;
window.snsSonarTextLayerGroup = null;
window._snsDisplayPoints = [];
window._currentSnsSonarOptions = { ...DEFAULT_SNS_SONAR_OPTIONS };
window._isSnsSonarOpaque = false;
window._activeSnsPopup = null;

// 2点間の距離（km）を計算
function calcSnsDistanceKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// 現在のズームに応じた基準サイズ
function resolveBaseSonarSizeForZoom(zoom, sizeByZoom) {
  if (typeof sizeByZoom === 'number') return sizeByZoom;
  const mapObj = sizeByZoom || DEFAULT_SNS_SONAR_OPTIONS.sizeByZoom;
  const thresholds = Object.keys(mapObj).map(Number).sort((a, b) => a - b);
  let resolvedSize = 60;
  for (const t of thresholds) {
    if (zoom >= t) resolvedSize = mapObj[t];
  }
  return resolvedSize;
}

// 経過日数による縮小倍率（当日〜6日: 1.0 / 7〜13日: 0.5 / 14〜20日: 0.25 / 21日〜: 0.125）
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

// SNS別クラス判定（X:黒, Insta:ピンク, FB:水色, Threads:白, YouTube:赤, Blog:標準）
function getSnsColorClass(source) {
  const s = String(source || '').toLowerCase();
  if (s.includes('youtube')) return 'sns-youtube';
  if (s.includes('instagram')) return 'sns-instagram';
  if (s === 'x' || s.includes('twitter')) return 'sns-x';
  if (s.includes('facebook')) return 'sns-facebook';
  if (s.includes('threads')) return 'sns-threads';
  if (s === 'blog' || s.includes('ブログ')) return 'sns-blog';
  return 'sns-default';
}

// SNS別表示ラベル（Blogは店舗名/サイト名を表示）
function getSnsDisplayName(source, shopName) {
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
  return 'SNS';
}

// ソナー非表示化関数
window.hideSnsSonarLayer = function() {
  window._isSnsSonarOpaque = false;
  if (!window.map) return;

  const sonarPane = window.map.getPane('snsSonarPane');
  if (sonarPane) {
    sonarPane.style.opacity = '0';
    sonarPane.style.pointerEvents = 'none';
  }

  const textPane = window.map.getPane('snsSonarTextPane');
  if (textPane) {
    textPane.style.opacity = '0';
    textPane.style.pointerEvents = 'none';
  }

  if (window._activeSnsPopup) {
    window.map.closePopup(window._activeSnsPopup);
    window._activeSnsPopup = null;
  }

  if (window.snsSonarTextLayerGroup) {
    window.snsSonarTextLayerGroup.eachLayer(marker => {
      const hit = marker.getElement()?.querySelector('.sns-sonar-fish-hit');
      if (hit) hit.classList.add('is-hidden-hit');
    });
  }
};

// ソナー本体描画（SNSデータ取得は header.js / routeUpdate 側に一本化）
window.showSnsSonarLayer = async function(customOptions = {}) {
  if (!window.map) return;

  const opts = {
    ...DEFAULT_SNS_SONAR_OPTIONS,
    ...customOptions,
    sizeByZoom: customOptions.sizeByZoom || DEFAULT_SNS_SONAR_OPTIONS.sizeByZoom
  };
  window._currentSnsSonarOptions = opts;

  const baseSns = Array.isArray(window.snsCatchData) ? window.snsCatchData : [];
  // YouTube・釣具店ブログは直近21日以内（ソナー減衰カーブ対象内）のみ広域ソナーへ合流
  const ytRecentForSonar = (Array.isArray(window.youtubeRecentData) ? window.youtubeRecentData : []).filter(item => {
    if (!item || !item.date) return false;
    return getSonarAgeScale(item.date) > 0.125;
  });
  const blogRecentForSonar = (Array.isArray(window.blogRecentData) ? window.blogRecentData : []).filter(item => {
    if (!item || !item.date) return false;
    return getSonarAgeScale(item.date) > 0.125;
  });
  const combinedSonarData = [...baseSns, ...ytRecentForSonar, ...blogRecentForSonar];
  if (!combinedSonarData.length) return;

  if (!window.map.getPane('snsSonarPane')) {
    window.map.createPane('snsSonarPane');
    const pane = window.map.getPane('snsSonarPane');
    pane.style.zIndex = 650;
    pane.style.opacity = '0';
    pane.style.pointerEvents = 'none';
    pane.style.transition = 'opacity 0.4s ease';
  }

  if (!window.snsSonarLayerGroup) {
    window.snsSonarLayerGroup = L.layerGroup().addTo(window.map);
    window.map.on('zoomend', updateSnsSonarOnZoom);
  } else {
    window.snsSonarLayerGroup.clearLayers();
    if (!window.map.hasLayer(window.snsSonarLayerGroup)) {
      window.snsSonarLayerGroup.addTo(window.map);
    }
  }

  // 同一座標集計
  const uniqueCoords = new Map();
  combinedSonarData.forEach(item => {
    if (!item || !item.lat || !item.lng) return;
    if (opts.targetFish && item.fish !== opts.targetFish) return;

    const key = `${Number(item.lat).toFixed(3)}_${Number(item.lng).toFixed(3)}`;
    const existing = uniqueCoords.get(key);
    const itemDate = String(item.date || '');

    if (!existing) {
      uniqueCoords.set(key, {
        lat: Number(item.lat),
        lng: Number(item.lng),
        date: itemDate,
        fish: item.fish || '',
        area_name: item.area_name || '',
        url: item.url || '',
        source: item.source || 'SNS',
        shop_name: item.shop_name || '',
        method: Array.isArray(item.method) ? item.method : [],
        channel_name: item.channel_name || '',
        count: 1,
        records: [item]
      });
    } else {
      existing.count += 1;
      existing.records.push(item);
      if (itemDate >= existing.date) {
        existing.date = itemDate;
        if (item.fish) existing.fish = item.fish;
        if (item.area_name) existing.area_name = item.area_name;
        if (item.url) existing.url = item.url;
        if (item.source) existing.source = item.source;
        existing.shop_name = item.shop_name || '';
        existing.method = Array.isArray(item.method) ? item.method : [];
        existing.channel_name = item.channel_name || '';
      }
    }
  });

  const sortedCandidates = [...uniqueCoords.values()].sort((a, b) => {
    const scaleA = getSonarAgeScale(a.date);
    const scaleB = getSonarAgeScale(b.date);
    if (scaleB !== scaleA) return scaleB - scaleA;
    if (b.count !== a.count) return b.count - a.count;
    return b.date.localeCompare(a.date);
  });

  const displayPoints = [];
  for (const candidate of sortedCandidates) {
    if (displayPoints.length >= opts.maxSonars) break;
    const isTooClose = displayPoints.some(
      selected => calcSnsDistanceKm(candidate.lat, candidate.lng, selected.lat, selected.lng) < opts.minDistanceKm
    );
    if (!isTooClose) {
      displayPoints.push(candidate);
    }
  }
  window._snsDisplayPoints = displayPoints;

  const currentZoom = window.map.getZoom();
  const baseSize = resolveBaseSonarSizeForZoom(currentZoom, opts.sizeByZoom);

  displayPoints.forEach((pt, idx) => {
    const ageScale = getSonarAgeScale(pt.date);
    const finalSize = Math.max(6, Math.round(baseSize * ageScale * 10) / 10);
    const offsetSec = ((idx * 0.9) % 3.2).toFixed(2);
    const delay2Sec = (Number(offsetSec) + 3.25).toFixed(2);
    const snsClass = getSnsColorClass(pt.source);

    const marker = L.marker([pt.lat, pt.lng], {
      icon: createSnsSonarDivIcon(finalSize, snsClass, offsetSec, delay2Sec),
      pane: 'snsSonarPane',
      interactive: false,
      keyboard: false
    });

    marker._snsMeta = { ageScale, snsClass, offsetSec, delay2Sec };
    marker.addTo(window.snsSonarLayerGroup);
  });

  window._isSnsSonarOpaque = true;

  if (currentZoom <= opts.maxVisibleZoom) {
    window.renderSnsSonarTextLayer(displayPoints, opts);
  }

  updateSnsSonarOnZoom();
};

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

// ★ テキスト描画＆クリック時ポップアップ（地図クリック暴発防止・確実表示版）
window.renderSnsSonarTextLayer = function(points = [], opts = DEFAULT_SNS_SONAR_OPTIONS) {
  if (!window.map) return;

  if (!window.map.getPane('snsSonarTextPane')) {
    window.map.createPane('snsSonarTextPane');
    const textPane = window.map.getPane('snsSonarTextPane');
    textPane.style.zIndex = 655;
    textPane.style.pointerEvents = 'none';
    textPane.style.transition = 'opacity 0.3s ease';
  }

  if (!window.snsSonarTextLayerGroup) {
    window.snsSonarTextLayerGroup = L.layerGroup().addTo(window.map);
  } else {
    window.snsSonarTextLayerGroup.clearLayers();
    if (!window.map.hasLayer(window.snsSonarTextLayerGroup)) {
      window.snsSonarTextLayerGroup.addTo(window.map);
    }
  }

  const currentZoom = window.map.getZoom();
  const isHiddenHit = currentZoom > opts.maxVisibleZoom;
  const hiddenClass = isHiddenHit ? 'is-hidden-hit' : '';

  points.forEach(pt => {
    const snsClass = getSnsColorClass(pt.source);
    const snsName = getSnsDisplayName(pt.source, pt.shop_name);
    const safeFish = String(pt.fish || '').replace(/[<>&"']/g, '');
    const safeArea = String(pt.area_name || '釣り場付近').replace(/[<>&"']/g, '');
    const safeDate = String(pt.date || '').replace(/^\d{4}\//, '');

    const textMarker = L.marker([pt.lat, pt.lng], {
      icon: L.divIcon({
        className: 'sns-sonar-text-wrapper',
        html: `<span class="sns-sonar-fish-hit ${snsClass} ${hiddenClass}">${safeFish}</span>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0]
      }),
      pane: 'snsSonarTextPane',
      interactive: true,
      bubblingMouseEvents: false,
      keyboard: false
    });

    textMarker._pointData = pt;

    const safeMethods = Array.isArray(pt.method)
      ? pt.method.map(m => String(m || '').replace(/[<>&"']/g, '').trim()).filter(Boolean)
      : [];
    const safeChannel = String(pt.channel_name || '').replace(/[<>&"']/g, '').trim();
    const subParts = [];
    if (safeMethods.length > 0) subParts.push(safeMethods.join('・'));
    if (safeChannel) subParts.push(safeChannel);
    const subHtml = subParts.length > 0
      ? `<div class="sns-catch-popup-sub">${subParts.join(' / ')}</div>`
      : '';
    const safeSnsName = String(snsName || 'SNS').replace(/[<>&"']/g, '');
    const actionLabel = snsClass === 'sns-youtube' ? 'YouTubeで動画を見る' : `${safeSnsName}で釣果を見る`;

    const popupHtml = `
      <div class="sns-catch-popup">
        <div class="sns-catch-popup-title">${safeArea}</div>
        <div class="sns-catch-popup-fish">${safeFish}<span class="sns-catch-popup-date">(${safeDate})</span></div>
        ${subHtml}
        <div class="sns-catch-popup-footer">
          <a class="sns-catch-btn ${snsClass}" href="${pt.url}" target="_blank" rel="noopener noreferrer">
            <span class="sns-catch-label">${actionLabel}</span>
            <span class="sns-catch-arrow">↗</span>
          </a>
        </div>
      </div>
    `;

    // マーカーがDOMに追加されたタイミングで、内部の <span> 要素に直接クリックイベントをバインド
    textMarker.on('add', () => {
      const el = textMarker.getElement();
      const hitEl = el ? el.querySelector('.sns-sonar-fish-hit') : null;
      if (!hitEl) return;

      // 地図のドラッグや県・エリア選択クリックが発火しないよう完全に止める
      L.DomEvent.disableClickPropagation(hitEl);
      L.DomEvent.disableScrollPropagation(hitEl);

      L.DomEvent.on(hitEl, 'click', (ev) => {
        L.DomEvent.stop(ev);
        if (!window._isSnsSonarOpaque || window.map.getZoom() > opts.maxVisibleZoom) return;

        window._activeSnsPopup = L.popup({
          offset: [0, -6],
          closeButton: true,
          autoPanPadding: [20, 20]
        })
          .setLatLng([pt.lat, pt.lng])
          .setContent(popupHtml)
          .openOn(window.map);

        if (typeof opts.onSonarClick === 'function') {
          opts.onSonarClick(pt, textMarker, ev);
        }
      });
    });

    textMarker.addTo(window.snsSonarTextLayerGroup);
  });

  const textPane = window.map.getPane('snsSonarTextPane');
  if (textPane) {
    textPane.style.opacity = isHiddenHit ? '0' : '1';
  }
};

// ズーム変更監視
function updateSnsSonarOnZoom() {
  if (!window.map || !window._isSnsSonarOpaque) return;

  const sonarPane = window.map.getPane('snsSonarPane');
  if (!sonarPane) return;

  const opts = window._currentSnsSonarOptions || DEFAULT_SNS_SONAR_OPTIONS;
  const currentZoom = window.map.getZoom();

  if (currentZoom > opts.maxVisibleZoom) {
    sonarPane.style.opacity = '0';
    const textPane = window.map.getPane('snsSonarTextPane');
    if (textPane) textPane.style.opacity = '0';

    if (window._activeSnsPopup) {
      window.map.closePopup(window._activeSnsPopup);
      window._activeSnsPopup = null;
    }

    if (window.snsSonarTextLayerGroup) {
      window.snsSonarTextLayerGroup.eachLayer(m => {
        const hit = m.getElement()?.querySelector('.sns-sonar-fish-hit');
        if (hit) hit.classList.add('is-hidden-hit');
      });
    }
    return;
  }

  sonarPane.style.opacity = '1';
  const baseSize = resolveBaseSonarSizeForZoom(currentZoom, opts.sizeByZoom);

  if (window.snsSonarLayerGroup) {
    window.snsSonarLayerGroup.eachLayer(marker => {
      if (marker._snsMeta) {
        const { ageScale, snsClass, offsetSec, delay2Sec } = marker._snsMeta;
        const finalSize = Math.max(6, Math.round(baseSize * ageScale * 10) / 10);
        marker.setIcon(createSnsSonarDivIcon(finalSize, snsClass, offsetSec, delay2Sec));
      }
    });
  }

  if (!window.snsSonarTextLayerGroup || window.snsSonarTextLayerGroup.getLayers().length === 0) {
    window.renderSnsSonarTextLayer(window._snsDisplayPoints, opts);
  } else {
    const textPane = window.map.getPane('snsSonarTextPane');
    if (textPane) {
      textPane.style.opacity = '1';
    }

    window.snsSonarTextLayerGroup.eachLayer(m => {
      const hit = m.getElement()?.querySelector('.sns-sonar-fish-hit');
      if (hit) hit.classList.remove('is-hidden-hit');
    });
  }
}

// ============================================================================
// ★ 全画面共通コア（旧 template/index.txt インラインスクリプトから統合移設）
// ============================================================================

// ==========================================
// ★ 画面種別ごとの動的スクリプトローダー
//   REGION : regionLoader.js のみ最優先（通常ブラウザは描画後に残りJSを裏ロード）
//   PREF   : regionLoader.js + prefLoader.js + areaLoader.js を最初から必須ロード
//   AREA   : regionLoader.js + areaLoader.js のみ最優先（通常ブラウザは描画後に prefLoader / spotLoader を裏ロード）
//   SPOT   : regionLoader.js + spotLoader.js を最優先（通常ブラウザは描画後に残りJSを裏ロード）
// ==========================================
const ASSET_VERSION = window.__ASSET_VERSION__ || '20261230d';
const withAssetVersion = (src) => {
  if (!src || src.includes('?')) return src;
  return `${src}?v=${ASSET_VERSION}`;
};

window._loadedScriptPromises = window._loadedScriptPromises || {};
window._loadedScriptDone = window._loadedScriptDone || {};
// regionLoader.js 自体は静的<script>で全画面必須ロード済みとして登録（バージョン付き・なし両対応）
window._loadedScriptDone['/js/regionLoader.js'] = true;
window._loadedScriptDone[withAssetVersion('/js/regionLoader.js')] = true;

window.isSearchBot = function() {
  return /Googlebot|Google-InspectionTool|AdsBot-Google|Storebot-Google|bingbot/i.test(navigator.userAgent || '');
};

window.loadScriptOnce = function(src) {
  if (!src) return Promise.resolve(false);
  const resolvedSrc = (typeof src === 'string' && src.startsWith('/js/') && !src.includes('?'))
    ? withAssetVersion(src)
    : src;
  if (window._loadedScriptDone[resolvedSrc] || window._loadedScriptDone[src]) return Promise.resolve(true);
  if (window._loadedScriptPromises[resolvedSrc]) return window._loadedScriptPromises[resolvedSrc];

  // 既に同srcのscriptタグが存在し完了している場合
  const existing = document.querySelector(`script[src="${resolvedSrc}"]`);
  if (existing && existing.dataset.loaded === 'true') {
    window._loadedScriptDone[resolvedSrc] = true;
    window._loadedScriptDone[src] = true;
    return Promise.resolve(true);
  }

  window._loadedScriptPromises[resolvedSrc] = new Promise(resolve => {
    const script = document.createElement('script');
    script.src = resolvedSrc;
    script.async = false;
    script.onload = () => {
      script.dataset.loaded = 'true';
      window._loadedScriptDone[resolvedSrc] = true;
      window._loadedScriptDone[src] = true;
      resolve(true);
    };
    script.onerror = () => {
      delete window._loadedScriptPromises[resolvedSrc];
      script.remove();
      resolve(false);
    };
    document.head.appendChild(script);
  });

  return window._loadedScriptPromises[resolvedSrc];
};

window.ensureRegionLoader = () => Promise.resolve(true);
window.ensurePrefLoader = () => window.loadScriptOnce(withAssetVersion('/js/prefLoader.js'));
window.ensureAreaLoader = () => window.loadScriptOnce(withAssetVersion('/js/areaLoader.js'));
window.ensureDataLoader = window.ensureAreaLoader;
window.ensureSpotLoader = () => window.loadScriptOnce('/js/spotLoader.js?v=20270102');

window.detectRouteTypeFromUrl = function() {
  const params = new URLSearchParams(window.location.search);
  const guideInfo = typeof window.resolveGuideArea === 'function' ? window.resolveGuideArea(params) : null;
  const hasPref = !!(window.currentPref || params.get('pref') || guideInfo);
  const hasSpot = !!(window.currentSpotId || params.get('spot'));
  const hasArea = !!(window.currentAreaId || params.get('area') || guideInfo);
  if (!hasPref) return 'region';
  if (hasSpot) return 'spot';
  if (hasArea) return 'area';
  return 'pref';
};

window.ensureRouteScripts = async function(routeType) {
  const type = routeType || window.detectRouteTypeFromUrl();
  let tasks = [];
  // regionLoader.js は静的<script>で全画面必須ロード済みのため、追加JSのみ動的ロードする
  if (type === 'region') {
    tasks = [];
  } else if (type === 'pref') {
    // PREF画面では prefLoader + areaLoader を必須ロード
    tasks = [
      window.ensurePrefLoader(),
      window.ensureAreaLoader()
    ];
  } else if (type === 'area') {
    // AREA画面では areaLoader のみ最優先ロード（prefLoader / spotLoader は描画後に裏ロード）
    tasks = [
      window.ensureAreaLoader()
    ];
  } else if (type === 'spot') {
    tasks = [
      window.ensureSpotLoader()
    ];
  } else {
    tasks = [];
  }

  await Promise.all(tasks);

  // 必須JSがWRS等で読み込み失敗して未定義のままの場合のみ安全フォールバックを補完
  if (typeof window.registerWrsFallbacks === 'function') {
    window.registerWrsFallbacks();
  }
  return true;
};

window.preloadRemainingScripts = function(routeType) {
  // 検索ボットには画面遷移用の裏JSロードをスキップし、通信枠枯渇とリソースエラーを防止する
  if (window.isSearchBot()) return Promise.resolve();
  if (window._bgScriptsPreloadPromise) return window._bgScriptsPreloadPromise;

  const type = routeType || window.detectRouteTypeFromUrl();

  window._bgScriptsPreloadPromise = (async () => {
    try {
      if (type === 'region') {
        await window.ensurePrefLoader();
        await window.ensureAreaLoader();
        // REGION画面に滞在中であれば、areaLoader.js読み込み完了と同時に道路レイヤーを描画
        if (!window.currentPref && !window.isSpotScreen() && typeof window.showRoadLayers === 'function') {
          window.showRoadLayers();
        }
        await window.ensureSpotLoader();
      } else if (type === 'pref') {
        await window.ensureSpotLoader();
      } else if (type === 'area') {
        await window.ensurePrefLoader();
        // AREA画面に滞在中であれば、JMA警報バーを補完更新
        if (window.currentPref && window.prefData && typeof getAlertText === 'function') {
          getAlertText(window.prefData);
        }
        await window.ensureSpotLoader();
      } else if (type === 'spot') {
        await window.ensureAreaLoader();
        // SPOT画面に滞在中であれば、最寄り釣具店データを取得してアクセス枠へ反映
        if (window.currentPref && window.prefShopUrl && window.markerControl && typeof window.markerControl.preloadShop01 === 'function') {
          window.markerControl.preloadShop01(window.prefShopUrl).then(() => {
            if (window.currentSpotId && window.spotData && typeof renderShopSection === 'function') {
              const activeSpot = (window.currentAreaId
                ? window.spotData.find(s => String(s.areaId) === String(window.currentAreaId) && String(s.individualId) === String(window.currentSpotId))
                : null)
                || window.spotData.find(s => String(s.individualId) === String(window.currentSpotId));
              if (activeSpot) renderShopSection(activeSpot);
            }
          });
        }
        await window.ensurePrefLoader();
        // SPOT画面に滞在中であれば、JMA警報バーを補完更新
        if (window.currentPref && window.prefData && typeof getAlertText === 'function') {
          getAlertText(window.prefData);
        }
        // SPOT画面の必須ロード＋ボタン表示＋裏JSがすべて終わった最後尾で等深線を起動
        if (window._depthDeferredForSpot && typeof window.startDeferredDepthMap === 'function') {
          const spotReady = window._spotReadyForDepthPromise;
          if (spotReady && typeof spotReady.then === 'function') {
            spotReady.finally(() => {
              window.startDeferredDepthMap();
            });
          } else {
            window.startDeferredDepthMap();
          }
        }
      }
    } catch (err) {
      console.warn('バックグラウンドJS読み込みスキップ:', err);
    } finally {
      window._bgScriptsPreloadPromise = null;
    }
  })();

  return window._bgScriptsPreloadPromise;
};

// ==========================================
// ★ 下層ページ重複DOMの物理退避・復元ヘルパー（index.txt初期退避済みの参照を保持）
// ==========================================
window._detachedSiteGuideBox = window._detachedSiteGuideBox || null;
window._detachedPolicyContent = window._detachedPolicyContent || null;
window._detachedCalendarFragment = window._detachedCalendarFragment || null;
window._detachedRankingSection = window._detachedRankingSection || null;
window._detachedRankingBasisContent = window._detachedRankingBasisContent || null;
window._pendingRankingBasisData = window._pendingRankingBasisData || null;

if (typeof window.detachSiteGuideBox !== 'function') {
  window.detachSiteGuideBox = function() {
    const el = document.getElementById('siteGuideBox');
    if (el && el.parentNode) {
      window._detachedSiteGuideBox = el;
      el.remove();
    }
  };
}

window.restoreSiteGuideBoxIfDetached = function() {
  let el = document.getElementById('siteGuideBox');
  if (!el && window._detachedSiteGuideBox) {
    const accessBox = document.getElementById('accessInfoBox');
    const belowMap = document.getElementById('page-below-map');
    const anchor = accessBox || belowMap;
    if (anchor && anchor.parentNode) {
      anchor.parentNode.insertBefore(window._detachedSiteGuideBox, anchor);
      el = window._detachedSiteGuideBox;
    }
  }
  return el;
};

window.applyPendingRankingBasisData = function() {
  const pending = window._pendingRankingBasisData;
  if (!pending) return;
  const basisTitleEl = document.getElementById('rankingBasisModalTitle');
  const basisBodyEl = document.getElementById('rankingBasisBody');
  if (basisTitleEl && pending.title) {
    basisTitleEl.textContent = pending.title;
  }
  if (basisBodyEl && pending.html) {
    basisBodyEl.innerHTML = pending.html;
  }
};

window.restoreRankingBasisModalContent = function() {
  const basisModal = document.getElementById('rankingBasisModal');
  if (basisModal && !basisModal.querySelector('.modal-content') && window._detachedRankingBasisContent) {
    basisModal.appendChild(window._detachedRankingBasisContent);
    window._detachedRankingBasisContent = null;
  }
  window.applyPendingRankingBasisData();
};

window.bindRankingBasisRestoreTrigger = function() {
  const basisBtn = document.getElementById('rankingBasisBtn')
    || (window._detachedRankingSection ? window._detachedRankingSection.querySelector('#rankingBasisBtn') : null);
  if (basisBtn && !basisBtn.dataset.restoreBound) {
    basisBtn.dataset.restoreBound = 'true';
    basisBtn.addEventListener('click', () => {
      window.restoreRankingBasisModalContent();
    }, true);
  }
};

window.detachRankingBasisModalContent = function() {
  const basisModal = document.getElementById('rankingBasisModal');
  if (basisModal && basisModal.style.display !== 'block' && !window._detachedRankingBasisContent) {
    const content = basisModal.querySelector('.modal-content');
    if (content && content.parentNode) {
      window._detachedRankingBasisContent = content;
      content.remove();
    }
  }
  window.bindRankingBasisRestoreTrigger();
};

window.detachRankingDomForArea = function() {
  const recSec = document.getElementById('fishing-recommend-section');
  if (recSec && recSec.parentNode) {
    window._detachedRankingSection = recSec;
    recSec.remove();
  }
  window.detachRankingBasisModalContent();
};

window.restoreRankingDomIfDetached = function(options = {}) {
  const belowMap = document.getElementById('page-below-map');
  if (!document.getElementById('fishing-recommend-section') && window._detachedRankingSection && belowMap) {
    belowMap.insertBefore(window._detachedRankingSection, belowMap.firstChild);
  }
  window.bindRankingBasisRestoreTrigger();
  // REGION画面へ戻るときのみモーダル中身も即時復元（PREF / SPOT下層ページではクリック時復元を維持）
  const shouldRestoreBasis = options.restoreBasis === true || !window.currentPref;
  if (shouldRestoreBasis) {
    window.restoreRankingBasisModalContent();
  }
};

window.detachCommonModalDomForSubpage = function() {
  // 1. サイトポリシー＆お問い合わせモーダルの中身を退避（header.js のクリック・タブ切替リスナー付きのまま保持）
  const policyModal = document.getElementById('policyModal');
  const policyLink = document.getElementById('policyLink');
  if (policyModal && !window._detachedPolicyContent) {
    const pContent = policyModal.querySelector('.modal-content');
    if (pContent && pContent.parentNode) {
      window._detachedPolicyContent = pContent;
      pContent.remove();
    }
  }
  if (policyLink && !policyLink.dataset.restoreBound) {
    policyLink.dataset.restoreBound = 'true';
    policyLink.addEventListener('click', () => {
      const pm = document.getElementById('policyModal');
      if (pm && !pm.querySelector('.modal-content') && window._detachedPolicyContent) {
        pm.appendChild(window._detachedPolicyContent);
        window._detachedPolicyContent = null;
      }
    }, true);
  }

  // 2. カレンダー3か月分DOMを退避（todayTide / tideWeek は header.js の DOMContentLoaded で計算済み）
  const calWrapper = document.getElementById('calendarWrapper');
  const calBtn = document.getElementById('calendarBtn');
  if (calWrapper && calWrapper.childNodes.length > 0 && !window._detachedCalendarFragment) {
    const frag = document.createDocumentFragment();
    while (calWrapper.firstChild) {
      frag.appendChild(calWrapper.firstChild);
    }
    window._detachedCalendarFragment = frag;
  }
  if (calBtn && !calBtn.dataset.restoreBound) {
    calBtn.dataset.restoreBound = 'true';
    calBtn.addEventListener('click', () => {
      const cw = document.getElementById('calendarWrapper');
      if (cw && cw.childNodes.length === 0 && window._detachedCalendarFragment) {
        cw.appendChild(window._detachedCalendarFragment);
        window._detachedCalendarFragment = null;
      }
    }, true);
  }

  // 3. 選出根拠モーダルの中身を退避（PREF / SPOT / AREA下層ページの重複テキスト排除・ボタン押下時のみ最新中身で復元）
  window.detachRankingBasisModalContent();
};

window.prefData = null;
window.areaData = [];
window.spotData = [];
window.currentHash = '';
window.currentAreaId = null;
window.currentSpotId = null;
window.currentPref = null;
window.fishUrl = null;
window.isSpotScreen = function() {
  return !!(window.currentSpotId || new URLSearchParams(window.location.search).get('spot'));
};
window.nearestClickEnabled = true;
window.nearestClickHandler = null;
window.TILE_URLS = {
  ort: 'https://cyberjapandata.gsi.go.jp/xyz/ort/{z}/{x}/{y}.jpg',
  photo: 'https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg',
  osm: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
  // 👇 新規追加（国土画像情報 と 森林基本図）
  airphoto: 'https://cyberjapandata.gsi.go.jp/xyz/airphoto/{z}/{x}/{y}.png',
  rinya: 'https://cyberjapandata.gsi.go.jp/xyz/rinya_m/{z}/{x}/{y}.png'
};
window.gsiLayers = window.TILE_URLS;

// タイルキャッシュ用の管理領域
window.prefSpotLayerCache = {};

// Service Workerを可能な限り早く登録する。
// 初回訪問では制御開始前に発生した通信を捕捉できないため、次回訪問から確実に利用する。
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js')
    .then(registration => {
      if (registration.waiting) registration.waiting.postMessage({ type: 'SKIP_WAITING' });
    })
    .catch(() => {});
}

// ==========================================
// ★ AREA画面単独判定ヘルパー（PREF/REGION/SPOTとは明確に分離）
// ==========================================
function isAreaOnlyScreen() {
    const params = new URLSearchParams(window.location.search);
    const guideInfo = typeof window.resolveGuideArea === 'function' ? window.resolveGuideArea(params) : null;
    const hasPref = !!(window.currentPref || params.get('pref') || guideInfo);
    const hasSpot = !!(window.currentSpotId || params.get('spot'));
    const hasArea = !!window.currentAreaId || (!!window.isInitialMapLoad && !!(params.get('area') || guideInfo));
    return hasPref && hasArea && !hasSpot;
}
window.isAreaOnlyScreen = isAreaOnlyScreen;

// ==========================================
// ★ オススメ釣り場ランキング：クリア＆非表示関数
// ==========================================
function clearSpotRanking(options = {}) {
    const section = document.getElementById('fishing-recommend-section');
    const container = document.getElementById('spot-ranking-container');
    if (section) section.style.display = 'none';
    if (container) container.innerHTML = '';
    if (options && options.clearBasis) {
        window._rankingClearedByArea = true;
        const titleEl = document.getElementById('spot-ranking-title');
        const basisTitleEl = document.getElementById('rankingBasisModalTitle');
        const basisBodyEl = document.getElementById('rankingBasisBody');
        if (titleEl) titleEl.textContent = '';
        if (basisTitleEl) basisTitleEl.textContent = '';
        if (basisBodyEl) basisBodyEl.innerHTML = '';
        if (window._headerDomListenersReady && typeof window.detachRankingDomForArea === 'function') {
            window.detachRankingDomForArea();
        }
    }
}

// ==========================================
// ★ 事前生成ランキングキャッシュ読み込み（/ai-data/ranking_cache.json）
// ==========================================
window._rankingCacheData = window._rankingCacheData || null;
window._rankingCachePromise = window._rankingCachePromise || null;

function loadRankingCache() {
    if (window._rankingCacheData) return Promise.resolve(window._rankingCacheData);
    if (window._rankingCachePromise) return window._rankingCachePromise;

    window._rankingCachePromise = fetch('/ai-data/ranking_cache.json')
        .then(res => {
            if (!res.ok) throw new Error('ranking_cache.json HTTP ' + res.status);
            return res.json();
        })
        .then(data => {
            if (data && typeof data === 'object') {
                window._rankingCacheData = data;
                return data;
            }
            return null;
        })
        .catch(() => {
            window._rankingCachePromise = null;
            return null;
        });

    return window._rankingCachePromise;
}

// ==========================================
// ★ 明日のオススメ釣り場ランキング差し替え関数（事前生成キャッシュ専用）
// ==========================================
async function renderSpotRanking() {
    // AREA画面ではPREFページとの重複回避のため県ランキング・根拠モーダルを出さない（SPOT画面は現行維持）
    if (isAreaOnlyScreen()) {
        clearSpotRanking({ clearBasis: true });
        return;
    }

    if (typeof window.restoreRankingDomIfDetached === 'function') {
        window.restoreRankingDomIfDetached();
    }

    const container = document.getElementById('spot-ranking-container');
    const section = document.getElementById('fishing-recommend-section');
    if (!container || !section) return;

    const targetPrefCode = window.currentPref ? String(window.currentPref).trim().toUpperCase() : null;
    const titleEl = section.querySelector('h2');

    // 関東トップ(REGION)で既にSSG埋め込み済みHTMLが表示されている場合は通信せず維持
    if (!targetPrefCode) {
        const embeddedList = container.querySelector('ul[data-ssg-ranking="REGION"]');
        if (embeddedList) {
            window._rankingClearedByArea = false;
            section.style.display = 'block';
            return;
        }
    }

    // 事前生成された /ai-data/ranking_cache.json から県別／関東版へ即時差し替え
    const cache = await loadRankingCache();
    if (isAreaOnlyScreen()) {
        clearSpotRanking({ clearBasis: true });
        return;
    }
    if (!cache) {
        if (!targetPrefCode && window._initialSsgRanking && window._initialSsgRanking.html) {
            window._rankingClearedByArea = false;
            section.style.display = 'block';
            if (titleEl && window._initialSsgRanking.title) titleEl.textContent = window._initialSsgRanking.title;
            container.innerHTML = window._initialSsgRanking.html;
            window._pendingRankingBasisData = {
                title: window._initialSsgRanking.basisTitle || '',
                html: window._initialSsgRanking.basisHtml || ''
            };
            if (typeof window.applyPendingRankingBasisData === 'function') {
                window.applyPendingRankingBasisData();
            }
        }
        return;
    }

    // 非同期fetch中に別画面へ遷移していた場合は上書きしない
    const latestPrefCode = window.currentPref ? String(window.currentPref).trim().toUpperCase() : null;
    if (latestPrefCode !== targetPrefCode) return;

    const entry = targetPrefCode
        ? (cache.prefs && cache.prefs[targetPrefCode])
        : cache.region;

    if (!entry || !entry.html) return;

    window._rankingClearedByArea = false;
    section.style.display = 'block';
    if (titleEl && entry.title) {
        titleEl.textContent = entry.title;
    }
    container.innerHTML = entry.html;

    window._pendingRankingBasisData = {
        title: entry.basisTitle || '',
        html: entry.basisHtml || ''
    };
    // 下層ページ(PREF/SPOT)でモーダル中身が退避中の場合はDOMへ流し込まず、ボタン押下時のみ最新中身で復元する
    if (typeof window.applyPendingRankingBasisData === 'function') {
        window.applyPendingRankingBasisData();
    }
}
// ==========================================
// ★ スポット環境・地形タグ（v2 tags）共通SEOヘルパー
// ==========================================
const INTERNAL_CONTROL_TAGS = new Set(['ピックアップ']);
function getSpotTagsList(spot) {
    if (!spot || !Array.isArray(spot.tags)) return [];
    const seen = new Set();
    const out = [];
    for (let i = 0; i < spot.tags.length; i++) {
        const t = String(spot.tags[i] || '').trim();
        if (!t || INTERNAL_CONTROL_TAGS.has(t) || seen.has(t)) continue;
        seen.add(t);
        out.push(t);
    }
    return out;
}
window.getSpotTagsList = getSpotTagsList;

function formatSpotTagsPrefix(tags) {
    if (!Array.isArray(tags) || tags.length === 0) return '';
    return `【${tags.join('・')}】`;
}
window.formatSpotTagsPrefix = formatSpotTagsPrefix;

function applySpotTagsToJsonLd(jsonLdData, tags) {
    if (!jsonLdData || !Array.isArray(tags) || tags.length === 0) return jsonLdData;
    jsonLdData.keywords = tags.join(', ');
    jsonLdData.additionalProperty = tags.map(tag => ({
        "@type": "PropertyValue",
        "name": "環境・地形",
        "value": tag
    }));
    return jsonLdData;
}
window.applySpotTagsToJsonLd = applySpotTagsToJsonLd;

function getSpotMethodsList(spot, dictEntry = null) {
    const entry = dictEntry || (spot && typeof getSpotDictionaryEntry === 'function' ? getSpotDictionaryEntry(spot) : null);
    const raw = (entry && entry.method != null && entry.method !== '')
        ? entry.method
        : (spot && spot.method != null ? spot.method : null);
    if (!raw) return [];
    const arr = Array.isArray(raw)
        ? raw
        : String(raw).split(/[、,，/／・\n]+/);
    const seen = new Set();
    const out = [];
    for (let i = 0; i < arr.length; i++) {
        const m = String(arr[i] == null ? '' : arr[i]).trim();
        if (!m || seen.has(m)) continue;
        seen.add(m);
        out.push(m);
    }
    return out;
}
window.getSpotMethodsList = getSpotMethodsList;

function applySpotMethodsToJsonLd(jsonLdData, methods) {
    if (!jsonLdData || !Array.isArray(methods) || methods.length === 0) return jsonLdData;
    const cleanMethods = [...new Set(methods.map(m => String(m || '').trim()).filter(Boolean))];
    if (cleanMethods.length === 0) return jsonLdData;

    const existingKw = typeof jsonLdData.keywords === 'string'
        ? jsonLdData.keywords.split(/[,、]/).map(s => s.trim()).filter(Boolean)
        : (Array.isArray(jsonLdData.keywords) ? jsonLdData.keywords.map(s => String(s || '').trim()).filter(Boolean) : []);
    const mergedKw = [...new Set([...existingKw, ...cleanMethods])];
    if (mergedKw.length > 0) {
        jsonLdData.keywords = mergedKw.join(', ');
    }

    const baseProps = Array.isArray(jsonLdData.additionalProperty)
        ? jsonLdData.additionalProperty.filter(p => !(p && p.name === '主な釣法'))
        : [];
    jsonLdData.additionalProperty = [
        ...baseProps,
        ...cleanMethods.map(method => ({
            "@type": "PropertyValue",
            "name": "主な釣法",
            "value": method
        }))
    ];
    return jsonLdData;
}
window.applySpotMethodsToJsonLd = applySpotMethodsToJsonLd;

// 淡水スポット判定（tagsの「淡水」「海水」「汽水」を最優先し、未設定時は内陸判定にフォールバック）
function isFreshwaterSpot(spot) {
    if (!spot) return false;
    const tags = getSpotTagsList(spot);
    if (tags.includes('海水') || tags.includes('汽水')) return false;
    if (tags.includes('淡水')) return true;
    if (typeof window.isInlandFishingSpot === 'function' && window.isInlandFishingSpot(spot)) return true;
    const rawId = String(spot.individualId || spot.id || '').trim();
    if (rawId.startsWith('L')) return true;
    return false;
}
window.isFreshwaterSpot = isFreshwaterSpot;

// 個別スポットの title / description 構築（水質出し分け＋逆引き紹介文末尾への訴求句自動付与）
function buildSpotSeoMeta(spot, spotName, pref = '', area = '', uniqueNames = []) {
    const freshwater = isFreshwaterSpot(spot);
    const title = freshwater
        ? `${spotName}の釣り場・最新釣果・天気・風予報 | 釣り行こNAVI`
        : `${spotName}の釣り場・最新釣果・天気・潮見表 | 釣り行こNAVI`;
    const ctaSuffix = freshwater
        ? '最新釣果・ピンポイント天気・風予報を写真地図で掲載。'
        : '最新釣果・ピンポイント天気・潮見表を写真地図で掲載。';

    const spotTags = spot ? getSpotTagsList(spot) : [];
    const tagPrefix = formatSpotTagsPrefix(spotTags);
    const cleanNames = Array.isArray(uniqueNames) ? uniqueNames.filter(Boolean) : [];
    const extraInfo = cleanNames.length > 0 ? `対象魚や周辺情報: ${cleanNames.join('、')}など。` : '';

    const dictEntry = (spot && typeof getSpotDictionaryEntry === 'function')
        ? getSpotDictionaryEntry(spot)
        : null;
    const rawDictDesc = (dictEntry && dictEntry.description) ? String(dictEntry.description).trim() : '';

    let bodyDesc = '';
    if (rawDictDesc) {
        const punctuated = /[。．.！!？?]$/.test(rawDictDesc) ? rawDictDesc : `${rawDictDesc}。`;
        bodyDesc = punctuated.includes('写真地図で掲載') ? punctuated : `${punctuated}${ctaSuffix}`;
    } else {
        bodyDesc = `${pref || ''}${area || ''}にある「${spotName}」の釣りポイント、対象魚やアクセス情報を空撮マップで解説。${ctaSuffix}`;
    }

    return {
        title,
        desc: tagPrefix + extraInfo + bodyDesc,
        isFreshwater: freshwater
    };
}
window.buildSpotSeoMeta = buildSpotSeoMeta;

// ==========================================
// ★ 逆引き辞書JSONローダー（全画面共通・spotLoader.js から index.txt へ一本化）
// ==========================================
window.prefDictionaryCache = window.prefDictionaryCache || {};
window.prefDictionaryPromises = window.prefDictionaryPromises || {};

function loadPrefDictionaryJson(prefCode = window.currentPref, options = {}) {
    if (!prefCode) return Promise.resolve(null);

    // "KANTO_CHIBA" や "/KANTO/CHIBA_location.json" などが渡された場合でも県コードだけを抽出
    let cleanPref = String(prefCode).trim();
    if (cleanPref.includes('/')) {
        cleanPref = cleanPref.split('/').pop().split('_')[0];
    } else if (cleanPref.includes('_')) {
        const parts = cleanPref.split('_');
        cleanPref = (parts[0] === 'KANTO') ? parts[1] : parts[0];
    }

    const regionCode = window.currentRegion || 'KANTO';
    const key = regionCode + '_' + cleanPref;

    if (window.prefDictionaryCache[key]) {
        window.spotDictionary = window.prefDictionaryCache[key];
        return Promise.resolve(window.prefDictionaryCache[key]);
    }

    if (window.prefDictionaryPromises[key]) {
        return window.prefDictionaryPromises[key];
    }

    const url = '/' + regionCode + '/' + cleanPref + '_dictionary.json';
    const fetchPriority = (options && options.priority) ? options.priority : 'high';

    const doFetch = (attempt) => fetch(url, { priority: fetchPriority })
        .then(res => {
            if (!res.ok) {
                const err = new Error('Dictionary JSON fetch failed: ' + res.status);
                err.status = res.status;
                throw err;
            }
            return res.json();
        })
        .then(data => {
            if (!data || typeof data !== 'object') {
                throw new Error('Invalid Dictionary JSON format: ' + url);
            }
            window.prefDictionaryCache[key] = data;
            window.spotDictionary = data;
            return data;
        })
        .catch(err => {
            if (attempt < 2 && (!err || err.status !== 404)) {
                return new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)))
                    .then(() => doFetch(attempt + 1));
            }
            delete window.prefDictionaryPromises[key];
            console.warn('逆引き辞書JSON取得スキップまたは未配置:', cleanPref, err && err.message ? err.message : err);
            return null;
        });

    window.prefDictionaryPromises[key] = doFetch(0);
    return window.prefDictionaryPromises[key];
}
window.loadPrefDictionaryJson = loadPrefDictionaryJson;

function getSpotDictionaryEntry(spot) {
    if (!spot || !spot.name) return null;
    const spotName = String(spot.name).trim();
    const regionCode = window.currentRegion || 'KANTO';
    const prefCode = spot._prefCode || (spot.areaId ? String(spot.areaId).split('_')[0] : '') || window.currentPref;

    if (prefCode && window.prefDictionaryCache) {
        const cleanPref = String(prefCode).trim().split('/').pop().split('_')[0];
        const key = regionCode + '_' + cleanPref;
        if (window.prefDictionaryCache[key] && window.prefDictionaryCache[key][spotName]) {
            return window.prefDictionaryCache[key][spotName];
        }
    }

    if (window.spotDictionary && window.spotDictionary[spotName]) {
        return window.spotDictionary[spotName];
    }

    if (window.prefDictionaryCache) {
        for (const k of Object.keys(window.prefDictionaryCache)) {
            const dict = window.prefDictionaryCache[k];
            if (dict && dict[spotName]) {
                return dict[spotName];
            }
        }
    }

    return null;
}
window.getSpotDictionaryEntry = getSpotDictionaryEntry;

function escapeSeoHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
window.escapeSeoHtml = escapeSeoHtml;

// ==========================================
// ★ タイトル・メタタグ動的更新関数（連携版）
// ==========================================
function updateSeoMeta() {
    const params = new URLSearchParams(window.location.search);
    const guideInfo = typeof window.resolveGuideArea === 'function' ? window.resolveGuideArea(params) : null;
    const rawPrefParam = (params.get('pref') || '').trim();
    const rawAreaParam = (params.get('area') || '').trim();
    const spotName = params.get('spot');
    const isGuideOnlyUrl = !!(guideInfo && !rawPrefParam && !rawAreaParam && !spotName);
    const pref = rawPrefParam || (guideInfo ? ((window.prefData && window.prefData.notes) || guideInfo.pref) : null);
    const area = rawAreaParam || (guideInfo ? guideInfo.area : null);

    // 1. 基本のセット（広域トップ・場所探し＆さかな地図クエリ最適化）
    let newTitle = "関東の釣り場マップ・最新釣果さかな地図｜明日行ける釣りスポット探し【釣り行こNAVI】";
    let newDesc  = "「明日釣り行くんだけどいい場所ある？」と迷ったら釣り行こNAVI！関東全域（千葉・神奈川・茨城・東京・埼玉・群馬・栃木）の海釣り・堤防スポットを網羅したリアルタイム釣果さかな地図。SNS最新釣果ソナー、海底地形（等深線）、ピンポイント天気・風向・波予報・タイドグラフ（潮見表）から今日・明日釣れる場所がひと目でわかります。";

    const currentUrl = typeof window.buildCanonicalUrl === 'function'
        ? window.buildCanonicalUrl(window.location.search)
        : ((!pref && !area && !spotName && (window.currentRegion || 'KANTO') === 'KANTO')
            ? window.location.origin + window.location.pathname
            : window.location.origin + window.location.pathname + window.location.search);
    
    let mapAltText = "関東地方の釣り場・最新釣果さかな地図（空撮＆等深線マップ）";
    let targetSpot = null;
    let targetSpotTags = [];

    // --------------------------------------------------
    // ■ 階層ごとのテキスト出し分け＆魚種データ抽出
    // --------------------------------------------------
    if (spotName) {
        const v2PrefEntry = window.currentPref && window.prefLocationV2 && window.prefLocationV2[window.currentPref];
        if (v2PrefEntry && v2PrefEntry.spotMap && v2PrefEntry.spotMap[spotName]) {
            targetSpot = v2PrefEntry.spotMap[spotName];
        } else if (window.spotData && window.spotData.length > 0) {
            targetSpot = window.spotData.find(s => s.name === spotName);
        }

        mapAltText = `${pref || ''}${area || ''}にある「${spotName}」の釣り場と周辺環境を示す空撮マップ`;

        let uniqueNames = [];
        if (targetSpot) {
            targetSpotTags = getSpotTagsList(targetSpot);
            // ★ spot.URL から魚種や貸しボートなどの名前を抽出
            if (targetSpot.URL && typeof targetSpot.URL === 'string') {
                const items = targetSpot.URL.split(',');
                const names = items.map(item => item.split('|')[0]).filter(Boolean);
                uniqueNames = [...new Set(names)];
            }
        }

        const spotMeta = buildSpotSeoMeta(targetSpot, spotName, pref, area, uniqueNames);
        newTitle = spotMeta.title;
        newDesc = spotMeta.desc;

        // ★ タイルロード等を一切阻害せず、アクセス情報枠と魚データの準備完了まで待機してから2点を描画
        if (typeof waitAndRenderSpotDetails === 'function') waitAndRenderSpotDetails(spotName);

    } else if (area) {
        const areaMeta = typeof window.buildAreaSeoMeta === 'function'
            ? window.buildAreaSeoMeta(area, pref, currentUrl)
            : null;
        if (areaMeta) {
            newTitle = areaMeta.title;
            newDesc = areaMeta.desc;
            mapAltText = areaMeta.mapAltText;
            window._pendingAreaJsonLd = areaMeta.jsonLd || null;
        } else {
            newTitle = `${area}${pref ? `（${pref}）` : ''}の釣り場マップ・釣れる魚と最新釣果・潮見表｜釣り行こNAVI`;
            newDesc  = `${pref || ''}「${area}」の釣り場・堤防ポイント一覧マップ。${area}周辺で今釣れている対象魚や最新SNS釣果、海底の等深線（カケアガリ）、2時間ごとのピンポイント天気・風向・波予報・タイドグラフ（潮見表）を写真地図から確認できます。`;
            mapAltText = `${pref || ''}「${area}」周辺の釣りスポット・等深線マップ`;
            window._pendingAreaJsonLd = null;
        }
    } else if (pref) {
        const prefMeta = typeof window.buildPrefSeoMeta === 'function'
            ? window.buildPrefSeoMeta(pref, currentUrl)
            : null;
        if (prefMeta) {
            newTitle = prefMeta.title;
            newDesc = prefMeta.desc;
            mapAltText = prefMeta.mapAltText;
            window._pendingPrefJsonLd = prefMeta.jsonLd || null;
        } else {
            newTitle = `${pref}の釣り場マップ・最新SNS釣果＆天気・潮見表｜明日行ける釣りスポット【釣り行こNAVI】`;
            newDesc  = `「明日${pref}で釣りに行くんだけどいい場所ある？」と思ったら釣り行こNAVI。${pref}の海釣り・堤防・河川スポットを空撮さかな地図と等深線で一覧表示。リアルタイムSNS釣果、ピンポイント天気・風速・波高・タイドグラフ（潮見表）を簡単に検索できます。`;
            mapAltText = `${pref}の釣りスポット・最新釣果さかな地図`;
            window._pendingPrefJsonLd = null;
        }
    } else if (params.get('region') || window.regionData) {
        const regionName = window.regionData?.name || params.get('region') || getRegionDisplayName();
        const prefNames = (window.regionPrefData || []).map(item => item.prefName).filter(Boolean);
        const prefText = prefNames.length ? prefNames.join('、') : '千葉・神奈川・茨城・東京・埼玉・群馬・栃木';
        const shortRegion = regionName.replace('地方', '');
        newTitle = `${shortRegion}の釣り場マップ・最新釣果さかな地図｜明日行ける釣りスポット探し【釣り行こNAVI】`;
        newDesc = `「明日釣り行くんだけどいい場所ある？」と迷ったら釣り行こNAVI！${prefText}の海釣り・堤防スポットを網羅したリアルタイム釣果さかな地図。SNS最新釣果ソナー、海底地形（等深線）、天気・風向・波予報・タイドグラフ（潮見表）から今日・明日釣れる場所がひと目でわかります。`;
        mapAltText = `${regionName}の釣り場・最新釣果さかな地図（空撮＆等深線マップ）`;
    }

    // --------------------------------------------------
    // ■ HTMLへの反映処理（タイトル・メタタグ・主題H1）
    // --------------------------------------------------
    document.title = newTitle;

    if (typeof syncPageMainHeading === 'function') {
        syncPageMainHeading(params);
    }

    const setMeta = (selector, attr, value) => {
        const el = document.querySelector(selector);
        if (el) el.setAttribute(attr, value);
    };

    const isNoindexArea = !!(
        rawAreaParam &&
        !spotName &&
        !guideInfo &&
        !window.currentSpotId &&
        window.__NOINDEX_AREA_SET__ &&
        window.__NOINDEX_AREA_SET__[rawAreaParam]
    );
    setMeta(
        'meta[name="robots"]',
        'content',
        isNoindexArea ? 'noindex, follow, max-image-preview:large' : 'index, follow, max-image-preview:large'
    );
    setMeta('meta[name="description"]', 'content', newDesc);
    let canonicalLinkEl = document.querySelector('link[rel="canonical"]');
    if (!canonicalLinkEl) {
        canonicalLinkEl = document.createElement('link');
        canonicalLinkEl.setAttribute('rel', 'canonical');
        canonicalLinkEl.setAttribute('id', 'seo-canonical');
        document.head.appendChild(canonicalLinkEl);
    }
    canonicalLinkEl.setAttribute('href', currentUrl);
    setMeta('meta[property="og:url"]', 'content', currentUrl);
    setMeta('meta[property="og:title"]', 'content', newTitle);
    setMeta('meta[property="og:description"]', 'content', newDesc);
    setMeta('meta[name="twitter:title"]', 'content', newTitle);
    setMeta('meta[name="twitter:description"]', 'content', newDesc);

    // AI向けMarkdownリンク（<link id="ai-md-link">）を現在表示中の階層に合わせて更新
    let aiMdUrl = 'https://turiiko-navi.com/llms.txt';
    let aiMdTitle = '釣り行こNAVI AI向けデータ目次';
    const activePrefCode = window.currentPref ? String(window.currentPref).trim().toUpperCase() : '';
    if (activePrefCode) {
        const activeAreaId = (targetSpot && targetSpot.areaId) || window.currentAreaId || '';
        const regularSpotCount = Array.isArray(window.spotData)
            ? window.spotData.filter(s => s && s.zoom != null && String(s.zoom).trim() !== '' && s.icon && String(s.icon).trim() !== '').length
            : 0;
        const hasSplitAreaMd = Array.isArray(window.areaData) && window.areaData.length > 1 && regularSpotCount >= 15;
        if (activeAreaId && hasSplitAreaMd && (spotName || area)) {
            const safeAreaSeg = String(activeAreaId).trim().replace(/[^A-Za-z0-9_-]/g, '_');
            aiMdUrl = `https://turiiko-navi.com/ai-data/${safeAreaSeg}.md`;
            aiMdTitle = `${pref || activePrefCode} ${area || safeAreaSeg} 釣りスポット情報 (Markdown)`;
        } else {
            aiMdUrl = `https://turiiko-navi.com/ai-data/${activePrefCode}.md`;
            aiMdTitle = `${pref || activePrefCode} 釣りスポット情報 (Markdown)`;
        }
    }
    setMeta('#ai-md-link', 'href', aiMdUrl);
    setMeta('#ai-md-link', 'title', aiMdTitle);

    // --------------------------------------------------
    // ■ マップへの代替テキスト（aria-label）付与
    // --------------------------------------------------
    const mapContainer = document.getElementById('lf-map');
    if (mapContainer) {
        mapContainer.setAttribute('role', 'region');
        mapContainer.setAttribute('aria-label', mapAltText);
    }

    // --------------------------------------------------
    // ■ 構造化データ（JSON-LD）の動的生成と更新
    // --------------------------------------------------
    let oldScript = document.getElementById('seo-json-ld');
    if (oldScript) {
        oldScript.remove();
    }

    if (targetSpot && targetSpot.lat && targetSpot.lng) {
        const dictEntry = typeof getSpotDictionaryEntry === 'function' ? getSpotDictionaryEntry(targetSpot) : null;
        const jsonLdData = {
            "@context": "https://schema.org",
            "@type": "Place",
            "name": targetSpot.name,
            "description": (dictEntry && dictEntry.description) ? dictEntry.description : newDesc,
            "geo": {
                "@type": "GeoCoordinates",
                "latitude": parseFloat(targetSpot.lat),
                "longitude": parseFloat(targetSpot.lng)
            }
        };
        if (dictEntry) {
            if (dictEntry.alternateName) {
                jsonLdData.alternateName = dictEntry.alternateName;
            }
            if (dictEntry.addressRegion || dictEntry.addressLocality) {
                jsonLdData.address = {
                    "@type": "PostalAddress",
                    "addressCountry": "JP",
                    "addressRegion": dictEntry.addressRegion || pref || "",
                    "addressLocality": dictEntry.addressLocality || ""
                };
            }
        }
        applySpotTagsToJsonLd(jsonLdData, targetSpotTags);
        const targetSpotMethods = getSpotMethodsList(targetSpot, dictEntry);
        applySpotMethodsToJsonLd(jsonLdData, targetSpotMethods);

        const script = document.createElement('script');
        script.setAttribute('type', 'application/ld+json');
        script.setAttribute('id', 'seo-json-ld');
        script.textContent = JSON.stringify(jsonLdData);
        document.head.appendChild(script);
    } else if (area && !spotName && window._pendingAreaJsonLd) {
        const script = document.createElement('script');
        script.setAttribute('type', 'application/ld+json');
        script.setAttribute('id', 'seo-json-ld');
        script.textContent = JSON.stringify(window._pendingAreaJsonLd);
        document.head.appendChild(script);
    } else if (pref && !area && !spotName && window._pendingPrefJsonLd) {
        const script = document.createElement('script');
        script.setAttribute('type', 'application/ld+json');
        script.setAttribute('id', 'seo-json-ld');
        script.textContent = JSON.stringify(window._pendingPrefJsonLd);
        document.head.appendChild(script);
    }

    // --------------------------------------------------
    // ■ パンくず構造化データ（BreadcrumbList）の動的生成と更新
    //   （#seo-json-ld とは独立管理し、spotLoader.js の後追い更新と競合させない）
    // --------------------------------------------------
    let oldBreadcrumb = document.getElementById('seo-breadcrumb-ld');
    if (oldBreadcrumb) {
        oldBreadcrumb.remove();
    }

    if (pref || area || spotName) {
        const siteOrigin = (window.location.origin && /^https?:/i.test(window.location.origin))
            ? window.location.origin
            : 'https://turiiko-navi.com';
        const bcRegionName = typeof getRegionDisplayName === 'function'
            ? getRegionDisplayName()
            : '関東地方';
        const encodedRegion = encodeURIComponent(bcRegionName);

        const breadcrumbItems = [
            {
                "@type": "ListItem",
                "position": 1,
                "name": "釣り行こNAVI",
                "item": `${siteOrigin}/`
            }
        ];

        if (pref) {
            breadcrumbItems.push({
                "@type": "ListItem",
                "position": breadcrumbItems.length + 1,
                "name": pref,
                "item": `${siteOrigin}/?region=${encodedRegion}&pref=${encodeURIComponent(pref)}`
            });
        }

        if (area) {
            const useGuideBc = isGuideOnlyUrl || !!(spotName && window.__GUIDE_AREA_MAP__ && window.__GUIDE_AREA_MAP__[area]);
            const areaUrl = useGuideBc
                ? `${siteOrigin}/?guide=${encodeURIComponent(area)}`
                : (pref
                    ? `${siteOrigin}/?region=${encodedRegion}&pref=${encodeURIComponent(pref)}&area=${encodeURIComponent(area)}`
                    : `${siteOrigin}/?region=${encodedRegion}&area=${encodeURIComponent(area)}`);
            breadcrumbItems.push({
                "@type": "ListItem",
                "position": breadcrumbItems.length + 1,
                "name": area,
                "item": areaUrl
            });
        }

        if (spotName) {
            const spotUrlParts = [`region=${encodedRegion}`];
            if (pref) spotUrlParts.push(`pref=${encodeURIComponent(pref)}`);
            if (area) spotUrlParts.push(`area=${encodeURIComponent(area)}`);
            spotUrlParts.push(`spot=${encodeURIComponent(spotName)}`);
            breadcrumbItems.push({
                "@type": "ListItem",
                "position": breadcrumbItems.length + 1,
                "name": spotName,
                "item": `${siteOrigin}/?${spotUrlParts.join('&')}`
            });
        }

        const breadcrumbLd = {
            "@context": "https://schema.org",
            "@type": "BreadcrumbList",
            "itemListElement": breadcrumbItems
        };

        const bcScript = document.createElement('script');
        bcScript.setAttribute('type', 'application/ld+json');
        bcScript.setAttribute('id', 'seo-breadcrumb-ld');
        bcScript.textContent = JSON.stringify(breadcrumbLd);
        document.head.appendChild(bcScript);
    }
}

// waitAndRenderSpotDetails は /js/spotLoader.js へ移動済み

// ==========================================
// ★ URLに日本語クエリを付与・更新する共通関数 (タイトル連動版)
// ==========================================
let _titleUpdateTimer = null; 

function getRegionDisplayName(regionCode = window.currentRegion) {
    const code = String(regionCode || 'KANTO').trim().toUpperCase();
    const rawName = window.regionData && window.regionData.name ? String(window.regionData.name).trim() : '';
    if (rawName && rawName.toUpperCase() !== code) return rawName;
    if (typeof REGION_MAP === 'object' && REGION_MAP !== null) {
        const mapped = Object.keys(REGION_MAP).find(name => REGION_MAP[name] === code && name !== code);
        if (mapped) return mapped;
    }
    return '関東地方';
}

function isCurrentAreaMatchingGuide(guideInfo) {
    if (!guideInfo || !window.currentAreaId) return false;
    if (String(window.currentPref || '') !== String(guideInfo.prefCode || '')) return false;
    const areas = Array.isArray(window.areaData) ? window.areaData : [];
    const cur = areas.find(a =>
        String(a.areaId + '_' + a.individualId) === String(window.currentAreaId) ||
        String(a._areaKey || '') === String(window.currentAreaId)
    );
    return !!(cur && String(cur.name || '').trim() === String(guideInfo.area || '').trim());
}

function setIdealQuery(type, value) {
    const url = new URL(location.href);
    const activeGuide = typeof window.resolveGuideArea === 'function'
        ? window.resolveGuideArea(url.searchParams)
        : null;

    if (activeGuide && !url.searchParams.get('pref') && !url.searchParams.get('area') && !url.searchParams.get('spot')) {
        const sameGuideArea = isCurrentAreaMatchingGuide(activeGuide);
        // /?guide=〇〇 直打ち滞在中の同一エリア内部同期（area_management等）のみガイドURLを維持する
        if (type === 'spot' && !value && sameGuideArea && !window.currentSpotId) {
            clearTimeout(_titleUpdateTimer);
            _titleUpdateTimer = setTimeout(updateSeoMeta, 50);
            return;
        }
        if (type === 'area' && value && String(value).trim() === activeGuide.area && sameGuideArea && !window.currentSpotId) {
            clearTimeout(_titleUpdateTimer);
            _titleUpdateTimer = setTimeout(updateSeoMeta, 50);
            return;
        }
        if (type === 'pref' && value) {
            const targetPrefCode = typeof resolvePrefCodeFast === 'function' ? resolvePrefCodeFast(value) : '';
            if (targetPrefCode === activeGuide.prefCode && sameGuideArea && !window.currentSpotId) {
                clearTimeout(_titleUpdateTimer);
                _titleUpdateTimer = setTimeout(updateSeoMeta, 50);
                return;
            }
        }
        // 別エリア・他県・スポット詳細・県画面・トップへ手動遷移する際は guide を解除し、通常の region/pref/area/spot 体系へ戻す
        url.searchParams.delete('guide');
        const resolvedPrefName = (window.prefData && window.prefData.notes) || activeGuide.pref;
        if (type === 'spot' && value) {
            url.searchParams.set('region', getRegionDisplayName());
            url.searchParams.set('pref', resolvedPrefName);
            url.searchParams.set('area', activeGuide.area);
        } else if (type === 'area' && value) {
            url.searchParams.set('region', getRegionDisplayName());
            url.searchParams.set('pref', resolvedPrefName);
        } else if (type === 'area' && !value && window.currentPref) {
            url.searchParams.set('region', getRegionDisplayName());
            url.searchParams.set('pref', resolvedPrefName);
        }
    }

    if (value) {
        // トップ画面がクエリなし(/)のままでも、pref/area/spot遷移時にregionを自動補完してURL体系を維持する
        if ((type === 'pref' || type === 'area' || type === 'spot') && !url.searchParams.get('region')) {
            url.searchParams.set('region', getRegionDisplayName());
        }
        url.searchParams.set(type, value);
    } else {
        url.searchParams.delete(type);
    }

    // クエリパラメータの並び順を region -> pref -> area -> spot に統一（その他パラメータは末尾に保持）
    const orderedKeys = ['region', 'pref', 'area', 'spot'];
    const entries = [];
    orderedKeys.forEach(k => {
        if (url.searchParams.has(k)) {
            entries.push([k, url.searchParams.get(k)]);
        }
    });
    for (const [k, v] of url.searchParams.entries()) {
        if (!orderedKeys.includes(k)) {
            entries.push([k, v]);
        }
    }
    const nextSearch = new URLSearchParams(entries).toString();
    url.search = nextSearch ? ('?' + nextSearch) : '';

    if (url.href !== location.href) {
        window.history.replaceState(null, '', url);
    }

    clearTimeout(_titleUpdateTimer);
    // タイトル更新関数を新しい名前に変更
    _titleUpdateTimer = setTimeout(updateSeoMeta, 50);
}

// ==========================================
// ★ 新規追加：内部IDから日本語名を逆引きしてURLクエリにセットする関数
// ==========================================
async function updateQueryFromIds(pref, currentAreaId, currentSpotId) {
    
    // --------------------------------------------------
    // パターン1：第一引数 (pref) のみ存在する場合
    // --------------------------------------------------
    if (pref && !currentAreaId && !currentSpotId) {
        
        // ★ グローバル化されたURLをそのまま使う！
        if (!window.regionUrl) return;
        
        try {
            const res = await fetch(window.regionUrl);
            if (res.ok) {
                const text = await res.text();
                const lines = text.trim().split('\n');
                
                if (lines.length > 0) {
                    const headers = lines[0].split(',').map(h => h.trim());
                    const nameIdx = headers.findIndex(h => h.toLowerCase() === 'name');
                    const notesIdx = headers.findIndex(h => h.toLowerCase() === 'notes');
                    
                    if (nameIdx !== -1 && notesIdx !== -1) {
                        for (let i = 1; i < lines.length; i++) {
                            const cols = lines[i].split(',').map(c => c.trim());
                            if (cols[nameIdx] === pref) {
                                setIdealQuery('pref', cols[notesIdx]);
                                // ★ regionもついでにセットできるならここで！
                                // setIdealQuery('region', 取得したregion名など);
                                break;
                            }
                        }
                    }
                }
            }
        } catch (err) {
            console.error("Region CSVフェッチエラー:", err);
        }
    }

    // --------------------------------------------------
    // パターン2：第二引数 (currentAreaId) まで存在する場合
    // --------------------------------------------------
    else if (pref && currentAreaId && !currentSpotId) {
        if (window.areaData) {
            // 第二引数を "_" でスプリットした [0] を取得
            const splitAreaId = String(currentAreaId).split('_')[0]; 
            
            // window.areaDataの individualId 列と同じものを探す
            const area = window.areaData.find(a => String(a.individualId) === splitAreaId);
            
            if (area) {
                // name列を area クエリとしてセット
                setIdealQuery('area', area.name);
            }
        }
    }

    // --------------------------------------------------
    // パターン3：第三引数 (currentSpotId) まで存在する場合
    // --------------------------------------------------
    else if (pref && currentAreaId && currentSpotId) {
        if (window.spotData) {
            // areaId列が currentAreaId と同じで、さらに individualId が currentSpotId と同じ行を探す
            const spot = window.spotData.find(s => 
                String(s.areaId) === String(currentAreaId) && 
                String(s.individualId) === String(currentSpotId)
            );
            
            if (spot) {
                // name列を spot クエリとしてセット
                setIdealQuery('spot', spot.name);
            }
        }
    }
}

function formatDate(str) {
  const [y, m, d] = str.split("-");
  return `${y} ${Number(m)}/${Number(d)}`;
}

// ==========================================
// ★ WRS（クローラー）が外部JSを間引いた場合の安全フォールバック定義
// （通常ブラウザでは外部JS側が既に定義されているため上書きしない）
// ==========================================
window._loadedPrefSet = window._loadedPrefSet || new Set();
window.prefSpotData = window.prefSpotData || {};
window.prefSpotPromises = window.prefSpotPromises || {};
window.prefDictionaryCache = window.prefDictionaryCache || {};
window.prefDictionaryPromises = window.prefDictionaryPromises || {};
window.fishDataCache = window.fishDataCache || {};
window.fishDataPromises = window.fishDataPromises || {};

// フォールバック関数群は registerWrsFallbacks() へ集約（動的ロード完了後に未定義分のみ登録）

// ==========================================
// ★ 全画面共通コア関数（旧 dataLoader.js から引っ越し：buildSeoHtmlString / loadLocationJSON / drawLocation / タイル待機キュー / goBack）
// ==========================================
// ★ SEO対策用：HTML文字列を一括生成する関数（対象魚非表示版・region表示名正規化済み）
function buildSeoHtmlString(mainData, areasData, spotsData) {
    if (!mainData) return '';
    const regionCode = String(window.currentRegion || 'KANTO').trim().toUpperCase();
    const mappedRegionName = typeof REGION_MAP === 'object' && REGION_MAP !== null
        ? Object.keys(REGION_MAP).find(name => REGION_MAP[name] === regionCode && name !== regionCode)
        : null;
    const rawRegionName = window.regionData && window.regionData.name ? String(window.regionData.name).trim() : '';
    const regionName = (rawRegionName && rawRegionName.toUpperCase() !== regionCode)
        ? rawRegionName
        : (mappedRegionName || '関東地方');
    const prefName = mainData.notes;
    let html = '';

    areasData.forEach(area => {
        const areaKey = area.areaId + '_' + area.individualId;

        // ★ 修正：null, undefined, 空文字('') をすべて弾き、確実にzoom値があるものだけを厳選
        const areaSpots = spotsData.filter(s =>
            s.areaId === areaKey &&
            s.icon && s.icon.trim() !== '' &&
            s.zoom != null && s.zoom !== ''
        );

        if (areaSpots.length > 0) {
            html += `<h3 style="margin-top:15px; border-bottom:1px solid #ccc;">${area.name}</h3>`;
            html += `<ul style="list-style-type:none; padding-left:10px;">`;

            areaSpots.forEach(spot => {
                const url = `/?region=${encodeURIComponent(regionName)}&pref=${encodeURIComponent(prefName)}&area=${encodeURIComponent(area.name)}&spot=${encodeURIComponent(spot.name)}`;

                html += `<li style="margin:5px 0;"><a href="${url}" style="color:#0066cc; text-decoration:underline;">${spot.name}</a></li>`;
            });

            html += `</ul>`;
        }
    });
    return html;
}
window.buildSeoHtmlString = buildSeoHtmlString;

// buildAreaSeoHtmlString / renderAreaSeoSpotList / buildAreaSeoMeta は areaLoader.js へ移設済み

// 現在スポットに紐づく自エリアオブジェクトを解決する共通ヘルパー
function resolveActiveAreaForSpot() {
    if (!Array.isArray(window.areaData) || window.areaData.length === 0) return null;
    const params = new URLSearchParams(window.location.search);
    let areaIdKey = window.currentAreaId ? String(window.currentAreaId).trim() : '';

    if (!areaIdKey && Array.isArray(window.spotData) && window.spotData.length > 0) {
        const qSpot = params.get('spot');
        const activeSpot = (window.currentSpotId != null
            ? window.spotData.find(s => String(s.individualId) === String(window.currentSpotId))
            : null) || (qSpot ? window.spotData.find(s => s.name === qSpot) : null);
        if (activeSpot && activeSpot.areaId) {
            areaIdKey = String(activeSpot.areaId).trim();
        }
    }

    if (areaIdKey) {
        const byKey = window.areaData.find(a =>
            String(a.areaId + '_' + a.individualId) === areaIdKey ||
            String(a._areaKey || '') === areaIdKey
        );
        if (byKey) return byKey;
        const indiv = areaIdKey.includes('_') ? areaIdKey.slice(areaIdKey.lastIndexOf('_') + 1) : areaIdKey;
        const byIndiv = window.areaData.find(a => String(a.individualId) === indiv);
        if (byIndiv) return byIndiv;
    }

    const guideInfo = typeof window.resolveGuideArea === 'function' ? window.resolveGuideArea(params) : null;
    const qArea = params.get('area') || (guideInfo ? guideInfo.area : null);
    if (qArea) {
        const byName = window.areaData.find(a => a.name === qArea);
        if (byName) return byName;
    }
    return null;
}
window.resolveActiveAreaForSpot = resolveActiveAreaForSpot;

// ★ 全画面共通：#seo-spot-list の中身と開閉を画面種別に合わせて同期
//   - AREA画面 : areaLoader.js の renderAreaSeoSpotList() へ委譲（自エリアスポット＋他エリアリンク）
//   - PREF画面 : prefLoader.js の renderPrefOtherLinksList() へ委譲（他県へのリンク）
//   - SPOT画面 : 自エリアのスポット一覧のみに絞る（他エリアはエリア画面Phase1のみ）
//   - REGION   : 従来の表示・折りたたみ状態を完全維持（重複書換スキップ付き）
function syncSeoSpotList(options = {}) {
    const detailsEl = document.getElementById('seo-spot-list') || document.querySelector('.seo-spot-list');
    const titleSpan = document.getElementById('seo-list-title');
    const container = document.getElementById('seo-link-container');
    if (!detailsEl || !titleSpan || !container) return;

    const params = new URLSearchParams(window.location.search);
    const guideInfo = typeof window.resolveGuideArea === 'function' ? window.resolveGuideArea(params) : null;
    const hasPref = !!(window.currentPref || params.get('pref') || guideInfo);
    const hasSpot = !!(window.currentSpotId || params.get('spot'));
    const hasArea = !!window.currentAreaId;
    const isAreaScreen = hasPref && hasArea && !hasSpot;
    const isPrefScreen = hasPref && !hasArea && !hasSpot;

    if (isAreaScreen) {
        detailsEl.classList.remove('is-pref-mode');
        if (typeof window.renderAreaSeoSpotList === 'function') {
            window.renderAreaSeoSpotList(options);
        }
        return;
    }

    if (isPrefScreen && typeof window.renderPrefOtherLinksList === 'function') {
        detailsEl.classList.remove('is-area-mode');
        window.renderPrefOtherLinksList(options);
        return;
    }

    // REGION / SPOT画面：折りたたみ状態を完全復元
    detailsEl.classList.remove('is-area-mode', 'is-pref-mode');
    if (detailsEl.dataset.autoOpenedByArea === 'true' || detailsEl.dataset.autoOpenedByPref === 'true') {
        detailsEl.open = false;
        detailsEl.dataset.autoOpenedByArea = '';
        detailsEl.dataset.autoOpenedByPref = '';
    }

    if (!hasPref) {
        const key = 'region';
        if (container.dataset.seoListKey === key && container.innerHTML) return;
        if (window.regionSeoTitle) titleSpan.textContent = window.regionSeoTitle;
        if (window.regionSeoHtml) {
            container.innerHTML = window.regionSeoHtml;
            container.dataset.seoListKey = key;
        }
    } else if (hasSpot && window.prefData) {
        // SPOT画面：自エリアのスポットのみ表示（他エリアのスポット・他エリアリンクは出さない）
        const activeArea = resolveActiveAreaForSpot();
        const prefCode = String(window.currentPref || '').trim();
        if (activeArea && Array.isArray(window.spotData)) {
            const areaKey = activeArea.areaId + '_' + activeArea.individualId;
            const key = `spot-area::${prefCode}::${areaKey}`;
            if (container.dataset.seoListKey === key && container.innerHTML) return;
            titleSpan.textContent = `${activeArea.name}の釣りスポット一覧を見る`;
            const regionName = typeof getRegionDisplayName === 'function' ? getRegionDisplayName() : '関東地方';
            const prefName = window.prefData.notes || params.get('pref') || '';
            const areaSpots = window.spotData.filter(s =>
                s.areaId === areaKey &&
                s.icon && s.icon.trim() !== '' &&
                s.zoom != null && s.zoom !== ''
            );
            let html = '';
            if (areaSpots.length > 0) {
                html += `<ul style="list-style-type:none; padding-left:10px;">`;
                areaSpots.forEach(spot => {
                    const url = `/?region=${encodeURIComponent(regionName)}&pref=${encodeURIComponent(prefName)}&area=${encodeURIComponent(activeArea.name)}&spot=${encodeURIComponent(spot.name)}`;
                    html += `<li style="margin:5px 0;"><a href="${url}" style="color:#0066cc; text-decoration:underline;">${escapeSeoHtml(spot.name)}</a></li>`;
                });
                html += `</ul>`;
            }
            container.innerHTML = html;
            container.dataset.seoListKey = key;
        } else {
            container.innerHTML = '';
            container.dataset.seoListKey = '';
        }
    } else if (window.prefData) {
        const prefCode = String(window.currentPref || '').trim();
        const key = `pref::${prefCode}`;
        if (container.dataset.seoListKey === key && container.innerHTML) return;
        titleSpan.textContent = `${window.prefData.notes}の釣りスポット一覧を見る`;
        if (prefCode && window[`${prefCode}_seoHtml`]) {
            container.innerHTML = window[`${prefCode}_seoHtml`];
            container.dataset.seoListKey = key;
        } else if (Array.isArray(window.areaData) && Array.isArray(window.spotData)) {
            const html = buildSeoHtmlString(window.prefData, window.areaData, window.spotData);
            if (prefCode) window[`${prefCode}_seoHtml`] = html;
            container.innerHTML = html;
            container.dataset.seoListKey = key;
        }
    }
}
window.syncSeoSpotList = syncSeoSpotList;
// ==========================================
// ★ スポット用データを金庫(allspotData)から読み込む関数
// ==========================================
async function loadLocationJSON() {
    const pref = window.currentPref;

    function parseGrid(str) {
        if (!str) return { x: null, y: null };
        const x = str.match(/x\s*:\s*(-?\d+)/);
        const y = str.match(/y\s*:\s*(-?\d+)/);
        return {
            x: x ? parseInt(x[1]) : null,
            y: y ? parseInt(y[1]) : null
        };
    }

    // 魚データは裏側で非同期取得（タイル描画を止めない・ボットのAREA画面では不要通信をスキップ）
    const isBotAreaSkipFish = typeof window.isSearchBot === 'function' && window.isSearchBot() && (
        window._isAreaBooting || (typeof window.isAreaOnlyScreen === 'function' && window.isAreaOnlyScreen())
    );
    if (!isBotAreaSkipFish && window.fishUrl && typeof loadFishDataAsync === 'function') {
        loadFishDataAsync(pref, window.fishUrl);
    }

    // 分岐A：既に県データが生成されている場合
    if (
        window[`${pref}_prefData`] &&
        window[`${pref}_areaData`] &&
        window[`${pref}_spotData`]
    ) {
        window.prefData = window[`${pref}_prefData`];
        window.areaData = window[`${pref}_areaData`];
        window.spotData = window[`${pref}_spotData`];
        window.prefBounds = window[`${pref}_prefBounds`] || null;

        if (window.fishDataCache && window.fishDataCache[pref] && typeof applyFishDataToSpots === 'function') {
            applyFishDataToSpots(window.spotData, window.fishDataCache[pref]);
        }

        if (window[`${pref}_areaGraph`]) {
            window.areaGraph = window[`${pref}_areaGraph`];
        } else if (typeof buildAreaGraphFromGrid === 'function') {
            buildAreaGraphFromGrid(window.areaData);
            window[`${pref}_areaGraph`] = window.areaGraph;
        }

        if (!window._isAreaBooting && !window._isPrefBooting) {
            if (typeof syncSeoSpotList === 'function') {
                syncSeoSpotList();
            } else {
                const container = document.getElementById('seo-link-container');
                const titleSpan = document.getElementById('seo-list-title');
                if (container && titleSpan && window.prefData) {
                    titleSpan.textContent = `${window.prefData.notes}の釣りスポット一覧を見る`;
                    container.innerHTML = window[`${pref}_seoHtml`] || '';
                    container.dataset.seoListKey = '';
                }
            }
        }

        return {
            main: window.prefData,
            areas: window.areaData,
            spots: window.spotData
        };
    }

    // 分岐B：v2正規化済みキャッシュ（window.prefLocationV2）があればO(1)で即展開
    let main = null;
    let areas = [];
    let spots = [];
    const v2Entry = window.prefLocationV2 && window.prefLocationV2[pref];

    if (v2Entry && v2Entry.pref) {
        main = v2Entry.pref;
        areas = Array.isArray(v2Entry.areas) ? v2Entry.areas : [];
        spots = Array.isArray(v2Entry.spots) ? v2Entry.spots : [];
    } else {
        // 旧互換フォールバック：金庫(allspotData)から対象県を抽出
        const vaultData = window.allspotData || window.ALL_REGION_SPOTS || [];
        const targetRows = vaultData.filter(row => {
            return (
                row._prefCode === pref ||
                (!row.areaId && row.name === pref) ||
                row.areaId === pref ||
                (row.areaId && typeof row.areaId === 'string' && row.areaId.startsWith(pref + '_'))
            );
        });

        targetRows.forEach(row => {
            row.squareX = null;
            row.squareY = null;
        });

        targetRows.forEach(row => {
            if ((!row.areaId || row.individualId === 'parent') && (row.name === pref || row._prefCode === pref)) {
                main = row;
            }
        });

        targetRows.forEach(row => {
            if ((row.areaId || '').trim() === pref) {
                if (row.url && row.url.includes('x:') && row.url.includes('y:')) {
                    const grid = parseGrid(row.url);
                    row.squareX = grid.x;
                    row.squareY = grid.y;
                }
                areas.push(row);
            }
        });

        targetRows.forEach(row => {
            if (row.type === 'pref' || row.type === 'area') return;
            const icon = row.icon;
            if (icon && icon.trim() !== '') {
                spots.push(row);
            }
        });
    }

    if (window.fishDataCache && window.fishDataCache[pref] && typeof applyFishDataToSpots === 'function') {
        applyFishDataToSpots(spots, window.fishDataCache[pref]);
    }

    window.prefData = main;
    window.areaData = areas;
    window.spotData = spots;
    window.prefBounds = null;

    if (spots.length > 0 && typeof L !== 'undefined') {
        let minLat = Infinity, maxLat = -Infinity;
        let minLng = Infinity, maxLng = -Infinity;
        spots.forEach(spot => {
            const lat = Number(spot.lat);
            const lng = Number(spot.lng);
            if (Number.isFinite(lat) && Number.isFinite(lng)) {
                minLat = Math.min(minLat, lat);
                maxLat = Math.max(maxLat, lat);
                minLng = Math.min(minLng, lng);
                maxLng = Math.max(maxLng, lng);
            }
        });
        const latBuffer = Math.max((maxLat - minLat) * 0.1, 0.05);
        const lngBuffer = Math.max((maxLng - minLng) * 0.1, 0.05);
        window.prefBounds = L.latLngBounds(
            [minLat - latBuffer, minLng - lngBuffer],
            [maxLat + latBuffer, maxLng + lngBuffer]
        );
    }

    window[`${pref}_prefData`] = main;
    window[`${pref}_areaData`] = areas;
    window[`${pref}_spotData`] = spots;
    window[`${pref}_prefBounds`] = window.prefBounds;

    if (typeof buildAreaGraphFromGrid === 'function') {
        buildAreaGraphFromGrid(areas);
        window[`${pref}_areaGraph`] = window.areaGraph;
    }

    if (typeof buildSeoHtmlString === 'function') {
        const seoHtml = buildSeoHtmlString(main, areas, spots);
        window[`${pref}_seoHtml`] = seoHtml;

        if (!window._isAreaBooting && !window._isPrefBooting) {
            if (typeof syncSeoSpotList === 'function') {
                syncSeoSpotList();
            } else {
                const container = document.getElementById('seo-link-container');
                const titleSpan = document.getElementById('seo-list-title');
                if (container && titleSpan && main) {
                    titleSpan.textContent = `${main.notes}の釣りスポット一覧を見る`;
                    container.innerHTML = seoHtml;
                    container.dataset.seoListKey = '';
                }
            }
        }
    }

    return { main, areas, spots };
}
async function drawLocation(name, lat, lng, zoom, options = {}) {
  if (typeof L === 'undefined') {
    if (typeof window._flushTileQueue === 'function') {
      window._flushTileQueue();
    }
    return;
  }

  const defaultOptions = {
    center: [lat, lng],
    zoom,
    zoomControl: false,
    scrollWheelZoom: false,
    dragging: false,
    doubleClickZoom: false,
    boxZoom: false,
    keyboard: false,
    touchZoom: false,
    fadeAnimation: false // ★初期タイルの0.2秒フェード待ちによるLCP遅延を防止
  };

  const mapOptions = { ...defaultOptions, ...options };

  if (!window.map) {

    window.map = L.map('lf-map', mapOptions);

    window.map.options.zoomSnap = 0.5;
    window.map.options.zoomDelta = 0.5;
    window.map.attributionControl.setPosition('topright');

    window.phase1Group = L.layerGroup().addTo(window.map);
    window.phase2Group = L.layerGroup().addTo(window.map);

    window.gsiLayer = L.tileLayer(
      window.currentSpotBaseTile || window.gsiLayers.ort,
      {
        attribution: '© 国土地理院',
        keepBuffer: 0, // ★ 初回表示時は画面外の余分なタイル取得をゼロにし、表示領域のタイルだけに全帯域を集中させる
        updateWhenIdle: true
      }
    );

    // タイル画像の取得優先度と非同期デコードを指定する。
    window.gsiLayer.on('tileloadstart', (e) => {
        if (e.tile) {
            e.tile.setAttribute('fetchpriority', 'high');
            e.tile.decoding = 'async';
        }
    });

    // 初期ロード時は、ベースタイルの読み込みと画面反映が終わるまで呼び出し元を待機させる。
    // （検索ボット時は外部タイル詰まりによる描画・SEO反映の停止を防ぎ、通常ブラウザも最大3秒の安全保険を設ける）
    const isBotInitial = typeof window.isSearchBot === 'function' && window.isSearchBot();
    let resolveInitialTileLoad;
    let initialTileDone = false;
    let initialTileSafetyTimer = null;
    const finishInitialTileLoad = () => {
        if (initialTileDone) return;
        initialTileDone = true;
        if (initialTileSafetyTimer) {
            clearTimeout(initialTileSafetyTimer);
            initialTileSafetyTimer = null;
        }
        window.gsiLayer.options.keepBuffer = 2;
        window.gsiLayer.options.updateWhenIdle = false;
        if (window.map && window.map.options) {
            window.map.options.fadeAnimation = true;
        }
        requestAnimationFrame(() => {
            if (typeof window._flushTileQueue === 'function') {
                window._flushTileQueue();
            }
            if (resolveInitialTileLoad) {
                requestAnimationFrame(resolveInitialTileLoad);
            }
        });
    };

    const initialTileLoadPromise = window.isInitialMapLoad
        ? new Promise(resolve => { resolveInitialTileLoad = resolve; })
        : null;

    // ベースタイルの読み込み完了イベントで keepBuffer を 2 / updateWhenIdle を false / fadeAnimation を true に戻し、後続キューを順次スタート
    window.gsiLayer.once('load', finishInitialTileLoad);

    window.gsiLayer.addTo(window.map);

    if (isBotInitial) {
        requestAnimationFrame(finishInitialTileLoad);
    } else if (window.isInitialMapLoad) {
        initialTileSafetyTimer = setTimeout(finishInitialTileLoad, 3000);
    }

    // ★ 等深線レイヤー：通常画面はベースタイル完了後のキューで開始。
    //    SPOT画面の初期表示時は天気・魚種・ボタン・裏JS完了後の最後尾まで後ろ倒しにする。
    //    検索ボット時は等深線JSON（6本）の通信・描画をスキップする。
    if (typeof DepthMapController !== 'undefined') {
        const isSpotInit = typeof window.isSpotScreen === 'function' && window.isSpotScreen();
        if (isBotInitial) {
            // 検索ボット時は等深線をスキップして通信枠とレンダリング時間を温存
        } else if (isSpotInit) {
            window._depthDeferredForSpot = true;
        } else {
            window.runAfterTileLoad(() => {
                return DepthMapController.initAndShow(window.map);
            });
        }
    }

    if (initialTileLoadPromise) await initialTileLoadPromise;
    return;
  }

  // 初期URL復帰中の地図移動も、移動完了後の表示タイルが揃うまで待つ。
  let initialMoveTilePromise = null;
  if (window.isInitialMapLoad && window.gsiLayer) {
      const currentCenter = window.map.getCenter();
      const currentZoom = window.map.getZoom();
      const isSameView =
          Math.abs(currentCenter.lat - lat) < 0.000001 &&
          Math.abs(currentCenter.lng - lng) < 0.000001 &&
          currentZoom === zoom;

      const isBotMove = typeof window.isSearchBot === 'function' && window.isSearchBot();
      if (isSameView || isBotMove) {
          initialMoveTilePromise = Promise.resolve();
      } else {
          initialMoveTilePromise = new Promise(resolve => {
              let settled = false;
              const finishAfterPaint = () => {
                  if (settled) return;
                  settled = true;
                  clearTimeout(moveSafetyTimer);
                  requestAnimationFrame(() => requestAnimationFrame(resolve));
              };
              const moveSafetyTimer = setTimeout(finishAfterPaint, 3000);
              window.map.once('moveend', () => {
                  // GridLayer自身のmoveend処理が終わってから、最終表示範囲のタイル状態を確認する。
                  requestAnimationFrame(() => {
                      if (window.gsiLayer._loading) {
                          window.gsiLayer.once('load', finishAfterPaint);
                      } else {
                          finishAfterPaint();
                      }
                  });
              });
          });
      }
  }

  window.map.flyTo([lat, lng], zoom, { duration: 0.5 });

  mapOptions.scrollWheelZoom
    ? window.map.scrollWheelZoom.enable()
    : window.map.scrollWheelZoom.disable();

  mapOptions.dragging
    ? window.map.dragging.enable()
    : window.map.dragging.disable();

  mapOptions.doubleClickZoom
    ? window.map.doubleClickZoom.enable()
    : window.map.doubleClickZoom.disable();

  mapOptions.boxZoom
    ? window.map.boxZoom.enable()
    : window.map.boxZoom.disable();

  mapOptions.keyboard
    ? window.map.keyboard.enable()
    : window.map.keyboard.disable();

  mapOptions.touchZoom
    ? window.map.touchZoom.enable()
    : window.map.touchZoom.disable();

  if (initialMoveTilePromise) await initialMoveTilePromise;
}

// ★ ユーザー操作待ちを完全廃止：ベースタイルの load 完了後、1フレームに1タスクずつ順番にバトンリレー実行する
window._tileLoadCallbacks = [];
window._isFlushingTileQueue = false;

// ★ 1フレームの描画を確実にブラウザへ返してから次の処理へ進むフレーム待機ヘルパー
window._yieldFrame = function() {
    return new Promise(resolve => {
        requestAnimationFrame(() => {
            const ch = new MessageChannel();
            ch.port1.onmessage = () => resolve();
            ch.port2.postMessage(null);
        });
    });
};

window._flushTileQueue = function() {
    window._firstTileLoaded = true;
    if (window._isFlushingTileQueue) return;
    window._isFlushingTileQueue = true;

    const step = async () => {
        if (window._tileLoadCallbacks.length === 0) {
            window._isFlushingTileQueue = false;
            return;
        }
        const fn = window._tileLoadCallbacks.shift();
        try {
            await fn();
        } catch (e) {
            console.error(e);
        }
        await window._yieldFrame();
        step();
    };

    window._yieldFrame().then(step);
};

window.runAfterTileLoad = function(callback) {
    window._tileLoadCallbacks.push(callback);
    if (window._firstTileLoaded) {
        window._flushTileQueue();
    }
};

window.loadLocationJSON = loadLocationJSON;
window.drawLocation = drawLocation;

window.goBackGuard = false;
window._navUnlockGen = 0;

// 遷移開始時に戻るボタンとピンチインを確実にロックして隠す（zoomToSpot と同設計）
function lockBackNavigation(options = {}) {
    window.goBackGuard = true;
    const gen = (window._navUnlockGen = (window._navUnlockGen || 0) + 1);
    const hideBtn = options.hideButton !== false;
    const backBtn = document.getElementById('map-back-btn');
    if (backBtn && hideBtn) {
        backBtn.style.pointerEvents = 'none';
        backBtn.style.transition = 'opacity 0.25s ease';
        backBtn.style.opacity = '0';
    }
    return gen;
}

// タイル読み込みPromise（読み込み済み・タイムアウト時は即解決）
function waitTileLayerReady(layer, timeoutMs = 1200) {
    return new Promise(resolve => {
        if (!layer) { resolve(); return; }
        const isLoading = !!(
            (typeof layer.isLoading === 'function' && layer.isLoading()) ||
            layer._loading
        );
        if (!isLoading) {
            requestAnimationFrame(() => resolve());
            return;
        }
        let done = false;
        const finish = () => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            layer.off('load', finish);
            requestAnimationFrame(() => resolve());
        };
        layer.once('load', finish);
        const timer = setTimeout(finish, timeoutMs);
    });
}

// 画面遷移の移動・タイル・フェード・必須処理がすべて完了してから戻る操作を解禁する
function unlockBackNavigationWhenReady(options = {}) {
    const gen = options.gen != null ? options.gen : (window._navUnlockGen = (window._navUnlockGen || 0) + 1);
    const showButton = options.showButton !== false;
    const waitPromises = Array.isArray(options.promises) ? options.promises.filter(Boolean) : [];
    const maxWaitMs = Number(options.maxWaitMs) || 3000;

    const finishUnlock = () => {
        if (window._navUnlockGen !== gen) return;
        clearTimeout(safetyTimer);
        const backBtn = document.getElementById('map-back-btn');
        if (backBtn) {
            if (showButton) {
                backBtn.style.display = 'block';
                backBtn.style.pointerEvents = 'auto';
                requestAnimationFrame(() => {
                    if (window._navUnlockGen !== gen) return;
                    backBtn.style.transition = 'opacity 0.4s ease';
                    backBtn.style.opacity = '1';
                });
            } else {
                backBtn.style.display = 'none';
                backBtn.style.pointerEvents = 'auto';
            }
        }
        setTimeout(() => {
            if (window._navUnlockGen === gen) {
                window.goBackGuard = false;
            }
        }, 150);
    };

    const safetyTimer = setTimeout(finishUnlock, maxWaitMs);
    Promise.allSettled(waitPromises).then(() => {
        requestAnimationFrame(() => requestAnimationFrame(finishUnlock));
    });
}

window.lockBackNavigation = lockBackNavigation;
window.waitTileLayerReady = waitTileLayerReady;
window.unlockBackNavigationWhenReady = unlockBackNavigationWhenReady;

function goBack() {
    // 実行中なら弾く
    if (window.goBackGuard) return;

    // すでにSPOT画面を離脱した後の戻る操作で万一等深線が未開始なら裏で自動起動（開始済みなら継続）
    if (window.currentSpotId == null && window._depthDeferredForSpot && typeof window.startDeferredDepthMap === 'function') {
        window.startDeferredDepthMap();
    }

    // ★ 判定に使う変数を先に取得
    const z = window.map ? window.map.getZoom() : 0;
    const area = window.currentAreaId && window.areaData 
        ? window.areaData.find(a => String(a.individualId) === String(window.currentAreaId.split('_')[1])) 
        : null;

    // =====================================
    // 共通処理：各分岐に入った瞬間にガードをかけ、UIを隠す
    // =====================================
    const lockAndHideUI = () => {
        window.goBackGuard = true; // ★ ご指示の通り、分岐の適切な開始位置でロック

        if (window.map) {
            window.map.getContainer().classList.remove('is-spot-mode');
        }

        const backBtn = document.getElementById('map-back-btn');
        if (backBtn) {
            backBtn.style.pointerEvents = 'none'; 
            backBtn.style.transition = 'opacity 0.3s ease';
            backBtn.style.opacity = '0';
        }

if (typeof togglePostMode === 'function') togglePostMode(false); // ★戻る時に投稿モードを強制終了
if (typeof toggleTideGraphMode === 'function') toggleTideGraphMode(false); // ★戻る時にタイドグラフも強制終了
if (typeof toggleFishMarkersVisible === 'function') toggleFishMarkersVisible(true); // ★戻る時に魚種表示をONへリセット
if (typeof window.hideUserAndTempPins === 'function') window.hideUserAndTempPins(); // ★戻る時にピンも同時にフェードアウト

const tileWrap = document.getElementById('tile-btn-wrap');
const tileBtn = document.getElementById('map-tile-btn');
const fishBtn = document.getElementById('map-fish-btn');
const tideBtn = document.getElementById('map-tide-btn');
const postBtn = document.getElementById('map-post-btn'); // ★追加
if (tileWrap && tileBtn) {
    tileBtn.style.opacity = '0';
    if (fishBtn) fishBtn.style.opacity = '0';
    if (tideBtn) {
        tideBtn.style.opacity = '0';
        tideBtn.classList.remove('active');
    }
    if (postBtn) postBtn.style.opacity = '0'; // ★追加
    setTimeout(() => { 
        tileWrap.style.display = 'none'; 
        tileBtn.style.display = 'none'; 
        if (fishBtn) fishBtn.style.display = 'none';
        if (tideBtn) tideBtn.style.display = 'none';
        if (postBtn) postBtn.style.display = 'none'; // ★追加
    }, 300); 
}

    };

    // =====================================
    // 共通処理：UIを再表示する（※ロック解除はしない）
    // =====================================
    let isReleased = false;
    const showBackBtnOnly = () => {
        if (isReleased) return;
        isReleased = true;
        
        const backBtn = document.getElementById('map-back-btn');
        if (backBtn) {
            backBtn.style.display = 'block';
            requestAnimationFrame(() => {
                backBtn.style.transition = 'opacity 0.4s ease';
                // 👇 【修正】 btn になっていたタイポを backBtn に修正
                backBtn.style.pointerEvents = 'auto'; 
                backBtn.style.opacity = '1';
            });
        }
    };

    // =====================================================
    // ⓪ 県トップ画面(PREF) → 広域マップ(REGION)へ戻る
    // =====================================================
    if (!window.currentAreaId && !window.currentSpotId) {
        // ★ Region画面では何もしない（Regionの作り直しを防ぐ）
        if (!window.currentPref) return;

        // ★ 実行中の二重 goBack を防ぐ（region_management 完了後に解除）
        const navGen = lockBackNavigation({ hideButton: true });

        setIdealQuery('pref', null);
        setIdealQuery('area', null);
        setIdealQuery('spot', null);
        if ((window.currentRegion || 'KANTO') === 'KANTO') {
            setIdealQuery('region', null);
        }

        window.currentPref = null;
        window.prefData = null;
        if (typeof clearMapAlert === 'function') clearMapAlert();
        window.currentAreaId = null;
        window.currentSpotId = null;
        
        window.prefBounds = null;
        window.areaBounds = null;

        // ★ 県の裏ロード（天気・魚種の付与）を中断する
        window._prefBgGen = (window._prefBgGen || 0) + 1;

        if (typeof window.disableAreaFreeZoomClick === 'function') window.disableAreaFreeZoomClick();
        if (typeof destroyAreaUI === 'function') destroyAreaUI();
        if (typeof disablePrefSwipe === 'function') disablePrefSwipe();
        window._shop01Pref = null;
        window._shop02Pref = null;
        if (typeof syncGuideSections === 'function') syncGuideSections();
        // ★ renderSpotRanking() は region_management 側で描画するため、ここでは呼ばない
        
        if (window.markerControl && typeof window.markerControl.clearLayers === 'function') window.markerControl.clearLayers();
        if (window.phase1Group) window.phase1Group.clearLayers();
        if (window.areaSpotLayer) window.areaSpotLayer.clearLayers();
        window._areaSpotMarkerMap = null;
        window._areaSpotLayerPref = null;
        window._areaSpotBuildGen = (window._areaSpotBuildGen || 0) + 1;
        if (window.prefSpotLayer) {
            window.map.removeLayer(window.prefSpotLayer);
            window.prefSpotLayer = null;
        }
        
        const alertBar = document.getElementById("alert-bar");
        if (alertBar) alertBar.textContent = "";

        // ★ ドットをRegion表示に戻す（currentPref が null なので全県・通常表示になる）
        if (typeof showPrefSpots === 'function') showPrefSpots();

        // ★ setTimeout(10/300ms) をやめ、region_management の完了を待って後始末する
        (async () => {
            try {
                if (typeof window.ensureRegionLoader === 'function') await window.ensureRegionLoader();
                await new Promise(resolve => requestAnimationFrame(() => resolve()));
                if (typeof region_management === 'function') await region_management();
            } catch (err) {
                console.error('region_management エラー:', err);
            } finally {
                if (typeof clearMapAlert === 'function') clearMapAlert();
                unlockBackNavigationWhenReady({
                    gen: navGen,
                    showButton: false,
                    promises: [waitTileLayerReady(window.gsiLayer, 1000)],
                    maxWaitMs: 1500
                });
            }
        })();

        return;
    }

    // --- 以降は ① スポット詳細 → Phase2 ... と続きます ---

    // ① スポット詳細 → Phase2 (エリアOSM) へ戻る（現在座標から直接ズーム13へ引く）
    if (window.currentSpotId != null) {
        lockAndHideUI(); // ★ ガード開始

        const currentCenter = window.map ? window.map.getCenter() : null;
        if (!currentCenter) {
            window.goBackGuard = false;
            return;
        }
        const restoreCoords = {
            lat: Number(currentCenter.lat),
            lng: Number(currentCenter.lng)
        };

        if (typeof stopZoomGuard === 'function') stopZoomGuard();
        window.map.dragging.enable();
        window.map.scrollWheelZoom.enable();
        window.map.doubleClickZoom.enable();
        window.map.touchZoom.enable();

        window.map.setMinZoom(0);
        window.map.setMaxZoom(18);

        window.map.setMaxBounds(null);
        window.map.options.maxBoundsViscosity = 0;

        if (window.phase2Group) window.phase2Group.clearLayers();

        if (typeof clearSpotUI === 'function') clearSpotUI();
        if (typeof hideRoadLayers === 'function') hideRoadLayers();

        // currentAreaId が未設定の場合のみ、現在座標の最寄りスポットからエリアIDを補完する
        if (!window.currentAreaId && Array.isArray(window.spotData) && window.spotData.length > 0) {
            let nearest = null;
            let minDist = Infinity;
            for (const s of window.spotData) {
                const sLat = Number(s.lat);
                const sLng = Number(s.lng);
                if (!Number.isFinite(sLat) || !Number.isFinite(sLng)) continue;
                const d = (sLat - restoreCoords.lat) ** 2 + (sLng - restoreCoords.lng) ** 2;
                if (d < minDist) {
                    minDist = d;
                    nearest = s;
                }
            }
            if (nearest && nearest.areaId) {
                window.currentAreaId = nearest.areaId;
            }
        }

        if (window.prefData) setIdealQuery('pref', window.prefData.notes);
        const parentArea = (window.areaData || []).find(
            a => window.currentAreaId && String(a.areaId + '_' + a.individualId) === window.currentAreaId
        );
        if (parentArea) setIdealQuery('area', parentArea.name);
        setIdealQuery('spot', null);
        window.currentSpotId = null;
        if (typeof syncGuideSections === 'function') syncGuideSections();

        (async () => {
            if (typeof selectSpot !== 'function' && typeof window.ensureAreaLoader === 'function') {
                await window.ensureAreaLoader();
            }
            if (window.prefShopUrl && window.markerControl && typeof window.markerControl.preloadShop01 === 'function') {
                window.markerControl.preloadShop01(window.prefShopUrl);
            }
            if (typeof showSpotsForArea === 'function') showSpotsForArea(window.currentAreaId);
            window._selectSpotCompleted = false;
            window._isRestoringSpot = true;
            if (typeof selectSpot === 'function') {
                selectSpot(restoreCoords); // ★ 現在座標を直接渡してPhase2へ復帰
            } else {
                window._selectSpotCompleted = true;
            }
            // URL直打ちスポット画面から戻った場合も含め、showPrefSpots() 経由で全県ドット生成へ一本化する
            if (typeof showPrefSpots === 'function') {
                showPrefSpots();
            }
            // SPOT画面で等深線読み込み開始前に戻された場合も、遷移を邪魔せず裏で自動開始（読み込み中ならキャンセルせず継続）
            if (window._depthDeferredForSpot && typeof window.startDeferredDepthMap === 'function') {
                setTimeout(() => {
                    window.startDeferredDepthMap();
                }, 400);
            }

            const checkCompletion = setInterval(() => {
                if (window._selectSpotCompleted) {
                    clearInterval(checkCompletion);
                    window._selectSpotCompleted = false;

                    if (!window.phase2Initialized && typeof enablePhase2 === 'function') {
                        enablePhase2(window.map);
                    }
                    if (typeof phase1menu === 'function') phase1menu(window.currentAreaId);
                    // ★ Phase2では道路は非表示のまま、未ロードなら裏でバックグラウンド取得・生成を開始する
                    if (typeof hideRoadLayers === 'function') hideRoadLayers();
                    if (typeof window.preloadRoadLayers === 'function') window.preloadRoadLayers();
                    if (typeof selectSpot !== 'function') {
                        showBackBtnOnly();
                        window.goBackGuard = false;
                    }
                }
            }, 50);
        })();
        
        return;
    }

    // ② Phase2 (ズーム13 OSM) → Phase1 (ズーム13.5付近 エリアort) へ戻る
    if (window.currentSpotId == null && window.currentAreaId != null && z >= 12.5 && z <= 13.5) {
        lockAndHideUI(); // ★ ガード開始
        const navGen = (window._navUnlockGen = (window._navUnlockGen || 0) + 1);

        // 進行中の古いタイルフェードタイマー（selectSpot / zoomToSpot）を無効化
        const fadeGen = (window._tileFadeGen = (window._tileFadeGen || 0) + 1);

        window._isRestoringSpot = false;
        if (typeof disablePhase2 === 'function') disablePhase2(window.map, { keepMenu: true });
        if (typeof clearSub2Weather === 'function') clearSub2Weather();
        
        const nsEl = document.getElementById("nearest-spot");
        if (nsEl) nsEl.textContent = "";
        
        window.map.eachLayer(layer => {
            if (layer === window.gsiLayer) return;
            if (layer instanceof L.TileLayer) {
                const url = layer._url || '';
                if (url.includes('seamlessphoto')) window.map.removeLayer(layer);
            }
        });

        window.map.stop();
        window.map.setMinZoom(0);
        window.map.setMaxZoom(18);

        window.map.setMaxBounds(null);
        window.map.options.maxBoundsViscosity = 0;

        if (window.phase2Group) window.phase2Group.clearLayers();

        // 既に同じ ort URL がセットされている場合は setUrl() による全タイル破棄・再読込を避ける
        let needsUrlReload = false;
        if (!window.gsiLayer) {
            needsUrlReload = true;
            window.gsiLayer = L.tileLayer(window.gsiLayers.ort, { opacity: 0, zIndex: 100 }).addTo(window.map);
        } else {
            window.gsiLayer.options.updateWhenIdle = false;
            if (window.gsiLayer._url !== window.gsiLayers.ort) {
                needsUrlReload = true;
                window.gsiLayer.setUrl(window.gsiLayers.ort);
            }
            if (!window.map.hasLayer(window.gsiLayer)) {
                window.gsiLayer.addTo(window.map);
            }
        }

        // gsiLayer を osmLayer の直下に配置してからクロスフェード（2秒維持）を開始する
        window.gsiLayer.setZIndex(100);

        let resolveFadeDone;
        const fadeDonePromise = new Promise(resolve => { resolveFadeDone = resolve; });

        const doReturnFade = () => {
            if (window._tileFadeGen !== fadeGen) {
                resolveFadeDone();
                return;
            }
            const gsiContainer = window.gsiLayer ? window.gsiLayer.getContainer() : null;
            if (gsiContainer) {
                gsiContainer.style.transition = 'opacity 2s ease';
                window.gsiLayer.setZIndex(100);
                window.gsiLayer.setOpacity(1);
            }
            if (window.osmLayer) {
                const osmContainer = window.osmLayer.getContainer();
                if (osmContainer) {
                    osmContainer.style.transition = 'opacity 2s ease';
                }
                window.osmLayer.setOpacity(0);
                setTimeout(() => {
                    if (window._tileFadeGen === fadeGen && window.osmLayer) {
                        window.osmLayer.setZIndex(1);
                    }
                    resolveFadeDone();
                }, 2000);
            } else {
                resolveFadeDone();
            }
        };

        if (needsUrlReload && window.gsiLayer.isLoading && window.gsiLayer.isLoading()) {
            let isLoaded = false;
            const triggerOnce = () => {
                if (isLoaded) return;
                isLoaded = true;
                doReturnFade();
            };
            window.gsiLayer.once('load', triggerOnce);
            setTimeout(triggerOnce, 1000);
        } else {
            requestAnimationFrame(doReturnFade);
        }

        const targetAreaObj = area || (Array.isArray(window.areaData)
            ? window.areaData.find(a => String(a.areaId + '_' + a.individualId) === String(window.currentAreaId))
            : null) || (window.map && typeof window.resolveAreaFromLatLng === 'function'
            ? window.resolveAreaFromLatLng(window.map.getCenter())
            : null);

        if (targetAreaObj && typeof selectArea === 'function') {
            // Phase2→Area(Phase1)の復帰はエリア固定座標へ戻す（fromPhase2Return: true・latLng指定なし）
            selectArea(targetAreaObj, { fromPhase2Return: true, extraPromises: [fadeDonePromise], navGen });
        } else {
            unlockBackNavigationWhenReady({
                gen: navGen,
                showButton: true,
                promises: [fadeDonePromise, waitTileLayerReady(window.gsiLayer, 1000)],
                maxWaitMs: 2800
            });
        }
        return;
    }

    // =====================================================
    // ③ Area -> Pref（県画面に戻る）
    //    描画・他県データ確認・マーカー表示は pref_management に任せる
    // =====================================================
    lockAndHideUI();
    const navGen = (window._navUnlockGen = (window._navUnlockGen || 0) + 1);
    // ★ 遷移中にエリアフリータップ・エリアスワイプが入らないよう、先に無効化する
    if (typeof window.disableAreaFreeZoomClick === 'function') window.disableAreaFreeZoomClick();
    if (typeof disableAreaSwipe === 'function') disableAreaSwipe();

    window._tileFadeGen = (window._tileFadeGen || 0) + 1;
    window._isRestoringSpot = false;
    if (typeof disablePhase2 === 'function') disablePhase2(window.map);
    if (typeof clearSub2Weather === 'function') clearSub2Weather();
    const nsElPref = document.getElementById("nearest-spot");
    if (nsElPref) nsElPref.textContent = "";

    // pref_management() 内のバックグラウンド完了判定と整合するよう、先にエリア・スポットIDをクリアする
    window.currentAreaId = null;
    window.currentSpotId = null;

    if (window.osmLayer) {
        window.map.removeLayer(window.osmLayer);
        window.osmLayer = null;
    }

    if (window.phase1Group) window.phase1Group.clearLayers();
    if (window.phase2Group) window.phase2Group.clearLayers();
    if (window.areaSpotLayer) window.areaSpotLayer.clearLayers();
        window._areaSpotMarkerMap = null;
        window._areaSpotLayerPref = null;
        window._areaSpotBuildGen = (window._areaSpotBuildGen || 0) + 1;
    window._areaSpotLayerPref = null;
    window._shop01Pref = null;
    window._shop02Pref = null;

    if (!window.gsiLayer) {
        window.gsiLayer = L.tileLayer(window.gsiLayers.ort).addTo(window.map);
    } else {
        if (window.gsiLayer._url !== window.gsiLayers.ort) {
            window.gsiLayer.setUrl(window.gsiLayers.ort);
        }
        if (!window.map.hasLayer(window.gsiLayer)) {
            window.gsiLayer.addTo(window.map);
        }
        window.gsiLayer.setZIndex(100);
        window.gsiLayer.setOpacity(1);
    }

    window.map.stop();
    window.map.setMaxBounds(null);
    window.map.options.maxBoundsViscosity = 0;

    let isPrefReturned = false;
    const completePrefReturn = () => {
        if (isPrefReturned) return;
        isPrefReturned = true;

        window.map.invalidateSize(false);
        
        if (window.prefData) setIdealQuery('pref', window.prefData.notes);
        setIdealQuery('area', null);
        setIdealQuery('spot', null);

        window.currentAreaId = null;
        window.currentSpotId = null;

        if (typeof initAreaUI === 'function') initAreaUI();
        if (typeof renderPrefWeather === 'function') renderPrefWeather();
        if (typeof resetAreaGuide === 'function') resetAreaGuide();
        if (typeof syncGuideSections === 'function') syncGuideSections();
        if (typeof renderSpotRanking === 'function') renderSpotRanking();
        if (typeof renderCrowdImage === 'function') renderCrowdImage();

        // エリアスワイプをOFFにし、県スワイプをONにする
        if (typeof disableAreaSwipe === 'function') disableAreaSwipe();
        if (typeof enablePrefSwipe === 'function') enablePrefSwipe();

        // 県タイル読み込み＋全県ドット準備（_prefMarkersReadyPromise）完了後に戻る操作を解禁
        const waitTasks = [waitTileLayerReady(window.gsiLayer, 1000)];
        if (window._prefMarkersReadyPromise && typeof window._prefMarkersReadyPromise.then === 'function') {
            waitTasks.push(window._prefMarkersReadyPromise);
        }
        unlockBackNavigationWhenReady({
            gen: navGen,
            showButton: true,
            promises: waitTasks,
            maxWaitMs: 2200
        });
    };

    (async () => {
        try {
            if (typeof pref_management !== 'function' && typeof window.ensurePrefLoader === 'function') {
                await window.ensurePrefLoader();
            }
            let drawn = false;
            try {
                if (typeof pref_management === 'function') {
                    drawn = await pref_management(window.currentPref);
                }
            } catch (err) {
                console.error('pref_management エラー（従来の描画で続行）:', err);
            }

            // pref_management が使えなかった場合のみ、従来どおりここで描画する
            if (!drawn) {
                drawLocation(window.prefData.name, window.prefData.lat, window.prefData.lng, window.prefData.zoom);

                const centerPref = window.map.getCenter();
                const isSamePref = Math.abs(centerPref.lat - window.prefData.lat) < 0.0001 &&
                                   Math.abs(centerPref.lng - window.prefData.lng) < 0.0001 &&
                                   window.map.getZoom() === window.prefData.zoom;
                if (!isSamePref) {
                    await new Promise(resolve => {
                        const timer = setTimeout(resolve, 1500); // moveend が来ない場合の保険
                        window.map.once('moveend', () => { clearTimeout(timer); resolve(); });
                    });
                }
            }

            completePrefReturn();
        } catch (err) {
            console.error('エリア→県の復帰エラー:', err);
            unlockBackNavigationWhenReady({ gen: navGen, showButton: true, maxWaitMs: 300 });
        }
    })();
}

window.goBack = goBack;

// ==========================================
// ★ WRS（クローラー）が動的JS（spotLoader.js等）を間引いた場合の安全フォールバック登録関数
//   （regionLoader.js本体は全画面必須ロード済みのため、spotLoader.js側の未定義分のみ補完する）
// ==========================================
function registerWrsFallbacks() {
if (typeof window.renderAccessInfo !== 'function') {
    window.renderAccessInfo = function(spot) {
        const container = document.getElementById('accessInfoBox');
        if (!container || !spot || !spot.lat || !spot.lng) return;
        const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
        const dictEntry = typeof window.getSpotDictionaryEntry === 'function' ? window.getSpotDictionaryEntry(spot) : null;
        const accessTexts = typeof window.calcAccessInfo === 'function' ? window.calcAccessInfo(spot.lat, spot.lng) : [];
        const waterName = dictEntry && dictEntry.waterName ? String(dictEntry.waterName).trim() : '';
        const regionalName = dictEntry && dictEntry.regionalName ? String(dictEntry.regionalName).trim() : '';
        const waterRegionalText = [waterName, regionalName].filter(Boolean).join(' ');
        let altText = '';
        if (dictEntry && dictEntry.alternateName) {
            altText = Array.isArray(dictEntry.alternateName)
                ? dictEntry.alternateName.map(a => String(a).trim()).filter(Boolean).join('・')
                : String(dictEntry.alternateName).trim();
        }
        const coopText = dictEntry && dictEntry.fishingCooperative ? String(dictEntry.fishingCooperative).trim() : '';
        const descText = dictEntry && dictEntry.description ? String(dictEntry.description).trim() : '';

        const spotTags = typeof getSpotTagsList === 'function' ? getSpotTagsList(spot) : [];
        const altInTitleHtml = altText ? ` <span class="spot-title-alt">${esc(altText)}</span>` : '';
        let html = '<div class="spot-header-wrap">';
        if (waterRegionalText) html += `<div class="spot-water-regional">${esc(waterRegionalText)}</div>`;
        html += `<h1 class="spot-main-title"><span class="spot-main-name">${esc(spot.name)}</span>${altInTitleHtml}</h1>`;
        if (spotTags.length > 0) {
            html += `<div class="spot-tags-row" aria-label="釣り場の特徴">${spotTags.map(t => `<span class="spot-tag-chip">${esc(t)}</span>`).join('')}</div>`;
        }
        if (coopText) {
            html += '<div class="spot-sub-meta">';
            html += `<span class="spot-coop-name">${esc(coopText)}</span>`;
            html += '</div>';
        }
        html += '</div>';
        if (descText) {
            const descClass = accessTexts.length > 0 ? 'spot-description has-access-list' : 'spot-description';
            html += `<div class="${descClass}">${esc(descText)}</div>`;
        }
        if (accessTexts.length > 0) {
            html += '<ul class="spot-access-list">';
            accessTexts.forEach(t => { html += `<li>${t}</li>`; });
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
        const siteGuideBox = document.getElementById('siteGuideBox');
        if (siteGuideBox) siteGuideBox.style.display = 'none';
        const areaGuide = document.getElementById('area-guide');
        if (areaGuide) areaGuide.style.display = 'none';
        const areaPickup = document.getElementById('area-pickup-section');
        if (areaPickup) {
            areaPickup.style.display = 'none';
            areaPickup.innerHTML = '';
            areaPickup.dataset.pickupKey = '';
        }
    };
}

if (typeof window.spot_management !== 'function') {
    window.spot_management = async function(prefCode = window.currentPref, areaId = window.currentAreaId, spotId = window.currentSpotId) {
        if (!prefCode || !spotId) return false;
        await window.loadRegionCSV();
        await window.loadPrefectureSpots(prefCode, 'select');
        await window.loadLocationJSON();
        const spotParts = String(spotId).split('_');
        const targetIndivId = spotParts[2] || spotParts[0];
        const spot = (areaId
            ? (window.spotData || []).find(s => String(s.areaId) === String(areaId) && String(s.individualId) === String(targetIndivId))
            : null)
            || (window.spotData || []).find(s => String(s.individualId) === String(targetIndivId));
        if (!spot) return false;
        const finalAreaId = areaId || spot.areaId || '';
        const parentArea = (window.areaData || []).find(a => finalAreaId.endsWith(a.individualId));
        if (window.prefData) setIdealQuery('pref', window.prefData.notes);
        if (parentArea) setIdealQuery('area', parentArea.name);
        setIdealQuery('spot', spot.name);
        window.renderAccessInfo(spot);
        await window.loadPrefDictionaryJson(prefCode).then(dict => {
            if (dict) {
                window.renderAccessInfo(spot);
                if (typeof updateSeoMeta === 'function') updateSeoMeta();
            }
        });
        if (typeof drawLocation === 'function') {
            await drawLocation(spot.name, Number(spot.lat), Number(spot.lng), Number(spot.zoom) || 14);
        }
        return true;
    };
}
}
window.registerWrsFallbacks = registerWrsFallbacks;

// 県名→県コード静的マップ（KANTO_region.csv 通信待ちや一時失敗でTOP画面へ落ちるのを防止）
const PREF_NAME_TO_CODE = {
    '千葉県': 'CHIBA', '千葉': 'CHIBA', 'CHIBA': 'CHIBA',
    '神奈川県': 'KANAGAWA', '神奈川': 'KANAGAWA', 'KANAGAWA': 'KANAGAWA',
    '東京都': 'TOKYO', '東京': 'TOKYO', 'TOKYO': 'TOKYO',
    '茨城県': 'IBARAKI', '茨城': 'IBARAKI', 'IBARAKI': 'IBARAKI',
    '栃木県': 'IBARAKI', '栃木': 'IBARAKI', '茨城県栃木県': 'IBARAKI', 'TOCHIGI': 'IBARAKI',
    '埼玉県': 'SAITAMA', '埼玉': 'SAITAMA', 'SAITAMA': 'SAITAMA',
    '群馬県': 'GUNMA', '群馬': 'GUNMA', 'GUNMA': 'GUNMA'
};

function resolvePrefCodeFast(rawPref) {
    if (!rawPref) return '';
    const trimmed = String(rawPref).trim();
    if (PREF_NAME_TO_CODE[trimmed]) return PREF_NAME_TO_CODE[trimmed];
    const upper = trimmed.toUpperCase();
    if (PREF_NAME_TO_CODE[upper]) return PREF_NAME_TO_CODE[upper];
    for (const [k, code] of Object.entries(PREF_NAME_TO_CODE)) {
        if (trimmed.includes(k) || k.includes(trimmed)) return code;
    }
    return '';
}
window.resolvePrefCodeFast = resolvePrefCodeFast;

// ==========================================
// ★ 4. URLクエリから直接システム変数をセットする関数
// ==========================================
async function applyQueryToStateFromCsv() {
    const params = new URLSearchParams(window.location.search);
    const guideInfo = typeof window.resolveGuideArea === 'function' ? window.resolveGuideArea(params) : null;
    const qPref = params.get('pref') || (guideInfo ? guideInfo.pref : null);
    const qArea = params.get('area') || (guideInfo ? guideInfo.area : null);
    const qSpot = params.get('spot');

    if (!qPref) return;

    const fastPrefCode = (guideInfo && !params.get('pref') && guideInfo.prefCode) || resolvePrefCodeFast(qPref);
    if (fastPrefCode) {
        window.currentPref = fastPrefCode;
        window.prefLocationUrl = `/${window.currentRegion}/${window.currentPref}_location.json`;
    } else if (window.regionUrl) {
        try {
            const csvData = await loadRegionCsvData();

            if (csvData.prefRows) {
                for (const pref of csvData.prefRows) {
                    const csvNote = pref.prefName || '';
                    const csvName = pref.row.name || '';
                    const extractedCode = pref.prefCode;

                    if (
                        csvNote && (
                            csvNote === qPref ||
                            csvNote.includes(qPref) ||
                            qPref.includes(csvNote) ||
                            csvName === qPref ||
                            extractedCode === qPref
                        )
                    ) {
                        window.currentPref = csvName || extractedCode;
                        window.prefLocationUrl = `/${window.currentRegion}/${window.currentPref}_location.json`;
                        break;
                    }
                }
            }
        } catch (err) {
            console.error("Region CSV逆引きエラー:", err);
        }
    }

    let vaultData = [];
    if (window.currentPref) {
        vaultData = await loadPrefectureSpots(window.currentPref, 'select');
    } else {
        vaultData = await loadPrefectureSpots(null, 'all');
        const parentRow = vaultData.find(r =>
            r.individualId === 'parent' &&
            r.notes && (
                r.notes === qPref ||
                r.notes.includes(qPref) ||
                qPref.includes(r.notes) ||
                r.name === qPref
            )
        );
        if (parentRow) {
            window.currentPref = parentRow.name;
            window.prefLocationUrl = `/${window.currentRegion}/${window.currentPref}_location.json`;
        }
    }

    if (!vaultData || vaultData.length === 0) return;

    if (qArea || qSpot) {
        const v2PrefEntry = window.currentPref && window.prefLocationV2 && window.prefLocationV2[window.currentPref];
        if (v2PrefEntry) {
            if (qArea && v2PrefEntry.areaByName && v2PrefEntry.areaByName[qArea]) {
                const aRow = v2PrefEntry.areaByName[qArea];
                window.currentAreaId = aRow._areaKey || (aRow.areaId + "_" + aRow.individualId);
            }
            if (qSpot && v2PrefEntry.spotMap && v2PrefEntry.spotMap[qSpot]) {
                const sRow = v2PrefEntry.spotMap[qSpot];
                window.currentSpotId = sRow.individualId;
                if (!window.currentAreaId && sRow.areaId) {
                    window.currentAreaId = sRow.areaId;
                }
            }
        } else {
            const prefRows = window.currentPref
                ? vaultData.filter(r => r._prefCode === window.currentPref || (r.areaId && String(r.areaId).startsWith(window.currentPref)))
                : vaultData;

            for (const row of prefRows) {
                const rowName = row.name;
                if (qArea && rowName === qArea && row.areaId && row.individualId) {
                    window.currentAreaId = row.areaId + "_" + row.individualId;
                }
                if (qSpot && rowName === qSpot && row.type !== 'pref' && row.type !== 'area') {
                    window.currentSpotId = row.individualId;
                    if (!qArea && row.areaId) {
                        window.currentAreaId = row.areaId;
                    }
                }
            }
        }
    }
}

// ==========================================
// ★ ページ初期ロード時のメインフロー（LCPタイル描画最優先版）
// ==========================================

async function runInitialAppBoot() {
    window._headerDomListenersReady = true;
    const params = new URLSearchParams(window.location.search);
    const guideInfo = typeof window.resolveGuideArea === 'function' ? window.resolveGuideArea(params) : null;
    const hasInitPref = !!(params.get('pref') || guideInfo);
    const hasInitArea = !!(params.get('area') || guideInfo);
    const hasInitSpot = !!params.get('spot');

    // header.js のDOMContentLoaded登録完了直後に、下層ページで不要な共通モーダルDOMを退避（クリック時に自動復元）
    if (hasInitPref || hasInitArea || hasInitSpot) {
        if (typeof window.detachCommonModalDomForSubpage === 'function') {
            window.detachCommonModalDomForSubpage();
        }
        if (hasInitPref && hasInitArea && !hasInitSpot && typeof window.detachRankingDomForArea === 'function') {
            window.detachRankingDomForArea();
        }
    }

    // トップページ(/)ではURLへ?region=関東地方を強制付与しない（クエリ有無どちらでも同じ動作に統一）
    window.currentRegion = getRegionCode();
    window.regionUrl = `/${window.currentRegion}/${window.currentRegion}_region.csv`;

    // 到達画面に応じた必須JSのみ先に動的ロードする
    const initialRouteType = window.detectRouteTypeFromUrl();
    await window.ensureRouteScripts(initialRouteType);

    // クエリ反映前の状態を確認し、ページ初期表示かどうかを確定する。
    window.isInitialMapLoad = (
        !window.currentPref &&
        !window.currentAreaId &&
        !window.currentSpotId &&
        !window.prefData &&
        (!Array.isArray(window.areaData) || window.areaData.length === 0) &&
        (!Array.isArray(window.spotData) || window.spotData.length === 0) &&
        !window.currentHash
    );

    if (hasInitPref || hasInitArea || hasInitSpot) {
        if (typeof loadSitemapArticles === 'function') {
            loadSitemapArticles({ priority: 'high' });
        }
    }

    if (hasInitPref) {
        await applyQueryToStateFromCsv();
    }

    if (typeof routeUpdate === 'function') {
        await routeUpdate();
    }

    // 初期URL復帰が完了したら、以後のユーザー操作ではタイル待機を行わない。
    window.isInitialMapLoad = false;

    // 初期表示完了後、通常ブラウザのみ残りの遷移用JSをバックグラウンド先読みする
    setTimeout(() => {
        if (typeof window.preloadRemainingScripts === 'function') {
            window.preloadRemainingScripts(initialRouteType);
        }
    }, 0);

    // ★ タイル描画完了後、ドット・道路・等深線の次に裏データと記事一覧を順番にバトンリレー実行する
    if (typeof window.runAfterTileLoad === 'function') {
        window.runAfterTileLoad(() => {
            if (!window.currentPref && typeof loadPrefectureSpots === 'function') return loadPrefectureSpots(null, 'all');
        });
        window.runAfterTileLoad(() => {
            if (typeof loadICData === 'function') return loadICData();
        });
        window.runAfterTileLoad(() => {
            if (typeof loadAndRenderCategorizedArticles === 'function') {
                return loadAndRenderCategorizedArticles('article-list-container');
            }
        });
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', runInitialAppBoot);
} else {
    runInitialAppBoot();
}

// ==========================================
// ★ URL直打ち（初期ロード）からの復帰専用：routeUpdate関数
// （PREF画面のロード・描画は prefLoader.js の pref_management に任せる）
// ==========================================
async function routeUpdate() {
    // 旧URLなどに残る region=KANTO を表示名へ正規化する（すでに表示名またはクエリ無しの場合は書き換えない）。
    const regionParam = new URLSearchParams(window.location.search).get('region');
    const regionName = regionParam && Object.keys(REGION_MAP).find(name => REGION_MAP[name] === regionParam && name !== regionParam);
    if (regionName) setIdealQuery('region', regionName);

    const urlParams = new URLSearchParams(window.location.search);
    const routeGuideInfo = typeof window.resolveGuideArea === 'function' ? window.resolveGuideArea(urlParams) : null;
    const qPrefName = urlParams.get('pref') || (routeGuideInfo ? routeGuideInfo.pref : null);
    const qAreaName = urlParams.get('area') || (routeGuideInfo ? routeGuideInfo.area : null);
    const qSpotName = urlParams.get('spot');

    // URLにprefクエリがあるのに未解決のままなら1回だけ再解決し、それでも不可ならTOP画面(region_management)へ誤遷移しない
    if (qPrefName && !window.currentPref) {
        await applyQueryToStateFromCsv();
        if (!window.currentPref) {
            if (typeof updateSeoMeta === 'function') updateSeoMeta();
            return;
        }
    }

    if (!window.currentPref) {
        await window.ensureRouteScripts('region');
        if (typeof region_management === 'function') await region_management();
    } else {
        // ★ URLにspot/areaクエリがあるのに初回fetch失敗等でIDが未確定なら、親階層へ落ちる前に1回だけ再解決する
        if (qSpotName || window.currentSpotId) {
            await window.ensureRouteScripts('spot');
        } else {
            // PREF / AREA画面では最初から regionLoader + prefLoader + areaLoader を必須ロード
            await window.ensureRouteScripts((qAreaName || window.currentAreaId) ? 'area' : 'pref');
        }

        if ((qSpotName && !window.currentSpotId) || (qAreaName && !qSpotName && !window.currentAreaId)) {
            await applyQueryToStateFromCsv();
        }

        // ★ SPOT画面の最優先ロード（対象スポットのデータのみ先行取得 → drawLocation完了 → 後続描画＆所属県の天気・辞書先行取得）
        let spotHandled = false;
        if (window.currentSpotId && typeof spot_management === 'function') {
            try {
                spotHandled = await spot_management(window.currentPref, window.currentAreaId, window.currentSpotId);
            } catch (err) {
                console.error('spot_management エラー（従来フローで続行）:', err);
            }
        }

        // ★ URLにspot/areaクエリがあるのにデータ取得不可で未確定のままなら、県画面への誤遷移（?spot/?area消去）を止める
        if (qSpotName && !window.currentSpotId) {
            if (typeof updateSeoMeta === 'function') updateSeoMeta();
            return;
        }
        if (qAreaName && !qSpotName && !window.currentAreaId) {
            if (typeof updateSeoMeta === 'function') updateSeoMeta();
            return;
        }

        // ★ AREA画面の最優先ロード（pref_management を通さず1発でエリア座標へ drawLocation 直行）
        let areaHandled = false;
        if (!spotHandled && !window.currentSpotId && window.currentAreaId) {
            if (typeof area_management !== 'function' && typeof window.ensureAreaLoader === 'function') {
                await window.ensureAreaLoader();
            }
            if (typeof area_management === 'function') {
                try {
                    areaHandled = await area_management(window.currentPref, window.currentAreaId);
                } catch (err) {
                    console.error('area_management エラー（従来フローで続行）:', err);
                }
            }
        }

        if (!spotHandled && !areaHandled) {
            // PREF画面（またはフォールバック時）は prefLoader + areaLoader を確実に揃える
            await window.ensureRouteScripts('pref');
        }

        let prefDrawn = false;
        if (!spotHandled && !areaHandled && typeof pref_management === 'function') {
            try {
                prefDrawn = await pref_management(window.currentPref);
            } catch (err) {
                console.error('pref_management エラー（従来フローで続行）:', err);
            }
        }

        if (!spotHandled && !areaHandled) {
            const isReady = await checkAndLoadRouteData();
            if (!isReady) return;
        }

        if (spotHandled || areaHandled) {
            // spot_management / area_management で描画・先行ロード開始済み
        } else if (window.currentSpotId) {
            const spotId = String(window.currentSpotId).split("_");
            const safeAreaId = window.currentAreaId || ""; 
            
            if (typeof prepareFishForArea === 'function') await prepareFishForArea(safeAreaId);
            
            const list = window.spotData.filter(s => String(s.areaId) === safeAreaId);
            const targetIndivId = spotId[2] || spotId[0]; 
            const spot = list.find(s => String(s.individualId) === String(targetIndivId));
            
            if (spot) {
                if (window.prefData) setIdealQuery('pref', window.prefData.notes);
                const parentArea = window.areaData.find(a => safeAreaId.endsWith(a.individualId));
                
                if (parentArea) {
                    setIdealQuery('area', parentArea.name);

                    if (typeof drawLocation === 'function') {
                        await drawLocation(window.prefData.name, window.prefData.lat, window.prefData.lng, window.prefData.zoom);
                    }

                    if (window.map) {
                        window.map.options.maxBoundsViscosity = 0;
                        window.map.setMaxBounds(null);
                    }
                    
                    if (typeof prefetchAround === 'function') prefetchAround(parentArea);
                    if (typeof showSpotsForArea === 'function') showSpotsForArea(safeAreaId);
                    if (typeof phase1menu === 'function') phase1menu(safeAreaId);
                    if (window.markerControl && typeof window.markerControl.showShop01 === 'function') {
                        window.markerControl.showShop01(safeAreaId);
                    }
                    
                    if (typeof renderSpotRanking === 'function') renderSpotRanking();
                    if (typeof syncGuideSections === 'function') syncGuideSections();
                }
                
                setIdealQuery('spot', spot.name);
                window._selectSpotCompleted = true;

                if (window.map) {
                    window.map.once('moveend', () => {
                        window.map.invalidateSize(false);
                        if (typeof enableDragForArea === 'function') enableDragForArea();
                        if (typeof enablePhase2 === 'function') enablePhase2(window.map);
                        window.map.getContainer().classList.add('is-spot-mode');

                        if (spot.zoom && spot.zoom !== '') {
                            if (typeof zoomToSpot === 'function') zoomToSpot(spot);
                        } else {
                            if (typeof showFishPopup === 'function') showFishPopup(spot);
                        }
                    });
                }

                if (typeof drawLocation === 'function') {
                    await drawLocation(spot.name, spot.lat, spot.lng, 13);
                }
                
                requestAnimationFrame(() => {
                    const btn = document.getElementById('map-back-btn');
                    // ★ タイル切替ボタン・釣果投稿ボタンは zoomToSpot 内の準備完了（IP+UUID ＆ 代替タイル先読み）後にフェードインさせる
                    if (btn) {
                        btn.style.display = 'block';
                        requestAnimationFrame(() => { 
                            btn.style.opacity = '1'; 
                        });
                    }
                });
            }
        } else if (window.currentAreaId) {
            if (typeof loadRegionCSV === 'function') await loadRegionCSV();
            const safeAreaId = window.currentAreaId || ""; 
            const area = window.areaData.find(a => safeAreaId.endsWith(a.individualId));
            if (!area) return;
            
            if (window.prefData) setIdealQuery('pref', window.prefData.notes);
            setIdealQuery('area', area.name); 
            setIdealQuery('spot', null);      

            // AREA直打ち時は地図描画と並列で逆引き辞書JSONを最優先取得し、SEO一覧・メタ・JSON-LDへ即時反映する
            const areaDictPromise = loadPrefDictionaryJson(window.currentPref);
            const safeZoom = area.zoom || window.prefData.zoom;
            const areaDrawPromise = (typeof drawLocation === 'function')
                ? drawLocation(area.name, area.lat, area.lng, safeZoom)
                : Promise.resolve();
            await Promise.all([areaDrawPromise, areaDictPromise]);
            
            if (typeof syncGuideSections === 'function') syncGuideSections();
            if (typeof updateSeoMeta === 'function') updateSeoMeta();
            if (typeof renderSpotRanking === 'function') renderSpotRanking();
            if (typeof showRoadLayers === 'function') showRoadLayers();

            if (typeof selectArea === 'function') selectArea(area); 
            if (typeof renderCrowdImage === 'function') renderCrowdImage();
            if (typeof showPrefSpots === 'function') showPrefSpots();
            requestAnimationFrame(() => {
                const btn = document.getElementById('map-back-btn');
                if (btn) {
                    btn.style.display = 'block';
                    requestAnimationFrame(() => { btn.style.opacity = '1'; });
                }
            });
        } else if (window.prefData) {
            if (typeof loadRegionCSV === 'function') await loadRegionCSV();
            setIdealQuery('pref', window.prefData.notes); 
            setIdealQuery('area', null);                 
            setIdealQuery('spot', null);                 

            const targetZoom = window.prefData.zoom;
            const isMapJustCreated = !window.map;
            const center = window.map ? window.map.getCenter() : null;
            const isSameLoc = isMapJustCreated || (center && Math.abs(center.lat - window.prefData.lat) < 0.0001 && 
                              Math.abs(center.lng - window.prefData.lng) < 0.0001 && 
                              window.map.getZoom() === targetZoom);

            // ★ pref_management が描画済みの場合は、同一座標への再描画を省く
            if (!prefDrawn && typeof drawLocation === 'function') await drawLocation(window.prefData.name, window.prefData.lat, window.prefData.lng, targetZoom);
            
            const finalizePref = () => {
                if (window.map) window.map.invalidateSize(false);
                
                requestAnimationFrame(() => {
                    requestAnimationFrame(() => {
                        if (!window.isSpotScreen() && typeof showRoadLayers === 'function') showRoadLayers();
                        if (typeof showPrefSpots === 'function') showPrefSpots();
                        if (typeof initAreaUI === 'function') initAreaUI();
                        if (typeof renderPrefWeather === 'function') renderPrefWeather();
                        if (typeof renderCrowdImage === 'function') renderCrowdImage();
                        if (typeof disableAreaSwipe === 'function') disableAreaSwipe();
                        if (typeof enablePrefSwipe === 'function') enablePrefSwipe();
                        if (typeof syncGuideSections === 'function') syncGuideSections();
                        if (typeof renderSpotRanking === 'function') renderSpotRanking();

                        requestAnimationFrame(() => {
                            const btn = document.getElementById('map-back-btn');
                            if (btn) {
                                btn.style.display = 'block';
                                requestAnimationFrame(() => { btn.style.opacity = '1'; });
                            }
                            window.goBackGuard = false; 
                        });
                    });
                });
            };

            if (prefDrawn || isSameLoc) {
                finalizePref();
            } else {
                if (window.map) window.map.once('moveend', finalizePref);
            }
        }
    }

    // ★ 各分岐の共通した最後に一度、SNS釣果＋YouTube＋ブログ直近データを取得し、完了後にソナーマーカーを呼び出す（検索ボット時はスキップ）
    const isBotRoute = typeof window.isSearchBot === 'function' && window.isSearchBot();
    if (!isBotRoute && typeof window.loadSnsCatchData === 'function') {
        const sonarRegion = window.currentRegion || 'KANTO';
        await Promise.all([
            window.loadSnsCatchData(sonarRegion),
            typeof window.loadYoutubeRecentData === 'function'
                ? window.loadYoutubeRecentData(sonarRegion)
                : Promise.resolve([]),
            typeof window.loadBlogRecentData === 'function'
                ? window.loadBlogRecentData(sonarRegion)
                : Promise.resolve([])
        ]);
        if (typeof window.showSnsSonarLayer === 'function') {
            await window.showSnsSonarLayer();
        }
    }
}

// ==========================================
// 3. マーカー・県スワイプ・県跨ぎ遷移から県が選択された時のトリガー
//    options.keepRadar  : true なら雨雲レーダーを再描画しない（県スワイプ用）
//    options.skipCamera : true ならカメラ移動・PREF画面UI展開を行わず県データのみ切り替える（県跨ぎ直行用）
// ==========================================
window.selectPrefecture = async function (csvParam, fallbackPrefName, options = {}) {
    const skipCamera = !!(options && options.skipCamera);
    const navGen = skipCamera ? null : lockBackNavigation({ hideButton: true });

    // ★ REGION画面から裏ロード完了前に高速クリックされた場合でも、PREF必須JSを揃えてから遷移する
    if (typeof window.ensureRouteScripts === 'function') {
        await window.ensureRouteScripts('pref');
    }

    // ★ 追加：県画面に移行する際はRegion用のニアレストクリックを確実に解除する
    if (window.regionNearestClickHandler && window.map) {
        window.map.off('click', window.regionNearestClickHandler);
    }

    let region = window.currentRegion || 'KANTO';
    let prefCode = String(csvParam || '');

    if (prefCode.includes('_location')) {
        prefCode = prefCode.split('_')[0];
    } else if (prefCode.includes('_')) {
        const parts = prefCode.split('_');
        region = parts[0];
        prefCode = parts[1];
    } else if (prefCode.includes('.csv')) {
        const match =
            prefCode.match(/\/([A-Za-z-]+)_/) ||
            prefCode.match(/^([A-Za-z-]+)_/);

        if (match) {
            prefCode = match[1];
        }
    }

    window.currentRegion = region;
    window.currentPref = prefCode;
    window.currentAreaId = null;
    window.currentSpotId = null;

    // 県切り替え開始時に、前の県の取得結果が後から反映されないよう無効化
    window._jmaAlertRequestId = (window._jmaAlertRequestId || 0) + 1;
    window._currentAlertUrl = null;
    if (typeof clearMapAlert === 'function') clearMapAlert();

    window.prefBounds = null;
    window.areaBounds = null;
    window._shop01Pref = null;
    window._shop02Pref = null;

    window.prefLocationUrl = `/${region}/${prefCode}_location.json`;
    window.prefWeatherUrl = `/data/${prefCode}_weather_v2.json`;
    window.prefInlandWeatherUrl = `/data/${prefCode}_InLandwhether.json`;
    window.fishUrl = `/${region}/${prefCode}_fish.json`;
    window.prefShopUrl = `/${region}/${prefCode}_shop.json`;

    let prefName = fallbackPrefName;

    // =====================================================
    // 県データの抽出
    // =====================================================
    if (window.prefLocationV2 && window.prefLocationV2[prefCode] && window.prefLocationV2[prefCode].pref) {
        window.prefData = window.prefLocationV2[prefCode].pref;
        prefName = window.prefData.notes || prefName;
    } else if (window.ALL_REGION_SPOTS && window.ALL_REGION_SPOTS.length > 0) {
        const targetPrefData = window.ALL_REGION_SPOTS.find(
            r => r.name === prefCode && r.individualId === "parent"
        );

        if (targetPrefData) {
            window.prefData = targetPrefData;
            prefName = targetPrefData.notes;
        }
    }

    if (!skipCamera) {
        if (prefName) {
            setIdealQuery('pref', prefName);
        } else {
            setIdealQuery('pref', prefCode);
        }
        setIdealQuery('area', null);
        setIdealQuery('spot', null);
        if (typeof syncGuideSections === 'function') syncGuideSections();
    }

    // ★ skipCamera: true の場合はカメラ移動(drawLocation)やPREF画面UI/URL/ランキング展開を行わず、
    //   対象県データ一式のみ静かにロードして呼び出し元（県跨ぎAREA/Phase2遷移）へ即返却する
    if (skipCamera) {
        window._prefBgGen = (window._prefBgGen || 0) + 1;
        const prevAreaBooting = !!window._isAreaBooting;
        window._isAreaBooting = true;
        try {
            if (typeof loadPrefectureData === 'function') {
                await loadPrefectureData(prefCode);
            } else {
                if (typeof loadPrefectureSpots === 'function') await loadPrefectureSpots(prefCode, 'select');
                if (typeof loadLocationJSON === 'function') await loadLocationJSON();
            }
        } finally {
            window._isAreaBooting = prevAreaBooting;
        }
        if (typeof showPrefSpots === 'function') showPrefSpots();
        return !!window.prefData;
    }

    // ★ 差し替え：drawLocation と他県JSONの並列取得は pref_management に任せる
    //   （内部で既存マップからの移動完了まで待ってから戻る）
    let drawn = false;
    if (typeof pref_management === 'function') {
        try {
            drawn = await pref_management(prefCode);
        } catch (err) {
            console.error('pref_management エラー（従来フローで続行）:', err);
        }
    }

    if (typeof loadPrefectureData === 'function') {
        await loadPrefectureData(prefCode);
    }

    if (window.prefData && window.map) {
        const targetZoom = window.prefData.zoom;

        // pref_management が使えなかった場合のみ、従来どおりここで描画する
        if (!drawn) {
            await loadLocationJSON();

            drawLocation(
                window.prefData.name,
                window.prefData.lat,
                window.prefData.lng,
                targetZoom
            );
        }

        const finalizePref = () => {
            window.map.invalidateSize(false);

            if (
                typeof loadPrefectureData === 'function' &&
                (!window.spotData || window.spotData.length === 0)
            ) {
                loadPrefectureData(prefCode).then(() => {
                    executeUI();
                });
            } else {
                executeUI();
            }

            function executeUI() {
                requestAnimationFrame(() => {
                    requestAnimationFrame(() => {
                        // 👇 追加: 県が選択された時に確実に道路レイヤーを表示
                        if (!window.isSpotScreen() && typeof showRoadLayers === 'function') showRoadLayers();

                        if (typeof showPrefSpots === 'function') showPrefSpots();
                        if (typeof initAreaUI === 'function') initAreaUI();
                        if (typeof renderPrefWeather === 'function') renderPrefWeather();
                        if (!options.keepRadar && typeof renderCrowdImage === 'function') renderCrowdImage();
                        if (typeof disableAreaSwipe === 'function') disableAreaSwipe();
                        if (typeof enablePrefSwipe === 'function') enablePrefSwipe();
                        
                        if (typeof syncGuideSections === 'function') syncGuideSections();

                        // ★ preloadShop01 は loadPrefectureData のキュー側で実行されるため、ここでは呼ばない（二重登録防止）
                        
                        if (typeof renderSpotRanking === 'function') renderSpotRanking();
                        const waitTasks = [waitTileLayerReady(window.gsiLayer, 1000)];
                        if (window._prefMarkersReadyPromise && typeof window._prefMarkersReadyPromise.then === 'function') {
                            waitTasks.push(window._prefMarkersReadyPromise);
                        }
                        unlockBackNavigationWhenReady({
                            gen: navGen,
                            showButton: true,
                            promises: waitTasks,
                            maxWaitMs: 2200
                        });
                    });
                });
            }
        };

        const center = window.map.getCenter();

        const isSameLoc =
            Math.abs(center.lat - window.prefData.lat) < 0.0001 &&
            Math.abs(center.lng - window.prefData.lng) < 0.0001 &&
            window.map.getZoom() === Number(targetZoom);

        if (drawn || isSameLoc) {
            finalizePref();
        } else {
            window.map.once('moveend', finalizePref);
        }
    }
};
  
// =====================================================
// ■ 3. 広域用のグリッド間引き関数
// =====================================================
function filterMergedGridSpots(allSpots, map, gridSize = 5) {
    if (!map || !Array.isArray(allSpots) || allSpots.length === 0) return [];

    const occupiedCells = new Set();
    const result = [];

    for (let i = 0; i < allSpots.length; i++) {
        const spot = allSpots[i];
        if (!spot.lat || !spot.lng) continue;

        const p = map.latLngToLayerPoint([spot.lat, spot.lng]);
        const cellX = Math.floor(p.x / gridSize);
        const cellY = Math.floor(p.y / gridSize);
        const cellKey = `${cellX}_${cellY}`;

        if (!occupiedCells.has(cellKey)) {
            occupiedCells.add(cellKey);
            result.push(spot);
        }
    }

    return result;
}
async function loadPrefectureData(prefCode) {
    window.fishData = null; 
    window.currentPref = prefCode;

    const region = window.currentRegion || 'KANTO';
    window.regionUrl = `/${region}/${region}_region.csv`;
    window.fishUrl = `/${region}/${prefCode}_fish.json`;
    window.prefShopUrl = `/${region}/${prefCode}_shop.json`;

    try {
        // ★ 1. 共通ローダーで選択県だけを取得し、全県データの集約を待たずに進む
        // キャッシュ済みの場合も allspotData への反映を保証するため、毎回共通ローダーを通す。
        await loadPrefectureSpots(prefCode, 'select');

        // 2. 座標データ(prefData/areaData/spotData)だけ即座に展開して返す（タイル描画を止めない！）
        await loadLocationJSON();

        // 県データ一式の展開完了後に、気象庁アラートを更新する
        // 県画面では、アラート取得関数の成否に関係なくJNNラベルを表示する
        var jnnRow = document.getElementById('map-jma-alert');
        if (jnnRow && window.currentPref === prefCode) {
            jnnRow.style.display = 'flex';
        }
        if (window.currentPref === prefCode && window.prefData && typeof getAlertText === 'function') {
            getAlertText(window.prefData);
        }
        
        // ★ 3. 天気JSONとショップJSONは、ベースタイルの描画完了キュー(runAfterTileLoad)で取得する
        // 既存の画面遷移・後続処理を維持し、天気取得部分だけ新JSON関数へ切り替える。
        const loadDeferredPrefExtras = async () => {
            if (typeof AddWeatherV2 === 'function') {
                await AddWeatherV2(prefCode, 'select').catch(() => null);
            } else {
                await Promise.all([
                    typeof AddWeather === 'function' ? AddWeather(prefCode, 'select').catch(() => null) : Promise.resolve(null),
                    typeof AddInLandWeather === 'function' ? AddInLandWeather(prefCode, 'select').catch(() => null) : Promise.resolve(null)
                ]);
            }

            if (window.currentPref === prefCode) {
                if (typeof renderPrefWeather === 'function') renderPrefWeather();
                if (window.currentAreaId && typeof phase1menu === 'function') {
                    phase1menu(window.currentAreaId);
                }
                if (window.phase2Initialized && window.map && typeof showNearestSpotName === 'function') {
                    showNearestSpotName(window.map);
                }
                if (window.currentSpotId && window.spotData) {
                    const activeSpot = (window.currentAreaId
                        ? window.spotData.find(s => String(s.areaId) === String(window.currentAreaId) && String(s.individualId) === String(window.currentSpotId))
                        : null)
                        || window.spotData.find(s => String(s.individualId) === String(window.currentSpotId));
                    if (activeSpot && activeSpot.whether && typeof renderSpotWeatherV2 === 'function') {
                        renderSpotWeatherV2(activeSpot.whether);
                    }
                }
            }

            if (window.markerControl && typeof window.markerControl.preloadShop01 === 'function') {
                await window.markerControl.preloadShop01(window.prefShopUrl);
                if (window.currentSpotId && window.spotData && typeof renderShopSection === 'function') {
                    const activeSpot = (window.currentAreaId
                        ? window.spotData.find(s => String(s.areaId) === String(window.currentAreaId) && String(s.individualId) === String(window.currentSpotId))
                        : null)
                        || window.spotData.find(s => String(s.individualId) === String(window.currentSpotId));
                    if (activeSpot) renderShopSection(activeSpot);
                }
            }
        };
        if (typeof window.runAfterTileLoad === 'function') {
            window.runAfterTileLoad(loadDeferredPrefExtras);
        } else {
            loadDeferredPrefExtras();
        }

        return true; 
    } catch (err) {
        console.error("データ読み込みエラー:", err);
        return false;
    }
}
// ==========================================
// ★ sitemap-articles.xml 共通ローダー＆メモリキャッシュ
//   - 関連記事0秒描画（SPOT/AREA/PREF）と下部全記事一覧でキャッシュ共有し二重通信ゼロ
//   - ARTICLE_DATA の spots / areas / prefs 配列（単一文字列も許容）を正規化保持
// ==========================================
window._sitemapArticlesCache = window._sitemapArticlesCache || null;
window._sitemapArticlesPromise = window._sitemapArticlesPromise || null;

function normalizeArticleMatchList(rawVal) {
    if (!rawVal) return [];
    const arr = Array.isArray(rawVal) ? rawVal : [rawVal];
    const out = [];
    for (let i = 0; i < arr.length; i++) {
        const v = String(arr[i] == null ? '' : arr[i]).trim();
        if (v && !out.includes(v)) out.push(v);
    }
    return out;
}

function normalizeArticleThumbUrl(rawImg) {
    const img = String(rawImg || '').trim();
    if (!img) return '';
    if (/^(https?:)?\/\//i.test(img) || img.startsWith('/') || img.startsWith('../') || img.startsWith('./')) {
        return img;
    }
    return '/' + img;
}

function parseSitemapArticlesXml(xmlText) {
    const articles = [];
    const categoryOrder = [];
    const groupedArticles = {};
    if (!xmlText || typeof xmlText !== 'string') {
        return { articles, categoryOrder, groupedArticles };
    }

    const urlBlocks = xmlText.split('<url>');
    for (let i = 1; i < urlBlocks.length; i++) {
        const block = urlBlocks[i];
        if (!block.includes('ARTICLE_DATA:')) continue;

        const locMatch = block.match(/<loc>([^<]+)<\/loc>/);
        const dataMatch = block.match(/<!--\s*ARTICLE_DATA:\s*(\{[\s\S]*?\})\s*-->/);
        if (!locMatch || !dataMatch) continue;

        try {
            const articleData = JSON.parse(dataMatch[1]);
            articleData.url = locMatch[1].trim();
            articleData._spots = normalizeArticleMatchList(articleData.spots);
            articleData._areas = normalizeArticleMatchList(articleData.areas);
            articleData._prefs = normalizeArticleMatchList(articleData.prefs);

            const cat = articleData.category || 'その他の記事';
            if (!categoryOrder.includes(cat)) {
                categoryOrder.push(cat);
                groupedArticles[cat] = [];
            }
            groupedArticles[cat].push(articleData);
            articles.push(articleData);
        } catch (e) {
            console.error('記事JSONパースエラー:', e);
        }
    }
    return { articles, categoryOrder, groupedArticles };
}

function loadSitemapArticles(options = {}) {
    if (window._sitemapArticlesCache) {
        return Promise.resolve(window._sitemapArticlesCache);
    }
    if (window._sitemapArticlesPromise) {
        return window._sitemapArticlesPromise;
    }

    const priority = (options && options.priority) ? options.priority : 'low';

    const fetchXmlText = async () => {
        // <head> の 0ms ブートストラップで先行取得済みならその結果をそのまま使う
        if (window._sitemapArticlesXmlPromise) {
            const preloaded = await window._sitemapArticlesXmlPromise;
            window._sitemapArticlesXmlPromise = null;
            if (preloaded && preloaded.includes('ARTICLE_DATA:')) {
                return preloaded;
            }
        }
        try {
            const res = await fetch('/sitemap-articles.xml', { priority });
            if (res && res.ok) {
                const txt = await res.text();
                if (txt && txt.includes('ARTICLE_DATA:')) return txt;
            }
        } catch (e) {
            // フォールバックへ
        }
        // 未分離環境向けの後方互換フォールバック
        const legacyRes = await fetch('/sitemap.xml', { priority });
        if (!legacyRes.ok) throw new Error('サイトマップの取得に失敗しました');
        return await legacyRes.text();
    };

    window._sitemapArticlesPromise = fetchXmlText()
        .then(xmlText => {
            const parsed = parseSitemapArticlesXml(xmlText);
            if (parsed.articles.length > 0) {
                window._sitemapArticlesCache = parsed;
            }
            return parsed;
        })
        .catch(err => {
            window._sitemapArticlesPromise = null;
            throw err;
        });

    return window._sitemapArticlesPromise;
}
window.loadSitemapArticles = loadSitemapArticles;

/**
 * sitemap-articles.xmlから記事データを抽出し、カテゴリ別に描画する
 * （スクロール・タッチ連動で初期ロードの画像渋滞ゼロ＋関連記事キャッシュ共有版）
 */
function loadAndRenderCategorizedArticles(targetDomId) {
    const targetDom = document.getElementById(targetDomId);
    if (!targetDom) return;

    targetDom.innerHTML = '<div style="text-align:center; padding:20px; color:#666;">記事を読み込み中...</div>';

    let isLoaded = false;

    const executeLoad = async () => {
        if (isLoaded) return;
        isLoaded = true;

        window.removeEventListener('scroll', executeLoad);
        window.removeEventListener('touchstart', executeLoad);
        window.removeEventListener('mousemove', executeLoad);

        try {
            const { categoryOrder, groupedArticles } = await loadSitemapArticles({ priority: 'low' });
            const esc = typeof escapeSeoHtml === 'function' ? escapeSeoHtml : (s => String(s || ''));
            let html = '';

            categoryOrder.forEach(categoryName => {
                const articles = groupedArticles[categoryName];
                if (!articles || articles.length === 0) return;

                html += `<h2 class="category-heading">${esc(categoryName)}</h2>`;

                const compactItems = articles.filter(a => String(a.style || '').trim().toLowerCase() === "compact");
                const textItems = articles.filter(a => String(a.style || '').trim().toLowerCase() === "text");
                const listItems = articles.filter(a => {
                    const s = String(a.style || '').trim().toLowerCase();
                    return s !== "compact" && s !== "text";
                });

                if (compactItems.length > 0) {
                    html += `<div class="article-list">`;
                    compactItems.forEach(item => {
                        const imgSrc = normalizeArticleThumbUrl(item.image);
                        html += `
                        <a href="${esc(item.url)}" class="article-card">
                            <img src="${esc(imgSrc)}" alt="${esc(item.title)}" width="320" height="240" loading="lazy" decoding="async" fetchpriority="low">
                            <h3>${esc(item.title)}</h3>
                        </a>`;
                    });
                    html += `</div>`;
                }

                if (listItems.length > 0) {
                    html += `<div class="menu-list">`;
                    listItems.forEach(item => {
                        const imgSrc = normalizeArticleThumbUrl(item.image);
                        html += `
                        <a href="${esc(item.url)}" class="menu-card">
                            <div class="menu-thumb">
                                <img src="${esc(imgSrc)}" alt="${esc(item.title)}" width="60" height="60" loading="lazy" decoding="async" fetchpriority="low">
                            </div>
                            <div class="menu-text">
                                <h3>${esc(item.title)}</h3>
                            </div>
                        </a>`;
                    });
                    html += `</div>`;
                }

                if (textItems.length > 0) {
                    html += `<div class="text-article-list"><div class="text-article-card">`;
                    textItems.forEach(item => {
                        html += `
                        <a href="${esc(item.url)}" class="text-article-item">
                            <h3 class="text-article-title">${esc(item.title)}</h3>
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

    // ★ IntersectionObserver で記事枠が画面に近づいた瞬間（400px手前）に自動で読み込む（初期表示のLCP乗っ取りを完全防止）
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
}







// startZoomGuard / isZoomGuardFailed / stopZoomGuard は /js/spotLoader.js へ移動済み


// =======================
// STATE
// =======================
let pinchStartDistance = 0;
let pinchTriggered = false;

// =======================
// DISTANCE
// =======================
function getDistance(touches) {
    const dx = touches[0].clientX - touches[1].clientX;
    const dy = touches[0].clientY - touches[1].clientY;
    return Math.sqrt(dx * dx + dy * dy);
}

// =======================
// TOUCH START
// =======================
document.addEventListener('touchstart', (e) => {

    if (e.touches.length !== 2) return;

    // 状態だけ記録（Leafletには触らない）
    pinchStartDistance = getDistance(e.touches);
    pinchTriggered = false;

}, { passive: true });

// =======================
// TOUCH MOVE
// =======================
document.addEventListener('touchmove', (e) => {

    if (e.touches.length !== 2) return;

    const currentDistance = getDistance(e.touches);

    const isPinchIn = currentDistance < pinchStartDistance - 20;

    if (!pinchTriggered && isPinchIn) {

        pinchTriggered = true;

        if (typeof isZoomGuardFailed === 'function' && isZoomGuardFailed()) return;

        //const isPrefView = !window.currentAreaId && !window.currentSpotId;
        //if (isPrefView) return;

        if (typeof goBack === 'function') goBack(window.currentHash);
    }

}, { passive: true });

// =======================
// RESET
// =======================
document.addEventListener('touchend', (e) => {

    if (e.touches.length > 0) return;

    pinchStartDistance = 0;
    pinchTriggered = false;

});



function renderCrowdImage() {

    // ==================================================
    // マップ生成前に呼ばれた場合
    // ==================================================
    if (!window.map) {
        if (!window._crowdRenderRetry) {
            window._crowdRenderRetry = setInterval(() => {
                if (window.map) {
                    clearInterval(window._crowdRenderRetry);
                    window._crowdRenderRetry = null;
                    renderCrowdImage();
                }
            }, 100);
        }
        return;
    }

    // ==================================================
    // 初回だけON
    // ==================================================
    if (typeof window.radarEnabled === 'undefined') {
        window.radarEnabled = true;
    }

    // ==================================================
    // トグルボタン
    // ==================================================
    const btn = document.getElementById('radarToggleBtn');

    if (btn && !btn.dataset.listenerAdded) {
        btn.dataset.listenerAdded = "true";
        btn.addEventListener('click', function() {
            window.radarEnabled = !window.radarEnabled;
            renderCrowdImage();
        });
    }

    // ==================================================
    // OFF時
    // ==================================================
    if (!window.radarEnabled) {
        removeCrowdImage();

        const header = document.querySelector('.menu-header-row');
        const cloudsUI = document.getElementById('cloudsUI');
        const headerText = document.querySelector('.header-text');

        if (header) {
            header.style.display = '';
        }

        if (cloudsUI) {
            cloudsUI.textContent = '';
        }

        if (headerText) {
            if (window.todayTide) {
                headerText.textContent = formatDate(window.todayTide.date) + " " + window.todayTide.tide;
            } else {
                headerText.textContent = "";
            }
        }

        if (btn) {
            btn.style.display = '';
            btn.textContent = '雨雲';
            btn.classList.add('is-off');
            btn.classList.remove('active');
        }
        return;
    }

    // ==================================================
    // ON表示
    // ==================================================
    if (btn) {
        btn.style.display = '';
        btn.textContent = '雨雲';
        btn.classList.remove('is-off');
        btn.classList.add('active');
    }

    // ★ここが重要：以前のレイヤーとタイマーを破棄し、世代を更新する
    removeCrowdImage();
    const myGeneration = window.crowdRenderGeneration;

    // ==================================================
    // Pane準備
    // ==================================================
    if (!window.map.getPane('rainPane')) {
        window.map.createPane('rainPane');
        const pane = window.map.getPane('rainPane');
        pane.style.zIndex = 9999;
        pane.style.pointerEvents = 'none';
    }

    // ==================================================
    // 時刻計算
    // ==================================================
    const now = new Date();
    const nowJST = new Date(
        now.toLocaleString("en-US", { timeZone: "Asia/Tokyo" })
    );

    const hour = nowJST.getHours();
    const slots = [0, 3, 6, 9, 12, 15, 18, 21];

    // ==================================================
    // スライド用データ (KANTO固定)
    // ==================================================
    const images = [];
    let baseIndex = slots.findIndex(h => h > hour);
    let dayOffset = 0;

    if (baseIndex === -1) {
        baseIndex = 0;
        dayOffset = 1;
    }

    for (let i = 0; i < 4; i++) {
        const rawIndex = baseIndex + i;
        const idx = rawIndex % slots.length;
        const extraDay = Math.floor(rawIndex / slots.length);

        const tmpDate = new Date(nowJST);
        tmpDate.setDate(tmpDate.getDate() + dayOffset + extraDay);

        const y = tmpDate.getFullYear();
        const m = String(tmpDate.getMonth() + 1).padStart(2, "0");
        const d = String(tmpDate.getDate()).padStart(2, "0");
        const hh = String(slots[idx]).padStart(2, "0");

        images.push({
            url: `js/crowdsimg/KANTO_${y}-${m}-${d}_${hh}.png`,
            displayHour: slots[idx] + ((dayOffset + extraDay) * 24)
        });
    }

    // ==================================================
    // header UI
    // ==================================================
    const header = document.querySelector('.menu-header-row');
    const cloudsUI = document.getElementById('cloudsUI');
    const headerText = document.querySelector('.header-text');

    if (!header || !cloudsUI || !headerText) {
        return;
    }

    header.style.display = '';

    // ==================================================
    // Phase2では雨雲UIを出さない
    // ==================================================
    if (window.phase2Initialized) {
        cloudsUI.textContent = '';
        if (window.todayTide) {
            headerText.textContent = formatDate(window.todayTide.date) + " " + window.todayTide.tide;
        } else {
            headerText.textContent = "";
        }
        return;
    }

    // ==================================================
    // 初期UI
    // ==================================================
    let currentIndex = 0;
    // ロード中は準備中のような表示にしておくのもありですが、一旦時間を表示しておきます
    cloudsUI.textContent = `雨雲レーダー ${images[0].displayHour}時`;

    if (window.todayTide) {
        headerText.textContent = formatDate(window.todayTide.date) + " " + window.todayTide.tide;
    } else {
        headerText.textContent = "";
    }

    // ==================================================
    // 座標・ズーム固定
    // ==================================================
    const best = {
        lat: 37.25,
        lng: 138.3,
        baseZoom: 7
    };

    function calcBounds() {
        const z = window.map.getZoom();
        const scale = Math.pow(2, z - best.baseZoom);
        const size = 512 * scale;

        const topLeft = window.map.project([best.lat, best.lng], z);
        const bottomRight = topLeft.add([size, size]);

        return L.latLngBounds(
            window.map.unproject(topLeft, z),
            window.map.unproject(bottomRight, z)
        );
    }

    const MAX_OPACITY = 0.6;
    window.crowdLayers = [];
    let loadedCount = 0;

    // ==================================================
    // ★ 4枚のレイヤーを「完全に透明」で事前配置＆ロード待機
    // ==================================================
    images.forEach((img, index) => {
        const layer = L.imageOverlay(
            img.url,
            calcBounds(),
            {
                pane: 'rainPane',
                opacity: 0 // 全て透明でセット
            }
        );

        // CSSトランジションを付与してフワッとした切り替えを有効化
        layer.on('add', () => {
            const el = layer.getElement();
            if (el) el.style.transition = 'opacity 1.2s ease-in-out';
        });

        // ロード完了監視
        layer.on('load', () => {
            loadedCount++;
                // 4枚すべて読み込み終わったら自動発火
            if (loadedCount === images.length && myGeneration === window.crowdRenderGeneration) {
                startCrowdSlideshow();
            }
        });

        // 読み込みエラー時も止まらないようにする
        layer.on('error', () => {
            loadedCount++;
                if (loadedCount === images.length && myGeneration === window.crowdRenderGeneration) {
                startCrowdSlideshow();
            }
        });

        layer.addTo(window.map);
        window.crowdLayers.push(layer);
    });


    // 互換性のため
    window.crowdLayer = window.crowdLayers[0];

    // ==================================================
    // Zoom変更
    // ==================================================
    window.crowdZoomHandler = function() {
        if (myGeneration !== window.crowdRenderGeneration) return;
        window.crowdLayers.forEach(layer => {
            if (layer) layer.setBounds(calcBounds());
        });
    };
    window.map.on("zoomend", window.crowdZoomHandler);

    // ==================================================
    // ★ 準備完了で発火するスライドショー処理
    // ==================================================
    function startCrowdSlideshow() {
        if (myGeneration !== window.crowdRenderGeneration || !window.radarEnabled) {
                return;
        }

        // 1. 最初の一枚目をフワッとフェードイン
        window.crowdLayers[0].setOpacity(MAX_OPACITY);

        // 2. スライドショー開始 (DOMの生成・破棄は一切行わない)
        window.crowdSlideTimer = setInterval(() => {
            if (myGeneration !== window.crowdRenderGeneration || !window.radarEnabled) {
                clearInterval(window.crowdSlideTimer);
                return;
            }

            const oldIndex = currentIndex;
            currentIndex = (currentIndex + 1) % images.length;
            
            cloudsUI.textContent = `雨雲レーダー ${images[currentIndex].displayHour}時`;

            const oldLayer = window.crowdLayers[oldIndex];
            const newLayer = window.crowdLayers[currentIndex];

            // CSSトランジションに任せて opacity を切り替えるだけ
            if (newLayer) newLayer.setOpacity(MAX_OPACITY);
            if (oldLayer) oldLayer.setOpacity(0);

            window.crowdLayer = newLayer;

        }, 2500);
    }
}


function removeCrowdImage() {
    // 描画世代を無効化
    window.crowdRenderGeneration = (window.crowdRenderGeneration || 0) + 1;

    // スライド停止
    if (window.crowdSlideTimer) {
        clearInterval(window.crowdSlideTimer);
        window.crowdSlideTimer = null;
    }

    // フェード処理管理庫のクリア（念のため残す）
    if (window.crowdFadeTimers) {
        window.crowdFadeTimers.forEach(timer => clearInterval(timer));
        window.crowdFadeTimers.clear();
    }

    // Zoomイベント解除
    if (window.map && window.crowdZoomHandler) {
        window.map.off("zoomend", window.crowdZoomHandler);
    }
    window.crowdZoomHandler = null;

    // ==================================================
    // ★ 4枚保持しているレイヤーを一括削除
    // ==================================================
    if (window.map) {
        const layersToRemove = [];

        // 保持している配列から回収
        if (window.crowdLayers && window.crowdLayers.length > 0) {
            window.crowdLayers.forEach(layer => {
                if (layer) layersToRemove.push(layer);
            });
        }
        
        if (window.crowdLayer && !layersToRemove.includes(window.crowdLayer)) {
            layersToRemove.push(window.crowdLayer);
        }

        // rainPane内に残っている ImageOverlay も全回収（無限増殖対策）
        window.map.eachLayer(layer => {
            if (layer instanceof L.ImageOverlay && layer.options && layer.options.pane === 'rainPane') {
                if (!layersToRemove.includes(layer)) {
                    layersToRemove.push(layer);
                }
            }
        });

        // 一括削除
        layersToRemove.forEach(layer => {
            if (window.map.hasLayer(layer)) {
                window.map.removeLayer(layer);
            }
        });
    }

    window.crowdLayer = null;
    window.crowdLayers = [];

    // ==================================================
    // header制御
    // ==================================================
    const header = document.querySelector('.menu-header-row');
    if (!header) return;

    const cloudsUI = document.getElementById('cloudsUI');
    const headerText = document.querySelector('.header-text');

    if (window.phase2Initialized) {
        if (cloudsUI) cloudsUI.textContent = '';
    } else {
        if (cloudsUI) cloudsUI.textContent = '';
        if (headerText) headerText.textContent = '';
    }

    const leftEmpty = !cloudsUI || cloudsUI.textContent === '';
    const rightEmpty = !headerText || headerText.textContent === '';

    if (leftEmpty && rightEmpty) {
        header.style.display = 'none';
    } else {
        header.style.display = '';
    }
}

// ================================
// ■ 地域選択用マーカーを「フェードアウト」で非表示にする関数
// ================================
function clearRegionMarkers() {
    if (window.regionMarkers && window.map) {
        window.regionMarkers.forEach(m => {
            const el = m.getElement(); // マーカーのHTML要素を取得
            if (el) {
                // CSSトランジションを当てて透明にする
                el.style.transition = 'opacity 0.3s ease';
                el.style.opacity = '0';
                
                // 0.3秒（フェードアウト完了）後にマップから取り外す
                setTimeout(() => {
                    window.map.removeLayer(m);
                    el.style.opacity = '1'; // 次回表示時のために透明度を戻しておく
                }, 300);
            } else {
                window.map.removeLayer(m);
            }
        });
    }
}

// #map-tile-btn クリックイベントは /js/spotLoader.js へ移動済み


document.getElementById('map-back-btn')?.addEventListener('click', () => {
    if (typeof goBack === 'function') goBack(window.currentHash);
});

// 左右端透明スクロールレール：1本指の縦スクロールを通しつつ、地図ドラッグ・スワイプ・タップへの伝播を遮断
document.querySelectorAll('#lf-map > .map-scroll-rail').forEach(rail => {
    ['touchstart', 'touchmove', 'touchend'].forEach(evName => {
        rail.addEventListener(evName, (e) => {
            if (!e.touches || e.touches.length <= 1) {
                e.stopPropagation();
            }
        }, { passive: true });
    });
    ['pointerdown', 'mousedown', 'click'].forEach(evName => {
        rail.addEventListener(evName, (e) => {
            e.stopPropagation();
        });
    });
});

// 地図直下引き上げバー：タップで下コンテンツ（天気・解説・ランキング）へスムーズスクロール
document.getElementById('map-scroll-handle')?.addEventListener('click', () => {
    const headingWrap = document.querySelector('.page-main-heading-wrap');
    if (!headingWrap) return;
    const rect = headingWrap.getBoundingClientRect();
    const targetTop = Math.max(0, window.scrollY + rect.top - 4);
    try {
        if (Math.abs(window.scrollY - targetTop) < 24 && window.scrollY > 40) {
            window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
            window.scrollTo({ top: targetTop, behavior: 'smooth' });
        }
    } catch (e) {
        window.scrollTo(0, targetTop);
    }
});

// ================================
// ■ 旧天気適用関数の互換ラッパー（実体はJSON）
// ================================
function applyWeatherToSpots(weatherData, targetArray = window.spotData, inlandOnly = false) {
    const weatherMap = weatherData && weatherData.spots;
    if (!weatherMap || typeof weatherMap !== 'object' || !Array.isArray(targetArray)) return;

    for (const spot of targetArray) {
        if (inlandOnly) {
            const spotId = String(spot.individualId || spot.id || "");
            if (!spotId.startsWith("L")) continue;
        }
        const weather = weatherMap[spot.name];
        if (weather) spot.whether = weather;
    }
}

// 旧関数名・引数形式を維持
function applyWhetherToSpots(weatherData, targetArray = window.spotData) {
    applyWeatherToSpots(weatherData, targetArray, false);
}

function applyInlandWhetherToSpots(weatherData, targetArray = window.spotData) {
    applyWeatherToSpots(weatherData, targetArray, true);
}



function getCurrentAreaIndividualId() {
    if (!window.currentAreaId) return null;
    const raw = String(window.currentAreaId).trim();
    if (!raw) return null;

    if (Array.isArray(window.areaData) && window.areaData.length > 0) {
        const matched = window.areaData.find(a =>
            String(a.areaId + '_' + a.individualId) === raw ||
            String(a.individualId) === raw
        );
        if (matched && matched.individualId != null) {
            return String(matched.individualId);
        }
    }

    const idx = raw.lastIndexOf('_');
    return idx !== -1 ? raw.slice(idx + 1) : raw;
}
window.getCurrentAreaIndividualId = getCurrentAreaIndividualId;

// ==========================================
// ★ 全画面共通：「特徴と使い方」「スポット詳細」「エリアガイド」の表示同期
//   REGION       : 特徴と使い方のみ表示（エリアガイドはクリア＆非表示）
//   PREF         : エリアガイドのみ表示（全エリア折りたたみ）
//   AREA / Phase2: エリアガイドのみ表示（選択中エリアを開き、選択外を閉じる）
//   SPOT         : スポット詳細のみ表示（特徴と使い方・エリアガイドは非表示）
// ==========================================
// renderSingleAreaGuide / openArea は areaLoader.js へ移設済み

// ==========================================
// ★ SPOT画面専用：明日ランキング直下からエリア画面（Phase1）へ1発復帰する関数
// ==========================================
async function returnToAreaPhase1FromSpot() {
    if (window.goBackGuard) return;

    const targetArea = typeof resolveActiveAreaForSpot === 'function'
        ? resolveActiveAreaForSpot()
        : null;

    if (!targetArea) {
        const btn = document.getElementById('spot-back-to-area-btn');
        if (btn && btn.getAttribute('href') && btn.getAttribute('href') !== '/') {
            window.location.href = btn.getAttribute('href');
        }
        return;
    }

    const navGen = lockBackNavigation({ hideButton: true });
    window._tileFadeGen = (window._tileFadeGen || 0) + 1;
    window._isRestoringSpot = false;

    try {
        window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
        window.scrollTo(0, 0);
    }

    // SPOT専用ガード・UI・投稿・タイドグラフ・魚種ON/OFF・ピンをすべて解除
    if (typeof stopZoomGuard === 'function') stopZoomGuard();
    if (typeof togglePostMode === 'function') togglePostMode(false);
    if (typeof toggleTideGraphMode === 'function') toggleTideGraphMode(false);
    if (typeof toggleFishMarkersVisible === 'function') toggleFishMarkersVisible(true);
    if (typeof window.hideUserAndTempPins === 'function') window.hideUserAndTempPins();
    if (typeof window.clearUserAndTempPins === 'function') window.clearUserAndTempPins();

    const tileWrap = document.getElementById('tile-btn-wrap');
    const tileBtn = document.getElementById('map-tile-btn');
    const fishBtn = document.getElementById('map-fish-btn');
    const tideBtn = document.getElementById('map-tide-btn');
    const postBtn = document.getElementById('map-post-btn');
    if (tileWrap && tileBtn) {
        tileBtn.style.opacity = '0';
        if (fishBtn) fishBtn.style.opacity = '0';
        if (tideBtn) {
            tideBtn.style.opacity = '0';
            tideBtn.classList.remove('active');
        }
        if (postBtn) postBtn.style.opacity = '0';
        setTimeout(() => {
            if (!window.currentSpotId) {
                tileWrap.style.display = 'none';
                tileBtn.style.display = 'none';
                if (fishBtn) fishBtn.style.display = 'none';
                if (tideBtn) tideBtn.style.display = 'none';
                if (postBtn) postBtn.style.display = 'none';
            }
        }, 300);
    }

    if (typeof clearSpotUI === 'function') clearSpotUI();
    if (window.map) {
        window.map.getContainer().classList.remove('is-spot-mode');
        if (typeof disablePhase2 === 'function') disablePhase2(window.map, { keepMenu: true });

        window.map.stop();
        window.map.dragging.enable();
        window.map.scrollWheelZoom.enable();
        window.map.doubleClickZoom.enable();
        window.map.touchZoom.enable();
        window.map.setMinZoom(0);
        window.map.setMaxZoom(18);
        window.map.setMaxBounds(null);
        window.map.options.maxBoundsViscosity = 0;

        if (window.phase2Group) window.phase2Group.clearLayers();
        if (window.phase1Group) window.phase1Group.clearLayers();

        window.map.eachLayer(layer => {
            if (layer === window.gsiLayer) return;
            if (layer instanceof L.TileLayer) {
                const url = layer._url || '';
                if (url.includes('seamlessphoto')) window.map.removeLayer(layer);
            }
        });

        if (window.osmLayer) {
            window.osmLayer.setOpacity(0);
            window.osmLayer.setZIndex(1);
        }

        if (!window.gsiLayer) {
            window.gsiLayer = L.tileLayer(window.gsiLayers.ort, { opacity: 1, zIndex: 100 }).addTo(window.map);
        } else {
            window.gsiLayer.options.updateWhenIdle = false;
            if (window.gsiLayer._url !== window.gsiLayers.ort) {
                window.gsiLayer.setUrl(window.gsiLayers.ort);
            }
            if (!window.map.hasLayer(window.gsiLayer)) {
                window.gsiLayer.addTo(window.map);
            }
            window.gsiLayer.setZIndex(100);
            window.gsiLayer.setOpacity(1);
        }
    }

    const nsEl = document.getElementById('nearest-spot');
    if (nsEl) nsEl.textContent = '';

    // 状態とURLをエリア（Phase1）へ確定
    window.currentAreaId = targetArea.areaId + '_' + targetArea.individualId;
    window.currentSpotId = null;

    if (window.prefData) setIdealQuery('pref', window.prefData.notes);
    setIdealQuery('area', targetArea.name);
    setIdealQuery('spot', null);
    if (typeof syncGuideSections === 'function') syncGuideSections();

    try {
        if (typeof selectArea !== 'function' && typeof window.ensureAreaLoader === 'function') {
            await window.ensureAreaLoader();
        }
        if (window.prefShopUrl && window.markerControl && typeof window.markerControl.preloadShop01 === 'function') {
            window.markerControl.preloadShop01(window.prefShopUrl);
        }
        if (typeof showPrefSpots === 'function') {
            showPrefSpots();
        }
        if (window._depthDeferredForSpot && typeof window.startDeferredDepthMap === 'function') {
            setTimeout(() => {
                window.startDeferredDepthMap();
            }, 400);
        }

        if (typeof selectArea === 'function') {
            selectArea(targetArea, { fromPhase2Return: true, navGen });
        } else {
            unlockBackNavigationWhenReady({
                gen: navGen,
                showButton: true,
                promises: [waitTileLayerReady(window.gsiLayer, 1000)],
                maxWaitMs: 2000
            });
        }
    } catch (err) {
        console.error('エリア画面(Phase1)への復帰エラー:', err);
        unlockBackNavigationWhenReady({ gen: navGen, showButton: true, maxWaitMs: 300 });
    }
}
window.returnToAreaPhase1FromSpot = returnToAreaPhase1FromSpot;

function syncSpotBackToAreaButton() {
    const wrap = document.getElementById('spot-back-to-area-wrap');
    const btn = document.getElementById('spot-back-to-area-btn');
    if (!wrap || !btn) return;

    const params = new URLSearchParams(window.location.search);
    const hasPref = !!(window.currentPref || params.get('pref'));
    const hasSpot = !!(window.currentSpotId || params.get('spot'));

    if (!hasPref || !hasSpot) {
        wrap.style.display = 'none';
        btn.textContent = '';
        return;
    }

    const activeArea = typeof resolveActiveAreaForSpot === 'function'
        ? resolveActiveAreaForSpot()
        : null;
    const prefName = (window.prefData && window.prefData.notes) || params.get('pref') || '';
    const areaName = (activeArea && activeArea.name) || params.get('area') || '';

    if (!prefName || !areaName) {
        wrap.style.display = 'none';
        btn.textContent = '';
        return;
    }

    const regionName = typeof getRegionDisplayName === 'function' ? getRegionDisplayName() : '関東地方';
    const areaHref = (typeof window.buildGuideAreaUrl === 'function' && window.buildGuideAreaUrl(areaName))
        || `/?region=${encodeURIComponent(regionName)}&pref=${encodeURIComponent(prefName)}&area=${encodeURIComponent(areaName)}`;
    btn.setAttribute('href', areaHref);
    btn.textContent = `← ${areaName}の釣り場マップへ戻る`;
    wrap.style.display = 'block';

    if (!btn.dataset.areaReturnBound) {
        btn.dataset.areaReturnBound = 'true';
        btn.addEventListener('click', (e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
            e.preventDefault();
            returnToAreaPhase1FromSpot();
        });
    }
}
window.syncSpotBackToAreaButton = syncSpotBackToAreaButton;

// ==========================================
// ★ SPOT / AREA / PREF画面専用：sitemap-articles.xml 連動の関連記事0秒描画
//   - 優先順位：SPOT画面（spots > areas > prefs）／ AREA画面（areas > prefs）／ PREF画面（prefs）
//   - 同一URLの重複除外・最大3件表示・キャッシュ済みなら同期0ms反映
// ==========================================
function resolveCurrentContextForRelatedArticles() {
    const params = new URLSearchParams(window.location.search);
    const guideInfo = typeof window.resolveGuideArea === 'function' ? window.resolveGuideArea(params) : null;
    const hasPref = !!(window.currentPref || params.get('pref') || guideInfo);
    const hasSpot = !!(window.currentSpotId || params.get('spot'));
    const hasArea = !!(window.currentAreaId || (!hasSpot && (params.get('area') || guideInfo)));

    if (!hasPref) {
        return { mode: 'region', prefCode: '', prefName: '', areaName: '', spotName: '' };
    }

    const prefCode = String(window.currentPref || (guideInfo ? guideInfo.prefCode : '') || '').trim();
    const prefName = String((window.prefData && window.prefData.notes) || params.get('pref') || (guideInfo ? guideInfo.pref : '') || '').trim();

    let spotName = '';
    if (hasSpot) {
        if (window.currentSpotId != null && Array.isArray(window.spotData) && window.spotData.length > 0) {
            const matchedSpot = (window.currentAreaId
                ? window.spotData.find(s => String(s.areaId) === String(window.currentAreaId) && String(s.individualId) === String(window.currentSpotId))
                : null)
                || window.spotData.find(s => String(s.individualId) === String(window.currentSpotId));
            if (matchedSpot && matchedSpot.name) {
                spotName = String(matchedSpot.name).trim();
            }
        }
        if (!spotName) {
            spotName = String(params.get('spot') || '').trim();
        }
    }

    let areaName = '';
    if (hasSpot || hasArea) {
        const activeArea = typeof resolveActiveAreaForSpot === 'function'
            ? resolveActiveAreaForSpot()
            : null;
        areaName = String((activeArea && activeArea.name) || params.get('area') || (guideInfo ? guideInfo.area : '') || '').trim();
    }

    const mode = hasSpot ? 'spot' : (hasArea ? 'area' : 'pref');
    return { mode, prefCode, prefName, areaName, spotName };
}

function collectMatchedRelatedArticles(articles, ctx, maxCount = 3) {
    if (!Array.isArray(articles) || articles.length === 0 || !ctx || ctx.mode === 'region') {
        return { items: [], matchType: '' };
    }

    const spotHits = [];
    const areaHits = [];
    const prefHits = [];
    const seenUrls = new Set();

    const addUnique = (bucket, item) => {
        if (!item || !item.url || seenUrls.has(item.url)) return;
        seenUrls.add(item.url);
        bucket.push(item);
    };

    const prefTokens = [ctx.prefName, ctx.prefCode].filter(Boolean);

    for (let i = 0; i < articles.length; i++) {
        const a = articles[i];
        if (!a || !a.url) continue;

        const aSpots = Array.isArray(a._spots) ? a._spots : normalizeArticleMatchList(a.spots);
        const aAreas = Array.isArray(a._areas) ? a._areas : normalizeArticleMatchList(a.areas);
        const aPrefs = Array.isArray(a._prefs) ? a._prefs : normalizeArticleMatchList(a.prefs);

        if (ctx.mode === 'spot' && ctx.spotName && aSpots.includes(ctx.spotName)) {
            addUnique(spotHits, a);
            continue;
        }
        if ((ctx.mode === 'spot' || ctx.mode === 'area') && ctx.areaName && aAreas.includes(ctx.areaName)) {
            addUnique(areaHits, a);
            continue;
        }
        // PREF画面では prefs 指定記事をすべて表示。AREA/SPOT画面では、areas/spots 未指定の「県全体記事」のみ prefs フォールバック対象にし、他エリア特化記事の誤表示を防ぐ
        const allowPrefFallback = ctx.mode === 'pref' || (aSpots.length === 0 && aAreas.length === 0);
        if (allowPrefFallback && prefTokens.length > 0 && aPrefs.some(p => prefTokens.includes(p))) {
            addUnique(prefHits, a);
        }
    }

    let ordered = [];
    let matchType = '';
    if (ctx.mode === 'spot') {
        ordered = [...spotHits, ...areaHits, ...prefHits].slice(0, maxCount);
        matchType = spotHits.length > 0 ? 'spot' : (areaHits.length > 0 ? 'area' : (prefHits.length > 0 ? 'pref' : ''));
    } else if (ctx.mode === 'area') {
        ordered = [...areaHits, ...prefHits].slice(0, maxCount);
        matchType = areaHits.length > 0 ? 'area' : (prefHits.length > 0 ? 'pref' : '');
    } else if (ctx.mode === 'pref') {
        ordered = prefHits.slice(0, maxCount);
        matchType = prefHits.length > 0 ? 'pref' : '';
    }

    return { items: ordered, matchType };
}

function renderRelatedArticlesDom(wrap, ctx, articlesData) {
    if (!wrap) return;
    const renderKey = `${ctx.mode}::${ctx.prefCode}::${ctx.prefName}::${ctx.areaName}::${ctx.spotName}`;
    const { items } = collectMatchedRelatedArticles(articlesData.articles, ctx, 3);

    if (!items || items.length === 0) {
        wrap.style.display = 'none';
        if (wrap.innerHTML) wrap.innerHTML = '';
        wrap.dataset.relatedKey = renderKey + '::empty';
        return;
    }

    const fullKey = `${renderKey}::${items.map(it => it.url).join('|')}`;
    if (wrap.dataset.relatedKey === fullKey && wrap.innerHTML) {
        wrap.style.display = 'block';
        return;
    }

    const esc = typeof escapeSeoHtml === 'function' ? escapeSeoHtml : (s => String(s || ''));
    let headingLabel = '関連記事';
    if (ctx.mode === 'spot' && ctx.spotName) {
        headingLabel = `${ctx.spotName}の関連記事`;
    } else if (ctx.mode === 'area' && ctx.areaName) {
        headingLabel = `${ctx.areaName}の関連記事`;
    } else if (ctx.mode === 'pref' && ctx.prefName) {
        headingLabel = `${ctx.prefName}の関連記事`;
    } else if (ctx.areaName) {
        headingLabel = `${ctx.areaName}の関連記事`;
    } else if (ctx.prefName) {
        headingLabel = `${ctx.prefName}の関連記事`;
    }

    let html = `<h2 class="spot-related-heading">${esc(headingLabel)}</h2>`;
    html += `<div class="spot-related-list">`;
    items.forEach(item => {
        const imgSrc = normalizeArticleThumbUrl(item.image);
        html += `
        <a href="${esc(item.url)}" class="menu-card spot-related-card">
            <div class="menu-thumb">
                <img src="${esc(imgSrc)}" alt="${esc(item.title)}" width="60" height="60" decoding="async" fetchpriority="low">
            </div>
            <div class="menu-text">
                <h3>${esc(item.title)}</h3>
            </div>
        </a>`;
    });
    html += `</div>`;

    wrap.innerHTML = html;
    wrap.dataset.relatedKey = fullKey;
    wrap.style.display = 'block';
}

function syncRelatedArticlesSection() {
    const wrap = document.getElementById('spot-related-articles-wrap');
    if (!wrap) return;

    const ctx = resolveCurrentContextForRelatedArticles();
    if (ctx.mode === 'region') {
        wrap.style.display = 'none';
        if (wrap.innerHTML) wrap.innerHTML = '';
        wrap.dataset.relatedKey = 'region::empty';
        return;
    }

    // キャッシュ済みなら0msで同期描画
    if (window._sitemapArticlesCache) {
        renderRelatedArticlesDom(wrap, ctx, window._sitemapArticlesCache);
        return;
    }

    // 未取得時のみ非同期取得し、到着時点で最新の画面コンテキストへ反映（競合・取りこぼしゼロ）
    const reqGen = (window._relatedArticlesReqGen = (window._relatedArticlesReqGen || 0) + 1);
    loadSitemapArticles({ priority: 'high' })
        .then(articlesData => {
            if (window._relatedArticlesReqGen !== reqGen) return;
            const latestWrap = document.getElementById('spot-related-articles-wrap');
            if (!latestWrap) return;
            const latestCtx = resolveCurrentContextForRelatedArticles();
            if (latestCtx.mode === 'region') {
                latestWrap.style.display = 'none';
                latestWrap.innerHTML = '';
                latestWrap.dataset.relatedKey = 'region::empty';
                return;
            }
            renderRelatedArticlesDom(latestWrap, latestCtx, articlesData);
        })
        .catch(() => {});
}
window.syncRelatedArticlesSection = syncRelatedArticlesSection;

function syncGuideSections(options = {}) {
    const siteGuideBox = document.getElementById('siteGuideBox');
    const accessBox = document.getElementById('accessInfoBox');
    const areaGuide = document.getElementById('area-guide');
    const belowMap = document.getElementById('page-below-map');

    const params = new URLSearchParams(window.location.search);
    const guideInfo = typeof window.resolveGuideArea === 'function' ? window.resolveGuideArea(params) : null;
    const hasPref = !!(window.currentPref || params.get('pref') || guideInfo);
    const hasSpot = !!(window.currentSpotId || params.get('spot'));
    const hasArea = !!window.currentAreaId;
    const isAreaScreen = hasPref && hasArea && !hasSpot;
    const isPrefScreen = hasPref && !hasArea && !hasSpot;

    // 0. 地図直下キャプションのタグ同期（SPOTはDIV、他画面はH1）
    if (typeof syncPageMainHeading === 'function') {
        syncPageMainHeading(params);
    }

    // 0.5. 下部レイアウト順を画面種別で切替（REGION / SPOT画面は現行レイアウトを完全維持）
    //      PREF : 1.エリアリンク＆水系・漁協 → 2.明日ランキング → 3.他県へのリンク → 4.記事一覧
    //      AREA : 1.エリア紹介文             → 2.ピックアップ   → 3.スポット一覧   → 4.記事一覧
    if (belowMap) {
        belowMap.classList.toggle('is-area-layout', isAreaScreen);
        belowMap.classList.toggle('is-pref-layout', isPrefScreen);
    }

    // 1. 「特徴と使い方」：REGION画面のみ表示（下層ページではDOMから物理退避してトップとの重複を排除）
    if (hasPref) {
        if (typeof window.detachSiteGuideBox === 'function') {
            window.detachSiteGuideBox();
        } else if (siteGuideBox) {
            siteGuideBox.style.display = 'none';
        }
    } else {
        const restoredGuide = typeof window.restoreSiteGuideBoxIfDetached === 'function'
            ? window.restoreSiteGuideBoxIfDetached()
            : siteGuideBox;
        if (restoredGuide) restoredGuide.style.display = 'block';
    }

    // 2. スポット詳細枠：SPOT画面以外ではクリアして非表示
    if (!hasSpot) {
        if (typeof clearAccessInfo === 'function') {
            clearAccessInfo();
        } else if (accessBox) {
            accessBox.innerHTML = '';
            accessBox.style.display = 'none';
        }
    }

    // 3. ガイド枠（PREF＝エリアリンク＆水系・漁協ハブ / AREA＝自エリア紹介文）
    if (areaGuide) {
        if (!hasPref || hasSpot) {
            areaGuide.style.display = 'none';
            areaGuide.classList.remove('is-single-area-guide', 'is-pref-hub');
            if (!hasPref) {
                areaGuide.innerHTML = '';
                areaGuide.classList.remove('active-mode');
                areaGuide.classList.add('collapsed-mode');
                areaGuide.dataset.renderedPref = '';
                areaGuide.dataset.renderedMode = '';
            }
        } else if (!window.prefData) {
            areaGuide.style.display = 'none';
        } else if (isAreaScreen) {
            areaGuide.classList.remove('is-pref-hub');
            const areaIndivId = getCurrentAreaIndividualId();
            const activeArea = (window.areaData || []).find(a =>
                String(a.areaId + '_' + a.individualId) === String(window.currentAreaId) ||
                (areaIndivId && String(a.individualId) === String(areaIndivId))
            );
            const prefKey = String(window.currentPref || window.prefData.name || '');
            const desiredMode = 'area:' + String(activeArea ? activeArea.individualId : '');
            if (activeArea) {
                if (areaGuide.dataset.renderedPref !== prefKey || areaGuide.dataset.renderedMode !== desiredMode) {
                    if (typeof window.renderSingleAreaGuide === 'function') {
                        window.renderSingleAreaGuide(activeArea);
                    }
                } else {
                    areaGuide.style.display = 'block';
                }
            }
        } else {
            // PREF画面：prefLoader.js のエリアハブ（エリアリンク＋水系・漁協まとめ）を描画
            if (typeof window.renderPrefHubGuide === 'function') {
                window.renderPrefHubGuide(options);
            } else if (typeof renderAreaGuide === 'function') {
                renderAreaGuide();
            }
        }
    }

    // 3.5. AREA画面専用：おすすめ管理釣り場・釣り堀（ピックアップカード）の同期
    const areaPickupEl = document.getElementById('area-pickup-section');
    if (isAreaScreen && window.prefData) {
        if (typeof window.renderAreaPickupSection === 'function') {
            window.renderAreaPickupSection(options);
        }
    } else if (areaPickupEl) {
        areaPickupEl.style.display = 'none';
        if (areaPickupEl.innerHTML) areaPickupEl.innerHTML = '';
        areaPickupEl.dataset.pickupKey = '';
    }

    // 3.7. SPOT/AREA/PREF画面専用：sitemap-articles.xml 連動の関連ガイド記事同期
    syncRelatedArticlesSection();

    // 3.8. SPOT画面専用：明日ランキング直下の「エリア画面（Phase1）に戻る」リンクボタン同期
    syncSpotBackToAreaButton();

    // 4. 下部リンク枠の同期（PREF＝他県リンク / AREA＝自エリアスポット＋他エリアリンク / SPOT＝自エリアスポットのみ / REGION＝現行維持）
    if (typeof syncSeoSpotList === 'function') {
        syncSeoSpotList(options);
    }

    // 5. ランキング＆選出根拠モーダル退避管理
    //    - AREA画面      : ランキング本体＋選出根拠モーダルを退避
    //    - PREF / SPOT   : ランキング本体は表示し、選出根拠モーダル中身のみ初期退避（ボタン押下時復元）
    //    - REGION画面    : ランキング本体＋選出根拠モーダルをすべて復元（AI引用対策維持）
    if (isAreaScreen) {
        clearSpotRanking({ clearBasis: true });
    } else {
        if (window._rankingClearedByArea || window._detachedRankingSection || (!hasPref && window._detachedRankingBasisContent)) {
            if (typeof window.restoreRankingDomIfDetached === 'function') {
                window.restoreRankingDomIfDetached({ restoreBasis: !hasPref });
            }
            window._rankingClearedByArea = false;
            if (typeof renderSpotRanking === 'function') renderSpotRanking();
        }
        if (hasPref && window._headerDomListenersReady && typeof window.detachRankingBasisModalContent === 'function') {
            window.detachRankingBasisModalContent();
        }
    }
}
window.syncGuideSections = syncGuideSections;

// openArea は areaLoader.js へ移設済み

// renderAreaGuide / resetAreaGuide / renderPrefHubGuide / renderPrefOtherLinksList / buildPrefSeoMeta は prefLoader.js へ移設済み

// ==========================================
// 2. 県域UIの初期化関数
// ==========================================
function renderPrefectureUI() {
    // データがない場合は何もしない
    if (!window.prefData) return;

    const shopUrl = `/KANTO/${window.currentPref}_shop.json`;

    try {
        // ガイド表示の同期
        syncGuideSections();

        // ショップマーカーのプリロード
        if (window.markerControl && window.markerControl.preloadShop01) {
            window.markerControl.preloadShop01(shopUrl);
        }

    } catch (err) {
        console.error("UI初期化エラー:", err);
    }
}

// ==========================================
// ★ 追加：URLの pref クエリから Region と Pref を安全に抽出する関数
// ==========================================
function getParsedPrefQuery() {
    const url = new URL(location.href);
    const query = url.searchParams.get('pref');
    //if (!query) return { region: null, pref: null };
    

    //const parts = query.split('_');
    //if (parts.length >= 2) {
    //    return { region: parts[0], pref: parts[1] };
    //}
    //return { region: 'KANTO', pref: parts[0] };
    return { region: 'KANTO', pref: '千葉県' };
}

// ================================
// ■ 旧天気CSV関数名の互換ラッパー（実体は県別JSON）
// ================================

// 既存呼び出しとの互換性のため関数名・引数を維持する。
// URLから県コードを取り出し、JSONを取得する。CSV fetch / parse は行わない。
function loadWhetherCSV(url) {
    const match = url && url.match(/\/([A-Za-z0-9-]+)_whether\.(?:csv|json)(?:$|[?#])/);
    const prefCode = match ? match[1] : window.currentPref;
    if (!prefCode || typeof loadPrefWeatherJson !== 'function') return Promise.resolve(null);
    return loadPrefWeatherJson(prefCode, false);
}

// 旧仕様は地域一括CSVだったが、現在は選択県の内陸JSONを取得する。
// 旧呼び出し元が regionCode を渡しても、currentPref を優先して県別JSONへ接続する。
function loadInlandWhetherCSV(regionCode) {
    // 旧引数 regionCode は互換性のため受け取る。JSONは現在表示中の県単位で取得する。
    const prefCode = window.currentPref;
    if (!prefCode || typeof loadPrefWeatherJson !== 'function') return Promise.resolve(null);
    return loadPrefWeatherJson(prefCode, true);
}

// ==========================================
// 爆速化：バックグラウンド天気JSONプリロード (index.html)
// ==========================================
function preloadCsvFiles(regionCode, prefCode) {
    if (!regionCode || !prefCode) return;

    if (typeof AddWeatherV2 === 'function') {
        AddWeatherV2(prefCode, 'select').catch(() => {});
        return;
    }

    // 旧関数名・引数を暫定維持し、天気JSONの先行取得へ委譲する。
    Promise.all([
        typeof AddWeather === 'function' ? AddWeather(prefCode, 'select') : Promise.resolve(null),
        typeof AddInLandWeather === 'function' ? AddInLandWeather(prefCode, 'select') : Promise.resolve(null)
    ]).catch(() => {});
}

async function checkAndLoadRouteData() {
    const prefCode = window.currentPref;

    if (!prefCode) {
        return true;
    }

    try {
let needsBaseLoad = false;

if (!window.prefData) {
    needsBaseLoad = true;

} else if (
    !Array.isArray(window.spotData) ||
    window.spotData.length === 0
) {
    needsBaseLoad = true;

} else {
    const rep = window.spotData.find(s => {
        const typeParts = (s.type || '').split('$');
        return typeParts.includes('representative');
    });

    if (rep && !rep.whether) {
        needsBaseLoad = true;
    }
}

if (needsBaseLoad) {
    await loadPrefectureData(prefCode);
}


        return true;

    } catch (err) {
        console.error("データロードエラー:", err);
        return false;
    }
}

// ★ Region名の変換マッピング
const REGION_MAP = {
    "関東地方": "KANTO",
    "KANTO": "KANTO" // 互換性のため
};

// URLクエリからRegionを取得する際、マッピングを通す
function getRegionCode() {
    const url = new URL(location.href);
    const q = url.searchParams.get('region');
    return REGION_MAP[q] || 'KANTO'; // デフォルトはKANTO
}

// loadICData / FISH_DICTIONARY / renderFishSection は /js/spotLoader.js へ移動済み



/* ============================================================
 * 釣り行こNAVI 等深線レイヤーコントローラー
 * Leaflet Canvas Renderer管理方式
 * ============================================================ */

const DepthMapController = (function() {
    let mapInstance = null;
    let depthLayers = [];
    let visible = true;
    let loadPromise = null;

    const DEPTH_FILES = [
        '/KANTO/enc_depth20.json',
        '/KANTO/enc_depth50.json',
        '/KANTO/enc_depth100.json',
        '/KANTO/enc_depth150.json',
        '/KANTO/enc_depth200.json'
    ];

    const MULTIPLY_COLORS = {
        20: '#8ca8d9',
        50: '#5a82c4',
        100: '#385799',
        150: '#22326b',
        200: '#191970'
    };

    const EDGE_COLORS = {
        20: '#5a82c4',
        50: '#385799',
        100: '#22326b',
        150: '#191970',
        200: '#0d0d3b'
    };

    let rawDepthData = null;
    let depthDataPromise = null;
    let parsedDepthData = null;
    let parsedDepthPromise = null;

    function fetchDepthJsonSafe(url, retries = 1) {
        return fetch(url, { priority: 'low' }).then(res => {
            if (!res.ok) throw new Error(url + ' HTTP ' + res.status);
            return res.json();
        }).catch(error => {
            if (retries > 0) {
                return new Promise(resolve => setTimeout(resolve, 350))
                    .then(() => fetchDepthJsonSafe(url, retries - 1));
            }
            console.warn('等深線JSON取得スキップ:', url, error && error.message ? error.message : error);
            return null;
        });
    }

    function loadDepthData() {
        if (rawDepthData) return Promise.resolve(rawDepthData);
        if (depthDataPromise) return depthDataPromise;

        // 5本一斉fetchを避け、2本→3本の2段階に分けて低優先で取得（遷移・操作との帯域競合を防止）
        depthDataPromise = (async () => {
            const batch1 = await Promise.all(DEPTH_FILES.slice(0, 2).map(url => fetchDepthJsonSafe(url, 1)));
            const batch2 = await Promise.all(DEPTH_FILES.slice(2).map(url => fetchDepthJsonSafe(url, 1)));
            const results = [...batch1, ...batch2];
            const hasAny = results.some(item => Array.isArray(item) && item.length > 0);
            if (!hasAny) {
                depthDataPromise = null;
                return null;
            }
            const normalized = results.map(item => (Array.isArray(item) ? item : []));
            if (results.every(item => Array.isArray(item))) {
                rawDepthData = normalized;
            } else {
                depthDataPromise = null;
            }
            return normalized;
        })();

        return depthDataPromise;
    }

    function decodePolyline(encoded) {
        const points = [];
        let index = 0;
        let lat = 0;
        let lng = 0;

        while (index < encoded.length) {
            let result = 0;
            let shift = 0;
            let byte;
            do {
                byte = encoded.charCodeAt(index++) - 63;
                result |= (byte & 0x1f) << shift;
                shift += 5;
            } while (byte >= 0x20);
            lat += (result & 1) ? ~(result >> 1) : (result >> 1);

            result = 0;
            shift = 0;
            do {
                byte = encoded.charCodeAt(index++) - 63;
                result |= (byte & 0x1f) << shift;
                shift += 5;
            } while (byte >= 0x20);
            lng += (result & 1) ? ~(result >> 1) : (result >> 1);

            points.push([lat / 1e5, lng / 1e5]);
        }
        return points;
    }

    function loadParsedDepthData() {
        if (parsedDepthData) return Promise.resolve(parsedDepthData);
        if (parsedDepthPromise) return parsedDepthPromise;

        parsedDepthPromise = loadDepthData().then(async sourceData => {
            if (!Array.isArray(sourceData)) {
                parsedDepthPromise = null;
                return null;
            }
            const parsedLayers = [];
            const depths = [20, 50, 100, 150, 200];

            for (let index = 0; index < depths.length; index++) {
                const items = sourceData[index] || [];
                const groupsMap = {};
                let i = 0;

                await new Promise(resolve => {
                    function decodeSlice() {
                        const start = performance.now();

                        while (i < items.length && performance.now() - start < 4) {
                            const item = items[i++];
                            if (!item || !item.p) continue;

                            const points = decodePolyline(item.p);
                            if (points.length >= 3) {
                                const group = item.group || 'default';
                                if (!groupsMap[group]) groupsMap[group] = [];
                                groupsMap[group].push(points.map(point =>
                                    typeof L !== 'undefined' ? L.latLng(point[0], point[1]) : point
                                ));
                            }
                        }

                        if (i < items.length) requestAnimationFrame(decodeSlice);
                        else resolve();
                    }
                    requestAnimationFrame(decodeSlice);
                });

                parsedLayers.push({
                    depth: depths[index],
                    groups: Object.values(groupsMap)
                });
            }

            if (rawDepthData) {
                parsedDepthData = parsedLayers;
            } else {
                parsedDepthPromise = null;
            }
            return parsedLayers;
        }).catch(error => {
            parsedDepthPromise = null;
            throw error;
        });

        return parsedDepthPromise;
    }

    // 等深線の陸地除外マスク。KANTOフォルダのEncoded Polylineを読み込む。
    let MASK_POLYGONS = null;
    let maskDataPromise = null;

    function loadMaskData() {
        if (MASK_POLYGONS) return Promise.resolve(MASK_POLYGONS);
        if (maskDataPromise) return maskDataPromise;

        maskDataPromise = fetchDepthJsonSafe('/KANTO/contourlinesExclusionlist.json', 1)
            .then(items => {
                if (!Array.isArray(items)) {
                    maskDataPromise = null;
                    return [];
                }
                MASK_POLYGONS = items
                    .filter(item => item && item.p)
                    .map(item => decodePolyline(item.p))
                    .filter(points => points.length >= 4);
                return MASK_POLYGONS;
            });

        return maskDataPromise;
    }

    // Leaflet 1.9.4の実際の描画更新メソッド_redrawを拡張する（L未定義時の即時評価エラーを防ぐため遅延生成）。
    let MaskedCanvasRenderer = null;
    function getMaskedCanvasRendererClass() {
        if (MaskedCanvasRenderer) return MaskedCanvasRenderer;
        if (typeof L === 'undefined' || !L.Canvas) return null;
        MaskedCanvasRenderer = L.Canvas.extend({
            _redraw: function() {
                L.Canvas.prototype._redraw.call(this);

                if (!this._map || !this._ctx || !this._bounds) return;

                const ctx = this._ctx;
                ctx.save();
                ctx.globalCompositeOperation = 'destination-out';
                ctx.fillStyle = '#000';

                if (Array.isArray(MASK_POLYGONS) && MASK_POLYGONS.length > 0) MASK_POLYGONS.forEach(polygon => {
                    ctx.beginPath();
                    polygon.forEach((ll, index) => {
                        const point = this._map.latLngToLayerPoint(L.latLng(ll[0], ll[1]));
                        const x = point.x;
                        const y = point.y;
                        if (index === 0) ctx.moveTo(x, y);
                        else ctx.lineTo(x, y);
                    });
                    ctx.closePath();
                    ctx.fill();
                });

                ctx.restore();
            }
        });
        return MaskedCanvasRenderer;
    }

    function applyCanvasStyle(renderer, fadeIn = false) {
        const canvas = renderer && renderer._container;
        if (!canvas) return;
        canvas.style.zIndex = '50';
        canvas.style.filter = 'drop-shadow(1px 2px 3px rgba(0, 0, 0, 0.45))';
        canvas.style.mixBlendMode = 'multiply';
        canvas.style.pointerEvents = 'none';
        if (fadeIn) {
            canvas.style.opacity = '0';
            canvas.style.transition = 'opacity 0.6s ease';
            requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                    canvas.style.opacity = '1';
                });
            });
        }
    }

    function createDepthLayers(map, parsedLayers) {
        const RendererClass = getMaskedCanvasRendererClass();
        if (!map || !RendererClass) return;
        if (depthLayers.length > 0) {
            if (visible) {
                depthLayers.forEach(layerData => {
                    layerData.layers.forEach(layer => {
                        if (!map.hasLayer(layer)) layer.addTo(map);
                    });
                    applyCanvasStyle(layerData.renderer, false);
                });
            }
            return;
        }

        parsedLayers.forEach(layerData => {
            const renderer = new RendererClass({
                pane: 'overlayPane',
                padding: 1.5
            });

            const groupLayers = [];
            layerData.groups.forEach(rings => {
                const polygon = L.polygon(rings, {
                    renderer: renderer,
                    color: EDGE_COLORS[layerData.depth] || '#191970',
                    weight: 1.5,
                    opacity: 1,
                    lineJoin: 'round',
                    fill: true,
                    fillColor: MULTIPLY_COLORS[layerData.depth] || '#191970',
                    fillOpacity: 0.40,
                    fillRule: 'evenodd',
                    interactive: false,
                    bubblingMouseEvents: false
                });

                if (visible) {
                    polygon.addTo(map);
                }
                groupLayers.push(polygon);
            });

            // addTo(map) 完了後に生成済みの renderer._container へ確実にスタイル適用＆フェードイン
            applyCanvasStyle(renderer, visible);

            depthLayers.push({
                depth: layerData.depth,
                renderer: renderer,
                layers: groupLayers
            });
        });
    }

    function removeDepthLayers() {
        depthLayers.forEach(layerData => {
            layerData.layers.forEach(layer => {
                if (mapInstance && mapInstance.hasLayer(layer)) {
                    mapInstance.removeLayer(layer);
                }
            });
            if (mapInstance && mapInstance.hasLayer(layerData.renderer)) {
                mapInstance.removeLayer(layerData.renderer);
            }
        });
        depthLayers = [];
    }

    return {
        loadData: function() {
            return loadDepthData();
        },

        isLoadingOrLoaded: function() {
            return !!(loadPromise || depthLayers.length > 0);
        },

        initAndShow: function(leafletMap) {
            const targetMap = leafletMap || window.map;
            if (!targetMap || typeof L === 'undefined') return Promise.resolve();
            mapInstance = targetMap;
            window._depthDeferredForSpot = false;

            if (depthLayers.length > 0) {
                if (visible) {
                    depthLayers.forEach(layerData => {
                        layerData.layers.forEach(layer => {
                            if (!mapInstance.hasLayer(layer)) layer.addTo(mapInstance);
                        });
                    });
                }
                return Promise.resolve(parsedDepthData || []);
            }

            if (loadPromise) return loadPromise;

            // マスク先読み → 深度5本を2段階取得・デコード（goBack等で画面遷移してもキャンセルせず完了後に自動表示）
            loadPromise = loadMaskData()
                .then(() => loadParsedDepthData())
                .then(parsedLayers => {
                    if (!Array.isArray(parsedLayers) || parsedLayers.length === 0) {
                        loadPromise = null;
                        return [];
                    }
                    const activeMap = window.map || mapInstance;
                    if (!activeMap) {
                        loadPromise = null;
                        return [];
                    }
                    mapInstance = activeMap;
                    createDepthLayers(activeMap, parsedLayers);
                    return parsedLayers;
                })
                .catch(error => {
                    loadPromise = null;
                    console.warn('等深線レイヤー生成スキップ:', error && error.message ? error.message : error);
                    return [];
                });

            return loadPromise;
        },

        toggle: function() {
            visible = !visible;
            const activeMap = window.map || mapInstance;
            if (!activeMap) return visible;
            mapInstance = activeMap;
            if (visible && depthLayers.length === 0) {
                this.initAndShow(activeMap);
                return visible;
            }
            depthLayers.forEach(layerData => {
                layerData.layers.forEach(layer => {
                    if (visible) {
                        if (!activeMap.hasLayer(layer)) layer.addTo(activeMap);
                    } else if (activeMap.hasLayer(layer)) {
                        activeMap.removeLayer(layer);
                    }
                });
            });
            return visible;
        },

        isActive: function() {
            return visible;
        }
    };
})();

// SPOT画面の最後尾やgoBack時に等深線を安全起動する共通ヘルパー（読み込み中・表示済みなら何もしない）
window.startDeferredDepthMap = function() {
    if (typeof DepthMapController === 'undefined' || !window.map) return Promise.resolve();
    window._depthDeferredForSpot = false;
    if (typeof DepthMapController.isLoadingOrLoaded === 'function' && DepthMapController.isLoadingOrLoaded()) {
        return DepthMapController.initAndShow(window.map);
    }
    return DepthMapController.initAndShow(window.map);
};
