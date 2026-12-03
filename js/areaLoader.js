window.selectArea = selectArea;
window.selectSpot = selectSpot;
window.prefData = window.prefData ?? null;
window.areaData = window.areaData || [];
window.spotData = window.spotData || [];
window.currentAreaId = window.currentAreaId ?? null;
window.fishDataCache = window.fishDataCache || {};

// buildSeoHtmlString / loadLocationJSON / drawLocation / タイル待機キュー(runAfterTileLoad等) は index.txt へ移動済み

// ==========================================
// ★ AREA画面専用：天気フォーマット安全ヘルパー（prefLoader.js 裏ロード前でも天気表示を欠損させない）
// ==========================================
function formatAreaWeatherSafe(whether) {
    if (typeof formatPrefWeather === 'function') {
        return formatPrefWeather(whether);
    }
    const today = whether?.hourly?.[0];
    if (!today || !Array.isArray(today.weather)) return null;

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
        if (typeof code === 'number') { codeSum += code; codeCount++; }
        if (typeof temp === 'number') maxTemp = Math.max(maxTemp, temp);
        if (typeof pop === 'number') maxPop = Math.max(maxPop, pop);
        if (typeof wind === 'number') maxWind = Math.max(maxWind, wind);
    }
    if (codeCount === 0) return null;

    let displayPop = null;
    if (maxPop !== -Infinity) {
        displayPop = maxPop < 5 ? 0 : Math.round(maxPop / 10) * 10;
    }
    return {
        icon: Math.round(codeSum / codeCount),
        temp: Math.round(maxTemp),
        pop: displayPop,
        wind: Math.round(maxWind)
    };
}

