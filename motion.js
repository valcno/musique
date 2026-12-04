/* Gestes et mouvements façon iPhone : feuilles qui se ferment en glissant,
   retour par balayage depuis le bord, barre du haut, appui long. */
"use strict";

const mobile = matchMedia("(max-width: 760px)");
const isMobile = () => mobile.matches;
const topbar = $("#topbar"), tbTitle = $("#tbTitle");

/* -------- Barre du haut : Retour + petit titre quand on a défilé -------- */
let heading = null;
function updateTopbar() {
  const base = route.split(":")[0];
  const back = !ROOTS.has(base);
  topbar.classList.toggle("back", back);
  document.body.classList.toggle("has-back", back);
  heading = $(".page .h1, .page .album-info .t, .page .artist-hero h1", content);
  tbTitle.textContent = heading ? heading.textContent.trim() : "";
  onContentScroll();
}
function onContentScroll() {
  const y = content.scrollTop;
  topbar.classList.toggle("solid", y > 6);
  let titled = false;
  if (heading && heading.isConnected && isMobile()) titled = heading.getBoundingClientRect().bottom < topbar.offsetHeight + 4;
  topbar.classList.toggle("titled", titled);
}
let scrollQueued = false;
content.addEventListener("scroll", () => {
  if (scrollQueued) return; scrollQueued = true;
  requestAnimationFrame(() => { scrollQueued = false; onContentScroll(); });
}, { passive: true });
document.addEventListener("pagerendered", updateTopbar);
$("#tbBack").addEventListener("click", () => goBack());
mobile.addEventListener("change", updateTopbar);

/* -------- Outil de glisser commun (suit le doigt, mesure la vitesse) -------- */
function drag(el, { start, move, end, axis = "y" }) {
  let s = null;
  el.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !isMobile()) return;
    if (start && start(e) === false) return;
    s = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), lx: e.clientX, ly: e.clientY, lt: performance.now(), vx: 0, vy: 0, on: false, dead: false, target: e.target };
  });
  el.addEventListener("pointermove", (e) => {
    if (!s || e.pointerId !== s.id || s.dead) return;
    const dx = e.clientX - s.x, dy = e.clientY - s.y;
    if (!s.on) {
      if (Math.hypot(dx, dy) < 8) return;
      const vertical = Math.abs(dy) > Math.abs(dx);
      s.axis = vertical ? "y" : "x";
      if (axis !== "both" && s.axis !== axis) { s.dead = true; return; }
      s.on = true;
      try { el.setPointerCapture(e.pointerId); } catch (_) {}
    }
    const now = performance.now(), dt = Math.max(1, now - s.lt);
    s.vx = (e.clientX - s.lx) / dt; s.vy = (e.clientY - s.ly) / dt;
    s.lx = e.clientX; s.ly = e.clientY; s.lt = now;
    move(dx, dy, s);
  });
  const finish = (e) => {
    if (!s || e.pointerId !== s.id) return;
    const was = s; s = null;
    if (!was.on) return;
    // le doigt a glissé : pas de clic derrière
    const stop = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
    window.addEventListener("click", stop, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", stop, { capture: true }), 60);
    end(e.clientX - was.x, e.clientY - was.y, was, e.type === "pointercancel");
  };
  el.addEventListener("pointerup", finish);
  el.addEventListener("pointercancel", finish);
}
const rubber = (d, max) => (d < 0 ? -max * (1 - Math.exp(d / max)) * 0.35 : d);

