// Lecture des étiquettes (titre, artiste, album, pochette) : MP3 (ID3v2), FLAC, M4A/MP4.
// Tout se fait dans le navigateur, rien n'est envoyé.
(function () {
  const latin1 = new TextDecoder("latin1");
  const utf8 = new TextDecoder("utf-8");
  const u16le = new TextDecoder("utf-16le");
  const u16be = new TextDecoder("utf-16be");

  function decodeText(bytes, enc) {
    if (!bytes.length) return "";
    let s;
    if (enc === 0) s = latin1.decode(bytes);
    else if (enc === 3) s = utf8.decode(bytes);
    else if (enc === 2) s = u16be.decode(bytes);
    else {
      if (bytes[0] === 0xfe && bytes[1] === 0xff) s = u16be.decode(bytes.subarray(2));
      else if (bytes[0] === 0xff && bytes[1] === 0xfe) s = u16le.decode(bytes.subarray(2));
      else s = u16le.decode(bytes);
    }
    return s.replace(/\u0000+$/g, "").split("\u0000")[0].trim();
  }
  function findTerm(bytes, from, enc) {
    if (enc === 1 || enc === 2) {
      for (let i = from; i + 1 < bytes.length; i += 2) if (bytes[i] === 0 && bytes[i + 1] === 0) return i;
    } else {
      for (let i = from; i < bytes.length; i++) if (bytes[i] === 0) return i;
    }
    return bytes.length;
  }
  function decodeFull(bytes, enc) {
    if (!bytes.length) return "";
    let s;
    if (enc === 0) s = latin1.decode(bytes);
    else if (enc === 3) s = utf8.decode(bytes);
    else if (enc === 2) s = u16be.decode(bytes);
    else if (bytes[0] === 0xfe && bytes[1] === 0xff) s = u16be.decode(bytes.subarray(2));
    else if (bytes[0] === 0xff && bytes[1] === 0xfe) s = u16le.decode(bytes.subarray(2));
    else s = u16le.decode(bytes);
    return s.replace(/\u0000/g, "").replace(/\r\n?/g, "\n").trim();
  }
  const syncsafe = (b, o) => (b[o] << 21) | (b[o + 1] << 14) | (b[o + 2] << 7) | b[o + 3];

  async function readId3(file) {
    const head = new Uint8Array(await file.slice(0, 10).arrayBuffer());
    if (head[0] !== 0x49 || head[1] !== 0x44 || head[2] !== 0x33) return null;
    const ver = head[3];
    const size = syncsafe(head, 6);
    const b = new Uint8Array(await file.slice(10, 10 + size).arrayBuffer());
    const out = {};
    let p = 0;
    if (head[5] & 0x40 && ver >= 3) { // en-tête étendu
      const ext = ver === 4 ? syncsafe(b, 0) : ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) + 4;
      p += ext;
    }
    const idLen = ver === 2 ? 3 : 4, hLen = ver === 2 ? 6 : 10;
    while (p + hLen < b.length) {
      const id = latin1.decode(b.subarray(p, p + idLen));
      if (!/^[A-Z0-9]+$/.test(id)) break;
      let fs;
      if (ver === 2) fs = (b[p + 3] << 16) | (b[p + 4] << 8) | b[p + 5];
      else if (ver === 4) fs = syncsafe(b, p + 4);
      else fs = ((b[p + 4] << 24) | (b[p + 5] << 16) | (b[p + 6] << 8) | b[p + 7]) >>> 0;
      const d = b.subarray(p + hLen, p + hLen + fs);
      p += hLen + fs;
      if (!fs || !d.length) continue;
      const enc = d[0];
      const text = () => decodeText(d.subarray(1), enc);
      switch (id) {
        case "TIT2": case "TT2": out.title = text(); break;
        case "TPE1": case "TP1": out.artist = text(); break;
        case "TPE2": case "TP2": out.albumArtist = text(); break;
        case "TALB": case "TAL": out.album = text(); break;
        case "TYER": case "TYE": case "TDRC": out.year = (text().match(/\d{4}/) || [])[0]; break;
        case "TRCK": case "TRK": out.track = parseInt(text(), 10) || undefined; break;
        case "TPOS": case "TPA": out.disc = parseInt(text(), 10) || undefined; break;
        case "TCON": case "TCO": out.genre = text().replace(/^\(\d+\)/, "") || undefined; break;
        case "USLT": case "ULT": { // paroles : langue (3 octets), description, puis le texte
          const de = findTerm(d, 4, enc);
          const txt = decodeFull(d.subarray(de + (enc === 1 || enc === 2 ? 2 : 1)), enc);
          if (txt && (!out.lyrics || txt.length > out.lyrics.length)) out.lyrics = txt;
          break;
        }
        case "APIC": case "PIC": {
          if (out.picture && out.pictureType === 3) break;
          let q = 1, mime;
          if (id === "PIC") { const f = latin1.decode(d.subarray(1, 4)).toLowerCase(); mime = f === "png" ? "image/png" : "image/jpeg"; q = 4; }
          else { const e = findTerm(d, 1, 0); mime = latin1.decode(d.subarray(1, e)) || "image/jpeg"; q = e + 1; }
          const ptype = d[q]; q++;
          const de = findTerm(d, q, enc); q = de + (enc === 1 || enc === 2 ? 2 : 1);
          if (!mime.includes("/")) mime = "image/" + (mime.toLowerCase() === "png" ? "png" : "jpeg");
          out.picture = new Blob([d.slice(q)], { type: mime });
          out.pictureType = ptype;
          break;
        }
      }
    }
    delete out.pictureType;
    return out;
  }

  async function readFlac(file) {
    const b = new Uint8Array(await file.slice(0, 8 * 1024 * 1024).arrayBuffer());
    if (latin1.decode(b.subarray(0, 4)) !== "fLaC") return null;
    const dv = new DataView(b.buffer);
    const out = {};
    let p = 4, last = false;
    while (!last && p + 4 <= b.length) {
      last = !!(b[p] & 0x80);
      const type = b[p] & 0x7f;
      const len = (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3];
      const s = p + 4;
      if (type === 4) {
        let q = s;
        const vlen = dv.getUint32(q, true); q += 4 + vlen;
        const n = dv.getUint32(q, true); q += 4;
        for (let i = 0; i < n && q < s + len; i++) {
          const l = dv.getUint32(q, true); q += 4;
          const kv = utf8.decode(b.subarray(q, q + l)); q += l;
          const eq = kv.indexOf("=");
          const k = kv.slice(0, eq).toUpperCase(), v = kv.slice(eq + 1).trim();
          if (k === "TITLE") out.title = v;
          else if (k === "ARTIST" && !out.artist) out.artist = v;
          else if (k === "ALBUMARTIST" || k === "ALBUM ARTIST") out.albumArtist = v;
          else if (k === "ALBUM") out.album = v;
          else if (k === "DATE" || k === "YEAR") out.year = (v.match(/\d{4}/) || [])[0];
          else if (k === "TRACKNUMBER") out.track = parseInt(v, 10) || undefined;
          else if (k === "DISCNUMBER") out.disc = parseInt(v, 10) || undefined;
          else if (k === "GENRE") out.genre = v;
          else if (k === "LYRICS" || k === "UNSYNCEDLYRICS" || k === "SYNCEDLYRICS") { if (!out.lyrics || /\[\d+:/.test(v)) out.lyrics = v; }
        }
      } else if (type === 6 && s + len <= b.length) {
        let q = s;
        const ptype = dv.getUint32(q); q += 4;
        const ml = dv.getUint32(q); q += 4;
        const mime = latin1.decode(b.subarray(q, q + ml)); q += ml;
        const dl = dv.getUint32(q); q += 4 + dl + 16;
        const plen = dv.getUint32(q); q += 4;
        if (!out.picture || ptype === 3) out.picture = new Blob([b.slice(q, q + plen)], { type: mime || "image/jpeg" });
      }
      p = s + len;
    }
    return out;
  }

  async function readMp4(file) {
    if (file.size > 400 * 1024 * 1024) return null;
    const b = new Uint8Array(await file.arrayBuffer());
    if (latin1.decode(b.subarray(4, 8)) !== "ftyp") return null;
    const dv = new DataView(b.buffer);
    const out = {};
    const containers = new Set(["moov", "udta", "meta", "ilst", "trak", "mdia"]);
    function walk(start, end, inIlst) {
      let p = start;
      while (p + 8 <= end) {
        let size = dv.getUint32(p);
        const type = latin1.decode(b.subarray(p + 4, p + 8));
        let h = 8;
        if (size === 1) { size = Number(dv.getBigUint64(p + 8)); h = 16; }
        else if (size === 0) size = end - p;
        if (size < 8) break;
        const s = p + h, e = Math.min(p + size, end);
        if (inIlst) readItem(type, s, e);
        else if (containers.has(type)) walk(type === "meta" ? s + 4 : s, e, type === "ilst");
        p += size;
      }
    }
    function readItem(type, s, e) {
      let p = s;
      while (p + 16 <= e) {
        const size = dv.getUint32(p);
        if (latin1.decode(b.subarray(p + 4, p + 8)) === "data") {
          const kind = dv.getUint32(p + 8) & 0xffffff;
          const d = b.subarray(p + 16, p + size);
          const t = () => utf8.decode(d).trim();
          switch (type) {
            case "©nam": out.title = t(); break;
            case "©ART": out.artist = t(); break;
            case "aART": out.albumArtist = t(); break;
            case "©alb": out.album = t(); break;
            case "©day": out.year = (t().match(/\d{4}/) || [])[0]; break;
            case "©gen": out.genre = t(); break;
            case "©lyr": out.lyrics = t(); break;
            case "trkn": if (d.length >= 4) out.track = (d[2] << 8) | d[3]; break;
            case "disk": if (d.length >= 4) out.disc = (d[2] << 8) | d[3]; break;
            case "covr": if (!out.picture) out.picture = new Blob([d.slice()], { type: kind === 14 ? "image/png" : "image/jpeg" }); break;
          }
        }
        if (size < 8) break;
        p += size;
      }
    }
    walk(0, b.length, false);
    return out;
  }

  // « Artiste - Titre.mp3 » ou « 03 Titre.mp3 » quand il n'y a pas d'étiquettes
  function fromFilename(name) {
    let base = name.replace(/\.[^.]+$/, "").replace(/_/g, " ").trim();
    const out = {};
    const num = base.match(/^(\d{1,3})[\s.\-]+(.+)$/);
    if (num) { out.track = parseInt(num[1], 10); base = num[2]; }
    const parts = base.split(/\s+[-–—]\s+/);
    if (parts.length >= 2) { out.artist = parts[0].trim(); out.title = parts.slice(1).join(" - ").trim(); }
    else out.title = base;
    return out;
  }

  window.readTags = async function (file) {
    let tags = null;
    try {
      const ext = (file.name.split(".").pop() || "").toLowerCase();
      if (ext === "flac") tags = await readFlac(file);
      else if (["m4a", "mp4", "aac", "alac", "m4b"].includes(ext)) tags = await readMp4(file);
      if (!tags) tags = await readId3(file);
    } catch (e) { console.warn("Étiquettes illisibles :", file.name, e); }
    const fb = fromFilename(file.name);
    tags = tags || {};
    for (const k of ["title", "artist", "track"]) if (!tags[k] && fb[k]) tags[k] = fb[k];
    return tags;
  };
})();
