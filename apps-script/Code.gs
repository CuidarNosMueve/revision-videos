/**
 * API de Revisión de Videos sobre Google Sheets
 * ------------------------------------------------
 * 1. Abre el sheet → Extensiones → Apps Script → pega este archivo.
 * 2. Ejecuta una vez la función `setup`.
 * 3. Implementar → Nueva implementación → Tipo: Aplicación web
 *      Ejecutar como: Yo   ·   Quién tiene acceso: Cualquier persona
 * 4. Copia la URL que termina en /exec y pégala en config.js → sheetApi.
 * 5. Escribe en la pestaña Config la dirección de la app (GitHub Pages) para los enlaces "Abrir en app".
 *
 * Pestañas que mantiene:
 *   Resumen        → un renglón por programa y semana, con enlace a su pestaña y conteos.
 *   GC_S1, CA_S1…  → una pestaña por programa y semana (se crean solas al subir archivos nuevos).
 *   Videos         → todos los videos.
 *   Comentarios    → todos los comentarios con enlace al segundo exacto.
 *   Config         → dirección de la app y de la carpeta de Drive.
 * Todas tienen desplegables (estado) y filtros en los encabezados.
 * El estado se puede cambiar en cualquier pestaña: se copia solo a las demás.
 *
 * NOTIFICACIONES (push nativo a iPhone/Android con la app instalada + correo opcional):
 *   - Videos nuevos: SOLO a mano, desde "Control de la app" (menú de la app, contraseña) o
 *     ejecutando `enviarAvisoVideos` en el editor. La carpeta se revisa cada 10 min solo para organizar el sheet.
 *   - Comentarios a la mitad de un video → un solo aviso por video.
 *   - "Comentarios finalizados" → un aviso con todos los comentarios.
 *   Dispositivos registrados en la pestaña "Dispositivos". Correos opcionales en Config.
 */
const FIREBASE_PROJECT = 'thermal-proton-516416-h8';
const ADMIN_PIN = '4732'; // contraseña del "Control de la app" (se comprueba aquí, en el servidor)
const TAB_DEVICES = 'Dispositivos';
const DEVICE_HEADERS = ['token', 'autor', 'dispositivo', 'registrado', 'ultimo_uso'];

const TAB_RESUMEN = 'Resumen', TAB_VIDEOS = 'Videos', TAB_COMMENTS = 'Comentarios', TAB_CONFIG = 'Config';
const PROGRAMAS = { GC: 'Grupo de cocreación', CA: 'Carpas abrazo', CST: 'CST' }; // mismo orden que config.js
const FOLDER_ID = '1H0WjY-R63UuuhB4wWcAaVXrd39IQ0sQs';
const ESTADOS = ['pendiente', 'cambios', 'aprobado'];
const ESTADOS_COMENTARIO = ['abierto', 'resuelto'];
const GROUP_RE = /^[A-Z]+_S\d+$/;

const VIDEO_HEADERS = ['n', 'grupo', 'programa', 'semana', 'num', 'nombre', 'estado', 'comentarios', 'duracion', 'ver_video', 'carpeta', 'abrir_en_app', 'descripcion', 'tamano_mb', 'archivo', 'id', 'en_drive', 'actualizado', 'comentarios_finalizados', 'finalizado_por', 'aviso_mitad', 'aviso_final'];
const GROUP_HEADERS = ['num', 'nombre', 'estado', 'comentarios', 'duracion', 'ver_video', 'carpeta', 'abrir_en_app', 'descripcion', 'archivo', 'id', 'comentarios_finalizados'];
const COMMENT_HEADERS = ['id', 'video_id', 'grupo', 'video_nombre', 'segundo', 'tiempo', 'comentario', 'autor', 'fecha', 'estado', 'abrir_en_app', 'ver_video'];
const RESUMEN_HEADERS = ['programa', 'semana', 'pestaña', 'videos', 'pendientes', 'cambios', 'aprobados', 'comentarios', 'carpeta'];

const COLORS = { GC: '#7c5cff', CA: '#ff6a3d', CST: '#2a9d8f' };