// ==========================================
// ★ AREA画面専用：ガイド描画・SEOメタ・スポット一覧（index.txt から移設）
// ==========================================
function safeAreaEscapeHtml(str) {
    if (typeof window.escapeSeoHtml === 'function') return window.escapeSeoHtml(str);
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function getZoomedSpotsForArea(areaKey, spotsData = window.spotData) {
    if (!areaKey || !Array.isArray(spotsData)) return [];
    const keyStr = String(areaKey).trim();
    return spotsData.filter(s =>
        s &&
        String(s.areaId || '').trim() === keyStr &&
        s.icon && String(s.icon).trim() !== '' &&
        s.zoom != null && String(s.zoom).trim() !== ''
    );
}
window.getZoomedSpotsForArea = getZoomedSpotsForArea;

function getPickupSpotsForArea(areaKey, spotsData = window.spotData) {
    if (!areaKey || !Array.isArray(spotsData)) return [];
    const keyStr = String(areaKey).trim();
    return spotsData.filter(s =>
        s &&
        String(s.areaId || '').trim() === keyStr &&
        Array.isArray(s.tags) &&
        s.tags.some(t => String(t || '').trim() === 'ピックアップ')
    );
}
window.getPickupSpotsForArea = getPickupSpotsForArea;

function formatPickupSnsLinkInfo(rawUrl) {
    const cleanUrl = String(rawUrl || '').trim();
    if (!/^https?:\/\//i.test(cleanUrl)) return null;
    try {
        const u = new URL(cleanUrl);
        const host = u.hostname.toLowerCase().replace(/^www\./, '');
        const segs = u.pathname.split('/').filter(Boolean);
        const handle = segs[0] ? segs[0].replace(/^@/, '') : '';
        if (host === 'x.com' || host === 'twitter.com') {
            return {
                service: 'X',
                cls: 'is-x',
                label: handle ? `X (@${handle})` : cleanUrl,
                url: cleanUrl
            };
        }
        if (host === 'instagram.com' || host.endsWith('.instagram.com')) {
            return {
                service: 'Instagram',
                cls: 'is-instagram',
                label: handle ? `Instagram (@${handle})` : cleanUrl,
                url: cleanUrl
            };
        }
        if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be') {
            return {
                service: 'YouTube',
                cls: 'is-youtube',
                label: handle ? `YouTube (${segs[0]})` : 'YouTube',
                url: cleanUrl
            };
        }
        if (host === 'facebook.com' || host === 'm.facebook.com') {
            return {
                service: 'Facebook',
                cls: 'is-facebook',
                label: 'Facebook',
                url: cleanUrl
            };
        }
        if (host === 'threads.net' || host === 'threads.com') {
            return {
                service: 'Threads',
                cls: 'is-threads',
                label: handle ? `Threads (@${handle})` : 'Threads',
                url: cleanUrl
            };
        }
        if (host === 'line.me' || host.endsWith('.line.me')) {
            return {
                service: 'LINE',
                cls: 'is-line',
                label: 'LINE公式',
                url: cleanUrl
            };
        }
        return {
            service: 'SNS',
            cls: 'is-other',
            label: cleanUrl,
            url: cleanUrl
        };
    } catch (e) {
        return {
            service: 'SNS',
            cls: 'is-other',
            label: cleanUrl,
            url: cleanUrl
        };
    }
}

function buildAreaPickupHtmlString(pickupSpots) {
    if (!Array.isArray(pickupSpots) || pickupSpots.length === 0) return '';
    const getDict = typeof window.getSpotDictionaryEntry === 'function' ? window.getSpotDictionaryEntry : () => null;

    let cardsHtml = '';
    pickupSpots.forEach(spot => {
        const dictEntry = getDict(spot);
        const descText = dictEntry && dictEntry.description ? String(dictEntry.description).trim() : '';
        const rawOfficialUrl = dictEntry && dictEntry.url ? String(dictEntry.url).trim() : '';
        const officialUrl = /^https?:\/\//i.test(rawOfficialUrl) ? rawOfficialUrl : '';

        let snsList = [];
        if (dictEntry && dictEntry.sns) {
            const rawSns = Array.isArray(dictEntry.sns) ? dictEntry.sns : [dictEntry.sns];
            rawSns.forEach(item => {
                const info = formatPickupSnsLinkInfo(item);
                if (info) snsList.push(info);
            });
        }

        cardsHtml += '<article class="area-pickup-card">';
        cardsHtml += `<h3 class="area-pickup-name">${safeAreaEscapeHtml(spot.name)}</h3>`;
        if (descText) {
            cardsHtml += `<div class="area-pickup-desc">${safeAreaEscapeHtml(descText)}</div>`;
        }
        if (officialUrl || snsList.length > 0) {
            cardsHtml += '<div class="area-pickup-links">';
            if (officialUrl) {
                cardsHtml += '<div class="area-pickup-link-row area-pickup-url-row">';
                cardsHtml += '<span class="area-pickup-link-label">公式</span>';
                cardsHtml += `<a href="${safeAreaEscapeHtml(officialUrl)}" class="area-pickup-link" target="_blank" rel="noopener noreferrer">${safeAreaEscapeHtml(officialUrl)}</a>`;
                cardsHtml += '</div>';
            }
            if (snsList.length > 0) {
                cardsHtml += '<div class="area-pickup-link-row area-pickup-sns-row">';
                cardsHtml += '<span class="area-pickup-link-label">SNS</span>';
                cardsHtml += '<span class="area-pickup-sns-list">';
                snsList.forEach(sns => {
                    cardsHtml += `<a href="${safeAreaEscapeHtml(sns.url)}" class="area-pickup-link area-pickup-sns-link ${sns.cls}" target="_blank" rel="noopener noreferrer">${safeAreaEscapeHtml(sns.label)}</a>`;
                });
                cardsHtml += '</span>';
                cardsHtml += '</div>';
            }
            cardsHtml += '</div>';
        }
        cardsHtml += '</article>';
    });

    if (!cardsHtml) return '';
    return `
        <h2 class="area-pickup-heading">おすすめ管理釣り場・釣り堀</h2>
        <div class="area-pickup-grid">${cardsHtml}</div>
    `;
}
window.buildAreaPickupHtmlString = buildAreaPickupHtmlString;

function renderAreaPickupSection(options = {}) {
    const container = document.getElementById('area-pickup-section');
    if (!container) return;

    const isAreaOnly = typeof window.isAreaOnlyScreen === 'function'
        ? window.isAreaOnlyScreen()
        : !!(window.currentPref && window.currentAreaId && !window.currentSpotId);

    if (!isAreaOnly || !window.prefData || !Array.isArray(window.areaData)) {
        container.style.display = 'none';
        if (container.innerHTML) container.innerHTML = '';
        container.dataset.pickupKey = '';
        return;
    }

    const indivId = typeof window.getCurrentAreaIndividualId === 'function'
        ? window.getCurrentAreaIndividualId()
        : (window.currentAreaId ? String(window.currentAreaId).split('_').pop() : null);

    const activeArea = window.areaData.find(a =>
        String(a.areaId + '_' + a.individualId) === String(window.currentAreaId) ||
        (indivId && String(a.individualId) === String(indivId))
    );
    if (!activeArea) {
        container.style.display = 'none';
        if (container.innerHTML) container.innerHTML = '';
        container.dataset.pickupKey = '';
        return;
    }

    const prefCode = String(window.currentPref || '').trim();
    const regionCode = window.currentRegion || 'KANTO';
    const dictKey = `${regionCode}_${prefCode}`;
    const hasDict = !!(window.prefDictionaryCache && window.prefDictionaryCache[dictKey]);
    const areaKey = `${activeArea.areaId}_${activeArea.individualId}`;
    const pickupSpots = getPickupSpotsForArea(areaKey, window.spotData);

    if (pickupSpots.length === 0) {
        container.style.display = 'none';
        if (container.innerHTML) container.innerHTML = '';
        container.dataset.pickupKey = `empty::${prefCode}::${areaKey}`;
        return;
    }

    const renderKey = `pickup::${prefCode}::${areaKey}::${pickupSpots.length}::${hasDict ? 'd1' : 'd0'}`;
    if (!options.force && container.dataset.pickupKey === renderKey && container.innerHTML) {
        container.style.display = 'block';
        return;
    }

    container.innerHTML = buildAreaPickupHtmlString(pickupSpots);
    container.dataset.pickupKey = renderKey;
    container.style.display = 'block';

    // 逆引き辞書が未取得なら、ボット時は即時・通常ブラウザ時はタイル完了後に取得して紹介文・URL・SNSを差し替え
    if (!options.skipDictFetch && prefCode && !hasDict && typeof window.loadPrefDictionaryJson === 'function') {
        const triggerPickupDictFetch = () => {
            if (window.prefDictionaryCache && window.prefDictionaryCache[dictKey]) return;
            const isBot = typeof window.isSearchBot === 'function' && window.isSearchBot();
            window.loadPrefDictionaryJson(prefCode, { priority: isBot ? 'high' : 'low' }).then(dict => {
                if (!dict) return;
                const stillSameArea =
                    String(window.currentPref || '').trim() === prefCode &&
                    !window.currentSpotId &&
                    String(window.currentAreaId || '').trim() === areaKey;
                if (stillSameArea) {
                    renderAreaPickupSection({ force: true, skipDictFetch: true });
                    if (typeof renderAreaSeoSpotList === 'function') {
                        renderAreaSeoSpotList({ force: true, skipDictFetch: true });
                    }
                    if (typeof updateSeoMeta === 'function') updateSeoMeta();
                }
            });
        };

        const isBot = typeof window.isSearchBot === 'function' && window.isSearchBot();
        if (isBot || window._firstTileLoaded || typeof window.runAfterTileLoad !== 'function') {
            triggerPickupDictFetch();
        } else {
            window.runAfterTileLoad(triggerPickupDictFetch);
        }
    }
}
window.renderAreaPickupSection = renderAreaPickupSection;

function renderSingleAreaGuide(areaObj) {
    const container = document.getElementById('area-guide');
    if (!container || !areaObj) return;
    container.style.display = 'block';
    container.classList.remove('collapsed-mode');
    container.classList.add('active-mode', 'is-single-area-guide');
    container.dataset.renderedPref = String(window.currentPref || (window.prefData && window.prefData.name) || '');
    container.dataset.renderedMode = 'area:' + String(areaObj.individualId || '');
    const descText = areaObj.notes || areaObj.desc || '';
    container.innerHTML = `
        <h2>${safeAreaEscapeHtml(areaObj.name)}の釣り場ガイド</h2>
        <div class="area active" id="${safeAreaEscapeHtml(areaObj.individualId)}">
            <div class="text open">${safeAreaEscapeHtml(descText)}</div>
        </div>
    `;
}
window.renderSingleAreaGuide = renderSingleAreaGuide;

function openArea(areaKey, isUserAction = false) {
    const container = document.getElementById('area-guide');
    if (!container) return;

    if (typeof window.isSpotScreen === 'function' && window.isSpotScreen()) {
        container.style.display = 'none';
        return;
    }

    if (!container.querySelector('.area') && window.prefData && typeof renderAreaGuide === 'function') {
        renderAreaGuide();
    }

    container.style.display = 'block';
    container.classList.remove('collapsed-mode');
    container.classList.add('active-mode');

    const targetKey = String(areaKey || '');

    document.querySelectorAll('#area-guide .area').forEach(area => {
        const text = area.querySelector('.text');
        if (String(area.id) === targetKey) {
            area.classList.add('active');
            if (text) text.classList.add('open');
            if (container.children[1] && container.children[1] !== area) {
                container.insertBefore(area, container.children[1]);
            }
            if (isUserAction) {
                area.scrollIntoView({ behavior: 'smooth', block: 'end' });
            }
        } else {
            area.classList.remove('active');
            if (text) text.classList.remove('open');
        }
    });
}
window.openArea = openArea;

function buildAreaSeoMeta(areaName, prefName, currentUrl) {
    let targetAreaObj = null;
    if (Array.isArray(window.areaData) && window.areaData.length > 0) {
        targetAreaObj = window.areaData.find(a => a && a.name === areaName)
            || (window.currentAreaId ? window.areaData.find(a => `${a.areaId}_${a.individualId}` === String(window.currentAreaId)) : null);
    }
    const areaKeyForSeo = targetAreaObj
        ? `${targetAreaObj.areaId}_${targetAreaObj.individualId}`
        : (window.currentAreaId || '');
    const areaSpotsForSeo = areaKeyForSeo ? getZoomedSpotsForArea(areaKeyForSeo, window.spotData) : [];

    const getTags = typeof window.getSpotTagsList === 'function' ? window.getSpotTagsList : () => [];
    const getDict = typeof window.getSpotDictionaryEntry === 'function' ? window.getSpotDictionaryEntry : () => null;

    const tagCounts = new Map();
    const localitySet = new Set();
    areaSpotsForSeo.forEach(s => {
        getTags(s).forEach(t => {
            tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
        });
        const dEntry = getDict(s);
        if (dEntry && dEntry.addressLocality) {
            const loc = String(dEntry.addressLocality).trim();
            if (loc) localitySet.add(loc);
        }
    });

    const topAreaTags = [...tagCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(e => e[0]);
    const areaLocalities = [...localitySet].slice(0, 4);

    const repSpots = areaSpotsForSeo.filter(s => {
        const tp = String(s.type || '').split('$');
        return tp.includes('representative') || tp.includes('assistant');
    });
    const sampleSpotNames = (repSpots.length > 0 ? repSpots : areaSpotsForSeo)
        .slice(0, 4)
        .map(s => s.name)
        .filter(Boolean);

    const title = `${areaName}${prefName ? `（${prefName}）` : ''}の釣り場マップ${areaSpotsForSeo.length ? `全${areaSpotsForSeo.length}選` : ''}・最新釣果・潮見表｜釣り行こNAVI`;
    const tagPrefixArea = topAreaTags.length ? `【${topAreaTags.join('・')}】` : '';
    const locPart = areaLocalities.length ? `（${areaLocalities.join('・')}）` : '';
    const countPart = areaSpotsForSeo.length ? `全${areaSpotsForSeo.length}スポット` : '釣り場ポイント';
    const samplePart = sampleSpotNames.length ? `${sampleSpotNames.join('・')}など、` : '';
    const desc = `${tagPrefixArea}${prefName || ''}「${areaName}」の${countPart}一覧マップ${locPart}。${samplePart}${areaName}の最新SNS釣果、海底地形（等深線）、2時間ごとの天気・風向・波予報・タイドグラフ（潮見表）を写真地図で確認できます。`;
    const mapAltText = `${prefName || ''}「${areaName}」周辺の釣りスポット・等深線マップ`;

    const siteOrigin = (window.location.origin && /^https?:/i.test(window.location.origin))
        ? window.location.origin
        : 'https://turiiko-navi.com';
    const regionLabel = typeof getRegionDisplayName === 'function' ? getRegionDisplayName() : '関東地方';
    const encRegion = encodeURIComponent(regionLabel);
    const encPref = encodeURIComponent(prefName || (window.prefData && window.prefData.notes) || '');
    const encArea = encodeURIComponent(areaName);

    const itemListElements = areaSpotsForSeo.map((sp, idxPos) => {
        const spotUrl = `${siteOrigin}/?region=${encRegion}&pref=${encPref}&area=${encArea}&spot=${encodeURIComponent(sp.name)}`;
        const dEntry = getDict(sp);
        const spTags = getTags(sp);
        const placeItem = {
            "@type": "Place",
            "name": sp.name,
            "url": spotUrl
        };
        if (sp.lat != null && sp.lng != null) {
            placeItem.geo = {
                "@type": "GeoCoordinates",
                "latitude": parseFloat(sp.lat),
                "longitude": parseFloat(sp.lng)
            };
        }
        if (dEntry && (dEntry.addressRegion || dEntry.addressLocality)) {
            placeItem.address = {
                "@type": "PostalAddress",
                "addressCountry": "JP",
                "addressRegion": dEntry.addressRegion || prefName || "",
                "addressLocality": dEntry.addressLocality || ""
            };
        }
        if (spTags.length > 0) {
            placeItem.keywords = spTags.join(', ');
        }
        return {
            "@type": "ListItem",
            "position": idxPos + 1,
            "url": spotUrl,
            "name": sp.name,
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
    const areaKeywords = [...topAreaTags, ...areaLocalities];
    if (areaKeywords.length > 0) {
        jsonLd.keywords = areaKeywords.join(', ');
    }
    if (itemListElements.length > 0) {
        jsonLd.mainEntity = {
            "@type": "ItemList",
            "name": `${areaName}の釣りスポット一覧`,
            "numberOfItems": itemListElements.length,
            "itemListElement": itemListElements
        };
    }

    return { title, desc, mapAltText, jsonLd };
}
window.buildAreaSeoMeta = buildAreaSeoMeta;

function buildAreaSeoHtmlString(mainData, currentArea, areasData, spotsData) {
    if (!mainData || !currentArea) return '';
    const regionName = typeof getRegionDisplayName === 'function' ? getRegionDisplayName() : '関東地方';
    const prefName = mainData.notes || '';
    const areaKey = `${currentArea.areaId}_${currentArea.individualId}`;
    const areaSpots = getZoomedSpotsForArea(areaKey, spotsData);
    const getTags = typeof window.getSpotTagsList === 'function' ? window.getSpotTagsList : () => [];
    const getDict = typeof window.getSpotDictionaryEntry === 'function' ? window.getSpotDictionaryEntry : () => null;

    let html = '';

    if (areaSpots.length > 0) {
        html += '<ul class="area-seo-spot-list">';
        areaSpots.forEach(spot => {
            const url = `/?region=${encodeURIComponent(regionName)}&pref=${encodeURIComponent(prefName)}&area=${encodeURIComponent(currentArea.name)}&spot=${encodeURIComponent(spot.name)}`;
            const dictEntry = getDict(spot);
            const spotTags = getTags(spot).slice(0, 3);

            const locText = dictEntry && dictEntry.addressLocality ? String(dictEntry.addressLocality).trim() : '';
            const waterText = dictEntry && dictEntry.waterName ? String(dictEntry.waterName).trim() : '';
            const subLoc = [locText, waterText && waterText !== spot.name ? waterText : ''].filter(Boolean).join('・');
            const descText = dictEntry && dictEntry.description ? String(dictEntry.description).trim() : '';

            html += '<li class="area-seo-spot-item">';
            html += '<div class="area-seo-spot-head">';
            html += `<a href="${url}" class="area-seo-spot-link">${safeAreaEscapeHtml(spot.name)}</a>`;
            if (subLoc) {
                html += `<span class="area-seo-spot-loc">${safeAreaEscapeHtml(subLoc)}</span>`;
            }
            html += '</div>';

            if (spotTags.length > 0 || descText) {
                html += '<div class="area-seo-spot-sub">';
                if (spotTags.length > 0) {
                    html += '<span class="area-seo-tags">';
                    spotTags.forEach(t => {
                        html += `<span class="area-seo-tag-chip">${safeAreaEscapeHtml(t)}</span>`;
                    });
                    html += '</span>';
                }
                if (descText) {
                    html += `<span class="area-seo-spot-desc">${safeAreaEscapeHtml(descText)}</span>`;
                }
                html += '</div>';
            }
            html += '</li>';
        });
        html += '</ul>';
    }

    const otherAreas = (Array.isArray(areasData) ? areasData : []).filter(a =>
        a && String(a.individualId) !== String(currentArea.individualId)
    );
    if (otherAreas.length > 0) {
        html += '<div class="area-seo-other-areas">';
        html += `<div class="area-seo-other-title">${safeAreaEscapeHtml(prefName)}の他の釣りエリア</div>`;
        html += '<div class="area-seo-other-links">';
        otherAreas.forEach(other => {
            const areaUrl = `/?region=${encodeURIComponent(regionName)}&pref=${encodeURIComponent(prefName)}&area=${encodeURIComponent(other.name)}`;
            html += `<a href="${areaUrl}" class="area-seo-other-pill" data-area-indiv-id="${safeAreaEscapeHtml(other.individualId)}">${safeAreaEscapeHtml(other.name)}</a>`;
        });
        html += '</div>';
        html += '</div>';
    }

    return html;
}
window.buildAreaSeoHtmlString = buildAreaSeoHtmlString;

// ★ AREA画面のスポット一覧描画（同一状態スキップ＋2段描画：名前＆tags先出し → 逆引き辞書はタイル後追い）
function renderAreaSeoSpotList(options = {}) {
    const detailsEl = document.getElementById('seo-spot-list') || document.querySelector('.seo-spot-list');
    const titleSpan = document.getElementById('seo-list-title');
    const container = document.getElementById('seo-link-container');
    if (!detailsEl || !titleSpan || !container) return;
    if (!window.prefData || !Array.isArray(window.areaData)) return;

    const indivId = typeof window.getCurrentAreaIndividualId === 'function'
        ? window.getCurrentAreaIndividualId()
        : (window.currentAreaId ? String(window.currentAreaId).split('_').pop() : null);

    const activeArea = window.areaData.find(a =>
        String(a.areaId + '_' + a.individualId) === String(window.currentAreaId) ||
        (indivId && String(a.individualId) === String(indivId))
    );
    if (!activeArea) return;

    const prefCode = String(window.currentPref || '').trim();
    const regionCode = window.currentRegion || 'KANTO';
    const dictKey = `${regionCode}_${prefCode}`;
    const hasDict = !!(window.prefDictionaryCache && window.prefDictionaryCache[dictKey]);
    const areaKey = `${activeArea.areaId}_${activeArea.individualId}`;
    const areaSpots = getZoomedSpotsForArea(areaKey, window.spotData);
    const renderKey = `area::${prefCode}::${areaKey}::${areaSpots.length}::${hasDict ? 'd1' : 'd0'}`;

    detailsEl.classList.add('is-area-mode');
    if (!detailsEl.open) {
        detailsEl.open = true;
        detailsEl.dataset.autoOpenedByArea = 'true';
    }

    // 同じ県・エリア・件数・辞書状態で既に描画済みならDOM再構築を0msスキップ
    if (!options.force && container.dataset.seoListKey === renderKey && container.innerHTML) {
        return;
    }

    titleSpan.textContent = `${activeArea.name}の釣りスポット一覧（全${areaSpots.length}件）`;
    container.innerHTML = buildAreaSeoHtmlString(window.prefData, activeArea, window.areaData, window.spotData);
    container.dataset.seoListKey = renderKey;

    container.querySelectorAll('.area-seo-other-pill').forEach(linkEl => {
        linkEl.addEventListener('click', (ev) => {
            if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
            ev.preventDefault();
            const targetIndivId = linkEl.dataset.areaIndivId;
            const targetArea = (window.areaData || []).find(a => String(a.individualId) === String(targetIndivId));
            if (!targetArea) return;
            if (window.prefData && typeof setIdealQuery === 'function') setIdealQuery('pref', window.prefData.notes);
            if (typeof setIdealQuery === 'function') {
                setIdealQuery('area', targetArea.name);
                setIdealQuery('spot', null);
            }
            window.currentAreaId = `${targetArea.areaId}_${targetArea.individualId}`;
            window.currentSpotId = null;
            selectArea(targetArea);
            if (typeof syncGuideSections === 'function') syncGuideSections();
        });
    });

    // 逆引き辞書が未取得なら、初期ロード中はベースタイル完了後（通常ブラウザ）／即座（ボットまたは遷移後）に取得して差し替え
    if (!options.skipDictFetch && prefCode && !hasDict && typeof window.loadPrefDictionaryJson === 'function') {
        const triggerDictFetch = () => {
            if (window.prefDictionaryCache && window.prefDictionaryCache[dictKey]) return;
            const isBot = typeof window.isSearchBot === 'function' && window.isSearchBot();
            window.loadPrefDictionaryJson(prefCode, { priority: isBot ? 'high' : 'low' }).then(dict => {
                if (!dict) return;
                const stillSameArea =
                    String(window.currentPref || '').trim() === prefCode &&
                    !window.currentSpotId &&
                    String(window.currentAreaId || '').trim() === areaKey;
                if (stillSameArea) {
                    renderAreaPickupSection({ force: true, skipDictFetch: true });
                    renderAreaSeoSpotList({ force: true, skipDictFetch: true });
                    if (typeof updateSeoMeta === 'function') updateSeoMeta();
                }
            });
        };

        const isBot = typeof window.isSearchBot === 'function' && window.isSearchBot();
        if (isBot || window._firstTileLoaded || typeof window.runAfterTileLoad !== 'function') {
            triggerDictFetch();
        } else {
            window.runAfterTileLoad(triggerDictFetch);
        }
    }
}
window.renderAreaSeoSpotList = renderAreaSeoSpotList;

// ==========================================
// ★ area_management：AREA画面の最優先ロード管理（spot_management / pref_management と同設計）
//   1. 選択県(select)の location_v2.json だけを取得し、県全体ズーム9を通さず1発でエリア座標へ drawLocation 直行
//   2. 名前＋tags＋エリア紹介文を0ms先行描画し、逆引き辞書は通常ブラウザではタイル後追い・ボット時は並列最優先
//   3. 選択県の天気・魚種・釣具店・他県ドットはタイル描画を邪魔せず裏並列で順次反映
// ==========================================
async function area_management(prefCode = window.currentPref, areaId = window.currentAreaId) {
    if (!prefCode || !areaId) return false;

    const regionCode = window.currentRegion || 'KANTO';
    window.currentPref = prefCode;
    window.currentAreaId = areaId;
    window.currentSpotId = null;
    window.prefLocationUrl = `/${regionCode}/${prefCode}_location.json`;
    window.prefWeatherUrl = `/data/${prefCode}_weather_v2.json`;
    window.prefInlandWeatherUrl = `/data/${prefCode}_InLandwhether.json`;
    window.fishUrl = `/${regionCode}/${prefCode}_fish.json`;
    window.prefShopUrl = `/${regionCode}/${prefCode}_shop.json`;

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

    // ---------- 1. 最優先：選択県(select)の location_v2.json だけ取得して対象エリアを確定 ----------
    window._isAreaBooting = true;
    try {
        if (typeof loadRegionCSV === 'function') {
            loadRegionCSV().catch(() => false);
        }
        if (typeof loadPrefectureSpots === 'function') {
            await loadPrefectureSpots(prefCode, 'select');
        }
        if (typeof loadLocationJSON === 'function') {
            await loadLocationJSON();
        }
    } finally {
        window._isAreaBooting = false;
    }

    const safeAreaId = String(areaId).trim();
    const area = (window.areaData || []).find(a =>
        `${a.areaId}_${a.individualId}` === safeAreaId ||
        safeAreaId.endsWith('_' + String(a.individualId)) ||
        String(a.individualId) === safeAreaId
    );
    if (!area) {
        console.error('area_management: 対象エリアが見つかりません:', prefCode, areaId);
        return false;
    }

    window.currentAreaId = `${area.areaId}_${area.individualId}`;
    window.currentSpotId = null;

    const targetLat = Number(area.lat);
    const targetLng = Number(area.lng);
    const targetZoom = Number(area.zoom || (window.prefData && window.prefData.zoom) || 11);

    // URLクエリ・エリア紹介文・スポット一覧（名前＋tags先行）・SEOメタを即座に確定
    if (window.prefData && typeof setIdealQuery === 'function') {
        setIdealQuery('pref', window.prefData.notes);
    }
    if (typeof setIdealQuery === 'function') {
        setIdealQuery('area', area.name);
        setIdealQuery('spot', null);
    }
    if (typeof syncGuideSections === 'function') {
        syncGuideSections();
    }
    if (typeof updateSeoMeta === 'function') {
        updateSeoMeta();
    }

    // ---------- 2. 地図を1発でエリア座標・ズームへ描画（ボット時のみ逆引き辞書も並列最優先） ----------
    const isBot = typeof window.isSearchBot === 'function' && window.isSearchBot();
    const botDictPromise = (isBot && typeof window.loadPrefDictionaryJson === 'function')
        ? window.loadPrefDictionaryJson(prefCode, { priority: 'high' }).then(dict => {
            if (dict && !window.currentSpotId && String(window.currentAreaId || '') === `${area.areaId}_${area.individualId}`) {
                renderAreaPickupSection({ force: true, skipDictFetch: true });
                renderAreaSeoSpotList({ force: true, skipDictFetch: true });
                if (typeof updateSeoMeta === 'function') updateSeoMeta();
            }
            return dict;
        })
        : Promise.resolve(null);

    const drawPromise = typeof drawLocation === 'function'
        ? drawLocation(area.name, targetLat, targetLng, targetZoom)
        : Promise.resolve();

    await Promise.all([drawPromise, botDictPromise]);
    if (mapExistedBefore && !window.isInitialMapLoad && typeof waitMapSettled === 'function') {
        await waitMapSettled();
    }

    // ---------- 3. ベースタイル完了後：AREA画面のUI・操作を有効化（重複selectAreaは呼ばない） ----------
    if (window.map) {
        window.map.invalidateSize(false);
    }
    showSpotsForArea(window.currentAreaId, { includeOtherPrefs: false });
    if (typeof disablePrefSwipe === 'function') disablePrefSwipe();
    enableAreaSwipe();
    enableAreaFreeZoomClick();
    phase1menu(window.currentAreaId);
    if (typeof renderSpotRanking === 'function') renderSpotRanking();
    if (typeof showRoadLayers === 'function') showRoadLayers();
    if (typeof renderCrowdImage === 'function') renderCrowdImage();
    saveMapState();

    // 戻るボタン表示＆ガード解除
    const backBtn = document.getElementById('map-back-btn');
    if (backBtn) {
        backBtn.style.display = 'block';
        backBtn.style.pointerEvents = 'auto';
        requestAnimationFrame(() => {
            backBtn.style.transition = 'opacity 0.4s ease';
            backBtn.style.opacity = '1';
        });
    }
    window.goBackGuard = false;

    // ---------- 4. 後続データ（辞書・天気・魚種・釣具店・他県ドット）をタイル完了後に裏並列で補完 ----------
    const areaGen = (window._areaBgGen = (window._areaBgGen || 0) + 1);
    const areaKeyNow = window.currentAreaId;
    const isStillActiveArea = () => (
        window._areaBgGen === areaGen &&
        String(window.currentPref || '') === String(prefCode) &&
        !window.currentSpotId &&
        String(window.currentAreaId || '') === String(areaKeyNow)
    );

    const runAreaDeferredTasks = () => {
        // 4-a. 通常ブラウザ時の逆引き辞書（低優先取得→到着後に一覧・メタ・JSON-LDへ差し替え）
        const dictKey = `${regionCode}_${prefCode}`;
        if (!isBot && !(window.prefDictionaryCache && window.prefDictionaryCache[dictKey]) && typeof window.loadPrefDictionaryJson === 'function') {
            window.loadPrefDictionaryJson(prefCode, { priority: 'low' }).then(dict => {
                if (dict && isStillActiveArea()) {
                    renderAreaPickupSection({ force: true, skipDictFetch: true });
                    renderAreaSeoSpotList({ force: true, skipDictFetch: true });
                    if (typeof updateSeoMeta === 'function') updateSeoMeta();
                }
            });
        }

        // 4-b. 選択県の天気v2取得 → メニューへ即時反映
        const weatherTask = typeof AddWeatherV2 === 'function'
            ? AddWeatherV2(prefCode, 'select')
            : (typeof AddWeather === 'function' ? AddWeather(prefCode, 'select') : Promise.resolve(0));
        weatherTask.then(() => {
            if (isStillActiveArea()) {
                phase1menu(window.currentAreaId);
            }
        }).catch(() => {});

        // 4-c. 選択県の魚種データ取得
        if (typeof loadFishDataAsync === 'function') {
            loadFishDataAsync(prefCode, window.fishUrl).catch(() => {});
        }

        // 4-d. 選択県の釣具店ドット取得 → 到着後に表示
        if (window.markerControl && typeof window.markerControl.preloadShop01 === 'function') {
            window.markerControl.preloadShop01(window.prefShopUrl).then(() => {
                if (isStillActiveArea() && !window.phase2Initialized) {
                    window.markerControl.showShop01(window.currentAreaId);
                }
            }).catch(() => {});
        }

        // 4-e. 通常ブラウザのみ：他県location先読み＋全県ドット生成＋境界エリアの隣県釣具店先読み
        if (!isBot) {
            if (typeof loadPrefectureSpots === 'function') {
                loadPrefectureSpots(prefCode, 'other')
                    .then(() => loadPrefectureSpots(prefCode, 'all'))
                    .then(() => {
                        if (!window.currentSpotId && typeof showAllRegionSpots === 'function') {
                            return showAllRegionSpots().then(() => {
                                if (!window.currentSpotId && typeof showPrefSpots === 'function') {
                                    showPrefSpots();
                                }
                            });
                        }
                    })
                    .catch(() => {});
            }
            const selectGenNow = window._selectAreaGen || 0;
            scheduleCrossPrefAdjacentShopsPreload(area, selectGenNow);
        }
    };

    if (window._firstTileLoaded || typeof window.runAfterTileLoad !== 'function') {
        runAreaDeferredTasks();
    } else {
        window.runAfterTileLoad(runAreaDeferredTasks);
    }

    return true;
}
window.area_management = area_management;

function buildAreaGraphFromGrid(areas) {

    const gridMap = {};
    const graph = {};

    // 座標 → エリア
    areas.forEach(row => {
        if (row.squareX == null || row.squareY == null) return;
        gridMap[row.squareX + "," + row.squareY] = row;
    });

    // 隣接構築
    areas.forEach(row => {

        if (row.squareX == null || row.squareY == null) return;

        const x = row.squareX;
        const y = row.squareY;

        graph[row.name] = {
            up:    gridMap[x + "," + (y-1)]?.name || null,
            down:  gridMap[x + "," + (y+1)]?.name || null,
            left:  gridMap[(x-1) + "," + y]?.name || null,
            right: gridMap[(x+1) + "," + y]?.name || null
        };
    });

    // ★これが無かった
    window.areaGraph = graph;
}

// ==========================================
// ★ 県跨ぎエリアスワイプ接続定義（案1：往復対称6ペア・地理方角ベース）
//    ※将来 location_v2.json のエリアに crossLinks を持たせた場合はそちらを優先
// ==========================================
const CROSS_PREF_AREA_LINKS = {
    '臨海都心エリア': {
        east:  '東京湾内房エリア',
        south: '川崎横浜エリア'
    },
    '東京湾内房エリア': {
        west:  '臨海都心エリア',
        north: 'つくばエリア'
    },
    '三浦半島エリア': {
        east:  '南房総エリア'
    },
    '南房総エリア': {
        west:  '三浦半島エリア'
    },
    '川崎横浜エリア': {
        north: '臨海都心エリア'
    },
    '奥多摩八王子エリア': {
        south: '湘南西湘エリア'
    },
    '湘南西湘エリア': {
        north: '奥多摩八王子エリア'
    },
    'つくばエリア': {
        south: '東京湾内房エリア'
    },
    '銚子九十九里エリア': {
        north: '霞ヶ浦エリア'
    },
    '霞ヶ浦エリア': {
        south: '銚子九十九里エリア'
    }
};

// 既存グリッドの squareY 軸と緯度(lat)の向きを自動判定し、県内上下スワイプと県跨ぎ上下スワイプの向きを完全一致させる
function inferAreaSwipeNorthIsPositiveY() {
    const checkAreas = (areas) => {
        if (!Array.isArray(areas) || areas.length < 2) return null;
        let votesNorthPos = 0;
        let votesNorthNeg = 0;
        for (let i = 0; i < areas.length; i++) {
            const a = areas[i];
            if (!a || a.squareY == null || !Number.isFinite(Number(a.lat))) continue;
            for (let j = i + 1; j < areas.length; j++) {
                const b = areas[j];
                if (!b || b.squareY == null || !Number.isFinite(Number(b.lat))) continue;
                const dY = Number(b.squareY) - Number(a.squareY);
                const dLat = Number(b.lat) - Number(a.lat);
                if (dY === 0 || Math.abs(dLat) < 0.02) continue;
                if ((dY > 0 && dLat > 0) || (dY < 0 && dLat < 0)) {
                    votesNorthPos++;
                } else {
                    votesNorthNeg++;
                }
            }
        }
        if (votesNorthPos > votesNorthNeg) return true;
        if (votesNorthNeg > votesNorthPos) return false;
        return null;
    };

    const localRes = checkAreas(window.areaData);
    if (localRes !== null) return localRes;

    const v2Map = window.prefLocationV2 && typeof window.prefLocationV2 === 'object' ? window.prefLocationV2 : null;
    if (v2Map) {
        for (const entry of Object.values(v2Map)) {
            const res = checkAreas(entry && entry.areas);
            if (res !== null) return res;
        }
    }
    return true;
}

// 県跨ぎ遷移先の { prefCode, areaName, areaObj } を全県キャッシュから解決（未ロード時は他県を遅延取得）
async function resolveCrossPrefAreaTarget(currentArea, geoDir) {
    if (!currentArea || !geoDir) return null;

    const rawLink = (currentArea.crossLinks && currentArea.crossLinks[geoDir])
        || (CROSS_PREF_AREA_LINKS[currentArea.name] && CROSS_PREF_AREA_LINKS[currentArea.name][geoDir])
        || null;
    if (!rawLink) return null;

    const targetPrefHint = (typeof rawLink === 'object' && rawLink.pref) ? String(rawLink.pref).trim() : '';
    const targetAreaName = (typeof rawLink === 'string') ? rawLink.trim() : String(rawLink.area || '').trim();
    if (!targetAreaName) return null;

    const findInCache = () => {
        const v2Map = window.prefLocationV2 && typeof window.prefLocationV2 === 'object' ? window.prefLocationV2 : null;
        if (!v2Map) return null;
        if (targetPrefHint && v2Map[targetPrefHint]) {
            const entry = v2Map[targetPrefHint];
            const areaObj = (entry.areaByName && entry.areaByName[targetAreaName])
                || (Array.isArray(entry.areas) ? entry.areas.find(a => a && a.name === targetAreaName) : null);
            if (areaObj) {
                return { prefCode: targetPrefHint, areaName: targetAreaName, areaObj };
            }
        }
        for (const [prefCode, entry] of Object.entries(v2Map)) {
            if (!entry) continue;
            const areaObj = (entry.areaByName && entry.areaByName[targetAreaName])
                || (Array.isArray(entry.areas) ? entry.areas.find(a => a && a.name === targetAreaName) : null);
            if (areaObj) {
                return { prefCode, areaName: targetAreaName, areaObj };
            }
        }
        return null;
    };

    let matched = findInCache();
    if (!matched && typeof window.loadPrefectureSpots === 'function') {
        try {
            await window.loadPrefectureSpots(window.currentPref, 'other');
            matched = findInCache();
        } catch (err) {
            console.warn('他県エリアデータの読み込みスキップ:', err);
        }
    }
    return matched;
}

function enableAreaSwipe() {

    if (window._areaSwipeEnabled) return;

    let startX = 0;
    let startY = 0;
    let isMultiTouch = false;

    const el = window.map.getContainer();

    function onStart(e) {
        if (!e.touches || e.touches.length !== 1) {
            isMultiTouch = true;
            return;
        }
        isMultiTouch = false;
        const t = e.touches[0];
        startX = t.clientX;
        startY = t.clientY;
    }

    async function onEnd(e) {
        if (isMultiTouch) {
            if (!e.touches || e.touches.length === 0) isMultiTouch = false;
            return;
        }
        if (window.goBackGuard || window._isCrossPrefSwitching) return;
        if (!window.currentAreaId || window.currentSpotId || window.phase2Initialized) return;
        if (!e.changedTouches || !e.changedTouches.length) return;

        const t = e.changedTouches[0];

        const dx = t.clientX - startX;
        const dy = t.clientY - startY;

        if (Math.abs(dx) < 50 && Math.abs(dy) < 50) return;

        const id = window.currentAreaId?.split('_')[1];

        const currentArea = window.areaData.find(a =>
            String(a.individualId) === String(id)
        );

        if (!currentArea) return;

        if ((!window.areaGraph || !window.areaGraph[currentArea.name]) && Array.isArray(window.areaData) && window.areaData.length > 0) {
            buildAreaGraphFromGrid(window.areaData);
            if (window.currentPref) {
                window[`${window.currentPref}_areaGraph`] = window.areaGraph;
            }
        }
        const graph = window.areaGraph && window.areaGraph[currentArea.name];

        let nextName = null;
        let geoDir = null;

        if (Math.abs(dx) > Math.abs(dy)) {
            if (dx > 0) {
                nextName = graph ? graph.left : null;
                geoDir = 'west';
            } else {
                nextName = graph ? graph.right : null;
                geoDir = 'east';
            }
        } else {
            const northIsPositiveY = inferAreaSwipeNorthIsPositiveY();
            if (dy > 0) {
                nextName = graph ? graph.down : null;
                geoDir = northIsPositiveY ? 'north' : 'south';
            } else {
                nextName = graph ? graph.up : null;
                geoDir = northIsPositiveY ? 'south' : 'north';
            }
        }

        // ① 県内隣接エリアがあれば従来どおり県内移動
        if (nextName) {
            const nextArea = window.areaData.find(a => a.name === nextName);
            if (!nextArea) return;

            disableAreaSwipe();
            disableAreaFreeZoomClick();

            // 1. クエリを更新（日本語名notesを使用）
            if (window.prefData) setIdealQuery('pref', window.prefData.notes);
            setIdealQuery('area', nextArea.name);
            setIdealQuery('spot', null);

            // 2. システム変数を直接更新
            window.currentAreaId = nextArea.areaId + '_' + nextArea.individualId;
            window.currentSpotId = null;

            window.map.setMaxBounds(null);
            window.map.options.maxBoundsViscosity = 0;
            window.areaBounds = null;
            window.goBackGuard = true;
            selectArea(nextArea, { fromAreaSwipe: true });
            return;
        }

        // ② 県端の場合は県跨ぎ接続マップから隣県エリアを探索
        //    ★ flyTo中は県切替処理を一切走らせず、移動完了(moveend)後に県データ＆UIを切り替える
        const crossTarget = await resolveCrossPrefAreaTarget(currentArea, geoDir);
        if (!crossTarget || !crossTarget.prefCode || !crossTarget.areaObj) return;
        if (window.goBackGuard || window._isCrossPrefSwitching || !window.currentAreaId || window.currentSpotId || window.phase2Initialized) return;

        disableAreaSwipe();
        disableAreaFreeZoomClick();
        window._isCrossPrefSwitching = true;
        window.goBackGuard = true;

        const targetPrefCode = String(crossTarget.prefCode).trim();
        const targetAreaObj = crossTarget.areaObj;

        window.currentAreaId = `${targetAreaObj.areaId}_${targetAreaObj.individualId}`;
        window.currentSpotId = null;
        window.map.setMaxBounds(null);
        window.map.options.maxBoundsViscosity = 0;
        window.areaBounds = null;

        selectArea(targetAreaObj, {
            fromAreaSwipe: true,
            crossPrefCode: targetPrefCode,
            crossAreaName: crossTarget.areaName
        });
    }

    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchend', onEnd, { passive: true });

    window._areaSwipeStart = onStart;
    window._areaSwipeEnd = onEnd;

    window._areaSwipeEnabled = true;
}

function disableAreaSwipe() {

    if (!window._areaSwipeEnabled) return;

    const el = window.map.getContainer();

    el.removeEventListener('touchstart', window._areaSwipeStart);
    el.removeEventListener('touchend', window._areaSwipeEnd);

    window._areaSwipeEnabled = false;
}

function prefetchAround(area) {

    if (!window.map) return;

    // -------------------------
    // 防御（ここ重要）
    // -------------------------
    if (!area || typeof area !== 'object') return;
    if (area.lat == null || area.lng == null) return;
    if (isNaN(area.lat) || isNaN(area.lng)) return;

    const lat0 = Number(area.lat);
    const lng0 = Number(area.lng);

    const offsets = [
        [0, 0],
        [0.005, 0],
        [-0.005, 0],
        [0, 0.005],
        [0, -0.005]
    ];

    const bounds = window.map.getBounds();

    offsets.forEach(([dx, dy]) => {

        const lat = lat0 + dx;
        const lng = lng0 + dy;

        // 無効値ガード
        if (!isFinite(lat) || !isFinite(lng)) return;

        // Leaflet内部トリガー（キャッシュ目的）
        const temp = L.latLng(lat, lng);

        // 既存ロジック維持（安全呼び出し）
        window.map._getZoomSpan?.();

        // tileプリフェッチ目的
        window.map.panInsideBounds?.(bounds);
    });
}

// 任意座標から所属エリアを逆引きする共通ヘルパー（現在県内・最寄りスポット優先）
function resolveAreaFromLatLng(latLng) {
    if (!latLng) return null;
    const lat = Array.isArray(latLng) ? Number(latLng[0]) : Number(latLng.lat);
    const lng = Array.isArray(latLng) ? Number(latLng[1]) : Number(latLng.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

    const areas = Array.isArray(window.areaData) ? window.areaData : [];
    if (!areas.length) return null;

    const areaByKey = new Map();
    for (const a of areas) {
        if (a && a.areaId && a.individualId != null) {
            areaByKey.set(`${a.areaId}_${a.individualId}`, a);
        }
    }

    const calcDist = (tLat, tLng) => {
        if (typeof L !== 'undefined' && L.latLng) {
            return L.latLng(lat, lng).distanceTo(L.latLng(tLat, tLng));
        }
        const dLat = lat - tLat;
        const dLng = lng - tLng;
        return dLat * dLat + dLng * dLng;
    };

    const spots = Array.isArray(window.spotData) ? window.spotData : [];
    let nearestArea = null;
    let minDist = Infinity;

    for (const spot of spots) {
        if (!spot || !spot.areaId) continue;
        const matchedArea = areaByKey.get(String(spot.areaId).trim());
        if (!matchedArea) continue;
        const sLat = Number(spot.lat);
        const sLng = Number(spot.lng);
        if (!Number.isFinite(sLat) || !Number.isFinite(sLng)) continue;
        const dist = calcDist(sLat, sLng);
        if (dist < minDist) {
            minDist = dist;
            nearestArea = matchedArea;
        }
    }

    if (nearestArea) return nearestArea;

    minDist = Infinity;
    for (const area of areas) {
        const aLat = Number(area.lat);
        const aLng = Number(area.lng);
        if (!Number.isFinite(aLat) || !Number.isFinite(aLng)) continue;
        const dist = calcDist(aLat, aLng);
        if (dist < minDist) {
            minDist = dist;
            nearestArea = area;
        }
    }
    return nearestArea;
}
window.resolveAreaFromLatLng = resolveAreaFromLatLng;

// 任意座標から「全県横断」で最寄りスポットの所属県・エリアを逆引きする共通ヘルパー
function resolvePrefAndAreaFromLatLng(latLng) {
    if (!latLng) return null;
    const lat = Array.isArray(latLng) ? Number(latLng[0]) : Number(latLng.lat);
    const lng = Array.isArray(latLng) ? Number(latLng[1]) : Number(latLng.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

    const calcDist = (tLat, tLng) => {
        if (typeof L !== 'undefined' && L.latLng) {
            return L.latLng(lat, lng).distanceTo(L.latLng(tLat, tLng));
        }
        const dLat = lat - tLat;
        const dLng = lng - tLng;
        return dLat * dLat + dLng * dLng;
    };

    let best = null;
    let minDist = Infinity;

    const v2Map = window.prefLocationV2 && typeof window.prefLocationV2 === 'object' ? window.prefLocationV2 : null;
    if (v2Map && Object.keys(v2Map).length > 0) {
        for (const [prefCode, entry] of Object.entries(v2Map)) {
            if (!entry || !Array.isArray(entry.spots)) continue;
            for (const spot of entry.spots) {
                if (!spot || !spot.areaId || !spot.icon || !String(spot.icon).trim()) continue;
                const sLat = Number(spot.lat);
                const sLng = Number(spot.lng);
                if (!Number.isFinite(sLat) || !Number.isFinite(sLng)) continue;
                const dist = calcDist(sLat, sLng);
                if (dist < minDist) {
                    minDist = dist;
                    const areaKey = String(spot.areaId).trim();
                    const areaObj = (entry.areaMap && entry.areaMap[areaKey]) || null;
                    best = {
                        prefCode,
                        areaId: areaKey,
                        areaObj,
                        spot
                    };
                }
            }
        }
    }

    if (!best) {
        const localArea = resolveAreaFromLatLng(latLng);
        if (localArea) {
            return {
                prefCode: window.currentPref || localArea.areaId || '',
                areaId: `${localArea.areaId}_${localArea.individualId}`,
                areaObj: localArea,
                spot: null
            };
        }
    }

    return best;
}
window.resolvePrefAndAreaFromLatLng = resolvePrefAndAreaFromLatLng;

// 県跨ぎ遷移時にカメラを動かさず selectPrefecture(..., { skipCamera: true }) で県データのみ切り替える共通ヘルパー
async function switchPrefWithoutCamera(targetPrefCode) {
    const nextPref = String(targetPrefCode || '').trim();
    if (!nextPref || nextPref === String(window.currentPref || '').trim()) {
        return true;
    }
    const regionCode = window.currentRegion || 'KANTO';
    if (typeof window.selectPrefecture === 'function') {
        await window.selectPrefecture(`${regionCode}_${nextPref}`, null, { skipCamera: true });
        return String(window.currentPref || '') === nextPref;
    }
    return false;
}
window.switchPrefWithoutCamera = switchPrefWithoutCamera;

// 県切替後の window.spotData から対象スポットの最新オブジェクトを再取得
function findLoadedSpot(spot) {
    if (!spot || !Array.isArray(window.spotData)) return spot;
    return window.spotData.find(s =>
        (spot.areaId && String(s.areaId) === String(spot.areaId) && spot.individualId && String(s.individualId) === String(spot.individualId)) ||
        (spot.name && s.name === spot.name && (!spot.areaId || String(s.areaId) === String(spot.areaId)))
    ) || spot;
}
window.findLoadedSpot = findLoadedSpot;

// Area(Phase1)画面の任意座標タップでそのままPhase2(ズーム13)へ入るクリック制御（県跨ぎ直行対応）
function enableAreaFreeZoomClick() {
    if (!window.map) return;
    disableAreaFreeZoomClick();

    window._areaPhase1ClickHandler = async function(e) {
        if (window.goBackGuard || window._isCrossPrefSwitching) return;
        if (!window.currentAreaId || window.currentSpotId || window.phase2Initialized) return;

        const origTarget = e && e.originalEvent ? e.originalEvent.target : null;
        if (origTarget && typeof origTarget.closest === 'function') {
            if (origTarget.closest('#map-menu, #map-tool-bar, .map-ui-top, .leaflet-popup, .sns-sonar-fish-hit, .custom-text-marker, .pref-dot')) {
                return;
            }
        }

        const menu = document.getElementById('map-menu');
        if (menu && menu.style.display !== 'none' && e && e.originalEvent) {
            const rect = menu.getBoundingClientRect();
            const x = e.originalEvent.clientX;
            const y = e.originalEvent.clientY;
            if (rect.width > 0 && rect.height > 0 && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
                return;
            }
        }

        const tappedLatLng = e && e.latlng ? e.latlng : null;
        if (!tappedLatLng) return;

        // 全県横断でタップ座標の所属県・所属エリアを逆引き
        const resolved = resolvePrefAndAreaFromLatLng(tappedLatLng);
        if (resolved && resolved.prefCode && resolved.prefCode !== window.currentPref) {
            window._isCrossPrefSwitching = true;
            disableAreaFreeZoomClick();
            try {
                await switchPrefWithoutCamera(resolved.prefCode);
                const nextArea = (window.areaData || []).find(a => `${a.areaId}_${a.individualId}` === resolved.areaId)
                    || resolveAreaFromLatLng(tappedLatLng);
                if (nextArea) {
                    window.currentAreaId = `${nextArea.areaId}_${nextArea.individualId}`;
                    if (window.prefData && typeof setIdealQuery === 'function') {
                        setIdealQuery('pref', window.prefData.notes);
                        setIdealQuery('area', nextArea.name);
                        setIdealQuery('spot', null);
                    }
                    showSpotsForArea(window.currentAreaId);
                    if (typeof phase1menu === 'function') phase1menu(window.currentAreaId);
                    if (typeof syncGuideSections === 'function') syncGuideSections();
                }
            } finally {
                window._isCrossPrefSwitching = false;
            }
            selectSpot(tappedLatLng);
            return;
        }

        const resolvedArea = (resolved && resolved.areaObj) || resolveAreaFromLatLng(tappedLatLng);
        if (resolvedArea && resolvedArea.areaId && resolvedArea.individualId != null) {
            const nextAreaId = `${resolvedArea.areaId}_${resolvedArea.individualId}`;
            if (nextAreaId !== window.currentAreaId) {
                window.currentAreaId = nextAreaId;
                if (window.prefData && typeof setIdealQuery === 'function') {
                    setIdealQuery('pref', window.prefData.notes);
                    setIdealQuery('area', resolvedArea.name);
                    setIdealQuery('spot', null);
                }
                if (typeof phase1menu === 'function') phase1menu(window.currentAreaId);
                if (typeof syncGuideSections === 'function') syncGuideSections();
            }
        }

        disableAreaFreeZoomClick();
        selectSpot(tappedLatLng);
    };

    window.map.on('click', window._areaPhase1ClickHandler);
}

function disableAreaFreeZoomClick() {
    if (window.map && window._areaPhase1ClickHandler) {
        window.map.off('click', window._areaPhase1ClickHandler);
    }
    window._areaPhase1ClickHandler = null;
}
window.enableAreaFreeZoomClick = enableAreaFreeZoomClick;
window.disableAreaFreeZoomClick = disableAreaFreeZoomClick;

// 境界エリア滞在中のアイドル時に、接続先となる隣県の釣具店JSONだけ裏先読みしておく
function scheduleCrossPrefAdjacentShopsPreload(areaObj, selectGen) {
    if (window._crossShopPreloadTimer) {
        clearTimeout(window._crossShopPreloadTimer);
        window._crossShopPreloadTimer = null;
    }
    if (!areaObj || !areaObj.name || !window.markerControl || typeof window.markerControl.preloadShop01 !== 'function') return;
    const links = areaObj.crossLinks || CROSS_PREF_AREA_LINKS[areaObj.name];
    if (!links || typeof links !== 'object') return;

    window._crossShopPreloadTimer = setTimeout(() => {
        window._crossShopPreloadTimer = null;
        if (window._selectAreaGen !== selectGen || window.currentSpotId || window.phase2Initialized) return;
        const v2Map = window.prefLocationV2 && typeof window.prefLocationV2 === 'object' ? window.prefLocationV2 : null;
        if (!v2Map) return;

        const currentPref = String(window.currentPref || '').trim();
        const regionCode = window.currentRegion || 'KANTO';
        const targetPrefs = new Set();

        Object.values(links).forEach(raw => {
            if (!raw) return;
            if (typeof raw === 'object' && raw.pref) {
                const p = String(raw.pref).trim();
                if (p && p !== currentPref) targetPrefs.add(p);
                return;
            }
            const targetAreaName = String(typeof raw === 'string' ? raw : (raw.area || '')).trim();
            if (!targetAreaName) return;
            for (const [prefCode, entry] of Object.entries(v2Map)) {
                if (prefCode === currentPref || !entry) continue;
                if ((entry.areaByName && entry.areaByName[targetAreaName]) ||
                    (Array.isArray(entry.areas) && entry.areas.some(a => a && a.name === targetAreaName))) {
                    targetPrefs.add(prefCode);
                    break;
                }
            }
        });

        targetPrefs.forEach(prefCode => {
            const shopUrl = `/${regionCode}/${prefCode}_shop.json`;
            if (!window.markerControl.shop01Cache[shopUrl]) {
                window.markerControl.preloadShop01(shopUrl).catch(() => {});
            }
        });
    }, 600);
}

function selectArea(area, options = {}) {
    let areaObj = typeof area === 'string'
        ? window.areaData.find(a => a.name === area)
        : area;

    if (!areaObj && options && options.latLng) {
        areaObj = resolveAreaFromLatLng(options.latLng);
    }

    if (!areaObj) return;
    disableAreaFreeZoomClick();
    const selectGen = (window._selectAreaGen = (window._selectAreaGen || 0) + 1);
    const fromPhase2Return = !!(options && options.fromPhase2Return);
    const fromAreaSwipe = !!(options && options.fromAreaSwipe);
    const crossPrefCode = options && options.crossPrefCode ? String(options.crossPrefCode).trim() : '';
    const crossAreaName = options && options.crossAreaName ? String(options.crossAreaName) : '';
    const extraPromises = Array.isArray(options && options.extraPromises) ? options.extraPromises : [];
    const navGen = (options && options.navGen != null)
        ? options.navGen
        : (typeof window.lockBackNavigation === 'function' ? window.lockBackNavigation({ hideButton: true }) : 0);

    if (areaObj.areaId && areaObj.individualId) {
        window.currentAreaId = `${areaObj.areaId}_${areaObj.individualId}`;
    }
    window.currentSpotId = null;

    // Phase1では現在県以外のスポットテキストPaneを即座に非表示化（Phase2からの戻りやスワイプ時の残存＆負荷防止）
    if (typeof refreshAreaSpotMarkerStyles === 'function') {
        refreshAreaSpotMarkerStyles({ includeOtherPrefs: false, force: true });
    }

    // 県跨ぎスワイプ時は移動元のショップドットも先に隠してアニメーション中の負荷を抑える
    if (crossPrefCode && crossPrefCode !== String(window.currentPref || '').trim()) {
        if (typeof setActiveShop01Pane === 'function') setActiveShop01Pane('');
    }

    // エリアスワイプ時・Phase2復帰時はflyTo開始を阻害しないため、広域ドット更新は移動完了後へ回す
    if (!fromAreaSwipe && !fromPhase2Return && typeof showPrefSpots === 'function') {
        showPrefSpots();
    }
    
    window.map.stop();
    window.map.setMaxBounds(null);
    window.map.options.maxBoundsViscosity = 0;
    
    if (window.spotLayer) {
        window.map.removeLayer(window.spotLayer);
        window.spotLayer = null;
    }

    if (window.markerControl?.shop01Layer) {
        window.map.removeLayer(markerControl.shop01Layer);
        markerControl.shop01Layer = null;
    }
    
    // PREFからのフリー座標ズーム時のみ options.latLng を使用し、戻る時やメニュー選択時はエリア固定座標を使用
    let targetLat = Number(areaObj.lat);
    let targetLng = Number(areaObj.lng);
    if (!fromPhase2Return && options && options.latLng) {
        const optLat = Array.isArray(options.latLng) ? Number(options.latLng[0]) : Number(options.latLng.lat);
        const optLng = Array.isArray(options.latLng) ? Number(options.latLng[1]) : Number(options.latLng.lng);
        if (Number.isFinite(optLat) && Number.isFinite(optLng)) {
            targetLat = optLat;
            targetLng = optLng;
        }
    }

    const targetZoom = areaObj.zoom || (window.prefData && window.prefData.zoom) || 11;
    const center = window.map.getCenter();
    const isSameLoc = center && Math.abs(center.lat - targetLat) < 0.0001 && 
                      Math.abs(center.lng - targetLng) < 0.0001 && 
                      window.map.getZoom() === targetZoom;

    drawLocation(
        areaObj.name,
        targetLat,
        targetLng,
        targetZoom
    );
    
    // Phase2からの復帰時はメニューを一度消してちらつかせない
    if (!fromPhase2Return) {
        const menuEl = document.getElementById('map-menu');
        if (menuEl) menuEl.style.display = 'none';
    }

    const finalizeArea = async () => {
        let finalAreaObj = areaObj;

        // 県跨ぎスワイプ時はカメラ停止(moveend)後に県データ切替を単独実行し、flyToのカクつきを防ぐ
        if (crossPrefCode) {
            try {
                if (crossPrefCode !== String(window.currentPref || '').trim()) {
                    await switchPrefWithoutCamera(crossPrefCode);
                    if (typeof destroyAreaUI === 'function' && window._nearestClickRegistered) {
                        destroyAreaUI();
                    }
                    if (Array.isArray(window.areaData) && window.areaData.length > 0) {
                        buildAreaGraphFromGrid(window.areaData);
                        if (window.currentPref) {
                            window[`${window.currentPref}_areaGraph`] = window.areaGraph;
                        }
                    }
                }
            } catch (err) {
                console.error('県跨ぎエリアスワイプ県切替エラー:', err);
            } finally {
                window._isCrossPrefSwitching = false;
            }

            if (window._selectAreaGen !== selectGen || window.currentSpotId || window.phase2Initialized) return;

            finalAreaObj = (window.areaData || []).find(a => a.name === (crossAreaName || areaObj.name)) || areaObj;
            if (finalAreaObj && finalAreaObj.areaId && finalAreaObj.individualId != null) {
                window.currentAreaId = `${finalAreaObj.areaId}_${finalAreaObj.individualId}`;
            }
            window.currentSpotId = null;
            if (window.prefData && typeof setIdealQuery === 'function') {
                setIdealQuery('pref', window.prefData.notes);
            }
            if (typeof setIdealQuery === 'function') {
                setIdealQuery('area', finalAreaObj.name);
                setIdealQuery('spot', null);
            }
        }
        if (window._selectAreaGen !== selectGen || window.currentSpotId || window.phase2Initialized) return;

        window.map.invalidateSize(false);
        // Phase1は自県スポット名のみ表示（他県テキストPaneは完全非表示）
        showSpotsForArea(window.currentAreaId, { includeOtherPrefs: false });
        // 👇【ここに追加】県スワイプをOFFにしてから、エリアスワイプとフリー座標Phase2タップをONにする
        if (typeof disablePrefSwipe === 'function') disablePrefSwipe();
        enableAreaSwipe();
        enableAreaFreeZoomClick();
        phase1menu(window.currentAreaId);

        requestAnimationFrame(() => {
            if (window._selectAreaGen !== selectGen || window.currentSpotId || window.phase2Initialized) return;
            if (typeof syncGuideSections === 'function') {
                syncGuideSections();
            } else if (typeof openArea === 'function') {
                openArea(finalAreaObj.individualId);
            }

            requestAnimationFrame(() => {
                if (window._selectAreaGen !== selectGen || window.currentSpotId || window.phase2Initialized) return;
                if (fromPhase2Return) {
                    if (typeof showPrefSpots === 'function') showPrefSpots();
                    if (typeof renderCrowdImage === 'function') renderCrowdImage();
                }
                if (window.markerControl) {
                    markerControl.showShop01(window.currentAreaId);
                }

                showRoadLayers();
                saveMapState();
                scheduleCrossPrefAdjacentShopsPreload(finalAreaObj, selectGen);

                const waitTasks = [
                    ...extraPromises,
                    typeof window.waitTileLayerReady === 'function' ? window.waitTileLayerReady(window.gsiLayer, 1000) : Promise.resolve()
                ];
                if (typeof window.unlockBackNavigationWhenReady === 'function') {
                    window.unlockBackNavigationWhenReady({
                        gen: navGen,
                        showButton: true,
                        promises: waitTasks,
                        maxWaitMs: 2800
                    });
                } else {
                    window.goBackGuard = false;
                }
            });
        });
    };

    if (isSameLoc) {
        finalizeArea();
    } else {
        window.map.once('moveend', finalizeArea);
    }
}

function saveMapState() {

    // GSIが存在して、かつ現在マップに載っているかだけを見る
    const isOrt = !!(window.gsiLayer && window.map.hasLayer(window.gsiLayer));

    window.mapStateSnapshot = {
        isOrt: isOrt
    };
}

function isPhase2AreaSpotMode() {
    const mapContainer = (window.map && typeof window.map.getContainer === 'function')
        ? window.map.getContainer()
        : null;
    return !!(
        window.phase2Initialized ||
        window._isRestoringSpot ||
        (mapContainer && mapContainer.classList.contains('is-spot-mode'))
    );
}

// 県別スポットテキストPane（markerPane:600 のすぐ上、snsSonarPane:650 の下）を確保
function ensureAreaSpotPane(prefKey) {
    if (!window.map || !prefKey) return 'markerPane';
    const cleanPref = String(prefKey).trim();
    if (!cleanPref) return 'markerPane';
    const paneName = `areaSpotPane_${cleanPref}`;
    if (!window.map.getPane(paneName)) {
        const pane = window.map.createPane(paneName);
        pane.style.zIndex = 620;
    }
    window._areaSpotPanePrefs = window._areaSpotPanePrefs || new Set();
    window._areaSpotPanePrefs.add(cleanPref);
    return paneName;
}

// テキストマーカーの表示状態を県別Pane単位で0ms同期する
// Phase1（includeOtherPrefs: false）= 現在県のみ表示（他県Paneはdisplay:noneで完全非表示）
// Phase2（includeOtherPrefs: true ）= 自県opacity:1 ＋ 他県opacity:0.7で表示
function refreshAreaSpotMarkerStyles(options = {}) {
    if (!window.map) return;
    const activePref = String(window.currentPref || '').trim();
    const includeOtherPrefs = (options && typeof options.includeOtherPrefs === 'boolean')
        ? options.includeOtherPrefs
        : isPhase2AreaSpotMode();
    const force = !!(options && options.force);

    const stateKey = `${activePref}::${includeOtherPrefs ? 'p2' : 'p1'}`;
    if (!force && window._areaSpotStyleState === stateKey) return;

    if (window._areaSpotPanePrefs) {
        window._areaSpotPanePrefs.forEach(pKey => {
            const pane = window.map.getPane(`areaSpotPane_${pKey}`);
            if (!pane) return;
            const isCurrent = (!activePref || pKey === activePref);
            if (isCurrent) {
                if (pane.style.display !== '') pane.style.display = '';
                if (pane.style.opacity !== '1') pane.style.opacity = '1';
            } else if (includeOtherPrefs) {
                if (pane.style.display !== '') pane.style.display = '';
                if (pane.style.opacity !== '0.7') pane.style.opacity = '0.7';
            } else {
                if (pane.style.display !== 'none') pane.style.display = 'none';
            }
        });
    }
    window._areaSpotStyleState = stateKey;
}
window.refreshAreaSpotMarkerStyles = refreshAreaSpotMarkerStyles;

function createAreaSpotTextMarker(spot, fallbackPref) {
    const lat = Number(spot.lat);
    const lng = Number(spot.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

    let type = 'spot';
    if (spot.icon && spot.icon.startsWith('fish')) {
        const match = spot.icon.match(/fish\d+/);
        if (match) type = match[0];
    }

    const isFish = type.startsWith('fish');
    const resolvedPref = String(
        spot._prefCode ||
        (spot.areaId && String(spot.areaId).includes('_') ? String(spot.areaId).split('_')[0] : '') ||
        fallbackPref ||
        window.currentPref ||
        ''
    ).trim();

    const paneName = ensureAreaSpotPane(resolvedPref);

    const marker = L.marker([lat, lng], {
        pane: paneName,
        icon: L.divIcon({
            className: 'custom-text-marker',
            html: `<div class="spot-text ${type}">${spot.name}</div>`,
            iconSize: [0, 0],
            iconAnchor: [0, 0]
        }),
        zIndexOffset: isFish
            ? 600 + Math.floor(Math.random() * 50)
            : Math.floor(Math.random() * 500)
    });

    marker._spotData = spot;
    marker._prefCode = resolvedPref;
    spot.marker = marker;

    marker.on('click', async function (ev) {
        if (ev && ev.originalEvent && typeof L !== 'undefined' && L.DomEvent) {
            L.DomEvent.stopPropagation(ev.originalEvent);
        }
        if (window.goBackGuard || window._isCrossPrefSwitching) return;

        let targetSpot = spot;
        const spotPref = marker._prefCode;
        const inPhase2 = isPhase2AreaSpotMode();

        // 他県スポット名がタップされた場合：カメラを動かさずに県切替してからそのまま直行
        if (spotPref && spotPref !== String(window.currentPref || '').trim()) {
            window._isCrossPrefSwitching = true;
            try {
                await switchPrefWithoutCamera(spotPref);
                targetSpot = findLoadedSpot(spot);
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
                    showSpotsForArea(window.currentAreaId, { includeOtherPrefs: inPhase2 });
                    if (typeof phase1menu === 'function') phase1menu(window.currentAreaId);
                    if (typeof syncGuideSections === 'function') syncGuideSections();
                }
            } finally {
                window._isCrossPrefSwitching = false;
            }
        } else {
            targetSpot = findLoadedSpot(spot);
            // 自県内の別エリアスポットをPhase1でタップした場合も所属エリアを同期
            if (!window.phase2Initialized && targetSpot && targetSpot.areaId && String(targetSpot.areaId).trim() !== String(window.currentAreaId || '').trim()) {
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

        selectSpot(targetSpot);
    });

    return marker;
}

function showSpotsForArea(areaKey, options = {}) {
    if (!window.map) return;

    const currentPrefKey = String(window.currentPref || '').trim();
    const includeOtherPrefs = (options && typeof options.includeOtherPrefs === 'boolean')
        ? options.includeOtherPrefs
        : isPhase2AreaSpotMode();

    // 進行中の他県テキストスライスがあれば一旦キャンセル
    window._areaSpotBuildGen = (window._areaSpotBuildGen || 0) + 1;

    // =====================================================
    // ★ 変更点1: Phase1は自県のみ / Phase2のみロード済み他県のスポット名も表示
    // =====================================================
    const currentPrefSpots = (window.spotData || []).filter(s =>
        s && s.icon && String(s.icon).trim() !== ''
    );

    const otherPrefSpots = [];
    if (includeOtherPrefs) {
        const v2Map = window.prefLocationV2 && typeof window.prefLocationV2 === 'object' ? window.prefLocationV2 : null;
        if (v2Map) {
            for (const [prefCode, entry] of Object.entries(v2Map)) {
                if (prefCode === currentPrefKey || !entry || !Array.isArray(entry.spots)) continue;
                for (const s of entry.spots) {
                    if (s && s.icon && String(s.icon).trim() !== '') {
                        otherPrefSpots.push({ spot: s, prefCode });
                    }
                }
            }
        }
    }

    // =====================================================
    // ★ 変更点2: ズーム計算用（クリックされたエリアのみ抽出）
    // =====================================================
    const targetAreaSpots = (window.spotData || []).filter(s =>
        s.areaId === areaKey && s.icon && s.icon.trim() !== ''
    );

    if (!currentPrefSpots.length && !otherPrefSpots.length) {
        refreshAreaSpotMarkerStyles({ includeOtherPrefs, force: true });
        return;
    }

    if (!window.areaSpotLayer) {
        window.areaSpotLayer = L.layerGroup().addTo(window.map);
    } else if (!window.map.hasLayer(window.areaSpotLayer)) {
        window.areaSpotLayer.addTo(window.map);
    }

    // 外部で clearLayers() されていた場合はマーカー管理Mapも確実にリセット
    if (!window._areaSpotMarkerMap || window.areaSpotLayer.getLayers().length === 0) {
        window._areaSpotMarkerMap = new Map();
        window._areaSpotStyleState = null;
    }

    const makeKey = (spot, prefCode) => {
        const p = String(prefCode || spot._prefCode || (spot.areaId ? String(spot.areaId).split('_')[0] : '')).trim();
        const idPart = spot.individualId || spot.id || `${spot.lat}_${spot.lng}`;
        return `${p}::${spot.areaId || ''}::${idPart}::${spot.name || ''}`;
    };

    ensureAreaSpotPane(currentPrefKey);

    // 1. 自県スポットは即座に同期追加（未生成分のみ）
    currentPrefSpots.forEach(spot => {
        const key = makeKey(spot, currentPrefKey);
        const existing = window._areaSpotMarkerMap.get(key);
        if (existing) {
            existing._spotData = spot;
            spot.marker = existing;
            return;
        }
        const marker = createAreaSpotTextMarker(spot, currentPrefKey);
        if (!marker) return;
        window._areaSpotMarkerMap.set(key, marker);
        window.areaSpotLayer.addLayer(marker);
    });

    // 2. 他県スポットはPhase2時のみ、未生成分だけ4msスライスで非同期追加（県跨ぎ時も再利用）
    if (includeOtherPrefs && otherPrefSpots.length > 0) {
        const pendingOthers = [];
        for (const item of otherPrefSpots) {
            const key = makeKey(item.spot, item.prefCode);
            if (window._areaSpotMarkerMap.has(key)) continue;
            pendingOthers.push({ key, spot: item.spot, prefCode: item.prefCode });
        }

        if (pendingOthers.length > 0) {
            const buildGen = (window._areaSpotBuildGen = (window._areaSpotBuildGen || 0) + 1);
            let idxOther = 0;
            const addOtherSlice = () => {
                if (window._areaSpotBuildGen !== buildGen) return;
                if (!window.map || !window.areaSpotLayer || !window._areaSpotMarkerMap) return;
                if (!isPhase2AreaSpotMode() || window.currentSpotId) return;
                const start = performance.now();
                while (idxOther < pendingOthers.length && (performance.now() - start) < 4) {
                    const { key, spot, prefCode } = pendingOthers[idxOther++];
                    if (window._areaSpotMarkerMap.has(key)) continue;
                    const marker = createAreaSpotTextMarker(spot, prefCode);
                    if (!marker) continue;
                    window._areaSpotMarkerMap.set(key, marker);
                    window.areaSpotLayer.addLayer(marker);
                }
                refreshAreaSpotMarkerStyles({ includeOtherPrefs: true, force: true });
                if (idxOther < pendingOthers.length) {
                    requestAnimationFrame(addOtherSlice);
                }
            };
            requestAnimationFrame(addOtherSlice);
        }
    }

    window._areaSpotLayerPref = currentPrefKey;
    refreshAreaSpotMarkerStyles({ includeOtherPrefs, force: true });

    let minLat = Infinity, maxLat = -Infinity;
    let minLng = Infinity, maxLng = -Infinity;

    // 3. カメラの枠（Bounds）計算は【対象エリア】の座標だけを使って行う
    if (targetAreaSpots.length > 0) {
        targetAreaSpots.forEach(spot => {
            const lat = Number(spot.lat);
            const lng = Number(spot.lng);

            if (Number.isFinite(lat) && Number.isFinite(lng)) {
                minLat = Math.min(minLat, lat);
                maxLat = Math.max(maxLat, lat);
                minLng = Math.min(minLng, lng);
                maxLng = Math.max(maxLng, lng);
            }
        });

        // 最低限の広さを保証する余白計算
        const latBuffer = Math.max((maxLat - minLat) * 0.2, 0.05);
        const lngBuffer = Math.max((maxLng - minLng) * 0.2, 0.05);

        window.areaBounds = L.latLngBounds(
            [minLat - latBuffer, minLng - lngBuffer],
            [maxLat + latBuffer, maxLng + lngBuffer]
        );
    }
}

async function selectSpot(spotOrCoords) {
    if (!window.map) return;

    const mapCenter = window.map.getCenter();
    let targetLat = NaN;
    let targetLng = NaN;
    let targetName = '';
    let spotObj = null;

    if (Array.isArray(spotOrCoords) && spotOrCoords.length >= 2) {
        targetLat = Number(spotOrCoords[0]);
        targetLng = Number(spotOrCoords[1]);
    } else if (spotOrCoords && typeof spotOrCoords === 'object') {
        targetLat = Number(spotOrCoords.lat);
        targetLng = Number(spotOrCoords.lng);
        targetName = spotOrCoords.name || '';
        if ('zoom' in spotOrCoords || 'individualId' in spotOrCoords || 'areaId' in spotOrCoords) {
            spotObj = spotOrCoords;
        }
    } else if (mapCenter) {
        targetLat = Number(mapCenter.lat);
        targetLng = Number(mapCenter.lng);
    }

    if (!Number.isFinite(targetLat) || !Number.isFinite(targetLng)) {
        if (!mapCenter) return;
        targetLat = Number(mapCenter.lat);
        targetLng = Number(mapCenter.lng);
    }

    hideRoadLayers();

    const currentZoom = window.map.getZoom();

    if (currentZoom === 13 && !window._isRestoringSpot && spotObj) {
        if (typeof zoomToSpot !== 'function' && typeof window.ensureSpotLoader === 'function') {
            await window.ensureSpotLoader();
        }
        if (spotObj.zoom !== '') {
            if (typeof zoomToSpot === 'function') zoomToSpot(spotObj);
        } else {
            if (typeof showFishPopup === 'function') showFishPopup(spotObj);
        }
        return;
    }

    // Phase2遷移中は戻るボタン＆ピンチインをロックし、ズーム移動＋OSM2秒クロスフェード＋ドット準備完了まで待機
    const navGen = typeof window.lockBackNavigation === 'function'
        ? window.lockBackNavigation({ hideButton: true })
        : 0;
    window._selectSpotCompleted = false;

    if (window.markerControl) {
        markerControl.showShop02(window.currentAreaId);
    }
    if (window.phase1Group) {
        window.phase1Group.clearLayers();
    }

    if (!window.osmLayer) {
        window.osmLayer = L.tileLayer(
            window.TILE_URLS.osm,
            {
                attribution: '© OpenStreetMap contributors',
                className: 'osm-solid-layer',
                updateWhenIdle: false,
                updateWhenZooming: true,
                updateWhenDragging: true,
                keepBuffer: 4,
                fadeAnimation: false,
                opacity: 0,
                zIndex: 999 
            }
        ).addTo(window.map);
    } else {
        if (!window.map.hasLayer(window.osmLayer)) {
            window.osmLayer.addTo(window.map);
        }
        window.osmLayer.setZIndex(999);
        window.osmLayer.setOpacity(0);
    }

    const fadeGen = (window._tileFadeGen = (window._tileFadeGen || 0) + 1);
    let resolveOsmFade;
    const osmFadePromise = new Promise(resolve => { resolveOsmFade = resolve; });

    const doOsmFade = () => {
        if (window._tileFadeGen !== fadeGen) {
            resolveOsmFade();
            return;
        }
        const osmContainer = window.osmLayer ? window.osmLayer.getContainer() : null;
        const gsiContainer = window.gsiLayer ? window.gsiLayer.getContainer() : null;

        if (osmContainer) {
            osmContainer.style.transition = 'opacity 2s ease';
            window.osmLayer.setOpacity(1);

            if (gsiContainer && window.gsiLayer) {
                gsiContainer.style.transition = 'opacity 2s ease';
                window.gsiLayer.setOpacity(0);
            }
            setTimeout(() => {
                if (window._tileFadeGen === fadeGen && window.gsiLayer) {
                    window.gsiLayer.setZIndex(1);
                }
                resolveOsmFade();
            }, 2000);
        } else {
            resolveOsmFade();
        }
    };

    if (window.osmLayer.isLoading && window.osmLayer.isLoading()) {
        let isLoaded = false;
        window.osmLayer.once('load', () => {
            if (isLoaded || window._tileFadeGen !== fadeGen) return;
            isLoaded = true;
            doOsmFade();
        });
        setTimeout(() => {
            if (!isLoaded && window._tileFadeGen === fadeGen) {
                isLoaded = true;
                doOsmFade();
            }
        }, 1000);
    } else {
        requestAnimationFrame(doOsmFade);
    }

    window.map.setMaxBounds(null);
    window.map.options.maxBoundsViscosity = 0;

    // 👇【ここに追加】Phase2・スポット詳細ではエリアフリータップと両方のスワイプをOFFにする
    disableAreaFreeZoomClick();
    disableAreaSwipe();
    if (typeof disablePrefSwipe === 'function') disablePrefSwipe();

    window.map.stop();
    const center = window.map.getCenter();
    const isSameLoc = center && Math.abs(center.lat - targetLat) < 0.0001 && 
                      Math.abs(center.lng - targetLng) < 0.0001 && 
                      window.map.getZoom() === 13;

    drawLocation(targetName, targetLat, targetLng, 13);

    const finalizeSelectSpot = () => {
        window.map.invalidateSize(false);
        requestAnimationFrame(() => {
            // ★ ここで areaBounds の上書きを消し、純粋に県全体 (prefBounds) をセットする
            if (typeof enableDragForArea === 'function') enableDragForArea();
            
            enablePhase2(window.map);
            window.map.getContainer().classList.add('is-spot-mode');
            // ★ Phase2でのみ隣県スポット名テキストを表示展開する
            if (window.currentAreaId) {
                showSpotsForArea(window.currentAreaId, { includeOtherPrefs: true });
            }
            if (typeof syncGuideSections === 'function') syncGuideSections();
            window._isRestoringSpot = false;
            window._selectSpotCompleted = true;

            const waitTasks = [
                osmFadePromise,
                typeof window.waitTileLayerReady === 'function' ? window.waitTileLayerReady(window.osmLayer, 1000) : Promise.resolve()
            ];
            if (window._buildingRegionSpotsPromise && typeof window._buildingRegionSpotsPromise.then === 'function') {
                waitTasks.push(window._buildingRegionSpotsPromise);
            }
            if (typeof window.unlockBackNavigationWhenReady === 'function') {
                window.unlockBackNavigationWhenReady({
                    gen: navGen,
                    showButton: true,
                    promises: waitTasks,
                    maxWaitMs: 3200
                });
            } else {
                window.goBackGuard = false;
            }
        });
    };

    if (isSameLoc) {
        finalizeSelectSpot();
    } else {
        window.map.once('moveend', finalizeSelectSpot);
    }
}

// ロード済み全県スポット一覧を返す共通ヘルパー（Phase2での県跨ぎ先読み・最寄り・広域Bounds用）
function getAllLoadedSpotsForPhase2() {
    const v2Map = window.prefLocationV2 && typeof window.prefLocationV2 === 'object' ? window.prefLocationV2 : null;
    if (v2Map && Object.keys(v2Map).length > 0) {
        const result = [];
        for (const [prefCode, entry] of Object.entries(v2Map)) {
            if (!entry || !Array.isArray(entry.spots)) continue;
            for (const s of entry.spots) {
                if (!s || !s.icon || !String(s.icon).trim()) continue;
                if (!s._prefCode) s._prefCode = prefCode;
                result.push(s);
            }
        }
        if (result.length > 0) return result;
    }
    return Array.isArray(window.spotData) ? window.spotData : [];
}
window.getAllLoadedSpotsForPhase2 = getAllLoadedSpotsForPhase2;

// ロード済み全県スポットを包む広域ドラッグ枠（regionBounds）を計算・キャッシュ
function computeRegionDragBounds() {
    if (typeof L === 'undefined' || !L.latLngBounds) return null;
    const v2Count = (window.prefLocationV2 && typeof window.prefLocationV2 === 'object')
        ? Object.keys(window.prefLocationV2).length
        : 0;
    if (window.regionBounds && window.regionBounds.isValid() && window._regionBoundsPrefCount === v2Count && v2Count > 0) {
        return window.regionBounds;
    }
    const allSpots = getAllLoadedSpotsForPhase2();
    if (!allSpots.length) return window.prefBounds || null;

    let minLat = Infinity, maxLat = -Infinity;
    let minLng = Infinity, maxLng = -Infinity;
    for (const s of allSpots) {
        const lat = Number(s.lat);
        const lng = Number(s.lng);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
            if (lat < minLat) minLat = lat;
            if (lat > maxLat) maxLat = lat;
            if (lng < minLng) minLng = lng;
            if (lng > maxLng) maxLng = lng;
        }
    }
    if (!Number.isFinite(minLat) || !Number.isFinite(maxLat) || !Number.isFinite(minLng) || !Number.isFinite(maxLng)) {
        return window.prefBounds || null;
    }
    const latBuffer = Math.max((maxLat - minLat) * 0.08, 0.12);
    const lngBuffer = Math.max((maxLng - minLng) * 0.08, 0.12);
    const bounds = L.latLngBounds(
        [minLat - latBuffer, minLng - lngBuffer],
        [maxLat + latBuffer, maxLng + lngBuffer]
    );
    window.regionBounds = bounds;
    window._regionBoundsPrefCount = v2Count;
    return bounds;
}

function enableDragForArea() {
    // 県境を跨いで自由にドラッグできるよう、全県広域枠（未構築時はprefBounds）を適用する
    if (!window.map) return;
    const dragBounds = computeRegionDragBounds() || window.prefBounds;
    if (!dragBounds || !dragBounds.isValid()) {
        return;
    }
    
    window.map.dragging.enable();
    window.map.setMaxBounds(dragBounds);
    window.map.options.maxBoundsViscosity = 1.0;
}

function phase1menu(areaId) {

    window.substitute = null;

    const menu = document.getElementById("map-menu");
    const ul = menu?.querySelector("ul");
    if (!ul || !window.spotData) return;

    // ==========================================
    // ★ 修正1：メニュー項目の抽出（$で分割し、どれか1つでも含まれていればOK）
    // ==========================================
    const items = window.spotData
        .filter(s => {
            if (s.areaId !== areaId) return false;
            const typeParts = (s.type || "").split('$');
            return typeParts.includes("representative") || typeParts.includes("assistant");
        })
        .sort((a, b) => b.lat - a.lat);

    // ==========================================
    // ★ 修正2：補欠(substitute)の抽出（$で分割し、含まれているか判定）
    // ==========================================
    window.substitute = window.spotData.find(s => {
        if (s.areaId !== areaId) return false;
        const typeParts = (s.type || "").split('$');
        return typeParts.includes("substitute");
    }) || null;

    // =====================
    // リスト削除（スッキリ書き換え）
    // =====================
    const oldItems = ul.querySelectorAll('li');
    oldItems.forEach(el => el.remove());
    
    // =====================
    // リスト生成
    // =====================
    for (const s of items) {
        const li = createMenuItem(s);
        ul.appendChild(li);
    }

    // =====================
    // menu表示
    // =====================
    menu.style.display = items.length ? "block" : "none";
}

function createMenuItem(s) {

    const li = document.createElement("li");
    li.dataset.key = s.id || s.name;
    li.classList.add("menu-item");

    const top = document.createElement("div");
    top.className = "row-top";
    top.textContent = s.name;

    const bottom = document.createElement("div");
    bottom.className = "pref-weather";

    if (!s.whether) {
        bottom.textContent = "no data";
    } else {

        const raw = s.whether.hourly?.[0]?.weather;
        const w = formatAreaWeatherSafe(s.whether);
        if (!w) {
            bottom.textContent = "no data";
        } else {

        let icon = '';

        // =========================
        // 2時間刻み集計（prefと同一ロジック）
        // =========================
        if (Array.isArray(raw)) {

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

            const m = {};
            const a = {};

            for (let i = 0; i < raw.length; i++) {

                const r = raw[i];
                const code = Number(r?.[0]);
                const pop = Number(r?.[2]);

                if (!Number.isFinite(code)) continue;

                const adj = adjustCode(code, pop);
                const hour = i * 2;

                if (hour <= 12) {
                    m[adj] = (m[adj] || 0) + 1;
                } else if (hour >= 14 && hour <= 20) {
                    a[adj] = (a[adj] || 0) + 1;
                }
            }

            const pick = (map) => {
                let max = -1;
                let res = [];

                for (const k in map) {
                    const v = map[k];
                    const n = Number(k);

                    if (v > max) {
                        max = v;
                        res = [n];
                    } else if (v === max) {
                        res.push(n);
                    }
                }

                return res.length > 1
                    ? Math.round(res.reduce((s, x) => s + x, 0) / res.length)
                    : res[0];
            };

            const iconMorning = pick(m);
            const iconAfternoon = pick(a);

            const mIcon = iconMorning != null && typeof toWeatherIcon === 'function' ? toWeatherIcon(iconMorning) : '';
            const aIcon = iconAfternoon != null && typeof toWeatherIcon === 'function' ? toWeatherIcon(iconAfternoon) : '';

            icon = (mIcon && aIcon && mIcon !== aIcon)
                ? `${mIcon}<span class="unit-text">→</span>${aIcon}`
                : (mIcon || aIcon);
        }

        bottom.innerHTML = `
            <span class="col-icon">${icon}</span>

            <div class="col-temp">
                <span class="num-fixed">${w.temp}</span><span class="unit-text">°C</span>
            </div>

            <div class="col-label">
                <span class="unit-text">降水</span>
            </div>

            <div class="col-pop">
                <span class="num-fixed">${Math.min(w.pop, 99)}</span><span class="unit-text">%</span>
            </div>

            <div class="col-wind">
                <span class="num-fixed">${w.wind}</span><span class="unit-text">m/s</span>
            </div>
        `;
        }
    }

    li.appendChild(top);
    li.appendChild(bottom);

    li.addEventListener("click", () => {

        const spot = window.spotData.find(x =>
            (x.id || x.name) === li.dataset.key
        );

        if (!spot) return;

        selectSpot(spot);
    });

    return li;
}

let phase2Initialized = false;
let lastVisibleSet = new Set();
// -------------------------
// ★グローバルで管理
// -------------------------
let phase2Timer = null;
// ★ グローバルで引き戻し中のフラグを管理（無限ループ防止）
window._isSnappingBack = false;

// ドラッグ視界＋余白に入った他県データ（天気・魚種・釣具店）をバックグラウンド先読み（県切替は行わない）
function preloadAdjacentPrefsInView(map) {
    if (!map) return;
    const currentPref = String(window.currentPref || '').trim();
    const paddedBounds = map.getBounds().pad(0.5);
    const allSpots = getAllLoadedSpotsForPhase2();
    if (!allSpots.length) return;

    window._phase2PreloadedPrefs = window._phase2PreloadedPrefs || new Set();
    const regionCode = window.currentRegion || 'KANTO';
    const seenOtherPrefs = new Set();

    for (const s of allSpots) {
        const lat = Number(s.lat);
        const lng = Number(s.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        if (!paddedBounds.contains([lat, lng])) continue;
        const pCode = String(
            s._prefCode || (s.areaId && String(s.areaId).includes('_') ? String(s.areaId).split('_')[0] : '')
        ).trim();
        if (!pCode || pCode === currentPref || window._phase2PreloadedPrefs.has(pCode)) continue;
        seenOtherPrefs.add(pCode);
    }

    seenOtherPrefs.forEach(prefCode => {
        window._phase2PreloadedPrefs.add(prefCode);
        if (typeof AddWeatherV2 === 'function') {
            AddWeatherV2(prefCode, 'select').catch(() => {});
        }
        if (typeof loadFishDataForPref === 'function') {
            loadFishDataForPref(prefCode, `/${regionCode}/${prefCode}_fish.json`).catch(() => {});
        }
        if (window.markerControl && typeof window.markerControl.preloadShop01 === 'function') {
            window.markerControl.preloadShop01(`/${regionCode}/${prefCode}_shop.json`).catch(() => {});
        }
    });
}

// Phase2ドラッグ時の県跨ぎ判定（画面内他県スポット比率80%以上 ＆ 距離マージン3km以上 or 自県0件）
function evaluatePhase2CrossPrefSwitch(map) {
    if (!map) return null;
    const currentPref = String(window.currentPref || '').trim();
    if (!currentPref) return null;

    const viewBounds = map.getBounds();
    const center = map.getCenter();
    const allSpots = getAllLoadedSpotsForPhase2();
    if (!allSpots.length) return null;

    const countsByPref = {};
    const minDistByPref = {};
    let totalVisible = 0;

    for (const s of allSpots) {
        const lat = Number(s.lat);
        const lng = Number(s.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

        const pCode = String(
            s._prefCode || (s.areaId && String(s.areaId).includes('_') ? String(s.areaId).split('_')[0] : '')
        ).trim();
        if (!pCode) continue;

        const dist = center.distanceTo(L.latLng(lat, lng));
        if (minDistByPref[pCode] == null || dist < minDistByPref[pCode]) {
            minDistByPref[pCode] = dist;
        }

        if (viewBounds.contains([lat, lng])) {
            countsByPref[pCode] = (countsByPref[pCode] || 0) + 1;
            totalVisible++;
        }
    }

    if (totalVisible === 0) return null;

    let topOtherPref = null;
    let topOtherCount = 0;
    for (const [pCode, cnt] of Object.entries(countsByPref)) {
        if (pCode === currentPref) continue;
        if (cnt > topOtherCount) {
            topOtherCount = cnt;
            topOtherPref = pCode;
        }
    }

    if (!topOtherPref || topOtherCount === 0) return null;

    const currentVisibleCount = countsByPref[currentPref] || 0;
    const otherRatio = topOtherCount / totalVisible;

    // 条件①：画面内スポットの80%以上を移行先他県が占めていること
    if (otherRatio < 0.8) return null;

    // 条件②：自県スポットが画面内に残っている場合は、距離マージン3km以上踏み込んでいること
    if (currentVisibleCount > 0) {
        const currentNearestDist = minDistByPref[currentPref] != null ? minDistByPref[currentPref] : Infinity;
        const otherNearestDist = minDistByPref[topOtherPref] != null ? minDistByPref[topOtherPref] : Infinity;
        if ((currentNearestDist - otherNearestDist) < 3000) {
            return null;
        }
    }

    return topOtherPref;
}

function updateAreaBoundsForCurrentArea() {
    if (!window.currentAreaId || !Array.isArray(window.spotData)) return;
    const targetAreaSpots = window.spotData.filter(s => s.areaId === window.currentAreaId);
    if (!targetAreaSpots.length) return;

    let minLat = Infinity, maxLat = -Infinity;
    let minLng = Infinity, maxLng = -Infinity;

    targetAreaSpots.forEach(s => {
        const sLat = Number(s.lat);
        const sLng = Number(s.lng);
        if (Number.isFinite(sLat) && Number.isFinite(sLng)) {
            minLat = Math.min(minLat, sLat);
            maxLat = Math.max(maxLat, sLat);
            minLng = Math.min(minLng, sLng);
            maxLng = Math.max(maxLng, sLng);
        }
    });

    if (Number.isFinite(minLat) && Number.isFinite(maxLat) && Number.isFinite(minLng) && Number.isFinite(maxLng)) {
        const latBuffer = Math.max((maxLat - minLat) * 0.1, 0.02);
        const lngBuffer = Math.max((maxLng - minLng) * 0.1, 0.02);

        window.areaBounds = L.latLngBounds(
            [minLat - latBuffer, minLng - lngBuffer],
            [maxLat + latBuffer, maxLng + lngBuffer]
        );
    }
}

function enablePhase2(map) {
    if (!map) return;

    if (map._phase2Handler) {
        map.off('dragend', map._phase2Handler);
        map.off('moveend', map._phase2Handler);
    }
    
    const runPhase2 = () => {
        if (!window.phase2Initialized) return;

        if (window.phase2Timer) {
            clearTimeout(window.phase2Timer);
        }

        window.phase2Timer = setTimeout(async () => {
            if (!window.phase2Initialized) return;

            // ① 視界＋余白に入った隣県データ（天気・魚種・釣具店）をバックグラウンドで静かに先読み
            preloadAdjacentPrefsInView(map);

            // ② 8割ルール＋距離マージン3kmを満たすほど他県へ踏み込んだ場合、カメラを動かさず自動県切替
            if (window.map && window.map.getZoom() === 13 && !window._isCrossPrefSwitching && !window.goBackGuard) {
                const nextPrefCode = evaluatePhase2CrossPrefSwitch(map);
                if (nextPrefCode && nextPrefCode !== String(window.currentPref || '').trim()) {
                    window._isCrossPrefSwitching = true;
                    try {
                        await switchPrefWithoutCamera(nextPrefCode);
                        if (!window.phase2Initialized || window.currentSpotId) return;

                        const centerAfter = window.map.getCenter();
                        const resolvedNewArea = resolveAreaFromLatLng(centerAfter);
                        if (resolvedNewArea) {
                            window.currentAreaId = `${resolvedNewArea.areaId}_${resolvedNewArea.individualId}`;
                            window.currentSpotId = null;
                            if (window.prefData && typeof setIdealQuery === 'function') {
                                setIdealQuery('pref', window.prefData.notes);
                                setIdealQuery('area', resolvedNewArea.name);
                                setIdealQuery('spot', null);
                            }
                            updateAreaBoundsForCurrentArea();
                        }

                        if (typeof showSpotsForArea === 'function') showSpotsForArea(window.currentAreaId, { includeOtherPrefs: true });
                        if (typeof enableDragForArea === 'function') enableDragForArea();
                        if (typeof phase1menu === 'function') phase1menu(window.currentAreaId);
                        if (window.markerControl && typeof markerControl.showShop02 === 'function') {
                            markerControl.showShop02(window.currentAreaId);
                        }
                        if (typeof syncGuideSections === 'function') syncGuideSections();
                        if (typeof updateSeoMeta === 'function') updateSeoMeta();
                    } finally {
                        window._isCrossPrefSwitching = false;
                    }
                }
            }

            if (!window.phase2Initialized) return;

            // ③ 現在県内の所属エリア追従（自由移動しつつ現在座標からエリアをシームレス更新）
            if (window.map && window.map.getZoom() === 13 && Array.isArray(window.spotData) && window.spotData.length > 0) {
                const center = window.map.getCenter();
                const resolvedArea = resolveAreaFromLatLng(center);
                const nextAreaId = resolvedArea ? `${resolvedArea.areaId}_${resolvedArea.individualId}` : null;

                if (nextAreaId && nextAreaId !== window.currentAreaId) {
                    window.currentAreaId = nextAreaId;
                    window.currentSpotId = null;

                    if (window.prefData && typeof setIdealQuery === 'function') {
                        setIdealQuery('pref', window.prefData.notes);
                        setIdealQuery('area', resolvedArea.name);
                        setIdealQuery('spot', null);
                    }

                    updateAreaBoundsForCurrentArea();

                    if (typeof enableDragForArea === 'function') {
                        enableDragForArea();
                    }

                    if (typeof phase1menu === 'function') phase1menu(window.currentAreaId);
                    if (window.markerControl && typeof markerControl.showShop02 === 'function') {
                        markerControl.showShop02(window.currentAreaId);
                    }
                    if (typeof syncGuideSections === 'function') syncGuideSections();
                    if (typeof updateSeoMeta === 'function') updateSeoMeta();
                }
            }

            processSpotUtils(map);
            showNearestSpotName(map);
        }, 80);
    };

    map._phase2Handler = runPhase2;

    map.on('dragend', runPhase2);
    map.on('moveend', runPhase2);

    window.phase2Initialized = true; 
    
    runPhase2();

    removeCrowdImage();
}

function disablePhase2(map, options = {}) {
    if (!map) return;

    window.phase2Initialized = false;

    if (map._phase2Handler) {
        map.off('dragend', map._phase2Handler);
        map.off('moveend', map._phase2Handler);
        map._phase2Handler = null;
    }

    if (window.phase2Timer) {
        clearTimeout(window.phase2Timer);
    }

    window.lastVisibleSet = new Set();
    
    // ★ 追加：広域に戻る時に、プリロード済み履歴をリセットする
    window._preloadedSpots = new Set();

    const keepMenu = !!(options && options.keepMenu);
    if (keepMenu) {
        const menu = document.getElementById("map-menu");
        if (menu) menu.classList.remove("phase2-lock");
    } else {
        requestAnimationFrame(() => {
            const menu = document.getElementById("map-menu");
            if (menu) {
                menu.classList.remove("phase2-lock");
                menu.style.display = "none";
            }
        });
    }
}

function processSpotUtils(map) {
    if (!map) return;

    window._preloadedSpots = window._preloadedSpots || new Set();

    const bounds = map.getBounds().pad(0.5);

    // 画面内であり、ズームが設定されているスポットを全県対象で抽出（県境手前から先読み）
    const sourceSpots = getAllLoadedSpotsForPhase2();
    const visibleSpots = sourceSpots.filter(s => {
        const lat = Number(s.lat);
        const lng = Number(s.lng);
        return Number.isFinite(lat) && Number.isFinite(lng) && bounds.contains([lat, lng]) && s.zoom && s.zoom !== '';
    });

    if (!visibleSpots.length) return;

    // ★ トップ3に絞る制限を削除し、視界内の全スポットをプリロード対象にします

    for (const s of visibleSpots) {
        const prefPrefix = s._prefCode || (s.areaId ? String(s.areaId).split('_')[0] : '');
        const spotKey = `${prefPrefix}_${s.individualId || s.name}`;
        if (window._preloadedSpots.has(spotKey)) {
            continue; // 処理済みのものはスキップ
        }
        
        window._preloadedSpots.add(spotKey);

        const lat = Number(s.lat);
        const lng = Number(s.lng);

        if (Number.isNaN(lat) || Number.isNaN(lng)) continue;

        const typeParts = (s.type || '').split('$');
        let baseTileUrl;
        if (typeParts.includes('ort')) {
            baseTileUrl = window.TILE_URLS.ort;
        } else if (typeParts.includes('airphoto')) {
            baseTileUrl = window.TILE_URLS.airphoto;
        } else if (typeParts.includes('rinya')) {
            baseTileUrl = window.TILE_URLS.rinya;
        } else {
            baseTileUrl = window.TILE_URLS.photo;
        }

        // =====================================================
        // ★ 実際に飛ぶ先のズームレベルでキャッシュする処理は維持
        // =====================================================
        const isSpecial = typeParts.includes('special');
        // 14未満は14、それ以外は設定値のズーム
        const targetZoom = isSpecial ? 14 : (s.zoom < 14 ? 14 : s.zoom);
        const fetchZoom = Math.floor(targetZoom); 

        const n = Math.pow(2, fetchZoom);
        const baseUrl = baseTileUrl.replace('{z}', fetchZoom);

        const tileX = Math.floor((lng + 180) / 360 * n);
        const latRad = lat * Math.PI / 180;
        const tileY = Math.floor(
            (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * n
        );

        // 2x2プリロード（計4枚）
        for (let dx = 0; dx <= 1; dx++) {
            for (let dy = 0; dy <= 1; dy++) {
                const url = baseUrl
                    .replace('{x}', tileX + dx)
                    .replace('{y}', tileY + dy);

                const img = new Image();
                img.src = url;
            }
        }

        // メニュー入替は自県スポットのみ対象にする
        if (typeof swapWithSubstitute === 'function' && (!s._prefCode || s._prefCode === window.currentPref)) {
            swapWithSubstitute(s);
        }
    }
}
function swapWithSubstitute(spot) {

    const ul = document.querySelector("#map-menu ul");
    if (!ul) return;

    const lis = Array.from(ul.children).filter(li =>
        li.classList.contains("menu-item")
    );

    const targetLi = lis.find(li => {
        const top = li.querySelector(".row-top");
        return top?.textContent === spot.name;
    });

    if (!targetLi) return;

    targetLi.remove();

    // ★ここで必ず追加
    if (window.substitute) {
        const newLi = createMenuItem(window.substitute);
        ul.appendChild(newLi);
    }

    // ★最後に更新
    window.substitute = spot;
}

function showNearestSpotName(map) {

    const bounds = map.getBounds();
    const center = map.getCenter();

    const sourceSpots = getAllLoadedSpotsForPhase2();
    const visible = sourceSpots.filter(s => {
        const lat = Number(s.lat);
        const lng = Number(s.lng);
        return Number.isFinite(lat) && Number.isFinite(lng) && bounds.contains([lat, lng]);
    });

    if (!visible.length) return;

    let nearest = null;
    let minDist = Infinity;

    for (const s of visible) {

        const dLat = s.lat - center.lat;
        const dLng = s.lng - center.lng;

        const dist = dLat * dLat + dLng * dLng;

        if (dist < minDist) {
            minDist = dist;
            nearest = s;
        }
    }

    if (!nearest) return;

    let el = document.getElementById("nearest-spot");

    if (!el) {
        el = document.createElement("div");
        el.id = "nearest-spot";
        el.style.position = "fixed";
        el.style.bottom = "10px";
        el.style.left = "10px";
        el.style.background = "rgba(0,0,0,0.7)";
        el.style.color = "#fff";
        el.style.padding = "6px 10px";
        el.style.fontSize = "12px";
        el.style.zIndex = 9999;
        document.body.appendChild(el);
    }

    el.textContent = nearest.name;
    renderSub2Weather(nearest);
    
}

function renderSub2Weather(spot) {

    const container = document.querySelector(".map-ui-sub2");
    if (!container) return;

    container.style.display = "inline-flex";
    container.innerHTML = "";

    // ★ここを先に判定する
    if (!spot || !spot.whether) {
        container.style.display = "none";
        container.textContent = "";
        return;
    }

    const raw = spot.whether.hourly?.[0]?.weather;
    const w = formatAreaWeatherSafe(spot.whether);
    if (!w) {
        container.style.display = "none";
        container.textContent = "";
        return;
    }

    let icon = '';

    if (Array.isArray(raw)) {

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

        const m = {};
        const a = {};

        for (let i = 0; i < raw.length; i++) {

            const r = raw[i];
            const code = Number(r?.[0]);
            const pop = Number(r?.[2]);

            if (!Number.isFinite(code)) continue;

            const adj = adjustCode(code, pop);
            const hour = i * 2;

            if (hour <= 12) {
                m[adj] = (m[adj] || 0) + 1;
            } else if (hour >= 14 && hour <= 20) {
                a[adj] = (a[adj] || 0) + 1;
            }
        }

        const pick = (map) => {
            let max = -1;
            let res = [];

            for (const k in map) {
                const v = map[k];
                const n = Number(k);

                if (v > max) {
                    max = v;
                    res = [n];
                } else if (v === max) {
                    res.push(n);
                }
            }

            return res.length > 1
                ? Math.round(res.reduce((s, x) => s + x, 0) / res.length)
                : res[0];
        };

        const iconMorning = pick(m);
        const iconAfternoon = pick(a);

        const mIcon = iconMorning != null && typeof toWeatherIcon === 'function' ? toWeatherIcon(iconMorning) : '';
        const aIcon = iconAfternoon != null && typeof toWeatherIcon === 'function' ? toWeatherIcon(iconAfternoon) : '';

        icon = (mIcon && aIcon && mIcon !== aIcon)
            ? `${mIcon}<span>→</span>${aIcon}`
            : (mIcon || aIcon);
    }

    container.innerHTML = `
        <div class="sub2-weather">

            <span class="col-icon">${icon}</span>

            <div class="col-temp">最高気温
                <span class="num-fixed">${w.temp}</span><span class="unit-text">°C</span>
            </div>
            <div class="col-pop">降水確率
                <span class="num-fixed">${Math.min(w.pop, 99)}</span><span class="unit-text">%</span>
            </div>

            <div class="col-wind">最大風速
                <span class="num-fixed">${w.wind}</span><span class="unit-text">m/s</span>
            </div>

        </div>
    `;
}

function clearSub2Weather() {

    const container = document.querySelector(".map-ui-sub2");
    if (!container) return;

    container.innerHTML = "";
    container.style.display = "none";
}

// showFishPopup 〜 clearSpotUI は /js/spotLoader.js へ移動済み

// goBack は index.txt へ移動済み


// buildSpotRestoreObject は /js/spotLoader.js へ移動済み



// ==========================================
// 道路レイヤー管理 (非同期バックグラウンドロード ＆ 自動フェードイン版)
// ==========================================

// ★ CSSを一括制御するためのスタイルを動的に追加
const roadStyleEl = document.createElement('style');
roadStyleEl.innerHTML = `
    .road-motorway {
        stroke-width: var(--motorway-weight, 2px) !important;
    }
    .road-trunk {
        stroke-width: var(--trunk-weight, 1.5px) !important;
    }
`;
document.head.appendChild(roadStyleEl);

let roadLayerGroup = null;
let motorwayRenderer = null;
let trunkRenderer = null;

// JSONデータのメモリキャッシュ
let cachedMotorwayData = null;
let cachedTrunkData = null;
let roadDataPromise = null;
let roadRenderPromise = null;

window.isRoadReady = false;
window._isRoadLoading = false;
window._shouldShowRoad = false;
window._roadQueued = false;

function isSpotContextForRoad() {
    if (typeof window.isSpotScreen === 'function') return window.isSpotScreen();
    return !!(window.currentSpotId || new URLSearchParams(window.location.search).get('spot'));
}

function isPhase2ContextForRoad() {
    const mapContainer = (window.map && typeof window.map.getContainer === 'function')
        ? window.map.getContainer()
        : null;
    return !!(
        window.phase2Initialized ||
        window._isRestoringSpot ||
        (mapContainer && mapContainer.classList.contains('is-spot-mode'))
    );
}

function fetchRoadJsonWithRetry(url, retries = 1) {
    return fetch(url, { priority: 'low' }).then(r => {
        if (!r.ok) throw new Error('road JSON fetch failed: ' + r.status);
        return r.json();
    }).catch(err => {
        if (retries > 0) {
            return new Promise(resolve => setTimeout(resolve, 350))
                .then(() => fetchRoadJsonWithRetry(url, retries - 1));
        }
        throw err;
    });
}

// 道路JSONの取得のみ。読み込み中・読み込み済みなら既存Promise/データを再利用する（スポット画面では取得しない）。
window.loadRoadData = function() {
    if (isSpotContextForRoad()) return Promise.resolve(null);
    if (cachedMotorwayData && cachedTrunkData) return Promise.resolve([cachedMotorwayData, cachedTrunkData]);
    if (roadDataPromise) return roadDataPromise;
    const regionCode = window.currentRegion || 'KANTO';
    roadDataPromise = Promise.all([
        fetchRoadJsonWithRetry(`/${regionCode}/enc_motorway.json`, 1),
        fetchRoadJsonWithRetry(`/${regionCode}/enc_trunk.json`, 1)
    ]).then(([motorwayData, trunkData]) => {
        cachedMotorwayData = motorwayData || [];
        cachedTrunkData = trunkData || [];
        return [cachedMotorwayData, cachedTrunkData];
    }).catch(error => {
        roadDataPromise = null;
        console.warn('道路JSON取得スキップ:', error && error.message ? error.message : error);
        return null;
    });
    return roadDataPromise;
};

// 取得済みJSONから道路レイヤーを生成・描画する。
function renderRoadLayers(map) {
    if (!map || window.isRoadReady || isSpotContextForRoad()) return Promise.resolve();
    if (roadRenderPromise) return roadRenderPromise;
    window._isRoadLoading = true;
    if (!map.getPane('trunkPane')) {
        map.createPane('trunkPane');
        const pane = map.getPane('trunkPane');
        pane.style.zIndex = 401;
        pane.style.opacity = '0';
        pane.style.transition = 'opacity 2s ease';
    }
    if (!map.getPane('motorwayPane')) {
        map.createPane('motorwayPane');
        const pane = map.getPane('motorwayPane');
        pane.style.zIndex = 402;
        pane.style.filter = 'drop-shadow(2px 3px 4px rgba(0, 0, 0, 0.7))';
        pane.style.opacity = '0';
        pane.style.transition = 'opacity 2s ease';
    }
    trunkRenderer = L.svg({ pane: 'trunkPane', padding: 1.5 });
    motorwayRenderer = L.svg({ pane: 'motorwayPane', padding: 1.5 });
    roadLayerGroup = L.layerGroup();

    roadRenderPromise = window.loadRoadData().then(data => {
        if (!data || !cachedMotorwayData || !cachedTrunkData || isSpotContextForRoad()) {
            window._isRoadLoading = false;
            roadRenderPromise = null;
            return;
        }
        return new Promise(resolve => {
            let mIdx = 0, tIdx = 0;
            function buildRoadSlice() {
                const start = performance.now();
                while (mIdx < cachedMotorwayData.length && (performance.now() - start) < 4) {
                    const item = cachedMotorwayData[mIdx++];
                    roadLayerGroup.addLayer(L.Polyline.fromEncoded(item.p, {
                        className: 'road-motorway', color: '#155934',
                        interactive: false, renderer: motorwayRenderer
                    }));
                }
                while (tIdx < cachedTrunkData.length && (performance.now() - start) < 4) {
                    const item = cachedTrunkData[tIdx++];
                    roadLayerGroup.addLayer(L.Polyline.fromEncoded(item.p, {
                        className: 'road-trunk', color: '#DCDCDC',
                        interactive: false, renderer: trunkRenderer
                    }));
                }
                if (mIdx < cachedMotorwayData.length || tIdx < cachedTrunkData.length) {
                    requestAnimationFrame(buildRoadSlice);
                } else {
                    window.isRoadReady = true;
                    window._isRoadLoading = false;
                    map.on('zoomend', updateRoadStyle);
                    if (window._shouldShowRoad && !isSpotContextForRoad() && !isPhase2ContextForRoad()) {
                        triggerRoadFadeIn();
                    }
                    resolve();
                }
            }
            requestAnimationFrame(buildRoadSlice);
        });
    }).catch(error => {
        window._isRoadLoading = false;
        roadRenderPromise = null;
        console.warn('道路レイヤー描画スキップ:', error && error.message ? error.message : error);
    });
    return roadRenderPromise;
}

// 準備完了後、レイヤーをマップに追加してフェードインする処理
function triggerRoadFadeIn() {
    if (!window.map || !window.isRoadReady || !roadLayerGroup) return;
    if (!window._shouldShowRoad || isSpotContextForRoad() || isPhase2ContextForRoad()) return;

    if (!window.map.hasLayer(roadLayerGroup)) {
        roadLayerGroup.addTo(window.map);
    }

    // 線の太さを先に更新
    const currentZoom = window.map.getZoom();
    const motorwayPane = window.map.getPane('motorwayPane');
    const trunkPane = window.map.getPane('trunkPane');

    if (motorwayPane && trunkPane && currentZoom <= 13.5) {
        const motorwayWeight = Math.max(1.0, 1.5 + (currentZoom - 10) * 0.8);
        const trunkWeight    = Math.max(0.5, 1 + (currentZoom - 10) * 0.5);

        motorwayPane.style.setProperty('--motorway-weight', motorwayWeight + 'px');
        trunkPane.style.setProperty('--trunk-weight', trunkWeight + 'px');
    }

    // DOMの反映を待ってから opacity を上げてフェードイン
    requestAnimationFrame(() => {
        requestAnimationFrame(() => {
            if (!window._shouldShowRoad || isSpotContextForRoad() || isPhase2ContextForRoad()) return;
            const latestZoom = window.map ? window.map.getZoom() : currentZoom;
            if (latestZoom <= 13.5) {
                if (motorwayPane) motorwayPane.style.opacity = '1';
                if (trunkPane) trunkPane.style.opacity = '0.5';
            }
        });
    });
}

function updateRoadStyle() {
    if (!window.map || !roadLayerGroup || !window.map.hasLayer(roadLayerGroup)) return;

    const motorwayPane = window.map.getPane('motorwayPane');
    const trunkPane = window.map.getPane('trunkPane');
    if (!motorwayPane || !trunkPane) return;

    if (!window._shouldShowRoad || isSpotContextForRoad() || isPhase2ContextForRoad()) {
        motorwayPane.style.opacity = '0';
        trunkPane.style.opacity = '0';
        return;
    }

    const currentZoom = window.map.getZoom();

    if (currentZoom <= 13.5) {
        const motorwayWeight = Math.max(1.0, 1.5 + (currentZoom - 10) * 0.8);
        const trunkWeight    = Math.max(0.5, 1.0 + (currentZoom - 10) * 0.5);

        motorwayPane.style.setProperty('--motorway-weight', motorwayWeight + 'px');
        trunkPane.style.setProperty('--trunk-weight', trunkWeight + 'px');

        motorwayPane.style.opacity = '1';
        trunkPane.style.opacity = '0.5'; 
    } else {
        motorwayPane.style.opacity = '0';
        trunkPane.style.opacity = '0';
    }
}

// ==========================================
// ★ Phase2復帰時などに「非表示のまま」バックグラウンドで道路データの取得・生成だけ進める関数
// ==========================================
window.preloadRoadLayers = function() {
    if (!window.map || window.isRoadReady || window._isRoadLoading || isSpotContextForRoad()) return;
    // 表示フラグ(_shouldShowRoad)は立てずに裏で取得・ポリライン生成のみ完了させる
    const runPreload = () => {
        if (!window.map || window.isRoadReady || window._isRoadLoading || isSpotContextForRoad()) return;
        return renderRoadLayers(window.map);
    };
    if (window._firstTileLoaded || typeof window.runAfterTileLoad !== 'function') {
        runPreload();
    } else {
        window.runAfterTileLoad(runPreload);
    }
};

// ==========================================
// ★ レイヤー自体の存在・表示状態のみで判定する関数（初回タイル優先版）
// ==========================================
window.showRoadLayers = function() {
    // ★ スポット詳細画面・Phase2画面では道路を表示しない
    if (isSpotContextForRoad() || isPhase2ContextForRoad()) {
        window._shouldShowRoad = false;
        return;
    }
    window._shouldShowRoad = true;
    if (!window.map) return;
    if (window.isRoadReady) {
        triggerRoadFadeIn();
    } else {
        if (window._roadQueued || window._isRoadLoading) return;
        window._roadQueued = true;
        // JSON取得は先行し、ベースタイル完了後のキューでは描画だけを行う
        const runRoad = () => {
            window._roadQueued = false;
            if (!window._shouldShowRoad || !window.map || isSpotContextForRoad() || isPhase2ContextForRoad()) return;
            return renderRoadLayers(window.map);
        };
        if (typeof window.runAfterTileLoad === 'function') {
            window.runAfterTileLoad(runRoad);
        } else {
            runRoad();
        }
    }
};

window.hideRoadLayers = function() {
    window._shouldShowRoad = false;
    if (!window.map || !roadLayerGroup) return;

    const motorwayPane = window.map.getPane('motorwayPane');
    const trunkPane = window.map.getPane('trunkPane');
    
    if (motorwayPane) motorwayPane.style.opacity = '0';
    if (trunkPane) trunkPane.style.opacity = '0';

    if (window.map.hasLayer(roadLayerGroup)) {
        window.map.removeLayer(roadLayerGroup);
    }
};

// ==========================================
// ★ ショップマーカー制御（旧 markerControl.js から移植）
// ==========================================
window.markerControl = {
    shop01Cache: {},
    shop01AreaCache: {},
    shop01PrefCache: {},
    shop01MarkersByPref: {},
    shop02MarkersByPref: {},
    allShops: [] // ★ 距離計算用に全店舗をここにプールする
};

function preloadShop01(url) {
    if (markerControl.shop01Cache[url]) return Promise.resolve();

    const urlPrefMatch = String(url || '').match(/\/([A-Za-z0-9-]+)_shop\.json/i);
    const fallbackPrefCode = urlPrefMatch ? urlPrefMatch[1] : String(window.currentPref || '').trim();

    return fetch(url)
        .then(res => {
            if (!res.ok) throw new Error("fetch失敗: " + res.status);
            return res.json();
        })
        .then(jsonData => {
            const parsed = jsonData.map(shop => {
                return {
                    group: shop.group || '',
                    name: shop.name || '',
                    lat: shop.lat !== undefined ? parseFloat(shop.lat) : NaN,
                    lng: shop.lng !== undefined ? parseFloat(shop.lng) : NaN,
                    notes: shop.notes || '',
                    icon: shop.icon || '',
                    areaId: (shop.areaId || '').toString().trim()
                };
            });

            // パースした店舗データを全店舗リストに合流
            markerControl.allShops = markerControl.allShops.concat(parsed);

            parsed.forEach(r => {
                const key = r.areaId;

                if (!markerControl.shop01AreaCache[key]) {
                    markerControl.shop01AreaCache[key] = [];
                }
                markerControl.shop01AreaCache[key].push(r);

                const prefKey = (key && key.includes('_') ? key.split('_')[0] : '') || fallbackPrefCode;
                if (prefKey) {
                    if (!markerControl.shop01PrefCache[prefKey]) {
                        markerControl.shop01PrefCache[prefKey] = [];
                    }
                    markerControl.shop01PrefCache[prefKey].push(r);
                }
            });

            markerControl.shop01Cache[url] = true;

            // ★ ロード完了時に「現在アクティブな県」と一致する場合だけ画面状態に応じてマーカーを描画
            const activePrefNow = String(window.currentPref || '').trim();
            if (window.currentAreaId && window.map && (!fallbackPrefCode || fallbackPrefCode === activePrefNow)) {
                const isSpotMode = window.map.getContainer().classList.contains('is-spot-mode');
                const zoom = window.map.getZoom();
                const isSpotDetail = zoom > 13 || (!!window.currentSpotId && zoom !== 13) || !!window.currentSpotBaseTile;

                if (isSpotDetail) {
                    // スポット詳細画面ではショップマーカーを表示しない（アクセス枠の最寄り店舗計算用データのみ保持）
                } else if (zoom === 13 && (isSpotMode || window.phase2Initialized)) {
                    showShop02(window.currentAreaId);
                } else if (!isSpotMode && !window.currentSpotId && zoom >= 9.5) {
                    showShop01(window.currentAreaId);
                }
            }
        })
        .catch(err => {
            console.error("Shopデータの読み込みエラー:", err);
        });
}

function ensureShop01Pane(prefKey) {
    if (!window.map || !prefKey) return 'markerPane';
    const paneName = `shop01Pane_${prefKey}`;
    if (!window.map.getPane(paneName)) {
        const pane = window.map.createPane(paneName);
        pane.style.zIndex = 600;
        pane.style.pointerEvents = 'none';
    }
    window._shop01PanePrefs = window._shop01PanePrefs || new Set();
    window._shop01PanePrefs.add(prefKey);
    return paneName;
}

function setActiveShop01Pane(activePrefKey) {
    if (!window.map || !window._shop01PanePrefs) return;
    window._shop01PanePrefs.forEach(pKey => {
        const pane = window.map.getPane(`shop01Pane_${pKey}`);
        if (!pane) return;
        const nextDisplay = (pKey === activePrefKey) ? '' : 'none';
        if (pane.style.display !== nextDisplay) {
            pane.style.display = nextDisplay;
        }
    });
}

// -----------------------
// phase1（県別Pane瞬間切替＋マーカー再利用＋4ms分割マウント）
// -----------------------
function showShop01(areaKey) {
    if (!window.map) return;

    const prefKey = String(
        window.currentPref ||
        (areaKey && String(areaKey).includes('_') ? String(areaKey).split('_')[0] : '')
    ).trim();

    const shops = (prefKey && markerControl.shop01PrefCache?.[prefKey]?.length)
        ? markerControl.shop01PrefCache[prefKey]
        : (markerControl.shop01AreaCache[areaKey] || []);

    if (!shops.length || !prefKey) {
        setActiveShop01Pane('');
        window._shop01Pref = null;
        return;
    }

    // phase1Groupに統合（外部の clearLayers() でPhase2/PREF遷移時に確実に一掃される互換性を維持）
    if (!window.phase1Group) {
        window.phase1Group = L.layerGroup().addTo(window.map);
    } else if (!window.map.hasLayer(window.phase1Group)) {
        window.phase1Group.addTo(window.map);
    }

    window._mountedShop01Prefs = window._mountedShop01Prefs || new Set();
    let hasAnyShop01 = false;
    window.phase1Group.eachLayer(layer => {
        if (layer.options && layer.options._shop01) hasAnyShop01 = true;
    });
    if (!hasAnyShop01) {
        window._mountedShop01Prefs.clear();
    }

    const paneName = ensureShop01Pane(prefKey);
    setActiveShop01Pane(prefKey);

    if (window._mountedShop01Prefs.has(prefKey)) {
        window._shop01Pref = prefKey;
        return;
    }

    let markers = markerControl.shop01MarkersByPref[prefKey];
    if (!Array.isArray(markers) || markers.length === 0) {
        markers = [];
        for (let i = 0; i < shops.length; i++) {
            const s = shops[i];
            if (isNaN(s.lat) || isNaN(s.lng)) continue;
            const marker = L.marker([s.lat, s.lng], {
                pane: paneName,
                icon: L.divIcon({
                    className: 'custom-shop-marker',
                    html: '<div class="shop-anchor"></div>',
                    iconSize: [0, 0],
                    iconAnchor: [0, 0]
                }),
                interactive: false
            });
            marker.options._shop01 = true;
            marker.options._shop01Pref = prefKey;
            markers.push(marker);
        }
        markerControl.shop01MarkersByPref[prefKey] = markers;
    }

    const buildGen = (window._shop01BuildGen = (window._shop01BuildGen || 0) + 1);
    let idx = 0;
    const mountSlice = () => {
        if (window._shop01BuildGen !== buildGen) return;
        if (!window.map || !window.phase1Group || !window.map.hasLayer(window.phase1Group)) return;
        if (window.phase2Initialized || window.currentSpotId || !window.currentAreaId) return;
        if (String(window.currentPref || '').trim() !== prefKey) return;

        const start = performance.now();
        while (idx < markers.length && (performance.now() - start) < 4) {
            const m = markers[idx++];
            if (!window.phase1Group.hasLayer(m)) {
                window.phase1Group.addLayer(m);
            }
        }
        if (idx < markers.length) {
            requestAnimationFrame(mountSlice);
        } else {
            window._mountedShop01Prefs.add(prefKey);
            window._shop01Pref = prefKey;
        }
    };
    requestAnimationFrame(mountSlice);
}

// -----------------------
// phase2（県別マーカー再利用＋4ms分割マウント）
// -----------------------
function showShop02(areaKey) {
    if (!window.map) return;

    const prefKey = String(
        window.currentPref ||
        (areaKey && String(areaKey).includes('_') ? String(areaKey).split('_')[0] : '')
    ).trim();

    const shops = (prefKey && markerControl.shop01PrefCache?.[prefKey]?.length)
        ? markerControl.shop01PrefCache[prefKey]
        : (markerControl.shop01AreaCache?.[areaKey] || []);

    if (!window.phase2Group) {
        window.phase2Group = L.layerGroup();
    }

    if (
        shops.length > 0 &&
        window._shop02Pref === prefKey &&
        window.map.hasLayer(window.phase2Group) &&
        window.phase2Group.getLayers().length > 0
    ) {
        return;
    }

    window.phase2Group.clearLayers();
    if (!shops.length || !prefKey) {
        window._shop02Pref = null;
        return;
    }

    if (!window.map.hasLayer(window.phase2Group)) {
        window.phase2Group.addTo(window.map);
    }

    let markers = markerControl.shop02MarkersByPref[prefKey];
    if (!Array.isArray(markers) || markers.length === 0) {
        markers = [];
        const groups = {};
        shops.forEach(shop => {
            if (isNaN(shop.lat) || isNaN(shop.lng)) return;
            const key = `${Math.round(shop.lat * 500)}_${Math.round(shop.lng * 500)}`;
            if (!groups[key]) groups[key] = [];
            groups[key].push(shop);
        });

        Object.values(groups).forEach(group => {
            const count = group.length;
            group.forEach((shop, i) => {
                let lat = shop.lat;
                let lng = shop.lng;
                if (count > 1) {
                    const angle = (i / count) * Math.PI * 2;
                    const offset = 0.001;
                    lat += Math.cos(angle) * offset;
                    lng += Math.sin(angle) * offset;
                }

                const displayName = shop.group && shop.group !== '個人商店' && shop.group !== 'shop'
                    ? shop.group 
                    : (shop.name || '');

                const html = `
                    <div class="shop-anchor"></div>
                    <div class="shop-text">${displayName}</div>
                `;
                
                const marker = L.marker([lat, lng], {
                    icon: L.divIcon({
                        className: 'custom-shop-marker',
                        html: html,
                        iconSize: [0, 0],
                        iconAnchor: [0, 0]
                    })
                });

                marker.bindPopup(() => {
                    const title = shop.group && shop.group !== '個人商店'
                        ? shop.group + ' ' + (shop.name || '')
                        : (shop.name || '');

                    const address = shop.notes || '';
                    const routeKeyword = `${title} ${address}`.trim();
                    const routeUrl = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(routeKeyword)}`;
                    const searchKeyword = `${title} ${address}`.trim();
                    const googleSearchUrl = `https://www.google.com/search?q=${encodeURIComponent(searchKeyword)}`;
                    const chatGptPrompt = `${title}（${address}）の営業時間や定休日、取り扱い商品などの詳細情報を教えて`;
                    const chatGptUrl = `https://chatgpt.com/?q=${encodeURIComponent(chatGptPrompt)}`;

                    return `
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
                });

                markers.push(marker);
            });
        });
        markerControl.shop02MarkersByPref[prefKey] = markers;
    }

    const buildGen = (window._shop02BuildGen = (window._shop02BuildGen || 0) + 1);
    let idx = 0;
    const mountSlice = () => {
        if (window._shop02BuildGen !== buildGen) return;
        if (!window.map || !window.phase2Group || !window.map.hasLayer(window.phase2Group)) return;
        if (String(window.currentPref || '').trim() !== prefKey) return;

        const start = performance.now();
        while (idx < markers.length && (performance.now() - start) < 4) {
            window.phase2Group.addLayer(markers[idx++]);
        }
        if (idx < markers.length) {
            requestAnimationFrame(mountSlice);
        } else {
            window._shop02Pref = prefKey;
        }
    };
    requestAnimationFrame(mountSlice);
}

// -----------------------
// icon
// -----------------------
function getIconId(raw) {
    if (!raw) return 'default';

    return raw
        .toString()
        .trim()
        .toLowerCase()
        .replace(/\s+/g, '-')
        .replace(/[^\w-]/g, '');
}

markerControl.preloadShop01 = preloadShop01;
markerControl.showShop01 = showShop01;
markerControl.showShop02 = showShop02;
markerControl.getIconId = getIconId;
