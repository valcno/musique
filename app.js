/* Musique — lecteur perso façon Apple Music.
   Bibliothèque stockée dans le navigateur (IndexedDB), catalogue gratuit et légal via l'API publique d'Audius. */
"use strict";

const API = "https://api.audius.co/v1";
const APP = "musique-perso";
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (s) => { if (!isFinite(s) || s < 0) s = 0; s = Math.floor(s); const m = Math.floor(s / 60); const h = Math.floor(m / 60); return h ? `${h}:${String(m % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}` : `${m}:${String(s % 60).padStart(2, "0")}`; };
const collator = new Intl.Collator("fr", { sensitivity: "base", numeric: true });
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

const GENRES = [
  ["", "Tout"], ["Pop", "Pop"], ["Hip-Hop/Rap", "Rap"], ["Electronic", "Électro"], ["R&B/Soul", "R&B"], ["Lo-Fi", "Lo-fi"],
  ["House", "House"], ["Rock", "Rock"], ["Alternative", "Alternatif"], ["Latin", "Latino"], ["Jazz", "Jazz"], ["Ambient", "Ambient"],
  ["Classical", "Classique"], ["Drum & Bass", "Drum & Bass"], ["Techno", "Techno"], ["Trap", "Trap"], ["Reggae", "Reggae"], ["Acoustic", "Acoustique"],
];
const STATION_COLORS = [["#fa2d48", "#a01a5c"], ["#5e5ce6", "#1e2a78"], ["#ff9f0a", "#c2410c"], ["#30d158", "#0f5c3a"], ["#64d2ff", "#1d4ed8"], ["#bf5af2", "#5b21b6"], ["#ff375f", "#7c2d12"], ["#ffd60a", "#b45309"], ["#ac8e68", "#3f2d1d"]];

/* ======================== Base de données locale ======================== */
const DB = {
  db: null,
  // v2 : les fichiers (son, pochette) sont rangés à part, écrits une seule fois.
  // Avant, chaque écoute réenregistrait tout le morceau, fichier compris : Safari (iPhone) finissait par le rendre illisible.
  saved: new WeakMap(), // Blob -> déjà écrit
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open("musique", 2);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains("tracks")) d.createObjectStore("tracks", { keyPath: "id" });
        if (!d.objectStoreNames.contains("playlists")) d.createObjectStore("playlists", { keyPath: "id" });
        if (!d.objectStoreNames.contains("files")) d.createObjectStore("files");
      };
      r.onsuccess = () => { this.db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  tx(store, mode, fn) {
    return new Promise((res, rej) => {
      const t = this.db.transaction(store, mode);
      const s = Array.isArray(store) ? store.map((n) => t.objectStore(n)) : t.objectStore(store);
      const out = fn(s);
      t.oncomplete = () => res(out && "result" in out ? out.result : out);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error);
    });
  },
  all(store) { return this.tx(store, "readonly", (s) => s.getAll()); },
  async put(store, v) {
    if (store !== "tracks" || !v) return this.tx(store, "readwrite", (s) => s.put(v));
    const meta = { ...v }; delete meta.blob; delete meta.cover;
    const newBlob = v.blob && !this.saved.has(v.blob) ? v.blob : null;
    const newCover = v.cover && !this.saved.has(v.cover) ? v.cover : null;
    await this.tx(["tracks", "files"], "readwrite", ([ts, fs]) => {
      if (newBlob) fs.put(newBlob, v.id);
      if (newCover) fs.put(newCover, v.id + "#c");
      if (!v.cover && v.coverRemoved) fs.delete(v.id + "#c");
      ts.put(meta);
    });
    if (newBlob) this.saved.set(newBlob, 1);
    if (newCover) this.saved.set(newCover, 1);
  },
  get(store, k) { return this.tx(store, "readonly", (s) => s.get(k)); },
  file(k) { return this.tx("files", "readonly", (s) => s.get(k)); },
  del(store, k) {
    if (store !== "tracks") return this.tx(store, "readwrite", (s) => s.delete(k));
    return this.tx(["tracks", "files"], "readwrite", ([ts, fs]) => { ts.delete(k); fs.delete(k); fs.delete(k + "#c"); });
  },
  // chargement : les morceaux, puis on leur rattache leurs fichiers
  async loadTracks() {
    const ts = await this.all("tracks");
    const files = await this.tx("files", "readonly", (s) => { const out = new Map(); s.openCursor().onsuccess = (e) => { const c = e.target.result; if (c) { out.set(c.key, c.value); c.continue(); } }; return { result: out }; });
    const old = [];
    for (const t of ts) {
      if (t.blob || t.cover) { old.push(t); continue; } // ancien format : fichier dans la fiche
      const b = files.get(t.id), c = files.get(t.id + "#c");
      if (b) { t.blob = audioBlob(b); this.saved.set(t.blob, 1); this.saved.set(b, 1); }
      if (c) { t.cover = c; this.saved.set(c, 1); }
    }
    // passage à l'ancien format → nouveau : on range le fichier à part une fois, puis on le relit depuis sa nouvelle place
    for (const t of old) {
      try {
        await this.tx(["tracks", "files"], "readwrite", ([tsS, fs]) => {
          if (t.blob) fs.put(t.blob, t.id);
          if (t.cover) fs.put(t.cover, t.id + "#c");
        });
        const b = t.blob && await this.file(t.id), c = t.cover && await this.file(t.id + "#c");
        if (b) { t.blob = audioBlob(b); this.saved.set(t.blob, 1); this.saved.set(b, 1); }
        if (c) { t.cover = c; this.saved.set(c, 1); }
        const meta = { ...t }; delete meta.blob; delete meta.cover;
        await this.tx("tracks", "readwrite", (s) => s.put(meta));
      } catch (e) { console.error("migration", t.id, e); }
    }
    return ts;
  },
};
// un fichier vidéo (.mp4) est lu comme du son : on le présente comme tel au lecteur
function audioBlob(b) { return b && /^video\//.test(b.type) ? new Blob([b], { type: "audio/mp4" }) : b; }
// le fichier est-il encore lisible sur cet appareil ?
async function blobReadable(b) { try { await b.slice(0, 16).arrayBuffer(); return true; } catch (_) { return false; } }

/* ======================== État ======================== */
const lib = new Map();        // id -> morceau de la bibliothèque
const playlists = new Map();  // id -> { id, name, trackIds, created }
const urlCache = new Map();   // Blob -> objectURL
const downloads = new Map();  // id -> pourcentage
let route = "home";
const EXTRA_PAGES = {};
let view = { items: [] };
let selected = null;

const S = {
  get(k, d) { try { const v = localStorage.getItem("mq." + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { localStorage.setItem("mq." + k, JSON.stringify(v)); },
};

function blobUrl(blob) {
  if (!blob) return null;
  let u = urlCache.get(blob);
  if (!u) { u = URL.createObjectURL(blob); urlCache.set(blob, u); }
  return u;
}
/* Vignettes : une pochette de 1000 à 3000 px décodée pour une case de 48 px fait ramer le défilement sur iPhone.
   On en fait une copie de 480 px en mémoire (une fois par pochette) pour les listes et les cartes. */
const thumbCache = new WeakMap(), thumbBusy = new WeakSet();
async function makeThumb(blob) {
  if (thumbCache.has(blob) || thumbBusy.has(blob)) return;
  thumbBusy.add(blob);
  try {
    const bmp = await createImageBitmap(blob);
    const S_ = 480, k = Math.min(1, S_ / Math.max(bmp.width, bmp.height));
    if (k >= 1) { thumbCache.set(blob, blobUrl(blob)); bmp.close?.(); return; }
    const w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const x = c.getContext("2d"); x.imageSmoothingQuality = "high"; x.drawImage(bmp, 0, 0, w, h); bmp.close?.();
    const small = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.86));
    if (!small) return;
    const full = blobUrl(blob), u = URL.createObjectURL(small);
    thumbCache.set(blob, u);
    for (const img of document.querySelectorAll("img[data-th]")) if (img.getAttribute("src") === full) img.src = u;
  } catch (_) { thumbCache.set(blob, blobUrl(blob)); }
}
function warmThumbs() {
  const todo = [...lib.values()].filter((t) => t.cover && !thumbCache.has(t.cover));
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 30));
  const step = () => { const t = todo.shift(); if (!t) return; makeThumb(t.cover).finally(() => idle(step)); };
  idle(step);
}
function coverOf(t, big) {
  if (!t) return null;
  if (t.cover) { if (!big) { const th = thumbCache.get(t.cover); if (th) return th; makeThumb(t.cover); } return blobUrl(t.cover); }
  return (big && t.coverBig) || t.coverUrl || null;
}
function artHtml(t, big) {
  const u = coverOf(t, big);
  const m = t && !t.cover && t.coverMirrors?.length ? ` data-m="${esc(t.coverMirrors.join("|"))}"` : "";
  return u ? `<img src="${esc(u)}" alt="" loading="lazy" decoding="async" draggable="false"${m}${big ? "" : " data-th"} onerror="artFail(this)">` : `<div class="art-ph"><svg><use href="#i-note"/></svg></div>`;
}
// Les serveurs d'Audius tombent parfois : on essaie les miroirs, puis on met une pochette vide.
function artFail(img) {
  const ms = (img.dataset.m || "").split("|").filter(Boolean);
  if (ms.length) {
    const next = ms.shift();
    img.dataset.m = ms.join("|");
    try { const u = new URL(img.src); img.src = next.replace(/\/$/, "") + u.pathname; return; } catch {}
  }
  img.replaceWith(Object.assign(document.createElement("div"), { className: "art-ph", innerHTML: '<svg><use href="#i-note"/></svg>' }));
}
function withMirrors(url, mirrors) {
  if (!url) return [];
  try { const u = new URL(url); return [url, ...(mirrors || []).map((m) => m.replace(/\/$/, "") + u.pathname)]; } catch { return [url]; }
}
const ico = (n, cls = "") => `<svg class="${cls}"><use href="#i-${n}"/></svg>`;

/* ======================== Catalogue gratuit (Audius) ======================== */
const apiCache = new Map();
const API_STORE = "musique-api";
const apiStore = () => (self.caches ? caches.open(API_STORE) : Promise.reject(new Error("no cache")));
async function apiRead(url) {
  try { const r = await (await apiStore()).match(url); return r ? await r.json() : null; } catch (_) { return null; }
}
function apiWrite(url, d) { apiStore().then((c) => c.put(url, new Response(JSON.stringify({ t: Date.now(), d }), { headers: { "content-type": "application/json" } }))).catch(() => {}); }
async function api(path, params = {}) {
  const q = new URLSearchParams({ ...params, app_name: APP });
  const url = `${API}${path}?${q}`;
  if (apiCache.has(url)) return apiCache.get(url);
  const net = () => fetch(url).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).then((j) => { apiWrite(url, j.data); return j.data; });
  const p = (async () => {
    const hit = await apiRead(url);
    const age = hit ? Date.now() - hit.t : Infinity;
    if (hit && age < 3 * 864e5) {
      // déjà en mémoire du téléphone : on l'affiche tout de suite, on rafraîchit derrière si c'est vieux
      if (age > 20 * 60e3) net().then((d) => apiCache.set(url, Promise.resolve(d))).catch(() => {});
      return hit.d;
    }
    return net();
  })();
  apiCache.set(url, p);
  p.catch(() => apiCache.delete(url));
  return p;
}
function fromAudius(x) {
  const id = "a:" + x.id;
  if (lib.has(id)) return lib.get(id);
  return {
    id, remote: true, source: "audius", audiusId: x.id,
    title: x.title, artist: x.user?.name || "Artiste inconnu", handle: x.user?.handle,
    album: null, genre: x.genre, duration: x.duration, plays: x.play_count,
    coverUrl: x.artwork?.["480x480"] || x.artwork?.["150x150"] || null,
    coverBig: x.artwork?.["1000x1000"] || x.artwork?.["480x480"] || null,
    coverMirrors: x.artwork?.mirrors || [],
    permalink: x.permalink,
  };
}
const usable = (x) => x && x.is_streamable !== false && !x.is_stream_gated && x.access?.stream !== false;
async function trending(genre = "", limit = 40, time = "week") {
  const p = { limit, time };
  if (genre) p.genre = genre;
  return (await api("/tracks/trending", p)).filter(usable).map(fromAudius);
}
async function catalogSearch(q) {
  return (await api("/tracks/search", { query: q, limit: 40 })).filter(usable).map(fromAudius);
}
async function trendingPlaylists() {
  return (await api("/playlists/trending", { limit: 18, time: "week" })).filter((p) => p.track_count > 0);
}
const streamUrl = (t) => `${API}/tracks/${encodeURIComponent(t.audiusId)}/stream?app_name=${APP}`;