/* ======================= instalación ======================= */
function setup() {
  const ss = SpreadsheetApp.getActive();
  const cfg = ss.getSheetByName(TAB_CONFIG) || ss.insertSheet(TAB_CONFIG);
  if (!cfg.getRange('A1').getValue()) {
    cfg.getRange('A1:B3').setValues([
      ['app_url', ''],
      ['carpeta_drive', 'https://drive.google.com/drive/folders/' + FOLDER_ID],
      ['nota', 'app_url: dirección de GitHub Pages, p. ej. https://usuario.github.io/revision-videos/opcion-3-inmersivo.html']
    ]);
  }
  const keys = cfg.getRange(1, 1, Math.max(cfg.getLastRow(), 1), 1).getValues().map(r => String(r[0]));
  [['correos_avisos', '', 'Correos (separados por coma) que también reciben los avisos por email. Opcional.'],
   ['leandro_registrado', '', 'Fecha en que Leandro entró a la app. Vacío = la app pregunta "¿Eres Leandro?" al abrir.']]
    .forEach(r => { if (keys.indexOf(r[0]) < 0) cfg.appendRow(r); });
  ensureTab(TAB_COMMENTS, COMMENT_HEADERS);
  ensureTab(TAB_VIDEOS, VIDEO_HEADERS);
  ensureTab(TAB_RESUMEN, RESUMEN_HEADERS);
  ensureTab(TAB_DEVICES, DEVICE_HEADERS);
  // Revisa la carpeta cada 10 minutos para avisar de videos nuevos
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'checkNewVideos').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('checkNewVideos').timeBased().everyMinutes(10).create();
  checkNewVideos(); // primera lectura (no avisa: solo memoriza lo que ya existe)
}

