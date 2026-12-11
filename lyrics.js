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
const tidy = (s) => String(s || "").replace(/\s*[([](feat|ft|with|prod)[^)\]]*[)\]]/gi, "").replace(/\s*\[[^\]]*\]/g, "")
  .replace(/\s+(feat|ft)\.?\s.*$/i, "").replace(/\s*\(?prod\.?\s*(by)?[^)]*\)?$/i, "").replace(/[\u{1F300}-\u{1FAFF}☀-➿]/gu, "")
  .replace(/^['"«\s]+|['"»\s]+$/g, "").replace(/\s*- (Single|EP)$/i, "").trim();
// Plusieurs façons de lire « qui chante quoi » (sur Audius, on publie souvent « Artiste - Titre » sous son propre nom)
function lyCandidates(t) {
  const c = lyClean(t), out = [];
  const add = (artist, title) => { artist = tidy(artist).split(/,| & | x | feat\.? | ft\.? /i)[0].trim(); title = tidy(title); if (artist && title && !out.some((o) => o.artist === artist && o.title === title)) out.push({ artist, title }); };
  add(c.artist, c.title);
  const raw = String(t.title || "");
  if (/ [-–—|] /.test(raw)) { const [a, ...rest] = raw.split(/ [-–—|] /); const b = rest.join(" - "); add(a, b); add(b, a); }
  return out.slice(0, 3);
}
const looksInstrumental = (t) => /type ?beat|instrumental|\binstru\b|\bfree beat\b/i.test(t.title || "") && !/feat|ft\./i.test(t.title || "");
async function lrcGet(q) {
  const r = await fetch("https://lrclib.net/api/get?" + new URLSearchParams(q));
  if (!r.ok) return null;
  const j = await r.json();
  return j.syncedLyrics || j.plainLyrics || j.instrumental ? j : null;
}
async function lrcSearch(artist, title, dur) {
  const r = await fetch("https://lrclib.net/api/search?" + new URLSearchParams({ q: `${artist} ${title}` }));
  if (!r.ok) return null;
  const arr = (await r.json()).filter((x) => x.syncedLyrics || x.plainLyrics);
  const near = dur > 40 ? arr.filter((x) => Math.abs((x.duration || 0) - dur) < 6) : [];
  const n = (s) => String(s || "").toLowerCase();
  const sameTitle = arr.filter((x) => n(x.trackName).includes(n(title).slice(0, 12)));
  // les fichiers tirés d'un clip ont souvent une intro en plus : la durée exacte n'est qu'un indice
  return near.find((x) => x.syncedLyrics) || sameTitle.find((x) => x.syncedLyrics) || near[0] || sameTitle[0] || null;
}
async function ovhGet(artist, title) {
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 6000);
  try {
    const r = await fetch(`https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`, { signal: ctl.signal });
    if (!r.ok) return null;
    const j = await r.json();
    const txt = String(j.lyrics || "").replace(/^Paroles de la chanson.*\n/i, "").replace(/\r/g, "").trim();
    return txt ? { plainLyrics: txt } : null;
  } catch (_) { return null; } finally { clearTimeout(to); }
}
// paroles rangées dans le fichier lui-même (MP3, FLAC, M4A importés)
async function embeddedLyrics(t) {
  const l = (typeof lib !== "undefined" && lib.get(t.id)) || (t.itunes && findLocalMatch(t)) || null;
  if (!l?.blob || typeof readTags !== "function") return null;
  if (l.lyricsTag === undefined) {
    const type = l.blob.type || "";
    const ext = /flac/.test(type) ? "flac" : /mp4|m4a|aac/.test(type) ? "m4a" : (l.fileName || "").split(".").pop() || "mp3";
    try { l.lyricsTag = (await readTags(new File([l.blob], "x." + ext))).lyrics || ""; } catch (_) { l.lyricsTag = ""; }
    try { DB.put("tracks", l); } catch (_) {}
  }
  const s = l.lyricsTag;
  if (!s) return null;
  return /\[\d+:\d+/.test(s) ? { syncedLyrics: s, plainLyrics: s.replace(/\[[^\]]*\]/g, "") } : { plainLyrics: s };
}
async function fetchLyrics(t) {
  const cands = lyCandidates(t);
  const key = String(t.id || "") + "|" + (cands[0] ? cands[0].artist + "|" + cands[0].title : "").toLowerCase();
  if (lyCache.has(key)) return lyCache.get(key);
  const p = (async () => {
    const own = await embeddedLyrics(t);
    if (own) return own;
    if (looksInstrumental(t)) return { instrumental: true };
    const first = cands[0];
    if (!first) return null;
    // on garde la première version trouvée, mais on continue tant qu'on n'a pas des paroles synchronisées
    let plain = null;
    const take = (j) => { if (!j) return false; if (j.syncedLyrics || j.instrumental) return true; plain = plain || j; return false; };
    if (t.album && t.duration > 40) {
      const j = await lrcGet({ artist_name: first.artist, track_name: first.title, album_name: tidy(t.album), duration: Math.round(t.duration) });
      if (take(j)) return j;
    }
    for (const c of cands) { const j = await lrcGet({ artist_name: c.artist, track_name: c.title }); if (take(j)) return j; }
    for (const c of cands) { const j = await lrcSearch(c.artist, c.title, t.duration); if (take(j)) return j; }
    if (plain) return plain;
    for (const c of cands) { const j = await ovhGet(c.artist, c.title); if (j) return j; }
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
// chaque mot dans sa boîte, avec l'instant (en part de la ligne) où il s'allume
function lyWords(l) {
  if (!l.text) return "&nbsp;";
  const parts = l.text.split(/(\s+)/);
  const total = l.text.replace(/\s+/g, "").length || 1;
  let acc = 0; l.wf = [];
  const html = parts.map((w) => {
    if (!w || /^\s+$/.test(w)) return w;
    l.wf.push(acc / total); acc += w.length;
    return `<span class="w">${esc(w)}</span>`;
  }).join("");
  return html;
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
        : `<p class="ly${LY.synced ? "" : " plain"}" data-li="${i}">${LY.synced ? lyWords(l) : esc(l.text) || "&nbsp;"}</p>`).join("") +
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
  lyFillWords(i, c);
  if (i === LY.active && !force) return;
  LY.active = i; LY.lit = -1;
  for (const el of [lyrSide, lyrBig]) {
    for (const p of el.querySelectorAll(".ly.on, .ly.past")) p.classList.remove("on", "past");
    const ps = el.querySelectorAll(".ly");
    ps.forEach((p, k) => { if (k < i) p.classList.add("past"); });
    const cur = el.querySelector(`.ly[data-li="${i}"]`);
    if (cur) {
      cur.classList.add("on");
      if (Date.now() - LY.userScroll > 2500 && el.offsetParent !== null) lyScrollTo(el, cur, force);
    }
  }
  lyFillWords(i, c, true);
}
/* Les mots de la ligne en cours s'allument au fil de la chanson */
function lyFillWords(i, c, force) {
  const line = LY.lines[i];
  if (!line || !line.wf) return;
  const nextT = LY.lines[i + 1]?.t;
  const dur = Math.min(nextT != null ? nextT - line.t : 4, 0.7 + line.text.length * 0.075);
  const p = Math.max(0, (c - 0.2 - line.t) / Math.max(0.3, dur));
  let n = 0; while (n < line.wf.length && line.wf[n] <= p) n++;
  if (n === LY.lit && !force) return;
  LY.lit = n;
  for (const el of [lyrSide, lyrBig]) {
    const ws = el.querySelectorAll(`.ly[data-li="${i}"] .w`);
    ws.forEach((w, k) => w.classList.toggle("lit", k < n));
  }
}
/* Défilement en vague, comme sur iPhone : chaque ligne suit la précédente avec un petit retard */
const lyReduce = matchMedia("(prefers-reduced-motion: reduce)");
function lyScrollTo(el, cur, force) {
  const top = cur.offsetTop - el.clientHeight * 0.32 + cur.offsetHeight / 2;
  if (force || lyReduce.matches) { el.scrollTop = top; return; }
  const before = el.scrollTop;
  if (Math.abs(top - before) > el.clientHeight * 0.9) { el.scrollTo({ top, behavior: "smooth" }); return; }
  el.scrollTop = top;
  const delta = el.scrollTop - before;
  if (Math.abs(delta) < 1) return;
  const i = +cur.dataset.li;
  const ps = [...el.querySelectorAll(".ly")].slice(Math.max(0, i - 3), i + 9);
  for (const p of ps) { p.style.transition = "none"; p.style.translate = `0 ${delta}px`; }
  void el.offsetHeight;
  ps.forEach((p) => {
    const k = +p.dataset.li - i;
    const delay = Math.max(0, k) * 45;
    p.style.transition = `translate .7s cubic-bezier(.22, 1, .36, 1) ${delay}ms, opacity .35s, transform .5s cubic-bezier(.2,.8,.2,1), filter .35s`;
    p.style.translate = "0 0";
  });
  clearTimeout(el._wave);
  el._wave = setTimeout(() => { for (const p of ps) { p.style.transition = ""; p.style.translate = ""; } }, 1200);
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