/* ======================== Bibliothèque ======================== */
const libTracks = () => [...lib.values()];
const albumKey = (t) => ((t.albumArtist || t.artist || "Artiste inconnu").trim() + "\u0001" + (t.album || t.title + " - Single")).toLowerCase();
function albums() {
  const m = new Map();
  for (const t of lib.values()) {
    const k = albumKey(t);
    let a = m.get(k);
    if (!a) { a = { key: k, name: t.album || t.title + " - Single", artist: t.albumArtist || t.artist || "Artiste inconnu", tracks: [], added: 0, year: t.year, genre: t.genre }; m.set(k, a); }
    a.tracks.push(t);
    a.added = Math.max(a.added, t.added || 0);
    if (!a.cover && (t.cover || t.coverUrl)) a.cover = t;
    if (!a.year && t.year) a.year = t.year;
  }
  for (const a of m.values()) a.tracks.sort((x, y) => (x.disc || 1) - (y.disc || 1) || (x.track || 999) - (y.track || 999) || collator.compare(x.title, y.title));
  return [...m.values()];
}
function artists() {
  const m = new Map();
  for (const t of lib.values()) {
    const name = (t.albumArtist || t.artist || "Artiste inconnu").trim();
    const k = name.toLowerCase();
    let a = m.get(k);
    if (!a) { a = { key: k, name, tracks: [] }; m.set(k, a); }
    a.tracks.push(t);
    if (!a.cover && (t.cover || t.coverUrl)) a.cover = t;
  }
  return [...m.values()].sort((a, b) => collator.compare(a.name, b.name));
}
async function saveTrack(t) { if (t.gone) return; lib.set(t.id, t); await DB.put("tracks", t); } // un morceau supprimé ne revient pas (pochettes en arrière-plan)

/* ======================== Import de fichiers ======================== */
const AUDIO_EXT = /\.(mp3|m4a|mp4|aac|flac|wav|ogg|oga|opus|webm|aiff?|alac)$/i;
function probeDuration(blob) {
  return new Promise((res) => {
    const a = new Audio();
    const u = URL.createObjectURL(blob);
    const done = (v) => { URL.revokeObjectURL(u); res(v); };
    a.preload = "metadata";
    a.onloadedmetadata = () => done(isFinite(a.duration) ? a.duration : 0);
    a.onerror = () => done(0);
    setTimeout(() => done(0), 8000);
    a.src = u;
  });
}
// sans étiquettes, on lit « Artiste - Titre (Clip officiel).mp4 » dans le nom du fichier
function nameParts(name, tags) {
  if (typeof parseName === "function") {
    const p = parseName(tags.artist && tags.title && !/ [-–—] /.test(tags.title) ? tags.artist + " - " + tags.title : tags.title || name, tags.artist);
    if (p.title) return { title: p.title, artist: p.main ? [p.main, ...p.feats].join(", ") : "Artiste inconnu", albumArtist: p.main || undefined };
  }
  if (tags.title && tags.artist) return { title: tags.title, artist: tags.artist };
  const base = typeof cleanTitle === "function" ? cleanTitle(name) : name.replace(/\.[a-z0-9]{2,4}$/i, "");
  const m = base.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  return { title: tags.title || (m ? m[2] : base), artist: tags.artist || (m ? m[1] : "Artiste inconnu") };
}
async function importFiles(files) {
  files = [...files].filter((f) => AUDIO_EXT.test(f.name) || f.type.startsWith("audio/"));
  if (!files.length) { toast("Aucun fichier audio trouvé"); return; }
  const known = new Set(libTracks().map((t) => t.fileKey));
  const sheet = openModal(`<div class="sheet"><h3>Import en cours…</h3><div class="sub" id="impTxt">0 / ${files.length}</div><div class="import-progress"><div id="impBar"></div></div></div>`, false);
  let added = 0, skipped = 0;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const fileKey = f.name + "|" + f.size;
    $("#impTxt", sheet).textContent = `${i + 1} / ${files.length} — ${f.name}`;
    $("#impBar", sheet).style.width = ((i + 1) / files.length) * 100 + "%";
    if (known.has(fileKey)) {
      // déjà là : si son fichier est abîmé, on le remplace par celui-ci (même fiche, même pochette)
      const ex = libTracks().find((t) => t.fileKey === fileKey);
      if (ex && (!ex.blob || ex.broken || !(await blobReadable(ex.blob)))) {
        ex.blob = audioBlob(new Blob([f], { type: f.type || "audio/mpeg" })); ex.broken = false;
        await saveTrack(ex); added++; continue;
      }
      skipped++; continue;
    }
    const tags = await readTags(f);
    const duration = await probeDuration(f);
    const blob = audioBlob(new Blob([f], { type: f.type || "audio/mpeg" }));
    await saveTrack({
      id: "l:" + uid(), source: "local", fileKey, fileName: f.name,
      ...nameParts(f.name, tags), ...(tags.albumArtist ? { albumArtist: tags.albumArtist } : {}),
      album: tags.album, year: tags.year, track: tags.track, disc: tags.disc, genre: tags.genre,
      duration, blob, cover: tags.picture || null, added: Date.now() + i, size: f.size,
      tagMeta: { album: !!tags.album, year: !!tags.year, genre: !!tags.genre, track: !!tags.track },
    });
    known.add(fileKey); added++;
  }
  closeModal();
  autoCovers();
  toast(`${added} morceau${added > 1 ? "x" : ""} ajouté${added > 1 ? "s" : ""}${skipped ? ` · ${skipped} déjà présent${skipped > 1 ? "s" : ""}` : ""}`, "check");
  render();
}

/* ======================== Téléchargements ======================== */
function safeName(s) { return String(s).replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 150); }
function extFor(t) {
  if (t.fileName && /\.[a-z0-9]+$/i.test(t.fileName)) return t.fileName.split(".").pop();
  const m = (t.blob?.type || "").toLowerCase();
  if (m.includes("flac")) return "flac"; if (m.includes("mp4") || m.includes("m4a") || m.includes("aac")) return "m4a";
  if (m.includes("wav")) return "wav"; if (m.includes("ogg")) return "ogg"; return "mp3";
}
async function fetchWithProgress(url, onp) {
  const r = await fetch(url);
  if (!r.ok) throw new Error("HTTP " + r.status);
  const total = +r.headers.get("content-length") || 0;
  const type = r.headers.get("content-type") || "audio/mpeg";
  if (!r.body || !total) return new Blob([await r.arrayBuffer()], { type });
  const reader = r.body.getReader();
  const chunks = []; let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); got += value.length; onp(Math.min(99, (got / total) * 100));
  }
  return new Blob(chunks, { type });
}
function setDlUI(id) {
  const pct = downloads.get(id);
  for (const el of $$(`[data-dl="${CSS.escape(id)}"]`)) el.outerHTML = dlButton(id);
  if (pct != null) for (const el of $$(`[data-ring="${CSS.escape(id)}"]`)) el.style.setProperty("--pct", pct);
}
function dlButton(id) {
  if (downloads.has(id)) return `<button data-dl="${esc(id)}" class="keep" title="Téléchargement…"><span class="dl-ring" data-ring="${esc(id)}" style="--pct:${downloads.get(id)}"></span></button>`;
  const t = lib.get(id);
  if (t?.blob) return `<button data-dl="${esc(id)}" class="keep dl-done" data-act="save" title="Enregistrer le fichier sur l'ordinateur">${ico("check")}</button>`;
  return `<button data-dl="${esc(id)}" data-act="dl" title="Télécharger dans la bibliothèque">${ico("down")}</button>`;
}
async function downloadItem(item, quiet) {
  if (!item || !item.remote || item.itunes || lib.get(item.id)?.blob || downloads.has(item.id)) return lib.get(item?.id);
  downloads.set(item.id, 0); setDlUI(item.id);
  try {
    let last = 0;
    const blob = await fetchWithProgress(streamUrl(item), (p) => {
      downloads.set(item.id, p);
      if (p - last > 2) { last = p; setDlUI(item.id); }
    });
    let cover = null;
    for (const u of withMirrors(item.coverBig || item.coverUrl, item.coverMirrors)) {
      try { const r = await fetch(u); if (r.ok) { cover = await r.blob(); break; } } catch {}
    }
    const t = {
      id: item.id, source: "audius", audiusId: item.audiusId, title: item.title, artist: item.artist, handle: item.handle,
      album: item.album || null, genre: item.genre, duration: item.duration, blob, cover,
      coverUrl: cover ? null : item.coverUrl, coverBig: cover ? null : item.coverBig, coverMirrors: cover ? [] : item.coverMirrors,
      added: Date.now(), size: blob.size, fileName: safeName(`${item.artist} - ${item.title}`) + ".mp3",
    };
    // déjà dans la bibliothèque (sans fichier) : on garde favori, date d'ajout, écoutes
    const old = lib.get(item.id);
    if (old) for (const k of ["loved", "lovedAt", "added", "playCount", "lastPlayed"]) if (old[k] != null) t[k] = old[k];
    await saveTrack(t);
    downloads.delete(item.id); setDlUI(item.id);
    swapQueueItem(t);
    if (!quiet) toast(`« ${item.title} » est dans ta bibliothèque`, "check");
    refreshSidebarCounts();
    return t;
  } catch (e) {
    console.error(e);
    downloads.delete(item.id); setDlUI(item.id);
    toast(`Échec du téléchargement de « ${item.title} »`);
  }
}
async function downloadMany(items) {
  const todo = items.filter((x) => x.remote && !x.itunes && !lib.get(x.id)?.blob);
  if (!todo.length) { toast("Tout est déjà téléchargé", "check"); return; }
  toast(`Téléchargement de ${todo.length} morceau${todo.length > 1 ? "x" : ""}…`, "down");
  let i = 0;
  const worker = async () => { while (i < todo.length) await downloadItem(todo[i++], true); };
  await Promise.all([worker(), worker(), worker()]);
  toast(`${todo.length} morceau${todo.length > 1 ? "x" : ""} téléchargé${todo.length > 1 ? "s" : ""}`, "check");
}
async function saveToDisk(item) {
  let t = lib.get(item.id) || (item.itunes ? findLocalMatch(item) : null);
  if (!t?.blob && item.remote && !item.itunes) t = await downloadItem(item, true);
  if (!t?.blob) return;
  const a = document.createElement("a");
  a.href = blobUrl(t.blob);
  a.download = safeName(`${t.artist} - ${t.title}`) + "." + extFor(t);
  document.body.append(a); a.click(); a.remove();
  toast("Fichier enregistré dans tes Téléchargements", "check");
}

/* ======================== Lecteur ======================== */
const audio = $("#audio");
const P = {
  queue: [], order: [], pos: -1, original: null,
  shuffle: S.get("shuffle", false), repeat: S.get("repeat", 0), // 0 non, 1 tout, 2 un seul
  get cur() { return this.queue[this.pos] || null; },
};
let curSrc = null;