/* -------- Lecteur plein écran : glisser vers le bas pour fermer, gauche/droite sur la pochette pour changer -------- */
const np = $("#np"), npArt = $("#npArt");
drag(np, {
  axis: "both",
  start: (e) => !e.target.closest("input, .lyrics-big, .np-queue, .vol-track, .np-head button, .np-progress, #npProgress, .np-volume, #npVolume"),
  move(dx, dy, s) {
    if (s.axis === "y") {
      const y = Math.max(0, dy) + Math.min(0, rubber(dy, 60));
      np.classList.add("dragging"); document.body.classList.add("np-drag");
      np.style.transform = `translateY(${y}px)`;
      document.body.style.setProperty("--npd", Math.min(1, Math.max(0, y) / innerHeight).toFixed(3));
    } else if (s.target.closest("#npArt")) {
      npArt.classList.add("swipe");
      npArt.style.transform = `translateX(${dx * 0.9}px) rotate(${dx / 40}deg)`;
      npArt.style.opacity = String(1 - Math.min(0.5, Math.abs(dx) / 600));
    }
  },
  end(dx, dy, s, cancelled) {
    if (s.axis === "y") {
      np.classList.remove("dragging"); document.body.classList.remove("np-drag");
      np.style.transform = "";
      const close = !cancelled && (dy > innerHeight * 0.22 || (s.vy > 0.5 && dy > 30));
      // en paroles / À suivre, glisser vers le bas ramène au lecteur au lieu de le fermer
      if (close && (np.classList.contains("lyr") || np.classList.contains("qmode")) && window.npBackToMain) { document.body.style.setProperty("--npd", "0"); npBackToMain(); }
      else if (close) { document.body.style.setProperty("--npd", "0"); closeNP(); }
      else document.body.style.setProperty("--npd", "0");
    } else if (npArt.classList.contains("swipe")) {
      const swap = !cancelled && (Math.abs(dx) > 70 || Math.abs(s.vx) > 0.5);
      npArt.classList.remove("swipe");
      npArt.style.transition = "transform .3s cubic-bezier(.2,.8,.2,1), opacity .3s";
      if (swap) {
        npArt.style.transform = `translateX(${dx < 0 ? -120 : 120}%)`; npArt.style.opacity = "0";
        setTimeout(() => {
          dx < 0 ? next() : prev();
          npArt.style.transition = "none"; npArt.style.transform = `translateX(${dx < 0 ? 60 : -60}%)`;
          void npArt.offsetWidth;
          npArt.style.transition = "transform .4s cubic-bezier(.32,.72,0,1), opacity .3s";
          npArt.style.transform = ""; npArt.style.opacity = "";
          setTimeout(() => { npArt.style.transition = ""; }, 420);
        }, 200);
      } else { npArt.style.transform = ""; npArt.style.opacity = ""; setTimeout(() => { npArt.style.transition = ""; }, 320); }
    }
  },
});

/* -------- Mini-lecteur : toucher n'importe où ou glisser vers le haut pour ouvrir -------- */
const player = $(".player");
player.addEventListener("click", (e) => {
  if (!isMobile() || e.target.closest(".transport, #lcdArt, button, input")) return;
  if (e.target.closest(".lcd")) openNP();
});
drag(player, {
  start: (e) => !e.target.closest("button, input"),
  move(dx, dy) { player.style.transform = `translateY(${Math.min(0, dy) * 0.3}px)`; },
  end(dx, dy, s) { player.style.transform = ""; if (dy < -24 || s.vy < -0.4) openNP(); },
});

/* -------- À suivre / Paroles : feuilles du bas, glisser l'en-tête vers le bas pour fermer -------- */
const sheetBack = $("#sheetBack");
function syncPanelState() {
  const open = $("#queue").classList.contains("open") || $("#lyrPanel").classList.contains("open");
  document.body.classList.toggle("panel-open", open && isMobile());
}
for (const panel of [$("#queue"), $("#lyrPanel")]) {
  new MutationObserver(syncPanelState).observe(panel, { attributes: true, attributeFilter: ["class"] });
  drag(panel, {
    start: (e) => {
      if (e.target.closest("button, input")) return false;
      const head = e.target.closest(".queue-head");
      const r = panel.getBoundingClientRect();
      return !!head || e.clientY - r.top < 40;
    },
    move(dx, dy) { panel.classList.add("dragging"); panel.style.transform = `translateY(${Math.max(0, dy) + Math.min(0, rubber(dy, 40))}px)`; },
    end(dx, dy, s, cancelled) {
      panel.classList.remove("dragging"); panel.style.transform = "";
      if (!cancelled && (dy > 120 || (s.vy > 0.5 && dy > 20))) closeSidePanels();
    },
  });
}
sheetBack.addEventListener("click", () => { closeMenu(); closeSidePanels(); });

