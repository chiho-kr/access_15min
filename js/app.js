/* 의세권 프로토타입 — 지도·시설·주택·거래·점수는 가상 데이터다.
   실제 분석 결과와 연결되기 전까지 점수 숫자는 화면 구성을 보여주는 예시일 뿐이다. */
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];

/* ---------- 보행속도 기준 (확정) ----------
   출처: Obuchi, Kawai, Murakawa (2020), Geriatr Gerontol Int 20:664–669, https://doi.org/10.1111/ggi.13931
   연령대별 남녀 값의 단순 평균. 성별은 입력받지 않는다. 20세 미만 기준은 미확정. */
const COMMON_SPEED = 1.32;          // 공통 점수: 성인 평균 (20~59세 남녀 평균)
const COMMON_MINUTES = 15;          // 기본 보행시간
const SPEED_BANDS = [
  { min: 80, speed: 1.22, label: '80세 이상' },
  { min: 70, speed: 1.27, label: '70~79세' },
  { min: 60, speed: 1.31, label: '60~69세' },
  { min: 20, speed: 1.32, label: '20~59세' }
];
function speedBand(age) { return SPEED_BANDS.find(b => age >= b.min) || null; }

/* ---------- 선택 항목 ---------- */
const FACILITY_NAMES = ['1차 의원', '2차 병원'];
const DEPT_OPTIONS = ['내과', '가정의학과', '소아청소년과', '정형외과', '이비인후과', '산부인과', '안과', '피부과', '신경과', '정신건강의학과', '비뇨의학과', '재활의학과', '치과'];
// 진료과목과 약국만 순위를 갖는다. 시설 종류는 검색·표시 필터이며 점수 차등 가중치가 아니다.

const DEFAULT_CONDITIONS = {
  region: '', regionUnset: true,
  budget: 6, areaMin: 59, areaMax: 84,
  age: 54, walkMinutes: 15,
  facilities: [...FACILITY_NAMES],
  departments: ['내과'], includePharmacy: true,
  priorities: ['내과', '약국']
};

/* ---------- 가상 주택 데이터 ---------- */
const houses = {
  A: { name: '가온한빛 아파트', price: '4억 8,000만', area: '59.4', floor: '5층', year: '2008년 준공', date: '2025.09.22', dong: '가온동', addr: '서울시 서대문구 가온동 · 가상 주소', common: 74, personal: 77, rankCommon: 21, rankPersonal: 29, base: 120, clinic: '1차 · 가온연세의원', clinicTime: 9 },
  B: { name: '새봄파크 아파트', price: '4억 9,000만', area: '74.2', floor: '11층', year: '2015년 준공', date: '2025.10.08', dong: '새봄동', addr: '서울시 종로구 새봄동 · 가상 주소', common: 79, personal: 74, rankCommon: 12, rankPersonal: 32, base: 80, clinic: '1차 · 새봄365의원', clinicTime: 7 },
  C: { name: '온유리버뷰 아파트', price: '5억 0,000만', area: '59.8', floor: '8층', year: '2012년 준공', date: '2025.10.16', dong: '가온동', addr: '서울시 서대문구 가온동 · 가상 주소', common: 85, personal: 89, rankCommon: 6, rankPersonal: 8, base: 120, clinic: '1차 · 가온내과의원', clinicTime: 6 }
};

/* ---------- 상태 ---------- */
let currentHouse = 'C', walkMinutes = 15, regionUnset = true, departments = [], addingDept = false, includePharmacy = true;
let selectedHouses = ['A', 'B', 'C'];
let activeProfileId = null, profileDirty = false, walkMode = 'single';

function grade(n) { return n >= 85 ? 'A' : n >= 70 ? 'B' : n >= 55 ? 'C' : 'D'; }   // 등급 구간은 설명용 가정
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function notify(s) { $('#toast').textContent = s; $('#toast').classList.add('show'); clearTimeout(window.toastTimer); window.toastTimer = setTimeout(() => $('#toast').classList.remove('show'), 2600); }

/* ---------- 조건 읽기·쓰기 ---------- */
function getConditions() {
  return {
    region: $('#region').value.trim(),
    regionUnset,
    budget: +$('#budgetSlider').value,
    areaMin: +$('#areaMin').value,
    areaMax: +$('#areaMax').value,
    age: clampAge($('#age').value),
    walkMinutes, walkMode,
    facilities: $$('.facilities .chip').filter(b => b.classList.contains('on')).map(b => b.dataset.facility),
    departments: [...departments], includePharmacy,
    priorities: $$('.priority-item').map(row => row.dataset.priority)
  };
}

