/* Rap FR et catalogue officiel : covers, albums, artistes et extraits officiels de 30 s (API publique iTunes).
   Un morceau officiel est lu EN ENTIER quand le fichier correspondant est dans la bibliothèque. */
"use strict";

const IT = "https://itunes.apple.com";
const RAP_ARTISTS = [
  "Jul", "Ninho", "Booba", "PNL", "SCH", "Gazo", "Tiakola", "Werenoi", "Damso", "Nekfeu", "Niska", "Naps",
  "Hamza", "Orelsan", "Lomepal", "Freeze Corleone", "Kaaris", "Rohff", "La Fouine", "Lacrim", "Alonzo", "Soprano",
  "Maes", "Koba LaD", "Leto", "Zola", "Kalash Criminel", "Laylow", "Josman", "Vald", "Alpha Wann", "Dinos",
  "Djadja & Dinaz", "Heuss l'Enfoiré", "Sofiane", "Soolking", "Gims", "Sexion d'Assaut", "Lefa", "Rim'K", "113",
  "IAM", "Suprême NTM", "MC Solaar", "Diam's", "Kery James", "Youssoupha", "Médine", "Disiz", "Oxmo Puccino",
  "Sniper", "Mafia K'1 Fry", "Fonky Family", "Lunatic", "Sinik", "Seth Gueko", "Népal", "Luv Resval", "Ziak",
  "Kerchak", "Bouss", "Guy2Bezbar", "Favé", "Jolagreen23", "La Mano 1.9", "Zed", "RK", "4Keus", "Landy",
  "Hatik", "Tayc", "Dadju", "Aya Nakamura", "Shay", "Le Rat Luciano", "Sch", "Mister V", "Moha La Squale",
  "Timal", "PLK", "Gradur", "Niro", "Mac Tyer", "Sadek", "Kekra", "Green Montana", "Dosseh", "Ademo", "N.O.S",
  "Bigflo & Oli", "Caballero & JeanJass", "Roméo Elvis", "Hamza", "Ninho", "Tif", "Theodora", "Elams", "Rsko",
  "Mig", "Dika", "L2B", "Keblack", "Naza", "MHD", "Gambi", "Lartiste", "Sneazzy", "S.Pri Noir", "Georgio",
].filter((v, i, a) => a.findIndex((x) => x.toLowerCase() === v.toLowerCase()) === i);

/* -------- Appels à l'API, avec cache (l'API limite à ~20 appels par minute) -------- */
let itLast = 0;
async function itunes(path, params = {}, ttlH = 12) {
  const url = `${IT}${path}?${new URLSearchParams({ country: "fr", ...params })}`;
  const key = "it:" + url;
  try { const c = JSON.parse(localStorage.getItem(key) || "null"); if (c && Date.now() - c.t < ttlH * 3600e3) return c.d; } catch {}
  if (apiCache.has(url)) return apiCache.get(url);
  const p = (async () => {
    const wait = itLast + 250 - Date.now(); itLast = Math.max(Date.now(), itLast + 250);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    const r = await fetch(url);
    if (!r.ok) throw new Error("iTunes " + r.status);
    const d = await r.json();
    try { localStorage.setItem(key, JSON.stringify({ t: Date.now(), d })); }
    catch { for (const k of Object.keys(localStorage)) if (k.startsWith("it:")) localStorage.removeItem(k); }
    return d;
  })();
  apiCache.set(url, p); p.catch(() => apiCache.delete(url));
  return p;
}
const artSize = (u, n) => (u ? u.replace(/\/\d+x\d+(bb)?(-\d+)?\.(jpg|png|webp)$/, `/${n}x${n}bb.jpg`) : null);
function fromItunes(x) {
  return {
    id: "i:" + x.trackId, remote: true, itunes: true, trackId: x.trackId,
    title: x.trackName, artist: x.artistName, albumArtist: x.collectionArtistName || "", album: x.collectionName, artistId: x.artistId, collectionId: x.collectionId,
    duration: (x.trackTimeMillis || 30000) / 1000, previewUrl: x.previewUrl, track: x.trackNumber, disc: x.discNumber,
    year: (x.releaseDate || "").slice(0, 4), genre: x.primaryGenreName, explicit: x.trackExplicitness === "explicit",
    coverUrl: artSize(x.artworkUrl100, 600), coverBig: artSize(x.artworkUrl100, 1200),
  };
}
function albumFromItunes(x) {
  return { collectionId: x.collectionId, name: x.collectionName, artist: x.artistName, artistId: x.artistId, cover: artSize(x.artworkUrl100, 600), coverBig: artSize(x.artworkUrl100, 1200), year: (x.releaseDate || "").slice(0, 4), date: x.releaseDate || "", count: x.trackCount, explicit: x.collectionExplicitness === "explicit" };
}
const songsOf = (d) => (d.results || []).filter((x) => x.wrapperType === "track" && x.kind === "song" && x.previewUrl).map(fromItunes);

