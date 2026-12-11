/* Gestes et fonctions en plus, façon Apple Music :
   - lecture automatique (∞) quand la file se termine
   - la pochette du mini-lecteur grandit jusqu'au lecteur plein écran
   - glisser le mini-lecteur à gauche / à droite pour changer de morceau
   - recherches récentes */
"use strict";

/* ======================== Lecture automatique ======================== */
P.autoplay = S.get("autoplay2", true); // v30 : lecture automatique dans ta propre bibliothèque, rien d'Internet
P.autoIds = new Set();
let autoBusy = false;
async function autoplayFill() {
  if (!P.autoplay || !P.cur || P.repeat > 0 || autoBusy) return false;
  if (P.queue.length - P.pos - 1 > 2) return false;
  autoBusy = true;
  try {
    const seed = P.cur;
    const have = new Set(P.queue.slice(Math.max(0, P.pos - 30)).map((t) => t.id));
    const all = libTracks().filter((t) => !have.has(t.id) && !t.broken && (t.blob || t.stream || t.remote));
    if (!all.length) return false;
    const main = (t) => (t.albumArtist || String(t.artist || "").split(/,|&| x | feat/i)[0]).trim().toLowerCase();
    const sameArtist = all.filter((t) => main(t) === main(seed) || String(t.artist || "").toLowerCase().includes(main(seed)));
    const others = all.filter((t) => !sameArtist.includes(t));
    // un peu du même artiste, puis le reste de ta bibliothèque au hasard (les moins écoutés récemment d'abord)
    const fresh = (arr) => shuffleArr(arr).sort((x, y) => (x.lastPlayed || 0) - (y.lastPlayed || 0));
    const pick = [...fresh(sameArtist).slice(0, 3), ...fresh(others).slice(0, 7)];
    const out = shuffleArr(pick).slice(0, 10);
    if (!out.length) return false;
    for (const t of out) P.autoIds.add(t.id);
    P.queue.push(...out);
    renderQueue(); saveSession();
    return true;
  } finally { autoBusy = false; }
}
// un morceau commence : on prépare la suite si la file est presque vide
document.addEventListener("trackchange", () => setTimeout(autoplayFill, 1500));
// fin de la file : on enchaîne au lieu de s'arrêter
const _next = next;
next = function (auto) {
  if (P.autoplay && P.repeat === 0 && P.pos >= P.queue.length - 1 && P.queue.length) {
    autoplayFill().then((ok) => { if (ok) { P.pos++; loadCurrent(true); } else _next(auto); });
    return;
  }
  _next(auto);
};
const autoBtn = $("#nqAuto");
function syncAuto() { autoBtn.classList.toggle("on", !!P.autoplay); }
autoBtn.addEventListener("click", () => {
  P.autoplay = !P.autoplay; S.set("autoplay2", P.autoplay); syncAuto();
  toast(P.autoplay ? "Lecture automatique activée" : "Lecture automatique désactivée", "infinity");
  if (P.autoplay) autoplayFill();
  else { // on retire ce qui avait été ajouté automatiquement et pas encore écouté
    P.queue = P.queue.filter((t, i) => i <= P.pos || !P.autoIds.has(t.id)); P.autoIds.clear(); renderQueue(); saveSession();
  }
});
syncAuto();
// dans « À suivre », les morceaux automatiques ont leur propre intertitre
const _renderNpQueue = renderNpQueue;
renderNpQueue = function (force) {
  _renderNpQueue(force);
  if (!npEl.classList.contains("qmode") && !force) return;
  const first = $$(".nq-wrap:not(.past)", nqList).find((w) => P.autoIds.has(P.queue[+w.dataset.qi]?.id));
  if (first) first.insertAdjacentHTML("beforebegin", `<div class="nq-sub nq-auto">${ico("infinity")} Lecture automatique<span>Morceaux similaires</span></div>`);
};

