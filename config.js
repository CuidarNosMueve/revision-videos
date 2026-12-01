/* Configuración de la app de revisión
 *
 * driveFolderId: carpeta de Drive con los videos. La app la lee sola:
 *                los videos que subas aparecen sin tocar nada (se revisa cada 45 s).
 * driveApiKey:   clave de API de Google Cloud con la API de Drive activada
 *                (restringida a tu dominio de GitHub Pages). Empieza por "AIza…".
 * sheetApi:      URL de la aplicación web de Apps Script (termina en /exec).
 *                Guarda comentarios y estados en el sheet "App ajustes".
 *                Vacía = los comentarios se guardan solo en el navegador.
 * author:        nombre fijo del revisor (opcional).
 */
self.REVIEW_CONFIG = {
  driveFolderId: '1H0WjY-R63UuuhB4wWcAaVXrd39IQ0sQs', // 1.3.2.0 REVISION INTERNA PACK 2
  driveApiKey: 'AIzaSyA6meZ5e5q7kNn2Z7VUOiWMKvYdE2U4hGM', // solo Drive API, solo desde cuidarnosmueve.github.io
  sheetApi: 'https://script.google.com/macros/s/AKfycbwNTo2oumr-GsLunjcUZ2Ucj2qHmL5ZuoVoHjaShJu8ubmXNlIjHxRF37M1Nq1te4xT/exec',
  author: '',
  refreshSeconds: 45,
  // Notificaciones push nativas (Firebase Cloud Messaging · proyecto "Revision videos")
  // Valores públicos: identifican la app, no dan acceso a nada.
  firebase: {
    apiKey: 'AIzaSyAN23CfQL6wkTXKkQRgBjhkMsqCtPRs9OM',
    authDomain: 'thermal-proton-516416-h8.firebaseapp.com',
    projectId: 'thermal-proton-516416-h8',
    storageBucket: 'thermal-proton-516416-h8.firebasestorage.app',
    messagingSenderId: '615185100230',
    appId: '1:615185100230:web:287b51227a9ac9d2aad6c7'
  },
  firebaseVapidKey: 'BF5ysL8gvVzXFhiXifsrEIsEQkLFvAxB7NdudM-8Gxkwo7pw_e4i0NTTKVrKFCvmf18aYqI-gVDK8rRNaFEKwhM',
  // Programas: prefijo del nombre de archivo → nombre visible (el orden define el orden en la app)
  // Archivos: GC_S1_3_Titulo.mp4 · CA_S2_Titulo.mp4 · CST_1-4_Titulo.mp4
  programas: {
    GC: 'Grupo de cocreación',
    CA: 'Carpas abrazo',
    CST: 'CST'
  }
};
