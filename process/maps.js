// '분석 과정' 글 안의 인터랙티브 그림: 항목 점수 계산기, 도보 범위 지도, 거리 가중치 그래프, 행정동 지도.
// process.js 가 글을 불러온 뒤 ProcessMaps.init(view) 를 부른다. 지도는 화면에 가까워질 때 만든다.
// 지도는 Ctrl(맥은 ⌘)+스크롤로만 확대된다 (글을 읽다 지도 위에서 스크롤이 걸리지 않게).
window.ProcessMaps = (() => {
  const DATA = "./process/data/";
  const BASEMAP_URL = "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json";
  const RAMP = ["#86b6ef", "#5598e7", "#2a78d6", "#1c5cab", "#0d366b"], ZERO = "#cfcabf";
  const D0 = 1200;
  const LOCALE = {
    "CooperativeGesturesHandler.WindowsHelpText": "Ctrl + 스크롤로 지도를 확대·축소합니다",
    "CooperativeGesturesHandler.MacHelpText": "⌘ + 스크롤로 지도를 확대·축소합니다",
    "CooperativeGesturesHandler.MobileHelpText": "두 손가락으로 지도를 움직입니다",
  };
  const ATTR = "의료기관 건강보험심사평가원 · 격자 인구 국토정보플랫폼 국토통계 · 행정동 경계 통계청 SGIS, vuski/admdongkor";
  const getJson = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(`${u}: ${r.status}`); return r.json(); });
  const pct = (x) => (100 * x).toFixed(1) + "%";

  // ----- 바탕지도: 탐색 화면과 같은 CARTO Positron, 지명은 한글, 구·군은 data/gu_gun_labels.json -----
  let stylePromise = null;
  function baseStyle() {
    stylePromise ??= (async () => {
      try {
        const [style, guGun] = await Promise.all([getJson(BASEMAP_URL), getJson("./data/gu_gun_labels.json")]);
        const ko = ["coalesce", ["get", "name:ko"], ["get", "name"]];
        const places = style.layers.find((l) => l.id === "place_suburbs");
        for (const l of style.layers)
          if (JSON.stringify(l.layout?.["text-field"] || "").includes("name")) l.layout["text-field"] = ko;
        const label = (id, size, color, extra) => ({ id, type: "symbol",
          layout: { "text-field": ko, "text-font": ["Open Sans Bold", "Noto Sans Regular"], "text-size": size, "text-padding": 6 },
          paint: { "text-color": color, "text-halo-color": "#fff", "text-halo-width": 1.5 }, ...extra });
        style.sources.guGun = { type: "geojson", data: guGun };
        const kind = (...k) => ({ source: places.source, "source-layer": places["source-layer"],
          filter: ["in", ["get", "kind_detail"], ["literal", k]] });
        style.layers = style.layers.filter((l) => !["place_town", "place_villages"].includes(l.id));
        const district = (k, color, minzoom, maxzoom) => label("label_" + k, ["interpolate", ["linear"], ["zoom"], 11, 12, 14, 17], color,
          { source: "guGun", filter: ["==", ["get", "kind"], k], minzoom, maxzoom });
        style.layers.push(
          label("label_dong", ["interpolate", ["linear"], ["zoom"], 13, 11, 16, 14], "#6b7a86", { ...kind("quarter", "town"), minzoom: 13 }),
          district("gu", "#44525e", 10.5, 15.5));
        style.layers.splice(style.layers.findIndex((l) => l.id.startsWith("place_city")), 0, district("gun", "#697b89", 9, 13));
        return style;
      } catch {            // 바탕지도를 못 받으면 빈 바탕 위에 자료만 그린다
        return { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#f0f2ed" } }] };
      }
    })();
    return stylePromise.then((s) => structuredClone(s));
  }
  function labelsStart(style) {          // 면을 끼워 넣을 자리: 도로 위, 지명 아래
    let last = -1;
    style.layers.forEach((l, i) => { if (l.type !== "symbol") last = i; });
    return style.layers[last + 1]?.id;
  }
  async function makeMap(el, opts, ownLabels = false) {
    const style = await baseStyle();
    if (ownLabels) style.layers = style.layers.filter((l) => l.type !== "symbol");   // 지명은 지도 쪽에서 따로 얹는다
    const map = new maplibregl.Map({ container: el, style, cooperativeGestures: true, locale: LOCALE, maxZoom: 16,
      dragRotate: false, pitchWithRotate: false, attributionControl: { compact: true, customAttribution: ATTR }, ...opts });
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    await new Promise((r) => map.on("load", r));
    // 출처 표시는 접어 둔다 (ⓘ 를 누르면 펼쳐진다). 펼친 채로는 좁은 지도의 아래쪽을 가린다. 출처는 글 끝에도 있다.
    const attrib = el.querySelector(".maplibregl-ctrl-attrib");
    attrib?.classList.remove("maplibregl-compact-show"); attrib?.removeAttribute("open");
    return { map, below: labelsStart(style) };
  }

  // ----- 도보 범위 다듬기 (js/real-map.js 의 도달 범위와 같은 방법: 넓히고 흐린 뒤 등고선) -----
  const REACH = { 15: { fill: "rgba(0,132,255,.12)", line: "#0084FF" }, 10: { fill: "rgba(0,100,220,.16)", line: "#0064DC" },
                  5: { fill: "rgba(0,80,190,.16)", line: "#0050BE" } };
  const WIDEN_M = 60, CELL_M = 8, BLUR_M = 77, LEVEL = 90, PAD_M = 400;
  function boxBlur(v, w, h, r) {
    const t = new Float32Array(v.length), n = 2 * r + 1, at = (i, max) => Math.min(max, Math.max(0, i));
    for (let pass = 0; pass < 3; pass++) {
      for (let y = 0; y < h; y++) {
        const row = y * w; let sum = 0;
        for (let x = -r; x <= r; x++) sum += v[row + at(x, w - 1)];
        for (let x = 0; x < w; x++) { t[row + x] = sum / n; sum += v[row + at(x + r + 1, w - 1)] - v[row + at(x - r, w - 1)]; }
      }
      for (let x = 0; x < w; x++) {
        let sum = 0;
        for (let y = -r; y <= r; y++) sum += t[at(y, h - 1) * w + x];
        for (let y = 0; y < h; y++) { v[y * w + x] = sum / n; sum += t[at(y + r + 1, h - 1) * w + x] - t[at(y - r, h - 1) * w + x]; }
      }
    }
  }
  function smoothReach(fc) {
    if (!fc?.features?.length || typeof d3 === "undefined" || !d3.contours) return fc;
    const all = fc.features.flatMap((f) => f.geometry.coordinates.flatMap((poly) => poly[0]));
    const lon0 = all.reduce((s, p) => s + p[0], 0) / all.length, lat0 = all.reduce((s, p) => s + p[1], 0) / all.length;
    const kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540, c = CELL_M;
    const xs = all.map((p) => (p[0] - lon0) * kx), ys = all.map((p) => (p[1] - lat0) * ky);
    const minX = Math.min(...xs) - PAD_M, maxY = Math.max(...ys) + PAD_M;
    const gw = Math.ceil((Math.max(...xs) + PAD_M - minX) / c), gh = Math.ceil((maxY - Math.min(...ys) + PAD_M) / c);
    const px = ([lon, lat]) => [((lon - lon0) * kx - minX) / c, (maxY - (lat - lat0) * ky) / c];
    const features = fc.features.map((f) => {
      const cv = new OffscreenCanvas(gw, gh), g = cv.getContext("2d", { willReadFrequently: true });
      g.beginPath();
      for (const poly of f.geometry.coordinates) {
        poly[0].forEach((p, i) => { const [x, y] = px(p); i ? g.lineTo(x, y) : g.moveTo(x, y); });
        g.closePath();
      }
      g.fill(); g.lineWidth = 2 * WIDEN_M / c; g.lineJoin = "round"; g.stroke();
      const a = g.getImageData(0, 0, gw, gh).data, v = new Float32Array(gw * gh);
      for (let i = 0; i < v.length; i++) v[i] = a[i * 4 + 3];
      boxBlur(v, gw, gh, Math.round(BLUR_M / c));
      const rings = d3.contours().size([gw, gh]).thresholds([LEVEL])(v)[0].coordinates.map(([ring]) =>
        [ring.map(([x, y]) => [+(lon0 + (x * c + minX) / kx).toFixed(6), +(lat0 + (maxY - y * c) / ky).toFixed(6)])]);
      return { type: "Feature", properties: f.properties, geometry: { type: "MultiPolygon", coordinates: rings } };
    });
    return { type: "FeatureCollection", features };
  }
  function circle([lon, lat], m) {       // 직선거리 원
    const kx = 111320 * Math.cos(lat * Math.PI / 180), ky = 110540, ring = [];
    for (let i = 0; i <= 96; i++) { const a = 2 * Math.PI * i / 96; ring.push([lon + m * Math.cos(a) / kx, lat + m * Math.sin(a) / ky]); }
    return { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: ring } };
  }

  // ----- 도보 범위 지도 -----
  async function walkMap(el) {
    const ex = await getJson(DATA + "example.json");
    const { map } = await makeMap(el, { center: ex.center, zoom: 13.3, minZoom: 11 });
    const byMin = ["match", ["get", "min"], 15, REACH[15].fill, 10, REACH[10].fill, REACH[5].fill];
    const lineByMin = ["match", ["get", "min"], 15, REACH[15].line, 10, REACH[10].line, REACH[5].line];
    map.addSource("roads", { type: "geojson", data: ex.roads });
    map.addLayer({ id: "roads", type: "line", source: "roads", paint: { "line-color": "#7d8894", "line-width": 0.7, "line-opacity": 0.7 } });
    map.addSource("iso", { type: "geojson", data: smoothReach(ex.iso) });
    map.addLayer({ id: "iso-fill", type: "fill", source: "iso", paint: { "fill-color": byMin } });
    map.addLayer({ id: "iso-line", type: "line", source: "iso", paint: { "line-color": lineByMin, "line-width": 1.1, "line-dasharray": [5.5, 3.6] } });
    map.addSource("ring", { type: "geojson", data: circle(ex.center, D0) });
    map.addLayer({ id: "ring", type: "line", source: "ring", paint: { "line-color": "#6b7278", "line-width": 1.2, "line-dasharray": [1, 2.5] } });
    const dot = document.createElement("div");
    dot.className = "pm-dot"; dot.title = ex.name;
    new maplibregl.Marker({ element: dot }).setLngLat(ex.center).addTo(map);
    return map;
  }

  // ----- 거리 가중치 그래프 -----
  const G = (d) => d > D0 ? 0 : (Math.exp(-0.5 * (d / D0) ** 2) - Math.exp(-0.5)) / (1 - Math.exp(-0.5));
  function weightChart(el) {
    const W = 640, H = 300, L = 46, R = 16, T = 14, B = 40, MAXD = 1500;
    const x = (d) => L + (W - L - R) * d / MAXD, y = (g) => T + (H - T - B) * (1 - g);
    let path = "";
    for (let d = 0; d <= MAXD; d += 10) path += `${d ? "L" : "M"}${x(d).toFixed(1)},${y(G(d)).toFixed(1)}`;
    const xt = [0, 300, 600, 900, 1200, 1500], yt = [0, 0.25, 0.5, 0.75, 1];
    el.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="도보 거리에 따른 거리 가중치 곡선. 거리 0에서 1, 1,200m에서 0.">
        ${yt.map((g) => `<line x1="${L}" x2="${W - R}" y1="${y(g)}" y2="${y(g)}" class="grid"/><text x="${L - 8}" y="${y(g) + 4}" text-anchor="end">${g}</text>`).join("")}
        ${xt.map((d) => `<text x="${x(d)}" y="${H - B + 18}" text-anchor="middle">${d.toLocaleString()}</text>`).join("")}
        <text x="${(L + W - R) / 2}" y="${H - 4}" text-anchor="middle">도보 거리 (m)</text>
        <line x1="${x(D0)}" x2="${x(D0)}" y1="${T}" y2="${H - B}" class="limit"/>
        <text x="${x(D0) + 6}" y="${T + 12}" class="note">도보 15분 = 1,200m</text>
        <path d="${path}" class="curve"/>
        <line class="cur-x" y1="${T}" y2="${H - B}"/><circle class="cur-dot" r="5.5"/>
      </svg>
      <label class="pm-range"><span>거리</span><input type="range" min="0" max="${MAXD}" step="10" value="600" aria-label="도보 거리(m)"><output></output></label>`;
    const svg = el.querySelector("svg"), input = el.querySelector("input"), out = el.querySelector("output");
    const curX = el.querySelector(".cur-x"), dot = el.querySelector(".cur-dot");
    function set(d) {
      d = Math.max(0, Math.min(MAXD, Math.round(d / 10) * 10));
      input.value = d;
      curX.setAttribute("x1", x(d)); curX.setAttribute("x2", x(d));
      dot.setAttribute("cx", x(d)); dot.setAttribute("cy", y(G(d)));
      out.textContent = `${d.toLocaleString()}m → 가중치 ${G(d).toFixed(2)}` + (d > D0 ? " (15분 밖)" : "");
    }
    input.oninput = () => set(+input.value);
    const move = (e) => { const r = svg.getBoundingClientRect(); set(((e.clientX - r.left) / r.width * W - L) / (W - L - R) * MAXD); };
    svg.addEventListener("pointermove", move); svg.addEventListener("pointerdown", move);
    set(600);
  }

  // ----- 항목 점수 계산기 (js/medical-score.js 의 medicalDepartmentScore 와 같은 식) -----
  // 그림 3(거리 가중치)과 같은 방식: 함수의 모양을 그래프로 보여 주고 그 위의 한 점을 옮긴다.
  function scoreCalc(el) {
    const W = 300, H = 190, L = 30, R = 10, T = 12, B = 30, MAXT = 20, MAXN = 10;
    const near = (t) => 70 * 2 ** (-t / 15), choice = (n) => n ? 30 * -Math.expm1(-(n - 1) / 2) : 0;
    const x1 = (t) => L + (W - L - R) * t / MAXT, y1 = (v) => T + (H - T - B) * (1 - v / 70);
    const bw = (W - L - R) / (MAXN + 1), x2 = (n) => L + bw * n, y2 = (v) => T + (H - T - B) * (1 - v / 30);
    let path = "";
    for (let t = 0; t <= MAXT; t += 0.5) path += `${t ? "L" : "M"}${x1(t).toFixed(1)},${y1(near(t)).toFixed(1)}`;
    const hline = (y, label) => `<line x1="${L}" x2="${W - R}" y1="${y}" y2="${y}" class="grid"/><text x="${L - 6}" y="${y + 4}" text-anchor="end">${label}</text>`;
    el.innerHTML = `
      <div class="pm-two">
        <div>
          <h5>가까운 정도 <small>70점까지</small></h5>
          <svg viewBox="0 0 ${W} ${H}" data-chart="t" role="img" aria-label="가장 가까운 기관까지의 도보 시간에 따른 점수. 0분에 70점, 15분에 35점.">
            ${[0, 35, 70].map((v) => hline(y1(v), v)).join("")}
            ${[0, 5, 10, 15, 20].map((t) => `<text x="${x1(t)}" y="${H - B + 15}" text-anchor="middle">${t}분</text>`).join("")}
            <path d="${path}" class="curve"/><line class="guide" y2="${H - B}"/><circle class="dot" r="5.5"/><text class="val" text-anchor="middle"></text>
          </svg>
          <label class="pm-range"><span>가장 가까운 기관</span><input type="range" min="0" max="${MAXT}" step="0.5" value="5" data-in="t" aria-label="가장 가까운 기관까지의 도보 시간(분)"><output data-out="t"></output></label>
        </div>
        <div>
          <h5>추가 선택지 <small>30점까지</small></h5>
          <svg viewBox="0 0 ${W} ${H}" data-chart="n" role="img" aria-label="접근 가능한 기관 수에 따른 점수. 1곳 0점, 2곳 11.8점, 3곳 19.0점, 늘수록 30점에 가까워진다.">
            ${[0, 15, 30].map((v) => hline(y2(v), v)).join("")}
            ${Array.from({ length: MAXN + 1 }, (_, n) => `<rect class="col" data-n="${n}" x="${(x2(n) + bw * 0.15).toFixed(1)}" width="${(bw * 0.7).toFixed(1)}" y="${y2(choice(n)).toFixed(1)}" height="${Math.max(1.5, H - B - y2(choice(n))).toFixed(1)}"/>` +
              `<text x="${(x2(n) + bw / 2).toFixed(1)}" y="${H - B + 15}" text-anchor="middle">${n}</text>`).join("")}
            <text class="val" text-anchor="middle"></text>
          </svg>
          <label class="pm-range"><span>접근 가능한 기관</span><input type="range" min="0" max="${MAXN}" step="1" value="3" data-in="n" aria-label="접근 가능한 기관 수"><output data-out="n"></output></label>
        </div>
      </div>
      <div class="pm-sum">
        <p>가까운 정도 <b class="d" data-val="d"></b> + 추가 선택지 <b class="c" data-val="c"></b> = 항목 점수 <strong data-val="s"></strong></p>
        <i><b class="d" data-bar="d"></b><b class="c" data-bar="c"></b></i>
        <small><span>0</span><span>100점</span></small>
      </div>`;
    const q = (s) => el.querySelector(s), tIn = q('[data-in="t"]'), nIn = q('[data-in="n"]');
    const svgT = q('[data-chart="t"]'), svgN = q('[data-chart="n"]');
    function draw() {
      const t = +tIn.value, n = +nIn.value, d = n ? near(t) : 0, c = choice(n);
      q('[data-out="t"]').textContent = `${t}분`; q('[data-out="n"]').textContent = n ? `${n}곳` : "없음";
      svgT.classList.toggle("off", !n); tIn.disabled = !n;
      const px = x1(t), py = y1(near(t));
      svgT.querySelector(".guide").setAttribute("x1", px); svgT.querySelector(".guide").setAttribute("x2", px); svgT.querySelector(".guide").setAttribute("y1", py);
      svgT.querySelector(".dot").setAttribute("cx", px); svgT.querySelector(".dot").setAttribute("cy", py);
      const vt = svgT.querySelector(".val"); vt.textContent = n ? d.toFixed(1) : "기관 없음 → 0";
      vt.setAttribute("x", Math.min(W - R - 30, Math.max(L + 16, px + (t < 10 ? 22 : -22)))); vt.setAttribute("y", Math.max(T + 10, py - 10));
      svgN.querySelectorAll(".col").forEach((r) => r.classList.toggle("on", +r.dataset.n === n));
      const vn = svgN.querySelector(".val"); vn.textContent = c.toFixed(1);
      vn.setAttribute("x", x2(n) + bw / 2); vn.setAttribute("y", y2(c) - 6);
      q('[data-val="d"]').textContent = d.toFixed(1); q('[data-val="c"]').textContent = c.toFixed(1); q('[data-val="s"]').textContent = (d + c).toFixed(1) + "점";
      q('[data-bar="d"]').style.width = d + "%"; q('[data-bar="c"]').style.width = c + "%";
    }
    const at = (svg, e) => { const r = svg.getBoundingClientRect(); return ((e.clientX - r.left) / r.width * W - L) / (W - L - R); };
    const moveT = (e) => { if (+nIn.value) { tIn.value = Math.round(Math.max(0, Math.min(1, at(svgT, e))) * MAXT * 2) / 2; draw(); } };
    const moveN = (e) => { nIn.value = Math.max(0, Math.min(MAXN, Math.floor(at(svgN, e) * (MAXN + 1)))); draw(); };
    svgT.addEventListener("pointermove", moveT); svgT.addEventListener("pointerdown", moveT);
    svgN.addEventListener("pointermove", moveN); svgN.addEventListener("pointerdown", moveN);
    tIn.oninput = nIn.oninput = draw;
    draw();
  }

  // ----- 행정동 지도 -----
  const KIND = { w: { name: "접근 가능 주민 비율", legend: "within15", title: (t) => `도보 15분 안에 ${t}차 기관 접근이 가능한 주민 비율` },
                 d: { name: "의사 수", legend: "doctor", title: (t) => `인구 1,000명당 ${t}차 의사 수 (G2SFCA)` } };
  const TIER = { 1: "1차 (의원·보건기관)", 2: "2차 (병원급)", 3: "3차 (상급종합병원)" };
  async function dongMap(fig) {
    const el = fig.querySelector(".pm-map"), legend = fig.querySelector(".pm-legend"), tip = fig.querySelector(".pm-tip");
    const KOREA = [[124.6, 33.0], [131.0, 38.7]];
    const [stats, dong, border, made] = await Promise.all([getJson(DATA + "stats.json"), getJson(DATA + "dong.json"),
      getJson(DATA + "border.json"), makeMap(el, { bounds: KOREA, fitBoundsOptions: { padding: 12 }, minZoom: 5 }, true)]);
    const { map, below } = made;
    const state = { kind: "w", tier: 1 };
    map.addSource("dong", { type: "geojson", data: dong });
    map.addLayer({ id: "dong", type: "fill", source: "dong", paint: { "fill-color": ZERO, "fill-opacity": 0.86 } }, below);
    map.addLayer({ id: "dong-line", type: "line", source: "dong", minzoom: 8,
      paint: { "line-color": "#fff", "line-width": ["interpolate", ["linear"], ["zoom"], 8, 0.2, 12, 0.8] } }, below);
    // 행정경계와 이름: 시도 > 시군구 > 행정동 순으로 굵고 크게. 색 면 위에서도 보이게 흰 테를 두른다.
    map.addSource("border", { type: "geojson", data: border });
    const kind = (k) => ["==", ["get", "k"], k];
    const edge = (id, k, color, w, extra) => map.addLayer({ id, type: "line", source: "border", filter: kind(k),
      layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": color, "line-width": w }, ...extra });
    edge("sgg-case", "sgg", "rgba(255,255,255,.75)", ["interpolate", ["linear"], ["zoom"], 6, 0.8, 9, 2.4, 13, 4], { minzoom: 6.5 });
    edge("sgg-line", "sgg", "#39434b", ["interpolate", ["linear"], ["zoom"], 6, 0.25, 9, 0.9, 13, 1.6], { minzoom: 6.5 });
    edge("sido-case", "sido", "rgba(255,255,255,.8)", ["interpolate", ["linear"], ["zoom"], 5, 1.6, 9, 4, 13, 6]);
    edge("sido-line", "sido", "#15191c", ["interpolate", ["linear"], ["zoom"], 5, 0.7, 9, 1.8, 13, 2.8]);
    map.addLayer({ id: "dong-hover", type: "line", source: "dong", filter: ["==", ["get", "n"], ""],
      paint: { "line-color": "#ff9000", "line-width": 2.5 } });
    const name = (id, source, field, size, extra) => map.addLayer({ id, type: "symbol", source,
      layout: { "text-field": field, "text-font": ["Open Sans Bold", "Noto Sans Regular"], "text-size": size, "text-padding": 4,
        "text-max-width": 7, ...extra.layout },
      paint: { "text-color": "#15191c", "text-halo-color": "rgba(255,255,255,.92)", "text-halo-width": 1.8 },
      ...(extra.filter && { filter: extra.filter }), ...(extra.minzoom && { minzoom: extra.minzoom }), ...(extra.maxzoom && { maxzoom: extra.maxzoom }) });
    // 이름은 모두 점 자료에 붙인다 (면에 붙이면 타일 조각마다 하나씩 떠서 같은 이름이 여러 번 보인다)
    name("dong-name", "border", ["get", "name"], ["interpolate", ["linear"], ["zoom"], 11, 10.5, 14, 13],
      { filter: kind("dong_label"), minzoom: 11 });
    name("sgg-name", "border", ["get", "name"], ["interpolate", ["linear"], ["zoom"], 8, 11, 12, 15],
      { filter: kind("sgg_label"), minzoom: 8, maxzoom: 13 });
    name("sido-name", "border", ["get", "name"], ["interpolate", ["linear"], ["zoom"], 5, 11, 8, 15],
      { filter: kind("sido_label"), maxzoom: 8.5 });

    function draw() {
      const key = state.kind + state.tier, lg = stats.tiers[state.tier].legend[KIND[state.kind].legend];
      map.setPaintProperty("dong", "fill-color", ["match", ["get", key], 0, ZERO, 1, RAMP[0], 2, RAMP[1], 3, RAMP[2], 4, RAMP[3], RAMP[4]]);
      let rows = "";
      for (let c = 5; c >= 0; c--) rows += `<li><i style="background:${c ? RAMP[c - 1] : ZERO}"></i><span>${lg.labels[c]}</span>` +
        `<span>${lg.dongs[c].toLocaleString()}곳</span><span>${pct(lg.pop[c])}</span></li>`;
      legend.innerHTML = `<strong>${KIND[state.kind].title(state.tier)}</strong><ul>${rows}</ul>` +
        `<small>구간 · 행정동 수 · 인구 비율. ` +
        (state.kind === "d" ? `값이 있는 행정동을 5분위로 나눈 구간이라 차수마다 경계가 다릅니다.</small>` : `세 차수의 색 구간이 같습니다.</small>`);
      fig.querySelectorAll("[data-kind]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.kind === state.kind));
      fig.querySelectorAll("[data-tier]").forEach((b) => b.setAttribute("aria-pressed", +b.dataset.tier === state.tier));
    }
    fig.querySelectorAll("[data-kind]").forEach((b) => b.onclick = () => { state.kind = b.dataset.kind; draw(); });
    fig.querySelectorAll("[data-tier]").forEach((b) => b.onclick = () => { state.tier = +b.dataset.tier; draw(); });
    // 지역 이동: 자료에 있는 시도 전부 (행정동 이름의 첫 낱말이 시도), 범위는 그 시도 행정동 경계에서 구한다
    const box = new Map();
    for (const f of dong.features) {
      const sido = f.properties.n.split(" ")[0];
      const b = box.get(sido) || box.set(sido, [180, 90, -180, -90]).get(sido);
      for (const poly of f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates)
        for (const [x, y] of poly[0]) { if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y; }
    }
    const go = fig.querySelector(".pm-go select");
    for (const sido of box.keys()) go.add(new Option(sido, sido));
    go.onchange = () => {
      const b = box.get(go.value);
      map.fitBounds(b ? [[b[0], b[1]], [b[2], b[3]]] : KOREA,
        { padding: 24, duration: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 900 });
    };

    function show(e) {
      const p = e.features[0].properties;
      map.setFilter("dong-hover", ["==", ["get", "n"], p.n]);
      tip.innerHTML = `<b>${p.n}</b><span>인구 ${(+p.p).toLocaleString()}명</span>` +
        [1, 2, 3].map((t) => `<span class="${t === state.tier ? "on" : ""}">${t}차 · 주민 ${pct(+p["s" + t])} · 의사 ${(+p["a" + t]).toLocaleString(undefined, { maximumFractionDigits: 2 })}명/천 명</span>`).join("");
      tip.hidden = false;
      const w = el.clientWidth, x = e.point.x, y = e.point.y;
      tip.style.left = Math.min(Math.max(8, x + 14), w - tip.offsetWidth - 8) + "px";
      tip.style.top = (y + 16 + tip.offsetHeight > el.clientHeight ? y - tip.offsetHeight - 12 : y + 16) + "px";
    }
    map.on("mousemove", "dong", show);
    map.on("click", "dong", show);
    map.on("mouseleave", "dong", () => { tip.hidden = true; map.setFilter("dong-hover", ["==", ["get", "n"], ""]); });
    draw();
    return map;
  }

  // ----- 2장: 헤도닉 분석 표본 지도 (process/data/hedonic.json, 원자료는 fig_13_interactive_map_data.zip) -----
  // 건물 동별 / 아파트 단지별 표본을 단추로 바꾼다. 점마다 가격 효과가 있는 것이 아니라, 숫자는 표본 전체의 전국 추정치다.
  const MODEL_COLOR = { building: "#2a78d6", complex: "#ff9000" };
  async function hedonicMap(fig) {
    const el = fig.querySelector(".pm-map"), box = fig.querySelector(".pm-models");
    const data = await getJson(DATA + "hedonic-specs.json");
    const { map } = await makeMap(el, { bounds: data.bounds, fitBoundsOptions: { padding: 4 }, minZoom: 5 });
    map.addSource("apt", { type: "geojson", data: { type: "FeatureCollection", features: data.points.map(([x, y, building, building60, complex, complex60]) =>
      ({ type: "Feature", properties: { building, building60, complex, complex60 }, geometry: { type: "Point", coordinates: [x, y] } })) } });
    map.addLayer({ id: "apt", type: "circle", source: "apt", paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 5, 1.5, 9, 2.6, 12, 4.5, 15, 7],
      "circle-opacity": ["interpolate", ["linear"], ["zoom"], 5, 0.55, 11, 0.8],
      "circle-stroke-color": "#fff", "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 9, 0, 12, 1] } });
    const fmt = (v) => (v < 0 ? "−" : "+") + Math.abs(v).toFixed(2) + "%";
    let current = "building";
    let spec = "3";
    function draw() {
      map.setFilter("apt", ["==", ["get", spec === "2" ? current + "60" : current], 1]);
      map.setPaintProperty("apt", "circle-color", MODEL_COLOR[current]);
      box.innerHTML = Object.entries(data.specs[spec]).map(([k, m]) => `<div class="${k === current ? "on" : ""}" style="--c:${MODEL_COLOR[k]}">` +
        `<span class="name"><i></i>${m.label_ko}</span><span class="est">${fmt(m.estimate_percent)}</span>` +
        `<span class="sub">95% 신뢰구간 ${fmt(m.ci95_percent[0])} ~ ${fmt(m.ci95_percent[1])}</span>` +
        `<span class="sub">관측 ${m.n_observations.toLocaleString()}개 / 단지 ${m.n_complexes.toLocaleString()}곳 / 거래 ${m.n_transactions.toLocaleString()}건</span></div>`).join("") +
        `<span class="cap">모형 ${spec} / 의료기관까지 도보 ${data.comparison_minutes}분 차이에 따른 가격 차이 (전국 추정치). 지도에는 ${data.specs[spec][current].label_ko} 표본 단지 ${data.specs[spec][current].n_complexes.toLocaleString()}곳이 표시됩니다.</span>`;
      fig.querySelectorAll("[data-spec]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.spec === spec));
      fig.querySelectorAll("[data-model]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.model === current));
    }
    fig.querySelectorAll("[data-model]").forEach((b) => b.onclick = () => { current = b.dataset.model; draw(); });
    fig.querySelectorAll("[data-spec]").forEach((b) => b.onclick = () => { spec = b.dataset.spec; draw(); });
    const go = fig.querySelector(".pm-go select");
    for (const name of Object.keys(data.regions)) go.add(new Option(name, name));   // 범위는 그 시도 표본 단지의 범위
    go.onchange = () => {
      const b = data.regions[go.value];
      map.fitBounds(b ? [[b[0], b[1]], [b[2], b[3]]] : data.bounds,
        { padding: b ? 24 : 4, duration: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 900 });
    };
    draw();
    return map;
  }

  const maps = {};                       // 만든 지도 (콘솔에서 살펴볼 때: ProcessMaps.maps.pmDong)
  function init(view) {
    const chart = view.querySelector("#pmWeight");
    if (chart) weightChart(chart);
    const score = view.querySelector("#pmScore");
    if (score) scoreCalc(score);
    if (typeof maplibregl === "undefined") {
      view.querySelectorAll(".pm-map").forEach((el) => { el.textContent = "지도 라이브러리를 불러오지 못했습니다."; });
      return;
    }
    const jobs = [[view.querySelector("#pmWalk"), (el) => walkMap(el.querySelector(".pm-map"))],
                  [view.querySelector("#pmDong"), dongMap], [view.querySelector("#pmHedonic"), hedonicMap]];
    const io = new IntersectionObserver((es) => {
      for (const e of es) if (e.isIntersecting) {
        io.unobserve(e.target);
        const job = jobs.find((j) => j[0] === e.target);
        job[1](e.target).then((m) => { maps[e.target.id] = m; }).catch(() => { e.target.querySelector(".pm-map").textContent = "지도를 불러오지 못했습니다."; });
      }
    }, { root: view, rootMargin: "600px 0px" });
    for (const [el] of jobs) if (el) io.observe(el);
  }
  return { init, maps };
})();
