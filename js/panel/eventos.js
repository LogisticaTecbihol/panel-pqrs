// ══════════════════════════════════════════════════════════════
// Eventos de Mercadeo — solicitudes de eventos (formato MC-ISO-FO01, migración 0031)
// ══════════════════════════════════════════════════════════════
// Flujo del Manual de procesos y procedimiento de EVENTOS:
//   Radicada -> En revisión -> Aprobada -> En preparación -> Realizada -> Cerrada
//   (+ Rechazada, solo antes de aprobar; + Cancelada). Rechazada / Cancelada / Cerrada son estados finales.
// Entran por dos puertas: Mercadeo las digita aquí (llegaron por correo) o llegan de panel-pedidos ya
// aprobadas por el jefe del solicitante (Edge Function solicitud-evento-pedidos, origen 'panel_pedidos').
//
// Lo que NO se puede falsificar desde el navegador lo sella la BD (trigger): consecutivo, quién y cuándo
// aprobó, rechazó, canceló, realizó y cerró; origen; la bitácora de sistema. Al APROBAR, el trigger crea
// solo la tarea tipo Evento en el Tablero (mercadeo_tareas.evento_id); al cancelar, la cancela.
// Política de 15 días (Manual de eventos): NO bloquea; la BD calcula dias_anticipacion / extemporanea y aquí
// se muestra como advertencia. Los KPI del manual (oportunidad de la solicitud, 48 h hábiles de revisión,
// retorno de la base de datos de asistentes en 3 días hábiles) se calculan en el cliente, sin festivos.
(async function () {
  await AUTH.authReady;
  if (!AUTH.getProfile() || !AUTH.hasModule('mercadeo')) return;

  var miId = AUTH.getUser().id;
  var esAdmin = AUTH.isAdmin();

  // ── Catálogos (valores en BD = códigos ASCII) ──
  var ESTADO_T = EVENTO_PDF.ESTADO_T;   // catálogos únicos en js/panel/eventos-pdf.js (los usan también el PDF y el Tablero)
  var ESTADO_COLOR = { radicada: '#e67e22', en_revision: '#2980b9', aprobada: '#16a085', en_preparacion: '#8e44ad', realizada: '#27ae60', cerrada: '#718096', rechazada: '#c0392b', cancelada: '#a0aec0' };
  var ESTADO_RANK = { radicada: 1, en_revision: 2, aprobada: 3, en_preparacion: 4, realizada: 5, cerrada: 6, rechazada: 7, cancelada: 8 };
  var ABIERTOS = ['radicada', 'en_revision', 'aprobada', 'en_preparacion', 'realizada'];
  var FINALES = ['cerrada', 'rechazada', 'cancelada'];
  var TAREA_T = { solicitada: 'Recibido', confirmada: 'Confirmada', en_produccion: 'En producción', en_validacion: 'En validación / aprobación', entregada: 'Entregada / Publicada', cancelada: 'Cancelada', rechazada: 'Rechazada' };
  var MODALIDAD = { fisico: 'Físico', virtual: 'Virtual', hibrido: 'Híbrido' };
  var OBJETIVOS = EVENTO_PDF.CAT.OBJETIVOS;
  var CANALES = EVENTO_PDF.CAT.CANALES;
  var MATERIALES = EVENTO_PDF.CAT.MATERIALES;
  var LOGISTICA = EVENTO_PDF.CAT.LOGISTICA;
  // Listas con «Otro/a» ALINEADAS con el formulario de Solicitudes de Eventos de panel-pedidos (mismas opciones y misma regla): al elegir
  // «Otros/Otra» aparece un campo obligatorio (3 a `max` caracteres) y lo que se guarda es el texto escrito en lugar de «Otros/Otra».
  // Al abrir un evento, un valor que no está en la lista (p. ej. de antes del cambio) vuelve a mostrarse como «Otros/Otra» + texto.
  var LISTAS = {
    area: { sel: 'e-sol-area', otra: 'e-sol-area-otra', box: 'e-sol-area-otra-box', otro: 'Otros', max: 120,
      opciones: ['Comercial', 'Cartera', 'Contabilidad', 'Administrativo'] },
    plataforma: { sel: 'e-plataforma', otra: 'e-plataforma-otra', box: 'e-plataforma-otra-box', otro: 'Otra', max: 100,
      opciones: ['Zoom', 'Microsoft Teams', 'Google Meet', 'YouTube Live', 'Facebook Live'],
      alias: { teams: 'Microsoft Teams', meet: 'Google Meet', youtube: 'YouTube Live', facebook: 'Facebook Live' } },
    seg: { sel: 'e-seg', otra: 'e-seg-otra', box: 'e-seg-otra-box', otro: 'Otros', max: 100,
      opciones: ['Agricultor', 'Agrónomos', 'Dueños de almacén', 'Mostrador', 'Distribuidor'] }
  };
  // Etiquetas de campos para el historial de cambios.
  var CAMPO_T = {
    empresa: 'empresa', empresa_otra: 'nombre de la empresa', nombre: 'nombre del evento', solicitante_nombre: 'solicitante', solicitante_area: 'área', solicitante_correo: 'correo', solicitante_telefono: 'teléfono',
    fecha_limite_aprobacion: 'fecha límite de aprobación', fecha_radicacion: 'fecha de radicación', fecha_evento: 'fecha del evento', hora_inicio: 'hora de inicio', hora_fin: 'hora de fin',
    modalidad: 'modalidad', lugar: 'lugar', plataforma: 'plataforma', presupuesto_estimado: 'presupuesto estimado', total_solicitado: 'total solicitado a Mercadeo',
    total_invitados: 'total de invitados', asistentes_presencial: 'asistentes presenciales', asistentes_virtual: 'asistentes virtuales',
    bd_asistentes_fecha: 'fecha de la base de datos de asistentes', bd_no_aplica: 'base de datos «no aplica»', descripcion: 'descripción', objetivos: 'objetivos', objetivos_otro: 'otros objetivos', productos: 'productos relacionados',
    publico_objetivo: 'público objetivo', segmento_demografico: 'segmento demográfico', segmento_profesional: 'segmentación profesional', nivel_conocimiento: 'nivel de conocimiento',
    canales: 'canales de promoción', canales_otro: 'otros canales', materiales: 'materiales', materiales_otro: 'otros materiales', logistica: 'logística', logistica_otro: 'otra logística', desglose_gastos: 'desglose de gastos'
  };
  var SIGLAS = EMPRESAS.map(function (e) { return e.sigla; });
  var MAX_ARCHIVO = 25 * 1024 * 1024;
  var DIAS_MINIMOS = 15;

  // ── Estado ──
  var eventos = [], eventoById = {}, tareaDeEvento = {};
  var asisConteo = {};            // evento_id -> cuántos asistentes tiene registrados (js/panel/eventos-asistentes.js, migración 0042)
  var editId = null, orig = null, recargaTimer = null, motivoModo = null;
  var paso = 1, visitados = {};   // paso visible del modal (1-6) y pasos ya vistos (solo ellos muestran ✓ / !)
  var productos = [];             // «Productos relacionados» del formulario (migración 0038)

  function $(id) { return document.getElementById(id); }
  function esc(v) { return escHtml(v === null || v === undefined ? '' : String(v)); }
  function fail(accion, error) { showToast('Error al ' + accion + ': ' + errMsg(error), '#e74c3c'); }
  function optsHtml(pares, sel) {
    return pares.map(function (p) { return '<option value="' + esc(p[0]) + '"' + (String(p[0]) === String(sel) ? ' selected' : '') + '>' + esc(p[1]) + '</option>'; }).join('');
  }
  // Las 5 del holding + las adicionales de los eventos (Chía Abagó, Tecbihol, Otros).
  var TODAS = SIGLAS.concat(EMPRESAS_EXTRA.map(function (x) { return x.sigla; }));
  function empresaChips(arr) {
    return (arr || []).filter(function (s) { return TODAS.indexOf(s) >= 0; }).map(function (s) { return '<span class="sigla-badge sigla-' + s + '">' + esc(etiquetaEmpresa(s)) + '</span>'; }).join(' ');
  }
  // Chip de la empresa de un evento; con «Otros», el nombre escrito va debajo.
  function empresaDeEvento(e) {
    return empresaChips([e.empresa]) + (e.empresa === 'OTROS' && e.empresa_otra ? '<div class="ef-help">' + esc(e.empresa_otra) + '</div>' : '');
  }
  function badge(txt, color) { return '<span class="mk-badge" style="background:' + esc(color) + '">' + esc(txt) + '</span>'; }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function esFinal(e) { return !!e && FINALES.indexOf(e.estado) >= 0; }
  // Pasos 1 a 5 (secciones 1 a 5 del formato) de un evento llegado de panel-pedidos: los diligenció el solicitante y solo un administrador
  // los corrige (migración 0048, trigger trg_solicitante; mismas columnas que mercadeo_eventos_datos_solicitante()). Para los demás quedan de
  // consulta y no se envían al guardar ni al cambiar de estado.
  var PASOS_SOLICITANTE = 5;
  var CAMPOS_SOLICITANTE = ['empresa', 'empresa_otra', 'solicitante_nombre', 'solicitante_area', 'solicitante_correo', 'solicitante_telefono',
    'fecha_limite_aprobacion', 'nombre', 'descripcion', 'fecha_evento', 'hora_inicio', 'hora_fin', 'modalidad', 'lugar', 'lugar_municipio',
    'lugar_departamento', 'lugar_distribuidor', 'lugar_distribuidor_nit', 'lugar_finca', 'plataforma', 'objetivos', 'objetivos_otro', 'productos',
    'publico_objetivo', 'segmento_demografico', 'segmento_profesional', 'nivel_conocimiento', 'total_invitados', 'asistentes_presencial',
    'asistentes_virtual', 'canales', 'canales_otro', 'materiales', 'materiales_otro', 'logistica', 'logistica_otro', 'presupuesto_estimado',
    'total_solicitado', 'desglose_gastos'];
  function solicitanteFijo(e) { return !!e && e.origen === 'panel_pedidos' && !esAdmin; }
  function hhmm(t) { return t ? String(t).slice(0, 5) : ''; }
  function numStr(v) { return v === null || v === undefined ? '' : String(v); }
  function fmtMonto(v) { return Number(v) ? Number(v).toLocaleString('es-CO') : ''; }
  function refEv(e) { return 'EV-' + e.id; }

  // ── Días / horas hábiles (lunes a viernes; sin festivos) ──
  function horasHabiles(desde, hasta) {
    var a = new Date(desde), b = new Date(hasta);
    if (isNaN(a) || isNaN(b) || b <= a) return 0;
    var total = 0, cur = new Date(a);
    while (cur < b) {
      var finDia = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 1);
      var fin = finDia < b ? finDia : b;
      var dow = cur.getDay();
      if (dow !== 0 && dow !== 6) total += (fin - cur) / 3600000;
      cur = fin;
    }
    return total;
  }
  function sumarDiasHabiles(iso, n) {
    var d = parseDateOnly(iso);
    if (!d) return null;
    while (n > 0) {
      d.setDate(d.getDate() + 1);
      var w = d.getDay();
      if (w !== 0 && w !== 6) n--;
    }
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function sumarDias(iso, n) {
    var d = parseDateOnly(iso);
    if (!d) return null;
    d.setDate(d.getDate() + n);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function fmtHoras(h) { return h < 48 ? Math.floor(h) + ' h' : Math.floor(h / 24) + ' d'; }

  // Plazo de entrega de la base de datos de asistentes: 3 días hábiles tras el evento.
  function plazoBD(e) { return sumarDiasHabiles(e.fecha_evento, 3); }
  function bdPendiente(e) { return e.estado === 'realizada' && !e.bd_asistentes_fecha && !e.bd_no_aplica; }

  // ══════════════ Carga ══════════════
  async function cargar(primera) {
    try {
      var rs = await Promise.all([
        fetchAll('mercadeo_eventos', '*', 'id'),
        fetchAll('mercadeo_tareas', 'id,evento_id,estado', 'id', function (q) { return q.not('evento_id', 'is', null); }),
        _sb.rpc('mercadeo_evento_asistentes_conteo'),
      ]);
      for (var i = 0; i < 2; i++) if (rs[i].error) throw rs[i].error;
      eventos = rs[0].data;
      tareaDeEvento = {};
      rs[1].data.forEach(function (t) { tareaDeEvento[t.evento_id] = t; });
      // El conteo de asistentes es un adorno del botón: si falla (p. ej. aún no se aplicó la migración 0042) la lista sigue funcionando sin el número.
      asisConteo = {};
      if (!rs[2].error && rs[2].data) rs[2].data.forEach(function (c) { asisConteo[c.evento_id] = Number(c.total) || 0; });
    } catch (err) {
      if (primera) {
        $('estado-carga').innerHTML = 'No se pudieron cargar los datos: ' + esc(errMsg(err)) +
          '<br><button class="btn-primary" style="margin-top:12px" data-act="reintentar">Reintentar</button>';
      } else {
        showToast('Error al actualizar: ' + errMsg(err), '#e74c3c');
      }
      return false;
    }
    eventoById = {}; eventos.forEach(function (e) { eventoById[e.id] = e; });
    $('estado-carga').style.display = 'none';
    $('contenido').style.display = '';
    rellenarFiltros();
    render();
    if (editId && eventoById[editId] && MODAL.isOpen('evento-overlay')) {
      renderAcciones(eventoById[editId]); cargarDetalle(editId);
      $('e-asistentes').style.display = EVENTO_ASISTENTES.disponible(eventoById[editId]) ? '' : 'none';
      pintarBdAsis(eventoById[editId]);
      sincronizarBd(eventoById[editId]);
      pintarFotos(eventoById[editId]);
    }
    return true;
  }

  function programarRecarga() {
    clearTimeout(recargaTimer);
    recargaTimer = setTimeout(function () { cargar(false); }, 400);
  }

  function rellenarFiltros() {
    var fe = $('f-empresa'), vE = fe.value;
    fe.innerHTML = '<option value="">Todas</option>' + optsHtml(SIGLAS.map(function (s) { return [s, s]; })
      .concat(EMPRESAS_EXTRA.map(function (x) { return [x.sigla, x.nombre]; })), vE);
    var fs = $('f-estado'), vS = fs.value || 'abiertos';
    fs.innerHTML = optsHtml([['abiertos', 'Abiertos (sin cerrar)'], ['finalizados', 'Cerrados, rechazados y cancelados'], ['', 'Todos']].concat(
      Object.keys(ESTADO_T).map(function (k) { return [k, ESTADO_T[k]]; })), vS);
    fs.value = vS;
  }

  // ══════════════ Lista ══════════════
  function filtrar() {
    var emp = $('f-empresa').value, est = $('f-estado').value, org = $('f-origen').value;
    var desde = $('f-desde').value, hasta = $('f-hasta').value, q = norm($('f-buscar').value), soloExt = $('f-ext').checked;
    return eventos.filter(function (e) {
      if (est === 'abiertos' && ABIERTOS.indexOf(e.estado) < 0) return false;
      if (est === 'finalizados' && FINALES.indexOf(e.estado) < 0) return false;
      if (est && est !== 'abiertos' && est !== 'finalizados' && e.estado !== est) return false;
      if (emp && e.empresa !== emp) return false;
      if (org && e.origen !== org) return false;
      if (desde && e.fecha_evento < desde) return false;
      if (hasta && e.fecha_evento > hasta) return false;
      if (soloExt && !e.extemporanea) return false;
      if (q && norm(e.nombre + ' ' + e.solicitante_nombre + ' ' + e.solicitante_area + ' ' + e.lugar + ' ' + e.plataforma + ' ' + e.empresa_otra + ' ' + (e.productos || []).join(' ') + ' ' + refEv(e)).indexOf(q) < 0) return false;
      return true;
    });
  }

  function ordenar(lista) {
    var abiertos = $('f-estado').value === 'abiertos';
    return lista.slice().sort(function (a, b) {
      if (abiertos) {
        // Lo que espera respuesta primero; luego por fecha del evento más próxima.
        var ra = ESTADO_RANK[a.estado] <= 2 ? 0 : 1, rb = ESTADO_RANK[b.estado] <= 2 ? 0 : 1;
        if (ra !== rb) return ra - rb;
        if (a.fecha_evento !== b.fecha_evento) return a.fecha_evento < b.fecha_evento ? -1 : 1;
      }
      return b.id - a.id;
    });
  }

  function atencionHtml(e) {
    var hoy = today(), partes = [];
    if ((e.estado === 'radicada' || e.estado === 'en_revision')) {
      if (!e.respondida_en) {
        var h = horasHabiles(e.creado_en, new Date());
        partes.push('<span class="kb-chip' + (h > 48 ? ' warn' : '') + '" title="El Líder de Mercadeo debe responder en máximo 48 horas hábiles">⏱ ' + fmtHoras(h) + ' hábiles sin respuesta</span>');
      }
      if (e.fecha_limite_aprobacion) {
        var vencida = e.fecha_limite_aprobacion < hoy;
        partes.push('<span class="kb-chip' + (vencida ? ' urg' : '') + '" title="Fecha en que el solicitante necesita la respuesta">' + (vencida ? '⚠ Aprobación vencida ' : '📅 Aprobar antes del ') + esc(fmtDateOnly(e.fecha_limite_aprobacion)) + '</span>');
      }
    }
    if (bdPendiente(e)) {
      var p = plazoBD(e);
      partes.push('<span class="kb-chip' + (p < hoy ? ' urg' : '') + '" title="La base de datos de asistentes debe llegar en máximo 3 días hábiles tras el evento">' +
        (p < hoy ? '⚠ BD de asistentes vencida (' : '📋 BD de asistentes hasta el ') + esc(fmtDateOnly(p)) + (p < hoy ? ')' : '') + '</span>');
    }
    var t = tareaDeEvento[e.id];
    if (t) partes.push('<span class="kb-chip" title="Tarea del Tablero ligada al evento">🗂 Tarea #' + esc(t.id) + ' · ' + esc(TAREA_T[t.estado] || t.estado) + '</span>');
    return partes.join(' ') || '<span class="mk-sin">—</span>';
  }

  function render() {
    renderStats();
    var lista = ordenar(filtrar());
    $('ev-ct').textContent = '(' + lista.length + (lista.length !== eventos.length ? ' de ' + eventos.length : '') + ')';
    if (!lista.length) {
      $('ev-body').innerHTML = '<tr><td colspan="8" class="empty">' + (eventos.length ? 'Ninguna solicitud coincide con los filtros.' : 'Aún no hay solicitudes de eventos. Registra la primera con el botón de arriba.') + '</td></tr>';
      return;
    }
    $('ev-body').innerHTML = lista.map(function (e) {
      var ped = e.origen === 'panel_pedidos' ? ' <span class="kb-chip" title="Solicitud enviada desde panel-pedidos' + (e.origen_numero ? ' (SE-' + esc(e.origen_numero) + ')' : '') + '">📥 Pedidos</span>' : '';
      var ant = e.extemporanea
        ? '<span class="kb-chip warn" title="Se pidió con menos de ' + DIAS_MINIMOS + ' días de anticipación (solo advertencia)">⚠ ' + esc(e.dias_anticipacion) + ' d</span>'
        : '<span class="kb-chip" title="Días de anticipación">✓ ' + esc(e.dias_anticipacion) + ' d</span>';
      // Indicador de planilla con gente: solo los eventos que ya tienen al menos un asistente registrado (asisConteo solo trae esos).
      var nAsis = asisConteo[e.id] || 0;
      var conAsis = nAsis > 0
        ? ' <span class="kb-chip asis-ok" title="La planilla de asistencia de este evento ya tiene ' + nAsis + (nAsis === 1 ? ' persona registrada' : ' personas registradas') + '">👥 ' + esc(nAsis) + (nAsis === 1 ? ' asistente' : ' asistentes') + '</span>'
        : '';
      return '<tr class="mk-click" data-act="evento-abrir" data-id="' + esc(e.id) + '">' +
        '<td><strong>' + esc(refEv(e)) + '</strong>' + ped + '</td>' +
        '<td><strong>' + esc(e.nombre) + '</strong>' + conAsis + '<div class="ef-help">' + esc(e.solicitante_nombre) + (e.solicitante_area ? ' · ' + esc(e.solicitante_area) : '') + '</div></td>' +
        '<td>' + empresaDeEvento(e) + '</td>' +
        '<td>' + esc(fmtDateOnly(e.fecha_evento)) + (e.hora_inicio ? ' · ' + esc(hhmm(e.hora_inicio)) : '') +
          '<div class="ef-help">' + esc(MODALIDAD[e.modalidad] || e.modalidad) + (e.lugar ? ' · ' + esc(e.lugar) : '') + '</div></td>' +
        '<td>' + ant + '</td>' +
        '<td>' + badge(ESTADO_T[e.estado] || e.estado, ESTADO_COLOR[e.estado] || '#718096') + '</td>' +
        '<td>' + atencionHtml(e) + '</td>' +
        '<td><div class="mk-actions"><button class="btn-ver btn-pdf" data-act="evento-pdf" data-id="' + esc(e.id) + '" title="Ver todas las especificaciones de la solicitud en PDF" aria-label="Ver PDF de ' + esc(refEv(e)) + '">📄 PDF</button>' +
        (EVENTO_ASISTENTES.disponible(e) ? '<button class="btn-ver btn-asis" data-act="evento-asistentes" data-id="' + esc(e.id) + '" title="Registro de asistentes: digita la planilla de asistencia del evento" aria-label="Asistentes de ' + esc(refEv(e)) + (asisConteo[e.id] ? ' (' + asisConteo[e.id] + ' registrados)' : '') + '">👥 Asistentes' + (asisConteo[e.id] ? ' · ' + esc(asisConteo[e.id]) : '') + '</button>' : '') +
        (mideImpacto(e) ? '<button class="btn-ver" data-act="evento-impacto" data-id="' + esc(e.id) + '" title="Cruza el evento con las ventas de Pedidos: antes y después, contra el resto de la empresa" aria-label="Ver el impacto en ventas de ' + esc(refEv(e)) + '">📈 Ventas</button>' : '') +
        '<button class="btn-ver" data-act="evento-abrir" data-id="' + esc(e.id) + '">' + (esFinal(e) ? 'Ver' : 'Abrir') + '</button></div></td>' +
        '</tr>';
    }).join('');
  }

  // ══════════════ Indicadores del encabezado ══════════════
  function renderStats() {
    var hoy = today(), mes = hoy.slice(0, 7);
    var porAtender = eventos.filter(function (e) { return e.estado === 'radicada' || e.estado === 'en_revision'; });
    var sinResp = porAtender.filter(function (e) { return !e.respondida_en && horasHabiles(e.creado_en, new Date()) > 48; });
    var en30 = sumarDias(hoy, 30);
    var proximos = eventos.filter(function (e) { return (e.estado === 'aprobada' || e.estado === 'en_preparacion') && e.fecha_evento >= hoy && e.fecha_evento <= en30; });

    // Oportunidad: solicitudes radicadas este mes (sin las retiradas por el solicitante) con >= 15 días de anticipación.
    var delMes = eventos.filter(function (e) { return String(e.fecha_radicacion || '').slice(0, 7) === mes && !(e.estado === 'cancelada' && e.origen === 'panel_pedidos'); });
    var aTiempo = delMes.filter(function (e) { return !e.extemporanea; }).length;

    // Retorno de la BD: eventos realizados/cerrados en los últimos 90 días; cuentan los que ya la entregaron o ya vencieron.
    var desde90 = sumarDias(hoy, -90);
    var exigibles = eventos.filter(function (e) {
      if (e.estado !== 'realizada' && e.estado !== 'cerrada') return false;
      if (e.bd_no_aplica || e.fecha_evento < desde90) return false;
      return !!e.bd_asistentes_fecha || plazoBD(e) < hoy;
    });
    var retorno = exigibles.filter(function (e) { return e.bd_asistentes_fecha && e.bd_asistentes_fecha <= plazoBD(e); }).length;
    var bdVencidas = eventos.filter(function (e) { return bdPendiente(e) && plazoBD(e) < hoy; }).length;

    function pct(a, b) { return b ? Math.round(a / b * 100) + '%' : '—'; }
    $('ev-stats').innerHTML =
      '<div class="sc recibido"><div class="num">' + porAtender.length + '</div><div class="lbl">Por atender</div><div class="mk-sub">' +
        (sinResp.length ? sinResp.length + ' sin respuesta &gt; 48 h hábiles' : 'todas dentro de las 48 h hábiles') + '</div></div>' +
      '<div class="sc info"><div class="num">' + proximos.length + '</div><div class="lbl">Eventos en los próximos 30 días</div><div class="mk-sub">aprobados o en preparación</div></div>' +
      '<div class="sc total"><div class="num">' + pct(aTiempo, delMes.length) + '</div><div class="lbl">Oportunidad en la solicitud</div><div class="mk-sub">' +
        (delMes.length ? aTiempo + ' de ' + delMes.length + ' con ≥ ' + DIAS_MINIMOS + ' días (este mes)' : 'sin solicitudes este mes') + '</div></div>' +
      '<div class="sc ' + (bdVencidas ? 'alerta' : 'entregado') + '"><div class="num">' + pct(retorno, exigibles.length) + '</div><div class="lbl">Retorno de la base de datos</div><div class="mk-sub">' +
        (bdVencidas ? bdVencidas + ' con plazo vencido · ' : '') + (exigibles.length ? retorno + ' de ' + exigibles.length + ' en ≤ 3 días hábiles' : 'sin eventos para medir') + '</div></div>';
  }

  // ══════════════ Formulario ══════════════
  function checksHtml(id, catalogo, sel, bloqueado) {
    $(id).innerHTML = catalogo.map(function (c) {
      return '<label><input type="checkbox" class="' + id + '-chk" value="' + esc(c[0]) + '"' + (sel.indexOf(c[0]) >= 0 ? ' checked' : '') + (bloqueado ? ' disabled' : '') + '> ' + esc(c[1]) + '</label>';
    }).join('');
  }
  function marcados(id) { return [].slice.call(document.querySelectorAll('.' + id + '-chk:checked')).map(function (c) { return c.value; }); }

  function listaLlenar(L) {
    $(L.sel).innerHTML = '<option value="">— Seleccionar —</option>' + L.opciones.concat([L.otro]).map(function (o) {
      return '<option value="' + esc(o) + '">' + esc(o) + '</option>';
    }).join('');
  }
  function listaActualizar(L) {
    var otro = $(L.sel).value === L.otro;
    $(L.box).style.display = otro ? '' : 'none';
    if (otro && !$(L.otra).disabled && document.activeElement === $(L.sel)) $(L.otra).focus();
  }
  function listaPoner(L, valor) {
    var v = String(valor || '').trim(), k = v.toLowerCase();
    var oficial = L.opciones.filter(function (o) { return o.toLowerCase() === k; })[0] || (L.alias && L.alias[k]) || '';
    if (!v) { $(L.sel).value = ''; $(L.otra).value = ''; }
    else if (oficial) { $(L.sel).value = oficial; $(L.otra).value = ''; }
    else { $(L.sel).value = L.otro; $(L.otra).value = v === L.otro ? '' : v; }
    listaActualizar(L);
  }
  function listaValor(L) {
    var v = $(L.sel).value;
    return v === L.otro ? $(L.otra).value.trim().replace(/\s+/g, ' ') : v;
  }
  function listaEsOtro(L) { return $(L.sel).value === L.otro; }

  // ── Lugar: municipio + departamento (lista oficial, js/shared/colombia-geo.js), distribuidor/cliente + NIT y finca ──
  // `lugar` se guarda como el texto armado con esas partes (igual que lo arma panel-pedidos).
  function lugarTexto(d) {
    var p = [];
    if (d.lugar_municipio) p.push(d.lugar_municipio + (d.lugar_departamento ? ', ' + d.lugar_departamento : ''));
    if (d.lugar_distribuidor) p.push('Distribuidor/cliente: ' + d.lugar_distribuidor + (d.lugar_distribuidor_nit ? ' (NIT ' + d.lugar_distribuidor_nit + ')' : ''));
    if (d.lugar_finca) p.push('Finca: ' + d.lugar_finca);
    return p.join(' · ').slice(0, 300);
  }
  // ¿El municipio pertenece a ese departamento de la lista oficial?
  function geoValido(muni, depto) {
    return !!(muni && depto && COLOMBIA_DEPTOS_MUNIS[depto] && COLOMBIA_DEPTOS_MUNIS[depto].indexOf(muni) >= 0);
  }
  // Resuelve un municipio escrito a mano (sin tildes, en mayúsculas…) al par oficial; null si no hay un único candidato.
  function geoPar(muni, depto) {
    var limpio = function (s) { return _normSearch(s).replace(/\s*d\.?\s*c\.?\s*$/, ''); };
    var m = limpio(muni), dp = _normSearch(depto), hallados = [];
    if (!m) return null;
    Object.keys(COLOMBIA_DEPTOS_MUNIS).forEach(function (dep) {
      COLOMBIA_DEPTOS_MUNIS[dep].forEach(function (nom) { if (limpio(nom) === m) hallados.push({ municipio: nom, departamento: dep }); });
    });
    if (dp) {
      var enDep = hallados.filter(function (h) { return _normSearch(h.departamento) === dp; });
      if (enDep.length === 1) return enDep[0];
    }
    return hallados.length === 1 ? hallados[0] : null;
  }
  // Al salir de los campos: si lo escrito corresponde a un único municipio/departamento oficial, se deja con su ortografía oficial.
  function canonizarGeo() {
    var mEl = $('e-municipio'), dEl = $('e-depto');
    if (dEl.value.trim()) dEl.value = normalizarDepartamento(dEl.value.trim());
    var m = mEl.value.trim(), d = dEl.value.trim();
    if (!m || geoValido(m, d)) return;
    var p = geoPar(m, d);
    if (p) { mEl.value = p.municipio; dEl.value = p.departamento; }
  }

  function modalidadActual() { var r = document.querySelector('input[name="e-mod"]:checked'); return r ? r.value : ''; }
  // Con la empresa «Otros» aparece el campo para escribir el nombre.
  function actualizarEmpresaOtra() {
    var otros = $('e-empresa').value === 'OTROS';
    $('e-empresa-otra-box').style.display = otros ? '' : 'none';
    if (otros && !$('e-empresa-otra').disabled && document.activeElement === $('e-empresa')) $('e-empresa-otra').focus();
  }

  function actualizarModalidad() {
    var m = modalidadActual();
    $('e-lugar-box').style.display = m === 'fisico' || m === 'hibrido' || !m ? '' : 'none';
    $('e-plataforma-box').style.display = m === 'virtual' || m === 'hibrido' ? '' : 'none';
  }

  function actualizarAnticipacion() {
    var rad = $('e-radicacion').value, ev = $('e-fecha').value;
    var el = $('e-anticipacion');
    if (!rad || !ev) { el.innerHTML = ''; return; }
    var d = diasEntre(rad, ev);
    if (d === null) { el.innerHTML = ''; return; }
    if (d < 0) { el.innerHTML = '<span class="mk-warn">La fecha del evento es anterior a la fecha en que llegó la solicitud.</span>'; return; }
    el.innerHTML = d < DIAS_MINIMOS
      ? '<span class="mk-warn">⚠ Anticipación de ' + d + ' días: la política pide mínimo ' + DIAS_MINIMOS + ' días calendario (es una advertencia, no impide registrarla).</span>'
      : 'Anticipación: ' + d + ' días ✓';
  }

  // Desglose de gastos: filas concepto / valor.
  function filaGastoHtml(concepto, valor) {
    return '<div class="ev-gasto"><input class="ef ev-g-con" maxlength="120" placeholder="Concepto (p. ej. refrigerios)" aria-label="Concepto del gasto" value="' + esc(concepto) + '">' +
      '<input class="ef ev-g-val" inputmode="decimal" placeholder="Valor" aria-label="Valor del gasto" value="' + esc(valor ? fmtMonto(valor) : '') + '">' +
      '<button type="button" class="btn-danger" data-act="gasto-quitar" aria-label="Quitar línea">🗑</button></div>';
  }
  function pintarDesglose(lineas, bloqueado) {
    $('e-desglose').innerHTML = (lineas || []).map(function (l) { return filaGastoHtml(l.concepto, l.valor); }).join('');
    if (bloqueado) [].slice.call($('e-desglose').querySelectorAll('input,button')).forEach(function (n) { n.disabled = true; });
    actualizarPresupuesto();
  }
  function leerDesglose() {
    var out = [], error = null;
    [].slice.call(document.querySelectorAll('#e-desglose .ev-gasto')).forEach(function (f) {
      var con = f.querySelector('.ev-g-con').value.trim(), txt = f.querySelector('.ev-g-val').value.trim();
      if (!con && !txt) return;
      var val = txt ? parseMonto(txt) : 0;
      if (!con) { error = 'Cada línea del desglose de gastos necesita un concepto'; return; }
      if (isNaN(val)) { error = 'El valor de «' + con + '» en el desglose no es un número'; return; }
      out.push({ concepto: con, valor: val });
    });
    return { lineas: out, error: error };
  }
  function actualizarPresupuesto() {
    var est = parseMonto($('e-presupuesto').value), sol = parseMonto($('e-solicitado').value);
    var des = leerDesglose().lineas, suma = des.reduce(function (a, l) { return a + l.valor; }, 0);
    $('e-desglose-total').textContent = des.length ? 'Suma del desglose: ' + fmtMoney(suma) : '';
    var avisos = [];
    if (!isNaN(est) && !isNaN(sol) && sol > est) avisos.push('⚠ Lo solicitado a Mercadeo supera el presupuesto estimado del evento.');
    if (!isNaN(est) && est > 0 && des.length && Math.abs(suma - est) > 0.5) avisos.push('El desglose suma ' + fmtMoney(suma) + ' y el presupuesto estimado es ' + fmtMoney(est) + '.');
    $('e-presupuesto-help').innerHTML = avisos.map(function (a) { return '<span class="mk-warn" style="font-weight:600">' + esc(a) + '</span>'; }).join('<br>');
  }

  // «Productos relacionados»: aquí no hay maestro de productos (vive en Pedidos), así que son nombres libres. Mismas reglas que Pedidos y que
  // la BD (mercadeo_productos_validos): hasta 20 nombres de 2 a 100 caracteres, sin repetir (sin importar tildes ni mayúsculas).
  var PROD_MAX = 20, PROD_MIN_LEN = 2, PROD_MAX_LEN = 100;
  function prodLimpio(s) { return String(s === null || s === undefined ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim(); }
  function prodClave(s) { return prodLimpio(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(); }
  function pintarProductos() {
    var ev = editId ? eventoById[editId] : null, bloq = esFinal(ev) || solicitanteFijo(ev);
    $('e-productos').innerHTML = productos.map(function (n, i) {
      return '<span class="ev-prod"><span>' + esc(n) + '</span><button type="button" data-act="producto-quitar" data-id="' + i + '" aria-label="Quitar ' + esc(n) + '"' + (bloq ? ' disabled' : '') + '>✕</button></span>';
    }).join('');
    $('e-productos-add').disabled = bloq;
  }
  function agregarProducto() {
    var n = prodLimpio($('e-productos-in').value);
    if (!n) return;
    if (n.length < PROD_MIN_LEN) { showToast('El nombre del producto debe tener al menos ' + PROD_MIN_LEN + ' caracteres', '#e74c3c'); return; }
    if (n.length > PROD_MAX_LEN) { showToast('El nombre del producto no puede superar ' + PROD_MAX_LEN + ' caracteres', '#e74c3c'); return; }
    if (productos.some(function (x) { return prodClave(x) === prodClave(n); })) {
      showToast('«' + n + '» ya está en la lista', '#e67e22');
      $('e-productos-in').value = '';
      return;
    }
    if (productos.length >= PROD_MAX) { showToast('Máximo ' + PROD_MAX + ' productos por evento', '#e74c3c'); return; }
    productos.push(n);
    $('e-productos-in').value = '';
    pintarProductos();
    $('e-productos-in').focus();
  }

  function bloquearForm(bloq) {
    [].slice.call($('evento-overlay').querySelectorAll('.mbody .ef, .mbody input[type="radio"], .mbody input[type="checkbox"]')).forEach(function (n) {
      if (n.id === 'e-coment-txt' || n.id === 'e-resp-txt' || n.id === 'e-files' || n.id === 'e-files-nuevo') return;
      n.disabled = bloq;
    });
    [].slice.call($('e-desglose').querySelectorAll('input,button')).forEach(function (n) { n.disabled = bloq; });
    var add = document.querySelector('[data-act="gasto-agregar"]');
    if (add) add.disabled = bloq;
  }
  // Pasos 1 a 5 de un evento de Pedidos para quien no es admin: solo consulta (la BD rechaza el cambio de todas formas).
  // Lo deshace la siguiente apertura del modal: llenarForm vuelve a dibujar listas y casillas, y bloquearForm habilita los campos.
  function bloquearSolicitante() {
    [].slice.call(document.querySelectorAll('#evento-overlay .ev-paso')).forEach(function (s) {
      if (Number(s.getAttribute('data-paso')) > PASOS_SOLICITANTE) return;
      [].slice.call(s.querySelectorAll('input, select, textarea, button')).forEach(function (n) { n.disabled = true; });
    });
  }

  function llenarForm(e) {
    var nuevo = !e;
    $('e-sol-nombre').value = nuevo ? '' : e.solicitante_nombre;
    listaPoner(LISTAS.area, nuevo ? '' : e.solicitante_area);
    $('e-sol-correo').value = nuevo ? '' : e.solicitante_correo;
    $('e-sol-tel').value = nuevo ? '' : e.solicitante_telefono;
    $('e-limite').value = nuevo || !e.fecha_limite_aprobacion ? '' : e.fecha_limite_aprobacion;
    $('e-radicacion').value = nuevo ? today() : e.fecha_radicacion;
    $('e-radicacion').max = today();
    $('e-empresa').innerHTML = '<option value="">Elegir…</option>' + optsHtml(EMPRESAS.map(function (x) { return [x.sigla, x.sigla + ' — ' + x.nombre]; })
      .concat(EMPRESAS_EXTRA.map(function (x) { return [x.sigla, x.sigla === 'OTROS' ? 'Otros (escribir el nombre)' : x.nombre]; })), nuevo ? '' : e.empresa);
    $('e-empresa-otra').value = nuevo ? '' : (e.empresa_otra || '');
    $('e-nombre').value = nuevo ? '' : e.nombre;
    $('e-desc').value = nuevo ? '' : e.descripcion;
    $('e-fecha').value = nuevo ? '' : e.fecha_evento;
    $('e-hora-ini').value = nuevo ? '' : hhmm(e.hora_inicio);
    $('e-hora-fin').value = nuevo ? '' : hhmm(e.hora_fin);
    var mod = nuevo ? 'fisico' : e.modalidad;
    $('e-modalidad').innerHTML = Object.keys(MODALIDAD).map(function (k) {
      return '<label><input type="radio" name="e-mod" value="' + k + '"' + (k === mod ? ' checked' : '') + '> ' + MODALIDAD[k] + '</label>';
    }).join('');
    $('e-municipio').value = nuevo ? '' : (e.lugar_municipio || '');
    $('e-depto').value = nuevo ? '' : (e.lugar_departamento || '');
    $('e-dist').value = nuevo ? '' : (e.lugar_distribuidor || '');
    $('e-dist-nit').value = nuevo ? '' : (e.lugar_distribuidor_nit || '');
    $('e-finca').value = nuevo ? '' : (e.lugar_finca || '');
    // Eventos de antes del cambio traen un lugar en texto libre: se muestra para que se complete municipio y departamento.
    var previoLugar = !nuevo && e.lugar && !e.lugar_municipio && e.modalidad !== 'virtual';
    $('e-lugar-previo').style.display = previoLugar ? '' : 'none';
    $('e-lugar-previo').textContent = previoLugar ? 'Lugar registrado antes: «' + e.lugar + '». Completa los campos de arriba.' : '';
    listaPoner(LISTAS.plataforma, nuevo ? '' : e.plataforma);
    checksHtml('e-objetivos', OBJETIVOS, nuevo ? [] : e.objetivos);
    $('e-objetivos-otro').value = nuevo ? '' : e.objetivos_otro;
    productos = nuevo ? [] : (e.productos || []).slice();
    $('e-productos-in').value = '';
    pintarProductos();
    $('e-publico').value = nuevo ? '' : e.publico_objetivo;
    listaPoner(LISTAS.seg, nuevo ? '' : e.segmento_profesional);
    // El segmento demográfico y el nivel de conocimiento ya no se piden; si un evento anterior los trae, se muestran (solo lectura) y se conservan.
    var segPrevio = nuevo ? [] : [e.segmento_demografico ? 'Segmento demográfico: ' + e.segmento_demografico : '', e.nivel_conocimiento ? 'Nivel de conocimiento: ' + e.nivel_conocimiento : ''].filter(Boolean);
    $('e-seg-previo').style.display = segPrevio.length ? '' : 'none';
    $('e-seg-previo').textContent = segPrevio.length ? 'Datos anteriores — ' + segPrevio.join(' · ') : '';
    $('e-invitados').value = nuevo ? '' : numStr(e.total_invitados);
    $('e-asis-pres').value = nuevo ? '' : numStr(e.asistentes_presencial);
    $('e-asis-virt').value = nuevo ? '' : numStr(e.asistentes_virtual);
    checksHtml('e-canales', CANALES, nuevo ? [] : e.canales);
    $('e-canales-otro').value = nuevo ? '' : e.canales_otro;
    checksHtml('e-materiales', MATERIALES, nuevo ? [] : e.materiales);
    $('e-materiales-otro').value = nuevo ? '' : e.materiales_otro;
    checksHtml('e-logistica', LOGISTICA, nuevo ? [] : e.logistica);
    $('e-logistica-otro').value = nuevo ? '' : e.logistica_otro;
    $('e-presupuesto').value = nuevo ? '' : fmtMonto(e.presupuesto_estimado);
    $('e-solicitado').value = nuevo ? '' : fmtMonto(e.total_solicitado);
    pintarDesglose(nuevo ? [] : e.desglose_gastos, false);
    $('e-bd-fecha').value = nuevo || !e.bd_asistentes_fecha ? '' : e.bd_asistentes_fecha;
    $('e-bd-na').checked = !nuevo && !!e.bd_no_aplica;
    actualizarModalidad();
    actualizarEmpresaOtra();
    actualizarAnticipacion();
  }

  function enteroOpc(id) {
    var v = $(id).value.trim();
    return v === '' ? null : Number(v);
  }

  function leerForm() {
    var gastos = leerDesglose();
    var est = parseMonto($('e-presupuesto').value), sol = parseMonto($('e-solicitado').value);
    // El lugar solo cuenta si el evento es presencial (físico o híbrido); en uno virtual se descarta aunque haya texto en los campos.
    var mod = modalidadActual(), presencial = mod === 'fisico' || mod === 'hibrido';
    var campo = function (id) { return presencial ? $(id).value.trim().replace(/\s+/g, ' ') : ''; };
    var lug = {
      lugar_municipio: campo('e-municipio'), lugar_departamento: campo('e-depto'),
      lugar_distribuidor: campo('e-dist'), lugar_distribuidor_nit: campo('e-dist-nit'), lugar_finca: campo('e-finca')
    };
    var d = {
      empresa: $('e-empresa').value,
      empresa_otra: $('e-empresa').value === 'OTROS' ? $('e-empresa-otra').value.trim().replace(/\s+/g, ' ') : '',
      solicitante_nombre: $('e-sol-nombre').value.trim(), solicitante_area: listaValor(LISTAS.area),
      solicitante_correo: $('e-sol-correo').value.trim(), solicitante_telefono: $('e-sol-tel').value.trim(),
      fecha_limite_aprobacion: $('e-limite').value || null,
      nombre: $('e-nombre').value.trim(), descripcion: $('e-desc').value.trim(),
      fecha_evento: $('e-fecha').value, hora_inicio: $('e-hora-ini').value || null, hora_fin: $('e-hora-fin').value || null,
      modalidad: mod, lugar: lugarTexto(lug), lugar_municipio: lug.lugar_municipio, lugar_departamento: lug.lugar_departamento,
      lugar_distribuidor: lug.lugar_distribuidor, lugar_distribuidor_nit: lug.lugar_distribuidor_nit, lugar_finca: lug.lugar_finca,
      plataforma: listaValor(LISTAS.plataforma),
      objetivos: marcados('e-objetivos'), objetivos_otro: $('e-objetivos-otro').value.trim(),
      productos: productos.slice(),
      publico_objetivo: $('e-publico').value.trim(),
      segmento_profesional: listaValor(LISTAS.seg),   // reemplaza a segmento demográfico, segmentación profesional y nivel de conocimiento
      total_invitados: enteroOpc('e-invitados'), asistentes_presencial: enteroOpc('e-asis-pres'), asistentes_virtual: enteroOpc('e-asis-virt'),
      canales: marcados('e-canales'), canales_otro: $('e-canales-otro').value.trim(),
      materiales: marcados('e-materiales'), materiales_otro: $('e-materiales-otro').value.trim(),
      logistica: marcados('e-logistica'), logistica_otro: $('e-logistica-otro').value.trim(),
      presupuesto_estimado: $('e-presupuesto').value.trim() === '' ? 0 : est,
      total_solicitado: $('e-solicitado').value.trim() === '' ? 0 : sol,
      desglose_gastos: gastos.lineas,
    };
    var e = editId ? eventoById[editId] : null;
    // La fecha de llegada de una solicitud de Pedidos la fija el puente; la de una digitada aquí, Mercadeo.
    if (!e || e.origen === 'panel_mercadeo') d.fecha_radicacion = $('e-radicacion').value;
    if (e && (e.estado === 'realizada' || e.estado === 'cerrada')) {
      d.bd_no_aplica = $('e-bd-na').checked;
      d.bd_asistentes_fecha = d.bd_no_aplica ? null : ($('e-bd-fecha').value || null);
    }
    d._errGastos = gastos.error;
    // Solo para validar (los campos con «_» no se guardan): qué listas están en «Otros/Otra».
    d._areaOtros = listaEsOtro(LISTAS.area); d._plataformaOtra = listaEsOtro(LISTAS.plataforma); d._segOtros = listaEsOtro(LISTAS.seg);
    d._productoPendiente = prodLimpio($('e-productos-in').value);   // escrito en el cuadro y sin agregar
    return d;
  }

  // ── Pasos del modal ──
  // 1 Solicitante · 2 Evento · 3 Objetivos y público · 4 Requerimientos · 5 Presupuesto · 6 Actividades (checklist) · 7 Aprobación y seguimiento.
  // La navegación es libre (también se usa para revisar eventos ya existentes); al guardar se revisan todos los pasos y se lleva al
  // primero con error. En la barra, un paso ya visto muestra ✓ si está completo o ! si le falta algo.
  var PASOS = [
    { n: 1, t: 'Solicitante' },
    { n: 2, t: 'Evento' },
    { n: 3, t: 'Objetivos y público' },
    { n: 4, t: 'Requerimientos' },
    { n: 5, t: 'Presupuesto' },
    { n: 6, t: 'Actividades' },
    { n: 7, t: 'Aprobación y seguimiento' },
  ];

  // Error (texto) de un paso, o null si está completo.
  function validarPaso(d, n) {
    if (n === 1) {
      if (!d.empresa) return 'Elige la empresa';
      if (d.empresa === 'OTROS' && (d.empresa_otra.length < 3 || d.empresa_otra.length > 100)) return 'Escribe el nombre de la empresa (entre 3 y 100 caracteres)';
      if (d.solicitante_nombre.length < 2) return 'Escribe el nombre del solicitante';
      if (d._areaOtros && (d.solicitante_area.length < 3 || d.solicitante_area.length > LISTAS.area.max)) return 'Escribe el departamento o área (entre 3 y ' + LISTAS.area.max + ' caracteres)';
      if (d.fecha_radicacion !== undefined) {
        if (!d.fecha_radicacion) return 'Indica la fecha en que llegó la solicitud';
        if (d.fecha_radicacion > today()) return 'La fecha en que llegó la solicitud no puede ser futura';
      }
    }
    if (n === 2) {
      if (d.nombre.length < 3) return 'El nombre del evento debe tener al menos 3 caracteres';
      if (d.descripcion.length < 10) return 'La descripción del evento debe tener al menos 10 caracteres';
      if (!d.fecha_evento) return 'Indica la fecha del evento';
      if (d.fecha_radicacion && d.fecha_evento < d.fecha_radicacion) return 'La fecha del evento no puede ser anterior a la fecha en que llegó la solicitud';
      if (d.hora_inicio && d.hora_fin && d.hora_fin <= d.hora_inicio) return 'La hora de fin debe ser posterior a la de inicio';
      if (d.fecha_limite_aprobacion && d.fecha_limite_aprobacion > d.fecha_evento) return 'La fecha límite de aprobación no puede ser posterior a la fecha del evento';
      if (!d.modalidad) return 'Elige la modalidad: físico, virtual o híbrido';
      if (d.modalidad === 'fisico' || d.modalidad === 'hibrido') {
        if (!d.lugar_municipio || !d.lugar_departamento) return 'Indica el municipio y el departamento del evento';
        if (!geoValido(d.lugar_municipio, d.lugar_departamento)) return 'Elige el municipio y el departamento de la lista oficial (el municipio debe pertenecer al departamento)';
        if (d.lugar_distribuidor_nit && !d.lugar_distribuidor) return 'Escribe el nombre del distribuidor o cliente del NIT';
      }
      if (d.modalidad === 'virtual' || d.modalidad === 'hibrido') {
        if (d._plataformaOtra && (d.plataforma.length < 3 || d.plataforma.length > LISTAS.plataforma.max)) return 'Escribe el nombre de la plataforma (entre 3 y ' + LISTAS.plataforma.max + ' caracteres)';
        if (!d.plataforma) return 'Indica la plataforma del evento virtual';
      }
    }
    if (n === 3) {
      if (d._productoPendiente) return 'Tienes un producto escrito sin agregar («' + d._productoPendiente + '»): presiona «Agregar» o borra el texto';
      if (d._segOtros &&(d.segmento_profesional.length < 3 || d.segmento_profesional.length > LISTAS.seg.max)) return 'Escribe la segmentación (entre 3 y ' + LISTAS.seg.max + ' caracteres)';
      var enteros = [['total_invitados', 'El total de invitados'], ['asistentes_presencial', 'Los asistentes presenciales'], ['asistentes_virtual', 'Los asistentes virtuales']];
      for (var i = 0; i < enteros.length; i++) {
        var v = d[enteros[i][0]];
        if (v !== null && (!Number.isInteger(v) || v < 0 || v > 100000)) return enteros[i][1] + ' debe ser un número entero entre 0 y 100000';
      }
    }
    if (n === 5) {
      if (d._errGastos) return d._errGastos;
      if (isNaN(d.presupuesto_estimado) || isNaN(d.total_solicitado)) return 'El presupuesto y el total solicitado deben ser números';
    }
    return null;
  }

  // Revisa todos los pasos: si alguno tiene error, lleva a ese paso, lo avisa y devuelve false.
  function revisar(d) {
    var fijo = solicitanteFijo(editId ? eventoById[editId] : null);
    for (var n = 1; n <= PASOS.length; n++) {
      if (fijo && n <= PASOS_SOLICITANTE) continue;   // no se editan ni se envían: no hay nada que corregir aquí
      var msg = validarPaso(d, n);
      if (msg) { marcarTodosVisitados(); mostrarPaso(n); showToast(msg, '#e74c3c'); return false; }
    }
    return true;
  }

  function marcarTodosVisitados() { PASOS.forEach(function (p) { visitados[p.n] = true; }); }

  function renderPasos() {
    var ev = editId ? eventoById[editId] : null, d = leerForm(), final = esFinal(ev), fijo = solicitanteFijo(ev);
    $('e-pasos').innerHTML = PASOS.map(function (p) {
      var revisa = !final && !(fijo && p.n <= PASOS_SOLICITANTE);
      var est = p.n === paso ? 'actual' : (visitados[p.n] ? (revisa && validarPaso(d, p.n) ? 'error' : 'ok') : '');
      var marca = est === 'ok' ? '✓' : est === 'error' ? '!' : String(p.n);
      return '<li class="' + est + '"><button type="button" data-act="paso-ir" data-id="' + p.n + '"' + (est === 'actual' ? ' aria-current="step"' : '') +
        ' title="' + esc(p.t) + (est === 'error' ? ' — falta completar algo' : '') + '"><span class="num">' + marca + '</span><span class="txt">' + esc(p.t) + '</span></button></li>';
    }).join('');
  }

  function mostrarPaso(n, scroll) {
    n = Math.max(1, Math.min(PASOS.length, n));
    paso = n;
    visitados[n] = true;
    [].slice.call(document.querySelectorAll('#evento-overlay .ev-paso')).forEach(function (s) {
      s.style.display = Number(s.getAttribute('data-paso')) === n ? '' : 'none';
    });
    $('e-anterior').style.visibility = n === 1 ? 'hidden' : 'visible';
    $('e-siguiente').style.visibility = n === PASOS.length ? 'hidden' : 'visible';
    $('e-paso-txt').textContent = 'Paso ' + n + ' de ' + PASOS.length + ' · ' + PASOS[n - 1].t;
    renderPasos();
    if (scroll) $('e-pasos').scrollIntoView({ block: 'nearest' });
  }

  // Valores de la fila en el mismo formato que leerForm() (para detectar qué cambió).
  function comoForm(e) {
    var o = {};
    Object.keys(e).forEach(function (k) { o[k] = e[k]; });
    o.hora_inicio = e.hora_inicio ? hhmm(e.hora_inicio) : null;
    o.hora_fin = e.hora_fin ? hhmm(e.hora_fin) : null;
    o.presupuesto_estimado = Number(e.presupuesto_estimado) || 0;
    o.total_solicitado = Number(e.total_solicitado) || 0;
    o.desglose_gastos = (e.desglose_gastos || []).map(function (l) { return { concepto: l.concepto, valor: Number(l.valor) }; });
    return o;
  }
  function igual(a, b) {
    if (Array.isArray(a) && Array.isArray(b) && typeof a[0] !== 'object' && typeof b[0] !== 'object') return JSON.stringify(a.slice().sort()) === JSON.stringify(b.slice().sort());
    return JSON.stringify(a) === JSON.stringify(b);
  }
  function diferencias(d) {
    var base = comoForm(orig), diff = {}, fijo = solicitanteFijo(orig);
    Object.keys(d).forEach(function (k) {
      if (k.charAt(0) === '_') return;
      if (fijo && CAMPOS_SOLICITANTE.indexOf(k) >= 0) return;   // datos del solicitante de Pedidos: no se envían
      if (!igual(d[k], base[k])) diff[k] = d[k];
    });
    return diff;
  }

  // ══════════════ Modal del evento ══════════════
  function abrirEvento(id) {
    var e = id ? eventoById[id] : null;
    editId = e ? e.id : null;
    orig = e ? JSON.parse(JSON.stringify(e)) : null;
    $('evento-titulo').textContent = e ? refEv(e) + ' · ' + e.nombre : '➕ Nueva solicitud de evento';
    $('evento-meta').innerHTML = e ? '<span>' + esc(ESTADO_T[e.estado]) + '</span><span>' + esc(etiquetaEmpresa(e.empresa)) + (e.empresa === 'OTROS' && e.empresa_otra ? ' · ' + esc(e.empresa_otra) : '') + '</span>' : '<span>Estado inicial: Radicada</span>';
    llenarForm(e);
    var final = esFinal(e);
    bloquearForm(final);
    // La fecha en que llegó una solicitud de Pedidos la fija el puente.
    var deMercadeo = !e || e.origen === 'panel_mercadeo';
    $('e-radicacion').disabled = final || !deMercadeo;
    $('e-radicacion-help').textContent = deMercadeo
      ? 'Por defecto hoy; si el correo llegó antes, pon esa fecha (cuenta para la política de 15 días).'
      : 'La fijó panel-pedidos al recibir la solicitud; no se cambia.';
    if (!final && solicitanteFijo(e)) bloquearSolicitante();
    renderBanderas(e);
    renderOrigen(e);
    renderAprobacion(e);
    renderAcciones(e);
    $('e-nuevo-files').style.display = e ? 'none' : '';
    $('e-files-nuevo').value = '';
    $('e-extra').style.display = e ? '' : 'none';
    $('e-guardar').style.display = final ? 'none' : '';
    $('e-guardar').disabled = false; $('e-guardar').textContent = e ? 'Guardar cambios' : 'Registrar solicitud';
    $('e-eliminar').style.display = e && esAdmin ? '' : 'none';
    $('e-pdf').style.display = e ? '' : 'none';
    $('e-impacto').style.display = e && mideImpacto(e) ? '' : 'none';
    $('e-asistentes').style.display = e && EVENTO_ASISTENTES.disponible(e) ? '' : 'none';
    var enBD = !!e && (e.estado === 'realizada' || e.estado === 'cerrada');
    $('e-bd-box').style.display = enBD ? '' : 'none';
    if (enBD) {
      pintarBdAsis(e);
      $('e-bd-ayuda').textContent = 'El comercial debe entregar la base de datos de los asistentes en máximo 3 días hábiles tras el evento (plazo: ' + fmtDateOnly(plazoBD(e)) + '). Para cerrar el evento registra la fecha en que llegó, o márcala como «no aplica». Al digitar la planilla en «👥 Asistentes» la fecha se llena sola con el día del primer asistente registrado (se puede corregir).';
      $('e-bd-fecha').disabled = final || $('e-bd-na').checked;
    }
    EVENTO_FOTOS.soltar();   // otro evento: las fotos se vuelven a leer
    pintarFotos(e);
    $('e-resp-box').style.display = e && e.origen === 'panel_pedidos' && !final ? '' : 'none';
    $('e-resp-txt').value = '';
    $('e-coment-txt').value = '';
    $('e-chk-nueva').value = '';
    cargarChecklist(e ? e.id : null);
    if (e) {
      renderTarea(e);
      $('e-bitacora').innerHTML = '<div class="mk-sin">Cargando…</div>'; $('e-adjuntos').innerHTML = '';
      $('e-audit').innerHTML = auditoriaHtml(e);
      cargarDetalle(e.id);
    }
    visitados = {};
    if (e) marcarTodosVisitados();   // un evento ya registrado está completo: todos los pasos como vistos
    mostrarPaso(1);
    // Con el paso 1 de solo consulta (evento final, o de Pedidos para quien no es admin) el foco va al primer control habilitado.
    MODAL.open('evento-overlay', $('e-sol-nombre').disabled ? null : 'e-sol-nombre');
  }

  function renderBanderas(e) {
    var hoy = today(), html = '';
    if (e && e.extemporanea && !esFinal(e)) {
      html += '<div class="mk-flag">⚠️ Solicitado con <strong>' + esc(e.dias_anticipacion) + ' días</strong> de anticipación: la política pide mínimo ' + DIAS_MINIMOS +
        ' días calendario (material POP, diseño o presencia de Mercadeo). Es una advertencia: el Líder de Mercadeo decide si lo aprueba.</div>';
    }
    if (e && (e.estado === 'radicada' || e.estado === 'en_revision') && e.fecha_limite_aprobacion && e.fecha_limite_aprobacion < hoy) {
      html += '<div class="mk-flag" style="background:#fee2e2;color:#991b1b">⏰ La fecha límite de aprobación que pidió el solicitante (' + esc(fmtDateOnly(e.fecha_limite_aprobacion)) + ') ya pasó.</div>';
    }
    if (e && bdPendiente(e) && plazoBD(e) < hoy) {
      html += '<div class="mk-flag" style="background:#fee2e2;color:#991b1b">⏰ La base de datos de asistentes debía llegar el ' + esc(fmtDateOnly(plazoBD(e))) + ' (3 días hábiles tras el evento) y aún no se registra.</div>';
    }
    if (e && e.estado === 'rechazada') {
      html += '<div class="mk-flag" style="background:#fee2e2;color:#991b1b">❌ Rechazada por <strong>' + esc(e.rechazado_por_nombre || '—') + '</strong>' + (e.rechazado_en ? ' el ' + esc(fmtDateTime(e.rechazado_en)) : '') +
        '.<br><strong>Motivo:</strong> ' + esc(e.motivo_rechazo || '—') + '</div>';
    }
    if (e && e.estado === 'cancelada') {
      html += '<div class="mk-flag" style="background:#e2e8f0;color:#4a5568">🚫 Cancelada por <strong>' + esc(e.cancelado_por_nombre || '—') + '</strong>' + (e.cancelado_en ? ' el ' + esc(fmtDateTime(e.cancelado_en)) : '') +
        '.<br><strong>Motivo:</strong> ' + esc(e.motivo_cancelacion || '—') + '</div>';
    }
    $('e-flags').innerHTML = html;
  }

  function renderOrigen(e) {
    var box = $('e-origen');
    if (!e || e.origen !== 'panel_pedidos') { box.style.display = 'none'; box.innerHTML = ''; return; }
    box.style.display = '';
    box.innerHTML = '<h4>📥 Solicitud desde Pedidos</h4><div class="form-grid cols2" style="margin-bottom:0">' +
      '<div><span class="ef-label">N° en Pedidos</span>' + esc(e.origen_numero ? 'SE-' + e.origen_numero : '—') + '</div>' +
      '<div><span class="ef-label">Enviada por</span>' + esc(e.enviado_por_nombre || '—') + '</div>' +
      '<div><span class="ef-label">Aprobada en Pedidos por</span>' + esc(e.aprobada_origen_por_nombre || '—') + (e.aprobada_origen_en ? ' · ' + esc(fmtDateTime(e.aprobada_origen_en)) : '') + '</div>' +
      '<div><span class="ef-label">Llegó a Mercadeo</span>' + esc(fmtDateTime(e.creado_en)) + '</div></div>' +
      (esFinal(e) ? '' : '<div class="ef-help" id="e-origen-nota" style="margin-top:10px">' + (esAdmin
        ? '✏️ Los pasos 1 a 5 (solicitante, evento, objetivos y público, requerimientos y presupuesto) los diligenció el solicitante. Como administrador puedes corregirlos: cada cambio queda en el historial del evento y se verá en el PDF que consulta el solicitante.'
        : '🔒 Los pasos 1 a 5 (solicitante, evento, objetivos y público, requerimientos y presupuesto) los diligenció el solicitante en Pedidos: aquí se consultan, no se cambian. Si hay que corregir algo, lo hace un administrador.') + '</div>');
  }

  // Sección 6 del formato: firmas / aprobación.
  function renderAprobacion(e) {
    var box = $('e-aprobacion');
    if (!e) { box.innerHTML = '<div class="ef-help">Al registrar la solicitud queda en «Radicada». El Líder de Mercadeo la evalúa (máximo 48 horas hábiles) y la aprueba o la rechaza; la aprobación se registra aquí con su nombre y hora.</div>'; return; }
    var resp = e.respondida_en ? esc(fmtDateTime(e.respondida_en)) + ' (' + fmtHoras(horasHabiles(e.creado_en, e.respondida_en)) + ' hábiles)' : '<span class="mk-sin">sin respuesta todavía</span>';
    var lineas = [
      ['Nombre y firma del solicitante', esc(e.solicitante_nombre) + (e.origen === 'panel_pedidos' ? ' <span class="mk-sin">(aprobada en Pedidos por ' + esc(e.aprobada_origen_por_nombre || '—') + ')</span>' : '')],
      ['Primera respuesta de Mercadeo', resp],
      ['Firma de aprobación (Mercadeo)', e.aprobado_por_nombre ? esc(e.aprobado_por_nombre) + ' · ' + esc(fmtDateTime(e.aprobado_en)) : '<span class="mk-sin">pendiente</span>'],
    ];
    if (e.realizado_en) lineas.push(['Marcado como realizado', esc(fmtDateTime(e.realizado_en))]);
    if (e.cerrado_en) lineas.push(['Cerrado', esc(fmtDateTime(e.cerrado_en))]);
    box.innerHTML = lineas.map(function (l) { return '<div class="mk-kv"><span>' + l[0] + '</span><span>' + l[1] + '</span></div>'; }).join('');
  }

  function renderTarea(e) {
    var box = $('e-tarea-box'), t = tareaDeEvento[e.id];
    if (t) {
      box.style.display = '';
      box.innerHTML = '<h4>🗂️ Tarea en el Tablero</h4>Tarea #' + esc(t.id) + ' · estado: <strong>' + esc(TAREA_T[t.estado] || t.estado) + '</strong> · ' +
        '<a href="mercadeo.html?tarea=' + encodeURIComponent(t.id) + '" style="font-weight:700">Abrir en el Tablero</a>' +
        '<div class="ef-help">Se creó sola al aprobar el evento (brief con los materiales y la logística pedidos). El diseño y la producción se gestionan allí; si se cancela el evento, se cancela la tarea.</div>';
    } else if (ABIERTOS.indexOf(e.estado) >= 0 && ESTADO_RANK[e.estado] <= 2) {
      box.style.display = '';
      box.innerHTML = '<h4>🗂️ Tarea en el Tablero</h4><span class="mk-sin">Se crea sola, con el brief del formato, cuando se aprueba el evento.</span>';
    } else {
      box.style.display = 'none';
      box.innerHTML = '';
    }
  }

  // Botones de cambio de estado según el estado actual.
  function renderAcciones(e) {
    var box = $('e-acciones');
    if (!e) { box.innerHTML = ''; return; }
    function b(act, txt, cls) { return '<button type="button" class="' + (cls || 'btn-secondary') + '" data-act="' + act + '">' + txt + '</button>'; }
    var h = '';
    switch (e.estado) {
      case 'radicada': h = b('est-en_revision', '▶ Poner en revisión') + b('est-aprobada', '✅ Aprobar', 'btn-confirm') + b('motivo-rechazar', '❌ Rechazar', 'btn-danger') + b('motivo-cancelar', '🚫 Cancelar evento'); break;
      case 'en_revision': h = b('est-aprobada', '✅ Aprobar', 'btn-confirm') + b('motivo-rechazar', '❌ Rechazar', 'btn-danger') + b('motivo-cancelar', '🚫 Cancelar evento'); break;
      case 'aprobada': h = b('est-en_preparacion', '🛠 Pasar a preparación', 'btn-confirm') + b('est-realizada', '✔ Marcar realizado') + b('motivo-cancelar', '🚫 Cancelar evento'); break;
      case 'en_preparacion': h = b('est-realizada', '✔ Marcar realizado', 'btn-confirm') + b('est-aprobada', '↩ Volver a Aprobada') + b('motivo-cancelar', '🚫 Cancelar evento'); break;
      case 'realizada': h = b('est-cerrada', '🔒 Cerrar evento', 'btn-confirm') + b('est-en_preparacion', '↩ Volver a preparación') + b('motivo-cancelar', '🚫 Cancelar evento'); break;
      default: h = '';
    }
    box.innerHTML = h;
  }

  // ══════════════ Guardar / cambiar de estado ══════════════
  // Avisa en la campanita de Pedidos a quien hizo la solicitud. No bloquea ni deshace nada: si falla, el
  // cambio ya quedó guardado y solo se informa.
  async function avisarSolicitante(eventoId, evento, origen) {
    if (origen !== 'panel_pedidos') return;
    try {
      var r = await _sb.functions.invoke('notificar-evento-solicitante', { body: { evento_id: eventoId, evento: evento } });
      var ok = r && !r.error && r.data && r.data.ok;
      if (!ok) {
        var msg = '';
        try { var j = r.error && r.error.context ? await r.error.context.json() : null; msg = j && j.error ? j.error : ''; } catch (_e) { /* sin cuerpo */ }
        showToast('El cambio se guardó, pero no se pudo avisar al solicitante' + (msg ? ': ' + msg : ''), '#e67e22');
      }
    } catch (e) {
      showToast('El cambio se guardó, pero no se pudo avisar al solicitante', '#e67e22');
    }
  }

  async function guardarEvento() {
    var d = leerForm();
    if (!revisar(d)) return;
    var btn = $('e-guardar');
    btn.disabled = true; btn.textContent = 'Guardando…';
    var res, nuevoId = editId, etiqueta = editId ? 'Guardar cambios' : 'Registrar solicitud';
    if (editId) {
      var diff = diferencias(d);
      if (!Object.keys(diff).length) { btn.disabled = false; btn.textContent = etiqueta; showToast('No hay cambios que guardar'); return; }
      res = await _sb.from('mercadeo_eventos').update(diff).eq('id', editId).select('id');
      if (!res.error && (!res.data || !res.data.length)) res = { error: { message: 'No se guardó: no tienes permiso o el evento ya no existe', code: '42501' } };
    } else {
      var fila = {}; Object.keys(d).forEach(function (k) { if (k.charAt(0) !== '_') fila[k] = d[k]; });
      res = await _sb.from('mercadeo_eventos').insert(fila).select('id').single();
      if (!res.error) nuevoId = res.data.id;
    }
    btn.disabled = false; btn.textContent = etiqueta;
    if (res.error) { fail('guardar la solicitud', res.error); return; }
    if (!editId) await subirArchivos(nuevoId, $('e-files-nuevo').files);
    showToast(editId ? '✅ Solicitud actualizada' : '✅ Solicitud registrada como EV-' + nuevoId);
    MODAL.close('evento-overlay');
    await cargar(false);
  }

  // Cambia de estado guardando a la vez lo editado en el formulario (una sola escritura, atómica).
  async function cambiarEstado(nuevo, extra) {
    var e = eventoById[editId];
    if (!e) return;
    var d = leerForm();
    if (!revisar(d)) return;
    if (nuevo === 'cerrada' && !d.bd_asistentes_fecha && !d.bd_no_aplica) { pedirBaseDatos(); return; }
    if (nuevo === 'aprobada' && ESTADO_RANK[e.estado] <= 2) {
      var aviso = e.extemporanea ? '\n\n⚠ Esta solicitud llegó con ' + e.dias_anticipacion + ' días de anticipación (la política pide ' + DIAS_MINIMOS + ').' : '';
      if (!confirm('¿Aprobar el evento «' + e.nombre + '»?\n\nSe creará sola una tarea tipo Evento en el Tablero con los materiales y la logística pedidos.' + aviso)) return;
    }
    // Cerrar no pide confirm(): se llega desde el diálogo de cierre (fotografías + «🔒 Cerrar evento»), que ya es la confirmación.
    var diff = diferencias(d);
    diff.estado = nuevo;
    if (extra) Object.keys(extra).forEach(function (k) { diff[k] = extra[k]; });
    var res = await _sb.from('mercadeo_eventos').update(diff).eq('id', e.id).select('id');
    if (res.error || !res.data || !res.data.length) {
      if (res.error) fail('cambiar el estado', res.error); else showToast('No se pudo cambiar el estado: no tienes permiso o el evento ya no existe', '#e74c3c');
      return false;
    }
    var origen = e.origen, id = e.id;
    showToast(nuevo === 'aprobada' ? '✅ Evento aprobado; se creó la tarea en el Tablero' : '✅ Estado: ' + ESTADO_T[nuevo]);
    // Primera vez que Mercadeo toma la solicitud: lo que pidió el solicitante pasa al checklist con lo que quedó guardado ahora.
    // (Va después del aviso de éxito para que, si algo falla, el aviso de la falla sea el que se quede en pantalla.)
    if (e.estado === 'radicada' && CHK_ESTADOS.indexOf(nuevo) >= 0) await sembrarPedidoEnChecklist(id, Object.assign({}, e, diff));
    MODAL.close('motivo-overlay');
    MODAL.close('cierre-overlay');
    MODAL.close('evento-overlay');
    avisarSolicitante(id, nuevo === 'rechazada' ? 'rechazo' : 'estado', origen);
    await cargar(false);
    return true;
  }

  // ── Rechazar / cancelar (motivo obligatorio) ──
  function abrirMotivo(modo) {
    var e = eventoById[editId];
    if (!e) return;
    motivoModo = modo;
    var rech = modo === 'rechazar';
    $('motivo-titulo').textContent = rech ? '❌ Rechazar solicitud' : '🚫 Cancelar evento';
    $('m-detalle').textContent = refEv(e) + ' · ' + e.nombre;
    $('m-label').textContent = rech ? 'Motivo del rechazo *' : 'Motivo de la cancelación *';
    $('m-ayuda').textContent = rech
      ? 'El solicitante recibe un aviso con este motivo' + (e.origen === 'panel_pedidos' ? ' y podrá corregir la solicitud y reenviarla desde Pedidos' : '') + '. El rechazo es definitivo para esta solicitud.'
      : 'La cancelación es definitiva' + (tareaDeEvento[e.id] ? ' y cancela también la tarea #' + tareaDeEvento[e.id].id + ' del Tablero si sigue abierta' : '') + '.';
    $('m-confirmar').textContent = rech ? '❌ Rechazar' : '🚫 Cancelar evento';
    $('m-motivo').value = '';
    $('m-confirmar').disabled = false;
    MODAL.open('motivo-overlay', 'm-motivo');
  }

  async function confirmarMotivo() {
    var motivo = $('m-motivo').value.trim();
    if (motivo.length < 3) { showToast('Escribe el motivo (mínimo 3 caracteres)', '#e74c3c'); return; }
    var btn = $('m-confirmar');
    btn.disabled = true;
    var ok;
    if (motivoModo === 'rechazar') ok = await cambiarEstadoSimple('rechazada', { motivo_rechazo: motivo });
    else ok = await cambiarEstadoSimple('cancelada', { motivo_cancelacion: motivo });
    if (!ok) btn.disabled = false;
  }

  // Rechazar / cancelar no arrastra lo editado en el formulario: solo cambia el estado con su motivo.
  async function cambiarEstadoSimple(nuevo, campos) {
    var e = eventoById[editId];
    if (!e) return false;
    var upd = { estado: nuevo };
    Object.keys(campos).forEach(function (k) { upd[k] = campos[k]; });
    var res = await _sb.from('mercadeo_eventos').update(upd).eq('id', e.id).select('id');
    if (res.error || !res.data || !res.data.length) {
      if (res.error) fail('cambiar el estado', res.error); else showToast('No se pudo cambiar el estado: no tienes permiso o el evento ya no existe', '#e74c3c');
      return false;
    }
    showToast(nuevo === 'rechazada' ? '✅ Solicitud rechazada' + (e.origen === 'panel_pedidos' ? '; se avisará al solicitante' : '') : '✅ Evento cancelado');
    var origen = e.origen, id = e.id;
    MODAL.close('motivo-overlay');
    MODAL.close('evento-overlay');
    avisarSolicitante(id, nuevo === 'rechazada' ? 'rechazo' : 'estado', origen);
    await cargar(false);
    return true;
  }

  // ── Cerrar el evento: antes, las fotografías de soporte (js/panel/eventos-fotos.js, migración 0047) ──
  // «🔒 Cerrar evento» ya no cierra de una: abre el diálogo #cierre-overlay, donde se suben las fotos y se confirma. Las fotos se guardan al
  // instante (con el evento todavía Realizado, que es cuando la BD las acepta); el cierre las deja fijas. Cerrar sin fotos se permite, con aviso.
  var cerrando = false;
  function fotosVisibles(e) { return !!e && (e.estado === 'realizada' || e.estado === 'cerrada'); }
  function pintarFotos(e) {
    var ver = fotosVisibles(e);
    $('e-fotos-box').style.display = ver ? '' : 'none';
    if (!ver) { EVENTO_FOTOS.soltar(); return; }
    $('e-fotos-ayuda').textContent = e.estado === 'cerrada'
      ? 'Fotos de soporte registradas al cerrar el evento. Salen en el PDF del evento.'
      : 'Fotos de soporte del evento realizado. También se agregan al pulsar «🔒 Cerrar evento». Salen en el PDF del evento y quedan fijas al cerrarlo.';
    EVENTO_FOTOS.abrir({ sb: _sb, evento: e, onCambio: resumenCierre });
  }
  function resumenCierre(total, subiendo) {
    var b = $('cierre-confirmar');
    $('cierre-resumen').textContent = EVENTO_FOTOS.cargando() ? 'Cargando fotografías…'
      : subiendo ? 'Subiendo ' + subiendo + (subiendo === 1 ? ' foto' : ' fotos') + '… espera a que termine para cerrar.'
      : total ? total + (total === 1 ? ' foto lista' : ' fotos listas') + ' para el PDF.' : 'Sin fotografías todavía.';
    if (!cerrando) b.disabled = subiendo > 0;
  }
  // Cerrar exige la base de datos de asistentes (fecha en que llegó o «no aplica»; la BD también lo impone). En vez de solo avisar, lleva
  // al recuadro: abre su paso, lo resalta un momento y pone el cursor en la fecha (o en «No aplica» si la fecha está deshabilitada).
  function pedirBaseDatos() {
    showToast('Para cerrar el evento registra la fecha en que llegó la base de datos de asistentes, o márcala como «no aplica»', '#e74c3c');
    MODAL.close('cierre-overlay');
    var box = $('e-bd-box'), sec = box.closest('.ev-paso');
    if (sec) mostrarPaso(Number(sec.getAttribute('data-paso')));
    box.classList.remove('ev-resaltar');
    void box.offsetWidth;   // reinicia la animación si se pulsa otra vez
    box.classList.add('ev-resaltar');
    box.scrollIntoView({ block: 'center', behavior: 'smooth' });
    var campo = $('e-bd-fecha').disabled ? $('e-bd-na') : $('e-bd-fecha');
    setTimeout(function () { campo.focus({ preventScroll: true }); }, 60);
  }
  function abrirCierre() {
    var e = eventoById[editId];
    if (!e || e.estado !== 'realizada') return;
    var d = leerForm();
    if (!revisar(d)) return;
    if (!d.bd_asistentes_fecha && !d.bd_no_aplica) { pedirBaseDatos(); return; }
    cerrando = false;
    $('cierre-meta').textContent = refEv(e) + ' · ' + e.nombre;
    $('cierre-confirmar').textContent = '🔒 Cerrar evento';
    pintarFotos(e);
    resumenCierre(EVENTO_FOTOS.total(), EVENTO_FOTOS.subiendo());
    MODAL.open('cierre-overlay');
  }
  async function confirmarCierre() {
    var e = eventoById[editId];
    if (!e || cerrando) return;
    if (EVENTO_FOTOS.subiendo() || EVENTO_FOTOS.cargando()) { showToast('Espera a que terminen de cargar las fotografías', '#e67e22'); return; }
    var aviso = EVENTO_FOTOS.error()
      ? 'No se pudieron cargar las fotografías del evento. ¿Cerrar el evento «' + e.nombre + '» de todas formas?'
      : !EVENTO_FOTOS.total() ? '¿Cerrar el evento «' + e.nombre + '» sin fotografías de soporte?' : '';
    if (aviso && !confirm(aviso + '\n\nUn evento cerrado ya no se puede modificar ni se le pueden agregar fotos.')) return;
    cerrando = true;
    var b = $('cierre-confirmar');
    b.disabled = true; b.textContent = 'Cerrando…';
    var ok = await cambiarEstado('cerrada');
    cerrando = false;
    if (!ok) { b.disabled = false; b.textContent = '🔒 Cerrar evento'; }
  }

  async function eliminarEvento() {
    if (!editId || !esAdmin) return;
    var e = eventoById[editId];
    if (!confirm('¿Eliminar definitivamente ' + (e ? refEv(e) + ' «' + e.nombre + '»' : 'el evento') + '? Se borran también sus comentarios, adjuntos, fotografías e historial. Normalmente conviene cancelarlo en lugar de eliminarlo.')) return;
    // Archivos del Storage del evento: los adjuntos generales, los de cada actividad del checklist y las fotografías (la BD solo borra las filas).
    var rutas = [];
    var rd = await Promise.all([
      _sb.from('mercadeo_evento_adjuntos').select('storage_path').eq('evento_id', editId),
      _sb.from('mercadeo_evento_checklist_adjuntos').select('storage_path').eq('evento_id', editId),
      _sb.from('mercadeo_evento_fotos').select('storage_path').eq('evento_id', editId),
    ]);
    rd.forEach(function (r) { if (!r.error && r.data) r.data.forEach(function (a) { rutas.push(a.storage_path); }); });
    if (rutas.length) await _sb.storage.from('mercadeo-adjuntos').remove(rutas);
    var res = await _sb.from('mercadeo_eventos').delete().eq('id', editId).select('id');
    if (res.error) { fail('eliminar el evento', res.error); return; }
    if (!res.data || !res.data.length) { showToast('No se eliminó: solo un administrador puede borrar eventos', '#e74c3c'); return; }
    showToast('🗑 Evento eliminado');
    MODAL.close('evento-overlay');
    await cargar(false);
  }

  // ══════════════ Adjuntos y bitácora ══════════════
  function nombreSeguro(n) { return String(n).replace(/[^a-zA-Z0-9._-]/g, '_'); }

  async function subirArchivos(eventoId, files) {
    var ok = 0, errores = [];
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      if (f.size > MAX_ARCHIVO) { errores.push(f.name + ' (supera 25 MB)'); continue; }
      var path = 'evento_' + eventoId + '/' + Date.now() + '-' + i + '-' + nombreSeguro(f.name);
      var up = await _sb.storage.from('mercadeo-adjuntos').upload(path, f, { cacheControl: '3600', upsert: false });
      if (up.error) { errores.push(f.name + ' (' + errMsg(up.error) + ')'); continue; }
      var ins = await _sb.from('mercadeo_evento_adjuntos').insert({ evento_id: eventoId, storage_path: path, nombre_original: f.name, tipo_mime: f.type || null, tamano_bytes: f.size, subido_por: miId });
      if (ins.error) { await _sb.storage.from('mercadeo-adjuntos').remove([path]); errores.push(f.name + ' (' + errMsg(ins.error) + ')'); continue; }
      ok++;
    }
    if (errores.length) showToast('No se pudo subir: ' + errores.join(', '), '#e74c3c');
    else if (ok) showToast('✅ ' + ok + ' archivo(s) adjuntado(s)');
    return ok;
  }

  function fmtTam(b) { return b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round((b || 0) / 1024)) + ' KB'; }

  async function cargarDetalle(id) {
    var rs = await Promise.all([
      _sb.from('mercadeo_evento_adjuntos').select('*').eq('evento_id', id).order('id', { ascending: true }),
      _sb.from('mercadeo_evento_bitacora').select('*').eq('evento_id', id).order('id', { ascending: false }),
    ]);
    if (editId !== id) return;   // se cerró o cambió de evento mientras cargaba
    if (rs[0].error || rs[1].error) { $('e-bitacora').innerHTML = '<div class="mk-warn">No se pudo cargar el historial: ' + esc(errMsg(rs[0].error || rs[1].error)) + '</div>'; return; }
    var ads = rs[0].data;
    $('e-adjuntos').innerHTML = ads.length ? ads.map(function (a) {
      return '<div class="adjunto-item"><span>📎 ' + esc(a.nombre_original || 'archivo') + ' <span class="tag">' + esc(fmtTam(a.tamano_bytes)) + '</span>' +
        (a.subido_por_nombre && !a.subido_por ? ' <span class="tag">' + esc(a.subido_por_nombre) + '</span>' : '') + '</span>' +
        '<span class="mk-actions"><button class="btn-ver" data-act="adj-abrir" data-path="' + esc(a.storage_path) + '">Abrir</button>' +
        '<button class="btn-danger" data-act="adj-eliminar" data-id="' + esc(a.id) + '" data-path="' + esc(a.storage_path) + '" aria-label="Eliminar adjunto">🗑</button></span></div>';
    }).join('') : '<div class="mk-sin">Sin adjuntos.</div>';
    $('e-bitacora').innerHTML = rs[1].data.length ? rs[1].data.map(evHtml).join('') : '<div class="mk-sin">Sin actividad registrada.</div>';
  }

  // ══════════════ Checklist de actividades (migración 0036) ══════════════
  // El gestor agrega varias actividades para cumplir los requerimientos del evento: texto libre, casilla de «hecha», responsable del equipo,
  // fecha límite y notas. Cada cambio se guarda al instante (no depende del botón Guardar del formulario). Solo se escribe mientras el evento
  // está En revisión … Realizada (la BD lo exige); después queda de solo lectura. El solicitante ve únicamente el avance, en Pedidos.
  var CHK_ESTADOS = ['en_revision', 'aprobada', 'en_preparacion', 'realizada'];
  var checklist = [], equipo = [], chkOcupado = false, claveVigente = {};
  // Adjuntos por actividad (migración 0041): chkAdj[actividad_id] = filas de mercadeo_evento_checklist_adjuntos; chkSubiendo[actividad_id] = archivos en
  // vuelo. Son internos de Mercadeo (no salen a Pedidos ni al PDF). Subir y borrar siguen la misma regla que el checklist (En revisión … Realizada).
  var CHK_MAX_ADJ = 20;
  var chkAdj = {}, chkSubiendo = {};

  function chkEditable(e) { return !!e && CHK_ESTADOS.indexOf(e.estado) >= 0; }
  function etiquetaDe(catalogo, k) { var c = catalogo.filter(function (x) { return x[0] === k; })[0]; return c ? c[1] : k; }

  async function cargarChecklist(id) {
    checklist = [];
    chkAdj = {};
    renderChecklist();
    if (!id) return;
    var rs = await Promise.all([
      _sb.from('mercadeo_evento_checklist').select('*').eq('evento_id', id).order('id', { ascending: true }),
      equipo.length ? Promise.resolve({ data: equipo }) : _sb.rpc('list_equipo_mercadeo'),
      _sb.from('mercadeo_evento_checklist_adjuntos').select('*').eq('evento_id', id).order('id', { ascending: true }),
    ]);
    if (editId !== id) return;
    if (rs[0].error) { $('e-chk-aviso').innerHTML = '<span class="mk-warn">No se pudo cargar el checklist: ' + esc(errMsg(rs[0].error)) + '</span>'; return; }
    checklist = rs[0].data;
    if (!rs[1].error && rs[1].data) equipo = rs[1].data;
    // Si fallan solo los adjuntos, el checklist sigue funcionando; se avisa para que no parezca que no hay archivos.
    var avisoAdj = '';
    if (rs[2].error) avisoAdj = '<span class="mk-warn">No se pudieron cargar los archivos de las actividades: ' + esc(errMsg(rs[2].error)) + '</span>';
    else (rs[2].data || []).forEach(function (x) { (chkAdj[x.actividad_id] = chkAdj[x.actividad_id] || []).push(x); });
    renderChecklist();
    if (avisoAdj) $('e-chk-aviso').innerHTML = avisoAdj;
  }

  // Bloque de archivos de una actividad: lista (Abrir / eliminar), estado de subida y el botón «Adjuntar archivos».
  function adjActividadHtml(a, edit) {
    var lista = chkAdj[a.id] || [], sub = chkSubiendo[a.id] || 0;
    var h = lista.map(function (x) {
      return '<div class="ev-chk-adj-item"><span class="ev-chk-adj-nom">📎 ' + esc(x.nombre_original || 'archivo') + ' <span class="tag">' + esc(fmtTam(x.tamano_bytes)) + '</span>' +
        '<span class="ev-chk-adj-meta">' + esc(x.subido_por_nombre || '—') + (x.creado_en ? ' · ' + esc(fmtDateTime(x.creado_en)) : '') + '</span></span>' +
        '<span class="mk-actions"><button type="button" class="btn-ver" data-act="chk-adj-abrir" data-path="' + esc(x.storage_path) + '">Abrir</button>' +
        (edit ? '<button type="button" class="btn-danger" data-act="chk-adj-eliminar" data-id="' + esc(x.id) + '" aria-label="Eliminar el archivo ' + esc(x.nombre_original || '') + '">🗑</button>' : '') + '</span></div>';
    }).join('');
    if (sub) h += '<div class="ev-chk-adj-sub" role="status">⏳ Subiendo ' + sub + ' archivo' + (sub === 1 ? '' : 's') + '…</div>';
    else if (edit) {
      h += lista.length >= CHK_MAX_ADJ
        ? '<div class="ef-help">Esta actividad ya tiene el máximo de ' + CHK_MAX_ADJ + ' archivos.</div>'
        : '<div class="ev-chk-adj-nuevo"><label class="btn-secondary ev-chk-adj-btn">📎 Adjuntar archivos' +
          '<input type="file" multiple class="ev-chk-file" data-chk-files aria-label="Adjuntar archivos a esta actividad"></label>' +
          '<span class="ef-help">Máx. 25 MB por archivo · hasta ' + CHK_MAX_ADJ + ' por actividad</span></div>';
    }
    return h;
  }

  // Redibuja solo el bloque de archivos de esa actividad (no toca lo que se esté escribiendo en las demás filas).
  function pintarAdjActividad(id) {
    var a = checklist.filter(function (x) { return x.id === id; })[0];
    var caja = $('e-chk-lista').querySelector('[data-adj="' + id + '"]');
    if (!a || !caja) return;
    caja.innerHTML = adjActividadHtml(a, chkEditable(editId ? eventoById[editId] : null));
  }

  function filaChk(a, edit) {
    var dis = edit ? '' : ' disabled';
    var resp = '<option value="">Sin responsable</option>' + equipo.filter(function (u) { return u.activo || u.id === a.responsable_id; })
      .map(function (u) { return '<option value="' + esc(u.id) + '"' + (u.id === a.responsable_id ? ' selected' : '') + '>' + esc(u.nombre) + '</option>'; }).join('');
    var pie = a.hecha
      ? '✔ Hecha por ' + esc(a.hecha_por_nombre || '—') + (a.hecha_en ? ' el ' + esc(fmtDateTime(a.hecha_en)) : '')
      : 'Agregada por ' + esc(a.creado_por_nombre || '—') + (a.creado_en ? ' el ' + esc(fmtDateTime(a.creado_en)) : '');
    return '<div class="ev-chk-item' + (a.hecha ? ' hecha' : '') + '" data-chk="' + esc(a.id) + '">' +
      '<div class="ev-chk-fila"><input type="checkbox" data-f="hecha"' + (a.hecha ? ' checked' : '') + dis + ' aria-label="Marcar la actividad como hecha">' +
      '<input class="ef ev-chk-desc" data-f="descripcion" maxlength="300" value="' + esc(a.descripcion) + '"' + dis + ' aria-label="Actividad">' +
      (edit ? '<button type="button" class="btn-danger" data-act="chk-eliminar" data-id="' + esc(a.id) + '" aria-label="Eliminar actividad">🗑</button>' : '') + '</div>' +
      '<div class="ev-chk-meta"><select class="ef" data-f="responsable_id"' + dis + ' aria-label="Responsable">' + resp + '</select>' +
      '<input class="ef" type="date" data-f="fecha_limite" value="' + esc(a.fecha_limite || '') + '"' + dis + ' aria-label="Fecha límite"></div>' +
      '<textarea class="ef ev-chk-notas" data-f="notas" rows="2" maxlength="1000" placeholder="Notas (texto libre)" aria-label="Notas"' + dis + '>' + esc(a.notas || '') + '</textarea>' +
      '<div class="ev-chk-adj" data-adj="' + esc(a.id) + '">' + adjActividadHtml(a, edit) + '</div>' +
      '<div class="ev-chk-pie">' + pie + (a.origen_clave ? ' · pedida por el solicitante' + (claveVigente[a.origen_clave] ? '' : ' (ya no figura en la solicitud)') : '') + '</div></div>';
  }

  function resumenChk() {
    var hechas = checklist.filter(function (a) { return a.hecha; }).length, total = checklist.length;
    $('e-chk-resumen').textContent = total ? hechas + ' de ' + total + ' hechas' : 'Sin actividades todavía';
    $('e-chk-bar').style.width = total ? Math.round(hechas / total * 100) + '%' : '0%';
  }

  // Panel «Lo que pidió el solicitante»: cada canal, material y logística marcados (y sus «Otros») con su situación en el checklist. Se ve desde
  // que llega la solicitud, así que lo pedido no se pierde de vista aunque Mercadeo agregue actividades propias; lo que aún no tiene actividad
  // se pasa al checklist con un clic (o todo junto).
  function pedidoChkHtml(e, edit) {
    var lista = sugerenciasChk(e);
    var titulo = '<div class="ev-ped-t">📋 Lo que pidió el solicitante</div>';
    if (!lista.length) return titulo + '<div class="ef-help">El solicitante no marcó canales, materiales ni logística.</div>';
    var tiene = clavesEnChecklist(), faltan = 0;
    var filas = lista.map(function (s) {
      var a = tiene[s.clave], est;
      if (!a) {
        faltan++;
        est = '<span class="ev-ped-est falta">Sin actividad</span>' +
          (edit ? '<button type="button" class="btn-ver" data-act="chk-pedido-agregar" data-id="' + esc(s.clave) + '">➕ Al checklist</button>' : '');
      } else est = a.hecha ? '<span class="ev-ped-est ok">✔ Hecha</span>' : '<span class="ev-ped-est curso">En el checklist</span>';
      return '<li><span class="ev-ped-txt">' + esc(s.nota || s.texto) + '</span>' + est + '</li>';
    }).join('');
    var resumen = faltan
      ? faltan + ' de ' + lista.length + ' aún no ' + (faltan === 1 ? 'tiene' : 'tienen') + ' actividad en el checklist'
      : '✔ Las ' + lista.length + ' ya están en el checklist';
    var todas = faltan && edit ? '<button type="button" class="btn-secondary" data-act="chk-sugerir">➕ Agregar ' + (faltan === 1 ? 'la pendiente' : 'las ' + faltan + ' pendientes') + '</button>' : '';
    var nota = e.estado === 'radicada' ? '<div class="ef-help">Al poner la solicitud en revisión (o aprobarla) estas actividades pasan solas al checklist.</div>' : '';
    return titulo + '<div class="ev-ped-res"><span>' + esc(resumen) + '</span>' + todas + '</div><ul class="ev-ped-lista">' + filas + '</ul>' + nota;
  }

  function renderChecklist() {
    var e = editId ? eventoById[editId] : null, edit = chkEditable(e);
    $('e-chk-nuevo').style.display = e ? 'none' : '';
    $('e-chk-box').style.display = e ? '' : 'none';
    if (!e) return;
    // Claves que el solicitante sigue pidiendo (para marcar las actividades sugeridas que ya no figuran en la solicitud).
    claveVigente = {}; sugerenciasChk(e).forEach(function (s) { claveVigente[s.clave] = true; });
    $('e-chk-pedido').innerHTML = pedidoChkHtml(e, edit);
    resumenChk();
    $('e-chk-lista').innerHTML = checklist.length ? checklist.map(function (a) { return filaChk(a, edit); }).join('')
      : '<div class="mk-sin">Aún no hay actividades. Agrégalas arriba o usa «Sugerir desde lo solicitado».</div>';
    $('e-chk-nueva').disabled = $('e-chk-agregar').disabled = $('e-chk-sugerir').disabled = !edit;
    $('e-chk-aviso').textContent = edit ? '' : (e.estado === 'radicada'
      ? 'Pasa el evento a «En revisión» para armar el checklist de actividades (lo que pidió el solicitante pasa solo).'
      : 'El evento está «' + (ESTADO_T[e.estado] || e.estado) + '»: el checklist queda de solo lectura.');
  }

  async function agregarActividad() {
    var e = editId ? eventoById[editId] : null;
    if (!chkEditable(e) || chkOcupado) return;
    var txt = $('e-chk-nueva').value.trim().replace(/\s+/g, ' ');
    if (txt.length < 3) { showToast('Describe la actividad (mínimo 3 caracteres)', '#e74c3c'); $('e-chk-nueva').focus(); return; }
    chkOcupado = true;
    var res = await _sb.from('mercadeo_evento_checklist').insert({ evento_id: e.id, descripcion: txt }).select('*').single();
    chkOcupado = false;
    if (res.error) { fail('agregar la actividad', res.error); return; }
    if (editId !== e.id) return;
    checklist.push(res.data);
    $('e-chk-nueva').value = '';
    renderChecklist();
    $('e-chk-nueva').focus();
  }

  // Lo que el solicitante pidió, una entrada por cada canal, material y logística marcados (y sus «Otros»). Es la fuente de las actividades
  // «sugeridas» y del panel «Lo que pidió el solicitante». Si el texto no cabe en la actividad (300), el completo viaja en `nota` para no perderlo.
  function sugerenciasChk(e) {
    var out = [];
    var add = function (clave, prefijo, texto) {
      var completo = prefijo + texto;
      var s = { clave: clave, texto: completo.length > 300 ? completo.slice(0, 299) + '…' : completo };
      if (completo.length > 300) s.nota = completo.slice(0, 1000);
      out.push(s);
    };
    (e.canales || []).forEach(function (k) { add('canal:' + k, 'Canal de promoción: ', etiquetaDe(CANALES, k)); });
    if (e.canales_otro) add('canal_otro', 'Canal de promoción (otro): ', e.canales_otro);
    (e.materiales || []).forEach(function (k) { add('material:' + k, 'Material: ', etiquetaDe(MATERIALES, k)); });
    if (e.materiales_otro) add('material_otro', 'Material (otro): ', e.materiales_otro);
    (e.logistica || []).forEach(function (k) { add('logistica:' + k, 'Logística: ', etiquetaDe(LOGISTICA, k)); });
    if (e.logistica_otro) add('logistica_otro', 'Logística (otra): ', e.logistica_otro);
    return out;
  }

  // Claves de lo pedido que ya tienen su actividad en el checklist (hecha o no).
  function clavesEnChecklist() {
    var m = {}; checklist.forEach(function (a) { if (a.origen_clave) m[a.origen_clave] = a; });
    return m;
  }

  function filasSugeridas(eventoId, lista) {
    return lista.map(function (s) {
      var f = { evento_id: eventoId, descripcion: s.texto, origen_clave: s.clave };
      if (s.nota) f.notas = s.nota;
      return f;
    });
  }

  // Agrega al checklist las actividades pedidas por el solicitante que aún no están (todas, o solo la de `soloClave`).
  async function sugerirActividades(soloClave) {
    var e = editId ? eventoById[editId] : null;
    if (!chkEditable(e) || chkOcupado) return;
    var todas = sugerenciasChk(e);
    if (!todas.length) { showToast('El solicitante no marcó canales, materiales ni logística'); return; }
    var existentes = clavesEnChecklist();
    var nuevas = todas.filter(function (s) { return !existentes[s.clave] && (!soloClave || s.clave === soloClave); });
    if (!nuevas.length) { showToast('Ya están todas las actividades sugeridas'); return; }
    chkOcupado = true;
    var res = await _sb.from('mercadeo_evento_checklist').insert(filasSugeridas(e.id, nuevas)).select('*');
    chkOcupado = false;
    if (res.error) { fail('crear las actividades sugeridas', res.error); return; }
    if (editId !== e.id) return;
    checklist = checklist.concat(res.data).sort(function (a, b) { return a.id - b.id; });
    renderChecklist();
    showToast('✅ Se agregaron ' + res.data.length + ' actividad' + (res.data.length === 1 ? '' : 'es') + ' sugerida' + (res.data.length === 1 ? '' : 's'));
  }

  // Al empezar a gestionar la solicitud (radicada → En revisión / Aprobada) lo que pidió el solicitante pasa solo al checklist, para que
  // no dependa de acordarse de «Sugerir desde lo solicitado» ni se quede fuera cuando Mercadeo agregue sus propias actividades.
  // Corre DESPUÉS de cambiar el estado (la BD solo deja escribir el checklist En revisión … Realizada). Si falla, el estado ya quedó y solo se avisa.
  async function sembrarPedidoEnChecklist(eventoId, datos) {
    var lista = sugerenciasChk(datos);
    if (!lista.length) return;
    var aviso = function (error) { showToast('El evento cambió de estado, pero no se pudo pasar lo pedido al checklist (' + errMsg(error) + '). Usa «Sugerir desde lo solicitado» en el paso 6.', '#e67e22'); };
    // El índice único de origen_clave es parcial (no sirve para upsert): se leen las que ya hay y se insertan solo las que faltan.
    var ya = await _sb.from('mercadeo_evento_checklist').select('origen_clave').eq('evento_id', eventoId).not('origen_clave', 'is', null);
    if (ya.error) { aviso(ya.error); return; }
    var tiene = {}; (ya.data || []).forEach(function (x) { tiene[x.origen_clave] = true; });
    var faltan = lista.filter(function (s) { return !tiene[s.clave]; });
    if (!faltan.length) return;
    var res = await _sb.from('mercadeo_evento_checklist').insert(filasSugeridas(eventoId, faltan));
    if (res.error) aviso(res.error);
  }

  async function guardarActividad(id, campo, el) {
    var a = checklist.filter(function (x) { return x.id === id; })[0];
    if (!a) return;
    if (chkOcupado) { renderChecklist(); showToast('Se está guardando otro cambio; vuelve a intentarlo'); return; }
    var val;
    if (campo === 'hecha') val = el.checked;
    else if (campo === 'descripcion') {
      val = el.value.trim().replace(/\s+/g, ' ');
      if (val.length < 3) { showToast('La actividad necesita al menos 3 caracteres', '#e74c3c'); el.value = a.descripcion; return; }
    } else if (campo === 'responsable_id' || campo === 'fecha_limite') val = el.value || null;
    else val = el.value.trim();   // notas
    if (val === (a[campo] === undefined ? null : a[campo]) || (campo === 'notas' && val === (a.notas || ''))) return;
    var upd = {}; upd[campo] = val;
    chkOcupado = true;
    var res = await _sb.from('mercadeo_evento_checklist').update(upd).eq('id', id).select('*').maybeSingle();
    chkOcupado = false;
    if (res.error || !res.data) {
      if (res.error) fail('guardar la actividad', res.error); else showToast('No se guardó: no tienes permiso o la actividad ya no existe', '#e74c3c');
      renderChecklist();
      return;
    }
    checklist = checklist.map(function (x) { return x.id === id ? res.data : x; });
    // «Hecha» cambia el aspecto de la fila y el avance; lo demás se guarda sin redibujar (para no quitarle el foco a quien sigue escribiendo).
    if (campo === 'hecha') renderChecklist(); else resumenChk();
  }

  async function eliminarActividad(id) {
    var a = checklist.filter(function (x) { return x.id === id; })[0];
    if (!a || chkOcupado) return;
    if (chkSubiendo[id]) { showToast('Espera a que termine de subirse el archivo de esa actividad', '#e74c3c'); return; }
    var nAdj = (chkAdj[id] || []).length;
    if (!confirm('¿Eliminar la actividad «' + a.descripcion + '»?' + (nAdj ? ' Se eliminarán también sus ' + nAdj + ' archivo' + (nAdj === 1 ? '' : 's') + ' adjunto' + (nAdj === 1 ? '' : 's') + '.' : ''))) return;
    chkOcupado = true;
    // Los archivos del Storage no se van con la fila (la BD solo borra el registro en cascada): se anotan las rutas ANTES, releídas de la BD
    // por si otra persona subió algo que esta pantalla no tiene.
    var ra = await _sb.from('mercadeo_evento_checklist_adjuntos').select('storage_path').eq('actividad_id', id);
    var rutas = ra.error || !ra.data ? (chkAdj[id] || []).map(function (x) { return x.storage_path; }) : ra.data.map(function (x) { return x.storage_path; });
    var res = await _sb.from('mercadeo_evento_checklist').delete().eq('id', id).select('id');
    chkOcupado = false;
    if (res.error || !res.data || !res.data.length) {
      if (res.error) fail('eliminar la actividad', res.error); else showToast('No se eliminó: no tienes permiso o ya no existe', '#e74c3c');
      return;
    }
    if (rutas.length) await _sb.storage.from('mercadeo-adjuntos').remove(rutas);
    delete chkAdj[id];
    checklist = checklist.filter(function (x) { return x.id !== id; });
    renderChecklist();
  }

  async function subirAdjuntosActividad(actId, files, input) {
    var lista = [].slice.call(files);   // copia: al vaciar el input la FileList se vacía también
    input.value = '';                   // así se puede volver a elegir el mismo archivo
    var e = editId ? eventoById[editId] : null;
    var a = checklist.filter(function (x) { return x.id === actId; })[0];
    if (!a || !chkEditable(e) || !lista.length) return;
    var errores = [];
    var cupo = CHK_MAX_ADJ - (chkAdj[actId] || []).length - (chkSubiendo[actId] || 0);
    if (lista.length > cupo) {
      errores.push((lista.length - Math.max(cupo, 0)) + ' archivo(s) de más (máximo ' + CHK_MAX_ADJ + ' por actividad)');
      lista = lista.slice(0, Math.max(cupo, 0));
    }
    if (!lista.length) { showToast('No se pudo subir: ' + errores.join(', '), '#e74c3c'); return; }
    var eventoId = e.id, ok = 0;
    chkSubiendo[actId] = (chkSubiendo[actId] || 0) + lista.length;
    pintarAdjActividad(actId);
    for (var i = 0; i < lista.length; i++) {
      var f = lista[i];
      try {
        if (f.size > MAX_ARCHIVO) { errores.push(f.name + ' (supera 25 MB)'); continue; }
        var path = 'evento_' + eventoId + '/actividad_' + actId + '/' + Date.now() + '-' + i + '-' + nombreSeguro(f.name);
        var up = await _sb.storage.from('mercadeo-adjuntos').upload(path, f, { cacheControl: '3600', upsert: false });
        if (up.error) { errores.push(f.name + ' (' + errMsg(up.error) + ')'); continue; }
        var ins = await _sb.from('mercadeo_evento_checklist_adjuntos')
          .insert({ actividad_id: actId, storage_path: path, nombre_original: f.name, tipo_mime: f.type || null, tamano_bytes: f.size }).select('*').single();
        if (ins.error) { await _sb.storage.from('mercadeo-adjuntos').remove([path]); errores.push(f.name + ' (' + errMsg(ins.error) + ')'); continue; }
        ok++;
        if (editId === eventoId) {
          var arr = chkAdj[actId] = chkAdj[actId] || [];
          if (!arr.some(function (x) { return x.id === ins.data.id; })) arr.push(ins.data);
        }
      } finally {
        chkSubiendo[actId] = Math.max(0, (chkSubiendo[actId] || 0) - 1);
        if (editId === eventoId) pintarAdjActividad(actId);
      }
    }
    if (errores.length) showToast((ok ? 'Se adjuntaron ' + ok + '. ' : '') + 'No se pudo subir: ' + errores.join(', '), '#e74c3c');
    else if (ok) showToast('✅ ' + ok + ' archivo' + (ok === 1 ? '' : 's') + ' adjuntado' + (ok === 1 ? '' : 's') + ' a la actividad');
  }

  async function eliminarAdjuntoActividad(id) {
    var actId = null, adj = null;
    Object.keys(chkAdj).forEach(function (k) { (chkAdj[k] || []).forEach(function (x) { if (x.id === id) { adj = x; actId = Number(k); } }); });
    if (!adj || !confirm('¿Eliminar el archivo «' + adj.nombre_original + '» de esta actividad?')) return;
    var res = await _sb.from('mercadeo_evento_checklist_adjuntos').delete().eq('id', id).select('id');
    if (res.error) { fail('eliminar el archivo', res.error); return; }
    if (!res.data || !res.data.length) { showToast('No se eliminó el archivo: no tienes permiso o ya no existe', '#e74c3c'); return; }
    await _sb.storage.from('mercadeo-adjuntos').remove([adj.storage_path]);
    chkAdj[actId] = (chkAdj[actId] || []).filter(function (x) { return x.id !== id; });
    pintarAdjActividad(actId);
  }

  // PDF con todas las especificaciones de la solicitud (lo ya guardado), su estado y el checklist (js/panel/eventos-pdf.js, compartido con el Tablero).
  function verPdf(id) {
    var e = id ? eventoById[id] : null;
    if (!e) return;
    EVENTO_PDF.ver({ sb: _sb, id: id, evento: e, equipo: equipo, perfil: AUTH.getProfile() })
      .then(function (r) { if (r && r.equipo && r.equipo.length) equipo = r.equipo; })
      .catch(function (err) { fail('generar el PDF', err); });
  }

  // Impacto en ventas (js/panel/eventos-impacto.js): cruza el evento con Pedidos. Un evento rechazado o cancelado no se hizo.
  function mideImpacto(e) { return !!e && e.estado !== 'rechazada' && e.estado !== 'cancelada'; }
  function verImpacto(id) {
    var e = id ? eventoById[id] : null;
    if (!e) return;
    EVENTO_IMPACTO.abrir({ sb: _sb, evento: e });
  }

  // Registro de asistentes (js/panel/eventos-asistentes.js, migración 0042): la planilla de asistencia digitada. Se muestra desde que el evento está
  // Aprobada; el número del botón y el texto del bloque «Base de datos de asistentes» se reajustan con cada cambio que haga el modal.
  function pintarBdAsis(e) {
    var n = e ? asisConteo[e.id] || 0 : 0;
    $('e-bd-asis').textContent = 'Planilla de asistencia: ' + (n ? n + (n === 1 ? ' asistente registrado' : ' asistentes registrados') : 'aún no hay asistentes registrados') + ' (botón «👥 Asistentes»).';
  }
  function verAsistentes(id) {
    var e = id ? eventoById[id] : null;
    if (!e || !EVENTO_ASISTENTES.disponible(e)) return;
    EVENTO_ASISTENTES.abrir({
      sb: _sb, evento: e,
      onCambio: function (eventoId, total) {
        if (total) asisConteo[eventoId] = total; else delete asisConteo[eventoId];
        render();
        if (editId === eventoId && eventoById[eventoId]) pintarBdAsis(eventoById[eventoId]);
        if (total) refrescarBd(eventoId);
      },
    });
  }
  // Con el evento Realizado y sin fecha de base de datos, registrar un asistente la llena sola en la BD (migración 0049: el día del primer
  // asistente registrado desde el día del evento). Se relee solo ese dato para quitar el aviso de la lista y ponerlo en el formulario abierto.
  async function refrescarBd(eventoId) {
    var ev = eventoById[eventoId];
    if (!ev || !bdPendiente(ev)) return;
    var r = await _sb.from('mercadeo_eventos').select('bd_asistentes_fecha,bd_no_aplica').eq('id', eventoId).maybeSingle();
    if (r.error || !r.data || eventoById[eventoId] !== ev) return;   // si falla, Realtime o la próxima carga lo traen
    ev.bd_asistentes_fecha = r.data.bd_asistentes_fecha;
    ev.bd_no_aplica = r.data.bd_no_aplica;
    render();
    sincronizarBd(ev);
  }
  // El formulario abierto se llenó con la fila de cuando se abrió: si la fecha de la base de datos cambió en la BD (la llenó el registro de
  // asistentes u otra persona) y quien edita no tocó esos campos, se actualizan el formulario y `orig` (así «Guardar» no la manda de vuelta).
  // Si los tocó, se respeta lo suyo: al guardar se envía su valor.
  function sincronizarBd(e) {
    if (!orig || !e || orig.id !== e.id || !MODAL.isOpen('evento-overlay')) return;
    if ((orig.bd_asistentes_fecha || null) === (e.bd_asistentes_fecha || null) && !!orig.bd_no_aplica === !!e.bd_no_aplica) return;
    var tocado = ($('e-bd-fecha').value || null) !== (orig.bd_asistentes_fecha || null) || $('e-bd-na').checked !== !!orig.bd_no_aplica;
    if (tocado) return;
    orig.bd_asistentes_fecha = e.bd_asistentes_fecha || null;
    orig.bd_no_aplica = !!e.bd_no_aplica;
    $('e-bd-fecha').value = e.bd_asistentes_fecha || '';
    $('e-bd-na').checked = !!e.bd_no_aplica;
    $('e-bd-fecha').disabled = esFinal(e) || !!e.bd_no_aplica;
  }

  function listaTxt(arr) { return (arr && arr.length) ? arr.map(esc).join(', ') : '—'; }
  function valorCampo(k, v) {
    if (v === null || v === undefined || v === '') return '—';
    if (k === 'modalidad') return esc(MODALIDAD[v] || v);
    if (k === 'empresa') return esc(etiquetaEmpresa(v));
    if (k.indexOf('fecha') === 0 || k === 'bd_asistentes_fecha') return esc(fmtDateOnly(v));
    if (k === 'hora_inicio' || k === 'hora_fin') return esc(hhmm(v));
    if (k === 'presupuesto_estimado' || k === 'total_solicitado') return esc(fmtMoney(v));
    if (k === 'bd_no_aplica') return v ? 'sí' : 'no';
    return esc(v);
  }
  function evTexto(ev) {
    var d = ev.detalle || {};
    switch (ev.tipo_evento) {
      case 'creacion':
        if (d.origen === 'panel_pedidos') {
          return 'Solicitud recibida desde Pedidos' + (d.numero_origen ? ' (<strong>SE-' + esc(d.numero_origen) + '</strong>)' : '') +
            (d.enviado_por ? ' · enviada por <strong>' + esc(d.enviado_por) + '</strong>' : '') +
            (d.aprobada_origen_por ? ' · aprobada en Pedidos por <strong>' + esc(d.aprobada_origen_por) + '</strong>' : '') +
            (d.extemporanea ? ' · ⚠ con ' + esc(d.dias_anticipacion) + ' días de anticipación' : '');
        }
        return 'Registró la solicitud' + (d.extemporanea ? ' · ⚠ con ' + esc(d.dias_anticipacion) + ' días de anticipación' : '');
      case 'cambio_estado': return 'Cambió el estado: <strong>' + esc(ESTADO_T[d.de] || d.de) + '</strong> → <strong>' + esc(ESTADO_T[d.a] || d.a) + '</strong>' +
        (d.motivo ? ' · <strong>Motivo:</strong> ' + esc(d.motivo) : '');
      case 'cambio_datos':
        return 'Modificó: ' + Object.keys(d).map(function (k) {
          var v = d[k], nombre = CAMPO_T[k] || k;
          if (v && typeof v === 'object' && 'de' in v) return nombre + ' (' + valorCampo(k, v.de) + ' → ' + valorCampo(k, v.a) + ')';
          return nombre;
        }).join('; ');
      case 'comentario': return '💬 ' + esc(d.texto);
      case 'respuesta_solicitante': return '📣 Respuesta al solicitante: ' + esc(d.texto);
      case 'observacion_solicitante':
        return '💬 <strong>Observación ' + (d.como === 'aprobador' ? 'del aprobador' : 'del solicitante') + ':</strong> <span style="white-space:pre-wrap">' + esc(d.texto) + '</span>';
      case 'actividad': return '☑️ Actividad ' + ({ agregada: 'agregada', completada: 'completada ✔', reabierta: 'reabierta', eliminada: 'eliminada' }[d.accion] || esc(d.accion)) + ': ' + esc(d.texto);
      case 'asistente': return '👥 Asistente eliminado de la planilla: <strong>' + esc(d.nombre) + '</strong>';
      case 'foto': return '📷 Eliminó una fotografía del evento: <strong>' + esc(d.nombre) + '</strong>' + (d.subida_por ? ' (la había subido ' + esc(d.subida_por) + ')' : '');
      case 'adjunto_agregado': return 'Adjuntó el archivo <strong>' + esc(d.nombre) + '</strong>' + (d.actividad ? ' a la actividad «' + esc(d.actividad) + '»' : '');
      case 'adjunto_eliminado': return 'Eliminó el adjunto <strong>' + esc(d.nombre) + '</strong>' + (d.actividad ? ' de la actividad «' + esc(d.actividad) + '»' : '');
      case 'tarea_creada': return '🗂️ Se creó la tarea <a href="mercadeo.html?tarea=' + encodeURIComponent(d.tarea_id) + '"><strong>#' + esc(d.tarea_id) + '</strong></a> en el Tablero';
      default: return esc(ev.tipo_evento);
    }
  }
  function evHtml(ev) {
    return '<div class="bitacora-item"><div>' + evTexto(ev) + '</div><div class="meta">' + esc(ev.usuario_nombre || 'Sistema') + ' · ' + esc(fmtDateTime(ev.creado_en)) + '</div></div>';
  }

  async function comentar() {
    var txt = $('e-coment-txt').value.trim();
    if (!txt) { showToast('Escribe el comentario', '#e74c3c'); return; }
    var res = await _sb.from('mercadeo_evento_bitacora').insert({ evento_id: editId, tipo_evento: 'comentario', detalle: { texto: txt } });
    if (res.error) { fail('comentar', res.error); return; }
    $('e-coment-txt').value = '';
    cargarDetalle(editId);
  }

  // Mensaje de Mercadeo que el solicitante ve en «Mis solicitudes» de panel-pedidos.
  async function responder() {
    var txt = $('e-resp-txt').value.trim();
    if (!txt) { showToast('Escribe la respuesta', '#e74c3c'); return; }
    var res = await _sb.from('mercadeo_evento_bitacora').insert({ evento_id: editId, tipo_evento: 'respuesta_solicitante', detalle: { texto: txt } });
    if (res.error) { fail('responder al solicitante', res.error); return; }
    $('e-resp-txt').value = '';
    showToast('✅ Respuesta enviada al solicitante');
    cargarDetalle(editId);
    avisarSolicitante(editId, 'respuesta', 'panel_pedidos');
  }

  async function abrirAdjunto(path) {
    var res = await _sb.storage.from('mercadeo-adjuntos').createSignedUrl(path, 3600);
    if (res.error || !res.data) { fail('abrir el archivo', res.error || { message: 'sin URL' }); return; }
    window.open(res.data.signedUrl, '_blank', 'noopener');
  }

  async function eliminarAdjunto(id, path) {
    if (!confirm('¿Eliminar este adjunto?')) return;
    var res = await _sb.from('mercadeo_evento_adjuntos').delete().eq('id', Number(id)).select('id');
    if (res.error) { fail('eliminar el adjunto', res.error); return; }
    if (!res.data || !res.data.length) { showToast('No se eliminó el adjunto', '#e74c3c'); return; }
    await _sb.storage.from('mercadeo-adjuntos').remove([path]);
    cargarDetalle(editId);
  }

  // ══════════════ Eventos de la página ══════════════
  var ACCIONES = {
    'reintentar': function () { $('estado-carga').textContent = 'Cargando…'; cargar(true); },
    'limpiar': function () {
      ['f-empresa', 'f-origen', 'f-desde', 'f-hasta', 'f-buscar'].forEach(function (k) { $(k).value = ''; });
      $('f-estado').value = 'abiertos'; $('f-ext').checked = false; render();
    },
    'evento-nuevo': function () { abrirEvento(null); },
    'paso-ir': function (id) { mostrarPaso(Number(id), true); },
    'paso-ant': function () { mostrarPaso(paso - 1, true); },
    'paso-sig': function () { mostrarPaso(paso + 1, true); },
    'evento-abrir': function (id) { abrirEvento(Number(id)); },
    'evento-pdf': function (id) { verPdf(Number(id) || editId); },   // desde la fila (con id) o desde el pie del modal (evento abierto)
    'evento-impacto': function (id) { verImpacto(Number(id) || editId); },
    'impacto-cerrar': function () { EVENTO_IMPACTO.cerrar(); },
    'evento-asistentes': function (id) { verAsistentes(Number(id) || editId); },
    'chk-agregar': function () { agregarActividad(); },
    'chk-sugerir': function () { sugerirActividades(); },
    'chk-pedido-agregar': function (clave) { sugerirActividades(clave); },
    'chk-eliminar': function (id) { eliminarActividad(Number(id)); },
    'chk-adj-abrir': function (id, el) { abrirAdjunto(el.getAttribute('data-path')); },
    'chk-adj-eliminar': function (id) { eliminarAdjuntoActividad(Number(id)); },
    'evento-guardar': guardarEvento,
    'evento-eliminar': eliminarEvento,
    'cerrar-modal': function () { MODAL.close('evento-overlay'); },
    'motivo-rechazar': function () { abrirMotivo('rechazar'); },
    'motivo-cancelar': function () { abrirMotivo('cancelar'); },
    'motivo-confirmar': confirmarMotivo,
    'motivo-cerrar': function () { MODAL.close('motivo-overlay'); },
    'gasto-agregar': function () {
      $('e-desglose').insertAdjacentHTML('beforeend', filaGastoHtml('', ''));
      var filas = $('e-desglose').querySelectorAll('.ev-g-con');
      if (filas.length) filas[filas.length - 1].focus();
    },
    'gasto-quitar': function (id, el) { var f = el.closest('.ev-gasto'); if (f) f.remove(); actualizarPresupuesto(); },
    'producto-agregar': agregarProducto,
    'producto-quitar': function (id) { productos.splice(Number(id), 1); pintarProductos(); },
    'comentar': comentar,
    'responder': responder,
    'adj-abrir': function (id, el) { abrirAdjunto(el.getAttribute('data-path')); },
    'adj-eliminar': function (id, el) { eliminarAdjunto(id, el.getAttribute('data-path')); },
  };
  ['en_revision', 'aprobada', 'en_preparacion', 'realizada'].forEach(function (est) {
    ACCIONES['est-' + est] = function () { cambiarEstado(est); };
  });
  // Cerrar pasa antes por el diálogo de fotografías de soporte.
  ACCIONES['est-cerrada'] = abrirCierre;
  ACCIONES['cierre-confirmar'] = confirmarCierre;
  ACCIONES['cierre-volver'] = function () { MODAL.close('cierre-overlay'); };
  ACCIONES['foto-abrir'] = function (id, el) { EVENTO_FOTOS.verFoto(el.getAttribute('data-path')); };
  ACCIONES['foto-eliminar'] = function (id) { EVENTO_FOTOS.eliminar(Number(id)); };
  ACCIONES['fotos-reintentar'] = function () { EVENTO_FOTOS.recargar(); };

  document.addEventListener('click', function (e) {
    var el = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!el) return;
    // El botón «Abrir» de la fila ya está dentro de una fila clicable: no se procesa dos veces.
    if (el.tagName === 'TR' && e.target.closest('button')) return;
    var fn = ACCIONES[el.getAttribute('data-act')];
    if (fn) fn(el.getAttribute('data-id'), el, e);
  });

  // Filtros en vivo
  ['f-empresa', 'f-estado', 'f-origen', 'f-desde', 'f-hasta', 'f-ext'].forEach(function (id) { $(id).addEventListener('change', render); });
  $('f-buscar').addEventListener('input', render);

  // Formulario: reglas en vivo
  $('e-modalidad').addEventListener('change', actualizarModalidad);
  $('e-empresa').addEventListener('change', actualizarEmpresaOtra);
  // Listas con «Otro/a» y lugar (alineados con Solicitudes de Eventos de panel-pedidos)
  Object.keys(LISTAS).forEach(function (k) {
    listaLlenar(LISTAS[k]);
    $(LISTAS[k].sel).addEventListener('change', function () { listaActualizar(LISTAS[k]); });
  });
  setupGeoAutocomplete($('e-depto'), $('e-municipio'));
  $('e-municipio').addEventListener('change', canonizarGeo);
  $('e-depto').addEventListener('change', canonizarGeo);
  ['e-fecha', 'e-radicacion'].forEach(function (id) { $(id).addEventListener('change', actualizarAnticipacion); });
  ['e-presupuesto', 'e-solicitado'].forEach(function (id) { $(id).addEventListener('input', actualizarPresupuesto); });
  $('e-desglose').addEventListener('input', actualizarPresupuesto);
  $('e-productos-in').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); agregarProducto(); } });
  // Checklist: cada campo se guarda al cambiarlo; Enter en el cuadro de «nueva actividad» la agrega.
  $('e-chk-lista').addEventListener('change', function (ev) {
    var el = ev.target, campo = el.getAttribute('data-f'), item = el.closest ? el.closest('.ev-chk-item') : null;
    if (!item) return;
    if (el.type === 'file') { subirAdjuntosActividad(Number(item.getAttribute('data-chk')), el.files, el); return; }
    if (campo) guardarActividad(Number(item.getAttribute('data-chk')), campo, el);
  });
  $('e-chk-nueva').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); agregarActividad(); } });
  $('e-bd-na').addEventListener('change', function () { $('e-bd-fecha').disabled = this.checked; if (this.checked) $('e-bd-fecha').value = ''; });
  $('e-files').addEventListener('change', async function () {
    if (!editId || !this.files.length) return;
    await subirArchivos(editId, this.files);
    this.value = '';
    cargarDetalle(editId);
  });
  EVENTO_FOTOS.montar($('e-fotos'));
  EVENTO_FOTOS.montar($('cierre-fotos'));
  MODAL.onClose = function (id) { if (id === 'evento-overlay') { editId = null; orig = null; EVENTO_FOTOS.soltar(); } };

  // Actualización en vivo entre las personas del equipo
  try {
    _sb.channel('mercadeo-eventos').on('postgres_changes', { event: '*', schema: 'public', table: 'mercadeo_eventos' }, programarRecarga).subscribe();
  } catch (e) { /* sin Realtime: queda la recarga al volver a la pestaña */ }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) programarRecarga(); });

  await cargar(true);

  // Enlace directo desde la campanita: ?evento=<id> abre ese evento.
  var eventoParam = Number(new URLSearchParams(location.search).get('evento'));
  if (eventoParam && eventoById[eventoParam]) {
    if (FINALES.indexOf(eventoById[eventoParam].estado) >= 0) { $('f-estado').value = ''; render(); }
    abrirEvento(eventoParam);
  }
})();
