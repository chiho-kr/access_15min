// '분석 과정' 탭: 누르면 process/article.html 을 불러와 스크롤해 읽는 글로 보여 준다.
// 탐색·관심 주택 탭의 코드(js/real-map.js)는 고치지 않고, 그 두 탭을 누르면 이 화면만 닫는다.
(() => {
  const view = document.getElementById("processView");
  const tab = document.getElementById("processTab");
  const others = ["exploreTab", "favoritesTab"].map((id) => document.getElementById(id));
  let loaded = null;

  function load() {
    loaded ??= fetch("./process/article.html?v=20261213e")
      .then((r) => { if (!r.ok) throw new Error(r.status); return r.text(); })
      .then((html) => { view.innerHTML = html; wire(); })
      .catch(() => { loaded = null; view.innerHTML = '<p style="padding:3rem 1.25rem">글을 불러오지 못했습니다. 다시 눌러 주세요.</p>'; });
    return loaded;
  }

  function wire() {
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
