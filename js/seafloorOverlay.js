// ==========================================
// 擬似3D海底陰影（自然光源）＆ 0mフェード完全透過 ＆ 遠浅8分割対応 ＆ オーバースキャン60fps追従（seafloorOverlay.js v5）
//
// 入力データ:
//  - /${regionCode}/${prefCode}_coastline_0m.json : { c: [[lat,lng],...], p: [main0m, rock1, ...] }
//  - /${regionCode}/enc_depth20.json 〜 enc_depth200.json : [{ group, p }, ...]
//
// 描画仕様:
//  1. 0m海岸線・全小岩（沖磯/沈み根）〜 20m / 50m / 100m / 150m / 200m+ を
//     ハイブリッド距離変換（画面内FH-EDT ＋ 画面外ベクトル距離）で連続水深場 Z(x,y) [m] に統合。
//  2. 分離ガウス平滑化＋方向性ヒルシェード（北西光源＋急斜面陰影）により、
//     カケアガリや沖磯周りに自然な陰影のついた擬似3D海底を描画。
//  3. 0mラインから沖に向かって滑らかに不透明度を立ち上げることで、
//     0mからタイル画像（航空写真・波打ち際）が自然にフェード透過して3Dの底が見える表現を実現。
//  4. 20m → 50m → 100m → 150m → 200m+ へ段差なく連続的に暗く深まる配色。
//  5. 0m線は描かず、5m / 10m / 15m（0-20mの1/4・1/2・3/4）および 20m / 50m / 100m に
//     控えめな繊細ラインを Marching Squares で描画。
//  6. 表示中は既存のフラット等深線レイヤー（DepthMapController）を一時退避し、OFF時に自動復帰。
// ==========================================
(function (global) {
  'use strict';

  const PANE_NAME = 'seafloorOverlayPane';
  const PANE_Z_INDEX = 390; // tilePane(200)の上、markerPane(600)・魚種ピン(620/665)の下
  const DEPTH_LEVELS = [20, 50, 100, 150, 200];

  const coastCache = Object.create(null);
  const coastPromises = Object.create(null);
  const depthSetCache = Object.create(null);
  const depthSetPromises = Object.create(null);

  // ------------------------------------------
  // 既存 DepthMapController 取得（トップレベル const / window 両対応）
  // ------------------------------------------
  function getDepthMapController() {
    try {
      if (typeof DepthMapController !== 'undefined' && DepthMapController) {
        return DepthMapController;
      }
    } catch (e) {}
    return global.DepthMapController || null;
  }

  // ------------------------------------------
  // 2D Google Encoded Polyline (1e5) デコーダ
  // ------------------------------------------
  function decodePolyline2D(encoded) {
    if (!encoded || typeof encoded !== 'string') return [];
    const pts = [];
    let idx = 0;
    let lat = 0;
    let lng = 0;
    const len = encoded.length;

    while (idx < len) {
      let b;
      let shift = 0;
      let result = 0;
      do {
        b = encoded.charCodeAt(idx++) - 63;
        result |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20 && idx < len);
      lat += (result & 1) ? ~(result >> 1) : (result >> 1);

      shift = 0;
      result = 0;
      do {
        b = encoded.charCodeAt(idx++) - 63;
        result |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20 && idx < len);
      lng += (result & 1) ? ~(result >> 1) : (result >> 1);

      pts.push([lat * 1e-5, lng * 1e-5]);
    }
    return pts;
  }

  function calcBBox(coords) {
    let minLat = 90;
    let maxLat = -90;
    let minLng = 180;
    let maxLng = -180;
    for (let i = 0; i < coords.length; i++) {
      const la = coords[i][0];
      const ln = coords[i][1];
      if (la < minLat) minLat = la;
      if (la > maxLat) maxLat = la;
      if (ln < minLng) minLng = ln;
      if (ln > maxLng) maxLng = ln;
    }
    return [minLat, maxLat, minLng, maxLng];
  }

  function bboxIntersects(b, minLat, maxLat, minLng, maxLng) {
    return !(b[1] < minLat || b[0] > maxLat || b[3] < minLng || b[2] > maxLng);
  }

  function smoothstep(edge0, edge1, x) {
    const t = Math.max(0, Math.min(1, (x - edge0) / ((edge1 - edge0) || 1e-9)));
    return t * t * (3 - 2 * t);
  }

  // ------------------------------------------
  // データローダー（/${regionCode}/ 配下から直接取得・キャッシュ）
  // ------------------------------------------
  function loadPrefCoastline0m(prefCode, regionCode) {
    const cleanPref = String(prefCode || '').trim().toUpperCase();
    const cleanRegion = String(regionCode || 'KANTO').trim().toUpperCase();
    if (!cleanPref) return Promise.resolve(null);

    const key = `${cleanRegion}_${cleanPref}`;
    if (coastCache[key]) return Promise.resolve(coastCache[key]);
    if (coastPromises[key]) return coastPromises[key];

    const url = `/${cleanRegion}/${cleanPref}_coastline_0m.json`;
    coastPromises[key] = fetch(url)
      .then(res => {
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
        return res.json();
      })
      .then(raw => {
        if (!raw || !Array.isArray(raw.p) || raw.p.length === 0) {
          throw new Error(`Invalid coastline JSON: ${url}`);
        }
        const main0m = decodePolyline2D(raw.p[0]);
        if (main0m.length < 2) throw new Error(`Empty main coastline: ${url}`);

        const corners = Array.isArray(raw.c) ? raw.c : [];
        const landMask = main0m.concat(corners, [main0m[0]]);
        const landMaskBBox = calcBBox(landMask);

        const rocks = [];
        for (let i = 1; i < raw.p.length; i++) {
          const ring = decodePolyline2D(raw.p[i]);
          if (ring.length >= 3) {
            rocks.push({
              coords: ring,
              bbox: calcBBox(ring)
            });
          }
        }

        const parsed = {
          prefCode: cleanPref,
          regionCode: cleanRegion,
          main0m,
          mainBBox: calcBBox(main0m),
          landMask,
          landMaskBBox,
          rocks
        };
        coastCache[key] = parsed;
        return parsed;
      })
      .catch(err => {
        delete coastPromises[key];
        console.warn('seafloorOverlay: 0m海岸線データ取得失敗:', url, err);
        return null;
      });

    return coastPromises[key];
  }

  function parseDepthJson(raw, depthVal) {
    if (!Array.isArray(raw)) return null;
    const groupMap = Object.create(null);
    const allRings = [];

    for (let i = 0; i < raw.length; i++) {
      const item = raw[i];
      if (!item || typeof item.p !== 'string') continue;
      const pts = decodePolyline2D(item.p);
      if (pts.length < 3) continue;
      const bbox = calcBBox(pts);
      const ringObj = { coords: pts, bbox };
      allRings.push(ringObj);

      const gKey = item.group != null ? String(item.group) : `g_${i}`;
      if (!groupMap[gKey]) {
        groupMap[gKey] = {
          rings: [],
          bbox: [90, -90, 180, -180]
        };
      }
      const grp = groupMap[gKey];
      grp.rings.push(ringObj);
      if (bbox[0] < grp.bbox[0]) grp.bbox[0] = bbox[0];
      if (bbox[1] > grp.bbox[1]) grp.bbox[1] = bbox[1];
      if (bbox[2] < grp.bbox[2]) grp.bbox[2] = bbox[2];
      if (bbox[3] > grp.bbox[3]) grp.bbox[3] = bbox[3];
    }

    if (allRings.length === 0) return null;
    return {
      depth: depthVal,
      groups: Object.values(groupMap),
      allRings
    };
  }

  function loadAllDepthData(regionCode) {
    const cleanRegion = String(regionCode || 'KANTO').trim().toUpperCase();
    if (depthSetCache[cleanRegion]) return Promise.resolve(depthSetCache[cleanRegion]);
    if (depthSetPromises[cleanRegion]) return depthSetPromises[cleanRegion];

    depthSetPromises[cleanRegion] = Promise.all(
      DEPTH_LEVELS.map(d => {
        const url = `/${cleanRegion}/enc_depth${d}.json`;
        return fetch(url)
          .then(res => (res.ok ? res.json() : null))
          .then(raw => parseDepthJson(raw, d))
          .catch(() => null);
      })
    ).then(results => {
      const valid = results.filter(Boolean);
      if (valid.length === 0) {
        delete depthSetPromises[cleanRegion];
        return null;
      }
      valid.sort((a, b) => a.depth - b.depth);
      depthSetCache[cleanRegion] = valid;
      return valid;
    }).catch(err => {
      delete depthSetPromises[cleanRegion];
      console.warn('seafloorOverlay: 等深線データ群の取得失敗:', err);
      return null;
    });

    return depthSetPromises[cleanRegion];
  }

  // ------------------------------------------
  // 2D ユークリッド距離変換（Felzenszwalb-Huttenlocher Exact O(W*H) EDT）
  // ------------------------------------------
  const EDT_INF = 1e12;

  function edt1D(f, n, out, v, z) {
    let k = 0;
    v[0] = 0;
    z[0] = -1e18;
    z[1] = 1e18;

    for (let q = 1; q < n; q++) {
      let s;
      while (true) {
        const r = v[k];
        s = ((f[q] + q * q) - (f[r] + r * r)) / (2 * (q - r));
        if (s <= z[k]) {
          k--;
          if (k < 0) {
            k = 0;
            break;
          }
        } else {
          break;
        }
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = 1e18;
    }

    k = 0;
    for (let q = 0; q < n; q++) {
      while (z[k + 1] < q) k++;
      const r = v[k];
      const dq = q - r;
      out[q] = dq * dq + f[r];
    }
  }

  function computeEDT2D(seedMask, w, h, invertSeed) {
    const size = w * h;
    const maxDim = Math.max(w, h);
    const colIn = new Float64Array(h);
    const colOut = new Float64Array(h);
    const rowIn = new Float64Array(w);
    const rowOut = new Float64Array(w);
    const v = new Int32Array(maxDim);
    const z = new Float64Array(maxDim + 1);
    const tmp = new Float64Array(size);
    const dist = new Float32Array(size);

    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h; y++) {
        const isSeed = invertSeed ? !seedMask[y * w + x] : !!seedMask[y * w + x];
        colIn[y] = isSeed ? 0.0 : EDT_INF;
      }
      edt1D(colIn, h, colOut, v, z);
      for (let y = 0; y < h; y++) {
        tmp[y * w + x] = colOut[y];
      }
    }

    for (let y = 0; y < h; y++) {
      const rowOff = y * w;
      for (let x = 0; x < w; x++) {
        rowIn[x] = tmp[rowOff + x];
      }
      edt1D(rowIn, w, rowOut, v, z);
      for (let x = 0; x < w; x++) {
        const val = rowOut[x];
        dist[rowOff + x] = val >= EDT_INF * 0.5 ? 1e9 : Math.sqrt(val);
      }
    }
    return dist;
  }

  // ------------------------------------------
  // 画面外等深線対応：粗グリッド上の正確な最短距離（メートル）計算
  // ------------------------------------------
  function collectNearbySegmentsMeters(allRings, minLat, maxLat, minLng, maxLng, padDeg, cosLat) {
    const kx = 111320.0 * cosLat;
    const ky = 111320.0;
    const sMinLat = minLat - padDeg;
    const sMaxLat = maxLat + padDeg;
    const sMinLng = minLng - padDeg;
    const sMaxLng = maxLng + padDeg;
    const segs = [];

    for (let r = 0; r < allRings.length; r++) {
      const ring = allRings[r];
      if (!bboxIntersects(ring.bbox, sMinLat, sMaxLat, sMinLng, sMaxLng)) continue;
      const pts = ring.coords;
      for (let i = 1; i < pts.length; i++) {
        const p0 = pts[i - 1];
        const p1 = pts[i];
        const aLat = p0[0];
        const aLng = p0[1];
        const bLat = p1[0];
        const bLng = p1[1];
        if ((aLat < sMinLat && bLat < sMinLat) || (aLat > sMaxLat && bLat > sMaxLat)) continue;
        if ((aLng < sMinLng && bLng < sMinLng) || (aLng > sMaxLng && bLng > sMaxLng)) continue;
        segs.push(aLng * kx, aLat * ky, bLng * kx, bLat * ky);
      }
    }
    return segs;
  }

  function computeCoarseDistMeters(depthObj, gridLats, gridLngs, cw, ch, cosLat) {
    const minLat = Math.min(gridLats[0], gridLats[ch - 1]);
    const maxLat = Math.max(gridLats[0], gridLats[ch - 1]);
    const minLng = Math.min(gridLngs[0], gridLngs[cw - 1]);
    const maxLng = Math.max(gridLngs[0], gridLngs[cw - 1]);

    let segs = collectNearbySegmentsMeters(depthObj.allRings, minLat, maxLat, minLng, maxLng, 0.18, cosLat);
    if (segs.length === 0) {
      segs = collectNearbySegmentsMeters(depthObj.allRings, minLat, maxLat, minLng, maxLng, 0.48, cosLat);
    }

    const out = new Float32Array(cw * ch);
    if (segs.length === 0) {
      out.fill(25000);
      return out;
    }

    const kx = 111320.0 * cosLat;
    const ky = 111320.0;
    const segLen = segs.length;

    for (let cy = 0; cy < ch; cy++) {
      const py = gridLats[cy] * ky;
      const rowOff = cy * cw;
      for (let cx = 0; cx < cw; cx++) {
        const px = gridLngs[cx] * kx;
        let minD2 = 1e18;
        for (let i = 0; i < segLen; i += 4) {
          const ax = segs[i];
          const ay = segs[i + 1];
          const dx = segs[i + 2] - ax;
          const dy = segs[i + 3] - ay;
          const l2 = dx * dx + dy * dy;
          let t = 0;
          if (l2 > 0) {
            t = ((px - ax) * dx + (py - ay) * dy) / l2;
            if (t < 0) t = 0;
            else if (t > 1) t = 1;
          }
          const rx = px - (ax + t * dx);
          const ry = py - (ay + t * dy);
          const d2 = rx * rx + ry * ry;
          if (d2 < minD2) minD2 = d2;
        }
        out[rowOff + cx] = Math.sqrt(minD2);
      }
    }
    return out;
  }

  function sampleBilinear(grid, cw, ch, fx, fy) {
    const x0 = Math.min(cw - 2, Math.max(0, Math.floor(fx)));
    const y0 = Math.min(ch - 2, Math.max(0, Math.floor(fy)));
    const wx = fx - x0;
    const wy = fy - y0;
    const r0 = y0 * cw;
    const r1 = (y0 + 1) * cw;
    const top = grid[r0 + x0] + (grid[r0 + x0 + 1] - grid[r0 + x0]) * wx;
    const bot = grid[r1 + x0] + (grid[r1 + x0 + 1] - grid[r1 + x0]) * wx;
    return top + (bot - top) * wy;
  }

  // ------------------------------------------
  // 水深(0m〜220m) → 擬似3D海底ベースカラー LUT（段差なく徐々に深海へ暗くなる）
  // ------------------------------------------
  const MAX_LUT_DEPTH = 220.0;
  const DEPTH_LUT_SIZE = 512;
  const DEPTH_RGB_LUT = (function buildDepthRgbLUT() {
    const stops = [
      { z:   0.0, r:  90, g: 118, b: 130 }, // 0m   シックなスレート・シーグレー（護岸・砂浜から自然接続）
      { z:   1.5, r:  76, g: 106, b: 122 }, // 1.5m 落ち着いたスレートブルー（遠浅エリアでも品よく発色）
      { z:   4.5, r:  60, g:  92, b: 114 }, // 4.5m ダスティ・マリンブルー
      { z:  10.0, r:  44, g:  76, b: 102 }, // 10m  スチールネイビー
      { z:  20.0, r:  30, g:  59, b:  88 }, // 20m  落ち着いたマリンネイビー
      { z:  35.0, r:  23, g:  48, b:  76 }, // 35m  深みのあるコバルトスレート
      { z:  50.0, r:  18, g:  38, b:  66 }, // 50m  ダークインディゴ
      { z:  75.0, r:  13, g:  29, b:  55 }, // 75m  ペラジックネイビー
      { z: 100.0, r:  10, g:  22, b:  46 }, // 100m ディープミッドナイト
      { z: 150.0, r:   7, g:  16, b:  36 }, // 150m アビサルネイビー
      { z: 220.0, r:   5, g:  11, b:  26 }  // 200m+ 深海ブラックネイビー
    ];
    const lut = new Uint8ClampedArray(DEPTH_LUT_SIZE * 3);
    for (let i = 0; i < DEPTH_LUT_SIZE; i++) {
      const z = (i / (DEPTH_LUT_SIZE - 1)) * MAX_LUT_DEPTH;
      let s0 = stops[0];
      let s1 = stops[stops.length - 1];
      for (let j = 0; j < stops.length - 1; j++) {
        if (z >= stops[j].z && z <= stops[j + 1].z) {
          s0 = stops[j];
          s1 = stops[j + 1];
          break;
        }
      }
      const span = (s1.z - s0.z) || 1;
      const u = (z - s0.z) / span;
      const off = i * 3;
      lut[off]     = Math.round(s0.r + (s1.r - s0.r) * u);
      lut[off + 1] = Math.round(s0.g + (s1.g - s0.g) * u);
      lut[off + 2] = Math.round(s0.b + (s1.b - s0.b) * u);
    }
    return lut;
  })();

  // ------------------------------------------
  // 水深場の高速分離平滑化（陸地は常に0m固定）
  // ------------------------------------------
  function smoothSeaDepthField(zField, landSeed, gw, gh, passes) {
    const tmp = new Float32Array(gw * gh);
    for (let pass = 0; pass < passes; pass++) {
      // 横方向 [0.25, 0.5, 0.25]
      for (let y = 0; y < gh; y++) {
        const row = y * gw;
        for (let x = 0; x < gw; x++) {
          const idx = row + x;
          if (landSeed[idx]) {
            tmp[idx] = 0;
            continue;
          }
          const xm = x > 0 ? idx - 1 : idx;
          const xp = x < gw - 1 ? idx + 1 : idx;
          tmp[idx] = 0.25 * zField[xm] + 0.5 * zField[idx] + 0.25 * zField[xp];
        }
      }
      // 縦方向 [0.25, 0.5, 0.25]
      for (let y = 0; y < gh; y++) {
        const row = y * gw;
        const ymOff = (y > 0 ? y - 1 : 0) * gw;
        const ypOff = (y < gh - 1 ? y + 1 : gh - 1) * gw;
        for (let x = 0; x < gw; x++) {
          const idx = row + x;
          if (landSeed[idx]) {
            zField[idx] = 0;
            continue;
          }
          zField[idx] = 0.25 * tmp[ymOff + x] + 0.5 * tmp[idx] + 0.25 * tmp[ypOff + x];
        }
      }
    }
  }

  // ------------------------------------------
  // Marching Squares による繊細な等深線描画（5/10/15/20/50/100m）
  // ------------------------------------------
  const MS_TABLE = [
    [],
    [[3, 0]],
    [[0, 1]],
    [[3, 1]],
    [[1, 2]],
    [[3, 0], [1, 2]],
    [[0, 2]],
    [[3, 2]],
    [[2, 3]],
    [[0, 2]],
    [[0, 1], [2, 3]],
    [[1, 2]],
    [[1, 3]],
    [[0, 1]],
    [[3, 0]],
    []
  ];

  function interpEdge(edge, x, y, v0, v1, v2, v3, level) {
    let f;
    if (edge === 0) {
      f = (level - v0) / ((v1 - v0) || 1e-9);
      return [x + f, y];
    }
    if (edge === 1) {
      f = (level - v1) / ((v2 - v1) || 1e-9);
      return [x + 1, y + f];
    }
    if (edge === 2) {
      f = (level - v3) / ((v2 - v3) || 1e-9);
      return [x + f, y + 1];
    }
    f = (level - v0) / ((v3 - v0) || 1e-9);
    return [x, y + f];
  }

  function strokeContourLevel(ctx, field, gw, gh, level, scaleX, scaleY, offX, offY, strokeStyle, lineWidth, shadowStyle) {
    const path = new Path2D();
    let segCount = 0;

    for (let y = 0; y < gh - 1; y++) {
      const r0 = y * gw;
      const r1 = (y + 1) * gw;
      for (let x = 0; x < gw - 1; x++) {
        const v0 = field[r0 + x];
        const v1 = field[r0 + x + 1];
        const v2 = field[r1 + x + 1];
        const v3 = field[r1 + x];

        let idx = 0;
        if (v0 >= level) idx |= 1;
        if (v1 >= level) idx |= 2;
        if (v2 >= level) idx |= 4;
        if (v3 >= level) idx |= 8;
        if (idx === 0 || idx === 15) continue;

        let pairs = MS_TABLE[idx];
        if (idx === 5 || idx === 10) {
          const avg = 0.25 * (v0 + v1 + v2 + v3);
          if (idx === 5) {
            pairs = avg >= level ? [[0, 1], [2, 3]] : [[3, 0], [1, 2]];
          } else {
            pairs = avg >= level ? [[3, 0], [1, 2]] : [[0, 1], [2, 3]];
          }
        }

        for (let p = 0; p < pairs.length; p++) {
          const a = interpEdge(pairs[p][0], x, y, v0, v1, v2, v3, level);
          const b = interpEdge(pairs[p][1], x, y, v0, v1, v2, v3, level);
          path.moveTo((a[0] + 0.5) * scaleX + offX, (a[1] + 0.5) * scaleY + offY);
          path.lineTo((b[0] + 0.5) * scaleX + offX, (b[1] + 0.5) * scaleY + offY);
          segCount++;
        }
      }
    }

    if (segCount === 0) return;

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (shadowStyle) {
      ctx.strokeStyle = shadowStyle;
      ctx.lineWidth = lineWidth + 1.0;
      ctx.stroke(path);
    }
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
    ctx.stroke(path);
  }

  // ------------------------------------------
  // Canvas 描画ヘルパー
  // ------------------------------------------
  function traceRing(ctx, coords, map, originX, originY, scaleX, scaleY) {
    if (!coords || coords.length < 2) return;
    for (let i = 0; i < coords.length; i++) {
      const pt = map.latLngToLayerPoint(coords[i]);
      const px = (pt.x - originX) * scaleX;
      const py = (pt.y - originY) * scaleY;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
  }

  // ------------------------------------------
  // Leaflet カスタムレイヤー＆ステート
  // ------------------------------------------
  const state = {
    map: null,
    layer: null,
    canvas: null,
    coastData: null,
    depthList: null,
    activePref: '',
    activeRegion: 'KANTO',
    visible: false,
    pausedDepthController: false,
    rafId: null,
    workLandCanvas: null,
    workDepthCanvas: null,
    workColorCanvas: null
  };

  function ensurePane(map) {
    let pane = map.getPane(PANE_NAME);
    if (!pane) {
      pane = map.createPane(PANE_NAME);
      pane.style.zIndex = String(PANE_Z_INDEX);
      pane.style.pointerEvents = 'none';
      pane.style.opacity = '0';
      pane.style.transition = 'opacity 0.35s ease';
    }
    return pane;
  }

  function ensureWorkCanvas(propName, w, h) {
    let c = state[propName];
    if (!c) {
      c = document.createElement('canvas');
      state[propName] = c;
    }
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    return c;
  }

  // オーバースキャン比率（上下左右に60%ずつ広めに描き、ドラッグ中は再計算ゼロで60fpsピタッと追従）
  const OVERSCAN_RATIO = 0.60;
  const MAX_CANVAS_PIXELS = 9000000; // モバイルSafariのCanvasメモリ上限に対する安全マージン

  function createSeafloorLayerClass() {
    if (typeof L === 'undefined') return null;
    return L.Layer.extend({
      onAdd: function (map) {
        this._map = map;
        this._renderedZoom = null;
        this._renderedOrigin = null;
        this._renderedSize = null;
        this._renderedNW = null;

        const pane = ensurePane(map);
        if (!this._canvas) {
          const canvas = L.DomUtil.create('canvas', 'seafloor-overlay-canvas leaflet-zoom-animated');
          canvas.style.position = 'absolute';
          canvas.style.pointerEvents = 'none';
          canvas.style.transformOrigin = '0 0';
          this._canvas = canvas;
        }
        pane.appendChild(this._canvas);
        state.canvas = this._canvas;

        map.on('move', this._onMoveCheck, this);
        map.on('moveend', this._onMoveEndCheck, this);
        map.on('zoomend resize viewreset', this._scheduleForceDraw, this);
        map.on('zoomanim', this._onZoomAnim, this);
        this._scheduleForceDraw();
      },

      onRemove: function (map) {
        map.off('move', this._onMoveCheck, this);
        map.off('moveend', this._onMoveEndCheck, this);
        map.off('zoomend resize viewreset', this._scheduleForceDraw, this);
        map.off('zoomanim', this._onZoomAnim, this);
        if (state.rafId) {
          cancelAnimationFrame(state.rafId);
          state.rafId = null;
        }
        if (this._canvas && this._canvas.parentNode) {
          this._canvas.parentNode.removeChild(this._canvas);
        }
        this._renderedZoom = null;
        this._renderedOrigin = null;
        this._renderedSize = null;
        this._renderedNW = null;
        this._map = null;
      },

      _onZoomAnim: function (e) {
        if (!this._canvas || !this._map || !this._renderedNW) return;
        const scale = this._map.getZoomScale(e.zoom);
        const offset = this._map._latLngToNewLayerPoint(this._renderedNW, e.zoom, e.center).round();
        L.DomUtil.setTransform(this._canvas, offset, scale);
      },

      // 現在の表示枠が描画済みオーバースキャン領域の内側マージンに収まっているか判定
      _isViewportCovered: function (edgeMarginRatio) {
        const map = this._map;
        if (!map || this._renderedOrigin == null || this._renderedSize == null) return false;
        if (map.getZoom() !== this._renderedZoom) return false;

        const size = map.getSize();
        const vpTopLeft = map.containerPointToLayerPoint([0, 0]);
        const marginX = size.x * edgeMarginRatio;
        const marginY = size.y * edgeMarginRatio;

        const left = this._renderedOrigin.x + marginX;
        const top = this._renderedOrigin.y + marginY;
        const right = this._renderedOrigin.x + this._renderedSize.x - marginX;
        const bottom = this._renderedOrigin.y + this._renderedSize.y - marginY;

        return (
          vpTopLeft.x >= left &&
          vpTopLeft.y >= top &&
          (vpTopLeft.x + size.x) <= right &&
          (vpTopLeft.y + size.y) <= bottom
        );
      },

      // ドラッグ中：通常の範囲内なら完全ノーオペレーション（GPU追従のみ）。端の10%まで近づいた長距離ドラッグ時だけ先回り更新
      _onMoveCheck: function () {
        if (!state.visible || !this._map) return;
        if (this._isViewportCovered(0.10)) return;
        this._scheduleDraw();
      },

      // ドラッグ終了時：まだ余裕(22%以上)があれば再計算ゼロで維持し、端寄りなら中心へ再センタリング
      _onMoveEndCheck: function () {
        if (!state.visible || !this._map) return;
        if (this._isViewportCovered(0.22)) return;
        this._scheduleDraw();
      },

      _scheduleForceDraw: function () {
        this._renderedZoom = null;
        this._scheduleDraw();
      },

      _scheduleDraw: function () {
        if (state.rafId) cancelAnimationFrame(state.rafId);
        state.rafId = requestAnimationFrame(() => {
          state.rafId = null;
          this.redraw();
        });
      },

      redraw: function () {
        const map = this._map;
        const canvas = this._canvas;
        if (!map || !canvas || !state.visible || !state.coastData || !state.depthList) return;

        const size = map.getSize();
        const vw = Math.round(size.x);
        const vh = Math.round(size.y);
        if (vw <= 0 || vh <= 0) return;

        // 画面の2.2倍（上下左右+60%）のオーバースキャンキャンバスを構築
        const overX = Math.round(vw * OVERSCAN_RATIO);
        const overY = Math.round(vh * OVERSCAN_RATIO);
        const w = vw + overX * 2;
        const h = vh + overY * 2;

        const maxDprByMem = Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, w * h));
        const dpr = Math.max(1, Math.min(window.devicePixelRatio || 1, 2, maxDprByMem));

        const vpTopLeft = map.containerPointToLayerPoint([0, 0]);
        const originX = Math.round(vpTopLeft.x - overX);
        const originY = Math.round(vpTopLeft.y - overY);

        L.DomUtil.setPosition(canvas, L.point(originX, originY));
        this._renderedZoom = map.getZoom();
        this._renderedOrigin = L.point(originX, originY);
        this._renderedSize = L.point(w, h);
        this._renderedNW = map.layerPointToLatLng([originX, originY]);

        const pxW = Math.round(w * dpr);
        const pxH = Math.round(h * dpr);
        if (canvas.width !== pxW || canvas.height !== pxH) {
          canvas.width = pxW;
          canvas.height = pxH;
        }
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;

        renderSeafloorToCanvas(map, canvas, w, h, dpr, originX, originY, state.coastData, state.depthList);
      }
    });
  }

  // ------------------------------------------
  // メイン描画パイプライン（連続水深場 → 平滑化 → 擬似3D陰影 ＋ 0mフェード透過 → 等深線 → 陸地クリップ）
  // ------------------------------------------
  function renderSeafloorToCanvas(map, canvas, w, h, dpr, originX, originY, coastData, depthList) {
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // オーバースキャンキャンバスのさらに外側に6%の計算余白を取り、端での勾配途切れを防止
    const padPxX = Math.round(w * 0.06);
    const padPxY = Math.round(h * 0.06);
    const totalW = w + padPxX * 2;
    const totalH = h + padPxY * 2;
    const padOriginX = originX - padPxX;
    const padOriginY = originY - padPxY;

    // 計算グリッド（オーバースキャン2.2倍に合わせて長辺最大280px：1回約12〜20msでドラッグ中は再計算ゼロ）
    const MAX_GRID = 280;
    const gridScale = Math.min(1, MAX_GRID / Math.max(totalW, totalH));
    const gw = Math.max(40, Math.round(totalW * gridScale));
    const gh = Math.max(40, Math.round(totalH * gridScale));
    const sx = gw / totalW;
    const sy = gh / totalH;
    const gSize = gw * gh;

    // 余白込みバウンディングボックス
    const nw = map.layerPointToLatLng([padOriginX, padOriginY]);
    const se = map.layerPointToLatLng([padOriginX + totalW, padOriginY + totalH]);
    const minLat = Math.min(nw.lat, se.lat);
    const maxLat = Math.max(nw.lat, se.lat);
    const minLng = Math.min(nw.lng, se.lng);
    const maxLng = Math.max(nw.lng, se.lng);
    const centerLat = (minLat + maxLat) * 0.5;
    const cosLat = Math.cos(centerLat * Math.PI / 180);

    const metersWidth = (maxLng - minLng) * 111320.0 * cosLat;
    const metersHeight = (maxLat - minLat) * 111320.0;
    const mPerPxX = metersWidth / gw;
    const mPerPxY = metersHeight / gh;
    const metersPerGridPx = 0.5 * (mPerPxX + mPerPxY);

    // 画面内に交差する小岩を事前抽出
    const visibleRocks = [];
    for (let i = 0; i < coastData.rocks.length; i++) {
      const rk = coastData.rocks[i];
      if (bboxIntersects(rk.bbox, minLat, maxLat, minLng, maxLng)) {
        visibleRocks.push(rk);
      }
    }

    // 1. 陸地＋小岩（0mシード）をグリッドへラスタライズ
    const landCanvas = ensureWorkCanvas('workLandCanvas', gw, gh);
    const lctx = landCanvas.getContext('2d', { willReadFrequently: true });
    lctx.clearRect(0, 0, gw, gh);
    lctx.fillStyle = '#ffffff';
    lctx.strokeStyle = '#ffffff';
    lctx.lineWidth = 1.0;

    lctx.beginPath();
    traceRing(lctx, coastData.landMask, map, padOriginX, padOriginY, sx, sy);
    lctx.closePath();
    lctx.fill();

    lctx.beginPath();
    traceRing(lctx, coastData.main0m, map, padOriginX, padOriginY, sx, sy);
    lctx.stroke();

    for (let i = 0; i < visibleRocks.length; i++) {
      lctx.beginPath();
      traceRing(lctx, visibleRocks[i].coords, map, padOriginX, padOriginY, sx, sy);
      lctx.closePath();
      lctx.fill();
      lctx.stroke();
    }

    const landImg = lctx.getImageData(0, 0, gw, gh).data;
    const landSeed = new Uint8Array(gSize);
    let landCount = 0;
    for (let i = 0; i < gSize; i++) {
      if (landImg[i * 4 + 3] > 64) {
        landSeed[i] = 1;
        landCount++;
      }
    }
    if (landCount >= gSize) return;

    // 2. 各深度帯（20 / 50 / 100 / 150 / 200m）のマスクをラスタライズ
    const numLevels = depthList.length;
    const depthMasks = new Array(numLevels);
    const depthCounts = new Int32Array(numLevels);
    const dCanvas = ensureWorkCanvas('workDepthCanvas', gw, gh);
    const dctx = dCanvas.getContext('2d', { willReadFrequently: true });

    for (let li = 0; li < numLevels; li++) {
      const dObj = depthList[li];
      const mask = new Uint8Array(gSize);
      let hasGroup = false;
      dctx.clearRect(0, 0, gw, gh);
      dctx.fillStyle = '#ffffff';

      for (let g = 0; g < dObj.groups.length; g++) {
        const grp = dObj.groups[g];
        if (!bboxIntersects(grp.bbox, minLat, maxLat, minLng, maxLng)) continue;
        hasGroup = true;
        dctx.beginPath();
        for (let r = 0; r < grp.rings.length; r++) {
          traceRing(dctx, grp.rings[r].coords, map, padOriginX, padOriginY, sx, sy);
          dctx.closePath();
        }
        dctx.fill('evenodd');
      }

      if (hasGroup) {
        const imgData = dctx.getImageData(0, 0, gw, gh).data;
        for (let i = 0; i < gSize; i++) {
          if (!landSeed[i] && imgData[i * 4 + 3] > 64) {
            mask[i] = 1;
          }
        }
      }
      depthMasks[li] = mask;
    }

    // 厳密な入れ子保証：M200 ⊆ M150 ⊆ M100 ⊆ M50 ⊆ M20 ⊆ !Land
    for (let li = numLevels - 2; li >= 0; li--) {
      const curM = depthMasks[li];
      const deepM = depthMasks[li + 1];
      for (let i = 0; i < gSize; i++) {
        if (deepM[i] && !landSeed[i]) curM[i] = 1;
      }
    }
    for (let li = 0; li < numLevels; li++) {
      const m = depthMasks[li];
      let cnt = 0;
      for (let i = 0; i < gSize; i++) if (m[i]) cnt++;
      depthCounts[li] = cnt;
    }

    // 各ピクセルの所属深度バンド bandIdx を決定:
    //  -1: 陸地, 0: 0m..depth[0], 1: depth[0]..depth[1], ..., numLevels: depth[last]+
    const bandOf = new Int8Array(gSize);
    const bandHasPixels = new Uint8Array(numLevels + 1);
    for (let i = 0; i < gSize; i++) {
      if (landSeed[i]) {
        bandOf[i] = -1;
        continue;
      }
      let b = 0;
      for (let li = 0; li < numLevels; li++) {
        if (depthMasks[li][i]) b = li + 1;
        else break;
      }
      bandOf[i] = b;
      bandHasPixels[b] = 1;
    }

    // 3. 画面外等深線への粗グリッド座標（必要時のみ遅延算出）
    const cw = 14;
    const ch = Math.max(12, Math.round(cw * (gh / gw)));
    let coarseLats = null;
    let coarseLngs = null;
    const coarseCache = new Array(numLevels);

    function getCoarseDist(li) {
      if (coarseCache[li]) return coarseCache[li];
      if (!coarseLats) {
        coarseLats = new Float64Array(ch);
        coarseLngs = new Float64Array(cw);
        for (let cy = 0; cy < ch; cy++) {
          coarseLats[cy] = map.layerPointToLatLng([padOriginX, padOriginY + (cy / (ch - 1)) * totalH]).lat;
        }
        for (let cx = 0; cx < cw; cx++) {
          coarseLngs[cx] = map.layerPointToLatLng([padOriginX + (cx / (cw - 1)) * totalW, padOriginY]).lng;
        }
      }
      coarseCache[li] = computeCoarseDistMeters(depthList[li], coarseLats, coarseLngs, cw, ch, cosLat);
      return coarseCache[li];
    }

    // 4. 0m距離場 d0Meters（フェード透過および0m〜20m帯の計算に必須）
    const d0Meters = new Float32Array(gSize);
    if (landCount > 0) {
      const d0Px = computeEDT2D(landSeed, gw, gh, false);
      for (let i = 0; i < gSize; i++) {
        d0Meters[i] = d0Px[i] * metersPerGridPx;
      }
    } else {
      d0Meters.fill(2500);
    }

    // 5. 各アクティブバンドについて連続水深 Z(x, y) [m] を計算
    const zField = new Float32Array(gSize);

    for (let b = 0; b <= numLevels; b++) {
      if (!bandHasPixels[b]) continue;

      // 最深帯（例: 200m以深）
      if (b === numLevels) {
        const prevIdx = numLevels - 1;
        const baseDepth = depthList[prevIdx].depth;
        const localIn = depthCounts[prevIdx] < gSize
          ? computeEDT2D(depthMasks[prevIdx], gw, gh, true)
          : null;
        const coarsePrev = getCoarseDist(prevIdx);

        for (let y = 0; y < gh; y++) {
          const fy = (y / (gh - 1)) * (ch - 1);
          const row = y * gw;
          for (let x = 0; x < gw; x++) {
            const idx = row + x;
            if (bandOf[idx] !== b) continue;
            const fx = (x / (gw - 1)) * (cw - 1);
            let dIn = sampleBilinear(coarsePrev, cw, ch, fx, fy);
            if (localIn) {
              const ld = localIn[idx] * metersPerGridPx;
              if (ld < dIn) dIn = ld;
            }
            zField[idx] = baseDepth + Math.min(80, dIn * 0.035);
          }
        }
        continue;
      }

      const dLowVal = b === 0 ? 0.0 : depthList[b - 1].depth;
      const dHighVal = depthList[b].depth;
      const depthSpan = dHighVal - dLowVal;

      // 浅側距離フィールド
      let shallowLocal = null;
      let shallowCoarse = null;
      if (b > 0) {
        const sIdx = b - 1;
        if (depthCounts[sIdx] < gSize) {
          shallowLocal = computeEDT2D(depthMasks[sIdx], gw, gh, true);
        }
        shallowCoarse = getCoarseDist(sIdx);
      }

      // 深側距離フィールド
      let deepLocal = null;
      if (depthCounts[b] > 0) {
        deepLocal = computeEDT2D(depthMasks[b], gw, gh, false);
      }
      const deepCoarse = getCoarseDist(b);

      for (let y = 0; y < gh; y++) {
        const fy = (y / (gh - 1)) * (ch - 1);
        const row = y * gw;
        for (let x = 0; x < gw; x++) {
          const idx = row + x;
          if (bandOf[idx] !== b) continue;

          const fx = (x / (gw - 1)) * (cw - 1);

          let dLowM;
          if (b === 0) {
            dLowM = d0Meters[idx];
          } else {
            dLowM = sampleBilinear(shallowCoarse, cw, ch, fx, fy);
            if (shallowLocal) {
              const sl = shallowLocal[idx] * metersPerGridPx;
              if (sl < dLowM) dLowM = sl;
            }
          }

          let dHighM = sampleBilinear(deepCoarse, cw, ch, fx, fy);
          if (deepLocal) {
            const dl = deepLocal[idx] * metersPerGridPx;
            if (dl < dHighM) dHighM = dl;
          }

          const denom = dLowM + dHighM;
          const frac = denom > 0 ? Math.max(0, Math.min(1, dLowM / denom)) : 0;
          zField[idx] = dLowVal + depthSpan * frac;
        }
      }
    }

    // 6. 水深場を滑らかに平滑化（等深線用の3パス場と、陰影専用のさらに滑らかな7パス場を分離）
    //    ※ 陰影専用場を多めに平滑化することで、防波堤〜陸地間の距離尾根に出る不自然な影筋を解消
    smoothSeaDepthField(zField, landSeed, gw, gh, 3);
    const shadeZ = new Float32Array(zField);
    smoothSeaDepthField(shadeZ, landSeed, gw, gh, 4);

    // 画面内最小・最大水深（必要な等深線レベルのみ走査するための最適化）
    let minZ = 1e9;
    let maxZ = 0;
    for (let i = 0; i < gSize; i++) {
      if (landSeed[i]) continue;
      const zv = zField[i];
      if (zv < minZ) minZ = zv;
      if (zv > maxZ) maxZ = zv;
    }

    // 7. 擬似3Dヒルシェード陰影 ＋ 0mフェード透過カラーバッファ生成
    //    ・真上寄りの柔らかい環境光（elevation ~76°）にしてスポットライト風の強い影を排除
    //    ・勾配誇張係数も水深に応じて段差なく連続変化させ、自然な立体感だけを残す
    const lx = -0.170;
    const ly = -0.170;
    const lz = 0.9707;
    const inv2Dx = 1.0 / (2.0 * mPerPxX);
    const inv2Dy = 1.0 / (2.0 * mPerPxY);

    // 0mからのフェード帯幅：高ズーム時は岸際18mでタイルを完全消去し、遠浅エリアでも海面が透け残らない設計
    const fadeRangeM = Math.max(18.0, metersPerGridPx * 2.5);

    const colorCanvas = ensureWorkCanvas('workColorCanvas', gw, gh);
    const cctx = colorCanvas.getContext('2d');
    const outImg = cctx.createImageData(gw, gh);
    const outData = outImg.data;

    for (let y = 0; y < gh; y++) {
      const row = y * gw;
      const ymRow = (y > 0 ? y - 1 : 0) * gw;
      const ypRow = (y < gh - 1 ? y + 1 : gh - 1) * gw;

      for (let x = 0; x < gw; x++) {
        const idx = row + x;
        const p4 = idx * 4;

        if (landSeed[idx]) {
          outData[p4 + 3] = 0;
          continue;
        }

        const zVal = zField[idx];
        const d0m = d0Meters[idx];

        // 0mラインから物理距離のみで 0% → 100% 完全不透明へ立ち上げ（遠浅の東京湾・九十九里でも確実にタイルを消す）
        const fade = smoothstep(0.0, fadeRangeM, d0m);
        const alphaByte = Math.round(255 * fade);

        if (alphaByte <= 0) {
          outData[p4 + 3] = 0;
          continue;
        }

        // 水深ベースRGB（シックな低彩度スレート〜ミッドナイトネイビー）
        const lutIdx = Math.min(
          DEPTH_LUT_SIZE - 1,
          Math.max(0, Math.round((zVal / MAX_LUT_DEPTH) * (DEPTH_LUT_SIZE - 1)))
        ) * 3;
        let r = DEPTH_RGB_LUT[lutIdx];
        let g = DEPTH_RGB_LUT[lutIdx + 1];
        let b = DEPTH_RGB_LUT[lutIdx + 2];

        // 陰影専用場(shadeZ)の勾配から滑らかな擬似3D陰影を計算
        const xm = x > 0 ? row + x - 1 : idx;
        const xp = x < gw - 1 ? row + x + 1 : idx;
        const gx = (shadeZ[xp] - shadeZ[xm]) * inv2Dx;
        const gy = (shadeZ[ypRow + x] - shadeZ[ymRow + x]) * inv2Dy;

        // 連続的な勾配誇張（浅場10.0 → 深場5.5へ段差なく減衰）
        const zExag = 5.5 + 4.5 * (1.0 - smoothstep(2.0, 35.0, zVal));
        const nx = gx * zExag;
        const ny = gy * zExag;
        const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + 1.0);
        const ndotl = (nx * lx + ny * ly + lz) * invLen;
        const hillDelta = ndotl - lz;
        const slopeMag = Math.sqrt(nx * nx + ny * ny) * invLen;

        // 上品な微陰影＋急斜面（カケアガリ）の柔らかな奥行きシャドウ
        const shadeGain = Math.max(-0.10, Math.min(0.10, hillDelta * 0.42));
        const dropShadow = slopeMag * 0.065;
        const mul = 1.0 + shadeGain - dropShadow;

        const silverLift = shadeGain > 0 ? shadeGain * 8 : 0;
        const navyDeepen = shadeGain < 0 ? -shadeGain * 5 : 0;

        r = Math.max(0, Math.min(255, Math.round(r * mul + silverLift * 0.75)));
        g = Math.max(0, Math.min(255, Math.round(g * mul + silverLift * 0.88)));
        b = Math.max(0, Math.min(255, Math.round(b * mul + silverLift * 0.95 + navyDeepen)));

        outData[p4]     = r;
        outData[p4 + 1] = g;
        outData[p4 + 2] = b;
        outData[p4 + 3] = alphaByte;
      }
    }

    cctx.putImageData(outImg, 0, 0);

    // 8. 擬似3D海底をフル解像度キャンバスへ滑らか拡大描画
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(colorCanvas, -padPxX, -padPxY, totalW, totalH);

    // 9. 繊細な補間等深線＆基準等深線を描画（0m線は描かない）
    //    ・通常時：5m / 10m / 15m（4分割）＋ 20m / 50m / 100m / 150m / 200m
    //    ・遠浅エリア（周辺に20mラインが無い、または海域の3%未満）：
    //      自動で8分割補助ライン（2.5m / 7.5m / 12.5m / 17.5m）を追加描画
    const seaCount = gSize - landCount;
    const has20Level = depthList.length > 0 && depthList[0].depth <= 20;
    const count20 = has20Level ? depthCounts[0] : 0;
    const useEighthLines = (count20 === 0) || (seaCount > 0 && (count20 / seaCount) < 0.03);

    const invSx = totalW / gw;
    const invSy = totalH / gh;
    const contourSpecs = [];

    if (useEighthLines) {
      contourSpecs.push(
        { level:  2.5, color: 'rgba(182, 208, 222, 0.21)', width: 0.65, shadow: null },
        { level:  7.5, color: 'rgba(184, 210, 226, 0.22)', width: 0.65, shadow: null },
        { level: 12.5, color: 'rgba(176, 202, 220, 0.22)', width: 0.65, shadow: null },
        { level: 17.5, color: 'rgba(162, 192, 214, 0.21)', width: 0.65, shadow: null }
      );
    }

    contourSpecs.push(
      { level:   5, color: 'rgba(188, 212, 226, 0.30)', width: 0.85, shadow: 'rgba(8, 22, 42, 0.16)' },
      { level:  10, color: 'rgba(196, 218, 234, 0.42)', width: 1.00, shadow: 'rgba(8, 20, 40, 0.22)' },
      { level:  15, color: 'rgba(170, 198, 218, 0.30)', width: 0.85, shadow: 'rgba(6, 18, 38, 0.16)' },
      { level:  20, color: 'rgba(148, 182, 212, 0.40)', width: 1.05, shadow: 'rgba(5, 16, 36, 0.24)' },
      { level:  50, color: 'rgba(114, 150, 192, 0.36)', width: 1.00, shadow: 'rgba(4, 12, 30, 0.24)' },
      { level: 100, color: 'rgba(86,  122, 168, 0.32)', width: 0.95, shadow: 'rgba(3, 10, 26, 0.22)' },
      { level: 150, color: 'rgba(70,  104, 148, 0.26)', width: 0.85, shadow: null },
      { level: 200, color: 'rgba(58,   90, 134, 0.24)', width: 0.85, shadow: null }
    );

    for (let i = 0; i < contourSpecs.length; i++) {
      const sp = contourSpecs[i];
      if (sp.level < minZ || sp.level > maxZ) continue;
      strokeContourLevel(
        ctx, zField, gw, gh, sp.level,
        invSx, invSy, -padPxX, -padPxY,
        sp.color, sp.width, sp.shadow
      );
    }

    // 10. フル解像度 destination-out で陸地・全小岩（沖磯/防波堤）だけをシャープに保護
    //     ※ 20m以深はカットせず、0m→20m→50m→100m→200m+ まで一体の擬似3D海底として維持
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = '#000000';

    ctx.beginPath();
    traceRing(ctx, coastData.landMask, map, originX, originY, 1, 1);
    ctx.closePath();
    ctx.fill();

    for (let i = 0; i < visibleRocks.length; i++) {
      ctx.beginPath();
      traceRing(ctx, visibleRocks[i].coords, map, originX, originY, 1, 1);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }

  // ------------------------------------------
  // 公開 API
  // ------------------------------------------
  const SeafloorOverlay = {
    async show(map, options) {
      if (!map) return false;
      const opts = options || {};
      const prefCode = String(opts.prefCode || global.currentPref || '').trim().toUpperCase();
      const regionCode = String(opts.regionCode || global.currentRegion || 'KANTO').trim().toUpperCase();
      if (!prefCode) return false;

      const [coastData, depthList] = await Promise.all([
        loadPrefCoastline0m(prefCode, regionCode),
        loadAllDepthData(regionCode)
      ]);
      if (!coastData || !depthList || depthList.length === 0) return false;

      // 既存のフラット等深線レイヤー(DepthMapController)がONなら一時退避（20m/50mの角張った段差被りを解消）
      const dc = getDepthMapController();
      if (dc && typeof dc.isActive === 'function' && typeof dc.toggle === 'function') {
        if (dc.isActive()) {
          dc.toggle();
          state.pausedDepthController = true;
        }
      }

      state.map = map;
      state.coastData = coastData;
      state.depthList = depthList;
      state.activePref = prefCode;
      state.activeRegion = regionCode;
      state.visible = true;

      if (!state.layer) {
        const LayerClass = createSeafloorLayerClass();
        if (!LayerClass) return false;
        state.layer = new LayerClass();
      }

      if (!map.hasLayer(state.layer)) {
        state.layer.addTo(map);
      } else {
        state.layer._renderedZoom = null;
        state.layer.redraw();
      }

      const pane = ensurePane(map);
      requestAnimationFrame(() => {
        if (state.visible && pane) {
          pane.style.opacity = '1';
        }
      });
      return true;
    },

    hide() {
      state.visible = false;
      if (state.rafId) {
        cancelAnimationFrame(state.rafId);
        state.rafId = null;
      }
      if (state.map) {
        const pane = state.map.getPane(PANE_NAME);
        if (pane) pane.style.opacity = '0';
        if (state.layer && state.map.hasLayer(state.layer)) {
          state.map.removeLayer(state.layer);
        }
      }
      if (state.canvas) {
        const ctx = state.canvas.getContext('2d');
        if (ctx) ctx.clearRect(0, 0, state.canvas.width, state.canvas.height);
      }

      // 一時退避していた既存等深線レイヤーを元に戻す
      if (state.pausedDepthController) {
        state.pausedDepthController = false;
        const dc = getDepthMapController();
        if (dc && typeof dc.isActive === 'function' && typeof dc.toggle === 'function' && !dc.isActive()) {
          dc.toggle();
        }
      }
    },

    redraw() {
      if (state.visible && state.layer && state.map && state.map.hasLayer(state.layer)) {
        state.layer.redraw();
      }
    },

    isVisible() {
      return !!state.visible;
    }
  };

  global.SeafloorOverlay = SeafloorOverlay;
})(window);
