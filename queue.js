/* « À suivre » dans le lecteur plein écran, façon Apple Music :
   en-tête avec la petite pochette, Aléatoire / Répéter, historique au-dessus,
   poignée ≡ pour déplacer, glisser vers la gauche pour retirer.
   + la barre de volume façon Apple Music (fine, sans curseur, qui grossit sous le doigt). */
"use strict";

const npEl = $("#np"), nqList = $("#nqList"), nqHist = $("#nqHist"), nqView = $("#npQueueView");

/* -------- En-tête (lyrics + file) : petite pochette, titre, favori, plus -------- */
function renderNpHead() {
  const t = P.cur;
  $("#npHeadArt").innerHTML = t ? artHtml(t, true) : "";
  $("#npHeadTitle").textContent = t ? t.title : "";
  $("#npHeadArtist").textContent = t ? t.artist || "" : "";
  const l = t && lib.get(t.id);
  const b = $("#npHeadLove");
  b.classList.toggle("on", !!l?.loved);
  b.querySelector("use").setAttribute("href", l?.loved ? "#i-heart-f" : "#i-heart");
}
document.addEventListener("trackchange", renderNpHead);
new MutationObserver(renderNpHead).observe($("#npLove"), { attributes: true, attributeFilter: ["class"] });
$("#npHeadLove").addEventListener("click", () => $("#npLove").click());
$("#npHeadMore").addEventListener("click", (e) => { if (P.cur) { const r = e.currentTarget.getBoundingClientRect(); trackMenu(P.cur, r.left - 160, r.bottom + 6); } });

/* -------- La liste -------- */
function nqRow(t, i, past) {
  const c = coverOf(t);
  return `<div class="nq-wrap${past ? " past" : ""}" data-qi="${i}"><div class="nq-row">
    <div class="nq-art">${c ? `<img src="${esc(c)}" alt="" loading="lazy" decoding="async" draggable="false">` : `<div class="art-ph"><svg><use href="#i-note"/></svg></div>`}</div>
    <div class="nq-txt"><div class="nq-t">${esc(t.title)}</div><div class="nq-a">${esc(t.artist || "")}</div></div>
    ${past ? "" : `<button class="nq-grip" aria-label="Déplacer"><svg><use href="#i-grip"/></svg></button>`}
  </div></div>`;
}
let nqDirty = true;
function renderNpQueue(force) {
  if (!nqList) return;
  // la liste n'est dessinée que lorsqu'elle est à l'écran
  if (!force && !npEl.classList.contains("qmode")) { nqDirty = true; return; }
  nqDirty = false;
  const rest = P.queue.slice(P.pos + 1);
  const hist = P.queue.slice(Math.max(0, P.pos - 30), Math.max(0, P.pos));
  const off = Math.max(0, P.pos - 30);
  nqHist.innerHTML = hist.length ? `<div class="nq-sub">Déjà écouté</div>` + hist.map((t, k) => nqRow(t, off + k, true)).join("") : "";
  nqList.innerHTML = rest.length ? rest.map((t, k) => nqRow(t, P.pos + 1 + k, false)).join("")
    : `<div class="nq-empty">Rien à suivre.<br>Ajoute des morceaux avec « Lire ensuite » dans le menu « … ».</div>`;
  $("#nqSrc").textContent = P.srcLabel ? "Lecture en cours depuis : " + P.srcLabel : rest.length ? `${rest.length} morceau${rest.length > 1 ? "x" : ""}` : "";
  $("#nqShuffle").classList.toggle("on", !!P.shuffle);
  $("#nqRepeat").classList.toggle("on", P.repeat > 0);
  $("#nqRepeat").classList.toggle("one", P.repeat === 2);
  $(".nq-foot").hidden = !rest.length;
}
// en ouvrant la vue : la barre « À suivre » en haut, l'historique au-dessus (on remonte pour le voir)
function showNpQueue() {
  renderNpQueue(true);
  requestAnimationFrame(() => { nqView.scrollTop = $("#nqBar").offsetTop - 4; });
}
$("#nqShuffle").addEventListener("click", () => { toggleShuffle(); renderNpQueue(); });
$("#nqRepeat").addEventListener("click", () => { cycleRepeat(); renderNpQueue(); });
$("#nqClear").addEventListener("click", () => {
  const rows = $$(".nq-wrap:not(.past)", nqList);
  rows.forEach((r, k) => { r.style.transition = `transform .35s ${k * 0.02}s cubic-bezier(.32,.72,0,1), opacity .3s ${k * 0.02}s`; r.style.transform = "translateX(-30%)"; r.style.opacity = "0"; });
  setTimeout(() => { P.queue = P.queue.slice(0, P.pos + 1); renderQueue(); saveSession(); }, 320 + rows.length * 20);
});