function applyConditions(c) {
  const d = { ...DEFAULT_CONDITIONS, ...c };
  $('#region').value = d.region || '';
  regionUnset = d.region ? false : d.regionUnset !== false;
  $('#budgetSlider').value = d.budget;
  $('#areaMin').value = d.areaMin;
  $('#areaMax').value = d.areaMax;
  $('#age').value = d.age;
  walkMode = d.walkMode === 'combined' ? 'combined' : 'single';
  walkMinutes = [10, 15, 20].includes(d.walkMinutes) ? d.walkMinutes : 15;
  if (walkMode === 'combined') walkMinutes = 20;
  $$('#time button').forEach(b => b.classList.toggle('on', walkMode === 'combined' ? !!b.dataset.combined : !b.dataset.combined && parseInt(b.textContent) === walkMinutes));
  $$('.facilities .chip').forEach(b => {const on=d.facilities.includes(b.dataset.facility);b.classList.toggle('on',on);b.setAttribute('aria-pressed',String(on));});
  departments = [...new Set(d.departments.filter(value => DEPT_OPTIONS.includes(value)))];
  includePharmacy = typeof c?.includePharmacy === 'boolean' ? c.includePharmacy : Array.isArray(c?.facilities) ? c.facilities.includes('약국') : DEFAULT_CONDITIONS.includePharmacy;
  addingDept = false;
  updateSliders();
  updateRegionUI();
  updateWalking();
  renderDepartments();
  renderPriorities(d.priorities);
  showHouse(currentHouse);
}

function markDirty() {
  if (activeProfileId) { profileDirty = true; renderProfiles(); }
}

/* ---------- 지역 ---------- */
function updateRegionUI() {
  const value = $('#region').value.trim();
  $('#regionToggle').setAttribute('aria-pressed', String(regionUnset));
  $('#regionMode').textContent = regionUnset ? '지역 미지정 · 조건에 맞는 후보 지역부터 찾아요' : value ? `${value} 안에서 찾아요` : '희망 지역을 검색해 주세요';
  $('#map-caption').textContent = regionUnset || !value ? '지역 미지정 · 서울 서북권 예시' : `${value} · 예시`;
}
$('#region').oninput = () => { regionUnset = !$('#region').value.trim(); updateRegionUI(); markDirty(); };
$('#regionToggle').onclick = () => {
  regionUnset = !regionUnset;
  if (regionUnset) $('#region').value = '';
  else $('#region').focus();
  updateRegionUI(); markDirty();
};

let areaUnit = 'sqm';
function formatAreaNumber(value) { return areaUnit === 'pyeong' ? (Number(value) / 3.305785).toFixed(1) : String(Number(value)); }
function formatArea(value) { return formatAreaNumber(value) + (areaUnit === 'pyeong' ? '평' : '㎡'); }
function toggleAreaUnit() {
  areaUnit = areaUnit === 'sqm' ? 'pyeong' : 'sqm';
  for (const button of $$('.area-unit-toggle')) button.textContent = areaUnit === 'sqm' ? '평으로 보기' : '㎡로 보기';
  updateSliders();
  document.dispatchEvent(new Event('areaunitchange'));
}
$('#filterAreaUnit').onclick = toggleAreaUnit;
$('#detailAreaUnit').onclick = toggleAreaUnit;
/* ---------- 예산·면적 ---------- */
function updateSliders(source) {
  let lo = +$('#areaMin').value, hi = +$('#areaMax').value;
  if (lo > hi) { if (source === 'areaMin') hi = lo; else lo = hi; $('#areaMin').value = lo; $('#areaMax').value = hi; }
  const budget = +$('#budgetSlider').value;
  $('#budget').textContent = budget.toFixed(1).replace('.0', '') + '억 원 이하';
  $('#area').textContent = formatAreaNumber(lo) + ' ~ ' + formatArea(hi);
  $('#areaScaleLabels').innerHTML = [20,85,150].map(value => '<span>' + formatArea(value) + '</span>').join('');
  const b = (budget - 1) / 9 * 100;
  $('#budgetSlider').style.background = `linear-gradient(to right,#ff9000 ${b}%,#eceff1 ${b}%)`;
  const l = (lo - 20) / 130 * 100, h = (hi - 20) / 130 * 100;
  $('.dual-track').style.background = `linear-gradient(to right,#eceff1 ${l}%,#ff9000 ${l}%,#ff9000 ${h}%,#eceff1 ${h}%)`;
}
['budgetSlider', 'areaMin', 'areaMax'].forEach(id => $('#' + id).oninput = () => { updateSliders(id); markDirty(); });

