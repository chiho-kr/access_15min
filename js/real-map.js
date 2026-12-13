/* Real apartment locations, 2025 area-specific transaction medians, OSM walk reachability.
   Medical scores use nearest access 70% + additional choices 30%, k=2, q=.8. */
(async function(){
 let complexes=[],byId=new Map(),selected=null,selectedPrice=null,visible=[],ready=false,requestId=0,debounce,facilities=[],medicalResult=null,listLimit=10,medicalCategory=null;
 const worker=new Worker('./js/national-worker.js?v=repo-map-k2-20261213');
 let medicalAccess=null,medicalReviewCount=0,searchWarning='';
 let scoreIndex=null,scoreData=null,allComplexes=[],regionRows=new Map(),scoreCache=new Map(),scoreKey='',rankGroups=null,commonRanks=new Map(),commonRankKey='';
 let catalog=null,provinceId='r00',provinceName='서울특별시',regionLoadId=0,seoulFacilities=[],overviewPending=false;
 const map=L.map('realMap',{zoomControl:false,preferCanvas:true,maxZoom:19}).setView([37.558,126.995],12);
 // CARTO Positron (OSM 기반 벡터 배경). 이름 라벨은 한글로 표시한다.
 // 읍·면·동(town, quarter)과 리(village)는 CARTO 타일의 값을, 구·군은 타일에 없어 data/gu_gun_labels.json을 쓴다.
 const json=url=>fetch(url).then(r=>r.json());
 Promise.all([json('https://basemaps.cartocdn.com/gl/positron-gl-style/style.json'),json('./data/gu_gun_labels.json')]).then(([style,guGun])=>{
  const ko=['coalesce',['get','name:ko'],['get','name']],places=style.layers.find(l=>l.id==='place_suburbs');
  for(const l of style.layers)if(JSON.stringify(l.layout?.['text-field']||'').includes('name'))l.layout['text-field']=ko;
  const label=(id,size,color,extra)=>({id,type:'symbol',layout:{'text-field':ko,'text-font':['Open Sans Bold','Noto Sans Regular'],'text-size':size,'text-padding':6},paint:{'text-color':color,'text-halo-color':'#fff','text-halo-width':1.5},...extra});
  style.sources.guGun={type:'geojson',data:guGun};
  // 표시 시작 축척(Leaflet 기준, MapLibre 값은 1 작다): 군 10, 구 12, 읍·면·동 14, 리 15, 자연마을 16
  // 군 라벨은 읍내와 위치가 겹쳐 읍·면이 나오는 14부터 숨긴다.
  const kind=(...k)=>({source:places.source,'source-layer':places['source-layer'],filter:['in',['get','kind_detail'],['literal',k]]});
  style.layers=style.layers.filter(l=>!['place_town','place_villages'].includes(l.id));
  Object.assign(style.layers.find(l=>l.id==='place_hamlet'),{minzoom:15,maxzoom:24});
  const district=(k,color,minzoom,maxzoom)=>label('label_'+k,['interpolate',['linear'],['zoom'],11,12,14,17],color,{source:'guGun',filter:['==',['get','kind'],k],minzoom,maxzoom});
  // 뒤에 둔 레이어가 겹칠 때 우선한다: 구 > 읍·면·동 > 리 > 도로명
  style.layers.push(
   label('label_ri',['interpolate',['linear'],['zoom'],14,11,16,12.5],'#84919b',{...kind('village'),minzoom:14}),
   label('label_dong',['interpolate',['linear'],['zoom'],13,11,16,14],'#6b7a86',{...kind('quarter','town'),minzoom:13}),
   district('gu','#44525e',10.5,15.5));
  // 군은 시 라벨보다 앞에 넣어, 겹치면 시가 남게 한다. 색은 시 라벨과 같다.
  style.layers.splice(style.layers.findIndex(l=>l.id.startsWith('place_city')),0,district('gun','#697b89',9,13));
  L.maplibreGL({style}).addTo(map);
 });
 // Reachable area: the reached roads widened by about 110 m and smoothed. It is drawn as a light
 // fill with a dashed edge because it is an estimate; facility reachability still uses network
 // distance. From zoom 16 the reached roads themselves are drawn as thin lines.
 const boxBlur=(v,w,h,r)=>{
  const t=new Float32Array(v.length),n=2*r+1,at=(i,max)=>Math.min(max,Math.max(0,i));
  for(let pass=0;pass<3;pass++){
   for(let y=0;y<h;y++){const row=y*w;let sum=0;for(let x=-r;x<=r;x++)sum+=v[row+at(x,w-1)];for(let x=0;x<w;x++){t[row+x]=sum/n;sum+=v[row+at(x+r+1,w-1)]-v[row+at(x-r,w-1)];}}
   for(let x=0;x<w;x++){let sum=0;for(let y=-r;y<=r;y++)sum+=t[at(y,h-1)*w+x];for(let y=0;y<h;y++){v[y*w+x]=sum/n;sum+=t[at(y+r+1,h-1)*w+x]-t[at(y-r,h-1)*w+x];}}
  }
 };
 const WalkingCorridor=L.Layer.extend({
  onAdd(m){this._map=m;this._canvas=L.DomUtil.create('canvas','walking-corridor');this.getPane().appendChild(this._canvas);m.on('moveend zoomend resize',this._draw,this);this._draw();},
  onRemove(m){m.off('moveend zoomend resize',this._draw,this);this._canvas.remove();},
  clearLayers(){this._data=null;if(this._map&&this._canvas?.isConnected)this._draw();return this;},
  addData(data){this._data=data;if(this._map&&this._canvas?.isConnected)this._draw();return this;},
  bringToFront(){if(this._canvas?.isConnected)this._canvas.parentNode.appendChild(this._canvas);return this;},
  _draw(){
   const m=this._map,size=m.getSize(),ratio=window.devicePixelRatio||1,c=this._canvas;
   L.DomUtil.setPosition(c,m.containerPointToLayerPoint([0,0]));
   c.width=Math.round(size.x*ratio);c.height=Math.round(size.y*ratio);c.style.width=size.x+'px';c.style.height=size.y+'px';
   const ctx=c.getContext('2d');ctx.scale(ratio,ratio);if(!this._data)return;
   const o=this.options,lines=this._data.features.map(f=>f.geometry.coordinates.map(([lon,lat])=>m.latLngToContainerPoint([lat,lon])));
   const trace=(context,width,style)=>{context.beginPath();for(const line of lines)line.forEach((p,i)=>i?context.lineTo(p.x,p.y):context.moveTo(p.x,p.y));context.lineWidth=width;context.lineCap='round';context.lineJoin='round';context.strokeStyle=style;context.stroke();};
   // Blur the widened roads on a coarse grid that extends past the screen, so the edge of the
   // screen never becomes part of the outline, then take the contour at a fixed level.
   // The blur is computed here (three box blurs, close to a Gaussian) because canvas filters
   // are not available in every browser.
   const metersPerPixel=40075016.686*Math.cos(m.getCenter().lat*Math.PI/180)/2**(m.getZoom()+8);
   const width=Math.max(8,110/metersPerPixel),pad=200,cell=2,gw=Math.ceil((size.x+2*pad)/cell),gh=Math.ceil((size.y+2*pad)/cell);
   const grid=document.createElement('canvas');grid.width=gw;grid.height=gh;
   const gc=grid.getContext('2d',{willReadFrequently:true});gc.setTransform(1/cell,0,0,1/cell,pad/cell,pad/cell);
   trace(gc,width,'#000');
   const alpha=gc.getImageData(0,0,gw,gh).data,values=new Float32Array(gw*gh);
   for(let i=0;i<values.length;i++)values[i]=alpha[i*4+3];
   boxBlur(values,gw,gh,Math.round(width*.7/cell));
   ctx.beginPath();
   // Outer rings only: enclosed gaps are filled, as before.
   for(const [ring] of d3.contours().size([gw,gh]).thresholds([90])(values)[0].coordinates){ring.forEach(([x,y],i)=>i?ctx.lineTo(x*cell-pad,y*cell-pad):ctx.moveTo(x*cell-pad,y*cell-pad));ctx.closePath();}
   ctx.fillStyle=o.fill||'rgba(0,132,255,.2)';ctx.fill();
   ctx.setLineDash([6,4]);ctx.lineWidth=1.1;ctx.strokeStyle=o.outline||'#0084FF';ctx.stroke();ctx.setLineDash([]);
   if(o.lines!==false&&m.getZoom()>=16)trace(ctx,1.2,'rgba(0,100,220,.38)');
  }
 });
 const dots=L.layerGroup().addTo(map);let roads=new WalkingCorridor().addTo(map);
 const range15=new WalkingCorridor({fill:'rgba(0,132,255,.12)',outline:'#0084FF',lines:false}).addTo(map),range10=new WalkingCorridor({fill:'rgba(0,100,220,.16)',outline:'#0064DC',lines:false}).addTo(map);
 const walkLayers=[roads,range15,range10];
 const medicalMarkers=L.layerGroup().addTo(map);
 let pin=null,markers=new Map();
 const status=(text)=>$('#viewDescription').textContent=text;
 const money=n=>{const e=Math.floor(n/10000),m=n-e*10000;return(e?e+'억 ':'')+(m?m.toLocaleString('ko-KR',{maximumFractionDigits:1})+'만':'')+' 원';};
 const clearWalk=()=>{walkLayers.forEach(layer=>layer.clearLayers());medicalMarkers.clearLayers();medicalResult=null;};
 $('.score-section').innerHTML='<div class="score-box score-pending"><div class="score-main"><span class="score-letter" aria-label="의료 적합도 점수">—</span><div><div class="score-value"><b>—</b><span> / 100점</span></div><div class="score-description" id="scoreDesc">내 조건 기준 맞춤 적합도</div></div></div><div class="score-meter" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div><div class="score-foot"><span>적합도 자료를 불러오는 중</span><span>미산정</span></div></div><div class="tertiary-access" id="tertiaryAccess" role="status"><span>3차 상급종합병원 · 차량 약 30분 이내 (추정)</span><b id="tertiaryStatus">확인 중</b><small id="tertiaryNote">OSM 도로망 기반 추정 · 교통상황 미반영</small><div class="emergency-nearest"><span>가장 가까운 응급실 · 차량 기준</span><div class="emergency-nearest-result"><strong id="emergencyName">확인 중</strong><b id="emergencyDuration"></b></div><small id="emergencyOperating"></small><small class="emergency-estimate-note">제공 자료 기준 운영 여부 · 교통상황 미반영</small></div></div><button id="addCompare">비교 목록에 담기</button><details class="walk-analysis-details"><summary>보행 분석 정보 <span id="walkResult">계산 준비 중</span></summary><div class="walking-result"><p id="walkSummary">보행망을 불러오고 있어요.</p><div class="walk-metrics"><div><small>이동거리 기준</small><b id="walkDistance">—</b></div><div><small>연결 거리</small><b id="snapDistance">—</b></div></div><p class="real-limit">출입구 자료가 없어 단지 대표점과 가까운 길을 연결했어요. 연결 거리도 보행시간에 포함해요.</p></div></details>';
 $('.medical').innerHTML='<div class="medical-depth-heading"><button id="backMedical" type="button" hidden aria-label="의료시설 카테고리로 돌아가기">←</button><div class="section-title"><span id="medicalTitle">접근 가능한 의료시설</span><small>보행·차량 기준</small></div></div><p id="medicalSummary" class="medical-summary" role="status">시설 자료를 불러오고 있어요.</p><div id="medicalCounts" class="medical-counts"></div><div id="medicalList" class="real-medical-list" hidden></div><button id="moreFacilities" class="more-facilities" hidden>더 보기</button><p class="medical-filter-note">목록에는 선택 과목 중 하나 이상을 제공하는 의료기관을 표시해요.<br>약국은 우선순위 항목에서 선택한 경우 표시해요.</p>';
 $('.score-method').innerHTML='선택 범위 내 최근접 접근성 70% + 추가 선택지 30% · k=2<br>과목별 점수에 우선순위 가중치 0.8 적용 · 1·2차 동등 · 3차·응급실 별도<br>보행망: OpenStreetMap · 거리 계산 EPSG:5179<br>연령별 보행속도: 기존 설계의 Obuchi et al.(2020) 기준<br>보행망 누락·담장·경사·횡단보도 대기시간은 반영하지 못할 수 있어요.';
 $('.legend').innerHTML='<div class="legend-title">내 조건의 보행 범위</div><p><i class="road-key"></i> 도달 가능 범위 <i class="dot-key"></i> 실거래 단지</p><p class="facility-legend"><span><i class="med-key tier-one" aria-hidden="true"></i>1차 의료기관</span><span><i class="med-key tier-two" aria-hidden="true"></i>2차 병원</span><span><i class="med-key tier-pharmacy" aria-hidden="true"></i>약국</span></p>';
 $('.map-switch').innerHTML='<label class="province-control" for="provinceSelect">탐색 지역 <select id="provinceSelect" aria-label="탐색 시도 선택"><option>지역 불러오는 중</option></select></label>';
 $('#layerMenu').innerHTML='<strong>지도에 표시할 정보</strong><label><input id="showWalk" type="checkbox" checked> 선택 단지의 보행 범위</label><label><input id="showComplexes" type="checkbox" checked> 단지 위치</label><label><input id="showFacilities" type="checkbox" checked> 접근 가능한 병의원·약국</label>';
 $('#showWalk').onchange=()=>{for(const l of walkLayers)$('#showWalk').checked?map.addLayer(l):map.removeLayer(l);};
 $('#showComplexes').onchange=()=>$('#showComplexes').checked?map.addLayer(dots):map.removeLayer(dots);
 $('#showFacilities').onchange=()=>$('#showFacilities').checked?map.addLayer(medicalMarkers):map.removeLayer(medicalMarkers);
 $('.candidate-head').innerHTML='<span>현재 지도에서 내 조건과 잘 맞는 단지들이에요 👀</span><small id="resultCount">전국 자료 불러오는 중</small>';
 $('.candidate-list').innerHTML='';
 $('.map-caption').innerHTML='<span class="live-dot"></span><span id="map-caption">전국 · 2025년 실거래 관측 단지</span>';
 $('.disclaimer').innerHTML='<span>전국 2025년 실거래 · 동일 단지·전용면적별 연간 중앙값 · 현재 매물 아님 · 선택 범위·우선순위 기반 의료 적합도</span><span>© OpenStreetMap contributors</span>';
 $('#map').setAttribute('aria-label','전국 실거래 단지와 OSM 보행 범위 지도');
 $('#houseName').textContent='단지를 선택해 주세요';$('#address').textContent='지역별 실거래 단지를 불러오고 있어요.';$('#housePrice').textContent='—';
 $('.price-line small').textContent='2025년 실거래 중앙값';
 $('#houseArea').textContent='—';$('#houseFloor').textContent='연간 집계';$('#houseYear').textContent='';$('#transaction').textContent='';
 const connectionNote=document.createElement('p');connectionNote.className='medical-filter-note';connectionNote.id='connectionReviewNote';$('.medical').append(connectionNote);
 selectedHouses=[];
 const facilityTypeLabel=type=>type==='1차 의원'?'1차 의료기관':type;
 const facilityTier=type=>({'1차 의원':'tier-one','2차 병원':'tier-two','3차 상급종합':'tier-three','약국':'tier-pharmacy'}[type]||'tier-one');
 let tertiaryDriving=null,tertiaryLoadFailed=false,emergencyDriving=null,emergencyLoadFailed=false;
 function renderEmergencyAccess(){
  if(!selected)return;
  const entry=emergencyDriving?.complexes[selected.id];
  const known=entry?.hospitalName&&Number.isFinite(entry.minutes);
  $('#emergencyName').textContent=known?entry.hospitalName:emergencyDriving?'도로 연결 확인 전':emergencyLoadFailed?'자료를 불러오지 못했어요.':'확인 중';
  $('#emergencyDuration').textContent=known?`약 ${medicalTime(entry.minutes)}분`:'';
  $('#emergencyOperating').textContent=known?`주간 ${entry.dayEmergency?'운영':'미운영'} · 야간 ${entry.nightEmergency?'운영':'미운영'} (2026.09 자료)`:'';
 }
 fetch('./data/national/emergency_driving.json?v=emergency-nearest-20261208').then(r=>{if(!r.ok)throw Error('emergency data');return r.json();}).then(data=>{emergencyDriving=data;renderEmergencyAccess();}).catch(()=>{emergencyLoadFailed=true;renderEmergencyAccess();});
 function tertiaryText(c){
  const entry=tertiaryDriving?.complexes[c.id];
  return entry?.status==='within'?'있음':entry?.status==='outside'?'없음':'확인 전';
 }
 function renderTertiaryAccess(){
  if(!selected)return;
  renderEmergencyAccess();
  const entry=tertiaryDriving?.complexes[selected.id];
  $('#tertiaryAccess').classList.toggle('is-unavailable',entry?.status==='outside');
  $('#tertiaryStatus').textContent=tertiaryDriving||tertiaryLoadFailed?tertiaryText(selected):'확인 중';
  $('#tertiaryNote').textContent=entry?.status==='within'?`${entry.hospitalName} · 약 ${medicalTime(entry.minutes)}분 (추정)`:
   entry?.status==='outside'?'OSM 차량 경로 추정 기준 · 교통상황 미반영':
   tertiaryLoadFailed?'차량 경로 자료를 불러오지 못했어요.':tertiaryDriving?'도로 연결을 확인해야 하는 단지예요.':'차량 경로 자료를 불러오고 있어요.';
  $('#tertiaryAccess').title='도로 종류별 가정 속도 기준. 교통상황·신호 대기·회전 제한은 미반영. 단지·병원 대표점에서 가까운 도로로 연결한 추정치입니다.';
 }
 fetch('./data/national/tertiary_driving.json?v=repo-map-k2-20261213').then(r=>{if(!r.ok)throw Error('driving data');return r.json();}).then(data=>{tertiaryDriving=data;renderTertiaryAccess();}).catch(()=>{tertiaryLoadFailed=true;renderTertiaryAccess();});
 const FAVORITES_KEY='eusegwon.favorites.v1';
 const favoriteComparisons=new Set();
 function readFavorites(){try{const list=JSON.parse(localStorage.getItem(FAVORITES_KEY)||'[]');return Array.isArray(list)?list.filter(x=>x?.complex?.id):[];}catch{return [];}}
 function writeFavorites(list){try{localStorage.setItem(FAVORITES_KEY,JSON.stringify(list));return true;}catch{notify('관심 주택을 저장하지 못했어요. 브라우저 저장 공간을 확인해 주세요.');return false;}}
 function updateFavoriteHeart(){
  const saved=selected&&readFavorites().some(x=>x.complex.id===selected.id);
  $('#favoriteHouse').setAttribute('aria-pressed',String(!!saved));
  $('#favoriteHouse').setAttribute('aria-label',saved?'관심 주택에서 해제':'관심 주택에 저장');
 }
 function showFavorites(show){
  $('.workspace').hidden=show;$('#favoritesView').hidden=!show;
  $('#exploreTab').classList.toggle('active',!show);$('#favoritesTab').classList.toggle('active',show);
  if(show)renderFavorites();else map.invalidateSize();
 }
 async function openFavorite(id){
  const saved=readFavorites().find(x=>x.complex.id===id);if(!saved)return;
  showFavorites(false);
  if(!catalog){notify('지역 자료를 불러온 뒤 다시 선택해 주세요.');return;}
  const target=saved.provinceId||catalog.regions.find(r=>saved.complex.address.startsWith(r.name))?.id||'all';
  $('#region').value='';regionUnset=true;
  if(provinceId!==target)await loadProvince(target);else applyFilters();
  const current=complexes.find(c=>c.id===id);
  if(!current){notify('현재 자료에서 해당 단지를 찾지 못했어요.');return;}
  selectComplex(id,true);if(saved.selectedArea!=null){selectedPrice=current.prices.find(p=>p.area===saved.selectedArea)||selectedPrice;renderDetail();}$('.detail').scrollTop=0;
 }
 function renderFavorites(){
  const list=readFavorites();
  for(const id of favoriteComparisons)if(!list.some(x=>x.complex.id===id))favoriteComparisons.delete(id);
  $('#favoritesCount').textContent=list.length+'개 단지';
  $('#favoritesCompareCount').textContent='비교할 단지 '+favoriteComparisons.size+' / 5';
  $('#compareFavorites').disabled=!favoriteComparisons.size;
  $('#favoritesList').innerHTML=list.length?list.map(({complex:c,selectedArea})=>{
   const p=c.prices.find(p=>p.area===selectedArea)||primaryPrice(c);
   return `<article class="favorite-card${favoriteComparisons.has(c.id)?' is-comparing':''}"><label class="favorite-compare-select"><input type="checkbox" data-compare-favorite="${escapeHtml(c.id)}" ${favoriteComparisons.has(c.id)?'checked':''}> 비교 선택</label><button class="favorite-open" data-open-favorite="${escapeHtml(c.id)}"><strong>${escapeHtml(c.name)}</strong><span>${escapeHtml(c.address)}</span><b>${p?escapeHtml(money(p.median)):'집계 없음'}</b><small>${p?'전용 '+escapeHtml(formatArea(p.area))+' · ':''}2025년 실거래 중앙값</small></button><button class="favorite-remove" data-remove-favorite="${escapeHtml(c.id)}" aria-label="${escapeHtml(c.name)} 관심 주택에서 삭제"><svg class="icon house-heart" aria-hidden="true"><use href="#heart"/></svg></button></article>`;
  }).join(''):'<div class="favorites-empty">저장한 관심 주택이 없어요.<br>단지 이름 옆 하트를 눌러 담아보세요.</div>';
  $$('[data-compare-favorite]').forEach(input=>input.onchange=()=>{
   if(input.checked){if(favoriteComparisons.size>=MAX_COMPARE){input.checked=false;$('#compareLimitDialog').showModal();return;}favoriteComparisons.add(input.dataset.compareFavorite);}
   else favoriteComparisons.delete(input.dataset.compareFavorite);
   renderFavorites();
  });
  $$('[data-open-favorite]').forEach(b=>b.onclick=()=>openFavorite(b.dataset.openFavorite));
  $$('[data-remove-favorite]').forEach(b=>b.onclick=()=>{if(writeFavorites(readFavorites().filter(x=>x.complex.id!==b.dataset.removeFavorite))){renderFavorites();updateFavoriteHeart();}});
 }
 $('#exploreTab').onclick=()=>showFavorites(false);
 $('#favoritesTab').onclick=()=>showFavorites(true);
 $('#favoriteHouse').onclick=()=>{
  if(!selected)return;
  const list=readFavorites(),exists=list.some(x=>x.complex.id===selected.id);
  const target=catalog?.regions.find(r=>selected.address.startsWith(r.name))?.id||provinceId;
  const next=exists?list.filter(x=>x.complex.id!==selected.id):[{complex:selected,selectedArea:selectedPrice?.area,provinceId:target,savedAt:new Date().toISOString()},...list];
  if(writeFavorites(next)){updateFavoriteHeart();notify(exists?'관심 주택에서 해제했어요.':'관심 주택에 저장했어요.');}
 };
 const DRIVING_CATEGORY='3차 병원·응급실';
 let drivingAccess=null,drivingAccessFailed=false;
 function drivingRows(){return selected&&drivingAccess?drivingAccess.complexes[selected.id]:undefined;}
 function drivingCard(){
  const rows=drivingRows(),known=Array.isArray(rows);
  const note=known?(rows.length?'가장 가까운 곳 약 '+medicalTime(rows[0][1])+'분':'차량 30분 내 없음'):drivingAccess?'도로 연결 확인 전':drivingAccessFailed?'자료 확인 필요':'계산 자료 불러오는 중';
  return `<button type="button" class="medical-category tier-three driving-category" data-category="${DRIVING_CATEGORY}" aria-label="${DRIVING_CATEGORY} ${known?rows.length+'개소':'확인 전'} 목록 보기"><span>${DRIVING_CATEGORY}<i aria-hidden="true">›</i></span><b>${known?rows.length:'—'}<small>개소</small></b><small>차량 30분 이내 · 추정</small><small>${note}</small></button>`;
 }
 function renderDrivingList(){
  const rows=drivingRows();
  if(!Array.isArray(rows)){$('#medicalList').innerHTML='<p class="real-pending">'+(drivingAccess?'도로 연결을 확인해야 하는 단지예요.':drivingAccessFailed?'차량 접근 자료를 불러오지 못했어요.':'차량 접근 자료를 불러오고 있어요.')+'</p>';$('#moreFacilities').hidden=true;return;}
  $('#medicalList').innerHTML=rows.slice(0,listLimit).map(([index,minutes])=>{
   const f=drivingAccess.facilities[index];
   const badges=(f.isTertiary?'<i>3차 병원</i>':'')+(f.isEmergency?'<i>응급실</i>':'');
   return `<button type="button" class="real-medical-row" data-driving-facility="${index}"><span class="real-medical-icon tier-three"></span><span class="real-medical-name"><strong>${escapeHtml(f.name)}</strong><span class="driving-role-badges">${badges}</span>${f.isEmergency?'<small>주간 '+(f.dayEmergency?'운영':'미운영')+' · 야간 '+(f.nightEmergency?'운영':'미운영')+'</small>':''}</span><span class="real-medical-time driving-medical-time">약 ${medicalTime(minutes)}<small>분</small><small class="driving-mode-label">차량</small></span></button>`;
  }).join('')||'<p class="real-pending">차량 약 30분 이내에 집계된 3차 병원·응급실이 없어요.</p>';
  $('#moreFacilities').hidden=rows.length<=listLimit;$('#moreFacilities').textContent=`더 보기 (${Math.min(listLimit,rows.length)} / ${rows.length})`;
  $$('[data-driving-facility]').forEach(button=>button.onclick=()=>{
   const index=Number(button.dataset.drivingFacility),f=drivingAccess.facilities[index],minutes=rows.find(row=>row[0]===index)[1];
   const roles=[f.isTertiary?'3차 병원':'',f.isEmergency?'응급실':''].filter(Boolean).join(' · ');
   map.setView([f.lat,f.lon],Math.max(map.getZoom(),15));
   L.popup().setLatLng([f.lat,f.lon]).setContent(`<div class="facility-popup"><b>${escapeHtml(f.name)}</b><p>${roles}</p><p>차량 약 ${medicalTime(minutes)}분 · 추정</p><p>${escapeHtml(f.address)}</p><small>교통상황 미반영 · 제공 자료 기준</small></div>`).openOn(map);
  });
 }
 fetch('./data/national/driving_access_list.json?v=driving-category-20261208').then(r=>{if(!r.ok)throw Error('driving list');return r.json();}).then(data=>{drivingAccess=data;if(medicalResult)renderMedical(medicalResult);else if(selected){$('#medicalCounts').innerHTML=drivingCard();$$('[data-category]').forEach(b=>b.onclick=()=>showMedicalCategory(b.dataset.category));}}).catch(()=>{drivingAccessFailed=true;if(medicalResult)renderMedical(medicalResult);});
 const medicalTime=n=>Math.max(1,Math.round(Number(n)));
 function facilityPopup(f,item){return `<div class="facility-popup"><b>${escapeHtml(f.name)}</b><p>${escapeHtml(facilityTypeLabel(f.type))} · ${escapeHtml(f.subtype)}</p><p>예상 보행 약 ${medicalTime(item.minutes)}분 · 약 ${Math.round(item.distance).toLocaleString()}m</p><p>${escapeHtml(f.address)}</p><p>${escapeHtml(f.departments.join(' · ')||'진료과목 해당 없음')}</p><small>2026.09 제공 자료 · 실제 영업 여부 확인 필요</small></div>`;}
 function renderMedicalList(){
  if(medicalCategory===DRIVING_CATEGORY){renderDrivingList();return;}
  const items=(medicalResult?.items||[]).filter(item=>facilities[item.index].type===medicalCategory);
  $('#medicalList').innerHTML='';
  if(!items.length)$('#medicalList').innerHTML='<p class="real-pending">선택한 조건에 맞는 시설이 보행 범위 안에 없어요.</p>';
  $('#medicalList').innerHTML=items.slice(0,listLimit).map(item=>{const f=facilities[item.index];return `<button class="real-medical-row" data-medical="${item.index}"><span class="real-medical-icon ${facilityTier(f.type)}"></span><span class="real-medical-name"><strong>${escapeHtml(f.name)}</strong><small>${escapeHtml(facilityTypeLabel(f.type))}${f.subtype?' · '+escapeHtml(f.subtype):''}</small><small>${escapeHtml(f.departments.join(' · ')||'약국')}</small></span><span class="real-medical-time">약 ${medicalTime(item.minutes)}<small>분</small></span></button>`;}).join('')||'<p class="real-pending">선택한 조건에 맞는 시설이 보행 범위 안에 없어요.</p>';
  $('#moreFacilities').hidden=items.length<=listLimit;
  $('#moreFacilities').textContent=`더 보기 (${Math.min(listLimit,items.length)} / ${items.length})`;
  $$('[data-medical]').forEach(b=>b.onclick=()=>{const i=Number(b.dataset.medical),f=facilities[i],item=items.find(x=>x.index===i);map.setView([f.lat,f.lon],Math.max(map.getZoom(),16));L.popup().setLatLng([f.lat,f.lon]).setContent(facilityPopup(f,item)).openOn(map);});
 }
 $('#moreFacilities').onclick=()=>{listLimit+=10;renderMedicalList();};
 function showMedicalCategory(type){
  medicalCategory=type;listLimit=10;
  $('#backMedical').hidden=!type;
  $('#medicalTitle').textContent=type?facilityTypeLabel(type):'접근 가능한 의료시설';
  $('#medicalCounts').hidden=!!type;
  $('#medicalList').hidden=!type;
  if(type===DRIVING_CATEGORY){
   const rows=drivingRows();$('#medicalSummary').textContent=Array.isArray(rows)?`차량 30분 이내 · ${rows.length}개소 · 예상 시간순`:'차량 접근 자료 확인 중';
   renderDrivingList();return;
  }
  const total=type?(medicalResult?.items||[]).filter(item=>facilities[item.index].type===type).length:medicalResult?.items.length||0;
  $('#medicalSummary').textContent=type?`${walkMinutes}분 이내 · ${facilityTypeLabel(type)} ${total}개소`:`${walkMinutes}분 이내 · 선택 조건에 맞는 ${total}개소`;
  if(type)renderMedicalList();else $('#moreFacilities').hidden=true;
 }
 $('#backMedical').onclick=()=>showMedicalCategory(null);

 function renderMedical(result){
  medicalResult=result;listLimit=10;medicalMarkers.clearLayers();
  const types=getFacilityNames(),items=result.items;
  $('#medicalSummary').textContent=types.length?`${walkMinutes}분 이내 · 선택 조건에 맞는 ${items.length.toLocaleString()}개소`:'필요한 의료시설 종류를 선택해 주세요.';
  $('#medicalCounts').innerHTML=types.map(type=>{const nearest=items.find(x=>facilities[x.index].type===type);return `<button type="button" class="medical-category ${['1차 의원','2차 병원','3차 상급종합','약국'].indexOf(type)===0?'tier-one':type==='2차 병원'?'tier-two':type==='3차 상급종합'?'tier-three':'tier-pharmacy'}" data-category="${escapeHtml(type)}" aria-label="${escapeHtml(facilityTypeLabel(type))} ${result.counts[type]||0}개소 목록 보기"><span>${escapeHtml(facilityTypeLabel(type))} <i aria-hidden="true">›</i></span><b>${result.counts[type]||0}<small>개소</small></b><small>${nearest?'가장 가까운 곳 약 '+medicalTime(nearest.minutes)+'분':'선택 범위 내 없음'}</small></button>`;}).join('')+drivingCard();
  $$('[data-category]').forEach(button=>button.onclick=()=>showMedicalCategory(button.dataset.category));
  showMedicalCategory(types.includes(medicalCategory)||medicalCategory===DRIVING_CATEGORY?medicalCategory:null);
  for(const item of items){const f=facilities[item.index];L.marker([f.lat,f.lon],{title:f.name+' · 예상 보행 약 '+medicalTime(item.minutes)+'분',icon:L.divIcon({className:'medical-map-icon '+facilityTier(f.type),html:'',iconSize:[12,12],iconAnchor:[6,6]})}).bindTooltip(escapeHtml(f.name)+' · 약 '+medicalTime(item.minutes)+'분').bindPopup(facilityPopup(f,item)).addTo(medicalMarkers);}
  window.medicalDebug={scoreInputs:result.scoreInputs,complexId:selected.id,minutes:walkMinutes,total:items.length,counts:result.counts,facilities:items.map(i=>({id:facilities[i.index].id,type:facilities[i.index].type,minutes:i.minutes,departments:facilities[i.index].departments}))};
 }
 function resetMedical(message){$('#connectionReviewNote').textContent='';medicalCategory=null;$('#medicalTitle').textContent='접근 가능한 의료시설';$('#backMedical').hidden=true;$('#medicalSummary').textContent=message;$('#medicalCounts').hidden=false;$('#medicalCounts').innerHTML=selected?drivingCard():'';$$('[data-category]').forEach(b=>b.onclick=()=>showMedicalCategory(b.dataset.category));$('#medicalList').hidden=true;$('#medicalList').innerHTML='';$('#moreFacilities').hidden=true;}
 function matchingPrices(c){const cond=getConditions();return c.prices.filter(p=>p.area>=cond.areaMin&&p.area<=cond.areaMax&&p.median<=cond.budget*10000);}
 function primaryPrice(c){const matched=matchingPrices(c);return [...(matched.length?matched:c.prices)].sort((a,b)=>b.count-a.count)[0];}
 function refreshScores(){
  if(!scoreIndex||!scoreData)return;
  const conditions=getConditions(),speed=speedBand(clampAge(conditions.age))?.speed;
  const key=JSON.stringify([medicalScoreOptions(conditions),speed,conditions.walkMinutes,conditions.walkMode]);
  if(key===scoreKey)return;scoreKey=key;scoreCache=new Map();
  for(const c of allComplexes)scoreCache.set(c.id,indexedMedicalScore(c.id,conditions,speed,scoreIndex,scoreData));
 }
 function scoreFor(c){return scoreCache.get(c.id)||{status:'loading',total:null,perDepartment:[]};}
 function scoreText(c){const score=scoreFor(c);return score.total==null?(score.status==='no_selection'?'과목·약국 선택 필요':'계산 자료 확인 필요'):score.total.toFixed(1)+'점';}
 function renderScore(){
  if(!selected)return;refreshScores();const result=scoreFor(selected),known=result.total!=null;
  const box=$('.score-box');box.classList.toggle('score-pending',!known);
  const category=medicalFitCategory(result.total),badge=$('.score-letter');
  badge.innerHTML=category?medicalFitFace(category.key):'—';
  if(category)badge.dataset.fit=category.key;else delete badge.dataset.fit;
  badge.setAttribute('aria-label',category?`맞춤 적합도 ${category.label}`:'맞춤 적합도 계산 전');
  badge.title='맞춤 적합도 표시 점수 기준 · 적합 80점 이상 / 보통 60점 이상 80점 미만 / 미달 60점 미만';
  $('.score-value b').textContent=known?result.total.toFixed(1):'—';
  $('.score-description').textContent='내 조건 기준 맞춤 적합도';
  $$('.score-meter i').forEach((bar,i)=>{bar.classList.toggle('off',!known||result.total<(i+1)*10);});
  $('.score-foot').innerHTML='<span>'+ (known?'선택 범위 · 우선순위 반영':result.status==='no_selection'?'진료과목이나 약국을 선택해 주세요.':'보행 계산 자료 확인 필요')+'</span>';
  const common=indexedCommonMedicalScore(selected.id,getConditions(),scoreIndex,scoreData);
  let commonRow=$('#commonMedicalScore');if(!commonRow){commonRow=document.createElement('p');commonRow.id='commonMedicalScore';commonRow.className='common-medical-score';box.append(commonRow);}
  const minutes=getConditions().walkMode==='combined'?20:getConditions().walkMinutes;
  commonRow.textContent=common.total==null?'공통 의료점수 · 계산 자료 확인 필요':`공통 의료점수 ${common.total.toFixed(1)}점 · ${minutes}분`;
  commonRow.title='13개 진료과목과 약국의 동일 비중 평균 · 공통 보행속도 1.32m/s 기준';
  const rankKey=String(minutes);
  if(rankKey!==commonRankKey){commonRanks=medicalCommonRanks(allComplexes,getConditions(),scoreIndex,scoreData,rankGroups);commonRankKey=rankKey;}
  let rankRow=$('#commonMedicalRank');if(!rankRow){rankRow=document.createElement('p');rankRow.id='commonMedicalRank';rankRow.className='common-medical-rank';commonRow.after(rankRow);}
  const rankInfo=commonRanks.get(selected.id);
  if(rankInfo&&rankInfo.count>=2){
   const percent=Math.min(100,Math.max(.1,Math.ceil(rankInfo.upperPercent*10-1e-9)/10));
   rankRow.innerHTML=`같은 행정동 내 <strong>상위 ${percent}%</strong>입니다`;
  }else rankRow.textContent=medicalCommonRankText(rankInfo);
  rankRow.title=(rankInfo?`${rankInfo.name} · ${rankInfo.count}개 단지 기준${rankInfo.ties>1?' · 동점 포함':''}\n`:'')+'같은 행정동의 점수 계산 가능한 전체 분석 단지를 비교해요. 예산·면적·진료과목 선택과 무관하며, 선택 보행시간의 공통 의료점수 기준이에요. 동점은 같은 비율로 표시하며 동점 단지를 모두 포함해요. 2025년 실거래가 있는 분석 단지 기준 · 행정동 경계 2026.07';
  let detail=$('#scoreBreakdown');if(!detail){detail=document.createElement('details');detail.id='scoreBreakdown';detail.className='score-breakdown';box.append(detail);}
  detail.hidden=!known;detail.innerHTML='<summary>과목별 점수와 가중치</summary>'+result.perDepartment.map(d=>`<p><span>${escapeHtml(d.department)} <small>${(d.weight*100).toFixed(1)}%</small></span><b>${d.score.toFixed(1)}점</b></p>`).join('');
 }
 function drawCandidates(){
  const center=map.getCenter(),inView=visible.filter(c=>map.getBounds().contains([c.lat,c.lon]));const list=[...(inView.length?inView:visible)].sort((a,b)=>(scoreFor(b).total??-1)-(scoreFor(a).total??-1)||center.distanceTo([a.lat,a.lon])-center.distanceTo([b.lat,b.lon])).slice(0,3);
  $('#resultCount').textContent=`조건에 맞는 ${visible.length.toLocaleString()}개 단지`;
  $('.candidate-list').innerHTML=list.length?list.map(c=>{const p=primaryPrice(c);return `<button class="candidate ${selected?.id===c.id?'active':''}" data-complex="${c.id}"><strong>${escapeHtml(c.name)}</strong><p>${p?escapeHtml(money(p.median)):'가격 없음'} · ${p?.area??'—'}㎡</p><small class="candidate-score">의료 적합도 ${escapeHtml(scoreText(c))}</small></button>`;}).join(''):'<p class="empty-result">검색어나 예산·면적을 바꿔보세요.</p>';
  $$('[data-complex]').forEach(b=>b.onclick=()=>selectComplex(b.dataset.complex,true));
 }
 function drawComplexMarkers(){
  dots.clearLayers();markers.clear();
  const zoom=map.getZoom(),groups=[];
  // Group in screen pixels at the current zoom; keep individual complexes at street scale.
  const viewport=map.getBounds().pad(.25);
  for(const c of visible){
   if(!viewport.contains([c.lat,c.lon]))continue;
   const point=map.project([c.lat,c.lon],zoom);
   let group=zoom<15?groups.find(g=>g.center.distanceTo(point)<48):null;
   if(!group){group={center:point,members:[]};groups.push(group);}
   group.members.push(c);
   const n=group.members.length;group.center=L.point(group.center.x+(point.x-group.center.x)/n,group.center.y+(point.y-group.center.y)/n);
  }
  for(const group of groups){
   if(group.members.length===1){
    const c=group.members[0],marker=L.circleMarker([c.lat,c.lon],{radius:7,color:'#fff',weight:2,fillColor:'#007F70',fillOpacity:1});
    marker.bindTooltip(escapeHtml(c.name),{direction:'top'});marker.on('click',()=>selectComplex(c.id,true));dots.addLayer(marker);markers.set(c.id,marker);
   }else{
    const count=group.members.length,size=count>=100?48:count>=10?42:36;
    const marker=L.marker(map.unproject(group.center,zoom),{title:count+'개 단지 · 클릭하여 확대',icon:L.divIcon({className:'complex-cluster',html:'<span>'+count.toLocaleString('ko-KR')+'</span>',iconSize:[size,size],iconAnchor:[size/2,size/2]})});
    marker.bindTooltip(count+'개 단지 · 클릭하여 확대');
    marker.on('click',()=>map.fitBounds(L.latLngBounds(group.members.map(c=>[c.lat,c.lon])),{padding:[70,70],maxZoom:18}));
    dots.addLayer(marker);
   }
  }
 }
 map.on('moveend',drawComplexMarkers);
 function applyFilters(){
  if(!catalog||!medicalAccess){status('의료 조건 검색 자료를 불러오고 있어요.');return;}
  const query=$('#region').value.trim(),conditions=getConditions(),band=speedBand(clampAge(conditions.age));
  const housing=complexes.filter(c=>(!query||(c.name+' '+c.address).includes(query))&&matchingPrices(c).length);
  medicalReviewCount=0;searchWarning='';
  if((conditions.departments.length||conditions.includePharmacy)&&!band)searchWarning='20세 미만 보행속도 기준이 정해지지 않아 의료 조건을 검색할 수 없어요.';
  visible=housing.filter(c=>{const result=evaluateMedicalSearch(c,conditions,medicalAccess,band?.speed);if(result.reason==='connection_review')medicalReviewCount++;return result.matches;});
  refreshScores();
  drawComplexMarkers();
  drawCandidates();
  if(!$('#searchResultStatus').hidden)$('#searchResultStatus').textContent=searchWarning||`검색 결과 ${visible.length.toLocaleString('ko-KR')}개 단지`;
  $('.detail').classList.toggle('no-search-results',!visible.length);
  let empty=$('#emptySearchDetail');if(!empty){empty=document.createElement('div');empty.id='emptySearchDetail';empty.className='empty-search-detail';$('.detail').prepend(empty);}
  empty.hidden=!!visible.length;empty.textContent=searchWarning||'조건에 맞는 단지가 없어요. 지역·예산·면적 또는 의료 조건을 바꿔보세요.';
  if(visible.length&&(!selected||!visible.some(c=>c.id===selected.id)))selectComplex([...visible].sort((a,b)=>(scoreFor(b).total??-1)-(scoreFor(a).total??-1)||b.tradeCount-a.tradeCount)[0].id,!overviewPending);
  else if(selected){selectedPrice=primaryPrice(selected);renderDetail();}
  if(!visible.length){clearWalk();requestId++;resetMedical('단지를 선택하면 접근 가능한 시설을 표시해요.');status(searchWarning||'조건에 맞는 단지가 없어요. 주거 조건이나 의료 조건을 바꿔주세요.');$('#walkSummary').textContent='조건에 맞는 단지가 없어 보행 범위를 숨겼어요.';}
  $('#map-caption').textContent=query?`${provinceName} · ${query}`:`${provinceName} · 2025년 실거래 관측 단지`;
  if(visible.length)scheduleWalk();
 }
 document.addEventListener('medicalprioritychange',()=>{refreshScores();if(selected)renderScore();drawCandidates();});
 document.addEventListener('areaunitchange',()=>{if(selected)renderDetail();});
 function renderDetail(){
  if(!selected)return;
  const c=selected;selectedPrice=c.prices.find(p=>p===selectedPrice)||primaryPrice(c);
  const p=selectedPrice;
  updateFavoriteHeart();
  renderTertiaryAccess();renderScore();
  $('#houseName').textContent=c.name;$('#address').textContent=c.address;
  $('#housePrice').textContent=p?money(p.median):'집계 없음';$('#houseArea').textContent=p?`전용 ${formatArea(p.area)}`:'—';
  $('#houseFloor').textContent=p?`${p.count}건 집계`:'';$('#houseYear').textContent=c.builtYears?`${c.builtYears}년 준공`:'';
  $('#transaction').textContent=p?`최근 계약 ${p.latest} · 집계기간 2025.01–12 · 현재 매물 아님`:'';
  let select=$('#priceArea');if(!select){select=document.createElement('select');select.id='priceArea';select.setAttribute('aria-label','실거래 전용면적 선택');$('.detail-top').append(select);}
  select.innerHTML=c.prices.map((p,i)=>`<option value="${i}" ${p===selectedPrice?'selected':''}>전용 ${formatArea(p.area)} · ${p.count}건</option>`).join('');
  select.onchange=()=>{selectedPrice=c.prices[Number(select.value)];renderDetail();};
  $('#snapDistance').textContent=Number.isFinite(c.snap)?`${c.snap.toFixed(1)}m`:'연결 확인 중';
  $('#addCompare').textContent=selectedHouses.includes(c.id)?'비교 목록에 담긴 단지':'비교 목록에 담기';
 }
 function selectComplex(id,pan){
  const c=byId.get(id);if(!c)return;selected=c;currentHouse=id;selectedPrice=null;renderDetail();
  if(pin)pin.remove();pin=L.marker([c.lat,c.lon],{icon:L.divIcon({className:'selected-real-pin',html:'<svg width="28" height="28" viewBox="0 0 22 22" aria-hidden="true"><path d="M11 20.5C9 17.6 3.5 13.1 3.5 9a7.5 7.5 0 1 1 15 0c0 4.1-5.5 8.6-7.5 11.5Z" fill="#FF9000" stroke="white" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>',iconSize:[28,28],iconAnchor:[14,26]})}).addTo(map);
  if(pan)map.setView([c.lat,c.lon],Math.max(map.getZoom(),15));drawCandidates();scheduleWalk();
 }
 showHouse=id=>selectComplex(id,false);
 function scheduleWalk(){
  refreshScores();if(selected)renderScore();if(complexes.length)drawCandidates();
  clearTimeout(debounce);requestId++;clearWalk();
  resetMedical('시설까지의 보행시간을 계산하고 있어요.');
  if(complexes.length&&!visible.length){resetMedical('단지를 선택하면 접근 가능한 시설을 표시해요.');$('#walkResult').textContent='검색 결과 없음';$('#walkSummary').textContent='예산·면적 또는 검색어를 바꿔주세요.';$('#walkDistance').textContent='—';status('조건에 맞는 단지가 없어요.');return;}
  const band=speedBand(clampAge($('#age').value));
  if(!band){resetMedical('20세 미만의 보행속도 기준이 정해지지 않아 접근성을 계산하지 않아요.');$('#walkResult').textContent='기준 미정';$('#walkSummary').textContent='20세 미만은 보행속도 기준을 확정한 뒤 제공해요.';$('#walkDistance').textContent='—';status('20세 미만 보행권은 표시하지 않아요.');return;}
  const combined = walkMode === 'combined';
  roads.options.fill = combined ? 'rgba(0,132,255,.1)' : 'rgba(0,132,255,.2)';
  $('#rangeLegend')?.remove();
  if(combined) $('.legend').insertAdjacentHTML('beforeend','<p id="rangeLegend" class="range-legend"><span><i style="background:rgba(0,100,220,.38);border:1px dashed #0064DC"></i>10분</span><span><i style="background:rgba(0,132,255,.22);border:1px dashed #0084FF"></i>15분</span><span><i style="background:rgba(0,132,255,.1);border:1px dashed #0084FF"></i>20분</span></p>');
  $('#walkResult').textContent=combined?'10·15·20분 통합':`${walkMinutes}분 보행권`;
  $('#walkDistance').textContent=`${Math.round(band.speed*walkMinutes*60).toLocaleString()}m`;
  if(!selected||!ready){$('#walkSummary').textContent='보행망을 준비하고 있어요.';return;}
  $('#walkSummary').textContent='실제 길을 따라 보행 범위를 계산하고 있어요.';status('보행 범위 계산 중…');
  const seq=requestId;debounce=setTimeout(()=>worker.postMessage({type:'calculate',requestId:seq,complex:selected,speed:band.speed,minutes:walkMinutes,conditions:getConditions()}),120);
 }
 updateWalking=()=>{const age=clampAge($('#age').value),band=speedBand(age);$('#ageNote').textContent=band?`${band.label} · ${band.speed} m/s · Obuchi et al.(2020)`:'20세 미만 보행속도 기준은 미정이에요.';scheduleWalk();};
 worker.onmessage=({data})=>{
  if(data.type==='ready'){ready=true;scheduleWalk();return;}
  if(data.requestId!==undefined&&data.requestId!==requestId)return;
  if(data.type==='error'){resetMedical(data.message||'시설 접근성을 계산하지 못했어요. 다시 시도해 주세요.');status(data.message);$('#walkSummary').textContent=data.message;return;}
  if(data.type==='progress'){status(data.message);$('#walkSummary').textContent=data.message;return;}
  if(data.type==='result'){
   if(walkMode==='combined' && data.minutes<20){
    const layer=data.minutes===15?range15:range10;layer.addData(data.geojson);layer.bringToFront();
    if(data.minutes===15)worker.postMessage({type:'calculate',requestId,complex:selected,speed:speedBand(clampAge($('#age').value)).speed,minutes:10,conditions:getConditions()});
    return;
   }
   facilities=data.facilities||seoulFacilities;
   if(Number.isFinite(data.snap)){selected.snap=data.snap;renderDetail();}
   roads.addData(data.geojson);roads.bringToFront();
   if(walkMode==='combined')worker.postMessage({type:'calculate',requestId,complex:selected,speed:speedBand(clampAge($('#age').value)).speed,minutes:15,conditions:getConditions()});
   const band=speedBand(clampAge($('#age').value));
   $('#walkSummary').textContent=walkMode==='combined'?`${band.label} 기준 10·15·20분 범위를 함께 표시해요. 의료시설 목록은 20분 기준이에요.`:`${band.label} 기준 ${band.speed} m/s로 ${walkMinutes}분 이내 도달 가능한 길이에요.`;
   status(`${selected.name} · ${walkMinutes}분 보행 범위`);
   renderMedical(data.medical);$('#connectionReviewNote').textContent=data.medicalConnectionReview?`이 조회 지역의 시설 ${data.medicalConnectionReview}곳은 보행로 연결을 확인해야 해 집계에서 보류했어요.`:'';
   window.walkDebug={complexId:selected.id,speed:band.speed,minutes:walkMinutes,budget:data.budget,reachableNodes:data.reached,roadLength:data.roadLength,features:data.geojson.features.length,networkSource:data.networkSource||'prepared Seoul OSM',networkRegion:data.networkRegion||'seoul'};
  }
 };
 worker.onerror=()=>{status('보행망을 불러오지 못했어요. 페이지를 새로고침해 주세요.');};
 $('#apply').onclick=()=>{
  if(!catalog||!medicalAccess||!complexes.length){notify('단지·의료 조건 검색 자료를 불러온 뒤 다시 검색해 주세요.');return;}
  applyFilters();
  const result=$('#searchResultStatus');result.hidden=false;
  result.textContent=searchWarning||`검색 결과 ${visible.length.toLocaleString('ko-KR')}개 단지`;
  notify(searchWarning||(visible.length?`주거·의료 조건에 맞는 ${visible.length.toLocaleString('ko-KR')}개 단지를 찾았어요.`:'조건에 맞는 단지가 없어요. 주거 조건이나 의료 조건을 바꿔보세요.'));
 };
 $('#region').oninput=()=>{regionUnset=!$('#region').value.trim();$('#regionToggle').setAttribute('aria-pressed',String(regionUnset));markDirty();clearTimeout(window.realSearchTimer);window.realSearchTimer=setTimeout(applyFilters,220);};
 $('#regionToggle').onclick=()=>{$('#region').value='';regionUnset=true;$('#regionToggle').setAttribute('aria-pressed','true');applyFilters();markDirty();};
 updateRegionUI=()=>{$('#regionToggle').setAttribute('aria-pressed',String(regionUnset));$('#regionMode').textContent=provinceName+' 안에서 단지·동·구 이름으로 검색해요';};
 const oldApplyConditions=applyConditions;
 applyConditions=c=>{oldApplyConditions(c);if(c.provinceId&&c.provinceId!==provinceId)loadProvince(c.provinceId);else if(complexes.length)applyFilters();};
 const oldGetConditions=getConditions;getConditions=()=>({...oldGetConditions(),provinceId});
 $('#locate').onclick=()=>selected?map.setView([selected.lat,selected.lon],16):map.setView([37.558,126.995],12);
 $('#zoomIn').onclick=()=>map.zoomIn();$('#zoomOut').onclick=()=>map.zoomOut();
 map.on('moveend',drawCandidates);
 renderSelected=()=>{
  $('#compareCount').textContent=selectedHouses.length;
  $('#selectedHouses').innerHTML=selectedHouses.length?selectedHouses.map(id=>{const c=byId.get(id),p=primaryPrice(c);return `<div class="selected-house"><button data-open-house="${id}"><strong>${escapeHtml(c.name)}</strong><small>${p?escapeHtml(money(p.median)):'—'} · ${p?.area??'—'}㎡</small></button><button class="remove-house" data-remove-house="${id}" aria-label="비교에서 삭제">×</button></div>`;}).join(''):'<p class="empty-list">비교할 단지를 담아보세요.</p>';
  $$('[data-open-house]').forEach(b=>b.onclick=()=>selectComplex(b.dataset.openHouse,true));
  $$('[data-remove-house]').forEach(b=>b.onclick=()=>{selectedHouses=selectedHouses.filter(id=>id!==b.dataset.removeHouse);renderSelected();renderDetail();});
 };
 const MAX_COMPARE=5;
 $('#closeCompareLimit').onclick=()=>$('#compareLimitDialog').close();
 $('#addCompare').onclick=()=>{
  if(!selected)return;
  if(selectedHouses.includes(selected.id)){notify('이미 비교 목록에 담긴 단지예요.');return;}
  if(selectedHouses.length>=MAX_COMPARE){$('#compareLimitDialog').showModal();return;}
  selectedHouses.push(selected.id);renderSelected();renderDetail();notify('비교 목록에 담았어요.');
 };
 $('#compareFavorites').onclick=()=>openComparison(readFavorites().filter(x=>favoriteComparisons.has(x.complex.id)).map(x=>x.complex));
 $('#compare').onclick=()=>openComparison(selectedHouses.map(id=>byId.get(id)));
 function comparisonRegion(c){
  const parts=String(c.region||c.address||'').trim().split(/\s+/),result=parts.slice(0,1);
  for(let i=1;i<parts.length&&/[시군구]$/.test(parts[i]);i++)result.push(parts[i]);
  return result.join(' ')||'정보 없음';
 }
 function openComparison(list){
  refreshScores();
  if(!list.length){notify('비교할 단지를 먼저 담아주세요.');return;}
  $('#comparePersona').textContent='2025년 동일 단지·전용면적별 실거래 중앙값';
  $('.modal-card h2').textContent='선택한 단지 한 눈에 보기';
  $('.modal-card thead tr').innerHTML='<th>비교 기준</th>'+list.map(c=>'<th>'+escapeHtml(c.name)+'</th>').join('');
  const rows=[['시군구',...list.map(comparisonRegion)],['대표 전용면적',...list.map(c=>{const area=primaryPrice(c)?.area;return area==null?'—':`${area}㎡ (${(Number(area)/3.305785).toFixed(1)}평)`;})],['실거래 중앙값',...list.map(c=>money(primaryPrice(c).median))],['전용면적 평당 중앙값',...list.map(c=>{const p=primaryPrice(c);return p&&Number.isFinite(p.median)&&p.area>0?Math.round(p.median*3.305785/p.area).toLocaleString('ko-KR')+'만 원/평':'—';})],['집계 건수',...list.map(c=>primaryPrice(c).count+'건')],['건축연도',...list.map(c=>c.builtYears?`${c.builtYears}년`:'정보 없음')],['공통 의료점수',...list.map(c=>{const common=indexedCommonMedicalScore(c.id,getConditions(),scoreIndex,scoreData);return common.total==null?'계산 자료 확인 필요':common.total.toFixed(1)+'점';})],['맞춤 적합도',...list.map(c=>scoreText(c))],['의료 접근성 · 행정동 내 상위 비율',...list.map(c=>medicalCommonRankText(commonRanks.get(c.id),true))],['3차 병원 · 차량 30분 내(추정)',...list.map(c=>tertiaryText(c))]];
  refreshScores();const knownScores=list.map(c=>scoreFor(c).total).filter(Number.isFinite),best=knownScores.length?Math.max(...knownScores):null;
  const commonScores=list.map(c=>indexedCommonMedicalScore(c.id,getConditions(),scoreIndex,scoreData).total),knownCommon=commonScores.filter(Number.isFinite),bestCommon=knownCommon.length?Math.max(...knownCommon):null;
  $('#compareBody').innerHTML=rows.map(row=>'<tr>'+row.map((value,i)=>{
   const available=i>0&&((row[0]==='3차 병원 · 차량 30분 내(추정)'&&value==='있음')||(row[0]==='맞춤 적합도'&&best!==null&&scoreFor(list[i-1]).total!==null&&Math.abs(scoreFor(list[i-1]).total-best)<1e-9)||(row[0]==='공통 의료점수'&&bestCommon!==null&&commonScores[i-1]!==null&&Math.abs(commonScores[i-1]-bestCommon)<1e-9));
   return `<${i?'td':'th'}${available?' class="compare-availability-positive"':''}>${escapeHtml(value)}</${i?'td':'th'}>`;
  }).join('')+'</tr>').join('');
  $('.modal-card>p:last-of-type').textContent='대표 면적은 현재 조건에 맞는 면적 중 거래 건수가 가장 많은 면적입니다. 평당 가격은 전용면적 기준입니다.';
  $('#modal').classList.add('open');$('#closeModal').focus();
 };
 async function loadProvince(id){
  const region=id==='all'?{id:'all',name:'전국'}:catalog.regions.find(r=>r.id===id);if(!region)return;
  const loadId=++regionLoadId;requestId++;clearTimeout(debounce);clearWalk();
  provinceId=id;provinceName=region.name;$('#provinceSelect').value=id;updateRegionUI();const shareUrl=new URL(location.href);shareUrl.searchParams.set('province',id);history.replaceState(null,'',shareUrl);
  status(region.name+' 단지 자료를 불러오고 있어요.');
  try{const targets=id==='all'?catalog.regions:[region];const batches=await Promise.all(targets.map(async r=>{if(regionRows.has(r.id))return regionRows.get(r.id);const response=await fetch(r.url);if(!response.ok)throw Error('지역 단지 자료를 읽지 못했어요.');return response.json();}));const rows=batches.flat();if(loadId!==regionLoadId)return;
   complexes=rows;for(const c of rows)byId.set(c.id,c);
   selected=null;selectedPrice=null;if(pin){pin.remove();pin=null;}
   overviewPending=id==='all';if(overviewPending&&rows.length)map.fitBounds(L.latLngBounds(rows.map(c=>[c.lat,c.lon])),{padding:[55,55]});
   applyFilters();overviewPending=false;updateWalking();window.realComplexCount=catalog.complexes;window.currentRegion=region.name;
  }catch(e){if(loadId===regionLoadId){complexes=[];visible=[];dots.clearLayers();resetMedical('지역 자료를 불러오지 못했어요.');status(e.message);}}
 }
 $('#provinceSelect').onchange=()=>{$('#region').value='';regionUnset=true;markDirty();loadProvince($('#provinceSelect').value);};
 try{
  status('전국 지역 목록과 보행망을 준비하고 있어요.');
  const [catalogResponse,medicalResponse,accessResponse,rankResponse]=await Promise.all([fetch('./data/national/catalog.json'),fetch('./data/facilities.json'),fetch('./data/national/medical_access.json?v=repo-map-k2-20261213'),fetch('./data/national/medical_rank_groups.json?v=admin-rank-20261213').catch(()=>null)]);
  if(!catalogResponse.ok||!medicalResponse.ok||!accessResponse.ok)throw Error('단지·의료 조건 검색 자료를 읽지 못했어요. 새로고침해 주세요.');
  [catalog,seoulFacilities,medicalAccess]=await Promise.all([catalogResponse.json(),medicalResponse.json(),accessResponse.json()]);facilities=seoulFacilities;rankGroups=rankResponse?.ok?await rankResponse.json():null;
  status('전국 의료 적합도 자료를 불러오고 있어요.');
  const scoreManifestUrl=new URL('./data/national/medical_scores.json?v=score-parts-k2-20261213',location.href);
  const [scoreManifest,batches]=await Promise.all([fetch(scoreManifestUrl),Promise.all(catalog.regions.map(async r=>{const response=await fetch(r.url);if(!response.ok)throw Error('지역 단지 자료를 읽지 못했어요.');const rows=await response.json();regionRows.set(r.id,rows);return rows;}))]);
  if(!scoreManifest.ok)throw Error('의료 적합도 자료를 읽지 못했어요. 새로고침해 주세요.');
  scoreIndex=await scoreManifest.json();if(scoreIndex.model!=='nearest-choice-70-30-k2')throw Error('새 점수 자료가 일치하지 않아요. 새로고침해 주세요.');scoreData=await loadMedicalScoreData(scoreIndex,scoreManifestUrl);
  if(scoreData.length!==scoreIndex.shape.reduce((n,v)=>n*v,1))throw Error('의료 적합도 자료 크기가 맞지 않아요.');
  scoreIndex.offsets=new Map(scoreIndex.complexIds.map((id,i)=>[id,i]));allComplexes=batches.flat();for(const c of allComplexes)byId.set(c.id,c);

  $('#provinceSelect').innerHTML='<option value="all">전국 · '+catalog.complexes.toLocaleString()+'개 단지</option>'+catalog.regions.map(r=>`<option value="${r.id}">${escapeHtml(r.name)} · ${r.count.toLocaleString()}개 단지</option>`).join('');
  renderSelected();worker.postMessage({type:'init',facilities:seoulFacilities});const requested=new URLSearchParams(location.search).get('province');await loadProvince(requested==='all'?'all':catalog.regions.find(r=>r.id===requested||r.name===requested)?.id||'r00');
  window.realMap=map;window.nationalCatalog=catalog;
 }catch(e){status(e.message);}
})();