/* ======================= web app ======================= */
function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || 'list';
  if (action === 'list') return json({ ok: true, videos: readVideos(), comments: readComments(), leandro: !!getConfigValue('leandro_registrado') });
  return json({ ok: false, error: 'Acción desconocida: ' + action });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const body = JSON.parse(e.postData.contents || '{}');
    if (body.action === 'pendientes' || body.action === 'avisarNuevos') {
      if (String(body.pin) !== ADMIN_PIN) return json({ ok: false, error: 'PIN' });
      if (body.action === 'pendientes') return json(Object.assign({ ok: true }, videosSinAnunciar()));
      return json(Object.assign({ ok: true }, enviarAvisoVideos(body.titulo, body.texto)));
    }
    switch (body.action) {
      case 'add': addComment(body.comment); break;
      case 'delete': deleteComment(body.id); break;
      case 'status': setStatus(body.videoId, body.estado); break;
      case 'syncVideos': syncVideos(body.videos || [], body.source); break;
      case 'subscribe': subscribe(body); break;
      case 'soyLeandro': if (!getConfigValue('leandro_registrado')) setConfigValue('leandro_registrado', new Date()); break;
      case 'unsubscribe': unsubscribe(body.token); break;
      case 'milestone': milestone(body); break;
      case 'reopen': reopen(body.videoId); break;
      default: throw new Error('Acción desconocida: ' + body.action);
    }
    return json({ ok: true });
  } catch (err) {
    return json({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

/* Cambiar el estado en una pestaña lo copia a las demás (activador simple, no requiere permisos extra) */
function onEdit(e) {
  const sh = e.range.getSheet(), name = sh.getName();
  if (e.range.getRow() < 2 || e.range.getNumRows() > 1) return;
  if (name !== TAB_VIDEOS && !GROUP_RE.test(name)) return;
  const field = header(sh)[e.range.getColumn() - 1];
  if (field !== 'estado' && field !== 'descripcion' && field !== 'comentarios_finalizados') return;
  const id = String(sh.getRange(e.range.getRow(), header(sh).indexOf('id') + 1).getValue());
  if (!id) return;
  writeField(id, field, e.range.getValue(), name);
}

/* ======================= lectura ======================= */
function header(sh) { return sh.getLastColumn() ? sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String) : []; }

function rows(tabName) {
  const sh = SpreadsheetApp.getActive().getSheetByName(tabName);
  if (!sh || sh.getLastRow() < 2) return [];
  const values = sh.getDataRange().getValues();
  const h = values.shift().map(String);
  return values.filter(r => r.some(c => c !== '')).map(r => Object.fromEntries(h.map((k, i) => [k, r[i]])));
}

function readVideos() {
  return rows(TAB_VIDEOS)
    .filter(r => String(r.en_drive || 'sí') !== 'no')
    .map((r, i) => ({
      id: String(r.id || 'v' + (i + 1)),
      nombre: String(r.nombre || ''),
      grupo: String(r.grupo || ''),
      url: String(r.ver_video || ''),
      descripcion: String(r.descripcion || ''),
      estado: String(r.estado || 'pendiente').toLowerCase(),
      mitad: !!r.aviso_mitad,
      final: String(r.comentarios_finalizados) === 'sí',
      finalizadoPor: String(r.finalizado_por || '')
    }));
}

function readComments() {
  return rows(TAB_COMMENTS).map(r => ({
    id: String(r.id),
    videoId: String(r.video_id),
    videoNombre: String(r.video_nombre),
    t: Number(r.segundo) || 0,
    texto: String(r.comentario),
    autor: String(r.autor || ''),
    fecha: r.fecha instanceof Date ? r.fecha.toISOString() : String(r.fecha || '')
  }));
}

/* ======================= organizar pestañas ======================= */
function syncVideos(list, source) {
  const ss = SpreadsheetApp.getActive();
  const cfg = getConfig();
  const prevAll = {};
  rows(TAB_VIDEOS).forEach(r => { if (r.id) prevAll[String(r.id)] = r; });
  // lo escrito en las pestañas de semana manda (es donde se revisa)
  ss.getSheets().filter(s => GROUP_RE.test(s.getName())).forEach(s => rows(s.getName()).forEach(r => {
    if (!r.id) return; const p = prevAll[String(r.id)] = prevAll[String(r.id)] || {};
    if (r.estado) p.estado = r.estado; if (r.descripcion) p.descripcion = r.descripcion;
    if (r.comentarios_finalizados) p.comentarios_finalizados = r.comentarios_finalizados;
  }));
  const counts = {};
  rows(TAB_COMMENTS).forEach(c => { counts[String(c.video_id)] = (counts[String(c.video_id)] || 0) + 1; });

  const order = Object.keys(PROGRAMAS);
  const po = p => { const i = order.indexOf(p); return i < 0 ? 99 : i; };
  list.sort((a, b) => (po(a.programa) - po(b.programa)) || String(a.programa).localeCompare(String(b.programa)) ||
    ((Number(a.semana) || 999) - (Number(b.semana) || 999)) || ((Number(a.num) || 999) - (Number(b.num) || 999)) || natural(a.archivo, b.archivo));

  const now = new Date();
  const items = list.map((v, i) => {
    const prev = prevAll[v.id] || {};
    const estado = ESTADOS.indexOf(String(prev.estado).toLowerCase()) >= 0 ? String(prev.estado).toLowerCase() : 'pendiente';
    const keep = {};
    ['duracion', 'tamano_mb', 'comentarios_finalizados', 'finalizado_por', 'aviso_mitad', 'aviso_final'].forEach(h => { if (prev[h] !== undefined && prev[h] !== '') keep[h] = prev[h]; });
    const fresh = {}; Object.keys(v).forEach(k => { if (v[k] !== '' && v[k] !== null && v[k] !== undefined) fresh[k] = v[k]; });
    return Object.assign(keep, fresh, {
      n: i + 1, estado, descripcion: prev.descripcion || '', comentarios: counts[v.id] || 0,
      ver_video: v.url || ('https://drive.google.com/file/d/' + v.id + '/view'),
      carpeta: cfg.carpeta, abrir_en_app: cfg.app ? cfg.app + '#' + v.id : '',
      programa_nombre: PROGRAMAS[v.programa] || v.programa || '', en_drive: 'sí', actualizado: now
    });
  });
  if (source === 'drive') {
    const seen = {}; items.forEach(v => seen[v.id] = true);
    Object.keys(prevAll).filter(id => !seen[id] && prevAll[id].nombre).forEach(id => items.push(Object.assign({}, prevAll[id], { n: '', en_drive: 'no' })));
  }

  // Videos (todos)
  writeTable(TAB_VIDEOS, VIDEO_HEADERS, items.map(v => Object.assign({}, v, { programa: v.programa_nombre || v.programa })), { estadoCol: 'estado' });

  // Una pestaña por programa y semana
  const groups = {};
  items.filter(v => v.grupo && v.en_drive !== 'no').forEach(v => (groups[v.grupo] = groups[v.grupo] || []).push(v));
  Object.keys(groups).forEach(g => {
    const sh = writeTable(g, GROUP_HEADERS, groups[g], { estadoCol: 'estado' });
    const prog = g.split('_')[0];
    if (COLORS[prog]) sh.setTabColor(COLORS[prog]);
  });

  writeResumen(groups, counts, cfg);
  orderTabs(Object.keys(groups));
}

function writeResumen(groups, counts, cfg) {
  const ss = SpreadsheetApp.getActive();
  const data = Object.keys(groups).map(g => {
    const vs = groups[g], prog = g.split('_')[0];
    const c = s => vs.filter(v => v.estado === s).length;
    return {
      programa: PROGRAMAS[prog] || prog, semana: Number(g.split('_S')[1]), pestaña: g,
      videos: vs.length, pendientes: c('pendiente'), cambios: c('cambios'), aprobados: c('aprobado'),
      comentarios: vs.reduce((a, v) => a + (counts[v.id] || 0), 0), carpeta: cfg.carpeta,
      _gid: ss.getSheetByName(g).getSheetId()
    };
  });
  writeTable(TAB_RESUMEN, RESUMEN_HEADERS, data, { links: { 'pestaña': r => '#gid=' + r._gid } });
}

/* Escribe una tabla con enlaces (texto enriquecido, sin fórmulas), desplegables y filtros */
function writeTable(name, headers, data, opt) {
  opt = opt || {};
  const sh = ensureTab(name, headers);
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, Math.max(sh.getLastColumn(), headers.length)).clearContent().clearDataValidations();
  if (sh.getFilter()) sh.getFilter().remove();
  if (data.length) {
    const linkCols = { ver_video: 'Ver video', carpeta: 'Abrir carpeta', abrir_en_app: 'Abrir en app' };
    const values = data.map(r => headers.map(h => linkCols[h] ? '' : (r[h] === undefined ? '' : r[h])));
    sh.getRange(2, 1, values.length, headers.length).setValues(values);
    headers.forEach((h, ci) => {
      const custom = opt.links && opt.links[h];
      if (!linkCols[h] && !custom) return;
      const rich = data.map(r => {
        const url = custom ? custom(r) : r[h];
        const text = custom ? String(r[h]) : linkCols[h];
        return [url ? SpreadsheetApp.newRichTextValue().setText(text).setLinkUrl(url).build()
                    : SpreadsheetApp.newRichTextValue().setText(custom ? String(r[h]) : '').build()];
      });
      sh.getRange(2, ci + 1, rich.length, 1).setRichTextValues(rich);
    });
    const fc = headers.indexOf('comentarios_finalizados') + 1;
    if (fc > 0) sh.getRange(2, fc, data.length + 200, 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['sí', 'no'], true).build());
    if (opt.estadoCol) {
      const c = headers.indexOf(opt.estadoCol) + 1;
      sh.getRange(2, c, Math.max(data.length, 1) + 200, 1).setDataValidation(
        SpreadsheetApp.newDataValidation().requireValueInList(ESTADOS, true).setAllowInvalid(false).build());
    }
  }
  sh.getRange(1, 1, Math.max(sh.getLastRow(), 2), headers.length).createFilter(); // filtros (desplegables) en encabezados
  return sh;
}