/* ---------- 나이·보행시간 ---------- */
function clampAge(v) { return Math.max(1, Math.min(120, Math.round(Number(v)) || DEFAULT_CONDITIONS.age)); }

function updateWalking() {
  const age = clampAge($('#age').value);
  const band = speedBand(age);
  const walk = $('#walkArea');
  if (!band) {
    $('#ageNote').textContent = '20세 미만 보행속도 기준은 아직 정하지 않았어요 · 보행권을 표시하지 않아요';
    $('#map').classList.add('walk-hidden');
    walk.removeAttribute('transform');
  } else {
    const meters = Math.round(band.speed * 60 * walkMinutes);
    $('#ageNote').textContent = `${band.label} 기준 ${band.speed} m/s · ${walkMinutes}분 약 ${meters.toLocaleString()}m · Obuchi et al.(2020)`;
    $('#map').classList.remove('walk-hidden');
    // 가상 지도: 공통 기준(1.32 m/s, 15분) 대비 권역 크기 비율로 보행권 도형을 확대·축소한다.
    const s = (band.speed * walkMinutes) / (COMMON_SPEED * COMMON_MINUTES);
    walk.setAttribute('transform', `translate(340 367) scale(${s.toFixed(3)}) translate(-340 -367)`);
  }
  $('.legend').innerHTML = $('.legend').innerHTML.replace(/\d+분 보행권/g, walkMinutes + '분 보행권');
}
$('#age').oninput = () => { updateWalking(); markDirty(); };
$('#age').onchange = () => { $('#age').value = clampAge($('#age').value); updateWalking(); };
$$('#time button').forEach(b => b.onclick = () => {
  $$('#time button').forEach(x => x.classList.remove('on'));
  b.classList.add('on');
  walkMode = b.dataset.combined ? 'combined' : 'single';
  walkMinutes = walkMode === 'combined' ? 20 : parseInt(b.textContent);
  updateWalking(); markDirty();
});

/* ---------- 의료시설·진료과목 ---------- */
$$('.facilities .chip').forEach((b, i) => {
  b.dataset.facility = FACILITY_NAMES[i];
  b.setAttribute('aria-pressed', String(b.classList.contains('on')));
  b.onclick = () => { b.classList.toggle('on'); b.setAttribute('aria-pressed', String(b.classList.contains('on'))); syncMedicalPriorities(); };
});

function renderDepartments() {
  const chips = departments.map(d => `<span class="chip on dept-chip">${escapeHtml(d)}<button type="button" class="remove-dept" data-dept="${escapeHtml(d)}" aria-label="${escapeHtml(d)} 삭제">×</button></span>`).join('');
  const left = DEPT_OPTIONS.filter(o => !departments.includes(o));
  let adder = '';
  if (addingDept && left.length) adder = `<select class="dept-select" id="deptSelect" aria-label="추가할 진료과목"><option value="">진료과목 선택</option>${left.map(o => `<option>${o}</option>`).join('')}</select>`;
  else if (left.length) adder = '<button type="button" class="chip add-dept" id="addDept">+ 진료과목 추가</button>';
  $('#departments').innerHTML = chips + `<button type="button" class="chip${includePharmacy ? ' on' : ''}" id="pharmacyPriority" aria-pressed="${includePharmacy}">${includePharmacy ? '✓ ' : ''}약국</button>` + adder;
  $('#pharmacyPriority').onclick = () => { includePharmacy = !includePharmacy; renderDepartments(); syncMedicalPriorities(); };
  $$('.remove-dept').forEach(b => b.onclick = () => { departments = departments.filter(d => d !== b.dataset.dept); renderDepartments(); syncMedicalPriorities(); });
  const add = $('#addDept');
  if (add) add.onclick = () => { addingDept = true; renderDepartments(); $('#deptSelect').focus(); };
  const sel = $('#deptSelect');
  if (sel) {
    sel.onchange = () => { if (sel.value) departments.push(sel.value); addingDept = false; renderDepartments(); syncMedicalPriorities(); };
    sel.onblur = () => setTimeout(() => { if (addingDept) { addingDept = false; renderDepartments(); } }, 150);
    sel.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); addingDept = false; renderDepartments(); } };
  }
}

