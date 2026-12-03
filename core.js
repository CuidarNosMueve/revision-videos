/* ==========================================================================
   Revisión de Videos — núcleo compartido por las 3 opciones de diseño
   - Carga videos y comentarios (Google Sheets vía Apps Script, o localStorage)
   - Comentarios por tiempo: agregar, borrar (con deshacer), saltar al tiempo
   - Scrub: scroll horizontal / arrastre / swipe sobre el video
   - Navegación entre videos: botones, lista, teclado, (opcional) scroll vertical
   - Miniaturas: imagen, frame capturado o portada generada + marcas de comentarios
   Cada diseño marca su HTML con atributos data-rv="..." y entrega plantillas.
   ========================================================================== */
(function () {
  'use strict';

  const CFG = Object.assign(
    { sheetApi: '', author: '', videos: null, driveFolderId: '', driveApiKey: '', refreshSeconds: 45, programas: {}, preloadFull: true, preloadNext: true, preloadKeep: 3, driveLightFolderId: '', useLight: true },
    self.REVIEW_CONFIG || window.REVIEW_CONFIG || {}
  );
  // Sincronización frecuente entre dispositivos (máx. 15 s aunque config.js diga más)
  CFG.refreshSeconds = Math.min(Number(CFG.refreshSeconds) || 15, 15);

  const SAMPLE = 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/';
  const DEFAULT_VIDEOS = [
    { id: 'v01', nombre: 'Big Buck Bunny — Corte final', url: SAMPLE + 'BigBuckBunny.mp4', miniatura: SAMPLE + 'images/BigBuckBunny.jpg', descripcion: 'Animación 3D · versión para cliente', estado: 'pendiente' },
    { id: 'v02', nombre: 'Elephants Dream — Montaje v2', url: SAMPLE + 'ElephantsDream.mp4', miniatura: SAMPLE + 'images/ElephantsDream.jpg', descripcion: 'Revisar ritmo del segundo acto', estado: 'cambios' },
    { id: 'v03', nombre: 'Sintel — Tráiler', url: SAMPLE + 'Sintel.mp4', miniatura: SAMPLE + 'images/Sintel.jpg', descripcion: 'Color y subtítulos', estado: 'pendiente' },
    { id: 'v04', nombre: 'Tears of Steel — Escena VFX', url: SAMPLE + 'TearsOfSteel.mp4', miniatura: SAMPLE + 'images/TearsOfSteel.jpg', descripcion: 'Composición de efectos', estado: 'aprobado' },
    { id: 'v05', nombre: 'Spot 15s — Blazes', url: SAMPLE + 'ForBiggerBlazes.mp4', miniatura: SAMPLE + 'images/ForBiggerBlazes.jpg', descripcion: 'Pieza para redes', estado: 'pendiente' },
    { id: 'v06', nombre: 'Spot 15s — Escapes', url: SAMPLE + 'ForBiggerEscapes.mp4', miniatura: SAMPLE + 'images/ForBiggerEscapes.jpg', descripcion: 'Pieza para redes · alterna', estado: 'pendiente' }
  ];

  const ESTADOS = {
    pendiente: { label: 'Por revisar', short: 'Pendiente' },
    cambios: { label: 'Requiere cambios', short: 'Cambios' },
    aprobado: { label: 'Aprobado', short: 'Aprobado' }
  };

  /* ---------- utilidades ---------- */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
  const uid = () => 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

  function fmt(t, withTenths) {
    if (!isFinite(t) || t < 0) t = 0;
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = Math.floor(t % 60);
    const pad = (n) => String(n).padStart(2, '0');
    let out = h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
    if (withTenths) out += '.' + Math.floor((t % 1) * 10);
    return out;
  }

  function timeAgo(iso) {
    if (!iso) return '';
    const d = (Date.now() - new Date(iso).getTime()) / 1000;
    if (isNaN(d)) return '';
    if (d < 60) return 'ahora';
    if (d < 3600) return `hace ${Math.floor(d / 60)} min`;
    if (d < 86400) return `hace ${Math.floor(d / 3600)} h`;
    return new Date(iso).toLocaleDateString('es', { day: 'numeric', month: 'short' });
  }

  // Convierte enlaces de Google Drive a enlace directo (funciona en archivos compartidos públicos)
  const driveId = (u) => { const m = String(u || '').match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?.*id=)([\w-]+)/); return m ? m[1] : null; };
  const driveMedia = (id) => `https://www.googleapis.com/drive/v3/files/${id}?alt=media&key=${encodeURIComponent(CFG.driveApiKey)}`;
  const driveThumb = (id) => `https://drive.google.com/thumbnail?id=${id}&sz=w800`;
  function normalizeUrl(u) {
    const id = driveId(u);
    if (!id) return u;
    // Con clave de API: streaming real (permite saltar a cualquier segundo y archivos grandes)
    return CFG.driveApiKey ? driveMedia(id) : `https://drive.google.com/uc?export=download&id=${id}`;
  }

  // Nombres de archivo → programa, semana y número
  //   CST_1-10_Silencio matutino.mp4 → CST · semana 1 · nº 10 · "Silencio matutino"
  //   GC_S1_3_Bienvenida.mp4         → GC  · semana 1 · nº 3  · "Bienvenida"
  //   CA_S2_Cierre.mp4               → CA  · semana 2 · "Cierre"
  function parseName(file) {
    const base = String(file).replace(/\.[^.]+$/, '').trim();
    const m = base.match(/^([A-Za-z]+)[_\s-]+S?(\d+)(?:[-_.](\d+))?[_\s-]+(.+)$/i);
    if (!m) return { nombre: base.replace(/_+/g, ' ').trim(), codigo: '', programa: '', semana: null, num: null, grupo: '' };
    const prog = m[1].toUpperCase(), sem = Number(m[2]), num = m[3] ? Number(m[3]) : null;
    return { nombre: m[4].replace(/_+/g, ' ').trim(), programa: prog, semana: sem, num, grupo: `${prog}_S${sem}`, codigo: `${prog}_S${sem}${num != null ? ' · ' + num : ''}` };
  }
  const progName = (code) => (CFG.programas && CFG.programas[code]) || code;
  const progOrder = (code) => { const k = Object.keys(CFG.programas || {}); const i = k.indexOf(code); return i < 0 ? 100 : i; };
  function sortVideos(list) {
    return list.sort((a, b) => (progOrder(a.programa) - progOrder(b.programa)) || String(a.programa || '').localeCompare(String(b.programa || '')) ||
      ((a.semana ?? 999) - (b.semana ?? 999)) || ((a.num ?? 999) - (b.num ?? 999)) || String(a.archivo || a.nombre).localeCompare(String(b.archivo || b.nombre), 'es', { numeric: true }));
  }

  // Lista los videos de una carpeta pública de Drive (se actualiza sola al subir videos nuevos)
  async function driveQuery(q, fields) {
    const out = []; let token = '';
    do {
      const r = await fetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=${encodeURIComponent('nextPageToken,files(' + fields + ')')}&pageSize=200${token ? '&pageToken=' + token : ''}&key=${encodeURIComponent(CFG.driveApiKey)}`);
      const j = await r.json();
      if (j.error) throw new Error(j.error.message);
      out.push(...(j.files || [])); token = j.nextPageToken || '';
    } while (token);
    return out;
  }
  const baseName = (n) => String(n).replace(/\.[^.]+$/, '').replace(/[_\s-]*(LIVIANO|PROXY|REV)$/i, '').normalize('NFC').toLowerCase().trim();
  // Lista los videos de la carpeta y los empareja con su versión liviana (subcarpeta LIVIANOS)
  async function listDriveFolder() {
    const F = 'id,name,size,modifiedTime,description,videoMediaMetadata(durationMillis)';
    const files = await driveQuery(`'${CFG.driveFolderId}' in parents and mimeType contains 'video/' and trashed = false`, F);
    let lights = [];
    if (CFG.useLight) {
      try {
        let lid = CFG.driveLightFolderId;
        if (!lid) {
          const dirs = await driveQuery(`'${CFG.driveFolderId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`, 'id,name');
          const d = dirs.find((x) => /livian|proxy/i.test(x.name)); lid = d && d.id;
        }
        if (lid) lights = await driveQuery(`'${lid}' in parents and mimeType contains 'video/' and trashed = false`, F);
      } catch (e) { console.warn('[livianos]', e); }
    }
    const lightBy = Object.fromEntries(lights.map((f) => [baseName(f.name), f]));
    const origNames = new Set(files.map((f) => baseName(f.name)));
    const soloLiviano = lights.filter((l) => !origNames.has(baseName(l.name))).map((l) => {
      const n = parseName(l.name.replace(/[_\s-]*(LIVIANO|PROXY|REV)(\.[^.]+)$/i, '$2'));
      const dur = l.videoMediaMetadata && l.videoMediaMetadata.durationMillis;
      return {
        id: l.id, nombre: n.nombre, codigo: n.codigo, programa: n.programa, programaNombre: progName(n.programa),
        semana: n.semana, num: n.num, grupo: n.grupo, archivo: l.name,
        url: driveMedia(l.id), original: '', liviano: true, lightId: l.id, lightUrl: driveMedia(l.id), lightSize: Number(l.size) || 0, origSize: 0,
        miniatura: driveThumb(l.id),
        descripcion: n.programa ? `${progName(n.programa)} · Semana ${n.semana}${n.num != null ? ' · Nº ' + n.num : ''}` : '',
        duracion: dur ? dur / 1000 : null, modificado: l.modifiedTime, size: Number(l.size) || 0, estado: 'pendiente'
      };
    });
    return applyQuality(sortVideos(soloLiviano.concat(files.map((f) => {
      const n = parseName(f.name);
      const lt = lightBy[baseName(f.name)];
      const mb = f.size ? Math.round(f.size / 1048576) + ' MB' : '';
      const dur = (f.videoMediaMetadata && f.videoMediaMetadata.durationMillis) || (lt && lt.videoMediaMetadata && lt.videoMediaMetadata.durationMillis);
      return {
        id: f.id, nombre: n.nombre, codigo: n.codigo, programa: n.programa, programaNombre: progName(n.programa),
        semana: n.semana, num: n.num, grupo: n.grupo, archivo: f.name,
        url: driveMedia(lt ? lt.id : f.id), original: driveMedia(f.id), liviano: !!lt, lightId: lt ? lt.id : '',
        lightUrl: lt ? driveMedia(lt.id) : '', lightSize: lt ? Number(lt.size) || 0 : 0, origSize: Number(f.size) || 0,
        miniatura: driveThumb(f.id),
        descripcion: f.description || [n.programa ? `${progName(n.programa)} · Semana ${n.semana}${n.num != null ? ' · Nº ' + n.num : ''}` : ''].filter(Boolean).join(' · '),
        duracion: dur ? dur / 1000 : null,
        modificado: f.modifiedTime, size: Number(lt ? lt.size : f.size) || 0, estado: 'pendiente'
      };
    }))));
  }

  // Desplaza solo el contenedor (no la página) para mostrar un elemento
  function scrollWithin(box, el, smooth) {
    if (!box || !el) return;
    const b = box.getBoundingClientRect(), r = el.getBoundingClientRect();
    const opt = { behavior: smooth ? 'smooth' : 'auto' };
    if (box.scrollHeight > box.clientHeight + 2) {
      if (r.top < b.top) box.scrollBy({ top: r.top - b.top - 8, ...opt });
      else if (r.bottom > b.bottom) box.scrollBy({ top: r.bottom - b.bottom + 8, ...opt });
    }
    if (box.scrollWidth > box.clientWidth + 2) {
      if (r.left < b.left) box.scrollBy({ left: r.left - b.left - 8, ...opt });
      else if (r.right > b.right) box.scrollBy({ left: r.right - b.right + 8, ...opt });
    }
  }

  function hashHue(str) {
    let h = 0;
    for (const ch of String(str)) h = (h * 31 + ch.charCodeAt(0)) % 360;
    return h;
  }

  /* ---------- calidad: originales en computador, livianos en celular ---------- */
  function isDesktop() {
    const ua = navigator.userAgent || '';
    if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return false;
    if (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua)) return false; // iPad con modo escritorio
    return true;
  }
  function qualityPref() { return ls.get('rv.quality', 'auto'); }
  function qualityMode() { const p = qualityPref(); return p === 'auto' ? 'liviano' : p; }
  function applyQuality(list) {
    const orig = qualityMode() === 'original';
    (list || []).forEach((v) => {
      if (!v.lightUrl || !v.original) return;
      v.url = orig ? v.original : v.lightUrl;
      v.liviano = !orig;
      v.size = (orig ? v.origSize : v.lightSize) || v.size;
    });
    return list;
  }

  /* ---------- almacenamiento ---------- */
  const mem = {};
  const ls = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return k in mem ? mem[k] : d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { mem[k] = v; } }
  };

  const Store = {
    mode: CFG.sheetApi ? 'sheet' : 'local',
    async load() {
      let videos = null, comments = null, sheetVideos = [];
      if (this.mode === 'sheet') {
        try {
          const r = await fetch(CFG.sheetApi + (CFG.sheetApi.includes('?') ? '&' : '?') + 'action=list');
          const j = await r.json();
          if (!j.ok) throw new Error(j.error || 'Error del sheet');
          sheetVideos = (j.videos || []).filter((v) => v.id || v.url);
          comments = j.comments || [];
          this.leandro = !!j.leandro;
        } catch (err) {
          console.warn('[revisión] No se pudo leer el sheet, uso modo local:', err);
          this.mode = 'local';
          this.error = String(err.message || err);
        }
      }
      if (CFG.driveFolderId && CFG.driveApiKey) {
        try {
          videos = await listDriveFolder();
          this.source = 'drive';
          // El sheet aporta estado, nombre o descripción si la fila tiene el mismo id
          const byId = Object.fromEntries(sheetVideos.map((v) => [String(v.id), v]));
          videos.forEach((v) => {
            const s = byId[v.id]; if (!s) return;
            if (s.estado) v.estado = s.estado;
            v.mitad = !!s.mitad; v.final = !!s.final; v.finalizadoPor = s.finalizadoPor || '';
            if (s.descripcion) v.descripcion = s.descripcion;
            if (s.nombre && s.nombre !== v.archivo) v.nombre = s.nombre;
          });
        } catch (err) {
          console.warn('[revisión] No se pudo leer la carpeta de Drive:', err);
          this.driveError = String(err.message || err);
        }
      }
      if (!videos && sheetVideos.length) videos = sheetVideos.filter((v) => v.url);
      if (!videos || !videos.length) videos = CFG.videos || DEFAULT_VIDEOS;
      if (this.mode !== 'sheet') {
        const status = ls.get('rv.status', {});
        const ms = ls.get('rv.ms', {});
        videos = videos.map((v) => Object.assign({}, v, status[v.id] ? { estado: status[v.id] } : {}, ms[v.id] || {}));
        comments = ls.get('rv.comments', []);
      }
      return { videos, comments: comments || [] };
    },
    async post(payload, fromQueue) {
      if (this.mode !== 'sheet') return;
      try {
        // text/plain evita el preflight CORS con Apps Script
        const r = await fetch(CFG.sheetApi, { method: 'POST', body: JSON.stringify(payload) });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const j = await r.json().catch(() => ({ ok: true }));
        if (j && j.ok === false && j.error !== 'PIN') throw new Error(j.error || 'error');
        return j;
      } catch (err) {
        // sin conexión: se guarda en la cola y se reenvía después (nada se pierde)
        if (!fromQueue && /^(add|delete|status|milestone|reopen)$/.test(payload.action)) {
          const q = ls.get('rv.outbox', []); q.push(payload); ls.set('rv.outbox', q);
          return { ok: false, queued: true };
        }
        throw err;
      }
    },
    async flush() {
      if (this.mode !== 'sheet' || this.flushing) return 0;
      const q = ls.get('rv.outbox', []); if (!q.length) return 0;
      this.flushing = true; let sent = 0;
      try {
        while (q.length) { await this.post(q[0], true); q.shift(); ls.set('rv.outbox', q); sent++; }
      } catch (e) { /* sigue sin conexión: se intenta luego */ }
      this.flushing = false;
      return sent;
    },
    pendingIds() { const q = ls.get('rv.outbox', []); return { add: new Set(q.filter((x) => x.action === 'add').map((x) => x.comment.id)), del: new Set(q.filter((x) => x.action === 'delete').map((x) => x.id)) }; },
    saveLocal(comments) { ls.set('rv.comments', comments.filter((c) => !c.local)); },
    // copia local por si se abre sin conexión
    saveStatus(id, estado) { const s = ls.get('rv.status', {}); s[id] = estado; ls.set('rv.status', s); }
  };

  /* ---------- miniaturas: frame del video ---------- */
  function captureFrame(src, at = 0.3) {
    return new Promise((resolve) => {
      const v = document.createElement('video');
      v.crossOrigin = 'anonymous';
      v.muted = true; v.preload = 'auto'; v.src = src;
      const done = (val) => { v.removeAttribute('src'); v.load(); resolve(val); };
      const timer = setTimeout(() => done(null), 12000);
      v.addEventListener('loadedmetadata', () => { v.currentTime = Math.max(0.5, (v.duration || 4) * at); }, { once: true });
      v.addEventListener('seeked', () => {
        try {
          const c = document.createElement('canvas');
          c.width = 480; c.height = Math.round(480 * (v.videoHeight / v.videoWidth || 9 / 16));
          c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
          clearTimeout(timer); done(c.toDataURL('image/jpeg', 0.78));
        } catch (e) { clearTimeout(timer); done(null); }
      }, { once: true });
      v.addEventListener('error', () => { clearTimeout(timer); done(null); }, { once: true });
    });
  }

  function probeDuration(src) {
    return new Promise((resolve) => {
      const v = document.createElement('video');
      v.preload = 'metadata'; v.muted = true; v.src = src;
      const t = setTimeout(() => resolve(null), 15000);
      v.addEventListener('loadedmetadata', () => { clearTimeout(t); resolve(v.duration); v.removeAttribute('src'); v.load(); }, { once: true });
      v.addEventListener('error', () => { clearTimeout(t); resolve(null); }, { once: true });
    });
  }

  const BASE_CSS = `
.rv-ptr{position:fixed;left:50%;top:0;z-index:80;transform:translate(-50%,calc(-110% + var(--p,0) * 96px));display:flex;align-items:center;gap:9px;padding:8px 16px 8px 8px;border-radius:99px;background:var(--ptr-bg,#15151a);color:var(--ptr-ink,#fff);font:600 13px/1 var(--ptr-font,system-ui,sans-serif);box-shadow:0 12px 34px #0005;opacity:0;pointer-events:none;transition:transform .3s cubic-bezier(.2,.8,.2,1),opacity .2s}
.rv-ptr.is-pulling{opacity:1;transition:none}
.rv-ptr.is-loading{opacity:1;--p:.8}
.rv-ptr-ic{font-style:normal;display:grid;place-items:center;width:26px;height:26px;border-radius:50%;background:var(--ptr-acc,#d4ff3a);color:var(--ptr-acc-ink,#000);font-size:15px;transform:rotate(calc(var(--p,0) * 320deg))}
.rv-ptr.is-ready .rv-ptr-ic{transform:rotate(360deg) scale(1.12)}
.rv-ptr.is-loading .rv-ptr-ic{animation:rvspin .8s linear infinite}
@keyframes rvspin{to{transform:rotate(360deg)}}
.is-refreshing [data-rv="refresh"] svg{animation:rvspin .8s linear infinite}
.rv-tour{position:fixed;inset:0;z-index:95}
.rv-tour-hole{position:fixed;box-shadow:0 0 0 200vmax rgba(4,4,10,.76);outline:2px solid var(--tour-acc,#fff);outline-offset:3px;transition:all .38s cubic-bezier(.2,.8,.2,1);pointer-events:none}
.rv-tour-card{position:fixed;width:min(360px,calc(100vw - 24px));background:var(--tour-bg,#fff);color:var(--tour-ink,#111);border-radius:var(--tour-radius,18px);padding:16px 18px 14px;box-shadow:0 30px 70px #0008;font-family:var(--tour-font,system-ui,sans-serif);transition:left .35s cubic-bezier(.2,.8,.2,1),top .35s cubic-bezier(.2,.8,.2,1);animation:rvin .3s ease}
@keyframes rvin{from{opacity:0;transform:translateY(8px)}}
.rv-tour-top{display:flex;align-items:center;justify-content:space-between;margin-bottom:10px}
.rv-tour-step{font:600 11.5px/1 var(--tour-mono,ui-monospace,monospace);opacity:.6}
.rv-tour-top button{font:500 12px/1 var(--tour-font,system-ui);background:none;border:0;color:inherit;opacity:.6;cursor:pointer;text-decoration:underline;padding:4px}
.rv-tour-card h3{font:700 19px/1.2 var(--tour-display,var(--tour-font,system-ui));margin:0 0 6px;letter-spacing:-.01em}
.rv-tour-card p{margin:0;font-size:14.5px;line-height:1.5;opacity:.88}
.rv-tour-card kbd{font:600 11px var(--tour-mono,ui-monospace,monospace);padding:1px 6px;border-radius:5px;border:1px solid currentColor;opacity:.85}
.rv-tour-designs{display:grid;gap:6px;margin-top:12px}
.rv-tour-designs a{display:grid;grid-template-columns:30px 1fr auto;align-items:center;gap:10px;padding:8px 10px;border-radius:12px;color:inherit;text-decoration:none;border:1px solid var(--tour-line,#0002)}
.rv-tour-designs a:hover{border-color:var(--tour-acc,#111)}
.rv-tour-designs a.is-on{background:var(--tour-soft,#0000000d);border-color:var(--tour-acc,#111)}
.rv-tour-designs b{display:grid;place-items:center;width:30px;height:30px;border-radius:9px;background:var(--tour-acc,#111);color:var(--tour-acc-ink,#fff);font:700 14px var(--tour-mono,ui-monospace,monospace)}
.rv-tour-designs span{font-size:12.5px;line-height:1.3;opacity:.8}
.rv-tour-designs strong{display:block;font-size:14px;opacity:1}
.rv-tour-designs em{font-style:normal;font-size:11px;font-weight:700;opacity:.7}
.rv-tour-nav{display:flex;align-items:center;gap:6px;margin-top:16px}
.rv-tour-dots{flex:1;display:flex;gap:5px}
.rv-tour-dots i{width:6px;height:6px;border-radius:3px;background:currentColor;opacity:.25;transition:.2s}
.rv-tour-dots i.on{width:18px;opacity:.9;background:var(--tour-acc,#111)}
.rv-tour-nav button{font:600 13.5px/1 var(--tour-font,system-ui);background:none;border:0;color:inherit;cursor:pointer;padding:10px 12px;border-radius:11px;opacity:.75}
.rv-tour-nav .rv-tour-next{opacity:1;background:var(--tour-acc,#111);color:var(--tour-acc-ink,#fff);padding:10px 16px}
.rv-picker .rv-tour-card,.rv-admin .rv-tour-card,.rv-who .rv-tour-card{transition:none;left:50%;top:50%;transform:translate(-50%,-50%);max-height:calc(100dvh - 24px);overflow:auto}
.rv-admin-card{width:min(420px,calc(100vw - 24px))}
.rv-who .rv-tour-card{width:min(380px,calc(100vw - 24px));text-align:center}
.rv-welcome .rv-tour-card{width:min(420px,calc(100vw - 24px));text-align:left}
.rv-welcome .rv-tour-designs a{pointer-events:auto}
.rv-who h3{font-size:24px}
.rv-big.rv-big-alt{background:transparent;color:inherit;border:2px solid var(--tour-line,#0002);box-shadow:none;margin-top:10px}
.rv-admin-card h3{font-size:21px}
.rv-pin{display:flex;flex-direction:column;gap:10px;margin-top:14px}
.rv-pin input{font:700 28px/1 var(--tour-mono,ui-monospace,monospace);letter-spacing:.5em;text-align:center;padding:14px;border-radius:14px;border:2px solid var(--tour-line,#0002);background:transparent;color:inherit;outline:none}
.rv-pin input:focus{border-color:var(--tour-acc,#111)}
.rv-pin.shake{animation:rvshake .4s}
@keyframes rvshake{20%,60%{transform:translateX(-8px)}40%,80%{transform:translateX(8px)}}
.rv-big{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:64px;margin-top:14px;border:0;border-radius:var(--tour-radius,18px);background:var(--tour-acc,#111);color:var(--tour-acc-ink,#fff);font:800 18px/1.2 var(--tour-display,var(--tour-font,system-ui));cursor:pointer;box-shadow:0 12px 30px -10px var(--tour-acc,#000);transition:transform .15s}
.rv-big:hover:not(:disabled){transform:translateY(-2px)}
.rv-big:disabled{opacity:.4;cursor:not-allowed;box-shadow:none}
.rv-admin-count{display:flex;align-items:center;gap:16px;margin:14px 0 6px;padding:16px;border-radius:16px;background:var(--tour-soft,#0000000d)}
.rv-admin-count b{font:800 56px/1 var(--tour-display,var(--tour-font,system-ui));color:var(--tour-acc,#111);min-width:64px;text-align:center}
.rv-admin-count span{font-weight:700;font-size:16px;line-height:1.3}
.rv-admin-count small{font-weight:500;font-size:12.5px;opacity:.7}
.rv-admin-count.is-loading b{animation:rvpulse 1s infinite}
@keyframes rvpulse{50%{opacity:.3}}
.rv-admin-list{display:flex;flex-direction:column;gap:8px;margin:10px 0;max-height:180px;overflow:auto}
.rv-admin-list div{display:flex;flex-direction:column;gap:2px}
.rv-admin-list em{font:700 11px var(--tour-mono,ui-monospace,monospace);font-style:normal;opacity:.6}
.rv-admin-list span{font-size:14px}
.rv-admin-msg{margin-top:8px;font-size:13.5px}
.rv-admin-msg summary{cursor:pointer;opacity:.8}
.rv-admin-msg input,.rv-admin-msg textarea{display:block;width:100%;margin-top:8px;padding:10px 12px;border-radius:10px;border:1px solid var(--tour-line,#0002);background:transparent;color:inherit;font:500 16px var(--tour-font,system-ui);resize:vertical}
.rv-admin-foot{margin-top:10px !important;font-size:12.5px !important;opacity:.7 !important}
.rv-admin-done{width:64px;height:64px;border-radius:50%;display:grid;place-items:center;font-size:32px;font-weight:800;background:var(--tour-acc,#111);color:var(--tour-acc-ink,#fff);margin:6px 0 12px}
.rv-picker .rv-tour-designs a{padding:12px}
.rv-sw-lbl{cursor:pointer}
[data-rv="notify"].is-on{position:relative}
[data-rv="notify"].is-on::after{content:"";position:absolute;top:6px;right:6px;width:8px;height:8px;border-radius:50%;background:#3ddc97;box-shadow:0 0 0 2px currentColor}
.rv-load{position:fixed;left:50%;bottom:calc(18px + env(safe-area-inset-bottom));transform:translate(-50%,12px);z-index:92;padding:8px 14px;border-radius:99px;background:#111d;color:#fff;font:600 12.5px/1.2 var(--tour-font,system-ui,sans-serif);backdrop-filter:blur(10px);opacity:0;pointer-events:none;transition:opacity .25s,transform .25s;white-space:nowrap}
.rv-load.on{opacity:1;transform:translate(-50%,0)}
.rv-load.ok{background:#1f9d63e6}.rv-load.warn{background:#b4531de6}
.is-fs .rv-load{bottom:auto;top:calc(70px + env(safe-area-inset-top))}
.rv-noscroll,.rv-noscroll body{overflow:hidden !important}
.rv-fs{position:fixed;inset:0;z-index:88;background:#000;display:none;color:#fff;font-family:var(--tour-font,system-ui,sans-serif);touch-action:none;user-select:none;-webkit-user-select:none}
.rv-fs.is-on{display:block}
.rv-fs-video{position:absolute;inset:0;display:grid;place-items:center}
.rv-fs-video video{position:static !important;inset:auto !important;width:100% !important;height:100% !important;max-width:none !important;object-fit:contain !important;border-radius:0 !important;filter:none !important;transform:none !important;animation:none !important}
.rv-fs-ui{position:absolute;inset:0;opacity:0;pointer-events:none;transition:opacity .25s}
.rv-fs.show .rv-fs-ui,.rv-fs.composing .rv-fs-ui,.rv-fs.list-open .rv-fs-ui{opacity:1;pointer-events:auto}
.rv-fs.show .rv-fs-ui::before{content:"";position:absolute;inset:0;background:linear-gradient(#000a,transparent 22%,transparent 62%,#000c);pointer-events:none}
.rv-fs-ui > *{position:absolute}
.rv-fs button{font:inherit;color:#fff;background:none;border:0;cursor:pointer;-webkit-tap-highlight-color:transparent}
.rv-fs-top{left:0;right:0;top:0;display:flex;align-items:center;gap:12px;padding:calc(12px + env(safe-area-inset-top)) max(14px,env(safe-area-inset-right)) 12px max(14px,env(safe-area-inset-left))}
.rv-fs-x{width:44px;height:44px;border-radius:50%;background:#ffffff26;font-size:18px;flex:none;backdrop-filter:blur(8px)}
.rv-fs-title{flex:1;min-width:0;display:flex;flex-direction:column;text-shadow:0 1px 8px #0008}
.rv-fs-title b{font-size:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rv-fs-title span{font-size:12.5px;opacity:.8}
.rv-fs-status{padding:8px 12px;border-radius:99px;font-size:12.5px !important;font-weight:700 !important;background:#ffffff26 !important;backdrop-filter:blur(8px);flex:none}
.rv-fs-status[data-estado=cambios]{background:#ff6a3d !important}.rv-fs-status[data-estado=aprobado]{background:#2fbf7a !important}.rv-fs-status[data-estado=pendiente]{background:#c9971a !important}
.rv-fs-arrow{left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:8px;padding:8px 16px;border-radius:99px;background:#0000004d;backdrop-filter:blur(8px);font-size:12.5px !important;font-weight:600 !important;max-width:80vw}
.rv-fs-arrow span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:56vw;opacity:.85}
.rv-fs-arrow.up{top:calc(76px + env(safe-area-inset-top))}
.rv-fs-arrow.down{bottom:calc(176px + env(safe-area-inset-bottom))}
.rv-fs-arrow:disabled{opacity:.25}
.rv-fs-center{left:50%;top:50%;transform:translate(-50%,-50%);display:flex;align-items:center;gap:34px}
.rv-fs-center button{position:relative;display:grid;place-items:center;width:56px;height:56px;border-radius:50%;background:#0000004d;backdrop-filter:blur(8px)}
.rv-fs-center small{position:absolute;font-size:9.5px;font-weight:800;top:21px}
.rv-fs-center .rv-fs-play{width:80px;height:80px;background:#ffffff2e}
.rv-fs .i-pause,.is-playing .rv-fs .i-play{display:none}.is-playing .rv-fs .i-pause{display:block}
.rv-fs .i-muted,.is-muted .rv-fs .i-vol{display:none}.is-muted .rv-fs .i-muted{display:block}
.rv-fs-bottom{left:0;right:0;bottom:0;padding:0 max(16px,env(safe-area-inset-right)) calc(14px + env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left))}
.rv-fs-time{display:flex;justify-content:space-between;font:600 12.5px var(--tour-mono,ui-monospace,monospace);opacity:.9;margin-bottom:2px}
.rv-fs-tl{position:relative;height:34px;cursor:pointer;touch-action:none}
.rv-fs-track{position:absolute;left:0;right:0;top:15px;height:5px;border-radius:5px;background:#ffffff40;overflow:hidden}
.rv-fs-track [data-rv=buffer]{position:absolute;inset:0 auto 0 0;background:#ffffff40}
.rv-fs-track [data-rv=progress]{position:absolute;inset:0 auto 0 0;background:var(--tour-acc,#fff)}
.rv-fs-head{position:absolute;top:9px;width:17px;height:17px;margin-left:-8px;border-radius:50%;background:#fff;box-shadow:0 0 0 4px #ffffff40;pointer-events:none}
.rv-fs-tl [data-rv=markers]{position:absolute;inset:0}
.rv-fs-tl .rv-tl-mark{position:absolute;top:2px;width:11px;height:11px;margin-left:-5px;border-radius:50%;background:#ffd166;border:2px solid #000;transform:none;padding:0}
.rv-fs-row{display:flex;align-items:center;gap:8px;margin-top:8px}
.rv-fs-cbtn{flex:1;height:50px;border-radius:16px;background:var(--tour-acc,#fff) !important;color:var(--tour-acc-ink,#000) !important;font-weight:800 !important;font-size:15px !important}
.rv-fs-cbtn span{font:700 12px var(--tour-mono,ui-monospace,monospace);opacity:.8;margin-left:4px}
.rv-fs-pill{height:50px;min-width:50px;padding:0 12px;border-radius:16px;background:#ffffff26 !important;backdrop-filter:blur(8px);font-weight:700 !important;display:grid;place-items:center}
.rv-fs-hud{position:absolute;left:50%;top:38%;transform:translate(-50%,-50%);display:flex;flex-direction:column;align-items:center;gap:4px;padding:12px 20px;border-radius:16px;background:#000a;opacity:0;transition:opacity .2s;pointer-events:none;z-index:2}
.is-scrubbing .rv-fs-hud{opacity:1}
.rv-fs-hud b{font:700 30px var(--tour-mono,ui-monospace,monospace)}
.rv-fs-hud span{font-weight:700;color:var(--tour-acc,#fff)}
.rv-fs-composer{left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));display:none;align-items:center;gap:8px;padding:8px;border-radius:18px;background:#16161cf2;box-shadow:0 10px 40px #000a}
.rv-fs.composing .rv-fs-composer{display:flex}
.rv-fs.composing .rv-fs-bottom,.rv-fs.composing .rv-fs-center,.rv-fs.composing .rv-fs-arrow{display:none}
.rv-fs-ct{font:700 12px var(--tour-mono,ui-monospace,monospace);padding:6px 8px;border-radius:8px;background:var(--tour-acc,#fff);color:var(--tour-acc-ink,#000);flex:none}
.rv-fs-composer input{flex:1;min-width:0;height:42px;border:0;outline:none;background:transparent;color:#fff;font:500 16px var(--tour-font,system-ui)}
.rv-fs-composer button[type=submit]{height:40px;padding:0 14px;border-radius:12px;background:#fff !important;color:#000 !important;font-weight:800 !important}
.rv-fs-composer [data-fs=cancel]{width:36px;height:40px;opacity:.7}
.rv-fs-list{left:0;right:0;bottom:0;max-height:55%;display:none;flex-direction:column;border-radius:22px 22px 0 0;background:#16161cf5;padding:14px 16px calc(14px + env(safe-area-inset-bottom));z-index:3}
.rv-fs.list-open .rv-fs-list{display:flex}
.rv-fs.list-open .rv-fs-bottom{display:none}
.rv-fs-list-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px}
.rv-fs-list-head button{opacity:.7;font-size:14px !important}
.rv-fs-list [data-rv=fs-comments]{overflow:auto;display:flex;flex-direction:column;gap:6px}
.rv-fs-c{display:flex !important;gap:10px;text-align:left;padding:10px 12px !important;border-radius:12px;background:#ffffff12 !important}
.rv-fs-c b{font:700 12px var(--tour-mono,ui-monospace,monospace);color:var(--tour-acc,#fff);flex:none;padding-top:2px}
.rv-fs-c span{font-size:14px;line-height:1.4}
.rv-fs-c.is-now{background:#ffffff26 !important}
.rv-fs-empty{opacity:.7;font-size:14px;margin:8px 0}
@media (min-width:900px){.rv-fs-bottom{left:50%;transform:translateX(-50%);width:min(760px,92vw)}.rv-fs-arrow.down{bottom:150px}}
@media (prefers-reduced-motion:reduce){.rv-tour-hole,.rv-tour-card,.rv-ptr{transition:none;animation:none}}
`;
  function injectCSS() { if (document.getElementById('rv-base-css')) return; const st = document.createElement('style'); st.id = 'rv-base-css'; st.textContent = BASE_CSS; document.head.prepend(st); }

  /* ======================================================================
     ReviewApp
     ====================================================================== */
  function mount(opts) {
    injectCSS();
    const root = typeof opts.root === 'string' ? $(opts.root) : (opts.root || $('[data-rv-root]'));
    const T = opts.templates || {};
    const el = (name) => $(`[data-rv="${name}"]`, root);
    const els = (name) => $$(`[data-rv="${name}"]`, root);

    const video = el('video');
    const stage = el('stage') || video;

    /* ---------- capa de pantalla completa (al dar play) ---------- */
    const I = {
      play: '<svg class="i-play" width="34" height="34" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4l13 8-13 8z"/></svg><svg class="i-pause" width="34" height="34" viewBox="0 0 24 24" fill="currentColor"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>',
      back: '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>',
      fwd: '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg>',
      up: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M6 15l6-6 6 6"/></svg>',
      down: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M6 9l6 6 6-6"/></svg>',
      vol: '<svg class="i-vol" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor"/><path d="M16 9a4 4 0 010 6"/></svg><svg class="i-muted" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor"/><path d="M17 9l5 6M22 9l-5 6"/></svg>'
    };
    const fs = document.createElement('div');
    fs.className = 'rv-fs'; fs.setAttribute('aria-hidden', 'true');
    fs.innerHTML = `<div class="rv-fs-video"></div>
      <div class="rv-fs-hud"><b data-rv="hud-time">00:00.0</b><span data-rv="hud-delta">+0.0s</span></div>
      <div class="rv-fs-ui">
        <div class="rv-fs-top">
          <button type="button" class="rv-fs-x" data-fs="close" aria-label="Salir de pantalla completa">✕</button>
          <div class="rv-fs-title"><b data-rv="title"></b><span><span data-rv="fs-code"></span> · <span data-rv="index"></span> de <span data-rv="total"></span></span></div>
          <button type="button" class="rv-fs-status" data-fs="status" data-rv="status" title="Cambiar estado">Por revisar</button>
        </div>
        <button type="button" class="rv-fs-arrow up" data-rv="prev" aria-label="Video anterior">${I.up}<span data-rv="prev-name"></span></button>
        <button type="button" class="rv-fs-arrow down" data-rv="next" aria-label="Video siguiente"><span data-rv="next-name"></span>${I.down}</button>
        <div class="rv-fs-center">
          <button type="button" data-fs="back10" aria-label="Retroceder 10 segundos">${I.back}<small>10</small></button>
          <button type="button" class="rv-fs-play" data-rv="play" aria-label="Reproducir o pausar">${I.play}</button>
          <button type="button" data-fs="fwd10" aria-label="Adelantar 10 segundos">${I.fwd}<small>10</small></button>
        </div>
        <div class="rv-fs-bottom">
          <div class="rv-fs-time"><span data-rv="current">00:00</span><span data-rv="duration">00:00</span></div>
          <div class="rv-fs-tl" data-rv="timeline"><div class="rv-fs-track"><div data-rv="buffer"></div><div data-rv="progress"></div></div><div data-rv="markers"></div><div class="rv-fs-head" data-rv="playhead"></div></div>
          <div class="rv-fs-row">
            <button type="button" class="rv-fs-cbtn" data-fs="comment">＋ Comentar <span data-rv="comment-btn-time">00:00</span></button>
            <button type="button" class="rv-fs-pill" data-rv="speed" aria-label="Velocidad">1×</button>
            <button type="button" class="rv-fs-pill" data-rv="mute" aria-label="Sonido">${I.vol}</button>
            <button type="button" class="rv-fs-pill" data-fs="list" aria-label="Ver comentarios">💬 <span data-rv="ccount">0</span></button>
          </div>
        </div>
        <div class="rv-fs-list"><div class="rv-fs-list-head"><b>Comentarios</b><button type="button" data-fs="list">Cerrar</button></div><div data-rv="fs-comments"></div></div>
        <form class="rv-fs-composer"><span class="rv-fs-ct">00:00</span><input type="text" enterkeyhint="send" placeholder="Escribe tu comentario…" aria-label="Comentario"><button type="submit">Guardar</button><button type="button" data-fs="cancel" aria-label="Cancelar">✕</button></form>
      </div>`;
    root.appendChild(fs);
    let fsOn = false, fsPh = null, fsPushed = false, fsDraft = null;
    const fsBox = fs.querySelector('.rv-fs-video');
    function fsShowUI(on) { fs.classList.toggle('show', on); }
    function enterFs() {
      if (fsOn || opts.fullscreenOnPlay === false || document.querySelector('.rv-tour')) return;
      fsOn = true;
      fsPh = document.createComment('video');
      video.parentNode.insertBefore(fsPh, video);
      fsBox.appendChild(video);                       // mover en el mismo instante no pausa el video
      fs.classList.add('is-on'); fs.setAttribute('aria-hidden', 'false');
      root.classList.add('is-fs'); document.documentElement.classList.add('rv-noscroll');
      fsShowUI(true); clearTimeout(fsShowUI.t); fsShowUI.t = setTimeout(() => { if (!video.paused) fsShowUI(false); }, 2200);
      const req = fs.requestFullscreen || fs.webkitRequestFullscreen;
      if (req && !/iPhone|iPad|iPod/.test(navigator.userAgent)) { try { const r = req.call(fs); if (r && r.catch) r.catch(() => {}); } catch (_) {} }
      try { history.pushState({ rvfs: 1 }, '', location.href); fsPushed = true; } catch (_) {}
    }
    function exitFs(fromHistory) {
      if (!fsOn) return;
      fsOn = false; fsCancelComment(); fs.classList.remove('list-open');
      if (fsPh && fsPh.parentNode) { fsPh.parentNode.insertBefore(video, fsPh); fsPh.remove(); }
      fs.classList.remove('is-on', 'show'); fs.setAttribute('aria-hidden', 'true');
      root.classList.remove('is-fs'); document.documentElement.classList.remove('rv-noscroll');
      video.pause();
      if (document.fullscreenElement || document.webkitFullscreenElement) { try { (document.exitFullscreen || document.webkitExitFullscreen).call(document); } catch (_) {} }
      if (fsPushed && !fromHistory) { fsPushed = false; try { history.back(); } catch (_) {} }
      fsPushed = false;
    }
    addEventListener('popstate', () => { if (fsOn) exitFs(true); });
    document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && fsOn) exitFs(); });
    video.addEventListener('play', () => { if (!isDesktop()) enterFs(); }); // en computador no se abre pantalla completa sola (se puede con F)
    // tocar = mostrar/ocultar controles · deslizar ⟷ = recorrer · deslizar ↕ = cambiar de video
    let fg = null;
    fs.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button, input, form, .rv-fs-tl, .rv-fs-list')) return;
      fg = { x: e.clientX, y: e.clientY, last: e.clientX, axis: null, id: e.pointerId };
    });
    fs.addEventListener('pointermove', (e) => {
      if (!fg || e.pointerId !== fg.id) return;
      const dx = e.clientX - fg.x, dy = e.clientY - fg.y;
      if (!fg.axis && Math.hypot(dx, dy) > 10) { fg.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'; try { fs.setPointerCapture(e.pointerId); } catch (_) {} }
      if (fg.axis === 'x') { scrubBy(((e.clientX - fg.last) / (fs.clientWidth || 400)) * clamp(video.duration || 60, 10, 90)); fg.last = e.clientX; }
    });
    const fsEnd = (e) => {
      if (!fg) return; const g = fg; fg = null;
      if (!g.axis && e.type === 'pointerup') { fsShowUI(!fs.classList.contains('show')); fs.classList.remove('list-open'); return; }
      if (g.axis === 'y') { const dy = e.clientY - g.y; if (Math.abs(dy) > 70) (dy < 0 ? next() : prev()); }
    };
    fs.addEventListener('pointerup', fsEnd); fs.addEventListener('pointercancel', fsEnd);
    fs.addEventListener('wheel', (e) => {
      if (e.target.closest('.rv-fs-list')) return;
      e.preventDefault();
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) scrubBy((e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * secPerPx());
      else if (Math.abs(e.deltaY) > 40 && Date.now() > (fs.wl || 0)) { fs.wl = Date.now() + 700; e.deltaY > 0 ? next() : prev(); }
    }, { passive: false });
    // comentar dentro de pantalla completa
    const fsForm = fs.querySelector('.rv-fs-composer'), fsInput = fsForm.querySelector('input');
    function fsComment() {
      fsDraft = video.currentTime; video.pause();
      fs.querySelector('.rv-fs-ct').textContent = fmt(fsDraft);
      fs.classList.add('composing'); fsShowUI(true);
      setTimeout(() => fsInput.focus(), 30);
    }
    function fsCancelComment() { fsDraft = null; fs.classList.remove('composing'); fsInput.value = ''; fsInput.blur(); }
    fsForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const t = fsInput.value.trim(); if (!t) return fsInput.focus();
      addComment(t, fsDraft ?? video.currentTime); fsCancelComment();
      toast('Comentario guardado');
    });
    fsInput.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') fsCancelComment(); });
    fs.addEventListener('click', (e) => {
      const b = e.target.closest('[data-fs]'); if (!b) return;
      e.stopPropagation();
      switch (b.dataset.fs) {
        case 'close': return exitFs();
        case 'back10': return seek(video.currentTime - 10);
        case 'fwd10': return seek(video.currentTime + 10);
        case 'comment': return fsComment();
        case 'cancel': return fsCancelComment();
        case 'list': return fs.classList.toggle('list-open');
        case 'status': { const order = ['pendiente', 'cambios', 'aprobado']; const v = api.current; return setStatus(order[(order.indexOf(v.estado || 'pendiente') + 1) % 3]); }
      }
    }, true);

    const state = { all: [], group: '', videos: [], comments: [], index: 0, draftTime: null, scrubbing: false, wasPlaying: false };
    let toastTimer = null;

    const api = {
      state, fmt, esc, timeAgo, ESTADOS, hashHue,
      get current() { return state.videos[state.index]; },
      commentsFor(id) { return state.comments.filter((c) => c.videoId === id).sort((a, b) => a.t - b.t); },
      select, next, prev, addComment, deleteComment, setStatus, seek, togglePlay, startComposing, cancelComposing,
      markersHTML, thumbStyle, toast, render, progName, numLabel
    };

    /* ----- helpers de plantilla ----- */
    function thumbStyle(v) {
      const img = v.miniatura || v.thumb;
      const hue = hashHue(v.nombre);
      const grad = `linear-gradient(135deg,hsl(${hue} 70% 45%),hsl(${(hue + 60) % 360} 70% 25%))`;
      return img ? `background-image:url('${esc(img)}'),${grad}` : `background-image:${grad}`;
    }
    // Numeración completa del video: "2-3" (semana-número), "S1" si no tiene número
    function numLabel(v, i) {
      if (v.semana != null && v.semana !== '') return v.num != null && v.num !== '' ? `${v.semana}-${v.num}` : `S${v.semana}`;
      return String((i ?? 0) + 1).padStart(2, '0');
    }
    function markersHTML(v, cls = 'rv-mark') {
      if (!v.duracion) return '';
      return api.commentsFor(v.id)
        .map((c) => `<i class="${cls}" style="left:${clamp((c.t / v.duracion) * 100, 0, 100).toFixed(2)}%"></i>`)
        .join('');
    }

    /* ----- render ----- */
    function renderPlaylist() {
      const box = el('playlist');
      if (!box || !T.playlistItem) return;
      box.innerHTML = state.videos.map((v, i) => T.playlistItem(v, i, api)).join('');
      const active = $('.is-active', box) || $(`[data-select="${state.index}"]`, box);
      if (active) scrollWithin(box, active);
    }
    function renderComments() {
      const v = api.current; if (!v) return;
      const list = api.commentsFor(v.id);
      const box = el('comments');
      if (box) box.innerHTML = list.length ? list.map((c, i) => T.comment(c, i, api)).join('') : (T.empty ? T.empty(api) : '');
      els('ccount').forEach((n) => (n.textContent = list.length));
      root.classList.toggle('has-comments', list.length > 0);
      const d = video.duration || v.duracion;
      els('markers').forEach((mk) => {
        mk.innerHTML = d ? list.map((c) =>
          `<button type="button" class="rv-tl-mark" style="left:${clamp((c.t / d) * 100, 0, 100)}%" data-seek="${c.t}" aria-label="Ir al comentario en ${fmt(c.t)}" title="${fmt(c.t)} · ${esc(c.texto)}"></button>`).join('') : '';
      });
      els('fs-comments').forEach((box) => {
        box.innerHTML = list.length ? list.map((c) => `<button type="button" class="rv-fs-c" data-seek="${c.t}" data-cid="${c.id}" data-t="${c.t}"><b>${fmt(c.t)}</b><span>${esc(c.texto)}</span></button>`).join('')
          : '<p class="rv-fs-empty">Sin comentarios todavía. Toca «Comentar» para dejar el primero.</p>';
      });
      highlightNow();
    }
    function renderMeta() {
      const v = api.current; if (!v) return;
      els('title').forEach((n) => (n.textContent = v.nombre));
      els('desc').forEach((n) => (n.textContent = v.descripcion || ''));
      els('index').forEach((n) => (n.textContent = String(state.index + 1).padStart(2, '0')));
      els('fs-code').forEach((n) => (n.textContent = v.programa ? `${v.programa} ${numLabel(v, state.index)}` : numLabel(v, state.index)));
      els('total').forEach((n) => (n.textContent = String(state.videos.length).padStart(2, '0')));
      els('status').forEach((n) => { n.textContent = (ESTADOS[v.estado] || ESTADOS.pendiente).label; n.dataset.estado = v.estado || 'pendiente'; });
      $$('[data-rv-status]', root).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.rvStatus === (v.estado || 'pendiente'))));
      const pv = state.videos[state.index - 1], nv = state.videos[state.index + 1];
      els('prev').forEach((b) => { b.disabled = !pv; b.title = pv ? `Anterior: ${pv.nombre}` : 'Es el primero'; });
      els('next').forEach((b) => { b.disabled = !nv; b.title = nv ? `Siguiente: ${nv.nombre}` : 'Es el último'; });
      els('prev-name').forEach((n) => (n.textContent = pv ? pv.nombre : '—'));
      els('next-name').forEach((n) => (n.textContent = nv ? nv.nombre : '—'));
      document.title = `${v.nombre} · Revisión`;
    }
    /* ----- programa / semana (desplegable) ----- */
    function groupsOf(list) {
      const g = {};
      list.forEach((v) => { if (!v.grupo) return; (g[v.grupo] = g[v.grupo] || { grupo: v.grupo, programa: v.programa, semana: v.semana, n: 0 }).n++; });
      return Object.values(g).sort((a, b) => (progOrder(a.programa) - progOrder(b.programa)) || a.programa.localeCompare(b.programa) || a.semana - b.semana);
    }
    function renderGroups() {
      const gs = groupsOf(state.all);
      els('group').forEach((sel) => {
        const progs = [...new Set(gs.map((g) => g.programa))];
        sel.innerHTML = `<option value="">Todos los videos (${state.all.length})</option>` + progs.map((p) =>
          `<optgroup label="${esc(progName(p))}">` + gs.filter((g) => g.programa === p).map((g) =>
            `<option value="${esc(g.grupo)}">${esc(g.grupo)} · Semana ${g.semana} (${g.n})</option>`).join('') + '</optgroup>').join('');
        sel.value = state.group;
        sel.closest('[data-rv-groupwrap]')?.classList.toggle('is-filtered', !!state.group);
      });
      els('group-label').forEach((n) => {
        const g = gs.find((x) => x.grupo === state.group);
        n.textContent = g ? `${progName(g.programa)} · Semana ${g.semana}` : 'Todos los videos';
      });
    }
    function applyFilter(keepId) {
      if (state.group && !state.all.some((v) => v.grupo === state.group)) state.group = '';
      state.videos = state.all.filter((v) => !state.group || v.grupo === state.group);
      const i = state.videos.findIndex((v) => v.id === keepId);
      return i;
    }
    function setGroup(g) {
      state.group = g; ls.set('rv.group', g);
      const curId = api.current && api.current.id;
      const i = applyFilter(curId);
      renderGroups();
      if (i >= 0) { state.index = i; render(); } else if (state.videos.length) select(0); else render();
      toast(g ? `Mostrando ${state.videos.length} video${state.videos.length === 1 ? '' : 's'} de ${g}` : `Mostrando todos (${state.videos.length})`);
    }
    root.addEventListener('change', (e) => { if (e.target.matches('[data-rv="group"]')) setGroup(e.target.value); });
    api.setGroup = setGroup;

    function render() { renderMeta(); renderPlaylist(); renderComments(); if (typeof renderFinal === 'function') renderFinal(); if (opts.onRender) opts.onRender(api); }

    function highlightNow() {
      const t = video.currentTime;
      $$('[data-cid]', root).forEach((n) => n.classList.toggle('is-now', Math.abs(parseFloat(n.dataset.t) - t) < 1.2));
    }

    function updateTime() {
      const d = video.duration || 0, t = video.currentTime || 0;
      els('current').forEach((n) => (n.textContent = fmt(t)));
      els('duration').forEach((n) => (n.textContent = fmt(d)));
      const pct = d ? (t / d) * 100 : 0;
      els('progress').forEach((n) => (n.style.width = pct + '%'));
      els('playhead').forEach((n) => (n.style.left = pct + '%'));
      if (state.draftTime == null) els('comment-btn-time').concat(els('composer-time')).forEach((n) => (n.textContent = fmt(t)));
      highlightNow();
    }
    function updateBuffer() {
      if (api.current && (full.has(api.current.id) || jobs.has(api.current.id))) return; // la barra muestra la carga completa
      const d = video.duration; if (!d || !video.buffered.length) return;
      const end = video.buffered.end(video.buffered.length - 1);
      els('buffer').forEach((n) => (n.style.width = (end / d) * 100 + '%'));
    }

    /* ----- acciones ----- */
    /* ---------- carga completa del video (navegación lateral fluida) ---------- */
    const full = new Map();     // id -> objectURL del video completo en memoria
    const jobs = new Map();     // id -> { ctrl, pct }
    const chip = document.createElement('div');
    chip.className = 'rv-load'; chip.setAttribute('aria-live', 'polite');
    root.appendChild(chip);
    function setChip(text, cls) { chip.textContent = text; chip.className = 'rv-load ' + (cls || ''); }
    function loadState() {
      const v = api.current; if (!v) return;
      const j = jobs.get(v.id);
      if (full.has(v.id)) { setChip('', ''); els('buffer').forEach((n) => (n.style.width = '100%')); }
      else if (j) { setChip(`Cargando video completo · ${j.pct}%`, 'on'); els('buffer').forEach((n) => (n.style.width = j.pct + '%')); }
    }
    function keepCache() {
      const keep = new Set([api.current && api.current.id, state.videos[state.index + 1] && state.videos[state.index + 1].id]);
      while (full.size > Math.max(1, CFG.preloadKeep)) {
        const old = [...full.keys()].find((id) => !keep.has(id)); if (!old) break;
        URL.revokeObjectURL(full.get(old)); full.delete(old);
      }
      jobs.forEach((j, id) => { if (!keep.has(id)) { j.ctrl.abort(); jobs.delete(id); } });
    }
    async function preload(v) {
      if (!CFG.preloadFull || !v || v.local || full.has(v.id) || jobs.has(v.id)) return;
      const src = normalizeUrl(v.url); if (!src || src.startsWith('blob:')) return;
      const ctrl = new AbortController(), job = { ctrl, pct: 0 };
      jobs.set(v.id, job); loadState();
      try {
        const r = await fetch(src, { signal: ctrl.signal });
        if (!r.ok || !r.body) throw new Error('HTTP ' + r.status);
        const total = Number(r.headers.get('Content-Length')) || Number(v.size) || 0;
        const reader = r.body.getReader(), parts = []; let got = 0, last = 0;
        for (;;) {
          const { done, value } = await reader.read(); if (done) break;
          parts.push(value); got += value.length;
          if (total) { job.pct = Math.min(99, Math.floor((got / total) * 100)); if (job.pct !== last) { last = job.pct; if (api.current === v) loadState(); } }
        }
        const url = URL.createObjectURL(new Blob(parts, { type: r.headers.get('Content-Type') || 'video/mp4' }));
        full.set(v.id, url); jobs.delete(v.id);
        if (api.current === v) swapToFull(v);
        keepCache();
        // después, el siguiente de la lista
        const nx = state.videos[state.index + 1];
        if (CFG.preloadNext && api.current === v && nx) preload(nx);
      } catch (e) {
        jobs.delete(v.id);
        if (e.name !== 'AbortError' && api.current === v) { setChip('Navegación normal (no se pudo cargar completo)', 'on warn'); setTimeout(() => setChip('', ''), 3500); }
      }
    }
    function swapToFull(v) {
      const url = full.get(v.id); if (!url || video.src === url) return;
      const t = video.currentTime, playing = !video.paused, rate = video.playbackRate;
      video.src = url;
      video.addEventListener('loadedmetadata', () => {
        video.currentTime = t; video.playbackRate = rate;
        if (playing) video.play().catch(() => {});
      }, { once: true });
      setChip('✓ Listo para navegar fluido', 'on ok'); setTimeout(() => { if (api.current === v) setChip('', ''); }, 2500);
      els('buffer').forEach((n) => (n.style.width = '100%'));
    }
    /* ----- descargar comentarios (CSV que abre en Excel/Sheets) ----- */
    function exportComments() {
      const order = new Map(state.all.map((v, i) => [v.id, i]));
      const byId = new Map(state.all.map((v, i) => [v.id, { v, i }]));
      const name = (c) => {
        const x = byId.get(c.videoId);
        return x ? (x.v.programa ? `${x.v.programa} ${numLabel(x.v, x.i)} · ` : '') + x.v.nombre : (c.videoNombre || c.videoId);
      };
      const list = state.comments.slice().sort((a, b) => ((order.get(a.videoId) ?? 1e9) - (order.get(b.videoId) ?? 1e9)) || (a.t - b.t));
      if (!list.length) return toast('Todavía no hay comentarios para descargar');
      const q = (x) => '"' + String(x == null ? '' : x).replace(/"/g, '""') + '"';
      const fecha = (iso) => { const d = new Date(iso); return isNaN(d) ? (iso || '') : d.toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' }); };
      const lines = [['Video', 'Tiempo (min:seg)', 'Comentario', 'Autor', 'Fecha', 'Estado'].map(q).join(';')]
        .concat(list.map((c) => [name(c), fmt(c.t), c.texto, c.autor, fecha(c.fecha), c.estado || 'abierto'].map(q).join(';')));
      const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
      const fname = `Comentarios_${new Date().toISOString().slice(0, 10)}.csv`;
      const file = typeof File === 'function' ? new File([blob], fname, { type: 'text/csv' }) : null;
      if (file && navigator.canShare && navigator.canShare({ files: [file] }) && /Android|iPhone|iPad/i.test(navigator.userAgent)) {
        navigator.share({ files: [file], title: 'Comentarios de revisión' }).catch(() => {});
      } else {
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fname;
        document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
      }
      toast(`Descargando ${list.length} comentarios`);
    }

    function qualityLabel() {
      const m = qualityMode(), auto = qualityPref() === 'auto';
      const txt = m === 'original' ? 'Calidad: original' : 'Calidad: liviana';
      document.querySelectorAll('[data-rv="quality"]').forEach((b) => {
        b.textContent = '🎞 ' + txt + (auto ? ' (auto)' : '');
        b.title = m === 'original' ? 'Toca para usar los videos livianos (cargan más rápido)' : 'Toca para ver los videos grandes en calidad original';
      });
    }
    function toggleQuality() {
      const next = qualityMode() === 'original' ? 'liviano' : 'original';
      ls.set('rv.quality', next === 'liviano' ? 'auto' : next);
      const t = video.currentTime, playing = !video.paused, cur = api.current;
      jobs.forEach((j) => j.ctrl.abort()); jobs.clear();
      full.forEach((u) => URL.revokeObjectURL(u)); full.clear();
      applyQuality(state.all); qualityLabel();
      if (cur) {
        select(state.index);
        video.addEventListener('loadedmetadata', () => { video.currentTime = t; if (playing) video.play().catch(() => {}); }, { once: true });
      }
      toast(next === 'original' ? 'Ahora ves los videos grandes (calidad original)' : 'Ahora ves los videos livianos');
    }
    qualityLabel();
    api.quality = () => ({ modo: qualityMode(), preferencia: qualityPref(), computador: isDesktop() });
    api.preloadInfo = () => ({ completos: [...full.keys()], cargando: [...jobs].map(([id, j]) => [id, j.pct]) });

    function select(i, { autoplay = false } = {}) {
      if (i < 0 || i >= state.videos.length) return;
      cancelComposing();
      state.index = i;
      const v = api.current;
      root.classList.add('is-loading');
      video.src = full.get(v.id) || normalizeUrl(v.url);
      setChip('', ''); keepCache(); preload(v);
      if (!full.has(v.id)) loadState();
      if (v.miniatura || v.thumb) video.poster = v.miniatura || v.thumb; else video.removeAttribute('poster');
      video.load();
      if (autoplay || fsOn) video.play().catch(() => {});
      try { history.replaceState(null, '', '#' + encodeURIComponent(v.id)); } catch (e) {}
      render(); updateTime();
      root.dispatchEvent(new CustomEvent('rv:select', { detail: { index: i, video: v } }));
    }
    function next() { if (state.index < state.videos.length - 1) select(state.index + 1); else toast('Es el último video'); }
    function prev() { if (state.index > 0) select(state.index - 1); else toast('Es el primer video'); }
    function seek(t) { if (!isFinite(video.duration)) return; video.currentTime = clamp(t, 0, video.duration); updateTime(); }
    function togglePlay() { if (video.paused) video.play().catch(() => {}); else video.pause(); }

    function startComposing() {
      if (state.draftTime == null) state.draftTime = video.currentTime;
      video.pause();
      root.classList.add('is-composing');
      els('composer-time').forEach((n) => (n.textContent = fmt(state.draftTime)));
      els('comment-btn-time').forEach((n) => (n.textContent = fmt(state.draftTime)));
      const input = el('composer-input');
      if (input && document.activeElement !== input) setTimeout(() => input.focus(), 20);
    }
    function cancelComposing() {
      state.draftTime = null;
      root.classList.remove('is-composing');
      const input = el('composer-input'); if (input) { input.value = ''; input.blur(); }
      updateTime();
    }

    function addComment(texto, t) {
      texto = String(texto || '').trim(); if (!texto) return;
      const v = api.current;
      const c = { id: uid(), videoId: v.id, videoNombre: (v.programa ? `${v.programa} ${numLabel(v, state.index)} · ` : '') + v.nombre, grupo: v.grupo || '', t: Math.round((t ?? video.currentTime) * 10) / 10, texto, autor: CFG.author || getAuthor(), fecha: new Date().toISOString(), local: !!v.local };
      state.comments.push(c);
      persist(); render();
      Store.post({ action: 'add', comment: c }).then((r) => { if (r && r.queued) toast('Sin conexión: el comentario se enviará solo al volver internet'); }).catch(() => {});
      flash(c.id);
      setTimeout(() => checkHalf(v), 2600);
      return c;
    }
    function deleteComment(id) {
      const i = state.comments.findIndex((c) => c.id === id); if (i < 0) return;
      const [c] = state.comments.splice(i, 1);
      persist(); render();
      Store.post({ action: 'delete', id }).catch(() => {});
      toast(`Comentario en ${fmt(c.t)} borrado`, {
        label: 'Deshacer',
        fn: () => { state.comments.push(c); persist(); render(); Store.post({ action: 'add', comment: c }).catch(() => {}); flash(c.id); }
      });
    }
    function setStatus(estado) {
      const v = api.current; v.estado = estado;
      Store.saveStatus(v.id, estado);
      Store.post({ action: 'status', videoId: v.id, estado, nombre: v.nombre, url: v.url && v.url.includes('googleapis') ? `https://drive.google.com/file/d/${v.id}/view` : v.url }).catch(() => {});
      render();
      toast(`${v.nombre}: ${ESTADOS[estado].label}`);
    }
    function persist() { Store.saveLocal(state.comments); }
    function flash(id) {
      requestAnimationFrame(() => { const n = $(`[data-cid="${id}"]`, root); if (n) { n.classList.add('is-new'); scrollWithin(el('comments'), n, true); setTimeout(() => n.classList.remove('is-new'), 1600); } });
    }
    function getAuthor() {
      const who = ls.get('rv.who', '');
      if (who === 'leandro') return 'Leandro';
      return ls.get('rv.author', '') || 'Revisor';
    }
    /* Bienvenida (solo la primera vez): avisa que hay 3 diseños */
    function welcome() {
      return new Promise((done) => {
        if (ls.get('rv.welcome', false)) return done();
        const d = DESIGNS.find((x) => x.n === opts.design) || DESIGNS[0];
        const ov = document.createElement('div');
        ov.className = 'rv-tour rv-who rv-welcome';
        ov.innerHTML = `<div class="rv-tour-hole" style="left:50%;top:50%;width:0;height:0;outline-width:0"></div>
          <div class="rv-tour-card" role="dialog" aria-modal="true" aria-label="Bienvenida">
            <h3>Bienvenido a Revisión de videos</h3>
            <p>Estás viendo el diseño <b>${d.n} · ${d.name}</b>. La app tiene <b>3 diseños</b> y puedes cambiarlo cuando quieras con los botones <b>1 · 2 · 3</b> de arriba o en <b>Menú → Cambiar diseño</b>. Tus comentarios y avisos se mantienen en los tres. Para ver cómo funciona, toca <b>Tutorial</b> arriba.</p>
            ${designList()}
            <button type="button" class="rv-big" data-close>Cerrar</button></div>`;
        document.body.appendChild(ov);
        const close = () => { ls.set('rv.welcome', true); ls.set('rv.tour.intro', true); ov.remove(); done(); };
        ov.querySelector('[data-close]').addEventListener('click', close);
        ov.addEventListener('click', (e) => { const a = e.target.closest('a[data-design]'); if (a) { ls.set('rv.welcome', true); ls.set('rv.tour.intro', true); } });
      });
    }

    /* Solo Leandro ve el "Control de la app" */
    const isLeandro = () => ls.get('rv.who', '') === 'leandro';
    function applyRole() {
      root.classList.toggle('is-leandro', isLeandro());
      $$('[data-rv="admin"]', root).forEach((n) => { n.hidden = !isLeandro(); n.style.display = isLeandro() ? '' : 'none'; });
    }
    /* Pregunta UNA sola vez "¿Eres Leandro?". Cuando Leandro ya entró (en cualquier dispositivo), nadie más es preguntado. */
    function askWho() {
      return new Promise((done) => {
        if (ls.get('rv.who', '') || Store.leandro) return done();
        const ov = document.createElement('div');
        ov.className = 'rv-tour rv-who';
        ov.innerHTML = `<div class="rv-tour-hole" style="left:50%;top:50%;width:0;height:0;outline-width:0"></div>
          <div class="rv-tour-card" role="dialog" aria-modal="true" aria-label="Identificación">
            <h3>¿Eres Leandro?</h3><p>Solo lo preguntamos esta vez.</p>
            <button type="button" class="rv-big" data-who="leandro">Sí, soy Leandro</button>
            <button type="button" class="rv-big rv-big-alt" data-who="otro">No</button></div>`;
        document.body.appendChild(ov);
        ov.addEventListener('click', (e) => {
          const b = e.target.closest('[data-who]'); if (!b) return;
          ls.set('rv.who', b.dataset.who);
          if (b.dataset.who === 'leandro') { Store.leandro = true; Store.post({ action: 'soyLeandro', dispositivo: navigator.userAgent.slice(0, 140) }).catch(() => {}); toast('Hola, Leandro 👋'); }
          ov.remove(); done();
        });
      });
    }

    function toast(msg, action) {
      const box = el('toast'); if (!box) return;
      clearTimeout(toastTimer);
      box.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button" class="rv-toast-btn">${esc(action.label)}</button>` : ''}`;
      box.classList.add('is-on');
      if (action) $('button', box).onclick = () => { action.fn(); box.classList.remove('is-on'); };
      toastTimer = setTimeout(() => box.classList.remove('is-on'), action ? 6000 : 2400);
    }

    /* ----- scrub HUD ----- */
    let hudTimer = null, hudStart = 0;
    function showHud() {
      const hud = el('hud'); if (!hud) return;
      if (!root.classList.contains('is-scrubbing')) hudStart = video.currentTime;
      root.classList.add('is-scrubbing');
      const dt = video.currentTime - hudStart;
      els('hud-time').forEach((n) => (n.textContent = fmt(video.currentTime, true)));
      els('hud-delta').forEach((n) => (n.textContent = (dt >= 0 ? '+' : '−') + Math.abs(dt).toFixed(1) + 's'));
      clearTimeout(hudTimer);
      hudTimer = setTimeout(() => { root.classList.remove('is-scrubbing'); if (state.wasPlaying) { video.play().catch(() => {}); state.wasPlaying = false; } }, 650);
    }
    let pendingSeek = null;
    function scrubBy(sec) {
      if (!isFinite(video.duration)) return;
      if (!root.classList.contains('is-scrubbing') && !video.paused) { state.wasPlaying = true; video.pause(); }
      const base = pendingSeek ?? video.currentTime;
      pendingSeek = clamp(base + sec, 0, video.duration);
      requestAnimationFrame(() => { if (pendingSeek != null) { video.currentTime = pendingSeek; pendingSeek = null; updateTime(); showHud(); } });
    }
    const secPerPx = () => clamp((video.duration || 60) / 4000, 0.01, 0.2);

    /* Rueda / trackpad: horizontal = scrub. Vertical = scrub (por defecto) o cambiar de video (opción) */
    let vAccum = 0, vLock = 0;
    stage.addEventListener('wheel', (e) => {
      const horiz = Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey;
      if (horiz) {
        e.preventDefault();
        scrubBy((e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * secPerPx());
      } else if (opts.verticalWheel === 'navigate') {
        e.preventDefault();
        if (Date.now() < vLock) return;
        vAccum += e.deltaY;
        if (Math.abs(vAccum) > 140) { vAccum > 0 ? next() : prev(); vAccum = 0; vLock = Date.now() + 700; }
      } else if (opts.verticalWheel !== 'ignore') {
        e.preventDefault();
        scrubBy(e.deltaY * secPerPx());
      }
    }, { passive: false });

    /* Arrastre con mouse / swipe táctil: horizontal = scrub, toque corto = play/pausa */
    let drag = null;
    stage.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button, a, input, textarea, [data-rv-noscrub]')) return;
      drag = { x: e.clientX, y: e.clientY, last: e.clientX, moved: false, axis: null, id: e.pointerId };
    });
    stage.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.axis && Math.hypot(dx, dy) > 8) {
        drag.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'; drag.moved = true;
        if (drag.axis === 'x') try { stage.setPointerCapture(e.pointerId); } catch (_) {}
      }
      if (drag.axis === 'x') {
        const w = stage.clientWidth || 800;
        const span = clamp(video.duration || 60, 10, 120); // ancho completo = hasta 2 min
        scrubBy(((e.clientX - drag.last) / w) * span);
        drag.last = e.clientX;
      }
    });
    const endDrag = (e) => {
      if (!drag) return;
      const d = drag; drag = null;
      if (!d.moved && e.type === 'pointerup') togglePlay();
      else if (d.axis === 'y' && opts.verticalWheel === 'navigate') {
        const dy = e.clientY - d.y; if (Math.abs(dy) > 70) (dy < 0 ? next() : prev());
      }
    };
    stage.addEventListener('pointerup', endDrag);
    stage.addEventListener('pointercancel', endDrag);
    stage.style.touchAction = opts.verticalWheel === 'navigate' ? 'none' : 'pan-y';

    /* ----- línea de tiempo ----- */
    els('timeline').forEach((tl) => {
      let down = false;
      const at = (e) => { const r = tl.getBoundingClientRect(); seek(((e.clientX - r.left) / r.width) * (video.duration || 0)); };
      tl.addEventListener('pointerdown', (e) => { if (e.target.closest('[data-seek]')) return; down = true; tl.setPointerCapture(e.pointerId); at(e); root.classList.add('is-seeking'); });
      tl.addEventListener('pointermove', (e) => {
        const r = tl.getBoundingClientRect(); const p = clamp((e.clientX - r.left) / r.width, 0, 1);
        tl.style.setProperty('--hover', p * 100 + '%');
        tl.dataset.hoverTime = fmt(p * (video.duration || 0));
        $$('[data-rv="hover-time"]', tl).forEach((n) => (n.textContent = tl.dataset.hoverTime));
        if (down) at(e);
      });
      tl.addEventListener('pointerup', () => { down = false; root.classList.remove('is-seeking'); });
      tl.setAttribute('role', 'slider');
      tl.setAttribute('aria-label', 'Línea de tiempo');
      tl.tabIndex = 0;
    });

    /* ----- clicks delegados ----- */
    root.addEventListener('click', (e) => {
      const t = e.target.closest('[data-seek],[data-delete],[data-select],[data-rv-status],button[data-rv],a[data-rv]');
      if (!t || !root.contains(t)) return;
      if (t.dataset.delete) { e.stopPropagation(); return deleteComment(t.dataset.delete); }
      if (t.dataset.seek != null && t.dataset.seek !== '') { seek(parseFloat(t.dataset.seek)); return; }
      if (t.dataset.select != null) { select(parseInt(t.dataset.select, 10)); return; }
      if (t.dataset.rvStatus) return setStatus(t.dataset.rvStatus);
      switch (t.dataset.rv) {
        case 'play': return togglePlay();
        case 'prev': return prev();
        case 'next': return next();
        case 'comment-btn': return startComposing();
        case 'composer-cancel': return cancelComposing();
        case 'composer-time': state.draftTime = video.currentTime; return startComposing();
        case 'mute': video.muted = !video.muted; root.classList.toggle('is-muted', video.muted); return;
        case 'speed': {
          const rates = [0.5, 1, 1.5, 2]; const r = rates[(rates.indexOf(video.playbackRate) + 1) % rates.length];
          video.playbackRate = r; els('speed').forEach((b) => (b.textContent = r + '×')); return;
        }
        case 'fullscreen': {
          const target = el('fs-target') || stage;
          if (document.fullscreenElement) document.exitFullscreen();
          else if (target.requestFullscreen) target.requestFullscreen().catch(() => video.webkitEnterFullscreen && video.webkitEnterFullscreen());
          else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen(); // iPhone
          return;
        }
        case 'help-btn': return toggleHelp();
        case 'help-close': return toggleHelp(false);
        case 'add-video': return el('file') && el('file').click();
        case 'refresh': return refresh(true);
        case 'notify': return toggleNotify();
        case 'finalize': return toggleFinal();
        case 'design-picker': toggleHelp(false); return openPicker();
        case 'admin': return;
        case 'tour': toggleHelp(false); return runTour(true);
        case 'quality': return toggleQuality();
        case 'export': toggleHelp(false); return exportComments();
      }
    });

    /* ----- composer ----- */
    const form = el('composer');
    if (form) {
      const input = el('composer-input');
      input.addEventListener('focus', () => startComposing());
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { e.preventDefault(); cancelComposing(); }
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); }
      });
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const txt = input.value.trim();
        if (!txt) { input.focus(); return; }
        addComment(txt, state.draftTime ?? video.currentTime);
        input.value = '';
        cancelComposing();
      });
      const author = el('author');
      if (author) {
        author.value = ls.get('rv.author', '');
        author.addEventListener('change', () => ls.set('rv.author', author.value.trim()));
      }
    }

    /* ----- agregar videos locales (arrastrar o elegir) ----- */
    function addFiles(files) {
      const vids = Array.from(files).filter((f) => f.type.startsWith('video/'));
      if (!vids.length) return toast('Solo se aceptan archivos de video');
      vids.forEach((f) => {
        const v = { id: 'local-' + f.name + '-' + f.size, nombre: f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '), url: URL.createObjectURL(f), descripcion: 'Archivo local · solo en este navegador', estado: 'pendiente', local: true };
        state.all.push(v); enrich(v);
      });
      state.group = ''; applyFilter(); renderGroups();
      select(state.videos.length - 1);
      toast(`${vids.length} video${vids.length > 1 ? 's' : ''} agregado${vids.length > 1 ? 's' : ''}`);
    }
    const file = el('file');
    if (file) file.addEventListener('change', () => { addFiles(file.files); file.value = ''; });
    document.addEventListener('dragover', (e) => { e.preventDefault(); root.classList.add('is-dropping'); });
    document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) root.classList.remove('is-dropping'); });
    document.addEventListener('drop', (e) => { e.preventDefault(); root.classList.remove('is-dropping'); if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files); });

    /* ----- ayuda ----- */
    function toggleHelp(force) {
      const h = el('help'); if (!h) return;
      const on = force ?? !h.classList.contains('is-on');
      h.classList.toggle('is-on', on); h.setAttribute('aria-hidden', String(!on));
    }

    /* ----- teclado ----- */
    document.addEventListener('keydown', (e) => {
      if (e.target.closest('input, textarea, select, [contenteditable]')) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key;
      const step = 1 / 24;
      const map = {
        ' ': togglePlay, k: togglePlay, K: togglePlay,
        ArrowLeft: () => seek(video.currentTime - (e.shiftKey ? 5 : 1)),
        ArrowRight: () => seek(video.currentTime + (e.shiftKey ? 5 : 1)),
        j: () => seek(video.currentTime - 10), l: () => seek(video.currentTime + 10),
        ',': () => { video.pause(); seek(video.currentTime - step); },
        '.': () => { video.pause(); seek(video.currentTime + step); },
        ArrowUp: prev, ArrowDown: next, PageUp: prev, PageDown: next,
        n: next, N: next, p: prev, P: prev, '[': prev, ']': next,
        c: () => (fsOn ? fsComment() : startComposing()), C: () => (fsOn ? fsComment() : startComposing()),
        m: () => { video.muted = !video.muted; root.classList.toggle('is-muted', video.muted); },
        f: () => el('fullscreen') && el('fullscreen').click(),
        r: () => refresh(true), R: () => refresh(true),
        '?': () => toggleHelp(), Escape: () => { if (fsOn) return exitFs(); toggleHelp(false); cancelComposing(); }
      };
      if (map[k]) { e.preventDefault(); map[k](); }
    });

    /* ----- eventos del video ----- */
    video.addEventListener('timeupdate', updateTime);
    video.addEventListener('progress', updateBuffer);
    video.addEventListener('loadedmetadata', () => {
      root.classList.remove('is-loading');
      const v = api.current; if (v && !v.duracion) { v.duracion = video.duration; renderPlaylist(); }
      renderComments(); updateTime();
    });
    video.addEventListener('waiting', () => root.classList.add('is-loading'));
    video.addEventListener('canplay', () => root.classList.remove('is-loading'));
    video.addEventListener('play', () => root.classList.add('is-playing'));
    video.addEventListener('pause', () => root.classList.remove('is-playing'));
    video.addEventListener('ended', () => { if (opts.autoAdvance && state.index < state.videos.length - 1) setTimeout(next, 900); });
    video.addEventListener('error', () => { root.classList.remove('is-loading'); toast('No se pudo cargar este video. Revisa el enlace.'); });

    /* ----- enriquecer: duración y miniatura ----- */
    async function enrich(v) {
      const src = normalizeUrl(v.url);
      if (!v.duracion) { const d = await probeDuration(src); if (d) { v.duracion = d; renderPlaylist(); if (opts.onRender) opts.onRender(api); } }
      if (!v.miniatura && !v.thumb) { const img = await captureFrame(src); if (img) { v.thumb = img; renderPlaylist(); if (opts.onRender) opts.onRender(api); } }
    }

    /* ----- arranque ----- */
    (async function boot() {
      root.classList.add('is-booting');
      const data = await Store.load();
      state.all = data.videos.map((v, i) => {
        const o = Object.assign({ id: 'v' + (i + 1), estado: 'pendiente' }, v);
        if (!o.grupo) { const n = parseName(o.archivo || o.nombre); if (n.grupo) Object.assign(o, { programa: n.programa, semana: n.semana, num: n.num, grupo: n.grupo }); }
        return o;
      });
      state.group = ls.get('rv.group', '');
      applyFilter();
      renderGroups();
      state.comments = (data.comments || []).map((c) => Object.assign({}, c, { t: parseFloat(c.t) || 0 }));
      if (Store.mode === 'sheet') {
        const q = ls.get('rv.outbox', []), have = new Set(state.comments.map((c) => c.id));
        q.forEach((x) => { if (x.action === 'add' && !have.has(x.comment.id)) state.comments.push(Object.assign({}, x.comment, { t: parseFloat(x.comment.t) || 0 })); });
        const del = new Set(q.filter((x) => x.action === 'delete').map((x) => x.id));
        state.comments = state.comments.filter((c) => !del.has(c.id));
      }
      els('sync').forEach((n) => {
        n.dataset.mode = Store.mode;
        const src = Store.source === 'drive' ? 'Drive en vivo · ' : '';
        n.textContent = src + (Store.mode === 'sheet' ? 'Sincronizado con Google Sheets' : (Store.error ? 'Sin conexión al sheet · guardado local' : 'Guardado en este navegador'));
        if (Store.driveError) n.title = 'Drive: ' + Store.driveError;
      });
      if (Store.driveError) toast('No se pudo leer la carpeta de Drive. Revisa la clave de API y que la carpeta esté compartida.');
      const [hash, hashT] = decodeURIComponent(location.hash.slice(1)).split(':');
      if (hash && !state.videos.some((v) => v.id === hash) && state.all.some((v) => v.id === hash)) { state.group = ''; applyFilter(); renderGroups(); }
      const start = Math.max(0, state.videos.findIndex((v) => v.id === hash));
      select(start);
      if (hashT && state.videos[start] && state.videos[start].id === hash) // enlace del sheet al segundo exacto: #ID:segundo
        video.addEventListener('loadedmetadata', () => seek(parseFloat(hashT) || 0), { once: true });
      root.classList.remove('is-booting');
      state.videos.forEach((v, i) => setTimeout(() => enrich(v), 150 * i));
      if (opts.onReady) opts.onReady(api);
      if (CFG.refreshSeconds > 0 && (Store.mode === 'sheet' || Store.source === 'drive')) setInterval(() => refresh(false), CFG.refreshSeconds * 1000);
      // al volver a la app o recuperar internet: envía lo pendiente y trae lo de los demás
      document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(false); });
      addEventListener('online', () => refresh(false));
      Store.flush();
      setTimeout(() => syncSheet(true), 2500);
      renderBell(); detectNews(false);
      if (notifyOn()) registerPush(false);
      els('author').forEach((n) => { n.style.display = 'none'; });
      applyRole();
      welcome().then(askWho).then(() => { applyRole(); }); // el tutorial ya no sale solo: se abre con el botón Tutorial
    })();

    /* ----- refresco: videos nuevos en Drive y comentarios de otros revisores ----- */
    let refreshing = false;
    async function refresh(manual) {
      if (refreshing) return;
      if (!manual && (document.hidden || state.draftTime != null)) return;
      refreshing = true;
      if (manual) { ptr.classList.add('is-loading'); root.classList.add('is-refreshing'); }
      try {
        const sentQ = await Store.flush();
        if (sentQ && manual) toast(`${sentQ} cambio${sentQ > 1 ? 's' : ''} pendiente${sentQ > 1 ? 's' : ''} enviado${sentQ > 1 ? 's' : ''}`);
        const data = await Store.load();
        const curId = api.current && api.current.id;
        const before = new Set(state.all.map((v) => v.id));
        const fresh = data.videos.map((v) => {
          const old = state.all.find((x) => x.id === v.id);
          if (old) { Object.assign(old, v, { thumb: old.thumb, duracion: v.duracion || old.duracion }); return old; }
          const nv = Object.assign({ estado: 'pendiente' }, v); enrich(nv); return nv;
        });
        const added = fresh.filter((v) => !before.has(v.id)).length;
        const ids = new Set(fresh.map((v) => v.id));
        const removed = state.all.filter((v) => !v.local && !ids.has(v.id)).length;
        state.all = fresh.concat(state.all.filter((v) => v.local));
        applyFilter(); renderGroups();
        if (Store.mode === 'sheet') {
          const server = new Set(data.comments.map((c) => c.id));
          const pq = Store.pendingIds();
          const pending = state.comments.filter((c) => !server.has(c.id) && (pq.add.has(c.id) || Date.now() - new Date(c.fecha).getTime() < 30000));
          state.comments = data.comments.filter((c) => !pq.del.has(c.id)).map((c) => Object.assign({}, c, { t: parseFloat(c.t) || 0 })).concat(pending);
          persist();
        }
        const idx = state.videos.findIndex((v) => v.id === curId);
        if (idx >= 0) { state.index = idx; render(); } else select(0);
        syncSheet(manual);
        detectNews(false);
        if (manual) toast(`Videos actualizados · ${fresh.length} en la carpeta${added ? ` · ${added} nuevo${added > 1 ? 's' : ''}` : ''}`);
        else if (removed) toast(`${removed} video${removed > 1 ? 's' : ''} ya no está${removed > 1 ? 'n' : ''} en la carpeta`);
      } catch (err) {
        if (manual) toast('No se pudo actualizar. Revisa tu conexión.');
      } finally {
        refreshing = false;
        ptr.classList.remove('is-loading'); root.classList.remove('is-refreshing');
      }
    }

    /* ----- organiza la pestaña Videos del sheet tras cada lectura ----- */
    let lastSync = '';
    function syncSheet(force) {
      if (Store.mode !== 'sheet') return;
      const vids = state.all.filter((v) => !v.local);
      const sig = vids.map((v) => v.id + ':' + Math.round(v.duracion || 0)).join('|');
      if (!force && sig === lastSync) return;
      lastSync = sig;
      Store.post({
        action: 'syncVideos',
        source: Store.source || 'sheet',
        videos: vids.map((v, i) => ({
          n: i + 1, id: v.id, codigo: v.codigo || '', nombre: v.nombre, archivo: v.archivo || '',
          programa: v.programa || '', programa_nombre: v.programa ? progName(v.programa) : '', semana: v.semana ?? '', num: v.num ?? '', grupo: v.grupo || '',
          duracion: v.duracion ? fmt(v.duracion) : '', tamano_mb: v.size ? Math.round(v.size / 1048576) : '',
          url: Store.source === 'drive' ? `https://drive.google.com/file/d/${v.id}/view` : v.url
        }))
      }).catch(() => {});
    }

    /* ----- jalar hacia abajo para actualizar ----- */
    const PTR = 80;
    const ptr = document.createElement('div');
    ptr.className = 'rv-ptr'; ptr.setAttribute('aria-hidden', 'true');
    ptr.innerHTML = '<i class="rv-ptr-ic">↻</i><span>Jala para actualizar</span>';
    document.body.appendChild(ptr);
    let pull = null;
    function atTop(el) {
      for (let n = el; n && n !== document.body; n = n.parentElement) {
        const oy = getComputedStyle(n).overflowY;
        if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight + 1 && n.scrollTop > 0) return false;
      }
      return (document.scrollingElement.scrollTop || 0) <= 0;
    }
    document.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1 || e.target.closest('[data-rv="stage"],[data-rv="timeline"],input,textarea,.rv-tour')) return;
      if (!atTop(e.target)) return;
      pull = { x: e.touches[0].clientX, y: e.touches[0].clientY, d: 0 };
    }, { passive: true });
    document.addEventListener('touchmove', (e) => {
      if (!pull) return;
      const dy = e.touches[0].clientY - pull.y, dx = e.touches[0].clientX - pull.x;
      if (pull.d === 0 && (dy < 0 || Math.abs(dx) > Math.abs(dy))) { pull = null; return; }
      pull.d = Math.max(0, dy);
      if (dy > 8 && e.cancelable) e.preventDefault();
      ptr.style.setProperty('--p', Math.min(pull.d / PTR, 1.3).toFixed(3));
      ptr.classList.add('is-pulling');
      ptr.classList.toggle('is-ready', pull.d > PTR);
      ptr.lastChild.textContent = pull.d > PTR ? 'Suelta para actualizar' : 'Jala para actualizar';
    }, { passive: false });
    document.addEventListener('touchend', () => {
      if (!pull) return;
      const go = pull.d > PTR; pull = null;
      ptr.classList.remove('is-pulling', 'is-ready'); ptr.style.removeProperty('--p');
      if (go) { ptr.lastChild.textContent = 'Actualizando…'; refresh(true); }
    });

    /* ----- selector de diseños ----- */
    const DESIGNS = [
      { n: 1, file: 'opcion-1-estudio.html', name: 'Sala de Corte', hint: 'Oscuro, tres columnas, para escritorio' },
      { n: 2, file: 'opcion-2-editorial.html', name: 'Galeradas', hint: 'Claro, notas al margen numeradas' },
      { n: 3, file: 'opcion-3-inmersivo.html', name: 'Pulso', hint: 'Inmersivo, por gestos, para celular' }
    ];
    els('switcher').forEach((box) => {
      box.innerHTML = `<span class="rv-sw-lbl">Diseño</span>` + DESIGNS.map((d) =>
        `<a class="rv-sw ${d.n === opts.design ? 'is-on' : ''}" href="${d.file}" data-design="${d.n}" title="${d.name}: ${d.hint}" aria-label="Diseño ${d.n}: ${d.name}" ${d.n === opts.design ? 'aria-current="page"' : ''}>${d.n}</a>`).join('');
    });
    document.addEventListener('click', (e) => {
      const a = e.target.closest('a[data-design]'); if (!a) return;
      ls.set('rv.design', a.dataset.design);
      a.href = a.getAttribute('href').split('#')[0] + (api.current ? '#' + encodeURIComponent(api.current.id) : '');
    });
    if (opts.design) ls.set('rv.design', String(opts.design));

    /* ----- recorrido guiado (primera vez) ----- */
    const designList = () => `<div class="rv-tour-designs">${DESIGNS.map((d) =>
      `<a href="${d.file}" data-design="${d.n}" class="${d.n === opts.design ? 'is-on' : ''}"><b>${d.n}</b><span><strong>${d.name}</strong>${d.hint}</span>${d.n === opts.design ? '<em>Estás aquí</em>' : ''}</a>`).join('')}</div>`;
    let tourOv = null;
    function runTour(force) {
      if (!opts.tour || tourOv) return;
      if (!force && ls.get('rv.tour.' + opts.design, false)) return;
      const introSeen = ls.get('rv.tour.intro', false);
      const steps = opts.tour.filter((s) => (!s.intro || force || !introSeen) && (!s.when || s.when()));
      if (!steps.length) return;
      video.pause(); cancelComposing();
      tourOv = document.createElement('div');
      tourOv.className = 'rv-tour';
      tourOv.innerHTML = '<div class="rv-tour-hole"></div><div class="rv-tour-card" role="dialog" aria-modal="true" aria-live="polite"></div>';
      document.body.appendChild(tourOv);
      const hole = tourOv.firstChild, card = tourOv.lastChild;
      let i = 0, target = null;
      const place = () => {
        const s = steps[i], pad = s.pad ?? 8, vw = innerWidth, vh = innerHeight;
        let r = target && target.getBoundingClientRect();
        if (r && (r.width === 0 || r.bottom < 0 || r.top > vh)) r = null;
        if (r) {
          const L = Math.max(4, r.left - pad), T = Math.max(4, r.top - pad);
          const R = Math.min(vw - 4, r.right + pad), B = Math.min(vh - 4, r.bottom + pad);
          hole.style.cssText = `left:${L}px;top:${T}px;width:${R - L}px;height:${B - T}px;border-radius:${s.radius ?? 14}px`;
          r = { left: L, top: T, right: R, bottom: B, width: R - L, height: B - T };
        } else hole.style.cssText = `left:${vw / 2}px;top:${vh / 2}px;width:0;height:0;outline-width:0`;
        const cw = card.offsetWidth, ch = card.offsetHeight, gap = 14;
        let x, y;
        if (!r) { x = (vw - cw) / 2; y = (vh - ch) / 2; }
        else if (r.bottom + gap + ch < vh - 8) { y = r.bottom + gap; x = r.left + r.width / 2 - cw / 2; }
        else if (r.top - gap - ch > 8) { y = r.top - gap - ch; x = r.left + r.width / 2 - cw / 2; }
        else if (r.right + gap + cw < vw - 8) { x = r.right + gap; y = r.top + r.height / 2 - ch / 2; }
        else if (r.left - gap - cw > 8) { x = r.left - gap - cw; y = r.top + r.height / 2 - ch / 2; }
        else { x = (vw - cw) / 2; y = r.top + 16; }
        card.style.left = clamp(x, 12, vw - cw - 12) + 'px';
        card.style.top = clamp(y, 12, vh - ch - 12) + 'px';
      };
      const visibleEl = (sel) => [...document.querySelectorAll(sel)].find((el) => { const q = el.getBoundingClientRect(); const cs = getComputedStyle(el); return q.width > 0 && q.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; }) || null;
      let dir = 1;
      const show = (k) => {
        if (k > i) dir = 1; else if (k < i) dir = -1;
        i = k; const s = steps[i];
        target = s.sel ? visibleEl(s.sel) : null;
        // si lo que se explica no está en pantalla (p. ej. oculto en el celular), se salta ese paso
        if (s.sel && !target) { const n = i + dir; if (n >= 0 && n < steps.length) return show(n); if (n >= steps.length) return end(); }
        if (target) target.scrollIntoView({ block: 'center', inline: 'nearest' });
        [350, 800].forEach((ms) => setTimeout(() => tourOv && place(), ms));
        const last = i === steps.length - 1;
        card.innerHTML = `<div class="rv-tour-top"><span class="rv-tour-step">${i + 1} de ${steps.length}</span><button type="button" data-t="skip">Saltar recorrido</button></div>
          <h3>${s.title}</h3><p>${s.text}</p>${s.intro ? designList() : ''}
          <div class="rv-tour-nav"><span class="rv-tour-dots">${steps.map((_, j) => `<i class="${j === i ? 'on' : ''}"></i>`).join('')}</span>
          ${i > 0 ? '<button type="button" data-t="prev">Atrás</button>' : ''}<button type="button" class="rv-tour-next" data-t="next">${last ? 'Empezar a revisar' : 'Siguiente'}</button></div>`;
        requestAnimationFrame(() => { place(); card.querySelector('[data-t=next]').focus({ preventScroll: true }); });
      };
      const onScr = () => requestAnimationFrame(() => tourOv && place());
      document.addEventListener('scroll', onScr, true);
      const end = () => {
        ls.set('rv.tour.' + opts.design, true); ls.set('rv.tour.intro', true);
        removeEventListener('resize', place); document.removeEventListener('keydown', onKey, true); document.removeEventListener('scroll', onScr, true);
        tourOv.remove(); tourOv = null;
      };
      const onKey = (e) => {
        e.stopImmediatePropagation();
        if (e.key === 'Escape') { e.preventDefault(); end(); }
        else if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); i < steps.length - 1 ? show(i + 1) : end(); }
        else if (e.key === 'ArrowLeft' && i > 0) { e.preventDefault(); show(i - 1); }
      };
      tourOv.addEventListener('click', (e) => {
        const b = e.target.closest('[data-t]');
        if (e.target.closest('a[data-design]')) { ls.set('rv.tour.intro', true); return; }
        if (!b) return;
        if (b.dataset.t === 'skip') end();
        else if (b.dataset.t === 'prev') show(i - 1);
        else if (i < steps.length - 1) show(i + 1); else end();
      });
      addEventListener('resize', place);
      document.addEventListener('keydown', onKey, true);
      show(0);
    }
    /* =================== notificaciones =================== */
    const canNotify = 'Notification' in window;
    const notifyOn = () => canNotify && Notification.permission === 'granted' && ls.get('rv.notify', false);
    function renderBell() {
      els('notify').forEach((b) => {
        const on = notifyOn();
        b.setAttribute('aria-pressed', String(on));
        b.classList.toggle('is-on', on);
        b.title = on ? 'Notificaciones activadas (toca para desactivar)' : 'Activar notificaciones de videos nuevos y comentarios';
        const l = b.querySelector('.lbl'); if (l) l.textContent = on ? 'Avisos activos' : 'Activar avisos';
      });
    }
    async function toggleNotify() {
      if (notifyOn()) {
        ls.set('rv.notify', false); renderBell();
        const t = ls.get('rv.pushToken', ''); if (t) { Store.post({ action: 'unsubscribe', token: t }).catch(() => {}); ls.set('rv.pushToken', ''); try { fbMessaging && fbMessaging.deleteToken(); } catch (e) {} }
        return toast('Notificaciones desactivadas');
      }
      const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
      if (!canNotify) return toast(/iPhone|iPad/.test(navigator.userAgent) && !standalone
        ? 'En iPhone, primero instala la app: Compartir → Agregar a pantalla de inicio'
        : 'Este navegador no permite notificaciones');
      const p = await Notification.requestPermission();
      ls.set('rv.notify', p === 'granted'); renderBell();
      if (p === 'granted') { await registerPush(true); sysNotify('Notificaciones activadas', 'Te avisaremos cuando lleguen videos y cuando haya comentarios.', 'rv-on'); }
      else toast('Permiso denegado. Actívalo en los ajustes del navegador.');
    }
    /* Push nativo (Firebase Cloud Messaging): llega aunque la app esté cerrada */
    const loadScript = (src) => new Promise((ok, ko) => { if (document.querySelector(`script[src="${src}"]`)) return ok(); const sc = document.createElement('script'); sc.src = src; sc.onload = ok; sc.onerror = ko; document.head.appendChild(sc); });
    let fbMessaging = null;
    async function registerPush(loud) {
      const fb = CFG.firebase;
      if (!fb || !fb.apiKey || !('serviceWorker' in navigator) || location.protocol !== 'https:') return;
      try {
        const V = '10.12.2';
        await loadScript(`https://www.gstatic.com/firebasejs/${V}/firebase-app-compat.js`);
        await loadScript(`https://www.gstatic.com/firebasejs/${V}/firebase-messaging-compat.js`);
        if (!firebase.apps.length) firebase.initializeApp(fb);
        fbMessaging = firebase.messaging();
        const reg = await navigator.serviceWorker.ready;
        const token = await fbMessaging.getToken({ vapidKey: CFG.firebaseVapidKey, serviceWorkerRegistration: reg });
        if (token && token !== ls.get('rv.pushToken', '')) {
          ls.set('rv.pushToken', token);
          Store.post({ action: 'subscribe', token, autor: CFG.author || getAuthor(), dispositivo: navigator.userAgent.slice(0, 140) }).catch(() => {});
        }
        fbMessaging.onMessage((m) => { const n = m.notification || m.data || {}; toast(`${n.title || 'Aviso'}${n.body ? ': ' + n.body : ''}`); refresh(false); });
        if (loud) toast('Listo: recibirás avisos en este dispositivo');
      } catch (e) {
        console.warn('[push]', e);
        if (loud) toast('No se pudo activar el push en este dispositivo');
      }
    }
    async function sysNotify(title, body, tag, hash) {
      if (!notifyOn()) return;
      const o = { body, tag, renotify: true, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', data: { url: location.pathname + (hash ? '#' + hash : '') } };
      try {
        const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
        if (reg) await reg.showNotification(title, o); else new Notification(title, o);
      } catch (e) { /* iOS sin instalar */ }
    }
    function updateBadge() {
      const n = state.all.filter((v) => !v.local && (v.estado || 'pendiente') === 'pendiente').length;
      try { if (navigator.setAppBadge) n ? navigator.setAppBadge(n) : navigator.clearAppBadge(); } catch (e) {}
    }

    /* Videos nuevos y comentarios de otros (detectados al abrir o al actualizar) */
    function detectNews(silent) {
      const known = ls.get('rv.known', null);
      const seenMs = ls.get('rv.seenMs', {});
      const vids = state.all.filter((v) => !v.local);
      if (known) {
        const nuevos = vids.filter((v) => !known.includes(v.id));
        // Videos nuevos: sin notificación automática (el aviso se envía a mano desde el script). Solo un mensaje en pantalla.
        if (nuevos.length && !silent) toast(nuevos.length === 1 ? `Nuevo video: ${nuevos[0].nombre}` : `${nuevos.length} videos nuevos en la lista`);
      }
      ls.set('rv.known', vids.map((v) => v.id));
      // hitos de comentarios marcados por otros revisores (vienen del sheet)
      const mine = ls.get('rv.myMs', {});
      vids.forEach((v) => {
        const prev = seenMs[v.id] || {};
        ['mitad', 'final'].forEach((k) => {
          if (v[k] && !prev[k] && known && !silent && !(mine[v.id] && mine[v.id][k])) {
            const n = api.commentsFor(v.id).length;
            const t = k === 'final' ? 'Comentarios finalizados' : 'Comentarios a la mitad';
            sysNotify(t, `${v.grupo ? v.grupo + ' · ' : ''}${v.nombre} · ${n} comentario${n === 1 ? '' : 's'}${k === 'final' && v.finalizadoPor ? ' · ' + v.finalizadoPor : ''}`, 'rv-' + k + '-' + v.id, v.id);
          }
        });
        seenMs[v.id] = { mitad: !!v.mitad, final: !!v.final };
      });
      ls.set('rv.seenMs', seenMs);
      updateBadge();
    }

    /* =================== hitos: mitad y final =================== */
    const watch = ls.get('rv.watch', {});
    let watchSave = 0;
    video.addEventListener('timeupdate', () => {
      const v = api.current; if (!v || !video.duration) return;
      const p = video.currentTime / video.duration;
      if (p > (watch[v.id] || 0)) { watch[v.id] = p; if (Date.now() - watchSave > 3000) { ls.set('rv.watch', watch); watchSave = Date.now(); } }
      checkHalf(v);
    });
    function checkHalf(v) {
      if (!v || v.mitad || v.final || v.local) return;
      const n = api.commentsFor(v.id).length;
      if (n >= 1 && (watch[v.id] || 0) >= 0.5) milestone(v, 'mitad');
    }
    function milestone(v, tipo, undoable) {
      v[tipo] = true;
      const ms = ls.get('rv.ms', {}); ms[v.id] = Object.assign(ms[v.id] || {}, { [tipo]: true }); ls.set('rv.ms', ms);
      const mine = ls.get('rv.myMs', {}); mine[v.id] = Object.assign(mine[v.id] || {}, { [tipo]: true }); ls.set('rv.myMs', mine);
      const n = api.commentsFor(v.id).length;
      const payload = { action: 'milestone', tipo, videoId: v.id, nombre: v.nombre, grupo: v.grupo || '', comentarios: n, autor: CFG.author || getAuthor() };
      render();
      if (tipo === 'mitad') { Store.post(payload).catch(() => {}); toast(`Mitad de la revisión: se avisó al equipo (${n} comentario${n === 1 ? '' : 's'})`); return; }
      // final: se envía tras unos segundos para poder deshacer
      const timer = setTimeout(() => Store.post(payload).catch(() => {}), 6000);
      toast(`Comentarios finalizados: se avisará al equipo`, { label: 'Deshacer', fn: () => { clearTimeout(timer); reopen(v, true); } });
    }
    function reopen(v, silent) {
      v.final = false;
      const ms = ls.get('rv.ms', {}); if (ms[v.id]) delete ms[v.id].final; ls.set('rv.ms', ms);
      const mine = ls.get('rv.myMs', {}); if (mine[v.id]) delete mine[v.id].final; ls.set('rv.myMs', mine);
      if (!silent) Store.post({ action: 'reopen', videoId: v.id }).catch(() => {});
      render(); toast(silent ? 'Listo, no se envió el aviso' : 'Comentarios reabiertos');
    }
    function toggleFinal() {
      const v = api.current; if (!v) return;
      if (v.final) return reopen(v);
      if (!api.commentsFor(v.id).length) return toast('Agrega al menos un comentario antes de finalizar');
      milestone(v, 'final');
    }
    function renderFinal() {
      const v = api.current; if (!v) return;
      els('finalize').forEach((b) => {
        b.setAttribute('aria-pressed', String(!!v.final));
        b.classList.toggle('is-final', !!v.final);
        const l = b.querySelector('.lbl') || b;
        l.textContent = v.final ? 'Comentarios finalizados ✓' : 'Marcar comentarios finalizados';
        b.title = v.final ? `Finalizado${v.finalizadoPor ? ' por ' + v.finalizadoPor : ''}. Toca para reabrir.` : 'Avisa al equipo que terminaste de comentar este video';
      });
      root.classList.toggle('is-final', !!v.final);
      els('progress-note').forEach((n) => {
        const pct = Math.round((watch[v.id] || 0) * 100);
        n.textContent = v.final ? 'Revisión finalizada' : v.mitad ? `Mitad avisada · visto ${pct}%` : `Visto ${pct}% · aviso a la mitad`;
      });
    }

    /* =================== elegir diseño =================== */
    function openPicker() {
      if (document.querySelector('.rv-picker')) return;
      const ov = document.createElement('div');
      ov.className = 'rv-tour rv-picker';
      ov.innerHTML = `<div class="rv-tour-hole" style="left:50%;top:50%;width:0;height:0;outline-width:0"></div>
        <div class="rv-tour-card" role="dialog" aria-modal="true" aria-label="Elegir diseño" style="left:50%;top:50%;transform:translate(-50%,-50%)">
          <div class="rv-tour-top"><span class="rv-tour-step">Diseño de la app</span><button type="button" data-t="close">Cerrar</button></div>
          <h3>Elige cómo quieres ver la app</h3><p>Los tres hacen lo mismo. Tus comentarios, avisos y filtros se mantienen; la app abrirá siempre en el que elijas.</p>
          ${designList()}</div>`;
      document.body.appendChild(ov);
      ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('[data-t=close]')) ov.remove(); });
      const esc = (e) => { if (e.key === 'Escape') { ov.remove(); document.removeEventListener('keydown', esc, true); e.stopImmediatePropagation(); } };
      document.addEventListener('keydown', esc, true);
    }
    root.addEventListener('click', (e) => { if (e.target.closest('.rv-sw-lbl')) openPicker(); });

    /* =================== Control de la app (contraseña) =================== */
    async function apiCall(payload) {
      if (!CFG.sheetApi) throw new Error('La app no está conectada al sheet');
      const r = await fetch(CFG.sheetApi, { method: 'POST', body: JSON.stringify(payload) });
      return r.json();
    }
    function openAdmin() {
      toggleHelp(false);
      if (!isLeandro()) return;
      if (document.querySelector('.rv-admin')) return;
      const ov = document.createElement('div');
      ov.className = 'rv-tour rv-admin';
      ov.innerHTML = `<div class="rv-tour-hole" style="left:50%;top:50%;width:0;height:0;outline-width:0"></div>
        <div class="rv-tour-card rv-admin-card" role="dialog" aria-modal="true" aria-label="Control de la app">
          <div class="rv-tour-top"><span class="rv-tour-step">🔒 Control de la app</span><button type="button" data-t="close">Cerrar</button></div>
          <div class="rv-admin-body"></div></div>`;
      document.body.appendChild(ov);
      const body = ov.querySelector('.rv-admin-body');
      const close = () => { ov.remove(); document.removeEventListener('keydown', onKey, true); };
      const onKey = (e) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); close(); } else e.stopPropagation(); };
      document.addEventListener('keydown', onKey, true);
      ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('[data-t=close]')) close(); });
      let pin = sessionStorage.getItem('rv.pin') || '';
      const askPin = (msg) => {
        body.innerHTML = `<h3>Acceso restringido</h3><p>${msg || 'Escribe la contraseña para entrar al control de la app.'}</p>
          <form class="rv-pin"><input type="password" inputmode="numeric" autocomplete="off" maxlength="8" aria-label="Contraseña" placeholder="••••">
          <button type="submit" class="rv-big">Entrar</button></form>`;
        const f = body.querySelector('form'), inp = f.querySelector('input');
        setTimeout(() => inp.focus(), 50);
        f.addEventListener('submit', (e) => {
          e.preventDefault();
          if (inp.value !== '4732') { f.classList.remove('shake'); void f.offsetWidth; f.classList.add('shake'); inp.value = ''; body.querySelector('p').textContent = 'Contraseña incorrecta. Intenta de nuevo.'; return; }
          pin = inp.value; try { sessionStorage.setItem('rv.pin', pin); } catch (_) {}
          panel();
        });
      };
      const panel = async () => {
        body.innerHTML = `<h3>Aviso de videos montados</h3><div class="rv-admin-count is-loading"><b>…</b><span>Revisando la carpeta de Drive…</span></div>`;
        let st;
        try { st = await apiCall({ action: 'pendientes', pin }); }
        catch (e) { body.innerHTML = `<h3>Sin conexión</h3><p>No se pudo revisar la carpeta. Revisa tu conexión e intenta de nuevo.</p><button type="button" class="rv-big" data-retry>Reintentar</button>`; body.querySelector('[data-retry]').onclick = panel; return; }
        if (!st.ok && st.error === 'PIN') { try { sessionStorage.removeItem('rv.pin'); } catch (_) {} return askPin('La contraseña no es válida.'); }
        const n = st.nuevos.length;
        const byG = {}; st.nuevos.forEach((v) => (byG[v.grupo || 'Otros'] = byG[v.grupo || 'Otros'] || []).push(v));
        body.innerHTML = `<h3>Aviso de videos montados</h3>
          <div class="rv-admin-count ${n ? 'has' : ''}"><b>${n}</b><span>${n === 1 ? 'video nuevo montado' : 'videos nuevos montados'}<br><small>sin avisar · ${st.total} en la carpeta</small></span></div>
          ${n ? `<div class="rv-admin-list">${Object.keys(byG).map((g) => `<div><em>${esc(g)}</em>${byG[g].map((v) => `<span>${esc(v.nombre)}</span>`).join('')}</div>`).join('')}</div>`
              : `<p>No hay videos nuevos desde el último aviso. Puedes enviar un mensaje propio si quieres.</p>`}
          <details class="rv-admin-msg" ${n ? '' : 'open'}><summary>Personalizar el mensaje (opcional)</summary>
            <input type="text" data-f="titulo" maxlength="60" placeholder="${n === 1 ? 'Nuevo video para revisar' : (n || 'N') + ' videos nuevos para revisar'}">
            <textarea data-f="texto" rows="2" maxlength="160" placeholder="${n ? 'Se arma solo con los videos nuevos' : 'Escribe el mensaje'}"></textarea></details>
          <button type="button" class="rv-big rv-send" ${n ? '' : 'disabled'}>📣 Enviar aviso${n ? ` de ${n} video${n === 1 ? '' : 's'}` : ''}</button>
          <p class="rv-admin-foot">Llega como notificación a <b>${st.dispositivos}</b> dispositivo${st.dispositivos === 1 ? '' : 's'} con avisos activos${st.dispositivos ? '' : ' (nadie ha activado la campana todavía)'}.</p>`;
        const btn = body.querySelector('.rv-send'), tx = body.querySelector('[data-f=texto]'), ti = body.querySelector('[data-f=titulo]');
        tx.addEventListener('input', () => { if (!n) btn.disabled = !tx.value.trim(); });
        btn.addEventListener('click', async () => {
          btn.disabled = true; btn.textContent = 'Enviando…';
          try {
            const r = await apiCall({ action: 'avisarNuevos', pin, titulo: ti.value.trim(), texto: tx.value.trim() });
            if (!r.ok) throw new Error(r.error || 'error');
            body.innerHTML = r.enviado
              ? `<div class="rv-admin-done">✓</div><h3>Aviso enviado</h3><p><b>${esc(r.titulo)}</b><br>${esc(r.texto)}</p><p class="rv-admin-foot">Entregado a ${r.dispositivos} dispositivo${r.dispositivos === 1 ? '' : 's'}${r.fallidos ? ` · ${r.fallidos} sin entregar` : ''}.</p><button type="button" class="rv-big" data-t="close">Listo</button>`
              : `<h3>No se envió</h3><p>${esc(r.motivo || '')}</p><button type="button" class="rv-big" data-again>Volver</button>`;
            const again = body.querySelector('[data-again]'); if (again) again.onclick = panel;
            refresh(false);
          } catch (e) { btn.disabled = false; btn.textContent = 'Reintentar envío'; toast('No se pudo enviar el aviso'); }
        });
      };
      pin === '4732' ? panel() : askPin();
    }
    root.addEventListener('click', (e) => { if (e.target.closest('[data-rv="admin"]')) openAdmin(); });

    api.runTour = runTour; api.refresh = refresh; api.openPicker = openPicker; api.openAdmin = openAdmin; api.enterFs = enterFs; api.exitFs = exitFs;

    window.rv = api;
    return api;
  }

  // App instalable (iPhone / Android): service worker en https
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }

  window.ReviewKit = { mount, fmt, esc, ESTADOS };
})();