function sourceFor(t) {
  const l = lib.get(t.id);
  if (l?.blob) return blobUrl(l.blob);
  if (t.itunes) { const m = findLocalMatch(t); return m ? blobUrl(m.blob) : t.previewUrl; }
  if (t.remote || t.audiusId) return streamUrl(t);
  return null;
}
function playList(items, start = 0, opts = {}) {
  items = items.filter(Boolean);
  if (!items.length) return;
  P.srcLabel = opts.label || ($(".page .h1, .page .album-info .t, .page .artist-hero h1", content)?.textContent || "").trim();
  let q = items.slice();
  let first = q[start];
  if (opts.shuffle != null) { P.shuffle = opts.shuffle; S.set("shuffle", P.shuffle); }
  P.original = q.slice();
  if (P.shuffle) {
    if (opts.shuffle) first = q[Math.floor(Math.random() * q.length)];
    q.splice(q.indexOf(first), 1);
    shuffleArr(q); q.unshift(first);
    P.queue = q; P.pos = 0;
  } else { P.queue = q; P.pos = start; }
  loadCurrent(true);
}
function shuffleArr(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
/* -------- Lecture fiable (iPhone : arrière-plan, veille, liens qui expirent) -------- */
let wantPlay = false, retried = null, switching = false;
function setSrc(src, at) {
  curSrc = src; switching = true; audio.src = src;
  if (at > 1) audio.addEventListener("loadedmetadata", () => { if (at < (audio.duration || Infinity) - 2) { audio.currentTime = at; tick(); } }, { once: true });
}
// recharge le morceau en cours là où il en était (lien expiré, appli restée en veille)
function reloadCurrent(at) {
  const t = P.cur; if (!t) return false;
  const src = sourceFor(t); if (!src) return false;
  setSrc(src, at ?? audio.currentTime);
  return true;
}
async function safePlay() {
  if (!P.cur) return;
  wantPlay = true; setPlayIcons(true);
  if (!audio.currentSrc || audio.error || audio.networkState === 3) reloadCurrent(audio.currentTime || savedPos());
  try { await audio.play(); }
  catch (e) {
    if (e.name === "AbortError") return;
    if (e.name === "NotAllowedError") { wantPlay = false; setPlayIcons(); return; }
    try { reloadCurrent(); await audio.play(); }
    catch (e2) { if (e2.name !== "AbortError") { wantPlay = false; setPlayIcons(); toast("Lecture impossible, vérifie ta connexion"); } }
  }
}
function safePause() { wantPlay = false; audio.pause(); savePos(); setPlayIcons(); }
function savedPos() { const p = S.get("pos", null); return p && P.cur && p.id === P.cur.id ? p.t : 0; }
function savePos() { if (P.cur && audio.currentTime > 0) S.set("pos", { id: P.cur.id, t: audio.currentTime }); }

function loadCurrent(autoplay) {
  const t = P.cur;
  if (!t) return;
  const src = sourceFor(t);
  if (!src) { toast("Morceau illisible"); return; }
  retried = null;
  setSrc(src, 0);
  if (autoplay) safePlay();
  updateNowPlaying();
  afterPaint(() => { markPlayed(t); renderQueue(); saveSession(); });
}
// exécute après que l'écran a été redessiné : le toucher paraît instantané
function afterPaint(fn) { requestAnimationFrame(() => setTimeout(fn, 0)); }
function markPlayed(t) {
  const l = lib.get(t.id);
  if (l) { l.lastPlayed = Date.now(); l.playCount = (l.playCount || 0) + 1; DB.put("tracks", l); }
  else {
    const rec = S.get("recentRemote", []).filter((x) => x.id !== t.id);
    rec.unshift({ ...t, remote: true, lastPlayed: Date.now() });
    S.set("recentRemote", rec.slice(0, 30));
  }
}
function togglePlay() {
  if (!P.cur) {
    const items = view.items?.length ? view.items : libTracks();
    if (items.length) playList(items, 0);
    return;
  }
  if (audio.paused) safePlay(); else safePause();
}
function next(auto) {
  if (!P.queue.length) return;
  if (auto && P.repeat === 2) { audio.currentTime = 0; safePlay(); return; }
  if (P.pos < P.queue.length - 1) P.pos++;
  else if (P.repeat === 1 || !auto) P.pos = 0;
  else { safePause(); audio.currentTime = 0; P.pos = 0; loadCurrent(false); return; }
  loadCurrent(true);
}
function prev() {
  if (audio.currentTime > 3 || P.pos <= 0) { audio.currentTime = 0; return; }
  P.pos--; loadCurrent(true);
}
function toggleShuffle() {
  P.shuffle = !P.shuffle; S.set("shuffle", P.shuffle);
  const cur = P.cur;
  if (cur && P.queue.length > 1) {
    if (P.shuffle) {
      P.original = P.queue.slice();
      const rest = P.queue.filter((_, i) => i !== P.pos);
      P.queue = [cur, ...shuffleArr(rest)]; P.pos = 0;
    } else if (P.original) {
      P.queue = P.original.slice(); P.pos = Math.max(0, P.queue.findIndex((x) => x.id === cur.id));
    }
  }
  updateModes(); renderQueue(); toast(P.shuffle ? "Lecture aléatoire activée" : "Lecture aléatoire désactivée", "shuffle");
}
function cycleRepeat() { P.repeat = (P.repeat + 1) % 3; S.set("repeat", P.repeat); updateModes(); toast(["Répétition désactivée", "Répéter tout", "Répéter ce morceau"][P.repeat], "repeat"); }
function updateModes() {
  $("#shuffleBtn").classList.toggle("on", P.shuffle);
  $("#repeatBtn").classList.toggle("on", P.repeat > 0);
  $("#repeatBtn").classList.toggle("one", P.repeat === 2);
}
function playNext(item) {
  if (!P.cur) { playList([item]); return; }
  P.queue.splice(P.pos + 1, 0, item); renderQueue(); toast(`« ${item.title} » sera lu ensuite`, "queue");
}
function addToQueue(item) {
  if (!P.cur) { playList([item]); return; }
  P.queue.push(item); renderQueue(); toast(`Ajouté à la file d'attente`, "queue");
}
function swapQueueItem(t) {
  P.queue = P.queue.map((x) => (x.id === t.id ? t : x));
  if (view.items) view.items = view.items.map((x) => (x.id === t.id ? t : x));
}
function saveSession() {
  S.set("session", { ids: P.queue.slice(0, 200).map((t) => (lib.has(t.id) ? { id: t.id } : t)), pos: P.pos, label: P.srcLabel || "" });
}
function restoreSession() {
  const s = S.get("session", null);
  if (!s?.ids?.length) return;
  const q = s.ids.map((x) => lib.get(x.id)).filter(Boolean);
  if (!q.length) return;
  P.queue = q; P.pos = Math.min(Math.max(0, s.pos), q.length - 1); P.srcLabel = s.label || "";
  const src = sourceFor(P.cur);
  if (src) {
    const at = savedPos();
    audio.preload = "metadata"; setSrc(src, at);
    // l'iPhone ne charge rien avant le premier « lecture » : on affiche quand même où on en était
    if (at > 1) setTimeout(() => { if (!audio.currentTime) showTime(at, P.cur.duration || 0); }, 0);
  }
  updateNowPlaying(); renderQueue();
}

/* -------- Affichage du lecteur -------- */
function setPlayIcons(force) {
  const playing = force === true || (!audio.paused && !audio.ended);
  for (const b of [$("#playBtn"), $("#npPlay")]) b.querySelector("use").setAttribute("href", playing ? "#i-pause" : "#i-play");
  $("#playBtn").title = playing ? "Pause" : "Lecture";
  $("#np").classList.toggle("paused", !playing);
  for (const e of $$(".eq")) e.classList.toggle("paused", !playing);
  if ("mediaSession" in navigator) navigator.mediaSession.playbackState = playing ? "playing" : "paused";
}
function updateNowPlaying() {
  const t = P.cur;
  $("#lcdEmpty").hidden = !!t; $("#lcdText").hidden = !t; $("#lcdTimes").hidden = !t;
  $("#lcdArt").innerHTML = artHtml(t, false);
  if (t) {
    $("#lcdTitle").textContent = t.title;
    $("#lcdSub").textContent = matchMedia("(max-width: 760px)").matches ? t.artist || "" : [t.artist, t.album].filter(Boolean).join(" — ");
    document.title = `${t.title} · ${t.artist}`;
  } else document.title = "Musique";
  $("#npTitle").textContent = t ? t.title : "Aucune lecture";
  $("#npArtist").textContent = t ? t.artist : "";
  $("#npArt").innerHTML = artHtml(t, true);
  const big = coverOf(t, true);
  $("#npBg").style.backgroundImage = big ? `url("${big}")` : "linear-gradient(135deg,#fa2d48,#5e5ce6)";
  updateLove();
  for (const r of $$(".row[data-id]")) markRow(r);
  document.dispatchEvent(new CustomEvent("trackchange", { detail: t }));
  if ("mediaSession" in navigator && t) {
    const art = coverOf(t, true);
    const sizes = [96, 256, 512].map((n) => ({ src: art && /mzstatic/.test(art) ? art.replace(/\/\d+x\d+(bb)?\./, `/${n}x${n}bb.`) : art, sizes: `${n}x${n}`, type: "image/jpeg" }));
    navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist || "", album: t.album || "", artwork: art ? sizes : [{ src: new URL("icons/icon-512.png", location.href).href, sizes: "512x512", type: "image/png" }] });
  }
}
function markRow(r) {
  const playing = P.cur && r.dataset.id === P.cur.id;
  r.classList.toggle("playing", !!playing);
  const art = r.querySelector(".t-art");
  if (art) {
    const q = art.querySelector(".eq-ov");
    if (playing && !q) art.insertAdjacentHTML("beforeend", `<span class="eq-ov"><span class="eq ${audio.paused ? "paused" : ""}"><i></i><i></i><i></i><i></i></span></span>`);
    else if (!playing && q) q.remove();
  }
  const n = r.querySelector(".idx .n");
  if (n) n.innerHTML = playing ? `<span class="eq ${audio.paused ? "paused" : ""}"><i></i><i></i><i></i><i></i></span>` : esc(n.dataset.n || "");
}
function updateLove() {
  const t = P.cur && lib.get(P.cur.id);
  const b = $("#npLove");
  b.classList.toggle("on", !!t?.loved);
  b.querySelector("use").setAttribute("href", t?.loved ? "#i-heart-f" : "#i-heart");
  b.style.visibility = P.cur ? "" : "hidden";
}
/* Barre d'avance : on la fait glisser (transform) à chaque image pendant la lecture, sans recalcul de mise en page.
   Les chiffres ne changent que quand la seconde change. */
const PG = { fill: $("#fill"), npFill: $("#npFill"), buf: $("#buf"), tCur: $("#tCur"), tRem: $("#tRem"), npCur: $("#npCur"), npRem: $("#npRem"), c: -1, r: -1 };
function showTime(c, d) {
  const p = d ? Math.max(0, Math.min(1, c / d)) : 0;
  const tf = `scaleX(${p.toFixed(5)})`;
  PG.fill.style.transform = tf; PG.npFill.style.transform = tf;
  const cs = Math.floor(c), rs = Math.ceil(Math.max(0, d - c));
  if (cs !== PG.c) { PG.c = cs; const s = fmt(c); PG.tCur.textContent = s; PG.npCur.textContent = s; }
  if (rs !== PG.r) { PG.r = rs; const s = "-" + fmt(Math.max(0, d - c)); PG.tRem.textContent = s; PG.npRem.textContent = s; }
}
function tick() {
  if (document.hidden || scrubbing) return; // rien à dessiner en arrière-plan ni pendant que le doigt glisse
  const d = audio.duration || P.cur?.duration || 0, c = audio.currentTime || 0;
  showTime(c, d);
}
let progRaf = 0;
let progLast = 0;
function progLoop(now) {
  progRaf = 0; if (audio.paused || document.hidden) return;
  // lecteur plein écran ouvert : 60 images/s ; sinon la barre bouge d'un pixel par seconde, 4 mises à jour suffisent (moins de travail pendant le défilement)
  if (document.getElementById("np").classList.contains("open") || now - progLast > 250) { progLast = now; tick(); }
  progRaf = requestAnimationFrame(progLoop);
}
const progStart = () => { if (!progRaf && !audio.paused && !document.hidden) progRaf = requestAnimationFrame(progLoop); };
audio.addEventListener("playing", progStart);
document.addEventListener("visibilitychange", progStart);
audio.addEventListener("progress", () => { const d = audio.duration; if (audio.buffered.length && d) PG.buf.style.transform = `scaleX(${Math.min(1, audio.buffered.end(audio.buffered.length - 1) / d)})`; });
let scrubbing = null;
const scrubPct = (el, e) => { const r = el.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); };
function dragSeek(el) {
  el.addEventListener("pointerdown", (e) => {
    if (!P.cur || e.button > 0) return;
    const d = audio.duration || P.cur.duration;
    if (!d || !isFinite(d)) return;
    e.preventDefault(); e.stopPropagation();
    try { el.setPointerCapture(e.pointerId); } catch (_) {}
    el.classList.add("scrub"); document.body.classList.add("scrubbing");
    scrubbing = { d, p: scrubPct(el, e) };
    showTime(scrubbing.p * d, d);
    let raf = 0;
    const mv = (ev) => {
      scrubbing.p = scrubPct(el, ev);
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (scrubbing) showTime(scrubbing.p * d, d); });
    };
    const up = (ev) => {
      el.removeEventListener("pointermove", mv); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up);
      el.classList.remove("scrub"); document.body.classList.remove("scrubbing");
      if (!scrubbing) return;
      const t = Math.min(d - 0.25, scrubbing.p * d);
      scrubbing = null;
      if (ev.type === "pointercancel") { tick(); return; }
      showTime(t, d);
      audio.currentTime = t; // un seul saut, au lâcher : plus de saccades
      savePos(); updatePosState();
    };
    el.addEventListener("pointermove", mv);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  });
}
// Sur iPhone, Apple bloque le réglage du volume par une page web : c'est les boutons du téléphone.
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const canSetVolume = !isIOS && (() => { try { const x = new Audio(); x.volume = 0.42; return Math.abs(x.volume - 0.42) < 0.01; } catch (_) { return true; } })();
/* Volume sur iPhone : le seul moyen est de faire passer le son par le circuit audio du navigateur
   (Web Audio). On ne l'active qu'au premier réglage, pour ne rien changer tant qu'on n'y touche pas. */
const VOL = { ctx: null, gain: null };
function routeVolume() {
  if (VOL.ctx) return true;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return false;
  try {
    if (navigator.audioSession) navigator.audioSession.type = "playback";
    const at = audio.currentTime, playing = !audio.paused;
    VOL.ctx = new AC();
    audio.crossOrigin = "anonymous";
    const src = VOL.ctx.createMediaElementSource(audio);
    VOL.gain = VOL.ctx.createGain();
    src.connect(VOL.gain).connect(VOL.ctx.destination);
    // le morceau en cours doit être rechargé avec l'autorisation CORS, sinon le son serait muet
    if (P.cur && audio.currentSrc && !audio.currentSrc.startsWith("blob:")) { reloadCurrent(at); if (playing) audio.play().catch(() => {}); }
    VOL.ctx.resume().catch(() => {});
    VOL.ctx.addEventListener("statechange", () => { if (VOL.ctx.state !== "running" && !audio.paused) VOL.ctx.resume().catch(() => {}); });
    audio.addEventListener("play", () => { if (VOL.ctx.state !== "running") VOL.ctx.resume().catch(() => {}); });
    return true;
  } catch (e) { console.warn(e); VOL.ctx = null; return false; }
}
function setVolume(v) {
  v = Math.max(0, Math.min(1, v));
  if (canSetVolume) audio.volume = v;
  else if (VOL.ctx || v < 0.999) { if (routeVolume()) VOL.gain.gain.setTargetAtTime(v * v, VOL.ctx.currentTime, 0.015); }
  S.set("volume", v);
  const f = $("#npVolFill"); if (f) f.style.transform = `scaleX(${v})`;
  const tr = $("#npVolTrack"); if (tr) tr.setAttribute("aria-valuenow", Math.round(v * 100));
  for (const r of [$("#volume"), $("#npVolume")]) { r.value = v; r.style.setProperty("--p", v * 100 + "%"); }
}

/* -------- File d'attente -------- */
function renderQueue() {
  if (typeof renderNpQueue === "function") renderNpQueue();
  const t = P.cur;
  $("#queueNow").innerHTML = t ? qItem(t, -1, true) : `<div class="sub" style="padding:8px">Rien en cours de lecture</div>`;
  const rest = P.queue.slice(P.pos + 1);
  $("#queueList").innerHTML = rest.length ? rest.map((x, i) => qItem(x, P.pos + 1 + i)).join("") : `<div class="sub" style="padding:8px">La file est vide</div>`;
}
function qItem(t, i, now) {
  const c = coverOf(t);
  return `<div class="q-item ${now ? "now" : ""}" data-qi="${i}">${c ? `<img src="${esc(c)}" alt="">` : `<div class="art-ph"><svg><use href="#i-note"/></svg></div>`}
    <div style="min-width:0"><div class="tt">${esc(t.title)}</div><div class="ss">${esc(t.artist)}</div></div>
    ${now ? "" : `<button data-qrm="${i}" title="Retirer">${ico("close")}</button>`}</div>`;
}