/* ---------- 우선순위 ---------- */
function renumber() {
  $$('.priority-item').forEach((row, i) => {
    row.querySelector('.rank-number').textContent = (i + 1) + '순위';
    row.querySelector('.drag-handle').setAttribute('aria-label', (i + 1) + '순위 ' + row.dataset.priority + ' 순서 이동');
  });
}
function syncMedicalPriorities() {
  renderPriorities($$('.priority-item').map(row => row.dataset.priority));
  showHouse(currentHouse);
  markDirty();
}
function renderPriorities(values = []) {
  const priorityOptions = [...new Set([...departments, ...(includePharmacy ? ['약국'] : [])])];
  const previous = (Array.isArray(values) ? values : []).map(value => value === '3차 상급종합병원' ? '3차 상급종합' : value);
  values = [...new Set([...previous.filter(value => priorityOptions.includes(value)), ...priorityOptions])];
  $('#priorityList').innerHTML = values.map(value => `<li class="priority-item" data-priority="${escapeHtml(value)}"><button class="drag-handle" title="드래그 또는 위아래 방향키로 이동">⠿</button><span class="rank-number"></span><span class="priority-name">${escapeHtml(value)}</span></li>`).join('');
  if (!values.length) $('#priorityList').innerHTML = '<li class="priority-empty">진료과목이나 약국을 선택하면 우선순위가 표시돼요.</li>';
  renumber();
  $$('.drag-handle').forEach(handle => {
    handle.onpointerdown = e => {
      if (e.button !== 0) return;
      e.preventDefault();
      const item = handle.closest('li');
      item.classList.add('dragging');
      const move = ev => {
        const other = [...$('#priorityList').children].filter(r => r !== item);
        const before = other.find(r => ev.clientY < r.getBoundingClientRect().top + r.offsetHeight / 2);
        $('#priorityList').insertBefore(item, before || null);
        renumber();
      };
      const end = () => {
        item.classList.remove('dragging');
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', end);
        document.removeEventListener('pointercancel', end);
        $('#rankStatus').textContent = '고려사항 순서가 변경되었습니다.';
        document.dispatchEvent(new Event('medicalprioritychange'));
        markDirty();
      };
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', end);
      document.addEventListener('pointercancel', end);
    };
    handle.onkeydown = e => {
      if (!['ArrowUp', 'ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      const row = handle.closest('li');
      if (e.key === 'ArrowUp' && row.previousElementSibling) row.previousElementSibling.before(row);
      if (e.key === 'ArrowDown' && row.nextElementSibling) row.nextElementSibling.after(row);
      renumber(); handle.focus(); markDirty();document.dispatchEvent(new Event('medicalprioritychange'));
    };
  });
}

/* ---------- 단지 상세 ---------- */
function showHouse(h) {
  currentHouse = h;
  const d = houses[h];
  $('#houseName').textContent = d.name;
  $('#housePrice').textContent = d.price;
  $('#houseArea').textContent = '전용 ' + d.area + ' m²';
  $('#houseFloor').textContent = d.floor;
  $('#houseYear').textContent = d.year;
  $('#transaction').textContent = '거래일 ' + d.date + ' · 매매 · 현재 판매 중인 매물 아님';
  $('#address').textContent = d.addr;
  $('#score').textContent = d.personal;
  $('#scoreGrade').textContent = grade(d.personal);
  $$('#scoreMeter i').forEach((el, i) => el.classList.toggle('off', i >= Math.round(d.personal / 10)));
  $('#percentileCommon').innerHTML = `의료 접근성: ${d.dong} 내 상위 <b>${d.rankCommon}%</b>`;
  $('#percentile').innerHTML = `내 조건 기준: ${d.dong} 내 상위 <b>${d.rankPersonal}%</b>`;
  $('#percentileBase').textContent = `${d.dong} 비교 단지 ${d.base}개 기준 · 가상`;
  const needs = [...departments, ...getFacilityNames()];
  $('#satisfied').innerHTML = needs.length ? '<span class="condition-token">선택한 조건 ·</span> ' + needs.map((need, i) => '<span class="condition-token">' + escapeHtml(need) + (i < needs.length - 1 ? ',' : '') + '</span>').join(' ') + ' <span class="condition-token">· 가상</span>' : '필요 시설·진료과목을 선택해 주세요';
  $('#clinic').textContent = d.clinic;
  $('#clinicDept').textContent = departments.length ? departments.join(', ') : '진료과목 미선택';
  $('#clinicTime').textContent = d.clinicTime;
  $$('[data-house]').forEach(p => {
    p.classList.toggle('selected', p.dataset.house === h);
    p.querySelector('.grade').textContent = grade(houses[p.dataset.house].personal);
    p.querySelector('small')?.remove();
    if (p.dataset.house === h) p.insertAdjacentHTML('beforeend', '<small>' + d.name.replace(' 아파트', '') + ' · 선택한 주택</small>');
  });
}
function getFacilityNames() { return [...$$('.facilities .chip').filter(b => b.classList.contains('on')).map(b => b.dataset.facility), ...(includePharmacy ? ['약국'] : [])]; }
$$('[data-house]').forEach(b => b.onclick = () => showHouse(b.dataset.house));

/* ---------- 비교 목록 ---------- */
function renderSelected() {
  $('#compareCount').textContent = selectedHouses.length;
  $('#selectedHouses').innerHTML = selectedHouses.length ? selectedHouses.map(h => {
    const d = houses[h];
    return `<div class="selected-house"><button data-open-house="${h}"><strong>${d.name}</strong><small>${d.price} · 전용 ${d.area} m²</small></button><span class="list-score">맞춤 ${d.personal}점</span><button class="remove-house" data-remove-house="${h}" aria-label="${d.name} 비교 목록에서 삭제">×</button></div>`;
  }).join('') : '<p class="empty-list">비교할 주택을 선택해 담아보세요.</p>';
  $$('[data-open-house]').forEach(b => b.onclick = () => showHouse(b.dataset.openHouse));
  $$('[data-remove-house]').forEach(b => b.onclick = () => { selectedHouses = selectedHouses.filter(h => h !== b.dataset.removeHouse); renderSelected(); });
}
$('#addCompare').onclick = () => {
  if (selectedHouses.includes(currentHouse)) { notify('이미 비교 목록에 담긴 주택이에요. 아래 펼치기 버튼으로 확인하세요.'); return; }
  selectedHouses.push(currentHouse); renderSelected(); notify('선택한 주택을 비교 목록에 담았어요.');
};
$('#toggleCompare').onclick = () => {
  const open = $('#selectedHouses').hidden;
  $('#selectedHouses').hidden = !open;
  $('#map').classList.toggle('compare-expanded', open);
  $('#toggleCompare').setAttribute('aria-expanded', open);
  $('#toggleCompare').setAttribute('aria-label', '선택한 주택 목록 ' + (open ? '접기' : '펼치기'));
};
$('#compare').onclick = () => {
  if (!selectedHouses.length) { notify('먼저 비교할 주택을 담아주세요.'); return; }
  $('#comparePersona').textContent = '내 조건 기준 · 가상 비교 결과';
  $('.modal-card thead tr').innerHTML = '<th>비교 기준</th>' + selectedHouses.map(h => '<th>' + houses[h].name.replace(' 아파트', '') + '</th>').join('');
  const rows = [
    ['최근 실거래가', ...selectedHouses.map(h => houses[h].price)],
    ['거래일', ...selectedHouses.map(h => houses[h].date)],
    ['전용면적', ...selectedHouses.map(h => houses[h].area + ' m²')],
    ['내 조건 맞춤 점수', ...selectedHouses.map(h => grade(houses[h].personal) + ' · ' + houses[h].personal + '점')],
    ['3차 기관 장거리 이용', ...selectedHouses.map(() => '평가 제한')]
  ];
  $('#compareBody').innerHTML = rows.map(r => '<tr>' + r.map((v, i) => '<' + (i === 0 ? 'th' : 'td') + '>' + v + '</' + (i === 0 ? 'th' : 'td') + '>').join('') + '</tr>').join('');
  $('#modal').classList.add('open');
  $('#closeModal').focus();
};
function closeModal() { $('#modal').classList.remove('open'); $('#compare').focus(); }
$('#closeModal').onclick = closeModal;
$('#modal').onclick = e => { if (e.target === $('#modal')) closeModal(); };

/* ---------- 프로필 (이 브라우저의 localStorage에 저장) ---------- */
const PROFILE_KEY = 'eusegwon.profiles.v1';
function loadProfiles() {
  try { const v = JSON.parse(localStorage.getItem(PROFILE_KEY) || '[]'); return Array.isArray(v) ? v : []; }
  catch { return []; }
}
function storeProfiles(list) {
  try { localStorage.setItem(PROFILE_KEY, JSON.stringify(list)); return true; }
  catch { notify('이 브라우저에서는 프로필을 저장할 수 없어요.'); return false; }
}
function renderProfiles() {
  const list = loadProfiles();
  $('.profile-bar-label').hidden = list.length === 0;
  $('#updateProfile').hidden = !activeProfileId;
  $('#updateProfile').disabled = !profileDirty;
  $('#updateProfile').title = activeProfileId ? '선택한 프로필을 현재 조건으로 업데이트' : '';
  $('#profileList').innerHTML = list.length ? list.map(p => p.id === pendingDeleteId
    ? `<span class="profile-chip confirming"><span class="confirm-text">‘${escapeHtml(p.name)}’ 삭제할까요?</span><button type="button" class="confirm-delete" data-id="${p.id}">삭제</button><button type="button" class="cancel-delete">취소</button></span>`
    : `<span class="profile-chip${p.id === activeProfileId ? ' active' : ''}"><button type="button" class="load-profile" data-id="${p.id}" title="이 프로필의 조건 불러오기">${escapeHtml(p.name)}</button><button type="button" class="delete-profile" data-id="${p.id}" aria-label="${escapeHtml(p.name)} 프로필 삭제">×</button></span>`
  ).join('') : '<span class="profile-empty">아직 저장한 프로필이 없어요</span>';
  $$('.load-profile').forEach(b => b.onclick = () => loadProfile(b.dataset.id));
  $$('.delete-profile').forEach(b => b.onclick = () => { pendingDeleteId = b.dataset.id; renderProfiles(); $('.confirm-delete')?.focus(); });
  $$('.confirm-delete').forEach(b => b.onclick = () => deleteProfile(b.dataset.id));
  $$('.cancel-delete').forEach(b => b.onclick = () => { pendingDeleteId = null; renderProfiles(); });
}
$('#updateProfile').onclick = () => {
  const list = loadProfiles(), profile = list.find(p => p.id === activeProfileId);
  if (!profile || !profileDirty) return;
  profile.conditions = getConditions();
  profile.savedAt = new Date().toISOString();
  if (!storeProfiles(list)) return;
  profileDirty = false; renderProfiles();
  notify(`‘${profile.name}’ 프로필을 현재 조건으로 업데이트했어요.`);
};
let pendingDeleteId = null;
function loadProfile(id) {
  const p = loadProfiles().find(x => x.id === id);
  if (!p) return;
  applyConditions(p.conditions);
  activeProfileId = id; profileDirty = false;
  renderProfiles();
  notify(`‘${p.name}’ 조건을 불러왔어요. 저장한 탐색 조건을 적용했어요.`);
}
function deleteProfile(id) {
  const list = loadProfiles(), p = list.find(x => x.id === id);
  pendingDeleteId = null;
  if (!p) { renderProfiles(); return; }
  if (!storeProfiles(list.filter(x => x.id !== id))) { renderProfiles(); return; }
  if (activeProfileId === id) activeProfileId = null;
  renderProfiles();
  notify(`‘${p.name}’ 프로필을 삭제했어요.`);
}
function openProfileModal() {
  $('#profileName').value = '';
  $('#profileHint').textContent = '';
  $('#profileModal').classList.add('open');
  $('#profileName').focus();
}
function closeProfileModal() { $('#profileModal').classList.remove('open'); $('#saveProfile').focus(); }
function confirmProfile() {
  const name = $('#profileName').value.trim();
  if (!name) { $('#profileHint').textContent = '프로필 이름을 입력해 주세요.'; $('#profileName').focus(); return; }
  const list = loadProfiles(), existing = list.find(p => p.name === name);
  const conditions = getConditions();
  let id;
  if (existing) { existing.conditions = conditions; existing.savedAt = new Date().toISOString(); id = existing.id; }
  else { id = Date.now().toString(36); list.push({ id, name, savedAt: new Date().toISOString(), conditions }); }
  if (!storeProfiles(list)) return;
  activeProfileId = id; profileDirty = false;
  renderProfiles();
  closeProfileModal();
  notify(existing ? `‘${name}’ 프로필을 지금 조건으로 바꿨어요.` : `‘${name}’ 프로필을 저장했어요.`);
}
$('#saveProfile').onclick = openProfileModal;
$('#cancelProfile').onclick = closeProfileModal;
$('#confirmProfile').onclick = confirmProfile;
$('#profileModal').onclick = e => { if (e.target === $('#profileModal')) closeProfileModal(); };
$('#profileName').oninput = () => {
  const name = $('#profileName').value.trim();
  $('#profileHint').textContent = name && loadProfiles().some(p => p.name === name) ? '같은 이름의 프로필이 있어요. 저장하면 지금 조건으로 바뀌어요.' : '';
};
$('#profileName').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); confirmProfile(); } };

