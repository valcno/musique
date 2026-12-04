/* Gestes façon Apple Music (suite) :
   - barre d'onglets : on glisse le doigt d'un onglet à l'autre, la lentille suit, on lâche pour y aller
   - retoucher l'onglet déjà ouvert : remonte en haut de la page
   - paroles / À suivre : toucher la petite pochette ou tirer vers le bas pour revenir au lecteur
   - la pochette passe en douceur de grande à petite (et inversement)
   - toucher le nom de l'artiste dans le lecteur : ouvre sa page */
"use strict";

/* ======================== Barre d'onglets : glisser d'un onglet à l'autre ======================== */
{
  const bar = $("#tabbar"), lensEl = $(".tab-lens", bar);
  const links = () => $$("a[data-route]", bar);
  let tb = null;
  const under = (x) => links().find((a) => { const r = a.getBoundingClientRect(); return x >= r.left && x < r.right; }) || null;
  const placeLens = (x) => {
    const r = bar.getBoundingClientRect(), w = lensEl.offsetWidth;
    const left = Math.max(4, Math.min(r.width - w - 4, x - r.left - w / 2));
    lensEl.style.transform = `translateX(${left}px)`;
  };
  bar.addEventListener("pointerdown", (e) => {
    if (!isMobile() || e.button > 0) return;
    tb = { id: e.pointerId, x0: e.clientX, moved: false, hover: under(e.clientX) };
  });
  bar.addEventListener("pointermove", (e) => {
    if (!tb || e.pointerId !== tb.id) return;
    if (!tb.moved && Math.abs(e.clientX - tb.x0) < 8) return;
    if (!tb.moved) { tb.moved = true; bar.classList.add("scrub"); try { bar.setPointerCapture(e.pointerId); } catch (_) {} }
    placeLens(e.clientX);
    const a = under(e.clientX);
    if (a !== tb.hover) { tb.hover?.classList.remove("hover"); a?.classList.add("hover"); tb.hover = a; }
  });
  const end = (e) => {
    if (!tb || e.pointerId !== tb.id) return;
    const s = tb; tb = null;
    bar.classList.remove("scrub");
    s.hover?.classList.remove("hover");
    if (!s.moved) return; // simple toucher : le clic normal fait le travail
    const a = e.type === "pointerup" ? under(e.clientX) : null;
    if (a) a.click(); else moveLens();
    // le clic « naturel » qui suit le lâcher ne doit rien refaire
    const stop = (ev) => { if (ev.isTrusted) { ev.stopPropagation(); ev.preventDefault(); } };
    window.addEventListener("click", stop, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", stop, { capture: true }), 350);
    requestAnimationFrame(() => moveLens());
  };
  bar.addEventListener("pointerup", end);
  bar.addEventListener("pointercancel", end);

  // retoucher l'onglet où l'on est déjà : on remonte tout en haut
  bar.addEventListener("click", (e) => {
    const a = e.target.closest("a[data-route]");
    if (!a || a.dataset.route !== route) return;
    e.stopImmediatePropagation(); e.preventDefault();
    content.scrollTo({ top: 0, behavior: "smooth" });
  }, true);
}

/* ======================== Paroles / À suivre : revenir au lecteur ======================== */
{
  const npE = $("#np"), art = $("#npArt"), headArt = $("#npHeadArt");
  const inMode = () => npE.classList.contains("lyr") || npE.classList.contains("qmode");
  function backToMain() {
    if (!inMode()) return;
    if (npE.classList.contains("lyr")) $("#npLyricsBtn").click();
    npE.classList.remove("qmode");
  }
  window.npBackToMain = backToMain;
  // toucher la petite pochette ou le titre en haut
  for (const el of [headArt, $(".np-head-txt")]) el.addEventListener("click", (e) => { e.stopPropagation(); backToMain(); });

  // tirer vers le bas quand on est tout en haut des paroles / de la liste
  for (const sc of [$("#lyrBig"), $("#npQueueView")]) {
    let pd = null;
    sc.addEventListener("touchstart", (e) => {
      if (!inMode() || e.touches.length > 1 || e.target.closest(".nq-grip")) return;
      const t = e.touches[0];
      pd = { y: t.clientY, x: t.clientX, top: sc.scrollTop <= 0, on: false, dy: 0, t0: performance.now() };
    }, { passive: true });
    sc.addEventListener("touchmove", (e) => {
      if (!pd) return;
      const t = e.touches[0], dy = t.clientY - pd.y, dx = t.clientX - pd.x;
      if (!pd.on) {
        if (!pd.top || sc.scrollTop > 0 || dy < 10 || Math.abs(dx) > dy) { if (Math.abs(dy) > 10 || Math.abs(dx) > 10) pd = null; return; }
        pd.on = true; sc.style.transition = "none";
      }
      e.preventDefault();
      pd.dy = dy;
      const y = dy < 120 ? dy : 120 + (dy - 120) * 0.35;
      sc.style.transform = `translateY(${y}px)`;
      sc.style.opacity = String(1 - Math.min(0.5, dy / 400));
    }, { passive: false });
    const done = () => {
      if (!pd) return;
      const p = pd; pd = null;
      if (!p.on) return;
      sc.style.transition = "transform .35s cubic-bezier(.32,.72,0,1), opacity .3s";
      sc.style.transform = ""; sc.style.opacity = "";
      setTimeout(() => { sc.style.transition = ""; }, 380);
      const v = p.dy / (performance.now() - p.t0);
      if (p.dy > 90 || (v > 0.5 && p.dy > 30)) backToMain();
    };
    sc.addEventListener("touchend", done);
    sc.addEventListener("touchcancel", done);
  }

  /* la pochette rétrécit vers le coin en haut à gauche (et revient) */
  let bigRect = null, smallRect = null, wasMode = inMode();
  const keepRects = () => {
    if (!inMode() && art.offsetParent) bigRect = art.getBoundingClientRect();
    if (inMode() && headArt.offsetParent) smallRect = headArt.getBoundingClientRect();
  };
  npE.addEventListener("pointerdown", keepRects, true);
  document.addEventListener("trackchange", () => requestAnimationFrame(keepRects));
  const flip = (el, from) => {
    const to = el.getBoundingClientRect();
    if (!from || !to.width || !from.width) return;
    el.animate([
      { transformOrigin: "0 0", transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width})` },
      { transformOrigin: "0 0", transform: "none" },
    ], { duration: 480, easing: "cubic-bezier(.32,.72,0,1)" });
  };
  new MutationObserver(() => {
    const m = inMode();
    if (m === wasMode) return;
    wasMode = m;
    if (!npE.classList.contains("open") || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (m) { flip(headArt, bigRect); requestAnimationFrame(keepRects); }
    else { flip(art, smallRect); requestAnimationFrame(keepRects); }
  }).observe(npE, { attributes: true, attributeFilter: ["class"] });
  // mémoriser la place de la grande pochette dès que le lecteur est ouvert
  new MutationObserver(() => { if (npE.classList.contains("open")) setTimeout(keepRects, 560); }).observe(npE, { attributes: true, attributeFilter: ["class"] });
}

/* ======================== Lecteur : toucher l'artiste ouvre sa page ======================== */
for (const id of ["#npArtist", "#npHeadArtist"]) {
  const el = $(id);
  el.style.cursor = "pointer";
  el.addEventListener("click", (e) => {
    e.stopPropagation();
    const t = P.cur; if (!t || !t.artist) return;
    closeNP();
    const k = (lib.get(t.id)?.albumArtist || t.artist).toLowerCase();
    setTimeout(() => {
      if (artists().some((x) => x.key === k)) go("artist:" + k);
      else if (t.artistId) go("iartist:" + t.artistId);
      else searchFor(t.artist, "cat");
    }, 260);
  });
}