/* ======================== Rendu des pages ======================== */
const content = $("#content");
const ROOTS = new Set(["home", "browse", "radio", "rapfr", "library", "find"]);
let navDir = "tab", navDepth = history.state?.depth || 0, pendingScroll = null;
const tabScroll = {};
function go(r, push = true) {
  // aller vers une page depuis le lecteur ou un panneau : on les referme pour que la page s'affiche devant
  if (push) {
    if ($("#np").classList.contains("open")) { $("#np").classList.remove("open", "lyr", "qmode"); $("#npLyricsBtn")?.classList.remove("on"); document.body.classList.remove("np-open"); $("#np").setAttribute("aria-hidden", "true"); }
    if (matchMedia("(max-width: 760px)").matches && typeof closeSidePanels === "function") closeSidePanels();
  }
  if (r === route && push) { content.scrollTo({ top: 0, behavior: "smooth" }); return; }
  if (ROOTS.has(route.split(":")[0])) tabScroll[route] = content.scrollTop;
  if (push) history.replaceState({ ...(history.state || {}), r: route, scroll: content.scrollTop, depth: navDepth }, "", location.hash || "#" + encodeURIComponent(route));
  navDir = ROOTS.has(r.split(":")[0]) ? "tab" : "fwd";
  if (!push) navDir = "none";
  route = r; selected = null;
  if (push) { navDepth = ROOTS.has(r.split(":")[0]) ? 0 : navDepth + 1; history.pushState({ r, depth: navDepth }, "", "#" + encodeURIComponent(r)); }
  S.set("lastRoute", r);
  pendingScroll = push ? (ROOTS.has(r.split(":")[0]) ? tabScroll[r] || 0 : 0) : null;
  render();
}
function goBack() {
  if (navDepth > 0 && history.state?.depth > 0) history.back();
  else {
    const b = route.split(":")[0];
    const root = ["iartist", "ialbum", "rapfrtop"].includes(b) ? "rapfr" : b === "search" ? "find" : ["recent", "artists", "albums", "songs", "loved", "album", "artist", "pl", "pls"].includes(b) ? "library" : "home";
    navDir = "back"; route = root; navDepth = 0; history.replaceState({ r: root, depth: 0 }, "", "#" + root); pendingScroll = 0; render();
  }
}
function setActiveNav() {
  const base = route.split(":")[0];
  for (const a of $$(".nav a, .tabbar a")) {
    const r = a.dataset.route;
    const libRoutes = ["library", "recent", "artists", "albums", "songs", "loved", "album", "artist", "pl"];
    if (a.closest(".tabbar") && r === "library" && libRoutes.includes(base)) { a.classList.add("active"); continue; }
    if (a.closest(".tabbar") && r === "find" && base === "search") { a.classList.add("active"); continue; }
    if (a.closest(".tabbar") && r === "rapfr" && (base === "iartist" || base === "ialbum" || base === "rapfrtop")) { a.classList.add("active"); continue; }
    a.classList.toggle("active", r === route || (r === base && !route.startsWith("search")) || (base === "album" && r === "albums") || (base === "artist" && r === "artists"));
  }
}
let renderToken = 0;
// v28 : appli 100 % perso, rien du catalogue en ligne (Valentin ajoute ses sons lui-même)
const ONLINE_ROUTES = new Set(["browse", "radio", "rapfr", "rapfrtop", "station", "rpl", "ialbum", "iartist"]);
async function render() {
  const token = ++renderToken;
  setActiveNav();
  const [name, ...rest] = route.split(":");
  const arg = rest.join(":");
  const page = {
    home: pageHome, browse: pageBrowse, radio: pageRadio, recent: pageRecent, artists: pageArtists, albums: pageAlbums,
    songs: pageSongs, loved: pageLoved, album: pageAlbum, artist: pageArtist, pl: pagePlaylist, rpl: pageRemotePlaylist, search: pageSearch, station: pageStation,
  }[name] || EXTRA_PAGES[name] || pageHome;
  if (ONLINE_ROUTES.has(name)) { route = "home"; history.replaceState({ r: "home", depth: 0 }, "", "#home"); return render(); }
  view = { items: [] };
  try {
    const html = await page(arg, token);
    if (token !== renderToken || html == null) return;
    const refocus = document.activeElement?.id === "findInput";
    content.innerHTML = `<div class="page ${skeletonShown ? "enter-fade" : "enter-" + navDir}">${html}</div>`;
    skeletonShown = false;
    if (pendingScroll != null) { content.scrollTop = pendingScroll; pendingScroll = null; }
    document.dispatchEvent(new CustomEvent("pagerendered"));
    if (refocus) { const f = $("#findInput"); if (f) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); } }
  } catch (e) {
    console.error(e);
    if (token !== renderToken) return;
    content.innerHTML = `<div class="page">${emptyState("radio", "Connexion impossible", "Le catalogue gratuit ne répond pas. Vérifie ta connexion internet ; ta bibliothèque reste disponible hors ligne.", `<button class="pill" data-go="songs">Ouvrir ma bibliothèque</button>`)}</div>`;
  }
  for (const r of $$(".row[data-id]")) markRow(r);
}
let skeletonShown = false;
const loading = (title) => { skeletonShown = true; content.innerHTML = `<div class="page enter-${navDir}"><h1 class="h1">${esc(title)}</h1><div class="grid">${Array.from({ length: 12 }, () => `<div class="card"><div class="card-art skeleton"></div><div class="card-title skeleton" style="height:12px;width:70%;border-radius:4px;margin-top:10px"></div></div>`).join("")}</div></div>`; };

function emptyState(icon, title, text, extra = "") {
  return `<div class="empty">${ico(icon, "big")}<b>${esc(title)}</b><p>${text}</p>${extra}</div>`;
}
function sectionHead(title, link) {
  return `<div class="h2-row"><h2 class="h2"${link ? ` data-go="${esc(link)}"` : ""}>${esc(title)}${link ? ico("chev", "chev") : ""}</h2>${link ? `<a class="see-all" data-go="${esc(link)}">Tout afficher</a>` : ""}</div>`;
}

/* Cartes */
function albumCard(a) {
  return `<div class="card" data-open="album:${esc(a.key)}" data-ctx="album" data-key="${esc(a.key)}">
    <div class="card-art">${artHtml(a.cover)}<div class="card-btns"><button class="round" data-playalbum="${esc(a.key)}" title="Lire">${ico("play")}</button><button class="round" data-ctxbtn title="Plus">${ico("more")}</button></div></div>
    <div class="card-title">${esc(a.name)}</div><div class="card-sub">${esc(a.artist)}</div></div>`;
}
function artistCard(a) {
  return `<div class="card artist" data-open="artist:${esc(a.key)}"><div class="card-art">${artHtml(a.cover)}</div><div class="card-title">${esc(a.name)}</div><div class="card-sub">${a.tracks.length} morceau${a.tracks.length > 1 ? "x" : ""}</div></div>`;
}
function trackCard(t, i, listName) {
  return `<div class="card" data-playidx="${i}" data-list="${listName}" data-ctx="track" data-id="${esc(t.id)}">
    <div class="card-art">${artHtml(t)}<div class="card-btns"><button class="round" data-playidx="${i}" data-list="${listName}" title="Lire">${ico("play")}</button><button class="round" data-ctxbtn title="Plus">${ico("more")}</button></div></div>
    <div class="card-title">${esc(t.title)}</div><div class="card-sub">${esc(t.artist)}</div></div>`;
}
function remotePlCard(p) {
  const art = p.artwork?.["480x480"] || p.artwork?.["150x150"];
  return `<div class="card" data-open="rpl:${esc(p.id)}"><div class="card-art">${art ? `<img src="${esc(art)}" loading="lazy" alt="" data-m="${esc((p.artwork?.mirrors || []).join("|"))}" onerror="artFail(this)">` : `<div class="art-ph"><svg><use href="#i-list"/></svg></div>`}
    <div class="card-btns"><button class="round" data-playrpl="${esc(p.id)}" title="Lire">${ico("play")}</button><span></span></div></div>
    <div class="card-title">${esc(p.playlist_name)}</div><div class="card-sub">${esc(p.user?.name || "")}</div></div>`;
}

/* Listes de morceaux. Les listes nommées servent aux boutons de lecture. */
const lists = {};
function songTable(items, opts = {}) {
  const name = opts.name || "main";
  lists[name] = items;
  if (name === "main") view.items = items;
  if (!items.length) return "";
  if (opts.album) {
    return `<div class="tracks album">${items.map((t, i) => `
      <div class="row" data-id="${esc(t.id)}" data-i="${i}" data-list="${name}">
        <div class="idx"><span class="n" data-n="${t.track || i + 1}">${t.track || i + 1}</span><span class="ov">${ico("play")}</span></div>
        <div class="cell title-cell">${esc(t.title)}${opts.showArtist && t.artist !== opts.showArtist ? ` <span class="muted">— ${esc(t.artist)}</span>` : ""}</div>
        <div class="dur">${fmt(t.duration)}</div>
        <div class="acts">${actBtns(t)}</div>
      </div>`).join("")}</div>`;
  }
  return `<div class="tracks songs">
    <div class="row head"><div></div><div>Titre</div><div>Artiste</div><div>${opts.genreCol ? "Genre" : "Album"}</div><div class="dur">Durée</div><div></div></div>
    ${items.map((t, i) => `
      <div class="row" data-id="${esc(t.id)}" data-i="${i}" data-list="${name}">
        <div class="t-art">${artHtml(t)}<span class="ov">${ico("play")}</span></div>
        <div class="cell title-cell"><span class="t-main">${esc(t.title)}</span><span class="t-sub">${esc(t.artist)}</span></div>
        <div class="cell muted"><a data-artist="${esc(t.artist)}">${esc(t.artist)}</a></div>
        <div class="cell muted">${esc(opts.genreCol ? t.genre || "" : t.album || (t.remote ? t.genre || "" : ""))}</div>
        <div class="dur">${fmt(t.duration)}</div>
        <div class="acts">${actBtns(t)}</div>
      </div>`).join("")}</div>`;
}
function actBtns(t) {
  const l = lib.get(t.id);
  const love = l ? `<button class="${l.loved ? "keep" : ""}" data-act="love" title="Favori">${ico(l.loved ? "heart-f" : "heart")}</button>` : "";
  if (t.itunes) return `${findLocalMatch(t) ? `<span class="badge full">EN ENTIER</span>` : `<span class="badge">EXTRAIT</span>`}<button data-ctxbtn title="Plus">${ico("more")}</button>`;
  const dl = t.remote || t.source === "audius" ? dlButton(t.id) : "";
  return `${love}${dl}<button data-ctxbtn title="Plus">${ico("more")}</button>`;
}

/* -------- Accueil -------- */
async function pageHome() {
  const libAl = albums().sort((a, b) => b.added - a.added).slice(0, 12);
  const again = libTracks().filter((t) => t.lastPlayed).sort((a, b) => b.lastPlayed - a.lastPlayed).slice(0, 12);
  const all = libTracks().sort((a, b) => (b.added || 0) - (a.added || 0));
  lists.again = again;
  let h = `<h1 class="h1">Accueil</h1>`;
  if (!lib.size) return h + emptyState("note", "Ta musique", "Importe tes propres fichiers : ils restent sur ton appareil, sans pub.", `<button class="pill" data-act="import">${ico("import")} Importer</button>`);
  if (again.length) h += sectionHead("Écouter à nouveau") + `<div class="shelf shelf-6">${again.map((t, i) => trackCard(t, i, "again")).join("")}</div>`;
  if (libAl.length) h += sectionHead("Ajouts récents", "recent") + `<div class="shelf shelf-6">${libAl.map(albumCard).join("")}</div>`;
  h += sectionHead("Morceaux", "songs") + songTable(all.slice(0, 20), { name: "main" });
  return h;
}

/* -------- Nouveautés (catalogue) -------- */
let browseGenre = "";
async function pageBrowse(_, token) {
  loading("Nouveautés");
  const items = await trending(browseGenre, 60);
  if (token !== renderToken) return null;
  return `<div style="display:flex;justify-content:space-between;align-items:center"><h1 class="h1">Nouveautés</h1>
      <div style="display:flex;gap:8px;margin-bottom:22px"><button class="pill" data-act="playall">${ico("play")} Lire</button><button class="pill ghost" data-act="shuffleall">${ico("shuffle")} Aléatoire</button><button class="pill ghost" data-act="dlall">${ico("down")} Tout télécharger</button></div></div>
    <div class="chips">${GENRES.map(([g, l]) => `<button class="chip ${g === browseGenre ? "on" : ""}" data-genre="${esc(g)}">${esc(l)}</button>`).join("")}</div>
    ${items.length ? songTable(items, { genreCol: true }) : emptyState("note", "Rien ici pour l'instant", "Essaie un autre genre.")}`;
}

