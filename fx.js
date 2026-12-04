/* Effets façon Apple Music (suite) :
   - fond du lecteur qui ondule avec les couleurs de la pochette
   - pages album / artiste : la pochette s'étire quand on tire vers le bas, bouton Lire dans la barre du haut
   - bibliothèque : trier et chercher
   - fondu en fin de morceau et au début du suivant */
"use strict";

/* ======================== Fond animé aux couleurs de la pochette ======================== */
const mesh = $("#npMesh");
const colorCache = new Map();
function coverColors(url) {
  if (colorCache.has(url)) return colorCache.get(url);
  const p = new Promise((res) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => {
      try {
        const c = document.createElement("canvas"); c.width = c.height = 12;
        const g = c.getContext("2d", { willReadFrequently: true });
        g.drawImage(img, 0, 0, 12, 12);
        const d = g.getImageData(0, 0, 12, 12).data;
        // couleurs des 4 coins de la pochette, rendues plus vives
        const zone = (x0, y0) => {
          let r = 0, gg = 0, b = 0, n = 0;
          for (let y = y0; y < y0 + 6; y++) for (let x = x0; x < x0 + 6; x++) { const i = (y * 12 + x) * 4; r += d[i]; gg += d[i + 1]; b += d[i + 2]; n++; }
          return vivid([r / n, gg / n, b / n]);
        };
        res([zone(0, 0), zone(6, 0), zone(0, 6), zone(6, 6)]);
      } catch (_) { res(null); }
    };
    img.onerror = () => res(null);
    img.src = url;
  });
  colorCache.set(url, p);
  return p;
}
function vivid([r, g, b]) {
  // un peu plus saturé et jamais trop sombre ni trop clair, pour que le texte blanc reste lisible
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  const k = 1.35;
  r = l + (r - l) * k; g = l + (g - l) * k; b = l + (b - l) * k;
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  const f = lum < 60 ? 60 / Math.max(1, lum) : lum > 170 ? 170 / lum : 1;
  return [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v * f))));
}
async function paintMesh() {
  const t = P.cur; if (!t) return;
  const url = coverOf(t, false) || coverOf(t, true);
  const cols = url ? await coverColors(url) : null;
  if (P.cur !== t) return;
  const set = cols || [[250, 45, 72], [94, 92, 230], [255, 149, 0], [175, 82, 222]];
  meshFrom = meshNow(); meshCols = set; meshMix = 0; meshKick();
  mesh.classList.add("ready");
}
/* 72 × 128 pixels suffisent : le navigateur agrandit l'image en douceur, presque sans effort */
const meshCv = document.createElement("canvas");
meshCv.width = 72; meshCv.height = 128;
mesh.textContent = ""; mesh.appendChild(meshCv);
const mctx = meshCv.getContext("2d", { alpha: false });
let meshCols = [[250, 45, 72], [94, 92, 230], [255, 149, 0], [175, 82, 222]], meshFrom = null, meshMix = 1;
let meshT = Math.random() * 60, meshRaf = 0, meshLast = 0;
const meshNow = () => meshCols.map((c, i) => (meshFrom && meshMix < 1 ? c.map((v, k) => meshFrom[i][k] + (v - meshFrom[i][k]) * meshMix) : c.slice()));
function drawMesh() {
  const W = 72, H = 128, cols = meshNow().map((c) => c.map((v) => Math.round(v)));
  const t = meshT;
  mctx.fillStyle = `rgb(${cols[0].map((v) => Math.round(v * 0.45)).join(",")})`;
  mctx.fillRect(0, 0, W, H);
  const pts = [
    [0.22 + 0.22 * Math.sin(t * 0.21), 0.2 + 0.16 * Math.cos(t * 0.17)],
    [0.8 + 0.18 * Math.cos(t * 0.19), 0.32 + 0.2 * Math.sin(t * 0.23)],
    [0.25 + 0.22 * Math.cos(t * 0.15), 0.78 + 0.14 * Math.sin(t * 0.2)],
    [0.75 + 0.2 * Math.sin(t * 0.18), 0.7 + 0.18 * Math.cos(t * 0.22)],
  ];
  pts.forEach(([x, y], i) => {
    const g = mctx.createRadialGradient(x * W, y * H, 0, x * W, y * H, W * 0.95);
    g.addColorStop(0, `rgba(${cols[i].join(",")},.95)`); g.addColorStop(1, `rgba(${cols[i].join(",")},0)`);
    mctx.fillStyle = g; mctx.fillRect(0, 0, W, H);
  });
}
function meshLoop(now) {
  meshRaf = 0;
  const moving = mesh.classList.contains("moving");
  if (!moving && meshMix >= 1) { drawMesh(); return; }
  if (now - meshLast >= 32) { // 30 images par seconde suffisent pour un mouvement aussi lent
    const dt = meshLast ? Math.min(100, now - meshLast) : 16; meshLast = now;
    if (moving) meshT += dt / 1000 * 0.55;
    if (meshMix < 1) meshMix = Math.min(1, meshMix + dt / 1100);
    drawMesh();
  }
  meshRaf = requestAnimationFrame(meshLoop);
}
function meshKick() { if (!meshRaf) { meshLast = 0; meshRaf = requestAnimationFrame(meshLoop); } }
drawMesh();
document.addEventListener("trackchange", () => setTimeout(paintMesh, 60));
const syncMesh = () => { mesh.classList.toggle("moving", !audio.paused && $("#np").classList.contains("open") && !document.hidden); meshKick(); };
for (const ev of ["play", "pause", "playing"]) audio.addEventListener(ev, syncMesh);
document.addEventListener("visibilitychange", syncMesh);
new MutationObserver(syncMesh).observe($("#np"), { attributes: true, attributeFilter: ["class"] });
setTimeout(paintMesh, 400);