/* ---------- 검색·초기화 ---------- */
$('#apply').onclick = () => { showHouse(currentHouse); notify('조건을 적용했어요. 지도·점수는 아직 실제 분석이 아닌 가상 예시예요.'); };
$('#reset').onclick = () => { applyConditions(DEFAULT_CONDITIONS); markDirty(); notify('탐색 조건을 초기화했어요.'); };

/* ---------- 지도 ---------- */
function updateViewDescription() {
  const macro = $('#map').classList.contains('macro');
  $('#viewDescription').textContent = macro ? '지역 단위의 등급을 비교해 거주 후보지를 찾아보세요.' : '주택을 선택해 실거래가와 맞춤 점수를 확인하세요.';
  $$('[data-map]').forEach(b => b.setAttribute('aria-pressed', String(b.classList.contains('on'))));
}
$$('[data-map]').forEach(b => b.onclick = () => {
  $$('[data-map]').forEach(x => x.classList.remove('on'));
  b.classList.add('on');
  $('#map').classList.toggle('macro', b.dataset.map === 'macro');
  updateViewDescription();
});
$$('.candidate').forEach(b => b.onclick = () => { $$('.candidate').forEach(c => c.classList.remove('active')); b.classList.add('active'); notify('가상의 후보 지역 예시입니다.'); });
['locate', 'zoomIn', 'zoomOut'].forEach(id => $('#' + id).onclick = () => notify('가상 지도입니다. 실제 지도 조작 및 경로 분석은 지원하지 않습니다.'));
$('#layer').onclick = () => { const open = $('#layerMenu').hidden; $('#layerMenu').hidden = !open; $('#layer').setAttribute('aria-expanded', open); };
$$('[data-layer]').forEach(input => input.onchange = () => $('#map').classList.toggle('hide-' + input.dataset.layer, !input.checked));
document.addEventListener('click', e => {
  if (!e.target.closest('#layerMenu') && !e.target.closest('#layer')) { $('#layerMenu').hidden = true; $('#layer').setAttribute('aria-expanded', 'false'); }
});
$$('.region-bubble').forEach(b => b.onclick = () => {
  $('#map').classList.remove('macro');
  $$('[data-map]').forEach(x => x.classList.toggle('on', x.dataset.map === 'detail'));
  updateViewDescription();
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if ($('#profileModal').classList.contains('open')) { closeProfileModal(); return; }
  if ($('#modal').classList.contains('open')) closeModal();
  $('#layerMenu').hidden = true; $('#layer').setAttribute('aria-expanded', 'false');
});

/* 범례 → 비교 목록 → 추천 단지 사이 간격을 7px로 유지한다. */
function syncMapPanels() {
  const gap = 7, base = 17, tray = $('.compare-tray'), candidates = $('.candidates');
  candidates.style.bottom = base + 'px';
  tray.style.bottom = (base + candidates.offsetHeight + gap) + 'px';
  $('.legend').style.bottom = (base + tray.offsetHeight + candidates.offsetHeight + gap * 2) + 'px';
}
const panelObserver = new ResizeObserver(syncMapPanels);
['.compare-tray', '.candidates', '#map'].forEach(s => panelObserver.observe($(s)));

/* ---------- 시작 ---------- */
applyConditions(DEFAULT_CONDITIONS);
renderSelected();
renderProfiles();
updateViewDescription();
syncMapPanels();