/* -------- Radio : des stations par genre -------- */
function pageRadio() {
  const st = GENRES.filter(([g]) => g);
  return `<h1 class="h1">Radio</h1><p class="sub" style="margin:-12px 0 22px">Des stations sans fin, sans pub. Choisis une ambiance.</p>
    <div class="grid">${st.map(([g, l], i) => { const [a, b] = STATION_COLORS[i % STATION_COLORS.length]; return `
      <div class="card" data-station="${esc(g)}"><div class="card-art" style="background:linear-gradient(140deg,${a},${b});display:flex;flex-direction:column;justify-content:space-between;padding:16px;color:#fff">
        <div style="font-size:11px;font-weight:700;letter-spacing:.06em;opacity:.8;display:flex;gap:5px;align-items:center">${ico("radio")} RADIO</div>
        <div style="font-size:24px;font-weight:800;letter-spacing:-.02em;line-height:1.05">${esc(l)}</div>
        <div class="card-btns" style="left:auto;right:12px"><button class="round" data-station="${esc(g)}">${ico("play")}</button></div></div>
        <div class="card-title">Station ${esc(l)}</div><div class="card-sub">En continu</div></div>`; }).join("")}</div>`;
}
function warmStation(g) { trending(g, 50, "week").catch(() => {}); trending(g, 50, "month").catch(() => {}); }
async function startStation(g) {
  const slow = setTimeout(() => toast("Lancement de la station…", "radio"), 350);
  const week = trending(g, 50, "week"), month = trending(g, 50, "month").catch(() => []);
  try {
    let first = await week.catch(() => []);
    if (!first.length) first = await month;
    clearTimeout(slow);
    if (!first.length) { toast("Station vide pour le moment"); return; }
    playList(shuffleArr(first.slice()), 0, { label: "Station " + ((GENRES.find(([x]) => x === g) || [])[1] || g) });
    const station = P.queue;
    month.then((more) => {
      if (P.queue !== station) return; // on a lancé autre chose entre-temps
      const seen = new Set(P.queue.map((t) => t.id));
      const add = shuffleArr(more.filter((t) => !seen.has(t.id)));
      if (add.length) { P.queue.push(...add); renderQueue(); saveSession(); }
    });
  } catch { clearTimeout(slow); toast("Impossible de lancer la station"); }
}
function pageStation() { return pageRadio(); }

/* -------- Pages pour téléphone -------- */
const mobileFind = () => `<label class="search big-search mobile-only">${ico("search")}<input id="findInput" type="search" placeholder="Artistes, titres, albums…" autocomplete="off" value="${esc($("#search").value)}"></label>`;
EXTRA_PAGES.library = function () {
  const n = lib.size;
  const row = (r, icon, label) => `<a class="lib-row" data-go="${r}">${ico(icon)}<span>${label}</span>${ico("chev", "chev")}</a>`;
  const pls = [...playlists.values()].sort((a, b) => a.created - b.created);
  const recent = albums().sort((a, b) => b.added - a.added).slice(0, 8);
  return `<h1 class="h1">Bibliothèque</h1>
    <div class="lib-list">${row("pls", "list", "Playlists")}${row("artists", "mic", "Artistes")}${row("albums", "album", "Albums")}${row("songs", "note", "Morceaux")}${row("loved", "heart", "Favoris")}</div>
    <div style="display:flex;gap:8px;margin:18px 0 4px"><button class="pill" data-act="import">${ico("import")} Importer</button><button class="pill ghost" data-act="newpl">${ico("plus")} Nouvelle playlist</button></div>
    <p class="sub">${n} morceau${n > 1 ? "x" : ""} sur cet appareil</p>
    ${recent.length ? sectionHead("Ajouts récents", "recent") + `<div class="grid">${recent.map(albumCard).join("")}</div>` : ""}
    <p class="sub app-version">Musique · version ${APP_VERSION}</p>`;
};
EXTRA_PAGES.pls = function () {
  const pls = [...playlists.values()].sort((a, b) => a.created - b.created);
  return `<h1 class="h1">Playlists</h1><button class="pill ghost" data-act="newpl" style="margin-bottom:16px">${ico("plus")} Nouvelle playlist</button>
    ${pls.length ? `<div class="lib-list">${pls.map((p) => `<a class="lib-row" data-go="pl:${esc(p.id)}">${ico("list")}<span>${esc(p.name)}</span>${ico("chev", "chev")}</a>`).join("")}</div>` : emptyState("list", "Aucune playlist", "Crée ta première playlist.")}`;
};
EXTRA_PAGES.find = function () {
  setTimeout(() => $("#findInput")?.focus(), 50);
  return `<h1 class="h1">Rechercher</h1>
    <label class="search big-search">${ico("search")}<input id="findInput" type="search" placeholder="Artistes, titres, albums…" autocomplete="off" value="${esc($("#search").value)}"></label>
`;
};
content.addEventListener("input", (e) => {
  if (e.target.id !== "findInput") return;
  clearTimeout(sTimer);
  const q = e.target.value;
  $("#search").value = q;
  sTimer = setTimeout(() => { if (q.trim()) { searchTab = null; go("search:" + q, true); } }, 500);
});
content.addEventListener("keydown", (e) => { if (e.target.id === "findInput" && e.key === "Enter") { clearTimeout(sTimer); searchTab = null; go("search:" + e.target.value); } });

/* -------- Bibliothèque -------- */
const libEmpty = () => emptyState("note", "Ta bibliothèque est vide", "Importe tes fichiers audio (glisser-déposer marche aussi).",
  `<div style="display:flex;gap:8px"><button class="pill" data-act="import">${ico("import")} Importer des fichiers</button></div>`);
function pageRecent() {
  const al = albums().sort((a, b) => b.added - a.added);
  return `<h1 class="h1">Ajouts récents</h1>${al.length ? `<div class="grid">${al.map(albumCard).join("")}</div>` : libEmpty()}`;
}
/* -------- Bibliothèque : trier et chercher, comme dans Apple Music -------- */
const LIB_SORTS = {
  songs: [["title", "Titre"], ["artist", "Artiste"], ["added", "Ajout récent"], ["plays", "Plus écoutés"]],
  loved: [["loved", "Ajout aux favoris"], ["title", "Titre"], ["artist", "Artiste"]],
  albums: [["title", "Titre"], ["artist", "Artiste"], ["added", "Ajout récent"], ["year", "Année"]],
  artists: [["title", "Nom"], ["count", "Nombre de morceaux"]],
};
const libSort = (kind) => { const v = S.get("sort." + kind, LIB_SORTS[kind][0][0]); return LIB_SORTS[kind].some(([k]) => k === v) ? v : LIB_SORTS[kind][0][0]; };
function sortTracks(items, how) {
  const by = {
    title: (a, b) => collator.compare(a.title, b.title),
    artist: (a, b) => collator.compare(a.artist || "", b.artist || "") || collator.compare(a.title, b.title),
    added: (a, b) => (b.added || 0) - (a.added || 0),
    plays: (a, b) => (b.playCount || 0) - (a.playCount || 0) || (b.lastPlayed || 0) - (a.lastPlayed || 0),
    loved: (a, b) => (b.lovedAt || 0) - (a.lovedAt || 0),
  }[how] || ((a, b) => collator.compare(a.title, b.title));
  return items.sort(by);
}
function libTools(kind, n) {
  if (!n) return "";
  const label = LIB_SORTS[kind].find(([k]) => k === libSort(kind))[1];
  return `<div class="lib-tools"><label class="search lib-find">${ico("search")}<input type="search" data-libfind placeholder="Rechercher" autocomplete="off"></label>
    <button class="sort-btn" data-libsort="${kind}"><span>Trier : <b>${esc(label)}</b></span>${ico("chev", "chev-d")}</button></div>`;
}
function pageAlbums() {
  const how = libSort("albums");
  const al = albums().sort({
    title: (a, b) => collator.compare(a.name, b.name),
    artist: (a, b) => collator.compare(a.artist, b.artist) || collator.compare(a.name, b.name),
    added: (a, b) => b.added - a.added,
    year: (a, b) => (+b.year || 0) - (+a.year || 0),
  }[how]);
  return `<h1 class="h1">Albums</h1>${al.length ? libTools("albums", al.length) + `<div class="grid">${al.map(albumCard).join("")}</div>` : libEmpty()}`;
}
function pageArtists() {
  const ar = artists();
  if (libSort("artists") === "count") ar.sort((a, b) => b.tracks.length - a.tracks.length);
  return `<h1 class="h1">Artistes</h1>${ar.length ? libTools("artists", ar.length) + `<div class="grid">${ar.map(artistCard).join("")}</div>` : libEmpty()}`;
}
function libHeaderBtns() {
  return `<div style="display:flex;gap:8px"><button class="pill" data-act="playall">${ico("play")} Lire</button><button class="pill ghost" data-act="shuffleall">${ico("shuffle")} Aléatoire</button></div>`;
}
function pageSongs() {
  const items = sortTracks(libTracks(), libSort("songs"));
  const total = items.reduce((s, t) => s + (t.duration || 0), 0);
  return `<div style="display:flex;justify-content:space-between;align-items:center"><h1 class="h1">Morceaux</h1>${items.length ? libHeaderBtns() : ""}</div>
    ${items.length ? `<div class="stat-row">${items.length} morceau${items.length > 1 ? "x" : ""} · ${Math.round(total / 60)} minutes</div>` + libTools("songs", items.length) + songTable(items) : libEmpty()}`;
}
function pageLoved() {
  const items = sortTracks(libTracks().filter((t) => t.loved), libSort("loved"));
  return `<div style="display:flex;justify-content:space-between;align-items:center"><h1 class="h1">Favoris</h1>${items.length ? libHeaderBtns() : ""}</div>
    ${items.length ? libTools("loved", items.length) + songTable(items) : emptyState("heart", "Aucun favori", "Clique sur le cœur à côté d'un morceau de ta bibliothèque pour le retrouver ici.")}`;
}
function pageAlbum(key) {
  const a = albums().find((x) => x.key === key);
  if (!a) return emptyState("album", "Album introuvable", "Il a peut-être été supprimé.");
  const total = a.tracks.reduce((s, t) => s + (t.duration || 0), 0);
  const html = `<div class="album-head"><div class="album-cover">${artHtml(a.cover, true)}</div>
    <div class="album-info"><h1 class="t">${esc(a.name)}</h1><div class="a"><a data-artist-lib="${esc(a.artist.toLowerCase())}">${esc(a.artist)}</a></div>
      <div class="m">${[a.genre, a.year].filter(Boolean).map(esc).join(" · ")}</div>
      <div class="actions"><button class="pill" data-act="playall">${ico("play")} Lire</button><button class="pill ghost" data-act="shuffleall">${ico("shuffle")} Aléatoire</button>
      <button class="icon-btn" data-ctx="album" data-key="${esc(a.key)}" data-ctxbtn title="Plus">${ico("more")}</button></div></div></div>
    ${songTable(a.tracks, { album: true, showArtist: a.artist })}
    <div class="album-foot">${a.tracks.length} morceau${a.tracks.length > 1 ? "x" : ""}, ${Math.round(total / 60)} minutes</div>`;
  return html;
}
function pageArtist(key) {
  const a = artists().find((x) => x.key === key);
  if (!a) return emptyState("mic", "Artiste introuvable", "");
  const al = albums().filter((x) => x.artist.toLowerCase() === key);
  return `<div class="album-head"><div class="album-cover round-c" style="width:200px;height:200px">${artHtml(a.cover, true)}</div>
    <div class="album-info"><h1 class="t" style="font-size:40px">${esc(a.name)}</h1><div class="actions"><button class="pill" data-act="playall">${ico("play")} Lire</button><button class="pill ghost" data-act="shuffleall">${ico("shuffle")} Aléatoire</button></div></div></div>
    ${al.length ? sectionHead("Albums") + `<div class="grid">${al.map(albumCard).join("")}</div>` : ""}
    ${sectionHead("Morceaux")}${songTable(a.tracks.sort((x, y) => collator.compare(x.title, y.title)))}
    ${featHtml(key)}`;
}
// « Apparaît sur » : les sons d'autres artistes où il est invité (comme dans Apple Music)
function featHtml(key) {
  const k = key.toLowerCase();
  const feat = libTracks().filter((t) => (t.albumArtist || t.artist || "").toLowerCase() !== k
    && String(t.artist || "").toLowerCase().split(/\s*(?:,|&|\bx\b|\bfeat\.?|\bft\.?)\s*/).includes(k));
  return feat.length ? sectionHead("Apparaît sur") + songTable(feat.sort((x, y) => collator.compare(x.title, y.title)), { name: "feat" }) : "";
}