/* -------- Retour en balayant depuis le bord gauche -------- */
let edge = null;
content.addEventListener("touchstart", (e) => {
  if (!isMobile() || !document.body.classList.contains("has-back") || e.touches.length > 1) return;
  const t = e.touches[0];
  if (t.clientX > 28) return;
  edge = { x: t.clientX, y: t.clientY, t: performance.now(), on: false, page: $(".page", content) };
}, { passive: true });
content.addEventListener("touchmove", (e) => {
  if (!edge) return;
  const t = e.touches[0], dx = t.clientX - edge.x, dy = t.clientY - edge.y;
  if (!edge.on) {
    if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { edge = null; return; }
    if (dx < 10) return;
    edge.on = true; edge.page.classList.add("swiping"); edge.page.style.animation = "none";
  }
  e.preventDefault();
  edge.dx = Math.max(0, dx); edge.v = dx / (performance.now() - edge.t);
  edge.page.style.transform = `translateX(${edge.dx}px)`;
  edge.page.style.opacity = String(1 - Math.min(0.5, edge.dx / innerWidth));
}, { passive: false });
content.addEventListener("touchend", () => {
  if (!edge) return;
  const g = edge; edge = null;
  if (!g.on) return;
  const page = g.page;
  page.style.transition = "transform .28s cubic-bezier(.32,.72,0,1), opacity .28s";
  if (g.dx > innerWidth * 0.33 || (g.v > 0.45 && g.dx > 40)) {
    page.style.transform = `translateX(${innerWidth}px)`; page.style.opacity = "0";
    setTimeout(() => goBack(), 170);
  } else {
    page.style.transform = ""; page.style.opacity = "";
    setTimeout(() => { page.classList.remove("swiping"); page.style.transition = ""; }, 300);
  }
});

/* -------- Appui long = menu du morceau (iOS n'envoie pas de clic droit) -------- */
let press = null;
document.addEventListener("touchstart", (e) => {
  if (e.touches.length > 1) return;
  const el = e.target.closest("#content .row, #content .card, #content [data-ctx], .q-item, .player .lcd");
  if (!el) return;
  const t = e.touches[0];
  press = { el, x: t.clientX, y: t.clientY, target: e.target };
  press.timer = setTimeout(() => {
    if (!press) return;
    const { el, x, y, target } = press; press = null;
    el.classList.add("pressed");
    setTimeout(() => el.classList.remove("pressed"), 300);
    const stop = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
    window.addEventListener("click", stop, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", stop, { capture: true }), 700);
    if (el.matches(".player .lcd")) { if (P.cur) trackMenu(P.cur, x, y); return; }
    target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y }));
  }, 480);
}, { passive: true });
const cancelPress = (e) => {
  if (!press) return;
  if (e.type === "touchmove") { const t = e.touches[0]; if (Math.hypot(t.clientX - press.x, t.clientY - press.y) < 10) return; }
  clearTimeout(press.timer); press = null;
};
for (const ev of ["touchmove", "touchend", "touchcancel"]) document.addEventListener(ev, cancelPress, { passive: true });
// pas de menu natif « copier / partager l'image » sur iOS
document.addEventListener("contextmenu", (e) => { if (isMobile() && e.target.closest("img")) e.preventDefault(); });

/* -------- Le bouton Retour du téléphone (Android) / Échap ferment d'abord ce qui est ouvert -------- */
window.addEventListener("keydown", (e) => { if (e.key === "Escape") document.body.style.setProperty("--npd", "0"); });

/* -------- Reprise : la barre se met à jour au premier affichage -------- */
if (content.firstElementChild) updateTopbar();
for (const b of $$(".sheet-done")) b.addEventListener("click", () => closeSidePanels());

/* -------- Stations : on commence à charger dès que le doigt touche la carte -------- */
content.addEventListener("pointerdown", (e) => {
  const st = e.target.closest("[data-station]");
  if (st && typeof warmStation === "function") warmStation(st.dataset.station);
}, { passive: true });
/* -------- Onglets : réaction immédiate au toucher -------- */
$("#tabbar").addEventListener("pointerdown", (e) => {
  const a = e.target.closest("a[data-route]");
  if (!a) return;
  for (const t of $$("#tabbar a")) t.classList.toggle("active", t === a);
}, { passive: true });

/* -------- « À suivre » doit passer au-dessus du lecteur plein écran : on le sort du bloc de l'appli -------- */
document.body.appendChild($("#queue"));

/* -------- Volume / sortie audio / boutons du bas du lecteur -------- */
// (v11) la barre de volume marche aussi sur iPhone : plus d'indication à la place
$("#npAirplay").addEventListener("click", () => {
  if (audio.webkitShowPlaybackTargetPicker) audio.webkitShowPlaybackTargetPicker();
  else if (audio.remote?.prompt) audio.remote.prompt().catch(() => toast("Aucune enceinte ou écouteur trouvé"));
  else toast("Choisis la sortie audio depuis le Centre de contrôle");
});
$("#npLyr2").addEventListener("click", () => { np.classList.remove("qmode"); $("#npLyricsBtn").click(); });
$("#npQueue").addEventListener("click", () => {
  const on = !np.classList.contains("qmode");
  if (on && np.classList.contains("lyr")) $("#npLyricsBtn").click();
  np.classList.toggle("qmode", on);
  if (on) showNpQueue();
});
const syncTools = () => {
  $("#npLyr2").classList.toggle("on", np.classList.contains("lyr"));
  $("#npQueue").classList.toggle("on", np.classList.contains("qmode"));
};
new MutationObserver(syncTools).observe(np, { attributes: true, attributeFilter: ["class"] });
new MutationObserver(syncTools).observe($("#queue"), { attributes: true, attributeFilter: ["class"] });