function ensureTab(name, headers) {
  const ss = SpreadsheetApp.getActive();
  const sh = ss.getSheetByName(name) || ss.insertSheet(name);
  sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setFontColor('#d4ff3a').setBackground('#15161a');
  if (sh.getLastColumn() > headers.length) sh.getRange(1, headers.length + 1, 1, sh.getLastColumn() - headers.length).clearContent();
  sh.setFrozenRows(1);
  return sh;
}

function orderTabs(groupNames) {
  const ss = SpreadsheetApp.getActive();
  const wanted = [TAB_RESUMEN].concat(groupNames, [TAB_VIDEOS, TAB_COMMENTS, TAB_CONFIG]);
  wanted.forEach((n, i) => { const sh = ss.getSheetByName(n); if (sh) { ss.setActiveSheet(sh); ss.moveActiveSheet(i + 1); } });
}

function getConfig() {
  const sh = SpreadsheetApp.getActive().getSheetByName(TAB_CONFIG);
  const map = {};
  if (sh && sh.getLastRow()) sh.getRange(1, 1, sh.getLastRow(), 2).getValues().forEach(r => map[String(r[0])] = String(r[1] || ''));
  return { app: map.app_url || '', carpeta: map.carpeta_drive || 'https://drive.google.com/drive/folders/' + FOLDER_ID };
}