/* -------- Playlists perso -------- */
function plTracks(p) { return p.trackIds.map((id) => lib.get(id)).filter(Boolean); }
function pagePlaylist(id) {
  const p = playlists.get(id);
  if (!p) return emptyState("list", "Playlist introuvable", "");
  const items = plTracks(p);
  const total = items.reduce((s, t) => s + (t.duration || 0), 0);
  const covers = items.filter((t) => coverOf(t)).slice(0, 4);
  const mosaic = covers.length >= 4 ? `<div style="display:grid;grid-template-columns:1fr 1fr;width:100%;height:100%">${covers.map((t) => `<img src="${esc(coverOf(t))}" style="width:100%;height:100%;object-fit:cover">`).join("")}</div>` : covers.length ? artHtml(covers[0], true) : `<div class="art-ph" style="background:linear-gradient(140deg,#fa2d48,#5e5ce6)"><svg><use href="#i-list"/></svg></div>`;
  return `<div class="album-head"><div class="album-cover">${mosaic}</div>
    <div class="album-info"><h1 class="t">${esc(p.name)}</h1><div class="a" style="color:var(--text-2);font-size:16px">Playlist · ${items.length} morceau${items.length > 1 ? "x" : ""}, ${Math.round(total / 60)} min</div>
      <div class="actions"><button class="pill" data-act="playall" ${items.length ? "" : "disabled"}>${ico("play")} Lire</button><button class="pill ghost" data-act="shuffleall">${ico("shuffle")} Aléatoire</button>
      <button class="icon-btn" data-plmenu="${esc(p.id)}" title="Plus">${ico("more")}</button></div></div></div>
    ${items.length ? songTable(items, { pl: p.id }) : emptyState("list", "Playlist vide", "Ajoute des morceaux avec le menu « … » d'un titre, puis « Ajouter à une playlist ».")}`;
}
async function pageRemotePlaylist(id, token) {
  loading("Playlist");
  const [info, tracks] = await Promise.all([api(`/playlists/${encodeURIComponent(id)}`).then((d) => (Array.isArray(d) ? d[0] : d)), api(`/playlists/${encodeURIComponent(id)}/tracks`)]);
  if (token !== renderToken) return null;
  const items = tracks.filter(usable).map(fromAudius);
  const art = info?.artwork?.["1000x1000"] || info?.artwork?.["480x480"];
  const total = items.reduce((s, t) => s + (t.duration || 0), 0);
  return `<div class="album-head"><div class="album-cover">${art ? `<img src="${esc(art)}" alt="">` : `<div class="art-ph"><svg><use href="#i-list"/></svg></div>`}</div>
    <div class="album-info"><h1 class="t">${esc(info?.playlist_name || "Playlist")}</h1><div class="a">${esc(info?.user?.name || "")}</div>
    <div class="m">${items.length} morceaux · ${Math.round(total / 60)} min</div>
    <div class="actions"><button class="pill" data-act="playall">${ico("play")} Lire</button><button class="pill ghost" data-act="shuffleall">${ico("shuffle")} Aléatoire</button><button class="pill ghost" data-act="dlall">${ico("down")} Tout télécharger</button></div></div></div>
    ${songTable(items, { genreCol: true })}`;
}

/* -------- Recherche -------- */
let searchTab = null;
async function pageSearch(q, token) {
  q = q.trim();
  if (!q) return emptyState("search", "Rechercher", "Tape un titre, un artiste ou un album.");
  const n = q.toLowerCase();
  const local = libTracks().filter((t) => [t.title, t.artist, t.album, t.albumArtist].some((v) => v && v.toLowerCase().includes(n)));
  const tab = "lib";
  const seg = "", _seg = `<div class="seg"><button class="${tab === "off" ? "on" : ""}" data-stab="off">Tout (extraits)</button><button class="${tab === "cat" ? "on" : ""}" data-stab="cat">Gratuit en entier</button><button class="${tab === "lib" ? "on" : ""}" data-stab="lib">Bibliothèque${local.length ? ` (${local.length})` : ""}</button></div>`;
  if (tab === "off") return officialSearch(q, seg, token);
  if (tab === "lib") {
    const al = albums().filter((a) => a.name.toLowerCase().includes(n) || a.artist.toLowerCase().includes(n));
    return `${mobileFind()}<h1 class="h1">Résultats pour « ${esc(q)} »</h1>${seg}
      ${al.length ? sectionHead("Albums") + `<div class="shelf shelf-6">${al.slice(0, 12).map(albumCard).join("")}</div>` : ""}
      ${local.length ? sectionHead("Morceaux") + songTable(local) : emptyState("search", "Aucun résultat", "Rien de tel dans ta bibliothèque.")}`;
  }
  content.innerHTML = `<div class="page">${mobileFind()}<h1 class="h1">Résultats pour « ${esc(q)} »</h1>${seg}<div class="sub">Recherche…</div></div>`;
  const items = await catalogSearch(q);
  if (token !== renderToken) return null;
  return `${mobileFind()}<h1 class="h1">Résultats pour « ${esc(q)} »</h1>${seg}
    ${items.length ? `<div style="display:flex;gap:8px;margin:-8px 0 14px"><button class="pill" data-act="playall">${ico("play")} Lire tout</button><button class="pill ghost" data-act="dlall">${ico("down")} Tout télécharger</button></div>` + songTable(items, { genreCol: true })
      : emptyState("search", "Aucun résultat", "Le catalogue gratuit contient surtout des artistes indépendants : les gros titres des majors n'y sont pas. Essaie un autre mot.")}`;
}

/* -------- Barre latérale : playlists -------- */
function renderSidebar() {
  const pls = [...playlists.values()].sort((a, b) => a.created - b.created);
  $("#playlistNav").innerHTML = pls.map((p) => {
    const c = plTracks(p).find((t) => coverOf(t));
    return `<a data-route="pl:${esc(p.id)}" data-plid="${esc(p.id)}"><span class="pl-ico">${c ? `<img src="${esc(coverOf(c))}" alt="">` : ico("list")}</span>${esc(p.name)}</a>`;
  }).join("") || `<div class="sub" style="padding:2px 10px 8px;font-size:12px">Aucune playlist</div>`;
  setActiveNav();
}
function refreshSidebarCounts() { renderSidebar(); }

/* ======================== Menus, fenêtres, toasts ======================== */
const menu = $("#menu");
let menuOpenedAt = 0;
const MENU_TONE = {
  "next-up": "#7d5cff", "last-up": "#ff9500", queue: "#7d5cff", "add-lib": "#fa2d48", "add-pl": "#0a84ff", list: "#0a84ff",
  plus: "#34c759", down: "#34c759", import: "#30b0c7", share: "#0a84ff", lyrics: "#ff375f", album: "#ff9500",
  mic: "#af52de", search: "#5e5ce6", heart: "#ff2d55", "heart-f": "#ff2d55", play: "#fa2d48", shuffle: "#ff9500",
  trash: "#ff3b30", close: "#ff3b30",
};
// couleurs assez claires pour se voir sur le verre sombre comme sur le clair
Object.assign(MENU_TONE, { search: "#6e6cff", mic: "#bf5af2", "next-up": "#8a6dff", import: "#2fb5d0" });
function openMenu(x, y, entries, head) {
  const top = head ? `<div class="menu-head">${artHtml(head)}<div><b>${esc(head.title)}</b><span>${esc(head.artist || "")}</span></div></div>` : "";
  const fns = [];
  // chaque option a sa petite pastille de couleur, comme dans les Réglages de l'iPhone
  // sobre comme sur Apple Music : le texte à gauche, une icône monochrome à droite
  const chip = (e) => !e.icon ? "" : `<span class="mi-ico">${ico(e.icon)}</span>`;
  const btn = (e) => { fns.push(e.fn); return `<button class="mi${e.danger ? " danger" : ""}" data-mi="${fns.length - 1}"><span class="mi-t">${esc(e.text)}</span>${e.checked ? ico("check", "mi-check") : ""}${chip(e)}</button>`; };
  const qbtn = (e) => { fns.push(e.fn); return `<button class="mq${e.on ? " on" : ""}" data-mi="${fns.length - 1}"><span class="mq-ico">${ico(e.icon)}</span><span>${esc(e.text)}</span></button>`; };
  // les options sont rangées par blocs arrondis (un bloc entre deux séparateurs)
  let html = "", grp = [], quick = "";
  const flush = () => { if (grp.length) html += `<div class="menu-group">${grp.join("")}</div>`; grp = []; };
  for (const e of entries) {
    if (e === "-") flush();
    else if (e.quick) quick = `<div class="menu-quick">${e.quick.map(qbtn).join("")}</div>`;
    else if (e.label) grp.push(`<div class="menu-label">${esc(e.label)}</div>`);
    else grp.push(btn(e));
  }
  flush();
  menu.innerHTML = (top || quick ? `<div class="menu-top">${top}${quick}</div>` : "") + html + `<button class="menu-cancel">Annuler</button>`;
  menu.scrollTop = 0;
  menu.onclick = (ev) => { const b = ev.target.closest("[data-mi]"); if (!b) return; closeMenu(); fns[+b.dataset.mi](); };
  $(".menu-cancel", menu).addEventListener("click", closeMenu);
  menu.classList.add("open");
  menuOpenedAt = performance.now();
  document.body.classList.add("menu-open");
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.min(x, innerWidth - r.width - 8) + "px";
  menu.style.top = Math.min(y, innerHeight - r.height - 8) + "px";
}
function closeMenu() { if (!menu.classList.contains("open")) return; menu.classList.remove("open"); document.body.classList.remove("menu-open"); }
/* Menu d'un morceau, comme dans Apple Music :
   en haut Lire ensuite / Lire en dernier / Favori, puis bibliothèque, playlist, téléchargement, partage… */
function trackMenu(t, x, y, ctx = {}) {
  const l = lib.get(t.id);
  const e = [
    { quick: [
      { text: "Lire ensuite", icon: "next-up", fn: () => playNext(t) },
      { text: "Lire en dernier", icon: "last-up", fn: () => addToQueue(t) },
      { text: "Favori", icon: l?.loved ? "heart-f" : "heart", on: !!l?.loved, fn: () => toggleLove(t) },
    ] },
  ];
  if (!l) e.push({ text: "Ajouter à la bibliothèque", icon: "add-lib", fn: () => addToLibrary(t) });
  e.push({ text: "Ajouter à une playlist…", icon: "add-pl", fn: () => choosePlaylist([t]) });
  if (t.remote && !t.itunes && !l?.blob) e.push({ text: "Télécharger", icon: "down", fn: () => downloadItem(t) });
  e.push({ text: "Partager le morceau…", icon: "share", fn: () => shareTrack(t) });
  e.push("-");
  if (t.itunes && !l?.blob) {
    e.push({ text: "Chercher une version gratuite en entier", icon: "search", fn: () => searchFor(`${t.artist} ${t.title}`, "cat") });
    if (t.collectionId) e.push({ text: "Aller à l'album", icon: "album", fn: () => go("ialbum:" + t.collectionId) });
    if (t.artistId) e.push({ text: "Aller à l'artiste", icon: "mic", fn: () => go("iartist:" + t.artistId) });
  }
  e.push({ text: "Afficher les paroles", icon: "lyrics", fn: () => showLyricsFor(t) });
  if (!t.itunes || findLocalMatch(t)) e.push({ text: "Enregistrer le fichier", icon: "import", fn: () => saveToDisk(t) });
  if (l && !l.itunes && (l.album || l.albumArtist || l.artist)) {
    e.push("-");
    e.push({ text: "Aller à l'album", icon: "album", fn: () => go("album:" + albumKey(l)) });
    e.push({ text: "Aller à l'artiste", icon: "mic", fn: () => go("artist:" + (l.albumArtist || l.artist || "Artiste inconnu").toLowerCase()) });
  } else if (t.remote && !t.itunes) {
    e.push({ text: "Plus de cet artiste", icon: "mic", fn: () => searchFor(t.artist, "cat") });
  }
  if (ctx.pl) { e.push("-"); e.push({ text: "Retirer de la playlist", icon: "close", fn: () => removeFromPlaylist(ctx.pl, t.id) }); }
  if (l) { if (l.blob) { e.push({ text: "Chercher la pochette et les infos", icon: "search", fn: () => fixCover(l, true) }); e.push({ text: "Changer la pochette…", icon: "album", fn: () => pickCover(l) }); } e.push("-"); e.push({ text: "Supprimer de la bibliothèque", icon: "trash", danger: true, fn: () => deleteTracks([l]) }); }
  openMenu(x, y, e, t);
}
/* Ajouter un morceau du catalogue à la bibliothèque sans le télécharger (il est lu en ligne) */
function addToLibrary(t, quiet) {
  const old = lib.get(t.id); if (old) return old;
  const e = { ...t, stream: true, added: Date.now() };
  delete e.blob; delete e.lastPlayed;
  lib.set(e.id, e); DB.put("tracks", e).catch(console.error);
  swapQueueItem(e); refreshSidebarCounts();
  for (const r of $$(`.row[data-id="${CSS.escape(e.id)}"] .acts`)) r.innerHTML = actBtns(e);
  if (!quiet) toast("Ajouté à la bibliothèque", "check");
  return e;
}
/* Choisir la playlist (feuille qui monte du bas) */
function choosePlaylist(ts) {
  const pls = [...playlists.values()].sort((p, q) => (q.updated || q.created) - (p.updated || p.created));
  const ids = ts.map((t) => t.id);
  const m = openModal(`<div class="sheet pl-pick"><div class="pp-head"><h3>Ajouter à une playlist</h3><button class="pp-x" data-x>OK</button></div>
    <div class="pp-list"><button class="pp-row pp-new" data-new><span class="pp-art">${ico("plus")}</span><span class="pp-name">Nouvelle playlist…</span></button>
    ${pls.map((p) => { const c = plTracks(p).find((t) => coverOf(t)); const has = ids.every((id) => p.trackIds.includes(id));
      return `<button class="pp-row${has ? " has" : ""}" data-pl="${esc(p.id)}"><span class="pp-art">${c ? `<img src="${esc(coverOf(c))}" alt="" decoding="async">` : ico("list")}</span><span class="pp-name">${esc(p.name)}<small>${p.trackIds.length} morceau${p.trackIds.length > 1 ? "x" : ""}</small></span>${ico("check", "pp-ok")}</button>`; }).join("")}</div></div>`);
  const own = () => ts.map((t) => lib.get(t.id) || addToLibrary(t, true)).map((t) => t.id);
  m.onclick = async (ev) => {
    if (ev.target.closest("[data-x]")) return closeModal();
    if (ev.target.closest("[data-new]")) { closeModal(); setTimeout(() => newPlaylist(own()), 220); return; }
    const b = ev.target.closest("[data-pl]"); if (!b) return;
    const p = playlists.get(b.dataset.pl); if (!p) return;
    b.classList.add("has");
    setTimeout(closeModal, 260);
    p.updated = Date.now();
    addToPlaylist(p, own());
  };
}
async function shareTrack(t) {
  const url = t.trackViewUrl || (t.permalink ? "https://audius.co" + t.permalink : t.handle ? `https://audius.co/${t.handle}` : "");
  const data = { title: t.title, text: `${t.title} — ${t.artist}`, ...(url ? { url } : {}) };
  try {
    if (navigator.share) await navigator.share(data);
    else { await navigator.clipboard.writeText(url || data.text); toast("Lien copié", "check"); }
  } catch (_) {}
}
function albumMenu(key, x, y) {
  const a = albums().find((z) => z.key === key);
  if (!a) return;
  const pls = [...playlists.values()];
  openMenu(x, y, [
    { text: "Lire", icon: "play", fn: () => playList(a.tracks) },
    { text: "Lecture aléatoire", icon: "shuffle", fn: () => playList(a.tracks, 0, { shuffle: true }) },
    { text: "Lire ensuite", icon: "queue", fn: () => { a.tracks.slice().reverse().forEach((t) => P.cur ? P.queue.splice(P.pos + 1, 0, t) : 0); if (!P.cur) playList(a.tracks); renderQueue(); toast("L'album sera lu ensuite", "queue"); } },
    "-", { label: "Ajouter à une playlist" },
    { text: "Nouvelle playlist…", icon: "plus", fn: () => newPlaylist(a.tracks.map((t) => t.id), a.name) },
    ...pls.map((p) => ({ text: p.name, icon: "list", fn: () => addToPlaylist(p, a.tracks.map((t) => t.id)) })),
    "-", { text: "Supprimer l'album de la bibliothèque", icon: "close", danger: true, fn: () => deleteTracks(a.tracks) },
  ]);
}
function playlistMenu(id, x, y) {
  const p = playlists.get(id);
  if (!p) return;
  openMenu(x, y, [
    { text: "Lire", icon: "play", fn: () => playList(plTracks(p)) },
    { text: "Renommer…", icon: "list", fn: () => renamePlaylist(p) },
    "-", { text: "Supprimer la playlist", icon: "close", danger: true, fn: () => deletePlaylist(p) },
  ]);
}

