# Revisión de videos

**App para iPhone, Android y computador.** Es una app web instalable (PWA): se publica en GitHub Pages y se agrega a la pantalla de inicio.
- **iPhone:** Safari → Compartir → *Agregar a pantalla de inicio*.
- **Android:** Chrome → ⋮ → *Instalar app*.

Se abre a pantalla completa con su ícono, respeta el notch y la barra inferior, y abre sin conexión con la última versión.

App web estática para revisar videos con comentarios por tiempo. Tiene **3 diseños** que comparten la misma lógica (`core.js`):

| Archivo | Diseño | Para quién |
|---|---|---|
| `opcion-1-estudio.html` | **Sala de Corte**: editor oscuro de 3 columnas | Equipo de edición en escritorio |
| `opcion-2-editorial.html` | **Galeradas**: editorial claro con notas al margen numeradas | Clientes y aprobaciones |
| `opcion-3-inmersivo.html` | **Pulso**: inmersivo con paneles de vidrio y gestos | Revisión rápida, móvil o tablet |

`index.html` lleva directo al último diseño usado (o al 1 la primera vez).

## Funciones

- **Comentarios por tiempo**: botón "Comentar en 00:12" o tecla `C`. El video se pausa y el comentario queda en ese segundo. Al hacer clic en un comentario, o en su marca en la línea de tiempo, el video salta a ese momento.
- **Borrar comentarios**: el botón de basura los borra, y el aviso de abajo da 6 s para **deshacer**.
- **Scroll sobre el video**: con el scroll lateral del trackpad, `Shift` + rueda, arrastrando con el mouse o deslizando con el dedo se recorre el video. Un indicador muestra el tiempo y cuánto se movió.
- **Navegación entre videos**: lista o miniaturas, botones anterior/siguiente con el nombre del video, teclas `↑ ↓`, `[ ]`, `N`/`P`. En *Pulso*, el scroll o swipe vertical también cambia de video.
- **Miniaturas útiles**: imagen del video, número, duración, estado (Por revisar / Cambios / Aprobado), cantidad de comentarios y marcas donde hay comentarios.
- **Estado por video**: Por revisar · Requiere cambios · Aprobado.
- **Videos locales**: arrastra archivos de video a la página para revisarlos sin subirlos. Solo viven en esa pestaña.
- Atajos: `Espacio` reproducir/pausar · `← →` ±1 s (`Shift` ±5 s) · `, .` cuadro a cuadro · `J L` ±10 s · `M` silencio · `F` pantalla completa · `?` ayuda.

## Videos desde Google Drive (en vivo)

`config.js` ya apunta a la carpeta **1.3.2.0 REVISION INTERNA PACK 2**. La app lista la carpeta sola y cada 45 s revisa si hay videos nuevos. Los videos se reproducen por streaming con la API de Drive, así que se puede saltar a cualquier segundo y funcionan archivos grandes.

- Ordena por nombre de archivo: `CST_1-4` va antes de `CST_1-10`.
- Limpia los nombres: `CST_1-10_Silencio matutino.mp4` se muestra como **Silencio matutino**, con el código `CST 1-10` debajo.
- Miniaturas y duración vienen de Drive.

La clave ya está en `config.js` (proyecto de Google Cloud "Revision videos", limitada a Google Drive API). Si necesitas otra: Google Cloud Console → proyecto nuevo → habilitar **Google Drive API** → Credenciales → **Clave de API**. Luego restríngela a `https://TU-USUARIO.github.io/*` y solo a Drive API. La carpeta debe estar compartida como "Cualquier persona con el enlace".

## Versiones livianas para revisar

La app reproduce las **versiones livianas** de la subcarpeta de Drive **LIVIANOS**: 540×960, unos 4–6 MB por video frente a 100–180 MB del original, con un fotograma clave cada medio segundo para recorrer el video de lado a lado sin saltos. Cada video se descarga completo al abrirlo y deja precargado el siguiente.

- Nombre: igual al original + `_LIVIANO.mp4`. Ejemplo: `CST_2-1_Es normal estar alerta_LIVIANO.mp4`.
- Si un video no tiene liviano, la app usa el original.
- Para crear uno con ffmpeg:
  `ffmpeg -i ORIGINAL.mp4 -vf scale=540:960 -c:v libx264 -preset veryfast -crf 27 -maxrate 1800k -bufsize 3600k -g 15 -keyint_min 15 -sc_threshold 0 -c:a aac -b:a 96k -movflags +faststart ORIGINAL_LIVIANO.mp4`

## Todo queda guardado (cualquier dispositivo)

- Comentarios, estados, "comentarios finalizados" y avisos se guardan en el sheet y se ven en cualquier dispositivo.
- La app trae lo nuevo **cada 15 s** y cada vez que se vuelve a abrir.
- **Sin internet**, lo que hagas queda en cola en el celular y se envía solo al volver la conexión.
- Cada comentario guarda el **nombre del video** (con su código, p. ej. "CST 2-1 · Es normal estar alerta") y el **tiempo exacto** (segundo y mm:ss).

## Notificaciones nativas

La app instalada en la pantalla de inicio recibe notificaciones del sistema **aunque esté cerrada**: en Android y en iPhone con iOS 16.4 o posterior.

1. Abre la app instalada y toca la **campana** (Activar avisos). Acepta el permiso.
2. Llegan avisos cuando:
   - **hay videos nuevos**: este aviso es **manual**. Se envía cuando lo pides, ejecutando `enviarAvisoVideos` en el editor del script. El aviso agrupa todos los videos que aún no se han anunciado. Si quieres un texto propio, escríbelo antes en Config → `aviso_titulo` / `aviso_texto`;
   - un video llega a la **mitad de su revisión**: ya se vio la mitad y tiene al menos un comentario. Es **un solo aviso** por video;
   - alguien toca **"Comentarios finalizados"**: un aviso con todos los comentarios. Se puede deshacer en los 6 s siguientes.