/* -------- Toucher une ligne = la lire -------- */
nqView.addEventListener("click", (e) => {
  if (e.target.closest(".nq-grip")) return;
  const w = e.target.closest(".nq-wrap");
  if (!w || w.classList.contains("swiped")) return;
  P.pos = +w.dataset.qi; loadCurrent(true);
});

/* -------- Poignée ≡ : déplacer un morceau (suit le doigt, les autres se poussent) -------- */
let nqDrag = null;
nqList.addEventListener("pointerdown", (e) => {
  const grip = e.target.closest(".nq-grip");
  if (!grip) return;
  e.preventDefault(); e.stopPropagation();
  const wrap = grip.closest(".nq-wrap");
  const rows = $$(".nq-wrap", nqList);
  const from = rows.indexOf(wrap);
  const h = wrap.offsetHeight;
  nqDrag = { wrap, rows, from, to: from, h, y0: e.clientY, s0: nqView.scrollTop, id: e.pointerId };
  try { grip.setPointerCapture(e.pointerId); } catch (_) {}
  wrap.classList.add("lifted");
  nqView.classList.add("reordering");
  const onMove = (ev) => {
    if (!nqDrag || ev.pointerId !== nqDrag.id) return;
    // défilement auto près des bords
    const vr = nqView.getBoundingClientRect();
    const moved = ev.clientY - nqDrag.y0;
    const barBottom = $("#nqBar").getBoundingClientRect().bottom;
    if (moved < -10 && ev.clientY < barBottom + 30) nqView.scrollTop -= 6;
    else if (moved > 10 && ev.clientY > vr.bottom - 30) nqView.scrollTop += 6;
    const dy = ev.clientY - nqDrag.y0 + (nqView.scrollTop - nqDrag.s0);
    nqDrag.wrap.style.transform = `translateY(${dy}px) scale(1.03)`;
    const to = Math.max(0, Math.min(nqDrag.rows.length - 1, nqDrag.from + Math.round(dy / nqDrag.h)));
    if (to !== nqDrag.to) {
      nqDrag.to = to;
      nqDrag.rows.forEach((r, k) => {
        if (r === nqDrag.wrap) return;
        let shift = 0;
        if (nqDrag.from < to && k > nqDrag.from && k <= to) shift = -nqDrag.h;
        if (nqDrag.from > to && k < nqDrag.from && k >= to) shift = nqDrag.h;
        r.style.transform = shift ? `translateY(${shift}px)` : "";
      });
    }
  };
  const onUp = () => {
    grip.removeEventListener("pointermove", onMove); grip.removeEventListener("pointerup", onUp); grip.removeEventListener("pointercancel", onUp);
    const d = nqDrag; nqDrag = null;
    nqView.classList.remove("reordering");
    d.wrap.classList.remove("lifted");
    d.wrap.style.transform = `translateY(${(d.to - d.from) * d.h}px)`;
    setTimeout(() => {
      if (d.to !== d.from) {
        const base = P.pos + 1;
        const [item] = P.queue.splice(base + d.from, 1);
        P.queue.splice(base + d.to, 0, item);
        saveSession();
      }
      renderQueue();
    }, 220);
  };
  grip.addEventListener("pointermove", onMove);
  grip.addEventListener("pointerup", onUp);
  grip.addEventListener("pointercancel", onUp);
});