let modalClosable = true;
let modalTok = 0;
function openModal(html, closable = true) {
  modalTok++;
  const m = $("#modal"); m.innerHTML = html; void m.offsetWidth; m.classList.add("open"); modalClosable = closable;
  return m;
}
function closeModal() {
  const m = $("#modal"), t = ++modalTok;
  m.classList.remove("open");
  setTimeout(() => { if (t === modalTok) m.innerHTML = ""; }, 300);
}
function ask({ title, value = "", ok = "OK", danger, text }) {
  return new Promise((res) => {
    const m = openModal(`<div class="sheet"><h3>${esc(title)}</h3>${text ? `<p class="sub" style="margin:-6px 0 4px;line-height:1.45">${esc(text)}</p>` : `<input type="text" value="${esc(value)}" maxlength="80">`}
      <div class="btns"><button class="pill ghost" data-x>Annuler</button><button class="pill" data-ok ${danger ? 'style="background:#ff3b30"' : ""}>${esc(ok)}</button></div></div>`);
    const inp = $("input", m);
    if (inp) { inp.focus(); inp.select(); }
    const done = (v) => { closeModal(); res(v); };
    $("[data-x]", m).onclick = () => done(null);
    $("[data-ok]", m).onclick = () => done(inp ? inp.value.trim() || null : true);
    if (inp) inp.onkeydown = (e) => { if (e.key === "Enter") done(inp.value.trim() || null); if (e.key === "Escape") done(null); };
  });
}
let toastTimer;
function toast(msg, icon) {
  const t = $("#toast");
  t.innerHTML = (icon ? ico(icon) : "") + `<span>${esc(msg)}</span>`;
  t.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
}

/* ======================== Actions bibliothèque ======================== */
async function toggleLove(t) {
  // n'importe quel morceau peut aller en favori : il entre dans la bibliothèque s'il n'y est pas
  t = lib.get(t.id) || addToLibrary(t, true);
  t.loved = !t.loved; t.lovedAt = Date.now();
  updateLove(); // le cœur change tout de suite, l'enregistrement suit
  for (const r of $$(`.row[data-id="${CSS.escape(t.id)}"] .acts`)) r.innerHTML = actBtns(t);
  toast(t.loved ? "Ajouté aux favoris" : "Retiré des favoris", t.loved ? "heart-f" : "heart");
  await DB.put("tracks", t);
  if (route === "loved") render();
}
async function deleteTracks(ts) {
  const ok = await ask({ title: ts.length > 1 ? `Supprimer ${ts.length} morceaux ?` : `Supprimer « ${ts[0].title} » ?`, text: "Ils seront retirés de ta bibliothèque et de tes playlists. Les fichiers d'origine sur ton ordinateur ne sont pas touchés.", ok: "Supprimer", danger: true });
  if (!ok) return;
  const ids = new Set(ts.map((t) => t.id));
  for (const t of ts) { t.gone = true; lib.delete(t.id); await DB.del("tracks", t.id); }
  for (const p of playlists.values()) if (p.trackIds.some((id) => ids.has(id))) { p.trackIds = p.trackIds.filter((id) => !ids.has(id)); await DB.put("playlists", p); }
  toast(ts.length > 1 ? `${ts.length} morceaux supprimés` : "Morceau supprimé", "check");
  renderSidebar(); render();
}
// Nettoyage demandé (v27) : ne garder que « Grand Palace » de SDM, une seule fois par appareil, après confirmation
async function keepOnlyGrandPalace() {
  if (S.get("cleanup28", false)) return;
  S.set("recentRemote", []);
  const all = [...lib.values()];
  const keep = all.filter((t) => t.source === "local" && [t.title, t.fileName].some((v) => /grand[\s._-]*palace/i.test(v || "")));
  if (!keep.length) return; // pas de Grand Palace ici : on ne touche à rien
  const drop = all.filter((t) => !keep.includes(t));
  if (!drop.length) { S.set("cleanup28", true); return; }
  const ok = await ask({ title: `Supprimer ${drop.length} morceau${drop.length > 1 ? "x" : ""} ?`, text: `Seul « ${keep[0].title} » de ${keep[0].artist || "SDM"} restera dans ta bibliothèque. Les fichiers d'origine ne sont pas touchés.`, ok: "Supprimer", danger: true });
  S.set("cleanup28", true);
  if (!ok) return;
  const ids = new Set(drop.map((t) => t.id));
  for (const t of drop) { t.gone = true; lib.delete(t.id); await DB.del("tracks", t.id); }
  for (const p of playlists.values()) if (p.trackIds.some((id) => ids.has(id))) { p.trackIds = p.trackIds.filter((id) => !ids.has(id)); await DB.put("playlists", p); }
  toast(`${drop.length} morceau${drop.length > 1 ? "x" : ""} supprimé${drop.length > 1 ? "s" : ""}`, "check");
  renderSidebar(); render();
}
async function newPlaylist(ids = [], suggested) {
  const name = await ask({ title: "Nouvelle playlist", value: suggested || `Playlist ${playlists.size + 1}`, ok: "Créer" });
  if (!name) return;
  const p = { id: uid(), name, trackIds: [...ids], created: Date.now() };
  playlists.set(p.id, p); await DB.put("playlists", p);
  renderSidebar();
  if (ids.length) toast(`Ajouté à « ${name} »`, "check"); else go("pl:" + p.id);
}
async function addToPlaylist(p, ids) {
  const fresh = ids.filter((id) => !p.trackIds.includes(id));
  p.trackIds.push(...fresh); await DB.put("playlists", p);
  toast(fresh.length ? `Ajouté à « ${p.name} »` : `Déjà dans « ${p.name} »`, "check");
  renderSidebar(); if (route === "pl:" + p.id) render();
}
async function removeFromPlaylist(id, tid) {
  const p = playlists.get(id); if (!p) return;
  const i = p.trackIds.indexOf(tid); if (i >= 0) p.trackIds.splice(i, 1);
  await DB.put("playlists", p); render(); renderSidebar();
}
async function renamePlaylist(p) {
  const name = await ask({ title: "Renommer la playlist", value: p.name, ok: "Renommer" });
  if (!name) return;
  p.name = name; await DB.put("playlists", p); renderSidebar(); if (route === "pl:" + p.id) render();
}
async function deletePlaylist(p) {
  const ok = await ask({ title: `Supprimer « ${p.name} » ?`, text: "Les morceaux restent dans ta bibliothèque.", ok: "Supprimer", danger: true });
  if (!ok) return;
  playlists.delete(p.id); await DB.del("playlists", p.id); renderSidebar();
  if (route === "pl:" + p.id) go("songs");
}
function searchFor(q, tab) { searchTab = tab || null; $("#search").value = q; go("search:" + q); }

/* ======================== Évènements ======================== */
function itemFromEl(el) {
  const row = el.closest("[data-list][data-i], [data-list][data-playidx]");
  if (row) { const l = lists[row.dataset.list]; const i = +(row.dataset.i ?? row.dataset.playidx); return { items: l, i, t: l?.[i] }; }
  const c = el.closest("[data-id]");
  if (c) { const t = lib.get(c.dataset.id); return { items: [t], i: 0, t }; }
  return {};
}
content.addEventListener("click", (e) => {
  const el = e.target;
  const g = el.closest("[data-go]"); if (g) return go(g.dataset.go);
  const act = el.closest("[data-act]");
  if (act) {
    e.stopPropagation();
    const a = act.dataset.act;
    if (a === "import") return $("#fileInput").click();
    if (a === "newpl") return newPlaylist();
    if (a === "playall") return playList(view.items, 0, { shuffle: false });
    if (a === "shuffleall") return playList(view.items, 0, { shuffle: true });
    if (a === "dlall") return downloadMany(view.items);
    const { t } = itemFromEl(act);
    if (!t) return;
    if (a === "dl") return downloadItem(t);
    if (a === "save") return saveToDisk(t);
    if (a === "love") { const l = lib.get(t.id); if (l) toggleLove(l); return; }
  }
  const cb = el.closest("[data-ctxbtn]");
  if (cb) {
    e.stopPropagation();
    const r = cb.getBoundingClientRect();
    const host = cb.closest("[data-ctx]");
    if (host?.dataset.ctx === "album") return albumMenu(host.dataset.key, r.left, r.bottom + 4);
    const { t } = itemFromEl(cb);
    if (t) trackMenu(t, r.left - 180, r.bottom + 4, { pl: route.startsWith("pl:") ? route.slice(3) : null });
    return;
  }
  const pm = el.closest("[data-plmenu]"); if (pm) { const r = pm.getBoundingClientRect(); return playlistMenu(pm.dataset.plmenu, r.left, r.bottom + 4); }
  const pa = el.closest("[data-playalbum]"); if (pa) { e.stopPropagation(); const a = albums().find((x) => x.key === pa.dataset.playalbum); if (a) playList(a.tracks); return; }
  const prp = el.closest("[data-playrpl]"); if (prp) { e.stopPropagation(); api(`/playlists/${encodeURIComponent(prp.dataset.playrpl)}/tracks`).then((d) => playList(d.filter(usable).map(fromAudius))).catch(() => toast("Lecture impossible")); return; }
  const st = el.closest("[data-station]"); if (st) { st.classList.add("starting"); setTimeout(() => st.classList.remove("starting"), 900); return startStation(st.dataset.station); }
  const gn = el.closest("[data-genre]"); if (gn) { browseGenre = gn.dataset.genre; return render(); }
  const sb = el.closest("[data-stab]"); if (sb) { searchTab = sb.dataset.stab; return render(); }
  const sc = el.closest("[data-searchcat]"); if (sc) return searchFor(sc.dataset.searchcat, "cat");
  const ar = el.closest("[data-artist]");
  if (ar) {
    e.stopPropagation();
    const name = ar.dataset.artist;
    const k = name.toLowerCase();
    if (artists().some((x) => x.key === k)) return go("artist:" + k);
    return searchFor(name, "cat");
  }
  const al = el.closest("[data-artist-lib]"); if (al) return go("artist:" + al.dataset.artistLib);
  const pi = el.closest("[data-playidx]");
  if (pi) { const l = lists[pi.dataset.list]; return playList(l, +pi.dataset.playidx); }
  const ov = el.closest(".ov");
  if (ov) { const row = ov.closest(".row"); return playList(lists[row.dataset.list], +row.dataset.i); }
  const op = el.closest("[data-open]"); if (op) return go(op.dataset.open);
  const row = el.closest(".row[data-i]");
  if (row && !el.closest("button, a, input")) {
    for (const r of $$(".row.sel")) r.classList.remove("sel");
    row.classList.add("sel"); selected = row;
    // déjà en cours : on reprend (et sur téléphone on ouvre le lecteur), sinon on lance
    if (P.cur && P.cur.id === row.dataset.id) { if (audio.paused) safePlay(); else if (matchMedia("(max-width: 760px)").matches) openNP(); return; }
    playList(lists[row.dataset.list], +row.dataset.i);
  }
});
content.addEventListener("contextmenu", (e) => {
  const host = e.target.closest("[data-ctx='album']");
  if (host) { e.preventDefault(); return albumMenu(host.dataset.key, e.clientX, e.clientY); }
  const { t } = itemFromEl(e.target);
  if (t) {
    e.preventDefault();
    const row = e.target.closest(".row"); if (row) { for (const r of $$(".row.sel")) r.classList.remove("sel"); row.classList.add("sel"); }
    trackMenu(t, e.clientX, e.clientY, { pl: route.startsWith("pl:") ? route.slice(3) : null });
  }
});
$("#tabbar").addEventListener("click", (e) => { const a = e.target.closest("a[data-route]"); if (a) go(a.dataset.route); });
$(".sidebar").addEventListener("click", (e) => { const a = e.target.closest("a[data-route]"); if (a) { $("#search").value = ""; go(a.dataset.route); } });
$(".sidebar").addEventListener("contextmenu", (e) => { const a = e.target.closest("[data-plid]"); if (a) { e.preventDefault(); playlistMenu(a.dataset.plid, e.clientX, e.clientY); } });
$("#newPlaylist").onclick = () => newPlaylist();
$("#importBtn").onclick = () => $("#fileInput").click();
$("#fileInput").onchange = (e) => { importFiles(e.target.files); e.target.value = ""; };