/* -------- Barre d'onglets : la « lentille » de verre glisse sous l'onglet choisi -------- */
const tabbar = $("#tabbar");
const lens = document.createElement("span");
lens.className = "tab-lens";
tabbar.prepend(lens);
function moveLens(instant) {
  const links = $$("#tabbar a"), i = links.findIndex((a) => a.classList.contains("active"));
  if (i < 0) { lens.style.opacity = "0"; return; }
  const a = links[i];
  if (instant) lens.style.transition = "none";
  lens.style.opacity = "1";
  lens.style.width = a.offsetWidth + "px";
  lens.style.transform = `translateX(${a.offsetLeft}px)`;
  if (instant) { void lens.offsetWidth; lens.style.transition = ""; }
}
for (const a of $$("#tabbar a")) new MutationObserver(() => moveLens()).observe(a, { attributes: true, attributeFilter: ["class"] });
addEventListener("resize", () => moveLens(true));
requestAnimationFrame(() => moveLens(true));

/* -------- Tous les boutons : réaction immédiate au toucher --------
   La classe « is-pressed » est posée dès que le doigt touche (avant même le clic)
   et reste au moins 90 ms, pour qu'un toucher rapide se voie toujours. */
const PRESS_SEL = "button, .ctl, .tabbar a, .pill, .chip, .card, .row, .lib-row, .genre-tile, .hero, .q-item, .nq-row, .lcd, [data-go], [data-open], [data-station], .see-all, .nav a";
let pressedEl = null, pressAt = 0, pressX = 0, pressY = 0;
function releasePress() {
  if (!pressedEl) return;
  const el = pressedEl; pressedEl = null;
  setTimeout(() => el.classList.remove("is-pressed"), Math.max(0, 90 - (performance.now() - pressAt)));
}
document.addEventListener("pointerdown", (e) => {
  if (e.button > 0) return;
  if (e.target.closest(".np-progress, .vol-track, .nq-grip, input, textarea")) return;
  const el = e.target.closest(PRESS_SEL);
  if (!el || el.disabled) return;
  releasePress();
  pressedEl = el; pressAt = performance.now(); pressX = e.clientX; pressY = e.clientY;
  el.classList.add("is-pressed");
}, { passive: true, capture: true });
document.addEventListener("pointermove", (e) => { if (pressedEl && Math.hypot(e.clientX - pressX, e.clientY - pressY) > 12) releasePress(); }, { passive: true, capture: true });
for (const t of ["pointerup", "pointercancel"]) document.addEventListener(t, releasePress, { passive: true, capture: true });
addEventListener("scroll", releasePress, { passive: true, capture: true });

/* -------- Petites animations d'icônes, comme sur iPhone -------- */
// lecture ↔ pause : l'icône se transforme avec un léger rebond
for (const id of ["#playBtn", "#npPlay"]) {
  const use = $(id + " use"), svg = $(id + " svg");
  new MutationObserver((rs) => {
    if (rs.some((r) => r.oldValue !== use.getAttribute("href"))) { svg.classList.remove("swap"); void svg.offsetWidth; svg.classList.add("swap"); }
  }).observe(use, { attributes: true, attributeFilter: ["href"], attributeOldValue: true });
}
// suivant / précédent : la flèche file dans son sens
const nudge = (el, cls) => el.addEventListener("click", () => { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); setTimeout(() => el.classList.remove(cls), 360); });
for (const id of ["#nextBtn", "#npNext"]) nudge($(id), "nudge-r");
for (const id of ["#prevBtn", "#npPrev"]) nudge($(id), "nudge-l");
// cœur et boutons du lecteur : petit « pop »
for (const id of ["#npLove", "#npMore", "#npHeadLove", "#npLyr2", "#npQueue", "#npAirplay", "#nqShuffle", "#nqRepeat"]) nudge($(id), "pop");