3. Opcional: escribe correos en Config → `correos_avisos` para recibir los mismos avisos por email.

Los envía Firebase Cloud Messaging (proyecto "Revision videos") desde el script del sheet. Los dispositivos registrados quedan en la pestaña **Dispositivos**.

## Control de la app (solo Leandro)

- La primera vez, la app pregunta **"¿Eres Leandro?"**. Cuando Leandro responde que sí, en ningún dispositivo se vuelve a preguntar y los demás entran sin identificarse. Para volver a preguntar, borra Config → `leandro_registrado`.
- En el dispositivo de Leandro, el **Menú** tiene la entrada **🔒 Control de la app**, con contraseña **4732**. Ahí la app revisa la carpeta, dice **cuántos videos nuevos hay montados** y cuáles son, y muestra un **botón grande para enviar el aviso**. El mensaje se puede personalizar.
- La contraseña también se comprueba en el script, así que nadie puede enviar avisos sin ella.

## Elegir diseño

La app abre directo en el **diseño 1 (Sala de Corte)**. La primera vez aparece un mensaje que explica que hay 3 diseños; hay que tocar **Cerrar** para seguir. El diseño se cambia con los botones **1 2 3** o en *Menú → Cambiar diseño*, y la app abre siempre en el último que elegiste.

## Programas y semanas

Los videos se dividen solos según el nombre del archivo:

| Archivo | Programa | Pestaña |
|---|---|---|
| `GC_S1_3_Bienvenida.mp4` | Grupo de cocreación · semana 1 · nº 3 | `GC_S1` |
| `CA_S1_Primer abrazo.mp4` | Carpas abrazo · semana 1 | `CA_S1` |
| `CST_1-4_Sentir sin pelear.mp4` | CST · semana 1 · nº 4 | `CST_S1` |

- En la app hay un **desplegable de programa y semana**, que recuerda lo último que elegiste.
- En el sheet, cada programa y semana tiene **su propia pestaña**. Se crean solas cuando aparece una semana nueva en la carpeta.
- Los nombres de los programas se cambian en `config.js` → `programas` y en `Code.gs` → `PROGRAMAS`.

## El sheet

| Pestaña | Qué tiene |
|---|---|
| **Resumen** | Un renglón por programa y semana: enlace a su pestaña, videos, pendientes, cambios, aprobados, comentarios y enlace a la carpeta |
| **GC_S1, CA_S1, CST_S1…** | Los videos de esa semana: desplegable de **estado** y enlaces **Ver video**, **Abrir carpeta** y **Abrir en app** |
| **Videos** | Todos los videos juntos |
| **Comentarios** | Cada comentario con desplegable **abierto / resuelto** y enlace al **segundo exacto** en la app |
| **Config** | `app_url`: pega aquí la dirección de GitHub Pages para activar los enlaces "Abrir en app" |

Todas las pestañas tienen **filtros desplegables** en los encabezados. El estado se cambia en la pestaña de la semana y se refleja solo en Videos y en Resumen.

## Actualizar y organizar

- La app revisa la carpeta **cada 45 s** (`refreshSeconds` en `config.js`).
- **Jalar hacia abajo** en el celular, el botón ↻ o la tecla `R` actualizan al instante.
- Tras cada lectura, la pestaña **Videos** del sheet se reorganiza: orden por código, videos nuevos, duración, tamaño, número de comentarios y `en_drive = no` para los que se sacaron de la carpeta. El estado y la descripción que escribas a mano se conservan.

## Primera vez: recorrido guiado

La primera vez que se abre cada diseño, la pantalla se oscurece y se ilumina solo la parte a la que hay que prestar atención, paso a paso. El primer paso presenta los **3 diseños** y el selector `1 2 3` para cambiar entre ellos. El recorrido se puede repetir desde *Ayuda → Ver recorrido guiado*.

## Conectar con Google Sheets

El sheet **App ajustes** ya tiene dos pestañas:

- **Videos**: `id · nombre · url · miniatura · descripcion · estado`. Con la carpeta de Drive no hace falta llenarla a mano: guarda el estado de cada video y, si cambias `nombre` o `descripcion`, la app usa tu texto.
- **Comentarios**: la app escribe aquí: `id · video_id · video_nombre · segundo · tiempo · comentario · autor · fecha`.

Pasos:

1. En el sheet: **Extensiones → Apps Script**. Pega `apps-script/Code.gs` y guarda.
2. **Implementar → Nueva implementación → Aplicación web**. Ejecutar como: *Yo*. Acceso: *Cualquier persona*.
3. Copia la URL que termina en `/exec` y pégala en `config.js`:
   ```js
   window.REVIEW_CONFIG = { sheetApi: 'https://script.google.com/macros/s/XXXX/exec' };
   ```
4. Listo. Arriba aparecerá "Sincronizado con Google Sheets". Si `sheetApi` está vacío, los comentarios se guardan solo en el navegador.

> **URLs de video**: usa enlaces directos a `.mp4`/`.webm` (por ejemplo, archivos en este repo, un bucket o un CDN). Los enlaces de Google Drive se convierten automáticamente a descarga directa, pero solo funcionan con archivos públicos y no muy pesados.

## Publicar en GitHub Pages

```bash
git init && git add . && git commit -m "App de revisión de videos"
git branch -M main
git remote add origin https://github.com/USUARIO/revision-videos.git
git push -u origin main
```
Luego, en el repositorio: **Settings → Pages → Branch: main / root**. La app quedará en `https://USUARIO.github.io/revision-videos/`.

No necesita compilación ni dependencias: es HTML, CSS y JS plano.