/* ======================== Mini-lecteur → lecteur plein écran ======================== */
// la pochette part de sa place dans le mini-lecteur et grandit pendant que le lecteur monte
const _openNP = openNP;
function flyOpen() {
  const npE = $("#np");
  const closed = !npE.classList.contains("open");
  const mini = $("#lcdArt");
  const ok = isMobile() && closed && P.cur && mini && !npE.classList.contains("lyr") && !npE.classList.contains("qmode");
  const from = ok ? mini.getBoundingClientRect() : null;
  _openNP();
  if (!from || !from.width || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const art = $("#npArt");
  const r = art.getBoundingClientRect();
  const lift = new DOMMatrix(getComputedStyle(npE).transform).m42; // le lecteur part d'en bas
  const to = { x: r.left, y: r.top - lift, w: r.width };
  if (!to.w) return;
  const s = from.width / to.w;
  const dx = from.left - to.x, dy = from.top - to.y - lift;
  art.animate([
    { transform: `translate(${dx}px, ${dy}px) scale(${s})`, borderRadius: "40px" },
    { transform: "none", borderRadius: getComputedStyle(art).borderRadius },
  ], { duration: 500, easing: "cubic-bezier(.32, .72, 0, 1)", composite: "replace" });
  art.style.transformOrigin = "0 0";
  setTimeout(() => { art.style.transformOrigin = ""; }, 520);
}
openNP = flyOpen;
$("#lcdArt").onclick = flyOpen;

/* ======================== Mini-lecteur : glisser pour changer de morceau ======================== */
const lcdText = $("#lcdText");
drag($(".player"), {
  axis: "x",
  start: (e) => !e.target.closest("button, input"),
  move(dx) { lcdText.style.transition = "none"; lcdText.style.transform = `translateX(${dx}px)`; lcdText.style.opacity = String(1 - Math.min(0.7, Math.abs(dx) / 200)); },
  end(dx, dy, s, cancelled) {
    const go = !cancelled && (Math.abs(dx) > 60 || Math.abs(s.vx) > 0.5);
    lcdText.style.transition = "transform .25s cubic-bezier(.2,.8,.2,1), opacity .2s";
    if (!go) { lcdText.style.transform = ""; lcdText.style.opacity = ""; return; }
    lcdText.style.transform = `translateX(${dx < 0 ? -110 : 110}%)`; lcdText.style.opacity = "0";
    setTimeout(() => {
      dx < 0 ? next() : prev();
      lcdText.style.transition = "none"; lcdText.style.transform = `translateX(${dx < 0 ? 50 : -50}%)`;
      void lcdText.offsetWidth;
      lcdText.style.transition = "transform .4s cubic-bezier(.32,.72,0,1), opacity .3s";
      lcdText.style.transform = ""; lcdText.style.opacity = "";
    }, 180);
  },
});

/* ======================== Recherches récentes ======================== */
const recentQ = () => S.get("recentSearches", []);
function rememberSearch(q) {
  q = (q || "").trim(); if (q.length < 2) return;
  S.set("recentSearches", [q, ...recentQ().filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 12));
}
const _find = EXTRA_PAGES.find;
EXTRA_PAGES.find = function () {
  const rs = recentQ();
  const html = _find();
  if (!rs.length) return html;
  const block = `<div class="h2-row recent-head"><h2 class="h2">Récemment recherché</h2><button class="link-btn" data-clear-recent>Effacer</button></div>
    <div class="recent-q">${rs.map((q) => `<div class="rq" data-rq="${esc(q)}">${ico("search")}<span>${esc(q)}</span><button data-rq-x="${esc(q)}" aria-label="Retirer">${ico("close")}</button></div>`).join("")}</div>`;
  return html + block;
};
content.addEventListener("click", (e) => {
  if (e.target.closest("[data-clear-recent]")) { S.set("recentSearches", []); $(".recent-q")?.remove(); $(".recent-head")?.remove(); return; }
  const x = e.target.closest("[data-rq-x]");
  if (x) { e.stopPropagation(); S.set("recentSearches", recentQ().filter((q) => q !== x.dataset.rqX)); const row = x.closest(".rq"); row.style.height = row.offsetHeight + "px"; requestAnimationFrame(() => row.classList.add("gone")); setTimeout(() => row.remove(), 260); return; }
  const r = e.target.closest("[data-rq]");
  if (r) { rememberSearch(r.dataset.rq); searchFor(r.dataset.rq); return; }
  // on retient la recherche quand un résultat est choisi
  if (route.startsWith("search:") && e.target.closest(".row, .card, [data-open], [data-go], .lib-row")) rememberSearch(route.slice(7));
}, true);
content.addEventListener("keydown", (e) => { if (e.target.id === "findInput" && e.key === "Enter") rememberSearch(e.target.value); }, true);
