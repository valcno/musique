/* Paroles synchronisées, façon Apple Music. Source : LRCLIB (base libre et gratuite). */
"use strict";

const LY = { key: null, target: null, lines: [], synced: false, status: "idle", active: -1, userScroll: 0, offset: 0 };
const lyOffsets = () => S.get("lyOffsets", {});
const lyCache = new Map();
const lyrSide = $("#lyrSide"), lyrBig = $("#lyrBig");

function lyClean(t) {
  let title = String(t.title || ""), artist = String(t.artist || "");
  const pre = artist + " - ";
  if (title.toLowerCase().startsWith(pre.toLowerCase())) title = title.slice(pre.length);
  else if (/ - /.test(title) && t.source === "audius") title = title.split(" - ").slice(1).join(" - ");
  title = title.replace(/\s*[([](feat|ft|with|prod)[^)\]]*[)\]]/gi, "").replace(/\s*\[[^\]]*\]/g, "").replace(/\s*- (Single|EP)$/i, "").trim();
  artist = artist.split(/,| & | x | feat\.? | ft\.? /i)[0].trim();
  return { title, artist };
}
function parseLrc(lrc) {
  const out = [];
  for (const raw of lrc.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    if (!stamps.length) continue;
    const text = raw.replace(/\[[^\]]*\]/g, "").trim();
    for (const m of stamps) out.push({ t: +m[1] * 60 + +m[2], text });
  }
  out.sort((a, b) => a.t - b.t);
  // les lignes vides deviennent des pauses « ••• » (sauf en tout début)
  return out.filter((l, i) => l.text || (i > 0 && out[i - 1].text)).map((l) => ({ ...l, pause: !l.text }));
}
async function fetchLyrics(t) {
  const { title, artist } = lyClean(t);
  const key = (artist + "|" + title).toLowerCase();
  if (lyCache.has(key)) return lyCache.get(key);
  const p = (async () => {
    const tries = [];
    const base = { artist_name: artist, track_name: title };
    if (t.album && t.duration > 40) tries.push({ ...base, album_name: t.album.replace(/\s*- (Single|EP)$/i, ""), duration: Math.round(t.duration) });
    tries.push(base);
    for (const q of tries) {
      const r = await fetch("https://lrclib.net/api/get?" + new URLSearchParams(q));
      if (r.ok) { const j = await r.json(); if (j.syncedLyrics || j.plainLyrics || j.instrumental) return j; }
    }
    const r = await fetch("https://lrclib.net/api/search?" + new URLSearchParams(base));
    if (r.ok) {
      const arr = await r.json();
      return arr.find((x) => x.syncedLyrics) || arr.find((x) => x.plainLyrics) || null;
    }
    return null;
  })();
  lyCache.set(key, p);
  p.catch(() => lyCache.delete(key));
  return p;
}

const isPreviewPlay = (t) => t?.itunes && !findLocalMatch(t);
function lyOpen() { return $("#lyrPanel").classList.contains("open") || $("#np").classList.contains("lyr"); }