/* ======================== Pages album / artiste / playlist ======================== */
const tbPlay = $("#tbPlay");
let headCover = null, headActions = null;
document.addEventListener("pagerendered", () => {
  headCover = $(".album-head .album-cover", content);
  headActions = $(".album-head .actions [data-act='playall'], .album-head .actions [data-playrpl], .album-head .actions .pill", content);
  tbPlay.classList.remove("show");
});
content.addEventListener("scroll", () => {
  if (!isMobile()) return;
  const y = content.scrollTop;
  if (headCover && headCover.isConnected) {
    // tirer vers le bas : la pochette grossit (élastique) ; monter : elle part un peu moins vite et s'estompe
    if (y < 0) { headCover.style.transform = `scale(${1 + Math.min(0.35, -y / 320)})`; headCover.style.opacity = ""; }
    else if (y < 400) { headCover.style.transform = `translateY(${y * 0.25}px) scale(${1 - Math.min(0.08, y / 2500)})`; headCover.style.opacity = String(1 - Math.min(0.6, y / 500)); }
  }
  if (headActions && headActions.isConnected) tbPlay.classList.toggle("show", headActions.getBoundingClientRect().bottom < $("#topbar").offsetHeight);
}, { passive: true });
tbPlay.addEventListener("click", () => headActions?.click());

/* ======================== Bibliothèque : tri et recherche ======================== */
content.addEventListener("click", (e) => {
  const b = e.target.closest("[data-libsort]");
  if (!b) return;
  e.stopPropagation();
  const kind = b.dataset.libsort, cur = libSort(kind);
  const r = b.getBoundingClientRect();
  openMenu(r.left, r.bottom + 6, [{ label: "Trier par" }, ...LIB_SORTS[kind].map(([k, txt]) => ({
    text: txt, checked: k === cur, fn: () => { S.set("sort." + kind, k); const st = content.scrollTop; render(); content.scrollTop = st; },
  }))]);
}, true);
content.addEventListener("input", (e) => {
  if (!e.target.matches("[data-libfind]")) return;
  const q = e.target.value.trim().toLowerCase();
  const items = $$(".tracks .row:not(.head), .grid > .card", content);
  let shown = 0;
  for (const el of items) {
    const hit = !q || el.textContent.toLowerCase().includes(q);
    el.hidden = !hit; if (hit) shown++;
  }
  let none = $(".lib-none", content);
  if (!shown && q) { if (!none) { none = document.createElement("div"); none.className = "lib-none"; e.target.closest(".lib-tools").after(none); } none.textContent = `Aucun résultat pour « ${e.target.value.trim()} »`; }
  else none?.remove();
});

/* ======================== Fondu entre deux morceaux ======================== */
// le son baisse doucement dans les dernières secondes puis remonte au début du morceau suivant
const FADE_OUT = 5, FADE_IN = 0.9;
let fadeM = 1, fadeRaf = 0, fadeInStart = 0;
function applyFade() {
  const v = canSetVolume ? +S.get("volume", 0.8) : +S.get("volume", 1);
  if (canSetVolume) audio.volume = Math.max(0, Math.min(1, v * fadeM));
  else if (VOL.ctx && VOL.gain) VOL.gain.gain.setTargetAtTime(v * v * fadeM, VOL.ctx.currentTime, 0.03);
}
function fadeLoop() {
  fadeRaf = 0;
  if (audio.paused || !P.cur) { if (fadeM !== 1) { fadeM = 1; applyFade(); } return; }
  const d = audio.duration, c = audio.currentTime;
  const hasNext = P.repeat !== 2 && (P.pos < P.queue.length - 1 || P.autoplay || P.repeat === 1);
  let m = 1;
  if (fadeInStart) { const k = (performance.now() - fadeInStart) / (FADE_IN * 1000); if (k < 1) m = Math.min(m, k * k * (3 - 2 * k)); else fadeInStart = 0; }
  if (hasNext && isFinite(d) && d > 20 && !scrubbing) { const left = d - c; if (left < FADE_OUT) m = Math.min(m, Math.max(0, left / FADE_OUT)); }
  if (Math.abs(m - fadeM) > 0.004 || (m === 1 && fadeM !== 1)) { fadeM = m; applyFade(); }
  if (fadeInStart || (isFinite(d) && d - c < FADE_OUT + 0.5)) fadeRaf = requestAnimationFrame(fadeLoop);
}
const kickFade = () => { if (!fadeRaf) fadeRaf = requestAnimationFrame(fadeLoop); };
audio.addEventListener("timeupdate", () => { if (isFinite(audio.duration) && audio.duration - audio.currentTime < FADE_OUT + 1) kickFade(); });
// le morceau suivant arrive en douceur (seulement quand il enchaîne tout seul, pas quand on touche Suivant)
audio.addEventListener("ended", () => { fadeInStart = performance.now(); fadeM = 0; applyFade(); });
audio.addEventListener("playing", kickFade);
audio.addEventListener("seeked", () => { fadeM = 1; applyFade(); kickFade(); });
// un réglage du volume par l'utilisateur garde le fondu en cours
const _setVolume = setVolume;
setVolume = function (v) { _setVolume(v); if (fadeM !== 1) applyFade(); };
