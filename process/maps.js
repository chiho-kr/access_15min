// '분석 과정' 글 안의 인터랙티브 그림 세 가지: 도보 범위 지도, 거리 가중치 그래프, 행정동 지도.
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

  // ----- 그림 1: 도보 범위 -----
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

  // ----- 그림 2: 거리 가중치 -----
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

  // ----- 그림 3: 행정동 지도 -----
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
      legend.innerHTML = `<strong>${KIND[state.kind].title(state.tier)}</strong>` +
        `<ul><li class="head"><i></i><span>구간</span><span>행정동</span><span>인구</span></li>${rows}</ul>` +
        (state.kind === "d" ? `<small>값이 있는 행정동을 5분위로 나눈 구간이라 차수마다 경계가 다릅니다.</small>` : `<small>세 차수의 색 구간이 같습니다.</small>`);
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

  const maps = {};                       // 만든 지도 (콘솔에서 살펴볼 때: ProcessMaps.maps.pmDong)
  function init(view) {
    const chart = view.querySelector("#pmWeight");
    if (chart) weightChart(chart);
    if (typeof maplibregl === "undefined") {
      view.querySelectorAll(".pm-map").forEach((el) => { el.textContent = "지도 라이브러리를 불러오지 못했습니다."; });
      return;
    }
    const jobs = [[view.querySelector("#pmWalk"), (el) => walkMap(el.querySelector(".pm-map"))],
                  [view.querySelector("#pmDong"), dongMap]];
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