let sTimer;
$("#search").addEventListener("input", (e) => {
  clearTimeout(sTimer);
  const q = e.target.value;
  sTimer = setTimeout(() => { searchTab = null; if (q.trim()) go("search:" + q, !route.startsWith("search")); else go("home"); }, 320);
});
$("#search").addEventListener("keydown", (e) => { if (e.key === "Enter") { clearTimeout(sTimer); searchTab = null; go("search:" + e.target.value); } });

// Lecteur
$("#playBtn").onclick = togglePlay; $("#npPlay").onclick = togglePlay;
$("#nextBtn").onclick = () => next(false); $("#npNext").onclick = () => next(false);
$("#prevBtn").onclick = prev; $("#npPrev").onclick = prev;
$("#shuffleBtn").onclick = toggleShuffle; $("#repeatBtn").onclick = cycleRepeat;
$("#volume").oninput = (e) => setVolume(+e.target.value); $("#npVolume").oninput = (e) => setVolume(+e.target.value);
dragSeek($("#progress")); dragSeek($("#npProgress"));
$("#queueBtn").onclick = () => toggleSidePanel("queue");
$("#clearQueue").onclick = () => { P.queue = P.cur ? [P.cur] : []; P.pos = P.cur ? 0 : -1; renderQueue(); saveSession(); };
$("#queue").addEventListener("click", (e) => {
  const rm = e.target.closest("[data-qrm]");
  if (rm) { P.queue.splice(+rm.dataset.qrm, 1); renderQueue(); saveSession(); return; }
  const it = e.target.closest("[data-qi]");
  if (it && +it.dataset.qi >= 0) { P.pos = +it.dataset.qi; loadCurrent(true); }
});
let openNP = () => { if (!P.cur) return; closeMenu(); $("#np").classList.add("open"); document.body.classList.add("np-open"); $("#np").setAttribute("aria-hidden", "false"); };
const closeNP = () => { $("#np").classList.remove("open"); document.body.classList.remove("np-open"); $("#np").setAttribute("aria-hidden", "true"); };
$("#lcdArt").onclick = openNP; $("#npClose").onclick = closeNP;
$("#lcdMore").onclick = (e) => { if (P.cur) { const r = e.currentTarget.getBoundingClientRect(); trackMenu(P.cur, r.left - 100, r.bottom + 6); } };
$("#npLove").onclick = () => { if (P.cur) toggleLove(P.cur); };
$("#npMore").onclick = (e) => { if (P.cur) { const r = e.currentTarget.getBoundingClientRect(); trackMenu(P.cur, r.left - 200, r.top - 300); } };

audio.addEventListener("play", () => setPlayIcons());
audio.addEventListener("playing", () => { switching = false; setPlayIcons(); updatePosState(); });
audio.addEventListener("loadeddata", () => { switching = false; });
audio.addEventListener("pause", () => {
  // pause imposée par l'iPhone (appel, Siri, autre appli) : l'affichage suit, sans relancer tout seul
  if (!audio.ended && !switching) wantPlay = false;
  setPlayIcons(); savePos(); updatePosState();
});
audio.addEventListener("timeupdate", tick);
let lastPosSave = 0;
audio.addEventListener("timeupdate", () => { if (P.cur && Date.now() - lastPosSave > 3000) { lastPosSave = Date.now(); savePos(); } });
audio.addEventListener("seeked", () => { updatePosState(); savePos(); });
audio.addEventListener("ratechange", updatePosState);
audio.addEventListener("loadedmetadata", updatePosState);
audio.addEventListener("durationchange", tick);
audio.addEventListener("progress", tick);
audio.addEventListener("ended", () => next(true));
let errCount = 0;
let blobRetried = null;
audio.addEventListener("error", async () => {
  if (!P.cur || audio.src !== curSrc) return;
  const l = lib.get(P.cur.id);
  if (l?.blob && blobRetried !== l.id) {
    blobRetried = l.id;
    try {
      const b = await DB.file(l.id);
      if (b && await blobReadable(b)) { l.blob = audioBlob(b); DB.saved.set(l.blob, 1); if (reloadCurrent(savedPos() || 0)) { if (wantPlay) audio.play().catch(() => setPlayIcons()); return; } }
    } catch (_) {}
  }
  if (l?.blob && !(await blobReadable(l.blob))) {
    l.broken = true; wantPlay = false; setPlayIcons();
    toast(`Le fichier de « ${l.title} » est abîmé sur cet appareil : réimporte-le (Bibliothèque → Importer), il sera remplacé.`);
    return;
  }
  // 1re erreur sur ce morceau : souvent un lien expiré après une longue pause, on recharge au même endroit
  if (retried !== P.cur.id && navigator.onLine !== false) {
    retried = P.cur.id;
    if (reloadCurrent(savedPos() || 0)) { if (wantPlay) audio.play().catch(() => setPlayIcons()); return; }
  }
  if (navigator.onLine === false) { wantPlay = false; setPlayIcons(); toast("Pas de connexion : lecture en pause"); return; }
  toast(`Lecture impossible : « ${P.cur.title} »`);
  if (++errCount < 4 && P.queue.length > 1) setTimeout(() => next(true), 600);
});
audio.addEventListener("playing", () => { errCount = 0; retried = null; });
// réseau qui coupe puis revient (métro, wifi) : on reprend si on était en lecture
window.addEventListener("online", () => { if (wantPlay && audio.paused) safePlay(); });

/* -------- Arrière-plan / retour dans l'appli -------- */
function onHide() { savePos(); saveSession(); }
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return onHide();
  // retour au premier plan : l'affichage colle de nouveau à l'audio
  setPlayIcons(); tick(); updatePosState();
});
window.addEventListener("pagehide", onHide);
window.addEventListener("pageshow", (e) => { if (e.persisted) { setPlayIcons(); tick(); } });

/* -------- Écran verrouillé : barre de progression et commandes -------- */
function updatePosState() {
  const ms = navigator.mediaSession;
  if (!ms?.setPositionState) return;
  const d = audio.duration;
  try {
    if (d && isFinite(d)) ms.setPositionState({ duration: d, playbackRate: audio.playbackRate || 1, position: Math.min(d, Math.max(0, audio.currentTime)) });
  } catch (_) {}
}

if ("mediaSession" in navigator) {
  const ms = navigator.mediaSession;
  const h = (a, f) => { try { ms.setActionHandler(a, f); } catch (_) {} };
  h("play", () => safePlay());
  h("pause", () => safePause());
  h("stop", () => safePause());
  h("nexttrack", () => next(false));
  h("previoustrack", () => { if (audio.currentTime > 3) { audio.currentTime = 0; updatePosState(); } else prev(); });
  h("seekto", (d) => { if (d.fastSeek && audio.fastSeek) audio.fastSeek(d.seekTime); else audio.currentTime = d.seekTime; updatePosState(); });
}

document.addEventListener("keydown", (e) => {
  if (e.target.matches("input[type=text], input[type=search]")) return;
  if (e.key === " ") { e.preventDefault(); togglePlay(); }
  else if (e.key === "ArrowRight" && (e.ctrlKey || e.metaKey)) next(false);
  else if (e.key === "ArrowLeft" && (e.ctrlKey || e.metaKey)) prev();
  else if (e.key === "ArrowRight") audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + 10);
  else if (e.key === "ArrowLeft") audio.currentTime = Math.max(0, audio.currentTime - 10);
  else if (e.key === "ArrowUp" && e.altKey) setVolume(Math.min(1, audio.volume + 0.05));
  else if (e.key === "ArrowDown" && e.altKey) setVolume(Math.max(0, audio.volume - 0.05));
  else if (e.key === "Escape") { closeMenu(); if ($("#np").classList.contains("open")) closeNP(); else closeSidePanels(); if (modalClosable) closeModal(); }
  else if (e.key === "f" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $("#search").focus(); }
  else if (e.key === "Enter" && selected) playList(lists[selected.dataset.list], +selected.dataset.i);
});
document.addEventListener("click", (e) => { if (!menu.contains(e.target) && performance.now() - menuOpenedAt > 250) closeMenu(); });
document.addEventListener("scroll", closeMenu, true);
$("#modal").addEventListener("click", (e) => { if (e.target.id === "modal" && modalClosable) closeModal(); });
window.addEventListener("popstate", (e) => {
  const r = e.state?.r || decodeURIComponent(location.hash.slice(1)) || "home";
  const d = e.state?.depth || 0;
  navDir = d < navDepth || ROOTS.has(r.split(":")[0]) ? "back" : "fwd";
  navDepth = d; route = r; pendingScroll = e.state?.scroll || 0;
  closeMenu(); render();
});

// Glisser-déposer
let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
window.addEventListener("dragenter", (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; $("#drop").classList.add("on"); });
window.addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
window.addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; $("#drop").classList.remove("on"); } });
window.addEventListener("drop", async (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault(); dragDepth = 0; $("#drop").classList.remove("on");
  const files = [];
  const entries = [...e.dataTransfer.items].map((i) => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
  if (entries.length) {
    const walk = (ent) => new Promise((res) => {
      if (ent.isFile) ent.file((f) => { files.push(f); res(); }, () => res());
      else if (ent.isDirectory) {
        const r = ent.createReader(); const all = [];
        const read = () => r.readEntries(async (batch) => { if (!batch.length) { for (const b of all) await walk(b); res(); } else { all.push(...batch); read(); } }, () => res());
        read();
      } else res();
    });
    for (const ent of entries) await walk(ent);
  } else files.push(...e.dataTransfer.files);
  importFiles(files);
});

/* ======================== Démarrage ======================== */
/* -------- Mises à jour automatiques de l'appli installée --------
   Dès qu'une nouvelle version est en ligne, elle s'installe ; l'appli se recharge toute seule
   à un moment où ça ne gêne pas (musique en pause, ou appli en arrière-plan sans musique). */
const APP_VERSION = 31;
let updateReady = false;
function applyUpdateWhenIdle() {
  if (!updateReady) return;
  if (!audio.paused) return; // jamais pendant que ça joue
  savePos(); saveSession();
  if (!document.hidden) toast("Nouvelle version installée", "check");
  setTimeout(() => location.reload(), document.hidden ? 0 : 700);
}
async function setupUpdates() {
  try {
    const hadController = !!navigator.serviceWorker.controller;
    const reg = await navigator.serviceWorker.register("sw.js", { updateViaCache: "none" });
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (!hadController) return; // première installation : rien à recharger
      updateReady = true; applyUpdateWhenIdle();
    });
    audio.addEventListener("pause", () => setTimeout(applyUpdateWhenIdle, 400));
    const check = () => reg.update().catch(() => {});
    document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); else applyUpdateWhenIdle(); });
    setInterval(check, 30 * 60e3);
  } catch (_) {}
}
function warmTabs() {
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 200));
  idle(() => {
    trending("", 30).catch(() => {}); trendingPlaylists().catch(() => {}); trending(browseGenre, 60).catch(() => {});
    if (typeof rapCharts === "function") rapCharts().catch(() => {});
    GENRES.filter(([g]) => g).slice(0, 8).forEach(([g], i) => setTimeout(() => trending(g, 50, "week").catch(() => {}), 1500 + i * 400));
  });
}
window.addEventListener("DOMContentLoaded", async function init() {
  setVolume(canSetVolume ? S.get("volume", 0.8) : 1); // iPhone : on part du volume du téléphone
  updateModes();
  try {
    await DB.open();
    const [ts, ps] = await Promise.all([DB.loadTracks(), DB.all("playlists")]);
    for (const t of ts) lib.set(t.id, t);
    for (const p of ps) playlists.set(p.id, p);
    if (navigator.storage?.persist) navigator.storage.persist();
  } catch (e) { console.error(e); toast("Stockage local indisponible : la bibliothèque ne sera pas gardée"); }
  renderSidebar();
  restoreSession();
  setPlayIcons();
  route = decodeURIComponent(location.hash.slice(1)) || S.get("lastRoute", "home") || "home";
  navDepth = ROOTS.has(route.split(":")[0]) ? 0 : 1;
  history.replaceState({ r: route, depth: navDepth }, "", "#" + encodeURIComponent(route));
  if (route.startsWith("search:")) $("#search").value = route.slice(7);
  render();
  setTimeout(keepOnlyGrandPalace, 900);
  setTimeout(warmThumbs, 400);
  setTimeout(autoCovers, 3000);
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) setupUpdates();
});
