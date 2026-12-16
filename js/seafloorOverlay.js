// ==========================================
// 浅場水深グラデーション ＆ 補間等深線(1/4・1/2・3/4) オーバーレイ（seafloorOverlay.js）
//
// 入力データ:
//  - /${regionCode}/${prefCode}_coastline_0m.json : { c: [[lat,lng],...], p: [main0m, rock1, ...] }
//  - /${regionCode}/enc_depth20.json              : [{ group, p }, ...]
//
// 描画仕様:
//  - 0m海岸線＋全小岩・沖磯からの距離 d0（画面内2D FH-EDT）と、
//    20m等深線までの距離 d20（画面内EDT ＋ 画面外ベクトル距離ハイブリッド）から
//    比率 t = d0 / (d0 + d20) を算出。
//  - 0m〜20mの滑らかなターコイズ→コバルトのグラデーションを描画。
//  - 0m線は描かず、t = 0.25（1/4）・0.50（1/2）・0.75（3/4）の3本を
//    Marching Squares（線形補間）で滑らかに描画。
//  - 最終パスで陸地マスク＋全小岩＋20m以深ポリゴンをフル解像度 destination-out でくり抜き、
//    陸地・防波堤・20m以深への滲みをゼロにする。
// ==========================================
(function (global) {
  'use strict';

  const PANE_NAME = 'seafloorOverlayPane';
  const PANE_Z_INDEX = 390; // tilePane(200)の上、overlayPane(400)の直下

  const coastCache = Object.create(null);
  const coastPromises = Object.create(null);
  const depth20Cache = Object.create(null);
  const depth20Promises = Object.create(null);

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

  // ------------------------------------------
  // データローダー（KANTO/ 配下から直接取得・メモリキャッシュ）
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

  function loadDepth20Data(regionCode) {
    const cleanRegion = String(regionCode || 'KANTO').trim().toUpperCase();
    if (depth20Cache[cleanRegion]) return Promise.resolve(depth20Cache[cleanRegion]);
    if (depth20Promises[cleanRegion]) return depth20Promises[cleanRegion];

    const url = `/${cleanRegion}/enc_depth20.json`;
    depth20Promises[cleanRegion] = fetch(url)
      .then(res => {
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
        return res.json();
      })
      .then(raw => {
        if (!Array.isArray(raw)) throw new Error(`Invalid depth20 JSON: ${url}`);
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

        const parsed = {
          groups: Object.values(groupMap),
          allRings
        };
        depth20Cache[cleanRegion] = parsed;
        return parsed;
      })
      .catch(err => {
        delete depth20Promises[cleanRegion];
        console.warn('seafloorOverlay: 20m等深線データ取得失敗:', url, err);
        return null;
      });

    return depth20Promises[cleanRegion];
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

  function computeEDT2D(seedMask, w, h) {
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

    // 縦方向パス
    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h; y++) {
        colIn[y] = seedMask[y * w + x] ? 0.0 : EDT_INF;
      }
      edt1D(colIn, h, colOut, v, z);
      for (let y = 0; y < h; y++) {
        tmp[y * w + x] = colOut[y];
      }
    }

    // 横方向パス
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
  // 画面外20m線対応：粗グリッド上の正確な最短距離（メートル）計算
  // ------------------------------------------
  function pointInRingEvenOdd(lat, lng, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const yi = ring[i][0];
      const xi = ring[i][1];
      const yj = ring[j][0];
      const xj = ring[j][1];
      const intersect = ((yi > lat) !== (yj > lat)) &&
        (lng < ((xj - xi) * (lat - yi)) / ((yj - yi) || 1e-12) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function isPointInDepth20(lat, lng, depth20Data) {
    if (!depth20Data) return false;
    const groups = depth20Data.groups;
    for (let g = 0; g < groups.length; g++) {
      const grp = groups[g];
      if (!bboxIntersects(grp.bbox, lat, lat, lng, lng)) continue;
      let parity = false;
      for (let r = 0; r < grp.rings.length; r++) {
        const ring = grp.rings[r];
        if (!bboxIntersects(ring.bbox, lat, lat, lng, lng)) continue;
        if (pointInRingEvenOdd(lat, lng, ring.coords)) {
          parity = !parity;
        }
      }
      if (parity) return true;
    }
    return false;
  }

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

  function computeCoarseD20Meters(depth20Data, gridLats, gridLngs, cw, ch, cosLat) {
    const minLat = Math.min(gridLats[0], gridLats[ch - 1]);
    const maxLat = Math.max(gridLats[0], gridLats[ch - 1]);
    const minLng = Math.min(gridLngs[0], gridLngs[cw - 1]);
    const maxLng = Math.max(gridLngs[0], gridLngs[cw - 1]);

    let segs = collectNearbySegmentsMeters(depth20Data.allRings, minLat, maxLat, minLng, maxLng, 0.16, cosLat);
    if (segs.length === 0) {
      segs = collectNearbySegmentsMeters(depth20Data.allRings, minLat, maxLat, minLng, maxLng, 0.40, cosLat);
    }

    const out = new Float32Array(cw * ch);
    if (segs.length === 0) {
      out.fill(20000);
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

  // ------------------------------------------
  // カラーパレット LUT（0m: 明るいターコイズ → 20m: 深いコバルトブルー）
  // ------------------------------------------
  const COLOR_LUT = (function buildColorLUT() {
    const stops = [
      { t: 0.00, r: 96,  g: 242, b: 226, a: 148 }, // 0m 浅瀬・沖磯まわり
      { t: 0.25, r: 46,  g: 208, b: 214, a: 126 }, // 1/4（約5m）
      { t: 0.50, r: 22,  g: 152, b: 202, a: 112 }, // 1/2（約10m）
      { t: 0.75, r: 15,  g: 102, b: 170, a: 100 }, // 3/4（約15m）
      { t: 1.00, r: 12,  g: 64,  b: 136, a: 84  }  // 20m 等深線接続部
    ];
    const lut = new Uint8ClampedArray(256 * 4);
    for (let i = 0; i < 256; i++) {
      const t = i / 255;
      let s0 = stops[0];
      let s1 = stops[stops.length - 1];
      for (let j = 0; j < stops.length - 1; j++) {
        if (t >= stops[j].t && t <= stops[j + 1].t) {
          s0 = stops[j];
          s1 = stops[j + 1];
          break;
        }
      }
      const span = (s1.t - s0.t) || 1;
      const u = (t - s0.t) / span;
      const off = i * 4;
      lut[off]     = Math.round(s0.r + (s1.r - s0.r) * u);
      lut[off + 1] = Math.round(s0.g + (s1.g - s0.g) * u);
      lut[off + 2] = Math.round(s0.b + (s1.b - s0.b) * u);
      lut[off + 3] = Math.round(s0.a + (s1.a - s0.a) * u);
    }
    return lut;
  })();

  // ------------------------------------------
  // Marching Squares による滑らかな等値線描画（0.25 / 0.50 / 0.75）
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

  function strokeContourLevel(ctx, field, gw, gh, level, scaleX, scaleY, offX, offY, strokeStyle, lineWidth, haloWidth) {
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
        // サドル点（5, 10）はセル中央値で接続方向を決定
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
    // 視認性を高める暗い極細ハロー
    ctx.strokeStyle = 'rgba(6, 32, 66, 0.34)';
    ctx.lineWidth = lineWidth + haloWidth;
    ctx.stroke(path);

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
  // Leaflet カスタムレイヤー
  // ------------------------------------------
  const state = {
    map: null,
    layer: null,
    canvas: null,
    coastData: null,
    depth20Data: null,
    activePref: '',
    activeRegion: 'KANTO',
    visible: false,
    rafId: null,
    workLandCanvas: null,
    workD20Canvas: null,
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

  function createSeafloorLayerClass() {
    if (typeof L === 'undefined') return null;
    return L.Layer.extend({
      onAdd: function (map) {
        this._map = map;
        const pane = ensurePane(map);
        if (!this._canvas) {
          const canvas = L.DomUtil.create('canvas', 'seafloor-overlay-canvas leaflet-zoom-animated');
          canvas.style.position = 'absolute';
          canvas.style.pointerEvents = 'none';
          this._canvas = canvas;
        }
        pane.appendChild(this._canvas);
        state.canvas = this._canvas;

        map.on('moveend zoomend resize', this._scheduleDraw, this);
        map.on('zoomanim', this._onZoomAnim, this);
        this._scheduleDraw();
      },

      onRemove: function (map) {
        map.off('moveend zoomend resize', this._scheduleDraw, this);
        map.off('zoomanim', this._onZoomAnim, this);
        if (state.rafId) {
          cancelAnimationFrame(state.rafId);
          state.rafId = null;
        }
        if (this._canvas && this._canvas.parentNode) {
          this._canvas.parentNode.removeChild(this._canvas);
        }
        this._map = null;
      },

      _onZoomAnim: function (e) {
        if (!this._canvas || !this._map || !this._lastBounds) return;
        const scale = this._map.getZoomScale(e.zoom);
        const offset = this._map._latLngBoundsToNewLayerBounds(this._lastBounds, e.zoom, e.center).min;
        L.DomUtil.setTransform(this._canvas, offset, scale);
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
        if (!map || !canvas || !state.visible || !state.coastData || !state.depth20Data) return;

        const size = map.getSize();
        const w = Math.round(size.x);
        const h = Math.round(size.y);
        if (w <= 0 || h <= 0) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const topLeft = map.containerPointToLayerPoint([0, 0]);
        L.DomUtil.setPosition(canvas, topLeft);
        this._lastBounds = map.getBounds();

        if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
          canvas.width = Math.round(w * dpr);
          canvas.height = Math.round(h * dpr);
        }
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;

        renderSeafloorToCanvas(map, canvas, w, h, dpr, topLeft.x, topLeft.y, state.coastData, state.depth20Data);
      }
    });
  }

  // ------------------------------------------
  // メイン描画パイプライン（距離場 → グラデ → 1/4・1/2・3/4線 → 陸/20mクリッピング）
  // ------------------------------------------
  function renderSeafloorToCanvas(map, canvas, w, h, dpr, originX, originY, coastData, depth20Data) {
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // 画面端での切れを防ぐため周囲12%の余白付きでEDTグリッドを構成
    const padPxX = Math.round(w * 0.12);
    const padPxY = Math.round(h * 0.12);
    const totalW = w + padPxX * 2;
    const totalH = h + padPxY * 2;
    const padOriginX = originX - padPxX;
    const padOriginY = originY - padPxY;

    // 計算用グリッドサイズ（長辺最大220px：スマホでも数ms〜十数msで完了）
    const MAX_GRID = 220;
    const gridScale = Math.min(1, MAX_GRID / Math.max(totalW, totalH));
    const gw = Math.max(40, Math.round(totalW * gridScale));
    const gh = Math.max(40, Math.round(totalH * gridScale));
    const sx = gw / totalW;
    const sy = gh / totalH;

    // 余白込みの緯度経度バウンディングボックス
    const nw = map.layerPointToLatLng([padOriginX, padOriginY]);
    const se = map.layerPointToLatLng([padOriginX + totalW, padOriginY + totalH]);
    const minLat = Math.min(nw.lat, se.lat);
    const maxLat = Math.max(nw.lat, se.lat);
    const minLng = Math.min(nw.lng, se.lng);
    const maxLng = Math.max(nw.lng, se.lng);
    const centerLat = (minLat + maxLat) * 0.5;
    const cosLat = Math.cos(centerLat * Math.PI / 180);

    // 1グリッドピクセルあたりの実距離（m）
    const metersWidth = (maxLng - minLng) * 111320.0 * cosLat;
    const metersPerGridPx = metersWidth / gw;

    // 画面内（余白含む）に交差する小岩・20mグループを事前抽出
    const visibleRocks = [];
    for (let i = 0; i < coastData.rocks.length; i++) {
      const rk = coastData.rocks[i];
      if (bboxIntersects(rk.bbox, minLat, maxLat, minLng, maxLng)) {
        visibleRocks.push(rk);
      }
    }

    const visibleD20Groups = [];
    for (let i = 0; i < depth20Data.groups.length; i++) {
      const grp = depth20Data.groups[i];
      if (bboxIntersects(grp.bbox, minLat, maxLat, minLng, maxLng)) {
        visibleD20Groups.push(grp);
      }
    }

    // 1. 陸地＋小岩（0mシード）をグリッドへラスタライズ
    const landCanvas = ensureWorkCanvas('workLandCanvas', gw, gh);
    const lctx = landCanvas.getContext('2d', { willReadFrequently: true });
    lctx.clearRect(0, 0, gw, gh);
    lctx.fillStyle = '#ffffff';
    lctx.strokeStyle = '#ffffff';
    lctx.lineWidth = 1.1;

    lctx.beginPath();
    traceRing(lctx, coastData.landMask, map, padOriginX, padOriginY, sx, sy);
    lctx.closePath();
    lctx.fill();

    // 海岸線エッジを必ずシード化
    lctx.beginPath();
    traceRing(lctx, coastData.main0m, map, padOriginX, padOriginY, sx, sy);
    lctx.stroke();

    // 全小岩・沖磯をシード化（極小岩も1pxストロークで落とさない）
    for (let i = 0; i < visibleRocks.length; i++) {
      lctx.beginPath();
      traceRing(lctx, visibleRocks[i].coords, map, padOriginX, padOriginY, sx, sy);
      lctx.closePath();
      lctx.fill();
      lctx.stroke();
    }

    const landImg = lctx.getImageData(0, 0, gw, gh).data;
    const gSize = gw * gh;
    const landSeed = new Uint8Array(gSize);
    let landSeedCount = 0;
    for (let i = 0; i < gSize; i++) {
      if (landImg[i * 4 + 3] > 64) {
        landSeed[i] = 1;
        landSeedCount++;
      }
    }

    // 画面全体が陸地のみなら描画不要
    if (landSeedCount >= gSize) return;

    // 2. 水深20m以深（20mシード）をグリッドへラスタライズ
    const d20Canvas = ensureWorkCanvas('workD20Canvas', gw, gh);
    const dctx = d20Canvas.getContext('2d', { willReadFrequently: true });
    dctx.clearRect(0, 0, gw, gh);
    dctx.fillStyle = '#ffffff';
    dctx.strokeStyle = '#ffffff';
    dctx.lineWidth = 1.1;

    for (let g = 0; g < visibleD20Groups.length; g++) {
      const rings = visibleD20Groups[g].rings;
      dctx.beginPath();
      for (let r = 0; r < rings.length; r++) {
        traceRing(dctx, rings[r].coords, map, padOriginX, padOriginY, sx, sy);
        dctx.closePath();
      }
      dctx.fill('evenodd');
      dctx.stroke();
    }

    const d20Img = dctx.getImageData(0, 0, gw, gh).data;
    const d20Seed = new Uint8Array(gSize);
    let d20SeedCount = 0;
    for (let i = 0; i < gSize; i++) {
      if (d20Img[i * 4 + 3] > 64) {
        d20Seed[i] = 1;
        d20SeedCount++;
      }
    }

    // 画面全体が20m以深なら0m〜20mグラデは不要
    if (d20SeedCount >= gSize) return;
    if (d20SeedCount === 0 && landSeedCount === 0) {
      if (isPointInDepth20(centerLat, (minLng + maxLng) * 0.5, depth20Data)) return;
    }

    // 3. 0m距離場 d0（メートル）をFH-EDTで計算
    let d0Meters;
    if (landSeedCount > 0) {
      const d0Px = computeEDT2D(landSeed, gw, gh);
      d0Meters = new Float32Array(gSize);
      for (let i = 0; i < gSize; i++) {
        d0Meters[i] = d0Px[i] * metersPerGridPx;
      }
    } else {
      // 陸地が完全に画面外の場合の安全値
      d0Meters = new Float32Array(gSize);
      d0Meters.fill(1500);
    }

    // 4. 20m距離場 d20（メートル）をハイブリッド計算
    //    ・粗グリッド(16×20)で画面外を含む真の20m線距離を常に算出し、
    //    ・画面内に20m線がある場合はFH-EDTとの最小値を採用（継ぎ目ゼロ＆遠浅完全対応）
    const cw = 16;
    const ch = Math.max(12, Math.round(cw * (gh / gw)));
    const coarseLats = new Float64Array(ch);
    const coarseLngs = new Float64Array(cw);
    for (let cy = 0; cy < ch; cy++) {
      const fracY = cy / (ch - 1);
      coarseLats[cy] = map.layerPointToLatLng([padOriginX, padOriginY + fracY * totalH]).lat;
    }
    for (let cx = 0; cx < cw; cx++) {
      const fracX = cx / (cw - 1);
      coarseLngs[cx] = map.layerPointToLatLng([padOriginX + fracX * totalW, padOriginY]).lng;
    }
    const coarseD20 = computeCoarseD20Meters(depth20Data, coarseLats, coarseLngs, cw, ch, cosLat);
    const edtD20Px = d20SeedCount > 0 ? computeEDT2D(d20Seed, gw, gh) : null;

    // 5. 比率フィールド t = d0 / (d0 + d20) とカラーバッファ生成
    const tField = new Float32Array(gSize);
    const colorCanvas = ensureWorkCanvas('workColorCanvas', gw, gh);
    const cctx = colorCanvas.getContext('2d');
    const outImg = cctx.createImageData(gw, gh);
    const outData = outImg.data;

    for (let y = 0; y < gh; y++) {
      const fy = (y / (gh - 1)) * (ch - 1);
      const y0 = Math.min(ch - 2, Math.floor(fy));
      const wy = fy - y0;
      const rC0 = y0 * cw;
      const rC1 = (y0 + 1) * cw;
      const rowOff = y * gw;

      for (let x = 0; x < gw; x++) {
        const idx = rowOff + x;
        const p4 = idx * 4;

        if (landSeed[idx]) {
          tField[idx] = 0.0;
          outData[p4]     = COLOR_LUT[0];
          outData[p4 + 1] = COLOR_LUT[1];
          outData[p4 + 2] = COLOR_LUT[2];
          outData[p4 + 3] = COLOR_LUT[3];
          continue;
        }

        if (d20Seed[idx]) {
          tField[idx] = 1.0;
          outData[p4 + 3] = 0;
          continue;
        }

        const fx = (x / (gw - 1)) * (cw - 1);
        const x0 = Math.min(cw - 2, Math.floor(fx));
        const wx = fx - x0;

        const c00 = coarseD20[rC0 + x0];
        const c10 = coarseD20[rC0 + x0 + 1];
        const c01 = coarseD20[rC1 + x0];
        const c11 = coarseD20[rC1 + x0 + 1];
        const top = c00 + (c10 - c00) * wx;
        const bot = c01 + (c11 - c01) * wx;
        let d20m = top + (bot - top) * wy;

        if (edtD20Px) {
          const localD20 = edtD20Px[idx] * metersPerGridPx;
          if (localD20 < d20m) d20m = localD20;
        }

        const d0m = d0Meters[idx];
        const denom = d0m + d20m;
        const t = denom > 0 ? Math.max(0, Math.min(1, d0m / denom)) : 0;
        tField[idx] = t;

        const lutIdx = Math.min(255, Math.max(0, Math.round(t * 255))) * 4;
        outData[p4]     = COLOR_LUT[lutIdx];
        outData[p4 + 1] = COLOR_LUT[lutIdx + 1];
        outData[p4 + 2] = COLOR_LUT[lutIdx + 2];
        outData[p4 + 3] = COLOR_LUT[lutIdx + 3];
      }
    }

    cctx.putImageData(outImg, 0, 0);

    // 6. 滑らかな水深グラデーションをフル解像度キャンバスへ描画
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(colorCanvas, -padPxX, -padPxY, totalW, totalH);

    // 7. 1/4（0.25）・1/2（0.50）・3/4（0.75）の等深線を描画（0m線は描かない）
    const invSx = totalW / gw;
    const invSy = totalH / gh;
    strokeContourLevel(ctx, tField, gw, gh, 0.25, invSx, invSy, -padPxX, -padPxY, 'rgba(218, 252, 255, 0.72)', 1.05, 1.3);
    strokeContourLevel(ctx, tField, gw, gh, 0.50, invSx, invSy, -padPxX, -padPxY, 'rgba(235, 252, 255, 0.88)', 1.45, 1.6);
    strokeContourLevel(ctx, tField, gw, gh, 0.75, invSx, invSy, -padPxX, -padPxY, 'rgba(196, 232, 255, 0.72)', 1.05, 1.3);

    // 8. フル解像度 destination-out で陸地・全小岩・20m以深をシャープにくり抜く
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = '#000000';

    // 本州陸地マスクくり抜き
    ctx.beginPath();
    traceRing(ctx, coastData.landMask, map, originX, originY, 1, 1);
    ctx.closePath();
    ctx.fill();

    // 沖磯・小岩・島・防波堤くり抜き
    for (let i = 0; i < visibleRocks.length; i++) {
      ctx.beginPath();
      traceRing(ctx, visibleRocks[i].coords, map, originX, originY, 1, 1);
      ctx.closePath();
      ctx.fill();
    }

    // 20m以深エリアをシャープにカット（既存の20m+等深線と綺麗に接続）
    for (let g = 0; g < visibleD20Groups.length; g++) {
      const rings = visibleD20Groups[g].rings;
      ctx.beginPath();
      for (let r = 0; r < rings.length; r++) {
        traceRing(ctx, rings[r].coords, map, originX, originY, 1, 1);
        ctx.closePath();
      }
      ctx.fill('evenodd');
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

      const [coastData, depth20Data] = await Promise.all([
        loadPrefCoastline0m(prefCode, regionCode),
        loadDepth20Data(regionCode)
      ]);
      if (!coastData || !depth20Data) return false;

      state.map = map;
      state.coastData = coastData;
      state.depth20Data = depth20Data;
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
