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
    title: x.trackName, artist: x.artistName, album: x.collectionName, artistId: x.artistId, collectionId: x.collectionId,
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
async function fixCover(t, manual) {
  t.coverTried = true;
  let title = cleanTitle(t.title || "");
  let artist = t.artist && t.artist !== "Artiste inconnu" ? t.artist : "";
  // « Artiste - Titre » dans le nom : on sépare
  const m = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (m && (!artist || norm(m[1]) === norm(artist))) { artist = artist || m[1].trim(); title = m[2].trim(); }
  const term = `${artist} ${title}`.trim();
  let best = null;
  try {
    const d = await itunes("/search", { term, entity: "song", limit: 10 }, 24 * 30);
    const hits = songsOf(d);
    const sameTitle = (h) => { const a = norm(h.title), b = norm(title); return a === b || (b.length > 3 && (a.startsWith(b) || b.startsWith(a))); };
    const sameArtist = (h) => { if (!artist) return true; const a = norm(h.artist), b = norm(artist); return a === b || a.split(" ").includes(b) || firstArtist(h.artist) === firstArtist(artist); };
    // jamais la pochette d'un autre artiste : titre ET artiste doivent correspondre
    best = hits.find((h) => sameTitle(h) && sameArtist(h)) || null;
  } catch (e) { if (manual && !isVideoFile(t)) { toast("Recherche de pochette impossible pour le moment"); return false; } }
  // pas dans le catalogue Apple : on essaie Deezer (mêmes règles : bon titre ET bon artiste)
  if (!best) {
    try {
      const dz = await deezerSearch(`${artist} ${title}`.trim());
      const h = dz.map((x) => ({ title: x.title, artist: x.artist?.name || "", album: x.album?.title, coverBig: x.album?.cover_xl, coverUrl: x.album?.cover_big }))
        .find((x) => (norm(x.title) === norm(title) || (norm(title).length > 3 && norm(x.title).startsWith(norm(title))))
          && (!artist || norm(x.artist) === norm(artist) || firstArtist(x.artist) === firstArtist(artist)));
      if (h && (h.coverBig || h.coverUrl)) best = h;
    } catch (_) {}
  }
  let found = false;
  if (best) {
    try { const r = await fetch(best.coverBig || best.coverUrl); if (r.ok) { t.cover = await r.blob(); found = true; } } catch (_) {}
    // infos de l'album : on remplace celles trouvées automatiquement (elles peuvent être fausses),
    // jamais celles écrites dans le fichier lui-même
    const fromTags = t.tagMeta || {};
    for (const k of ["album", "year", "genre", "track"]) {
      if (fromTags[k]) continue;
      if (best[k] != null && best[k] !== "") t[k] = best[k];
      else if (manual || t.metaAuto) delete t[k];
    }
    t.metaAuto = true;
  } else if (manual || t.metaAuto) {
    // rien de sûr trouvé : on enlève les infos devinées autrefois (ex. un album d'un autre artiste)
    const fromTags = t.tagMeta || {};
    for (const k of ["album", "year", "genre", "track"]) if (!fromTags[k] && t.metaAuto !== false) delete t[k];
  }
  if (!found && isVideoFile(t) && t.blob) {
    const b = await videoFrameCover(t.blob);
    if (b) { t.cover = b; found = true; }
  }
  // on range aussi le titre et l'artiste proprement
  if (artist && (!t.artist || t.artist === "Artiste inconnu")) t.artist = best?.artist || artist;
  if (t.title !== title && title) t.title = best?.title && norm(best.title) === norm(title) ? best.title : title;
  await saveTrack(t);
  if (manual) { toast(found ? "Pochette mise à jour" : "Aucune pochette trouvée pour ce morceau", found ? "check" : undefined); render(); renderSidebar(); }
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
    t.coverTried = true;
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
  let n = 0, fixedMeta = 0;
  try {
    for (const t of [...lib.values()]) {
      if (t.gone) continue;
      if (t.source === "local" && t.blob && !t.tagMeta) {
        try {
          const ext = (t.fileName || "x.mp3").split(".").pop();
          const tg = await readTags(new File([t.blob], "x." + ext));
          t.tagMeta = { album: !!tg.album, year: !!tg.year, genre: !!tg.genre, track: !!tg.track };
          // infos qui ne viennent pas du fichier = devinées : on les revérifie (avec les nouvelles règles)
          if (["album", "year", "genre", "track"].some((k) => t[k] && !t.tagMeta[k])) { t.metaAuto = true; await fixCover(t); fixedMeta++; await new Promise((res) => setTimeout(res, 3200)); continue; }
          await saveTrack(t);
        } catch (_) {}
      }
      if (t.cover || t.coverUrl || t.coverTried || t.source !== "local") continue;
      if (await fixCover(t)) n++;
      await new Promise((r) => setTimeout(r, 3200));
    }
  } finally { coversRunning = false; }
  if (fixedMeta && !n) { renderSidebar(); if (/^(home|recent|albums|artists|songs|album|artist|pl|loved)/.test(route)) render(); }
  if (n) { toast(`${n} pochette${n > 1 ? "s" : ""} ajoutée${n > 1 ? "s" : ""}`, "check"); renderSidebar(); if (/^(home|recent|albums|artists|songs|album|artist|pl|loved)/.test(route)) render(); }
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
