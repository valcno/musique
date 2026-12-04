/* Glisser sur un morceau, comme dans Apple Music (téléphone) :
   → vers la droite : « Lire ensuite » et « Lire en dernier »
   ← vers la gauche : « Favori » et « Playlist »
   Un grand glissé jusqu'au bout lance directement la première action. */
"use strict";

const SW_BTN = 84;                 // largeur d'un bouton
const SW_OPEN = SW_BTN * 2 + 10;   // largeur une fois ouvert (2 boutons + marges)
let sw = null, swOpen = null, swBlock = false;

function swActions(t, side) {
  const loved = !!lib.get(t.id)?.loved;
  return side > 0
    ? [{ text: "Lire ensuite", icon: "next-up", c: "#7d5cff", fn: () => playNext(t) },
       { text: "Lire en dernier", icon: "last-up", c: "#ff9500", fn: () => addToQueue(t) }]
    : [{ text: loved ? "Retirer" : "Favori", icon: loved ? "heart-f" : "heart", c: "#ff2d55", fn: () => toggleLove(t) },
       { text: "Playlist", icon: "add-pl", c: "#0a84ff", fn: () => choosePlaylist([t]) }];
}
function swLayer(row, side, t) {
  $(".sw-acts", row)?.remove();
  const acts = swActions(t, side);
  const el = document.createElement("div");
  el.className = "sw-acts " + (side > 0 ? "lead" : "trail");
  el.innerHTML = acts.map((a, i) => `<button data-sw="${i}" style="--c:${a.c}"><span class="sw-in">${ico(a.icon)}<b>${esc(a.text)}</b></span></button>`).join("");
  el.addEventListener("click", (e) => {
    const b = e.target.closest("[data-sw]"); if (!b) return;
    e.stopPropagation(); e.preventDefault();
    b.classList.add("hit");
    acts[+b.dataset.sw].fn();
    setTimeout(() => swClose(row), 120);
  });
  row.appendChild(el);
  return { el, acts };
}
function swSet(row, x) {
  row.style.setProperty("--sx", x + "px");
  row.style.setProperty("--sw", Math.abs(x) + "px");
}
function swClose(row, now) {
  if (!row) return;
  if (swOpen === row) swOpen = null;
  row.classList.add("sw-anim"); row.classList.remove("sw-full");
  swSet(row, 0);
  setTimeout(() => { if (swOpen === row || (sw && sw.row === row)) return; row.classList.remove("sw-on", "sw-anim"); $(".sw-acts", row)?.remove(); }, now ? 0 : 380);
}
function swOpenTo(row, side) {
  swOpen = row;
  row.classList.add("sw-anim");
  swSet(row, side * SW_OPEN);
  setTimeout(() => row.classList.remove("sw-anim"), 380);
}

content.addEventListener("touchstart", (e) => {
  if (!isMobile() || e.touches.length > 1) return;
  const t0 = e.touches[0];
  const row = e.target.closest(".tracks .row:not(.head)");
  // une ligne déjà ouverte : le toucher ailleurs la referme (sans lancer de morceau)
  if (swOpen && !e.target.closest(".sw-acts")) {
    const was = swOpen; swClose(was);
    if (row === was || !row) { swBlock = true; setTimeout(() => { swBlock = false; }, 600); return; }
  }
  if (!row || e.target.closest(".sw-acts")) return;
  if (t0.clientX < 28 && document.body.classList.contains("has-back")) return; // geste « retour »
  const { t } = itemFromEl(row);
  if (!t) return;
  sw = { row, t, x: t0.clientX, y: t0.clientY, t0: performance.now(), on: false, side: 0, cur: 0, w: row.offsetWidth };
}, { passive: true });

content.addEventListener("touchmove", (e) => {
  if (!sw) return;
  const p = e.touches[0], dx = p.clientX - sw.x, dy = p.clientY - sw.y;
  if (!sw.on) {
    if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { sw = null; return; }
    if (Math.abs(dx) < 12) return;
    sw.on = true;
    sw.x = p.clientX - Math.sign(dx) * 2; // pas de saut au démarrage
    sw.row.classList.remove("sw-anim", "is-pressed");
    sw.row.classList.add("sw-on");
  }
  e.preventDefault();
  let x = p.clientX - sw.x;
  const side = Math.sign(x) || sw.side || 1;
  if (side !== sw.side) { sw.side = side; sw.layer = swLayer(sw.row, side, sw.t); sw.full = false; sw.row.classList.remove("sw-full"); }
  // au-delà du bout de la ligne : ça résiste (élastique)
  const max = sw.w - 24, ax = Math.abs(x);
  if (ax > max) x = side * (max + (ax - max) * 0.25);
  sw.cur = x; sw.v = (p.clientX - (sw.lx ?? p.clientX)) ; sw.lx = p.clientX;
  swSet(sw.row, x);
  const full = Math.abs(x) > sw.w * 0.6;
  if (full !== sw.full) { sw.full = full; sw.row.classList.toggle("sw-full", full); }
}, { passive: false });

const swEnd = () => {
  if (!sw) return;
  const s = sw; sw = null;
  if (!s.on) return;
  swBlock = true; setTimeout(() => { swBlock = false; }, 400);
  const ax = Math.abs(s.cur);
  if (s.full) {
    // glissé jusqu'au bout : la première action part toute seule
    s.row.classList.add("sw-anim");
    swSet(s.row, s.side * s.w);
    s.layer.acts[0].fn();
    setTimeout(() => swClose(s.row), 260);
  } else if (ax > 56 || (ax > 24 && Math.sign(s.v) === s.side && Math.abs(s.v) > 6)) {
    swOpenTo(s.row, s.side);
  } else swClose(s.row);
};
content.addEventListener("touchend", swEnd);
content.addEventListener("touchcancel", swEnd);

// pas de lecture ni d'ouverture quand le doigt vient de glisser ou de refermer une ligne
document.addEventListener("click", (e) => {
  if (!swBlock || e.target.closest(".sw-acts")) return;
  swBlock = false; e.stopPropagation(); e.preventDefault();
}, true);
content.addEventListener("scroll", () => { if (swOpen && !sw) swClose(swOpen); }, { passive: true });
document.addEventListener("routechange", () => { swOpen = null; });