/* Copia estado/descripcion de un video a Videos y a su pestaña de semana */
function writeField(id, field, value, skipTab) {
  const ss = SpreadsheetApp.getActive();
  ss.getSheets().filter(s => (s.getName() === TAB_VIDEOS || GROUP_RE.test(s.getName())) && s.getName() !== skipTab).forEach(s => {
    const r = findRow(s, 'id', id), c = header(s).indexOf(field) + 1;
    if (r > 0 && c > 0) s.getRange(r, c).setValue(value);
  });
}

function natural(a, b) {
  const ax = String(a || '').toLowerCase().match(/\d+|\D+/g) || [], bx = String(b || '').toLowerCase().match(/\d+|\D+/g) || [];
  for (let i = 0; i < Math.max(ax.length, bx.length); i++) {
    const x = ax[i], y = bx[i];
    if (x === undefined) return -1; if (y === undefined) return 1;
    if (/^\d/.test(x) && /^\d/.test(y) && Number(x) !== Number(y)) return Number(x) - Number(y);
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/* ======================= comentarios y estado ======================= */
function addComment(c) {
  if (!c || !c.id) throw new Error('Comentario inválido');
  const sh = ensureTab(TAB_COMMENTS, COMMENT_HEADERS);
  if (findRow(sh, 'id', c.id) > 0) return; // ya existe (p. ej. "deshacer")
  const t = Number(c.t) || 0, cfg = getConfig();
  const row = { id: c.id, video_id: c.videoId, grupo: c.grupo || '', video_nombre: c.videoNombre || '', segundo: t, tiempo: fmt(t),
    comentario: c.texto, autor: c.autor || '', fecha: c.fecha ? new Date(c.fecha) : new Date(), estado: 'abierto' };
  sh.appendRow(COMMENT_HEADERS.map(h => row[h] === undefined ? '' : row[h]));
  const r = sh.getLastRow(), H = COMMENT_HEADERS;
  const link = (h, text, url) => url && sh.getRange(r, H.indexOf(h) + 1).setRichTextValue(SpreadsheetApp.newRichTextValue().setText(text).setLinkUrl(url).build());
  link('abrir_en_app', 'Ir a ' + fmt(t), cfg.app ? cfg.app + '#' + c.videoId + ':' + Math.floor(t) : '');
  link('ver_video', 'Ver video', 'https://drive.google.com/file/d/' + c.videoId + '/view');
  sh.getRange(r, H.indexOf('estado') + 1).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(ESTADOS_COMENTARIO, true).build());
  updateCount(c.videoId);
}

function deleteComment(id) {
  const sh = SpreadsheetApp.getActive().getSheetByName(TAB_COMMENTS);
  const row = findRow(sh, 'id', id);
  if (row < 1) return;
  const videoId = sh.getRange(row, header(sh).indexOf('video_id') + 1).getValue();
  sh.deleteRow(row);
  updateCount(videoId);
}

function updateCount(videoId) {
  const n = rows(TAB_COMMENTS).filter(x => String(x.video_id) === String(videoId)).length;
  writeField(String(videoId), 'comentarios', n, null);
}

function setStatus(videoId, estado) {
  if (ESTADOS.indexOf(estado) < 0) throw new Error('Estado inválido');
  writeField(String(videoId), 'estado', estado, null);
}

/* ======================= utilidades ======================= */
function findRow(sh, field, id) {
  if (!sh || sh.getLastRow() < 2) return -1;
  const c = header(sh).indexOf(field) + 1;
  if (c < 1) return -1;
  const ids = sh.getRange(2, c, sh.getLastRow() - 1, 1).getValues().map(r => String(r[0]));
  const i = ids.indexOf(String(id));
  return i < 0 ? -1 : i + 2;
}

function fmt(t) {
  const m = Math.floor(t / 60), s = Math.floor(t % 60);
  return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}


/* ======================= notificaciones ======================= */
function subscribe(b) {
  if (!b.token) return;
  const sh = ensureTab(TAB_DEVICES, DEVICE_HEADERS);
  const r = findRow(sh, 'token', b.token), now = new Date();
  if (r > 0) sh.getRange(r, 2, 1, 4).setValues([[b.autor || '', b.dispositivo || '', sh.getRange(r, 4).getValue() || now, now]]);
  else sh.appendRow([b.token, b.autor || '', b.dispositivo || '', now, now]);
}

function unsubscribe(token) {
  const sh = SpreadsheetApp.getActive().getSheetByName(TAB_DEVICES);
  const r = findRow(sh, 'token', token);
  if (r > 0) sh.deleteRow(r);
}

/* Avisos de comentarios: uno a la mitad y uno al finalizar, por video */
function milestone(b) {
  const sv = SpreadsheetApp.getActive().getSheetByName(TAB_VIDEOS);
  const row = findRow(sv, 'id', b.videoId);
  const h = header(sv), col = k => h.indexOf(k) + 1;
  const get = k => row > 0 && col(k) > 0 ? sv.getRange(row, col(k)).getValue() : '';
  const set = (k, v) => { if (row > 0 && col(k) > 0) sv.getRange(row, col(k)).setValue(v); };
  const cfg = getConfig();
  const link = cfg.app ? cfg.app + '#' + b.videoId : 'https://drive.google.com/file/d/' + b.videoId + '/view';
  const titulo = (b.grupo ? b.grupo + ' · ' : '') + (b.nombre || 'Video');
  const comentarios = rows(TAB_COMMENTS).filter(c => String(c.video_id) === String(b.videoId)).sort((x, y) => x.segundo - y.segundo);
  const n = comentarios.length;
  if (b.tipo === 'mitad') {
    if (get('aviso_mitad')) return; // un solo aviso
    set('aviso_mitad', new Date());
    notifyAll('Comentarios a la mitad', `${titulo} · ${n} comentario${n === 1 ? '' : 's'} hasta ahora`, link,
      `<p><b>${esc(titulo)}</b> va por la mitad de la revisión con ${n} comentario${n === 1 ? '' : 's'}.</p>` + listHtml(comentarios), 'mitad-' + b.videoId);
  } else if (b.tipo === 'final') {
    writeField(String(b.videoId), 'comentarios_finalizados', 'sí', null);
    set('finalizado_por', b.autor || '');
    if (get('aviso_final')) return; // un solo aviso
    set('aviso_final', new Date());
    notifyAll('Comentarios finalizados', `${titulo} · ${n} comentario${n === 1 ? '' : 's'}${b.autor ? ' · ' + b.autor : ''}`, link,
      `<p><b>${esc(titulo)}</b>: comentarios finalizados${b.autor ? ' por ' + esc(b.autor) : ''}.</p>` + listHtml(comentarios), 'final-' + b.videoId);
  }
}

function reopen(videoId) {
  writeField(String(videoId), 'comentarios_finalizados', 'no', null);
  const sv = SpreadsheetApp.getActive().getSheetByName(TAB_VIDEOS);
  const row = findRow(sv, 'id', videoId), c = header(sv).indexOf('aviso_final') + 1;
  if (row > 0 && c > 0) sv.getRange(row, c).setValue('');
}

/* Cada 10 min: videos nuevos en la carpeta → aviso + organiza el sheet */
function checkNewVideos() {
  const props = PropertiesService.getScriptProperties();
  const known = JSON.parse(props.getProperty('known_ids') || 'null');
  const files = [];
  const it = DriveApp.getFolderById(FOLDER_ID).getFiles();
  while (it.hasNext()) {
    const f = it.next();
    if (String(f.getMimeType()).indexOf('video/') !== 0) continue;
    files.push(Object.assign({ id: f.getId(), archivo: f.getName(), tamano_mb: Math.round(f.getSize() / 1048576), url: 'https://drive.google.com/file/d/' + f.getId() + '/view' }, parseName(f.getName())));
  }
  props.setProperty('known_ids', JSON.stringify(files.map(f => f.id)));
  if (!known) return;                       // primera vez: solo memoriza
  const nuevos = files.filter(f => known.indexOf(f.id) < 0);
  if (!nuevos.length) return;
  syncVideos(files, 'drive');               // agrega filas y pestañas de semana nuevas (sin avisar)
}

/* Videos de la carpeta que todavía no se han anunciado */
function videosSinAnunciar() {
  const props = PropertiesService.getScriptProperties();
  const files = [];
  const it = DriveApp.getFolderById(FOLDER_ID).getFiles();
  while (it.hasNext()) {
    const f = it.next();
    if (String(f.getMimeType()).indexOf('video/') === 0) files.push(Object.assign({ id: f.getId(), archivo: f.getName(), subido: f.getDateCreated() }, parseName(f.getName())));
  }
  let announced = JSON.parse(props.getProperty('announced_ids') || 'null');
  if (!announced) { // primera vez: lo que ya estaba se da por anunciado
    announced = files.map(f => f.id);
    props.setProperty('announced_ids', JSON.stringify(announced));
  }
  const nuevos = files.filter(f => announced.indexOf(f.id) < 0)
    .sort((x, y) => natural(x.archivo, y.archivo))
    .map(f => ({ id: f.id, nombre: f.nombre, grupo: f.grupo, archivo: f.archivo, subido: f.subido.toISOString() }));
  const dev = SpreadsheetApp.getActive().getSheetByName(TAB_DEVICES);
  return { nuevos, total: files.length, dispositivos: dev ? Math.max(dev.getLastRow() - 1, 0) : 0, _ids: files.map(f => f.id) };
}

/* AVISO MANUAL de videos montados: una notificación con los videos aún no anunciados.
 * titulo/texto opcionales (desde el Control de la app o desde Config → aviso_titulo / aviso_texto). */
function enviarAvisoVideos(titulo, texto) {
  const st = videosSinAnunciar(), nuevos = st.nuevos;
  titulo = titulo || getConfigValue('aviso_titulo');
  texto = texto || getConfigValue('aviso_texto');
  if (!nuevos.length && !texto) return { enviado: false, motivo: 'No hay videos nuevos sin anunciar', dispositivos: st.dispositivos };
  const cfg = getConfig();
  const grupos = [...new Set(nuevos.map(f => f.grupo).filter(String))];
  const t = titulo || (nuevos.length === 1 ? 'Nuevo video para revisar' : nuevos.length + ' videos nuevos para revisar');
  const c = texto || (nuevos.length === 1 ? (nuevos[0].grupo ? nuevos[0].grupo + ' · ' : '') + nuevos[0].nombre
    : (grupos.length ? 'En ' + grupos.join(', ') : nuevos.map(f => f.nombre).slice(0, 3).join(', ')));
  const link = cfg.app ? cfg.app + (nuevos[0] ? '#' + nuevos[0].id : '') : 'https://drive.google.com/drive/folders/' + FOLDER_ID;
  syncVideos(listarCarpeta(), 'drive'); // deja el sheet al día con lo montado
  const res = notifyAll(t, c, link, '<ul>' + nuevos.map(f => `<li>${esc((f.grupo ? f.grupo + ' · ' : '') + f.nombre)}</li>`).join('') + '</ul>', 'nuevos');
  PropertiesService.getScriptProperties().setProperty('announced_ids', JSON.stringify(st._ids));
  setConfigValue('aviso_titulo', ''); setConfigValue('aviso_texto', '');
  console.log('Aviso enviado: ' + t + ' · ' + c);
  return { enviado: true, titulo: t, texto: c, videos: nuevos.length, dispositivos: res.enviados, fallidos: res.fallidos };
}

function listarCarpeta() {
  const out = [], it = DriveApp.getFolderById(FOLDER_ID).getFiles();
  while (it.hasNext()) {
    const f = it.next();
    if (String(f.getMimeType()).indexOf('video/') === 0)
      out.push(Object.assign({ id: f.getId(), archivo: f.getName(), tamano_mb: Math.round(f.getSize() / 1048576), url: 'https://drive.google.com/file/d/' + f.getId() + '/view' }, parseName(f.getName())));
  }
  return out;
}

function setConfigValue(key, value) {
  const sh = SpreadsheetApp.getActive().getSheetByName(TAB_CONFIG);
  if (!sh || !sh.getLastRow()) return;
  const keys = sh.getRange(1, 1, sh.getLastRow(), 1).getValues().map(r => String(r[0]));
  const i = keys.indexOf(key);
  if (i >= 0) sh.getRange(i + 1, 2).setValue(value);
}

function parseName(file) {
  const base = String(file).replace(/\.[^.]+$/, '').trim();
  const m = base.match(/^([A-Za-z]+)[_\s-]+S?(\d+)(?:[-_.](\d+))?[_\s-]+(.+)$/i);
  if (!m) return { nombre: base.replace(/_+/g, ' '), programa: '', semana: '', num: '', grupo: '', codigo: '' };
  const prog = m[1].toUpperCase(), sem = Number(m[2]), num = m[3] ? Number(m[3]) : '';
  return { nombre: m[4].replace(/_+/g, ' ').trim(), programa: prog, semana: sem, num: num, grupo: prog + '_S' + sem, codigo: prog + '_S' + sem + (num !== '' ? ' · ' + num : '') };
}

/* Envía a todos los dispositivos (push FCM) y a los correos de Config */
function notifyAll(title, body, link, html, tag) {
  const sh = SpreadsheetApp.getActive().getSheetByName(TAB_DEVICES);
  const tokens = sh && sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(r => String(r[0])).filter(String) : [];
  const dead = []; let errores = 0;
  const reqs = tokens.map(t => ({
    url: 'https://fcm.googleapis.com/v1/projects/' + FIREBASE_PROJECT + '/messages:send',
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'x-goog-user-project': FIREBASE_PROJECT },
    payload: JSON.stringify({ message: { token: t,
      notification: { title: title, body: body },
      webpush: { notification: { icon: 'icons/icon-192.png', tag: tag || 'revision', renotify: true }, fcm_options: link ? { link: link } : undefined } } })
  }));
  if (reqs.length) UrlFetchApp.fetchAll(reqs).forEach((r, i) => {
    const code = r.getResponseCode();
    if (code === 404 || (code === 400 && /UNREGISTERED|INVALID_ARGUMENT/.test(r.getContentText()))) dead.push(tokens[i]);
    else if (code >= 300) { errores++; console.warn('FCM ' + code + ': ' + r.getContentText()); }
  });
  dead.forEach(unsubscribe);
  const resultado = { enviados: tokens.length - dead.length - errores, fallidos: dead.length + errores };
  const mails = (getConfigValue('correos_avisos') || '').split(/[,;\s]+/).filter(x => /@/.test(x));
  if (mails.length) MailApp.sendEmail({ to: mails.join(','), subject: '[Revisión] ' + title + ' · ' + body,
    htmlBody: `<div style="font-family:sans-serif">${html || '<p>' + esc(body) + '</p>'}${link ? `<p><a href="${link}">Abrir</a></p>` : ''}</div>` });
  return resultado;
}

function listHtml(cs) {
  if (!cs.length) return '';
  return '<ol>' + cs.map(c => `<li><b>${fmt(Number(c.segundo) || 0)}</b> ${esc(c.comentario)}${c.autor ? ' <i>— ' + esc(c.autor) + '</i>' : ''}</li>`).join('') + '</ol>';
}
function esc(t) { return String(t || '').replace(/[&<>"]/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[m]); }
function getConfigValue(key) {
  const sh = SpreadsheetApp.getActive().getSheetByName(TAB_CONFIG);
  if (!sh || !sh.getLastRow()) return '';
  const r = sh.getRange(1, 1, sh.getLastRow(), 2).getValues().find(x => String(x[0]) === key);
  return r ? String(r[1] || '') : '';
}

/* Prueba manual: ejecútala desde el editor para enviar un aviso de prueba a todos los dispositivos */
function probarAviso() { notifyAll('Prueba de avisos', 'Si ves esto, las notificaciones funcionan ✓', getConfig().app || ''); }