/* -------- Correspondance avec les fichiers perso -------- */
function norm(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/\((feat|ft|with|avec)[^)]*\)|\[[^\]]*\]|\b(feat|ft)\.? .*$/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}
const firstArtist = (a) => norm(String(a || "").split(/,|&| x | et |feat\.?|ft\.?/i)[0]);
let matchIdx = null, matchVer = "";
function findLocalMatch(t) {
  const ver = lib.size + ":" + [...lib.keys()].slice(-1)[0];
  if (!matchIdx || ver !== matchVer) {
    matchIdx = new Map(); matchVer = ver;
    for (const l of lib.values()) if (l.blob) {
      let title = l.title || "";
      const pre = (l.artist || "") + " - ";
      if (title.toLowerCase().startsWith(pre.toLowerCase())) title = title.slice(pre.length);
      matchIdx.set(norm(title) + "|" + firstArtist(l.artist), l);
    }
  }
  if (!t) return null;
  return matchIdx.get(norm(t.title) + "|" + firstArtist(t.artist)) || null;
}

/* -------- Pochettes automatiques pour les fichiers importés -------- */
// mots de YouTube à ignorer dans les titres : « (Clip officiel) », « [Visualizer] »…
const VIDEO_WORDS = /\s*[\(\[][^\)\]]*(clip|visuali[sz]er|audio|lyrics?|paroles|official|officiel|video|vid[ée]o|hd|4k)[^\)\]]*[\)\]]/gi;
const cleanTitle = (s) => String(s || "").replace(/\.[a-z0-9]{2,4}$/i, "").replace(VIDEO_WORDS, "").replace(/\s+/g, " ").trim();
const isVideoFile = (t) => /\.(mp4|m4v|mov|webm)$/i.test(t.fileName || "") || /^video\//.test(t.blob?.type || "");
// image tirée de la vidéo (pour un « visualizer », c'est la pochette), recadrée en carré
function videoFrameCover(blob) {
  return new Promise((res) => {
    const v = document.createElement("video"), u = URL.createObjectURL(blob);
    let done = false;
    const end = (b) => { if (done) return; done = true; URL.revokeObjectURL(u); v.removeAttribute("src"); v.load(); res(b); };
    v.muted = true; v.playsInline = true; v.preload = "auto";
    v.onerror = () => end(null);
    setTimeout(() => end(null), 15000);
    const tries = [];
    v.onloadedmetadata = () => {
      const d = isFinite(v.duration) ? v.duration : 2;
      tries.push(Math.min(1.5, d / 2), d * 0.3, 0.1);
      v.currentTime = tries.shift();
    };
    v.onseeked = () => {
      const w = v.videoWidth, h = v.videoHeight;
      if (!w || !h) return end(null);
      const s = Math.min(w, h), c = document.createElement("canvas");
      c.width = c.height = Math.min(800, s);
      const g = c.getContext("2d");
      g.drawImage(v, (w - s) / 2, (h - s) / 2, s, s, 0, 0, c.width, c.height);
      // image presque noire (début de vidéo) : on essaie un autre moment
      const px = g.getImageData(0, 0, c.width, c.height).data;
      let sum = 0; for (let i = 0; i < px.length; i += 400) sum += px[i] + px[i + 1] + px[i + 2];
      if (sum / (px.length / 400) < 30 && tries.length) { v.currentTime = tries.shift(); return; }
      c.toBlob((b) => end(b), "image/jpeg", 0.9);
    };
    v.src = u;
  });
}
// 2e source de pochettes : Deezer (son API n'autorise que le JSONP depuis une page web)
let dzN = 0;
function deezerSearch(q) {
  return new Promise((res, rej) => {
    const cb = "__dz" + Date.now() + (dzN++), s = document.createElement("script");
    const end = (v, err) => { delete window[cb]; s.remove(); err ? rej(err) : res(v); };
    window[cb] = (d) => end(d?.data || []);
    s.onerror = () => end(null, new Error("deezer"));
    setTimeout(() => window[cb] && end(null, new Error("deezer timeout")), 8000);
    s.src = `https://api.deezer.com/search?${new URLSearchParams({ q, limit: 10, output: "jsonp", callback: cb })}`;
    document.head.append(s);
  });
}
/* -------- Lecture des noms de fichiers (YouTube & co) --------
   « SDM - 6.35 FT. SCH (Visualizer Officiel) », « RK (ft. SDM) - YOMB », « COLISÉE feat. @SDM92 (Clip Officiel) »…
   → artiste principal, invités et titre propre. */
