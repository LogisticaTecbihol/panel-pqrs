/**
 * Aviso por correo de cada respuesta nueva del Form, enviado DESDE Google (MailApp), sin pasar por Resend.
 *
 * Por qué existe: el aviso del panel (Edge Function ingest-formulario) sale por Resend, que sin un dominio
 * verificado solo entrega al dueño de su cuenta. Este archivo manda el aviso desde la cuenta de Google que
 * instaló el trigger del Form, a cualquier dirección. Hoy lo usa el Form de Chía Abagó (2026-12-11).
 *
 * CÓMO USAR (en el proyecto de Apps Script del Form, junto al archivo de ingest-template.gs):
 *   1. Archivo nuevo (＋ > Secuencia de comandos) llamado "aviso-correo" y pegar este archivo completo.
 *   2. En el archivo principal, reemplazar la función onFormSubmit por la de ingest-template.gs del repo
 *      (llama a avisarPorCorreo después de registrar la respuesta en el panel).
 *   3. ⚙️ Configuración del proyecto > Propiedades de secuencia de comandos: agregar "AVISO_CORREOS" con las
 *      direcciones separadas por comas. NO poner direcciones en el código: el repositorio es público.
 *   4. Con la MISMA cuenta de Google que instaló el trigger (la que ejecutó crearTrigger), ejecutar
 *      probarAviso y aceptar el permiso nuevo «Enviar correo electrónico en tu nombre». Hasta que esa cuenta
 *      lo autorice, el trigger falla con «Se requiere autorización» y las respuestas NO llegan al panel
 *      (se recuperan después con reenviar-respuestas-fallidas.gs).
 *
 * Nunca hace fallar el registro: si el correo falla queda en el registro de ejecuciones (Logger).
 * Límite de Google: 100 destinatarios al día en una cuenta de Gmail (1.500 en Google Workspace).
 */

var AVISO_EMPRESA_NOMBRE = { CHIA_ABAGO: 'Chía Abagó' };

var AVISO_AREA_LABEL = {
  Produccion: 'Producción',
  'Servicio al cliente': 'Servicio al cliente',
  Ventas: 'Ventas',
  'Estado del producto': 'Estado del producto',
  Logistica: 'Logística (entregas, despachos y el personal de entrega)',
  'Pos venta': 'Pos venta',
  Otro: 'Otro',
};

var AVISO_CALIFICACIONES = [
  ['calificacion_calidad_producto', 'Calidad del producto'],
  ['calificacion_atencion_asesor_tecnico', 'Atención del asesor técnico'],
  ['calificacion_atencion_servicio_logistica', 'Atención logística'],
  ['calificacion_tiempos_respuesta', 'Tiempos de respuesta'],
  ['calificacion_relacion_calidad_precio', 'Relación calidad-precio'],
  ['calificacion_satisfaccion_general', 'Satisfacción general'],
];

/**
 * Manda el aviso de una respuesta del Form. `folio` = el que devolvió el panel (null en encuestas o si falló);
 * `error` = el error de enviarAIngest si la respuesta NO quedó registrada en el panel (el correo lo advierte).
 * Nunca lanza excepciones; devuelve true si el correo salió.
 */
function avisarPorCorreo(payload, folio, error) {
  try {
    if (!payload) return false;
    var correos = avisoCorreosDestino();
    if (correos.length === 0) return false;
    var quota = MailApp.getRemainingDailyQuota();
    if (quota < correos.length) {
      Logger.log('Aviso por correo omitido: cuota diaria de Google agotada (quedan ' + quota + ').');
      return false;
    }
    var correo = payload.tipo_registro === 'encuesta'
      ? avisoCorreoEncuesta(payload, error)
      : avisoCorreoPqrs(payload, folio, error);
    MailApp.sendEmail({
      to: correos.join(','),
      subject: correo.subject,
      htmlBody: correo.html,
      body: correo.texto,
      name: 'PQRS ' + avisoNombreEmpresa(payload.empresa_sigla),
    });
    Logger.log('Aviso por correo enviado a ' + correos.length + ' destinatario(s).');
    return true;
  } catch (e) {
    Logger.log('No se pudo enviar el aviso por correo: ' + e);
    return false;
  }
}

// Script Property AVISO_CORREOS: "a@x.com, b@y.com" -> ['a@x.com', 'b@y.com'] (sin vacíos ni repetidos).
function avisoCorreosDestino() {
  var valor = PropertiesService.getScriptProperties().getProperty('AVISO_CORREOS') || '';
  var vistos = {};
  return valor.split(/[,;]/).map(function (s) { return s.trim().toLowerCase(); }).filter(function (s) {
    if (!s || vistos[s]) return false;
    vistos[s] = true;
    return true;
  });
}

