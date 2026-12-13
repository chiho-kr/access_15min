// '분석 과정' 탭: 누르면 process/article.html 을 불러와 스크롤해 읽는 글로 보여 준다.
// 탐색·관심 주택 탭의 코드(js/real-map.js)는 고치지 않고, 그 두 탭을 누르면 이 화면만 닫는다.
(() => {
  const view = document.getElementById("processView");
  const tab = document.getElementById("processTab");
  const others = ["exploreTab", "favoritesTab"].map((id) => document.getElementById(id));
  let loaded = null;

  function load() {
    loaded ??= fetch("./process/article.html?v=limits-readable-20261213")
      .then((r) => { if (!r.ok) throw new Error(r.status); return r.text(); })
      .then((html) => { view.innerHTML = html; wire(); })
      .catch(() => { loaded = null; view.innerHTML = '<p style="padding:3rem 1.25rem">글을 불러오지 못했다. 다시 시도할 수 있다.</p>'; });
    return loaded;
  }

  function wirePersonaDeck() {
    const gallery=view.querySelector('.persona-gallery');
    if(!gallery||gallery.classList.contains('is-deck'))return;
    const scenarios=[...gallery.querySelectorAll('.persona-scenario')];
    if(!scenarios.length)return;
    const profiles=scenarios.map(s=>s.querySelector('.persona-profile'));
    const journeys=scenarios.map(s=>s.querySelector('.persona-journey'));
    const names=profiles.map(p=>p.querySelector('h4').textContent);
    gallery.classList.add('is-deck');
    gallery.innerHTML=`<div class="persona-stack" aria-label="사용자 시나리오 카드"></div><div class="persona-deck-dots" aria-label="프로필 선택"></div><div class="persona-journeys"></div>`;
    const stack=gallery.querySelector('.persona-stack'),journeyHost=gallery.querySelector('.persona-journeys'),dots=gallery.querySelector('.persona-deck-dots');
    let active=0;
    function show(index){
      active=(index+profiles.length)%profiles.length;
      profiles.forEach((profile,i)=>{
        const position=(i-active+profiles.length)%profiles.length;
        profile.dataset.position=position;
        profile.tabIndex=position===0?0:-1;
        profile.inert=position!==0;
        profile.setAttribute('aria-hidden',String(position!==0));
        journeys[i].hidden=position!==0;
        dots.children[i].setAttribute('aria-pressed',String(position===0));
      });
    }
    profiles.forEach((profile,i)=>{
      profile.dataset.persona=String.fromCharCode(97+i);
      profile.setAttribute('role','button');
      profile.setAttribute('aria-label',names[i]+' 프로필, 클릭하면 다음 카드');
      let press=null;
      profile.addEventListener('pointerdown',e=>{press={x:e.clientX,y:e.clientY};});
      profile.addEventListener('click',e=>{if(press&&Math.hypot(e.clientX-press.x,e.clientY-press.y)>6)return;show(active+1);profiles[active].focus({preventScroll:true});});
      profile.addEventListener('keydown',e=>{
        if(!['Enter',' ','ArrowRight','ArrowLeft'].includes(e.key))return;
        e.preventDefault();show(active+(e.key==='ArrowLeft'?-1:1));profiles[active].focus({preventScroll:true});
      });
      stack.append(profile);journeyHost.append(journeys[i]);
      const dot=document.createElement('button');dot.type='button';dot.setAttribute('aria-label',names[i]+' 프로필 보기');dot.addEventListener('click',()=>show(i));dots.append(dot);
    });
    show(0);
  }

  function wire() {
    wirePersonaDeck();
    view.querySelector('#tryExplore')?.addEventListener('click',()=>{
      document.getElementById('exploreTab').click();
      if(location.hash==='#process')history.replaceState(null,'',location.pathname+location.search);
    });
    const links = [...view.querySelectorAll("nav.toc a")];
    for (const a of links) a.onclick = (e) => {
      e.preventDefault();
      view.querySelector("#" + a.dataset.go)?.scrollIntoView();
    };
    const io = new IntersectionObserver((es) => {
      for (const e of es) if (e.isIntersecting)
        links.forEach((a) => a.classList.toggle("on", a.dataset.go === e.target.id));
    }, { root: view, rootMargin: "-20% 0px -70% 0px" });
    view.querySelectorAll(".p-body > section").forEach((s) => io.observe(s));
    window.ProcessMaps?.init(view);
  }

  let before = null;                       // 글을 열기 전 화면 상태
  function open() {
    if (!view.hidden) return;
    const work = document.querySelector(".workspace"), fav = document.getElementById("favoritesView");
    before = { work: work.hidden, fav: fav.hidden };
    work.hidden = true; fav.hidden = true;
    others.forEach((b) => b.classList.remove("active"));
    tab.classList.add("active");
    view.hidden = false;
    load();
  }
  function close() {                       // 다른 탭의 원래 동작이 화면을 바꾼 뒤에 불린다
    view.hidden = true;
    tab.classList.remove("active");
  }

  tab.addEventListener("click", open);
  others.forEach((b) => b.addEventListener("click", close));
  if (location.hash === "#process") open();
})();