const VIDEO_BITS = /\s*[\(\[]\s*[^\)\]]*?(clip|visuali[sz]er|visual|audio|lyrics?|paroles|official|officiel|vid[ée]o|\bhd\b|4k|mixtape)[^\)\]]*[\)\]]/gi;
const handleName = (h) => h.replace(/(officiel|official|music|tv|vevo)$/i, "").replace(/\d+$/, "") || h;
function cleanBits(s) {
  return String(s || "").replace(/\.(m4a|mp3|mp4|flac|wav|ogg|opus|aac|webm|aiff?)$/i, "")
    .replace(/(feat|ft)\.?@/gi, "$1 @").replace(/\s+@[A-Za-z0-9_.]+\s*$/, (m, i, str) => /(feat|ft)\.?\s+@[^@]*$/i.test(str) ? m : "")
    .replace(/@([A-Za-z0-9_.]+)/g, (_, h) => handleName(h))
    .replace(/[\u{1F000}-\u{1FAFF}☀-➿️]/gu, "").replace(/⧸/g, "/").replace(/｜/g, "|")
    .replace(VIDEO_BITS, "").replace(/\s+/g, " ").trim();
}
const splitArtists = (s) => String(s || "").split(/\s*(?:,|&|\+|\bx\b|\bet\b|\bfeat\b\.?|\bft\b\.?|\bfeaturing\b|\(|\)|\|)\s*/i).map((a) => a.trim()).filter((a) => a && a.length > 1 || /^\d$/.test(a));
function parseName(raw, rawArtist) {
  let s = cleanBits(raw), artistPart = "", title = s;
  const m = s.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (m) { artistPart = m[1]; title = m[2]; } else if (rawArtist && rawArtist !== "Artiste inconnu") artistPart = cleanBits(rawArtist);
  const feats = [];
  for (let i = 0; i < 3; i++) {
    const f = title.match(/\s*[\(\[]?\s*\b(?:feat|ft|featuring)\b\.?\s*([^\)\]]+?)\s*[\)\]]?\s*$/i);
    if (!f || f.index === 0) break;
    feats.push(...splitArtists(f[1])); title = title.slice(0, f.index).trim();
  }
  title = title.replace(/\s+\d\s*\/\s*\d$/, "").replace(/\s*[\(\[]\s*[\)\]]\s*/g, " ").replace(/^["'«\s]+|["'»\s]+$/g, "").trim();
  const arts = splitArtists(artistPart);
  const main = arts[0] || "";
  for (const a of arts.slice(1)) if (!feats.some((f) => norm(f) === norm(a))) feats.push(a);
  return { main, feats: feats.filter((f) => norm(f) !== norm(main)), title: title || s };
}
const artistSet = (s) => splitArtists(s).map(norm);
// artistes très présents dans la bibliothèque : servent d'indice pour les fichiers sans artiste (« SUPERMOTOR.m4a »)
function knownArtists() {
  const n = new Map();
  for (const t of lib.values()) for (const a of artistSet(t.artist)) n.set(a, (n.get(a) || 0) + 1);
  return new Set([...n].filter(([, c]) => c >= 3).map(([a]) => a));
}
function topArtists(n) {
  const c = new Map();
  for (const t of lib.values()) { const a = t.albumArtist || splitArtists(t.artist)[0]; if (a && a !== "Artiste inconnu") c.set(a, (c.get(a) || 0) + 1); }
  return [...c].sort((a, b) => b[1] - a[1]).slice(0, n).map(([a]) => a);
}
function pickHit(hits, p) {
  const nt = norm(p.title);
  const sameTitle = (h) => { const a = norm(h.title); return a === nt || (nt.length > 3 && (a.startsWith(nt + " ") || nt.startsWith(a + " ") || a === nt.replace(/ /g, ""))); };
  const okArtist = (h) => {
    const hs = artistSet(h.artist);
    if (p.main) return hs.includes(norm(p.main));
    // l'invité est souvent dans le titre chez Apple : « Colisée (feat. SDM) »
    const inTitle = String(h.title || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (p.feats.length) return p.feats.some((f) => hs.includes(norm(f)) || inTitle.includes(norm(f)));
    const k = knownArtists(); return hs.some((a) => k.has(a));
  };
  const ok = hits.filter((h) => sameTitle(h) && okArtist(h));
  // la version originale plutôt qu'un remix / une version live, et l'album plutôt que le single
  const score = (h) => (/remix|live|instrumental|acoustique|version/i.test(h.title + " " + (h.album || "")) ? 0 : 2) + (/ - single$/i.test(h.album || "") ? 0 : 1);
  return ok.sort((a, b) => score(b) - score(a))[0] || null;
}
async function deezerArtistPic(name) {
  return new Promise((res) => {
    const cb = "__dza" + Date.now() + (dzN++), sc = document.createElement("script");
    const end = (v) => { delete window[cb]; sc.remove(); res(v); };
    window[cb] = (d) => { const a = (d?.data || []).find((x) => norm(x.name) === norm(name)); end(a?.picture_xl || a?.picture_big || null); };
    sc.onerror = () => end(null); setTimeout(() => window[cb] && end(null), 8000);
    sc.src = `https://api.deezer.com/search/artist?${new URLSearchParams({ q: name, limit: 5, output: "jsonp", callback: cb })}`;
    document.head.append(sc);
  });
}
const ORG_VER = 31;
async function drawnCover(title, artist) {
  const c = document.createElement("canvas"); c.width = c.height = 600;
  const g = c.getContext("2d");
  let h = 0; for (const ch of title + artist) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const [a, b] = STATION_COLORS[h % STATION_COLORS.length];
  const gr = g.createLinearGradient(0, 0, 600, 600); gr.addColorStop(0, a); gr.addColorStop(1, b);
  g.fillStyle = gr; g.fillRect(0, 0, 600, 600);
  g.fillStyle = "rgba(0,0,0,.18)"; g.fillRect(0, 0, 600, 600);
  g.fillStyle = "#fff"; g.textBaseline = "top";
  const font = '"SF Pro Display", -apple-system, "Segoe UI", system-ui, sans-serif';
  const words = String(title).split(/\s+/), lines = []; let line = "";
  g.font = `800 64px ${font}`;
  for (const w of words) { const tst = line ? line + " " + w : w; if (g.measureText(tst).width > 500 && line) { lines.push(line); line = w; } else line = tst; }
  if (line) lines.push(line);
  lines.slice(0, 4).forEach((l, i) => g.fillText(l, 48, 60 + i * 74));
  g.font = `600 34px ${font}`; g.globalAlpha = .85; g.fillText(artist, 48, 520);
  return new Promise((r) => c.toBlob(r, "image/jpeg", 0.9));
}
async function fixCover(t, manual) {
  t.coverTried = true;
  const wasMatched = t.matched;
  const p = parseName(t.fileName || t.title, t.fileName && / [-–—] /.test(cleanBits(t.fileName)) ? "" : t.origArtist || t.artist);
  if (!t.origArtist) t.origArtist = t.artist;
  const terms = [[p.main, p.title].join(" ").trim()];
  if (!p.main) {
    if (p.feats.length) terms.push([p.title, ...p.feats].join(" ").trim());
    // sans artiste du tout : on essaie avec les artistes les plus présents de la bibliothèque
    if (!p.feats.length) { const top = topArtists(2); for (const a of top) terms.push(`${a} ${p.title}`); }
    if (p.feats.length) terms.push(p.title);
  }
  let best = null, net = true;
  for (const term of terms) {
    if (best || !term) break;
    try { best = pickHit(songsOf(await itunes("/search", { term, entity: "song", limit: 25, country: "fr" }, 24 * 30)), p); } catch (e) { net = false; }
    if (!best) {
      try {
        const dz = (await deezerSearch(term)).map((x) => ({ title: x.title, artist: [x.artist?.name, ...(x.contributors || []).map((c) => c.name)].filter(Boolean).join(", ") || x.artist?.name || "", albumArtist: x.artist?.name, album: x.album?.title, coverBig: x.album?.cover_xl, coverUrl: x.album?.cover_big }));
        best = pickHit(dz, p);
      } catch (_) {}
    }
  }
  if (!best && !net && manual) { toast("Recherche impossible pour le moment"); return false; }
  const fromTags = t.tagMeta || {};
  let found = false;
  if (best) {
    if (!t.coverManual) { try { const r = await fetch(best.coverBig || best.coverUrl); if (r.ok) { t.cover = await r.blob(); delete t.coverAuto; t.coverWeb = true; found = true; } } catch (_) {} }
    else found = true;
    t.title = best.title;
    t.artist = best.artist;
    // invités du nom de fichier absents chez Apple (« Gradur feat. SDM » → « Gradur ») : on les garde, pour « Apparaît sur »
    const lowT = String(best.title).toLowerCase();
    const miss = p.feats.filter((f) => !artistSet(best.artist).includes(norm(f)) && !lowT.includes(f.toLowerCase()));
    if (miss.length) t.artist = [best.artist, ...miss].join(", ");
    // artiste de l'album : celui d'Apple s'il fait partie des interprètes (évite « S D M » ou « Various Artists »), sinon le premier nommé
    const hs = artistSet(best.artist);
    t.albumArtist = (best.albumArtist && hs.includes(norm(best.albumArtist)) ? best.albumArtist : splitArtists(best.artist)[0] || best.artist).trim();
    for (const k of ["album", "year", "genre", "track", "disc"]) {
      if (fromTags[k]) continue;
      if (best[k] != null && best[k] !== "") t[k] = best[k]; else delete t[k];
    }
    t.matched = true;
  } else {
    // pas trouvé en ligne : au moins un titre et un artiste propres, rangé chez l'artiste principal
    t.title = p.title;
    // on efface ce qu'une recherche précédente (moins stricte) avait pu mettre de faux : artiste, pochette
    if (p.main) { t.artist = [p.main, ...p.feats].join(", "); t.albumArtist = p.main; }
    else { t.artist = p.feats.length ? p.feats.join(", ") : "Artiste inconnu"; delete t.albumArtist; }
    if ((t.coverWeb || wasMatched) && !t.coverManual) { t.cover = null; delete t.coverWeb; }
    for (const k of ["album", "year", "genre", "track", "disc"]) if (!fromTags[k]) delete t[k];
    t.matched = false;
  }
  t.metaAuto = true;
  if (!found && t.cover && !t.coverAuto && !t.coverWeb) found = true; // pochette déjà dans le fichier
  if (!found && isVideoFile(t) && t.blob) { const b = await videoFrameCover(t.blob); if (b) { t.cover = b; found = true; } }
  // dernier recours, pour qu'aucun son ne reste sans image : la photo de l'artiste
  for (const who of [...new Set([t.albumArtist, p.main, ...p.feats].filter(Boolean))]) {
    if (found) break;
    try { const u = await deezerArtistPic(who); if (u) { const r = await fetch(u); if (r.ok) { t.cover = await r.blob(); t.coverAuto = "artist"; found = true; } } } catch (_) {}
  }
  // vraiment rien : une pochette sobre dessinée avec le titre, pour qu'aucun son ne reste sans image
  if (!found) { const b = await drawnCover(t.title, t.albumArtist || p.main || ""); if (b) { t.cover = b; t.coverAuto = "drawn"; found = true; } }
  t.orgVer = ORG_VER;
  await saveTrack(t);
  if (manual) { toast(best ? "Pochette et infos mises à jour" : found ? "Titre introuvable en ligne : photo de l'artiste mise en pochette" : "Aucune pochette trouvée pour ce morceau", best || found ? "check" : undefined); render(); renderSidebar(); }
  return found;
}
/* -------- Choisir soi-même une image comme pochette -------- */
function pickCover(t) {
  const inp = document.createElement("input");
  inp.type = "file"; inp.accept = "image/*";
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    try {
      const img = await createImageBitmap(f);
      const s = Math.min(img.width, img.height), c = document.createElement("canvas");
      c.width = c.height = Math.min(1000, s);
      c.getContext("2d").drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, c.width, c.height);
      t.cover = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.9));
    } catch (_) { t.cover = f; }
    t.coverTried = true; t.coverManual = true; delete t.coverAuto;
    await saveTrack(t);
    toast("Pochette changée", "check"); render(); renderSidebar();
    document.dispatchEvent(new Event("trackchange"));
  };
  inp.click();
}
let coversRunning = false;
async function autoCovers() {
  if (coversRunning) return;
  coversRunning = true;
  let n = 0, done = 0;
  const todo = () => [...lib.values()].filter((t) => !t.gone && t.source === "local" && t.blob && (t.orgVer || 0) < ORG_VER);
  const total = todo().length;
  if (total > 3) toast(`Rangement de ${total} morceaux : pochettes, artistes et albums…`, "album");
  try {
    for (const t of todo()) {
      if (t.gone) continue;
      if (!t.tagMeta) {
        try {
          const ext = (t.fileName || "x.mp3").split(".").pop();
          const tg = await readTags(new File([t.blob], "x." + ext));
          t.tagMeta = { album: !!tg.album, year: !!tg.year, genre: !!tg.genre, track: !!tg.track };
        } catch (_) { t.tagMeta = {}; }
      }
      if (await fixCover(t)) n++;
      done++;
      if (done % 8 === 0) { renderSidebar(); if (/^(home|recent|albums|artists|songs|album|artist|pl|loved)/.test(route)) render(); }
      await new Promise((r) => setTimeout(r, 2600)); // l'API Apple limite à une vingtaine de recherches par minute
    }
  } finally { coversRunning = false; }
  if (done) { renderSidebar(); if (/^(home|recent|albums|artists|songs|album|artist|pl|loved)/.test(route)) render(); }
  if (done > 3) toast(`${done} morceaux rangés · ${n} pochette${n > 1 ? "s" : ""}`, "check");
}

