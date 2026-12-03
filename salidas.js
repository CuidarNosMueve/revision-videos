/* Salidas de grabación · ajustes por salida, ajuste general paso a paso, Sheet y WhatsApp
   Se abre con cualquier botón data-sal="open". Lee y guarda en la pestaña "Salidas" del Sheet (Apps Script). */
(function () {
  'use strict';
  const CFG = self.REVIEW_CONFIG || {};
  const API = CFG.sheetApi || '';
  const LSQ = 'rv.salq', LSC = 'rv.salcache';
  const ls = { get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[m]);
  const hoy = () => { const d = new Date(); return ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'][d.getDay()] + ' ' + d.getDate() + '/' + (d.getMonth() + 1); };
  const ayer = () => { const d = new Date(Date.now() - 864e5); return ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'][d.getDay()] + ' ' + d.getDate() + '/' + (d.getMonth() + 1); };

  let salidas = ls.get(LSC, []), whatsapp = '', auto = ls.get('rv.salAuto', false), panel = null, sel = 0;

  /* ---------- datos ---------- */
  async function load() {
    if (!API) return;
    try {
      const r = await fetch(API + (API.includes('?') ? '&' : '?') + 'action=list&t=' + Date.now());
      const j = await r.json();
      if (j && Array.isArray(j.salidas)) {
        const q = ls.get(LSQ, []);
        salidas = j.salidas.map((s) => { const p = q.find((x) => x.salida.id === s.id); return p ? Object.assign({}, s, p.salida) : s; });
        q.forEach((x) => { if (!salidas.some((s) => s.id === x.salida.id)) salidas.push(x.salida); });
        ls.set(LSC, salidas);
      }
      whatsapp = String((j && j.whatsapp) || '').replace(/\D/g, '');
      if (j && 'whatsappAuto' in j) { auto = !!j.whatsappAuto; ls.set('rv.salAuto', auto); }
    } catch (e) { /* sin conexión: se usa la copia guardada */ }
  }
  function enqueue(salida, mensaje) {
    const q = ls.get(LSQ, []).filter((x) => x.salida.id !== salida.id);
    q.push({ salida, mensaje }); ls.set(LSQ, q);
  }
  let flushing = null;
  function flush() { if (!flushing) flushing = doFlush().finally(() => { flushing = null; }); return flushing; }
  async function doFlush() {
    const q = ls.get(LSQ, []); if (!q.length || !API) return;
    const rest = [];
    for (const x of q) {
      try {
        const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'salida', salida: x.salida, mensaje: x.mensaje }) });
        const j = await r.json(); if (!j.ok) throw new Error(j.error);
        if (j.whatsapp && /falló/.test(j.whatsapp)) toast('Quedó en el Sheet, pero WhatsApp no lo recibió. Se puede reenviar desde la pestaña Ajustes de salidas');
        else if (j.whatsapp === 'enviado automático') toast('✓ Enviado a tu WhatsApp');
      } catch (e) { rest.push(x); }
    }
    const now = ls.get(LSQ, []).filter((x) => !q.some((y) => y.salida.id === x.salida.id && y.salida.actualizadoLocal === x.salida.actualizadoLocal));
    ls.set(LSQ, rest.concat(now));
    if (rest.length) toast('Sin conexión: el ajuste se guardará en el Sheet al volver internet');
  }
  window.addEventListener('online', flush);

  /* ---------- preguntas ---------- */
  const NUEVO = { 'Fecha y jornada': 'fecha_jornada_nueva', 'Hora': 'horario_nuevo', 'Lugar': 'lugar_nuevo', 'Responsable': 'responsable_nuevo', 'Tipo de video': 'tipos_video_nuevos' };
  const ANTES = { fecha_jornada_nueva: 'fecha_jornada', horario_nuevo: 'horario', lugar_nuevo: 'lugar', responsable_nuevo: 'responsable', tipos_video_nuevos: 'tipos_video' };
  const LABEL = { fecha_jornada_nueva: 'Fecha y jornada', horario_nuevo: 'Hora de salida y final', lugar_nuevo: 'Lugar', responsable_nuevo: 'Responsable', tipos_video_nuevos: 'Tipos de video' };
  const responsables = () => [...new Set(salidas.map((s) => s.responsable).filter(Boolean))];
  const Q = {
    estado: { q: '¿Cambia algo en esta salida?', type: 'single', opts: ['Sin cambios', 'Cambia', 'Se cancela', 'Pendiente'], hint: 'Elige una opción' },
    que_cambia: { q: '¿Qué cambia?', type: 'multi', opts: ['Fecha y jornada', 'Hora', 'Lugar', 'Responsable', 'Tipo de video'], other: 'Detalle (opcional), ej: no se hizo carta' },
    fecha_jornada_nueva: { q: 'Fecha y jornada nuevas', type: 'single', opts: ['Igual', 'No aplica', 'Todavía no se sabe'], other: 'Escribe la nueva, ej: Jueves 10/12 · mañana', chips: ['· mañana', '· tarde', '· noche'] },
    horario_nuevo: { q: 'Hora de salida y hora final nuevas', type: 'single', opts: ['Igual', 'No aplica', 'Todavía no se sabe'], other: 'Ej: 8:00 a. m. – 11:00 a. m.' },
    lugar_nuevo: { q: 'Lugar nuevo', type: 'single', opts: ['Igual', 'No aplica', 'Todavía no se sabe'], other: 'Barrio o corregimiento y dirección' },
    responsable_nuevo: { q: 'Responsable nuevo', type: 'single', opts: () => ['Igual', 'No aplica', 'Todavía no se sabe'].concat(responsables()), other: 'Otro nombre' },
    tipos_video_nuevos: { q: 'Tipos de video nuevos', type: 'multi', excl: ['Igual', 'No aplica'], opts: ['Historia de vida', 'Carta', 'Cubrimiento'], other: 'Detalle, ej: (grupo de cocreación 1)' },
    quien_aviso: { q: '¿Quién avisó?', type: 'single', opts: ['Realizador', 'Profesional', 'Eliana', 'Leandro', 'No aplica'], other: 'Otra persona' },
    fecha_cambio: { q: '¿Cuándo se supo el cambio?', type: 'single', opts: () => [hoy(), ayer(), 'No aplica'], other: 'Otra fecha, ej: Martes 1/12' },
    observaciones: { q: 'Observaciones', type: 'text', other: 'Escribe lo que haga falta (opcional)' },
    salida: { q: 'Nombre de la salida', type: 'text', other: 'Ej: Siloé · viernes 11/12' },
    fecha_jornada: { q: 'Fecha y jornada', type: 'text', other: 'Ej: Viernes 11/12 · mañana' },
    lugar: { q: 'Lugar', type: 'text', other: 'Barrio o corregimiento y dirección' },
    responsable: { q: 'Responsable', type: 'single', opts: () => responsables(), other: 'Otro nombre' },
    tipos_video: { q: 'Tipos de video', type: 'multi', opts: ['Historia de vida', 'Carta', 'Cubrimiento'], other: 'Detalle, ej: (grupo de cocreación 2)' },
    horario: { q: 'Hora de salida y hora final', type: 'text', other: 'Ej: 7:30 a. m. – 12:00 m.' }
  };
  const optsOf = (d) => (typeof d.opts === 'function' ? d.opts() : d.opts || []);
  const joinTipos = (arr) => arr.length <= 1 ? (arr[0] || '') : arr.slice(0, -1).join(', ') + ' y ' + arr[arr.length - 1].toLowerCase();

  // control para una pregunta: opciones tocables + texto libre
  function field(key, value, compact) {
    const d = Q[key], opts = optsOf(d), v = String(value == null ? '' : value);
    const id = 'f-' + key;
    let html = `<div class="sal-f${compact ? ' compact' : ''}" data-key="${key}" data-type="${d.type}">`;
    html += compact ? `<label class="sal-lbl" for="${id}">${esc(d.q)}</label>` : `<h3 class="sal-q">${esc(d.q)}</h3>`;
    if (d.type === 'text') {
      html += `<textarea id="${id}" class="sal-txt" rows="${compact ? 2 : 3}" placeholder="${esc(d.other || '')}">${esc(v)}</textarea>`;
    } else {
      const excl = d.excl || [];
      const sel = d.type === 'multi' ? v.split(/,\s*|\s+y\s+/i).map((x) => x.trim().toLowerCase()) : [v.toLowerCase()];
      const all = excl.concat(opts);
      const matched = [];
      html += `<div class="sal-opts" role="${d.type === 'multi' ? 'group' : 'radiogroup'}">` + all.map((o) => {
        const on = d.type === 'multi' ? sel.some((x) => x.startsWith(o.toLowerCase())) : (v === o || (o === 'Todavía no se sabe' && v === '' && false));
        if (on) matched.push(o);
        return `<button type="button" class="sal-opt${on ? ' on' : ''}${excl.includes(o) ? ' excl' : ''}" data-opt="${esc(o)}" aria-pressed="${on}">${esc(o)}</button>`;
      }).join('') + '</div>';
      let rest = v;
      if (d.type === 'single' && matched.length) rest = '';
      if (d.type === 'multi' && matched.length) { rest = v; matched.forEach((o) => { rest = rest.replace(new RegExp(o.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), ''); }); rest = rest.replace(/^[\s,:y]+(?=\S)/i, '').replace(/^(,|y)\s/i, '').replace(/^[\s,:]+|[\s,]+$/g, ''); if (/^y$/i.test(rest)) rest = ''; }
      if (d.other) html += `<input id="${id}" class="sal-other" type="text" placeholder="${esc(d.other)}" value="${esc(rest)}">`;
      if (d.chips) html += `<div class="sal-chips">` + d.chips.map((c) => `<button type="button" class="sal-chip" data-chip="${esc(c)}">${esc(c)}</button>`).join('') + '</div>';
    }
    return html + '</div>';
  }
  function bindField(box) {
    box.querySelectorAll('.sal-f').forEach((f) => {
      const type = f.dataset.type;
      f.addEventListener('click', (e) => {
        const b = e.target.closest('.sal-opt');
        if (b) {
          if (type === 'single') { f.querySelectorAll('.sal-opt').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); }); const o = f.querySelector('.sal-other'); if (o) o.value = ''; }
          else {
            const ex = b.classList.contains('excl');
            b.classList.toggle('on');
            f.querySelectorAll('.sal-opt').forEach((x) => { if (x !== b && b.classList.contains('on') && (ex || x.classList.contains('excl'))) x.classList.remove('on'); x.setAttribute('aria-pressed', x.classList.contains('on')); });
          }
          f.dispatchEvent(new Event('change', { bubbles: true }));
        }
        const c = e.target.closest('.sal-chip');
        if (c) { const o = f.querySelector('.sal-other'); o.value = (o.value.replace(/\s*·\s*(mañana|tarde|noche)$/i, '') + ' ' + c.dataset.chip).trim(); f.querySelectorAll('.sal-opt').forEach((x) => x.classList.remove('on')); o.focus(); f.dispatchEvent(new Event('change', { bubbles: true })); }
      });
      const o = f.querySelector('.sal-other');
      if (o && type === 'single') o.addEventListener('input', () => { if (o.value.trim()) f.querySelectorAll('.sal-opt').forEach((x) => x.classList.remove('on')); });
    });
  }
  function readField(f) {
    const type = f.dataset.type;
    if (type === 'text') return f.querySelector('textarea').value.trim();
    const on = [...f.querySelectorAll('.sal-opt.on')].map((x) => x.dataset.opt);
    const other = (f.querySelector('.sal-other') || { value: '' }).value.trim();
    if (type === 'single') { const v = other || on[0] || ''; return v === 'Todavía no se sabe' ? '' : v; }
    if (on.some((x) => x === 'Igual' || x === 'No aplica')) return on[0];
    const t = f.dataset.key === 'que_cambia' ? on.join(', ') : joinTipos(on);
    return [t, other].filter(Boolean).join(t && other.startsWith('(') ? ' ' : (t && other ? ': ' : ''));
  }
  const readBox = (box) => { const o = {}; box.querySelectorAll('.sal-f').forEach((f) => { o[f.dataset.key] = readField(f); }); return o; };

  /* ---------- mensaje de WhatsApp ---------- */
  function resumen(s) {
    const L = [`*${s.n ? s.n + '. ' : ''}${s.salida}*`];
    if (s.estado === 'Se cancela') L.push('❌ *Se cancela*');
    else if (s.estado === 'Salida nueva') L.push('🆕 *Salida nueva*', `📅 ${s.fecha_jornada}`, `📍 ${s.lugar}`, `👤 ${s.responsable}`, `🎬 ${s.tipos_video}`, `🕒 ${s.horario}`);
    else if (s.estado === 'Pendiente') L.push('⏳ *Pendiente*');
    else if (s.estado === 'Sin cambios') L.push('✅ Sin cambios');
    if (s.estado === 'Cambia') {
      L.push(`Qué cambia: ${s.que_cambia}`);
      Object.keys(ANTES).forEach((k) => { const v = s[k]; if (v && v !== 'Igual' && v !== 'No aplica') L.push(`• ${LABEL[k]}: ${s[ANTES[k]] || '—'} → *${v}*`); });
    }
    if (s.quien_aviso && s.quien_aviso !== 'No aplica') L.push(`Avisó: ${s.quien_aviso}${s.fecha_cambio && s.fecha_cambio !== 'No aplica' ? ' · ' + s.fecha_cambio : ''}`);
    if (s.observaciones) L.push(`Obs: ${s.observaciones}`);
    return L.join('\n');
  }
  const mensaje = (list) => '*Ajuste de salidas · Cuidar nos mueve*\n\n' + list.map(resumen).join('\n\n');
  function sendWhatsApp(list) {
    const url = `https://wa.me/${whatsapp}?text=${encodeURIComponent(mensaje(list))}`;
    const w = window.open(url, '_blank', 'noopener');
    if (!w) location.href = url;
  }
  function deriveEstado(s) {
    const q = String(s.que_cambia || '').toLowerCase();
    if (s.estado) return s.estado;
    if (q.includes('cancela')) return 'Se cancela';
    if (!q || q === 'nada') return 'Sin cambios';
    return 'Cambia';
  }
  const differs = (a, b) => Object.keys(b).some((k) => k !== 'actualizado' && String(a[k] || '') !== String(b[k] || ''));
  function guardar(list) {
    // con envío automático (CallMeBot desde el Sheet) no hace falta abrir WhatsApp;
    // si no, se abre en el mismo toque (si no, el navegador lo bloquea) y se guarda en segundo plano
    if (!auto) sendWhatsApp(list);
    const msg = mensaje(list);
    list.forEach((s) => { s.actualizadoLocal = Date.now(); const i = salidas.findIndex((x) => x.id === s.id); if (i >= 0) salidas[i] = s; else salidas.push(s); enqueue(s, list.length > 1 ? resumen(s) : msg); });
    flush();
    ls.set(LSC, salidas);
    toast((list.length > 1 ? `${list.length} salidas guardadas` : 'Salida guardada') + (auto ? ' · enviando a tu WhatsApp…' : ' en el Sheet'));
  }

  /* ---------- panel ---------- */
  function open() {
    if (panel) return;
    panel = document.createElement('div');
    panel.className = 'sal-panel';
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-label', 'Salidas y locaciones');
    document.body.appendChild(panel);
    document.body.classList.add('sal-open');
    try { const v = document.querySelector('video'); v && v.pause(); } catch (e) {}
    render();
    load().then(() => { if (panel && !panel.querySelector('.sal-wiz')) render(); flush(); });
    history.pushState({ sal: 1 }, '');
  }
  function close() {
    if (!panel) return;
    panel.remove(); panel = null; document.body.classList.remove('sal-open');
  }
  window.addEventListener('popstate', () => { if (panel) close(); });
  const badge = (e) => ({ 'Cambia': 'b-cambia', 'Se cancela': 'b-cancela', 'Pendiente': 'b-pend', 'Salida nueva': 'b-nueva' })[e] || 'b-ok';

  function render() {
    if (!panel) return;
    if (sel >= salidas.length) sel = 0;
    const s = salidas[sel];
    panel.innerHTML = `
      <div class="sal-head">
        <button type="button" class="sal-x" data-a="close" aria-label="Cerrar">✕</button>
        <div><h2>Salidas y locaciones</h2><p>Elige una salida para ajustarla, o haz el ajuste general pregunta por pregunta.</p></div>
      </div>
      <div class="sal-actions">
        <button type="button" class="sal-big" data-a="wizard">✦ Ajuste general</button>
        <button type="button" class="sal-ghost" data-a="nueva">＋ Salida nueva</button>
      </div>
      <div class="sal-list" role="tablist" aria-label="Elegir salida">${salidas.map((x, i) => `
        <button type="button" role="tab" class="sal-item${i === sel ? ' on' : ''}" data-i="${i}" aria-selected="${i === sel}">
          <span class="sal-n">${esc(x.n || i + 1)}</span><span class="sal-name">${esc(x.salida)}</span><span class="sal-b ${badge(x.estado)}">${esc(x.estado || 'Sin cambios')}</span>
        </button>`).join('') || '<p class="sal-empty">Cargando salidas…</p>'}
      </div>
      ${s ? `<div class="sal-card">
        <div class="sal-was"><b>Como estaba en la tabla enviada</b>
          <dl><dt>Fecha y jornada</dt><dd>${esc(s.fecha_jornada)}</dd><dt>Lugar</dt><dd>${esc(s.lugar)}</dd><dt>Responsable</dt><dd>${esc(s.responsable)}</dd><dt>Tipos de video</dt><dd>${esc(s.tipos_video)}</dd><dt>Hora</dt><dd>${esc(s.horario)}</dd></dl></div>
        <div class="sal-form">
          ${field('estado', s.estado || 'Sin cambios', true)}
          ${field('que_cambia', s.que_cambia === 'Nada' ? '' : s.que_cambia, true)}
          <div class="sal-queda"><p class="sal-sub">Cómo queda</p>${field('fecha_jornada_nueva', s.fecha_jornada_nueva, true)}</div>
          ${['lugar_nuevo', 'responsable_nuevo', 'tipos_video_nuevos', 'horario_nuevo'].map((k) => field(k, s[k], true)).join('')}
          ${field('quien_aviso', s.quien_aviso, true)}
          ${field('fecha_cambio', s.fecha_cambio, true)}
          ${field('observaciones', s.observaciones, true)}
        </div>
        <div class="sal-foot"><button type="button" class="sal-big wa" data-a="save" disabled>Guardar y enviar a WhatsApp</button><span class="sal-note">Se guarda en la pestaña «Salidas» del Sheet</span></div>
      </div>` : ''}`;
    const form = panel.querySelector('.sal-form');
    if (form) {
      bindField(form);
      const btn = panel.querySelector('[data-a="save"]');
      form.addEventListener('change', () => { btn.disabled = !differs(s, collect(s, form)); });
      form.addEventListener('input', () => { btn.disabled = !differs(s, collect(s, form)); });
    }
    panel.onclick = (e) => {
      const it = e.target.closest('.sal-item'); if (it) { sel = Number(it.dataset.i); render(); return; }
      const a = e.target.closest('[data-a]'); if (!a) return;
      if (a.dataset.a === 'close') history.back();
      if (a.dataset.a === 'wizard') wizard();
      if (a.dataset.a === 'nueva') nueva();
      if (a.dataset.a === 'save') { const n = collect(s, form); guardar([n]); render(); }
    };
  }
  function collect(s, box) {
    const v = readBox(box);
    const n = Object.assign({}, s, v);
    if (v.estado === 'Sin cambios') { Object.assign(n, { que_cambia: 'Nada' }); }
    if (v.estado === 'Se cancela') { n.que_cambia = 'Se cancela'; Object.keys(ANTES).forEach((k) => { n[k] = 'No aplica'; }); }
    if (!n.que_cambia && v.estado === 'Cambia') n.que_cambia = 'Sin detalle';
    n.estado = v.estado || deriveEstado(n);
    return n;
  }

  /* ---------- salida nueva ---------- */
  function nueva() {
    const keys = ['salida', 'fecha_jornada', 'lugar', 'responsable', 'tipos_video', 'horario', 'quien_aviso', 'observaciones'];
    stepper(keys.map((k) => ({ key: k })), {}, 'Salida nueva', (v) => {
      if (!v.salida) return toast('Falta el nombre de la salida');
      const s = Object.assign({ id: 's' + Date.now().toString(36), n: String(salidas.length + 1), estado: 'Salida nueva', que_cambia: 'Salida nueva', fecha_cambio: hoy() }, v);
      Object.keys(ANTES).forEach((k) => { s[k] = 'No aplica'; });
      return [s];
    });
  }

  /* ---------- ajuste general: pregunta por pregunta ---------- */
  function wizard() {
    const draft = salidas.map((s) => Object.assign({}, s));
    let i = 0, step = 0;
    const steps = (s) => {
      const out = [{ key: 'estado' }];
      if (s.estado === 'Cambia') {
        out.push({ key: 'que_cambia' });
        const q = String(s.que_cambia || '').toLowerCase();
        Object.keys(NUEVO).forEach((k) => { if (q.includes(k.toLowerCase())) out.push({ key: NUEVO[k] }); });
      }
      if (s.estado && s.estado !== 'Sin cambios') out.push({ key: 'quien_aviso' }, { key: 'fecha_cambio' }, { key: 'observaciones' });
      return out;
    };
    const wiz = document.createElement('div'); wiz.className = 'sal-wiz'; panel.appendChild(wiz);
    const total = () => draft.length;
    function show() {
      const s = draft[i], st = steps(s), k = st[step].key;
      const pct = Math.round(((i + (step / st.length)) / total()) * 100);
      const antes = ANTES[k] ? `<p class="sal-antes">Antes: <b>${esc(s[ANTES[k]])}</b></p>` : '';
      let val = s[k];
      if (k === 'estado') val = s.estado || '';
      if (k === 'que_cambia' && (val === 'Nada' || val === 'Se cancela')) val = '';
      wiz.innerHTML = `
        <div class="sal-wtop"><button type="button" class="sal-x" data-w="exit" aria-label="Salir del ajuste general">✕</button>
          <div class="sal-prog"><i style="width:${pct}%"></i></div><span class="sal-count">Salida ${i + 1} de ${total()}</span></div>
        <div class="sal-wbody">
          <p class="sal-ctx"><span class="sal-n">${esc(s.n || i + 1)}</span> ${esc(s.salida)}</p>
          ${k === 'estado' ? `<p class="sal-antes">${esc(s.fecha_jornada)} · ${esc(s.lugar)} · ${esc(s.responsable)}<br>${esc(s.tipos_video)} · ${esc(s.horario)}</p>` : antes}
          ${field(k, val)}
        </div>
        <div class="sal-wnav">
          <button type="button" class="sal-ghost" data-w="back" ${i === 0 && step === 0 ? 'disabled' : ''}>← Atrás</button>
          <button type="button" class="sal-ghost" data-w="skip">Saltar salida</button>
          <button type="button" class="sal-big" data-w="next">Siguiente →</button>
        </div>`;
      bindField(wiz);
      const f = wiz.querySelector('.sal-f');
      if (f.dataset.type === 'single' && k === 'estado') f.addEventListener('change', () => { if (f.querySelector('.sal-opt.on')) setTimeout(next, 180); });
      const inp = wiz.querySelector('.sal-other, .sal-txt'); if (inp && f.dataset.type === 'text') inp.focus();
    }
    function save() {
      const s = draft[i], k = steps(s)[step].key, v = readField(wiz.querySelector('.sal-f'));
      if (k === 'estado') {
        s.estado = v || 'Sin cambios';
        if (s.estado === 'Sin cambios') { s.que_cambia = 'Nada'; Object.keys(ANTES).forEach((x) => { s[x] = 'Igual'; }); s.fecha_cambio = 'No aplica'; s.quien_aviso = 'No aplica'; }
        if (s.estado === 'Se cancela') { s.que_cambia = 'Se cancela'; Object.keys(ANTES).forEach((x) => { s[x] = 'No aplica'; }); }
        if (s.estado === 'Pendiente') { Object.keys(ANTES).forEach((x) => { s[x] = ''; }); }
        if (s.estado === 'Cambia') { Object.keys(ANTES).forEach((x) => { if (!s[x] || s[x] === 'No aplica') s[x] = 'Igual'; }); }
      } else s[k] = v;
      if (k === 'que_cambia') Object.keys(NUEVO).forEach((x) => { if (!String(v).toLowerCase().includes(x.toLowerCase())) s[NUEVO[x]] = 'Igual'; });
    }
    function next() {
      save();
      const st = steps(draft[i]);
      if (step < st.length - 1) step++; else { i++; step = 0; }
      if (i >= draft.length) return finish();
      show();
    }
    function back() { if (step > 0) step--; else if (i > 0) { i--; step = steps(draft[i]).length - 1; } show(); }
    function finish() {
      const changed = draft.filter((d) => { const o = salidas.find((x) => x.id === d.id); return !o || differs(o, d); });
      wiz.innerHTML = `
        <div class="sal-wtop"><button type="button" class="sal-x" data-w="exit" aria-label="Cerrar">✕</button><div class="sal-prog"><i style="width:100%"></i></div><span class="sal-count">Listo</span></div>
        <div class="sal-wbody">
          <h3 class="sal-q">${changed.length ? `Cambian ${changed.length} de ${draft.length} salidas` : 'No cambió ninguna salida'}</h3>
          ${changed.length ? `<pre class="sal-pre">${esc(mensaje(changed))}</pre>` : '<p class="sal-antes">No hay nada que enviar.</p>'}
        </div>
        <div class="sal-wnav">
          <button type="button" class="sal-ghost" data-w="back">← Revisar</button>
          ${changed.length ? '<button type="button" class="sal-big wa" data-w="send">Guardar y enviar a WhatsApp</button>' : '<button type="button" class="sal-big" data-w="exit">Cerrar</button>'}
        </div>`;
      wiz.onclick = (e) => {
        const a = e.target.closest('[data-w]'); if (!a) return;
        if (a.dataset.w === 'exit') { wiz.remove(); render(); }
        if (a.dataset.w === 'back') { i = draft.length - 1; step = steps(draft[i]).length - 1; wiz.onclick = nav; show(); }
        if (a.dataset.w === 'send') { guardar(changed); wiz.remove(); render(); }
      };
    }
    function nav(e) {
      const a = e.target.closest('[data-w]'); if (!a) return;
      if (a.dataset.w === 'exit') { wiz.remove(); render(); }
      if (a.dataset.w === 'next') next();
      if (a.dataset.w === 'back') back();
      if (a.dataset.w === 'skip') { i++; step = 0; if (i >= draft.length) finish(); else show(); }
    }
    wiz.onclick = nav;
    wiz.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && e.target.tagName !== 'TEXTAREA') { e.preventDefault(); next(); } });
    show();
  }

  /* pasos simples (salida nueva) */
  function stepper(list, start, title, build) {
    const v = Object.assign({}, start); let i = 0;
    const wiz = document.createElement('div'); wiz.className = 'sal-wiz'; panel.appendChild(wiz);
    function show() {
      const k = list[i].key;
      wiz.innerHTML = `<div class="sal-wtop"><button type="button" class="sal-x" data-w="exit" aria-label="Cerrar">✕</button><div class="sal-prog"><i style="width:${Math.round(i / list.length * 100)}%"></i></div><span class="sal-count">${esc(title)} · ${i + 1} de ${list.length}</span></div>
        <div class="sal-wbody">${field(k, v[k])}</div>
        <div class="sal-wnav"><button type="button" class="sal-ghost" data-w="back" ${i ? '' : 'disabled'}>← Atrás</button><button type="button" class="sal-big${i === list.length - 1 ? ' wa' : ''}" data-w="next">${i === list.length - 1 ? 'Guardar y enviar a WhatsApp' : 'Siguiente →'}</button></div>`;
      bindField(wiz);
      const inp = wiz.querySelector('.sal-txt, .sal-other'); inp && inp.focus();
    }
    wiz.onclick = (e) => {
      const a = e.target.closest('[data-w]'); if (!a) return;
      if (a.dataset.w === 'exit') { wiz.remove(); return; }
      v[list[i].key] = readField(wiz.querySelector('.sal-f'));
      if (a.dataset.w === 'back') { i--; return show(); }
      if (i < list.length - 1) { i++; return show(); }
      const out = build(v); if (!out) return;
      sel = salidas.length; guardar(out); wiz.remove(); render();
    };
    show();
  }

  function toast(t) {
    const d = document.createElement('div'); d.className = 'sal-toast'; d.textContent = t; document.body.appendChild(d);
    setTimeout(() => d.classList.add('in'), 10); setTimeout(() => { d.classList.remove('in'); setTimeout(() => d.remove(), 300); }, 3200);
  }

  /* ---------- aviso de la sección nueva + recorrido (solo las 3 primeras veces) ---------- */
  const TOURK = 'rv.salTour', MAXT = 3;
  let tourOv = null;
  function spot(target, html, buttons) {
    return new Promise((done) => {
      if (tourOv) tourOv.remove();
      document.querySelectorAll('.sal-lit').forEach((x) => x.classList.remove('sal-lit'));
      if (target) target.classList.add('sal-lit');
      tourOv = document.createElement('div'); tourOv.className = 'sal-tour';
      const r = target ? target.getBoundingClientRect() : null, pad = 8;
      const hole = r ? `<div class="sal-hole" style="left:${r.left - pad}px;top:${r.top - pad}px;width:${r.width + pad * 2}px;height:${r.height + pad * 2}px"></div>` : '<div class="sal-hole" style="left:50%;top:40%;width:0;height:0"></div>';
      tourOv.innerHTML = hole + `<div class="sal-tcard" role="dialog" aria-modal="true">${html}<div class="sal-tbtns">${buttons.map((b, i) => `<button type="button" class="${b.main ? 'sal-big' : 'sal-ghost'}" data-t="${i}">${esc(b.label)}</button>`).join('')}</div></div>`;
      document.body.appendChild(tourOv);
      const card = tourOv.querySelector('.sal-tcard'), cr = card.getBoundingClientRect(), vh = innerHeight, vw = innerWidth;
      if (r) {
        let top = r.bottom + 18; if (top + cr.height > vh - 12) top = Math.max(12, r.top - cr.height - 18);
        card.style.top = top + 'px'; card.style.left = Math.min(Math.max(12, r.left + r.width / 2 - cr.width / 2), vw - cr.width - 12) + 'px';
      } else { card.style.top = Math.max(12, vh / 2 - cr.height / 2) + 'px'; card.style.left = Math.max(12, vw / 2 - cr.width / 2) + 'px'; }
      const place = () => {
        if (!tourOv || !target) return;
        const q = target.getBoundingClientRect(), h = tourOv.querySelector('.sal-hole'), c = tourOv.querySelector('.sal-tcard'), ch = c.getBoundingClientRect().height;
        Object.assign(h.style, { left: q.left - pad + 'px', top: q.top - pad + 'px', width: q.width + pad * 2 + 'px', height: q.height + pad * 2 + 'px' });
        const VH = (window.visualViewport && visualViewport.height) || innerHeight;
        let t = q.bottom + 18; if (t + ch > VH - 12) t = Math.max(12, q.top - ch - 18);
        if (t + ch > VH - 12) t = Math.max(12, VH - ch - 12);
        c.style.top = t + 'px'; c.style.left = Math.min(Math.max(12, q.left + q.width / 2 - c.getBoundingClientRect().width / 2), innerWidth - c.getBoundingClientRect().width - 12) + 'px';
      };
      const onScroll = () => requestAnimationFrame(place);
      document.addEventListener('scroll', onScroll, true);
      [120, 400, 800].forEach((ms) => setTimeout(place, ms));
      tourOv.addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if (b) { document.removeEventListener('scroll', onScroll, true); target && target.classList.remove('sal-lit'); tourOv.remove(); tourOv = null; done(Number(b.dataset.t)); } });
    });
  }
  const visible = (sel) => [...document.querySelectorAll(sel)].find((el) => { const r = el.getBoundingClientRect(); return r.width && r.height && getComputedStyle(el).visibility !== 'hidden'; });
  // desplaza el panel (no la página) para dejar el elemento a la vista, dejando espacio para la tarjeta
  function bringIntoView(el) {
    const box = el.closest('.sal-panel'); if (!box) return;
    const r = el.getBoundingClientRect(), pr = box.getBoundingClientRect();
    const room = box.clientHeight - 260; // espacio libre para la tarjeta del recorrido
    const want = r.height > room ? 70 : Math.max(70, (room - r.height) / 2);
    box.scrollTop += (r.top - pr.top) - want;
  }
  async function tourPanel() {
    open(); await new Promise((r) => setTimeout(r, 350));
    const steps = [
      [visible('.sal-list'), '<h3>Elige una salida</h3><p>Aquí están todas las salidas de la tabla de transporte. El color dice cómo va cada una: <b>sin cambios</b>, <b>cambia</b>, <b>pendiente</b> o <b>se cancela</b>.</p>'],
      [visible('.sal-was'), '<h3>Cómo estaba</h3><p>Lo que decía la tabla enviada: fecha, lugar, responsable, tipos de video y hora.</p>'],
      [visible('.sal-form .sal-f[data-key="que_cambia"]'), '<h3>Qué cambia</h3><p>Toca las opciones para responder. Puedes marcar varias, o escribir el detalle en la casilla.</p>'],
      [visible('.sal-queda'), '<h3>Cómo queda</h3><p>Para cada dato eliges <b>Igual</b>, <b>No aplica</b> o <b>Todavía no se sabe</b>, o escribes el dato nuevo.</p>'],
      [visible('[data-a="save"]'), '<h3>Guardar y enviar</h3><p>Se guarda en la pestaña <b>Salidas</b> del Sheet y el resumen te llega por <b>WhatsApp</b>.</p>'],
      [visible('[data-a="wizard"]'), '<h3>Ajuste general</h3><p>Repasa todas las salidas <b>pregunta por pregunta</b>. Las que no cambian se saltan solas y al final se envía un solo mensaje con todo.</p>'],
      [visible('[data-a="nueva"]'), '<h3>Salida nueva</h3><p>Para agregar una salida o locación que no estaba en la tabla.</p>']
    ];
    for (let i = 0; i < steps.length; i++) {
      const [el, html] = steps[i]; if (!el) continue;
      bringIntoView(el); await new Promise((r) => setTimeout(r, 300));
      const last = i === steps.length - 1;
      const b = await spot(el, html + `<p class="sal-tstep">${i + 1} de ${steps.length}</p>`, [{ label: 'Salir' }, { label: last ? 'Listo' : 'Siguiente', main: true }]);
      if (b === 0) break;
    }
    const top = panel && panel.querySelector('.sal-head'); top && top.scrollIntoView();
  }
  async function announce() {
    const n = ls.get(TOURK, 0); if (n >= MAXT) return;
    // espera a que no haya otra ventana encima (bienvenida, ¿eres Leandro?, pantalla completa)
    for (let i = 0; i < 60 && (document.querySelector('.rv-tour, .rv-fs.is-on, .sal-panel') || !visible('[data-sal="open"]')); i++) await new Promise((r) => setTimeout(r, 1000));
    const btn = visible('[data-sal="open"]'); if (!btn || document.querySelector('.rv-tour, .sal-panel')) return;
    ls.set(TOURK, n + 1);
    const b = await spot(btn, '<span class="sal-new">Nuevo</span><h3>Salidas y locaciones</h3><p>Desde este botón ajustas las salidas de grabación cuando algo cambia: fecha, hora, lugar, responsable o tipo de video. Los cambios quedan en el Sheet y se envían por WhatsApp.</p>' + (n + 1 < MAXT ? `<p class="sal-tstep">Este aviso se muestra ${MAXT - n - 1 === 1 ? 'una vez más' : (MAXT - n - 1) + ' veces más'}.</p>` : ''),
      [{ label: 'No volver a mostrar' }, { label: 'Ahora no' }, { label: 'Ver cómo funciona', main: true }]);
    if (b === 0) ls.set(TOURK, MAXT);
    if (b === 2) tourPanel();
  }
  window.addEventListener('resize', () => { if (tourOv) { tourOv.remove(); tourOv = null; } });

  document.addEventListener('click', (e) => { const b = e.target.closest('[data-sal="open"]'); if (b) { e.preventDefault(); e.stopPropagation(); open(); } }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && panel && !panel.querySelector('.sal-wiz')) history.back(); });
  window.RVSalidas = { open, load, tour: tourPanel, get salidas() { return salidas; }, mensaje };

  const css = document.createElement('style');
  css.textContent = `
  .sal-panel{position:fixed;top:0;left:0;right:0;height:100vh;height:100dvh;z-index:9000;background:#0f1013;color:#f2f2ee;overflow:auto;font:15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;padding:max(16px,env(safe-area-inset-top)) 16px max(24px,env(safe-area-inset-bottom));-webkit-overflow-scrolling:touch}
  body.sal-open{overflow:hidden}
  .sal-panel *{box-sizing:border-box}
  .sal-head{display:flex;gap:14px;align-items:flex-start;max-width:980px;margin:0 auto}
  .sal-head h2{margin:2px 0 2px;font-size:22px;letter-spacing:-.01em}
  .sal-head p{margin:0;color:#a7a8a2;font-size:14px}
  .sal-x{flex:none;width:40px;height:40px;border-radius:50%;border:1px solid #2b2d33;background:#1a1b20;color:#f2f2ee;font-size:16px;cursor:pointer}
  .sal-actions{display:flex;gap:10px;flex-wrap:wrap;max-width:980px;margin:16px auto 12px}
  .sal-big{border:0;border-radius:12px;padding:13px 18px;background:#d4ff3a;color:#111;font-weight:700;font-size:15px;cursor:pointer}
  .sal-big:disabled{opacity:.35;cursor:not-allowed}
  .sal-big.wa{background:#25d366;color:#06240f}
  .sal-ghost{border:1px solid #2f3138;border-radius:12px;padding:12px 16px;background:transparent;color:#f2f2ee;font-weight:600;font-size:14px;cursor:pointer}
  .sal-ghost:disabled{opacity:.3}
  .sal-list{display:flex;gap:8px;overflow-x:auto;max-width:980px;margin:0 auto 14px;padding-bottom:6px;scroll-snap-type:x mandatory}
  .sal-item{flex:none;scroll-snap-align:start;display:grid;grid-template-columns:auto 1fr;grid-template-rows:auto auto;column-gap:10px;row-gap:4px;align-items:center;text-align:left;min-width:220px;max-width:260px;padding:10px 12px;border-radius:12px;border:1px solid #2b2d33;background:#17181d;color:inherit;cursor:pointer}
  .sal-item.on{border-color:#d4ff3a;background:#1d1f16}
  .sal-n{display:inline-grid;place-items:center;width:26px;height:26px;border-radius:8px;background:#2a2c33;font-weight:700;font-size:13px;grid-row:span 2}
  .sal-item.on .sal-n{background:#d4ff3a;color:#111}
  .sal-name{font-weight:600;font-size:14px;line-height:1.25}
  .sal-b{justify-self:start;font-size:11px;font-weight:700;padding:2px 8px;border-radius:99px;background:#1f3a25;color:#7ee29a}
  .sal-b.b-cambia{background:#3a3216;color:#ffd166}.sal-b.b-cancela{background:#3d1d1d;color:#ff8a80}.sal-b.b-pend{background:#252a3d;color:#9fb4ff}.sal-b.b-nueva{background:#1d2f3d;color:#7fd3ff}
  .sal-card{max-width:980px;margin:0 auto;display:grid;grid-template-columns:minmax(0,300px) minmax(0,1fr);gap:16px;align-items:start}
  @media (max-width:760px){.sal-card{grid-template-columns:1fr}}
  .sal-was{background:#f2f2ee;color:#16171b;border:1px solid #f2f2ee;border-radius:14px;padding:14px;font-size:14px}
  .sal-was b{color:#16171b}
  .sal-was dl{margin:10px 0 0;display:grid;grid-template-columns:auto 1fr;gap:6px 10px}
  .sal-was dt{color:#5d5f58}.sal-was dd{margin:0;color:#16171b;font-weight:600}
  .sal-form{background:#17181d;border:1px solid #2b2d33;border-radius:14px;padding:14px;display:grid;gap:14px}
  .sal-sub{margin:4px 0 -4px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#d4ff3a;font-weight:700}
  .sal-lbl{display:block;font-weight:600;margin-bottom:6px;font-size:14px}
  .sal-q{font-size:22px;margin:0 0 14px;line-height:1.25}
  .sal-opts{display:flex;flex-wrap:wrap;gap:8px}
  .sal-opt{border:1px solid #33353c;background:#1f2026;color:#f2f2ee;border-radius:99px;padding:9px 14px;font-size:14px;cursor:pointer;min-height:40px}
  .sal-opt.on{background:#d4ff3a;border-color:#d4ff3a;color:#111;font-weight:700}
  .sal-opt.excl{border-style:dashed}
  .sal-other,.sal-txt{width:100%;margin-top:8px;padding:11px 12px;border-radius:10px;border:1px solid #33353c;background:#0f1013;color:#f2f2ee;font:inherit}
  .sal-other:focus,.sal-txt:focus{outline:2px solid #d4ff3a;outline-offset:1px}
  .sal-chips{display:flex;gap:6px;margin-top:6px}.sal-chip{border:0;background:#262830;color:#cfd0ca;border-radius:8px;padding:6px 10px;font-size:13px;cursor:pointer}
  .sal-foot{grid-column:1/-1;display:flex;gap:12px;align-items:center;flex-wrap:wrap}
  .sal-note{color:#8d8f88;font-size:13px}
  .sal-wiz{position:fixed;top:0;left:0;right:0;height:100vh;height:100dvh;z-index:9001;background:#0f1013;display:flex;flex-direction:column;padding:max(16px,env(safe-area-inset-top)) 16px max(16px,env(safe-area-inset-bottom))}
  .sal-wtop{display:flex;align-items:center;gap:12px;max-width:640px;width:100%;margin:0 auto}
  .sal-prog{flex:1;height:6px;border-radius:9px;background:#24262c;overflow:hidden}.sal-prog i{display:block;height:100%;background:#d4ff3a;transition:width .25s}
  .sal-count{font-size:13px;color:#a7a8a2;white-space:nowrap}
  .sal-wbody{flex:1;overflow:auto;max-width:640px;width:100%;margin:22px auto 0}
  .sal-ctx{display:flex;align-items:center;gap:10px;font-weight:700;font-size:15px;margin:0 0 6px}
  .sal-antes{color:#a7a8a2;margin:0 0 18px;font-size:14px}
  .sal-wiz .sal-opt{font-size:16px;padding:12px 18px;min-height:48px}
  .sal-wnav{display:flex;gap:10px;justify-content:space-between;max-width:640px;width:100%;margin:12px auto 0}
  .sal-wnav .sal-big{flex:1}
  .sal-pre{white-space:pre-wrap;background:#17181d;border:1px solid #2b2d33;border-radius:12px;padding:14px;font:14px/1.5 system-ui,sans-serif}
  .sal-empty{color:#8d8f88}
  .sal-tour{position:fixed;inset:0;z-index:9600}
  .sal-lit,.sal-lit:disabled{opacity:1!important;filter:none!important}
  .sal-queda{display:grid;gap:14px}
  .sal-hole{position:fixed;border-radius:14px;box-shadow:0 0 0 9999px rgba(5,6,8,.78);outline:2px solid #d4ff3a;transition:all .25s;pointer-events:none}
  .sal-tcard{position:fixed;width:min(340px,calc(100vw - 24px));background:#f2f2ee;color:#111;border-radius:16px;padding:16px 16px 14px;font:15px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;box-shadow:0 12px 40px rgba(0,0,0,.4)}
  .sal-tcard h3{margin:0 0 6px;font-size:18px}.sal-tcard p{margin:0 0 8px}
  .sal-tstep{color:#666;font-size:13px}
  .sal-new{display:inline-block;background:#d4ff3a;color:#111;font-weight:800;font-size:11px;letter-spacing:.08em;text-transform:uppercase;padding:3px 8px;border-radius:99px;margin-bottom:6px}
  .sal-tbtns{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:6px}
  .sal-tcard .sal-ghost{color:#111;border-color:#ccc;padding:10px 12px}
  .sal-tcard .sal-big{padding:10px 14px}
  .sal-toast{position:fixed;left:50%;bottom:96px;transform:translate(-50%,20px);opacity:0;z-index:9500;background:#f2f2ee;color:#111;padding:10px 16px;border-radius:10px;font:600 14px system-ui,sans-serif;transition:.25s;max-width:90vw;text-align:center}
  .sal-toast.in{opacity:1;transform:translate(-50%,0)}
  `;
  document.head.appendChild(css);
  load(); flush();
  setTimeout(announce, 1500);
})();