function avisoNombreEmpresa(sigla) {
  return AVISO_EMPRESA_NOMBRE[sigla] || sigla;
}

function avisoEsc(valor) {
  return String(valor === null || valor === undefined ? '' : valor)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Filas «etiqueta: valor» (las vacías no salen), en HTML y en texto plano.
function avisoFilas(filas) {
  var llenas = filas.filter(function (f) { return f[1] !== null && f[1] !== undefined && String(f[1]).trim() !== ''; });
  return {
    html: llenas.map(function (f) {
      return '<p style="margin:4px 0"><b>' + avisoEsc(f[0]) + ':</b> ' + avisoEsc(f[1]).replace(/\n/g, '<br>') + '</p>';
    }).join(''),
    texto: llenas.map(function (f) { return f[0] + ': ' + f[1]; }).join('\n'),
  };
}

function avisoBloqueError(error) {
  if (!error) return { html: '', texto: '' };
  var msg = String(error && error.message ? error.message : error).slice(0, 300);
  return {
    html: '<p style="color:#b42318"><b>⚠ Esta respuesta NO quedó registrada en el panel de PQRS</b> (' + avisoEsc(msg) +
      '). Avisar al equipo para reenviarla.</p>',
    texto: '⚠ Esta respuesta NO quedó registrada en el panel de PQRS (' + msg + '). Avisar al equipo para reenviarla.\n\n',
  };
}

function avisoCorreoPqrs(p, folio, error) {
  var empresa = avisoNombreEmpresa(p.empresa_sigla);
  var alta = p.urgencia === 'ALTO';
  var adjuntos = p.adjuntos || [];
  var datos = avisoFilas([
    ['Folio', folio],
    ['Tipo', p.tipo_solicitud],
    ['Área relacionada', AVISO_AREA_LABEL[p.area_relacionada] || p.area_relacionada],
    ['Urgencia', p.urgencia],
    ['Fecha del evento', p.fecha_evento],
    ['Nombre', p.nombre_completo],
    ['Identificación', p.identificacion_cliente],
    ['Contacto', p.contacto],
    ['Desea respuesta', p.desea_respuesta ? 'Sí' : 'No'],
    ['Ciudad / departamento', p.ciudad_departamento],
    ['Producto / lote', p.producto_lote],
    ['Pedido, factura o remisión', p.referencia_pedido],
    ['Descripción', String(p.descripcion || '').slice(0, 2000)],
    ['Comentarios', p.comentarios_adicionales],
  ]);
  var adjHtml = adjuntos.length === 0 ? '' : '<p style="margin:4px 0"><b>Adjuntos:</b></p><ul>' + adjuntos.map(function (a) {
    return '<li><a href="' + avisoEsc(a.url) + '">' + avisoEsc(a.nombre || 'Archivo') + '</a></li>';
  }).join('') + '</ul>';
  var adjTexto = adjuntos.length === 0 ? '' : '\nAdjuntos:\n' + adjuntos.map(function (a) {
    return '- ' + (a.nombre || 'Archivo') + ': ' + a.url;
  }).join('\n');
  var err = avisoBloqueError(error);
  var titulo = 'Nuevo PQRS' + (folio ? ' ' + folio : '') + ' (' + empresa + ')';
  return {
    subject: (error ? '⚠ ' : alta ? '🔴 ' : '') + titulo + (error ? ' · sin registrar en el panel' : ''),
    html: '<h2>' + avisoEsc(titulo) + (alta ? ' 🔴 URGENCIA ALTA' : '') + '</h2>' + err.html + datos.html + adjHtml,
    texto: err.texto + titulo + (alta ? ' - URGENCIA ALTA' : '') + '\n\n' + datos.texto + adjTexto,
  };
}

function avisoCorreoEncuesta(p, error) {
  var empresa = avisoNombreEmpresa(p.empresa_sigla);
  var notas = AVISO_CALIFICACIONES.map(function (c) { return Number(p[c[0]]); });
  var validas = notas.filter(function (n) { return n >= 1 && n <= 5; });
  var promedio = validas.length ? validas.reduce(function (a, b) { return a + b; }, 0) / validas.length : null;
  var promedioTxt = promedio === null ? '—' : promedio.toFixed(1).replace('.', ',');
  var baja = validas.some(function (n) { return n <= 2; });
  var canal = p.canal_adquisicion === 'Otro' && p.canal_adquisicion_otro ? 'Otro: ' + p.canal_adquisicion_otro : p.canal_adquisicion;

  var datos = avisoFilas([
    ['Nombre o razón social', p.nombre_completo],
    ['Municipio', p.municipio],
    ['Asesor', p.asesor_nombre],
    ['Dónde adquirió los productos', canal],
  ]);
  var filasHtml = AVISO_CALIFICACIONES.map(function (c, i) {
    var n = notas[i];
    var color = n <= 2 ? '#b42318' : n === 3 ? '#b54708' : '#067647';
    return '<tr><td style="padding:2px 12px 2px 0">' + avisoEsc(c[1]) + '</td>' +
      '<td style="padding:2px 0;font-weight:bold;color:' + color + '">' + (isNaN(n) ? '—' : n + ' de 5') + '</td></tr>';
  }).join('');
  var filasTexto = AVISO_CALIFICACIONES.map(function (c, i) {
    return c[1] + ': ' + (isNaN(notas[i]) ? '—' : notas[i] + ' de 5');
  }).join('\n');
  var comentarios = avisoFilas([['Comentarios', p.comentarios_adicionales ? String(p.comentarios_adicionales).slice(0, 1000) : '']]);
  var err = avisoBloqueError(error);
  var titulo = 'Nueva encuesta de satisfacción (' + empresa + ')';
  return {
    subject: (error || baja ? '⚠ ' : '') + titulo + ' · promedio ' + promedioTxt + (error ? ' · sin registrar en el panel' : ''),
    html: '<h2>' + avisoEsc(titulo) + (baja ? ' ⚠ con calificación baja' : '') + '</h2>' + err.html + datos.html +
      '<table style="border-collapse:collapse;margin:8px 0">' + filasHtml + '</table>' +
      '<p style="margin:4px 0"><b>Promedio:</b> ' + promedioTxt + ' de 5</p>' + comentarios.html,
    texto: err.texto + titulo + (baja ? ' - con calificación baja' : '') + '\n\n' + datos.texto + '\n\n' + filasTexto +
      '\nPromedio: ' + promedioTxt + ' de 5' + (comentarios.texto ? '\n' + comentarios.texto : ''),
  };
}

// ── Prueba (ejecutar manualmente): manda un PQRS y una encuesta de EJEMPLO a AVISO_CORREOS ─────────
// No toca el panel. Sirve también para autorizar el permiso de enviar correo (ver paso 4 arriba).
function probarAviso() {
  if (avisoCorreosDestino().length === 0) {
    throw new Error('Falta configurar la Script Property AVISO_CORREOS (direcciones separadas por comas).');
  }
  var sigla = typeof EMPRESA_SIGLA === 'string' ? EMPRESA_SIGLA : 'CHIA_ABAGO';
  var okPqrs = avisarPorCorreo({
    tipo_registro: 'pqrs', empresa_sigla: sigla, nombre_completo: 'PRUEBA - Cliente de ejemplo',
    contacto: '3000000000', tipo_solicitud: 'Sugerencia', area_relacionada: 'Otro',
    descripcion: 'Correo de PRUEBA enviado con probarAviso(). No es una PQRS real y no está en el panel.',
    urgencia: 'BAJA', desea_respuesta: false, adjuntos: [],
  }, 'PRUEBA', null);
  var okEncuesta = avisarPorCorreo({
    tipo_registro: 'encuesta', empresa_sigla: sigla, nombre_completo: 'PRUEBA - Cliente de ejemplo', municipio: 'PRUEBA', asesor_nombre: '',
    canal_adquisicion: 'Directo', calificacion_calidad_producto: 5, calificacion_atencion_asesor_tecnico: 5,
    calificacion_atencion_servicio_logistica: 4, calificacion_tiempos_respuesta: 4, calificacion_relacion_calidad_precio: 5,
    calificacion_satisfaccion_general: 5,
    comentarios_adicionales: 'Correo de PRUEBA enviado con probarAviso(). No es una encuesta real.',
  }, null, null);
  if (!okPqrs || !okEncuesta) {
    throw new Error('No se pudo enviar el correo de prueba: mira el detalle en el registro de ejecución, arriba.');
  }
  Logger.log('Listo: revisa el correo de ' + avisoCorreosDestino().join(', ') + ' (también la carpeta de spam).');
}