/* -------- Cartes -------- */
const artistArt = () => S.get("artistArt", {});
function rememberArtistArt(name, url) { if (!url) return; const m = artistArt(); if (m[name.toLowerCase()] !== url) { m[name.toLowerCase()] = url; S.set("artistArt", m); } }
function monogram(name) {
  const ini = name.replace(/[^\p{L}\p{N} ]/gu, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
  let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const [a, b] = STATION_COLORS[h % STATION_COLORS.length];
  return `<div class="mono" style="background:linear-gradient(140deg,${a},${b})">${esc(ini)}</div>`;
}
function iArtistCard(name, id) {
  const art = artistArt()[name.toLowerCase()];
  return `<div class="card artist" data-open="iartist:${esc(id || name)}" ${art ? "" : `data-needart="${esc(name)}"`}><div class="card-art">${art ? `<img src="${esc(art)}" loading="lazy" alt="">` : monogram(name)}</div><div class="card-title">${esc(name)}</div><div class="card-sub">Artiste</div></div>`;
}
function iAlbumCard(a, sub) {
  return `<div class="card" data-open="ialbum:${a.collectionId}"><div class="card-art"><img src="${esc(a.cover)}" loading="lazy" alt="" onerror="artFail(this)">
    <div class="card-btns"><button class="round" data-playialbum="${a.collectionId}" title="Lire">${ico("play")}</button><span></span></div></div>
    <div class="card-title">${esc(a.name.replace(/ - (Single|EP)$/, ""))}${a.explicit ? ` <span class="e">E</span>` : ""}</div><div class="card-sub">${esc(sub ?? a.artist)}</div></div>`;
}
async function albumTracks(id) {
  const d = await itunes("/lookup", { id, entity: "song", limit: 200 });
  const col = (d.results || []).find((x) => x.wrapperType === "collection");
  return { album: col ? albumFromItunes(col) : null, tracks: songsOf(d).sort((a, b) => (a.disc || 1) - (b.disc || 1) || a.track - b.track) };
}
const previewNote = (items) => {
  const full = items.filter((t) => findLocalMatch(t)).length;
  return `<div class="note">${ico("note")} <span>Extraits officiels de 30 s. ${full ? `<b>${full} morceau${full > 1 ? "x" : ""} lu${full > 1 ? "s" : ""} en entier</b> grâce à tes fichiers.` : "Importe tes fichiers de ces morceaux pour les écouter en entier : ils seront reconnus automatiquement."}</span></div>`;
};

/* -------- Charts Rap FR -------- */
async function rapCharts() {
  const [songsFeed, albumsFeed] = await Promise.all([
    itunes("/fr/rss/topsongs/limit=100/genre=18/json", {}, 3).catch(() => null),
    itunes("/fr/rss/topalbums/limit=100/genre=18/json", {}, 3).catch(() => null),
  ]);
  const ids = (songsFeed?.feed?.entry || []).map((e) => e.id.attributes["im:id"]);
  let songs = [];
  if (ids.length) {
    const d = await itunes("/lookup", { id: ids.join(",") }, 3);
    const byId = new Map(songsOf(d).map((s) => [String(s.trackId), s]));
    songs = ids.map((i) => byId.get(i)).filter(Boolean);
  }
  const albums = (albumsFeed?.feed?.entry || []).map((e) => ({
    collectionId: e.id.attributes["im:id"], name: e["im:name"].label, artist: e["im:artist"].label,
    cover: artSize(e["im:image"].slice(-1)[0].label, 600), year: (e["im:releaseDate"]?.label || "").slice(0, 4),
  }));
  // le classement « albums » d'Apple mélange d'autres genres : on garde les albums des titres du top et des artistes rap connus
  const known = new Set([...RAP_ARTISTS, ...songs.map((s) => s.artist)].map(firstArtist));
  const fromSongs = []; const seen = new Set();
  for (const s of songs) if (s.collectionId && !seen.has(s.collectionId)) { seen.add(s.collectionId); fromSongs.push({ collectionId: s.collectionId, name: s.album, artist: s.artist, cover: s.coverUrl, year: s.year }); }
  const merged = [...albums.filter((a) => known.has(firstArtist(a.artist)) && !seen.has(+a.collectionId) && !seen.has(a.collectionId)), ...fromSongs];
  for (const a of merged) rememberArtistArt(firstArtist(a.artist) === norm(a.artist) ? a.artist : a.artist.split(/,|&/)[0].trim(), a.cover);
  return { songs, albums: merged };
}
async function indieRapFr() {
  const qs = ["rap français", "rap fr", "drill fr", "rap francais"];
  const res = await Promise.all(qs.map((q) => api("/tracks/search", { query: q, limit: 30 }).catch(() => [])));
  const seen = new Set();
  return res.flat().filter(usable).filter((x) => !seen.has(x.id) && seen.add(x.id)).map(fromAudius).sort((a, b) => (b.plays || 0) - (a.plays || 0)).slice(0, 30);
}

EXTRA_PAGES.rapfr = async function (_, token) {
  loading("Rap FR");
  const [{ songs, albums }, indie] = await Promise.all([rapCharts(), indieRapFr().catch(() => [])]);
  if (token !== renderToken) return null;
  lists.rapTop = songs; lists.rapIndie = indie;
  const heroes = songs.slice(0, 2).map((t, i) => `
    <div class="hero" data-playidx="${i}" data-list="rapTop">
      <img class="bg" src="${esc(t.coverBig)}" alt=""><div class="shade"></div>
      <div class="hero-in"><div class="hero-cover"><img src="${esc(t.coverBig)}" alt=""></div>
        <div style="min-width:0"><div class="kick">${i ? "N°2 du Rap FR" : "N°1 du Rap FR"}</div><div class="t">${esc(t.title)}</div><div class="s">${esc(t.artist)}</div>
        <button class="pill white" data-playidx="${i}" data-list="rapTop">${ico("play")} Écouter</button></div></div></div>`).join("");
  return `<h1 class="h1">Rap FR</h1>
    <div class="hero-row">${heroes}</div>
    ${sectionHead("Top Rap FR du moment", "rapfrtop")}${songTable(songs.slice(0, 10), { name: "main" })}
    ${albums.length ? sectionHead("Albums les plus écoutés") + `<div class="shelf shelf-6">${albums.map((a) => iAlbumCard(a)).join("")}</div>` : ""}
    ${sectionHead("Artistes")}<div class="grid artists-grid">${RAP_ARTISTS.map((n) => iArtistCard(n)).join("")}</div>
    ${indie.length ? `<div class="h2-row"><h2 class="h2">Rap FR indépendant · gratuit et en entier</h2><button class="see-all" data-dlindie>Tout télécharger</button></div>` + songTable(indie, { name: "rapIndie", genreCol: true }) : ""}`;
};
EXTRA_PAGES.rapfrtop = async function (_, token) {
  loading("Top Rap FR");
  const { songs } = await rapCharts();
  if (token !== renderToken) return null;
  return `<div style="display:flex;justify-content:space-between;align-items:center"><h1 class="h1">Top Rap FR</h1>${libHeaderBtns()}</div>${previewNote(songs)}${songTable(songs)}`;
};
EXTRA_PAGES.ialbum = async function (id, token) {
  loading("Album");
  const { album: a, tracks } = await albumTracks(id);
  if (token !== renderToken) return null;
  if (!a) return emptyState("album", "Album introuvable", "");
  rememberArtistArt(a.artist, a.cover);
  const total = tracks.reduce((s, t) => s + (t.duration || 0), 0);
  return `<div class="album-head"><div class="album-cover"><img src="${esc(a.coverBig)}" alt=""></div>
    <div class="album-info"><h1 class="t">${esc(a.name)}${a.explicit ? ` <span class="e big">E</span>` : ""}</h1><div class="a"><a data-open="iartist:${a.artistId}">${esc(a.artist)}</a></div>
      <div class="m">${[tracks[0]?.genre, a.year].filter(Boolean).map(esc).join(" · ")}</div>
      <div class="actions"><button class="pill" data-act="playall">${ico("play")} Lire</button><button class="pill ghost" data-act="shuffleall">${ico("shuffle")} Aléatoire</button></div></div></div>
    ${previewNote(tracks)}${songTable(tracks, { album: true, showArtist: a.artist })}
    <div class="album-foot">${tracks.length} morceau${tracks.length > 1 ? "x" : ""}, ${Math.round(total / 60)} minutes</div>`;
};
EXTRA_PAGES.iartist = async function (arg, token) {
  loading("Artiste");
  let id = arg;
  if (!/^\d+$/.test(arg)) {
    const d = await itunes("/search", { term: arg, entity: "musicArtist", limit: 5 }, 24 * 30);
    const r = d.results || [];
    const hit = r.find((x) => norm(x.artistName) === norm(arg)) || r[0];
    if (!hit) return emptyState("mic", "Artiste introuvable", "");
    id = hit.artistId;
    if (token === renderToken) { route = "iartist:" + id; history.replaceState({ r: route }, "", "#" + encodeURIComponent(route)); }
  }
  const [ad, sd] = await Promise.all([itunes("/lookup", { id, entity: "album", limit: 200 }), itunes("/lookup", { id, entity: "song", limit: 50 })]);
  if (token !== renderToken) return null;
  const artist = (ad.results || []).find((x) => x.wrapperType === "artist");
  const seen = new Set();
  const albs = (ad.results || []).filter((x) => x.wrapperType === "collection").map(albumFromItunes)
    .filter((a) => { const k = norm(a.name); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => b.date.localeCompare(a.date));
  const songs = songsOf(sd).slice(0, 20);
  const name = artist?.artistName || albs[0]?.artist || "Artiste";
  const cover = albs[0]?.coverBig;
  if (albs[0]) rememberArtistArt(name, albs[0].cover);
  const big = albs.filter((a) => a.count >= 7), small = albs.filter((a) => a.count < 7);
  return `<div class="artist-hero">${cover ? `<img class="bg" src="${esc(cover)}" alt="">` : ""}<div class="shade"></div>
      <div class="artist-hero-in"><h1>${esc(name)}</h1><button class="pill white" data-act="playall">${ico("play")} Lire</button></div></div>
    ${songs.length ? sectionHead("Titres populaires") + previewNote(songs) + songTable(songs) : ""}
    ${big.length ? sectionHead("Albums") + `<div class="grid">${big.map((a) => iAlbumCard(a, a.year)).join("")}</div>` : ""}
    ${small.length ? sectionHead("Singles et EP") + `<div class="grid">${small.map((a) => iAlbumCard(a, a.year)).join("")}</div>` : ""}`;
};

/* -------- Recherche dans tout le catalogue officiel -------- */
async function officialSearch(q, seg, token) {
  content.innerHTML = `<div class="page">${mobileFind()}<h1 class="h1">Résultats pour « ${esc(q)} »</h1>${seg}<div class="sub">Recherche…</div></div>`;
  const [sd, ad, rd] = await Promise.all([
    itunes("/search", { term: q, entity: "song", limit: 50 }, 6),
    itunes("/search", { term: q, entity: "album", limit: 18 }, 6).catch(() => ({ results: [] })),
    itunes("/search", { term: q, entity: "musicArtist", limit: 6 }, 24).catch(() => ({ results: [] })),
  ]);
  if (token !== renderToken) return null;
  const songs = songsOf(sd);
  const albs = (ad.results || []).map(albumFromItunes);
  for (const a of albs) rememberArtistArt(a.artist, a.cover);
  const arts = (rd.results || []).slice(0, 6);
  if (!songs.length && !albs.length) return `${mobileFind()}<h1 class="h1">Résultats pour « ${esc(q)} »</h1>${seg}${emptyState("search", "Aucun résultat", "Essaie un autre mot.")}`;
  return `${mobileFind()}<h1 class="h1">Résultats pour « ${esc(q)} »</h1>${seg}
    ${arts.length ? sectionHead("Artistes") + `<div class="shelf shelf-6">${arts.map((a) => iArtistCard(a.artistName, a.artistId)).join("")}</div>` : ""}
    ${albs.length ? sectionHead("Albums") + `<div class="shelf shelf-6">${albs.map((a) => iAlbumCard(a)).join("")}</div>` : ""}
    ${songs.length ? sectionHead("Morceaux") + previewNote(songs) + songTable(songs) : ""}`;
}

/* -------- Clics propres à ces pages -------- */
content.addEventListener("click", async (e) => {
  const pa = e.target.closest("[data-playialbum]");
  if (pa) {
    e.stopImmediatePropagation(); e.stopPropagation();
    try { const { tracks } = await albumTracks(pa.dataset.playialbum); playList(tracks); } catch { toast("Lecture impossible"); }
    return;
  }
  if (e.target.closest("[data-dlindie]")) { e.stopPropagation(); downloadMany(lists.rapIndie || []); }
}, true);

/* -------- Photos d'artistes : la pochette de leur album le plus récent, chargée quand la carte apparaît -------- */
const artQueue = []; let artBusy = false;
const artObs = new IntersectionObserver((ents) => {
  for (const en of ents) if (en.isIntersecting) { artObs.unobserve(en.target); artQueue.push(en.target); }
  pumpArt();
}, { rootMargin: "200px" });
async function pumpArt() {
  if (artBusy) return; artBusy = true;
  while (artQueue.length) {
    const el = artQueue.shift();
    if (!el.isConnected) continue;
    const name = el.dataset.needart;
    try {
      const d = await itunes("/search", { term: name, entity: "album", attribute: "artistTerm", limit: 10 }, 24 * 30);
      const albs = (d.results || []).filter((x) => norm(x.artistName) === norm(name));
      const best = (albs.length ? albs : d.results || []).sort((a, b) => (b.trackCount >= 7) - (a.trackCount >= 7) || (b.releaseDate || "").localeCompare(a.releaseDate || ""))[0];
      const url = best && artSize(best.artworkUrl100, 600);
      if (url) {
        rememberArtistArt(name, url);
        for (const c of $$(`[data-needart="${CSS.escape(name)}"] .card-art`)) { c.innerHTML = `<img src="${esc(url)}" alt="" class="fade-in">`; c.parentElement.removeAttribute("data-needart"); }
      }
    } catch { await new Promise((r) => setTimeout(r, 20000)); }
    await new Promise((r) => setTimeout(r, 1500));
  }
  artBusy = false;
}
new MutationObserver(() => { for (const el of $$("[data-needart]:not([data-obs])")) { el.dataset.obs = 1; artObs.observe(el); } }).observe(content, { childList: true, subtree: true });