async function loadLyrics(t) {
  if (!t) { LY.key = null; LY.lines = []; LY.status = "none"; return drawLyrics(); }
  const key = t.id;
  if (LY.key === key && LY.status !== "error") return drawLyrics();
  LY.key = key; LY.target = t; LY.lines = []; LY.status = "loading"; LY.active = -1; LY.offset = lyOffsets()[key] || 0;
  drawLyrics();
  try {
    const j = await fetchLyrics(t);
    if (LY.key !== key) return;
    if (!j) LY.status = "none";
    else if (j.instrumental) LY.status = "instrumental";
    else {
      const preview = isPreviewPlay(t);
      if (j.syncedLyrics && !preview) { LY.lines = parseLrc(j.syncedLyrics); LY.synced = true; }
      else { LY.lines = (j.plainLyrics || (j.syncedLyrics || "").replace(/\[[^\]]*\]/g, "")).split(/\r?\n/).map((text) => ({ text: text.trim(), t: null })); LY.synced = false; }
      LY.status = LY.lines.length ? "ok" : "none";
      LY.preview = preview;
    }
  } catch (e) { if (LY.key === key) LY.status = "error"; }
  drawLyrics();
}
function drawLyrics() {
  const t = LY.target;
  let html;
  if (LY.status === "loading") html = `<div class="ly-msg"><span class="ly-dots"><i></i><i></i><i></i></span></div>`;
  else if (LY.status === "none" || LY.status === "idle") html = `<div class="ly-msg">${t ? "Paroles indisponibles pour ce morceau" : "Lance un morceau pour voir ses paroles"}</div>`;
  else if (LY.status === "instrumental") html = `<div class="ly-msg">Morceau instrumental ♪</div>`;
  else if (LY.status === "error") html = `<div class="ly-msg">Connexion impossible aux paroles. Réessaie dans un instant.</div>`;
  else {
    html = (LY.preview ? `<div class="ly-note">Extrait de 30 s : paroles non synchronisées</div>` : "") +
      LY.lines.map((l, i) => l.pause ? `<p class="ly pause" data-li="${i}"><span class="ly-dots"><i></i><i></i><i></i></span></p>`
        : `<p class="ly${LY.synced ? "" : " plain"}" data-li="${i}">${esc(l.text) || "&nbsp;"}</p>`).join("") +
      `<div class="ly-credit">Paroles : LRCLIB</div>`;
  }
  lyrSide.innerHTML = html; lyrBig.innerHTML = html;
  $("#lyrSrc").textContent = t ? lyClean(t).title : "";
  $("#lyrOffset").hidden = !(LY.synced && LY.status === "ok");
  showOffset();
  for (const el of [lyrSide, lyrBig]) { el.classList.toggle("synced", LY.synced && LY.status === "ok"); el.scrollTop = 0; }
  LY.active = -1;
  syncLyrics(true);
}
function syncLyrics(force) {
  if (!LY.synced || LY.status !== "ok" || !P.cur || P.cur.id !== LY.key) return;
  const c = audio.currentTime + 0.2 + LY.offset;
  let i = -1;
  for (let k = 0; k < LY.lines.length; k++) { if (LY.lines[k].t <= c) i = k; else break; }
  if (i === LY.active && !force) return;
  LY.active = i;
  for (const el of [lyrSide, lyrBig]) {
    for (const p of el.querySelectorAll(".ly.on, .ly.past")) p.classList.remove("on", "past");
    const ps = el.querySelectorAll(".ly");
    ps.forEach((p, k) => { if (k < i) p.classList.add("past"); });
    const cur = el.querySelector(`.ly[data-li="${i}"]`);
    if (cur) {
      cur.classList.add("on");
      if (Date.now() - LY.userScroll > 2500 && el.offsetParent !== null) {
        const top = cur.offsetTop - el.clientHeight * 0.32 + cur.offsetHeight / 2;
        el.scrollTo({ top, behavior: force ? "auto" : "smooth" });
      }
    }
  }
}
// boucle seulement quand les paroles sont visibles et que ça joue (économise la batterie)
let lyLoopOn = false;
function lyLoop() { if (!lyOpen() || audio.paused || document.hidden) { lyLoopOn = false; return; } syncLyrics(false); requestAnimationFrame(lyLoop); }
function startLyLoop() { if (!lyLoopOn && lyOpen() && !audio.paused) { lyLoopOn = true; requestAnimationFrame(lyLoop); } }
audio.addEventListener("playing", startLyLoop);
document.addEventListener("visibilitychange", () => { if (!document.hidden) { LY.userScroll = 0; syncLyrics(true); startLyLoop(); } });
for (const el of ["#lyrPanel", "#np"]) new MutationObserver(startLyLoop).observe($(el), { attributes: true, attributeFilter: ["class"] });
audio.addEventListener("timeupdate", () => { if (lyOpen()) syncLyrics(false); });
audio.addEventListener("seeked", () => { LY.userScroll = 0; if (lyOpen()) syncLyrics(true); });
for (const el of [lyrSide, lyrBig]) {
  el.addEventListener("wheel", () => { LY.userScroll = Date.now(); }, { passive: true });
  el.addEventListener("touchmove", () => { LY.userScroll = Date.now(); }, { passive: true });
  el.addEventListener("click", (e) => {
    const p = e.target.closest(".ly[data-li]");
    if (!p || !LY.synced || P.cur?.id !== LY.key) return;
    const l = LY.lines[+p.dataset.li];
    if (l?.t != null) { audio.currentTime = l.t; LY.userScroll = 0; if (audio.paused) safePlay(); syncLyrics(true); }
  });
}

/* -------- Panneaux latéraux (paroles / à suivre) -------- */
function toggleSidePanel(which) {
  const q = $("#queue"), l = $("#lyrPanel");
  const target = which === "queue" ? q : l, other = which === "queue" ? l : q;
  const open = !target.classList.contains("open");
  other.classList.remove("open");
  target.classList.toggle("open", open);
  $("#queueBtn").classList.toggle("on", q.classList.contains("open"));
  $("#lyricsBtn").classList.toggle("on", l.classList.contains("open"));
  if (which === "lyrics" && open) loadLyrics(P.cur);
}
function closeSidePanels() {
  for (const id of ["#queue", "#lyrPanel"]) $(id).classList.remove("open");
  $("#queueBtn").classList.remove("on"); $("#lyricsBtn").classList.remove("on");
}
function showLyricsFor(t) {
  if ($("#np").classList.contains("open")) { $("#np").classList.add("lyr"); $("#npLyricsBtn").classList.add("on"); }
  else if (!$("#lyrPanel").classList.contains("open")) toggleSidePanel("lyrics");
  LY.key = null;
  loadLyrics(t);
}
$("#lyricsBtn").onclick = () => toggleSidePanel("lyrics");
$("#npLyricsBtn").onclick = () => {
  const on = !$("#np").classList.contains("lyr");
  $("#np").classList.toggle("lyr", on);
  $("#npLyricsBtn").classList.toggle("on", on);
  if (on) loadLyrics(P.cur); else syncLyrics(true);
};
document.addEventListener("trackchange", (e) => { if (lyOpen()) loadLyrics(e.detail); else { LY.key = null; } });
$("#lcdArt").addEventListener("click", () => { if ($("#np").classList.contains("lyr")) loadLyrics(P.cur); });

/* -------- Réglage du décalage (si la version du fichier diffère un peu) -------- */
function showOffset() { $("#lyrOffVal").textContent = (LY.offset > 0 ? "+" : "") + LY.offset.toFixed(1).replace(".", ",") + " s"; }
function shiftLyrics(d) {
  LY.offset = Math.round((LY.offset + d) * 10) / 10;
  const m = lyOffsets(); if (LY.offset) m[LY.key] = LY.offset; else delete m[LY.key]; S.set("lyOffsets", m);
  showOffset(); LY.userScroll = 0; syncLyrics(true);
}
$("#lyrEarly").onclick = () => shiftLyrics(0.5);
$("#lyrLate").onclick = () => shiftLyrics(-0.5);