/* -------- Glisser une ligne vers la gauche pour la retirer -------- */
let nqSw = null;
nqView.addEventListener("touchstart", (e) => {
  const w = e.target.closest(".nq-wrap");
  if (!w || e.target.closest(".nq-grip") || nqDrag) return;
  const t = e.touches[0];
  nqSw = { w, row: $(".nq-row", w), x: t.clientX, y: t.clientY, on: false, dx: 0, t0: performance.now() };
}, { passive: true });
nqView.addEventListener("touchmove", (e) => {
  if (!nqSw) return;
  const t = e.touches[0], dx = t.clientX - nqSw.x, dy = t.clientY - nqSw.y;
  if (!nqSw.on) {
    if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { nqSw = null; return; }
    if (dx > -10) return;
    nqSw.on = true; nqSw.w.classList.add("swiping");
  }
  e.preventDefault();
  nqSw.dx = Math.min(0, dx);
  nqSw.row.style.transform = `translateX(${nqSw.dx}px)`;
  nqSw.w.classList.toggle("armed", nqSw.dx < -nqSw.w.offsetWidth * 0.35);
}, { passive: false });
nqView.addEventListener("touchend", () => {
  if (!nqSw) return;
  const s = nqSw; nqSw = null;
  if (!s.on) return;
  s.w.classList.add("swiped"); setTimeout(() => s.w.classList.remove("swiped"), 350);
  const v = s.dx / (performance.now() - s.t0);
  if (s.dx < -s.w.offsetWidth * 0.35 || v < -0.8) {
    s.row.style.transition = "transform .25s ease"; s.row.style.transform = "translateX(-110%)";
    s.w.style.transition = "height .25s .15s ease, opacity .2s .15s"; s.w.style.height = s.w.offsetHeight + "px";
    requestAnimationFrame(() => { s.w.style.height = "0px"; s.w.style.opacity = "0"; });
    setTimeout(() => {
      const i = +s.w.dataset.qi;
      P.queue.splice(i, 1);
      if (i < P.pos) P.pos--;
      renderQueue(); saveSession();
    }, 420);
  } else {
    s.row.style.transition = "transform .3s cubic-bezier(.32,.72,0,1)"; s.row.style.transform = "";
    setTimeout(() => { s.row.style.transition = ""; s.w.classList.remove("swiping", "armed"); }, 320);
  }
});

/* -------- Barre de volume façon Apple Music --------
   On glisse le doigt (le volume suit le mouvement, pas de saut au toucher),
   la barre s'épaissit, et s'étire un peu quand on force au-delà des bords. */
const volTrack = $("#npVolTrack"), volBox = $("#npVolBox"), volFill = $("#npVolFill");
let vd = null;
volTrack.addEventListener("pointerdown", (e) => {
  e.preventDefault(); e.stopPropagation();
  try { volTrack.setPointerCapture(e.pointerId); } catch (_) {}
  const cur = canSetVolume ? audio.volume : (+S.get("volume", 1));
  vd = { id: e.pointerId, x0: e.clientX, v0: cur, w: volTrack.getBoundingClientRect().width, moved: false };
  volBox.classList.add("active");
});
volTrack.addEventListener("pointermove", (e) => {
  if (!vd || e.pointerId !== vd.id) return;
  const dx = e.clientX - vd.x0;
  if (Math.abs(dx) > 2) vd.moved = true;
  const raw = vd.v0 + dx / vd.w;
  setVolume(raw);
  // étirement élastique au-delà de 0 % ou 100 %
  const over = raw > 1 ? raw - 1 : raw < 0 ? raw : 0;
  const stretch = 1 + Math.min(0.06, Math.abs(over) * 0.25);
  volBox.style.setProperty("--vs", stretch.toFixed(3));
  volBox.style.setProperty("--vo", over > 0 ? "left" : "right");
});
const volEnd = (e) => {
  if (!vd || e.pointerId !== vd.id) return;
  // simple toucher sans glisser : on va directement à l'endroit touché (pratique sur ordi)
  if (!vd.moved && e.type === "pointerup") { const r = volTrack.getBoundingClientRect(); setVolume((e.clientX - r.left) / r.width); }
  vd = null;
  volBox.classList.remove("active");
  volBox.style.setProperty("--vs", "1");
};
volTrack.addEventListener("pointerup", volEnd);
volTrack.addEventListener("pointercancel", volEnd);
volFill.style.transform = `scaleX(${canSetVolume ? audio.volume : +S.get("volume", 1)})`;
