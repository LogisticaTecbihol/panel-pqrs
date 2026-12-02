// ══════════════════════════════════════════════════════════════
// Mercadeo — Parrillas de contenido (migración 0052)
// ══════════════════════════════════════════════════════════════
// Reemplaza el Excel «PARRILLA <MES> <EMPRESA>.xlsx»: una parrilla por empresa y mes con su encabezado (marca, estrategia, sección
// permanente, audiencia, productos clave, redes y pilares), el tema de cada semana y las piezas (fecha, canal, redes, producto / tema,
// pilar, formato, público, objetivo, copy, estado, responsable, link y archivos).
// Estados de la parrilla: Borrador → En revisión → Aprobada → Cerrada (con retrocesos). Estados de la pieza: Idea → En diseño →
// Por aprobar → Lista → Programada → Publicada (+ Descartada). Las reglas (mes, pilares, copy obligatorio, quién aprobó/cerró/publicó,
// parrilla cerrada = congelada) las aplica la BD; aquí se repiten solo para avisar antes de enviar.
// Catálogos, semanas, importar/exportar Excel y PDF: js/panel/parrillas-lib.js.
(async function () {
  await AUTH.authReady;
  if (!AUTH.getProfile() || !AUTH.hasModule('mercadeo')) return;

  var P = PARRILLAS, CAT = P.CAT;
  var puede = AUTH.canManageMercadeo(), esAdmin = AUTH.isAdmin(), perfil = AUTH.getProfile();
  var hoy = today();
  var MAX_ARCHIVO = 25 * 1024 * 1024, MAX_ADJ = 20;
  var FORMATOS_BASE = ['Carrusel (3 slides)', 'Video reel', 'Imagen única', 'Infografía', 'Historia con encuesta', 'Historia con cuestionario',
    'Historia informativa', 'Historia con caja de preguntas', 'Historia con botón de contacto', 'Transmisión en vivo'];

  // ── Estado ──
  var parrillas = [], resumen = {}, piezasTodas = [];
  var equipo = [], nombres = {};
  var actual = null, piezas = [], semanas = {}, adjuntos = {};   // parrilla abierta
  var vista = 'semanas';
  var piezaId = null, piezaOrig = null, guardando = false;
  var encModo = null, encPilares = [];
  var semanaLunes = null;
  var importado = null, importArchivo = '';
  var recargaTimer = null;

  function $(id) { return document.getElementById(id); }
  function esc(v) { return escHtml(v === null || v === undefined ? '' : String(v)); }
  function fail(accion, error) { showToast('Error al ' + accion + ': ' + errMsg(error), '#e74c3c'); }
  function badge(txt, color) { return '<span class="mk-badge" style="background:' + esc(color) + '">' + esc(txt) + '</span>'; }
  function optsHtml(pares, sel) {
    return pares.map(function (p) { return '<option value="' + esc(p[0]) + '"' + (String(p[0]) === String(sel) ? ' selected' : '') + '>' + esc(p[1]) + '</option>'; }).join('');
  }
  function chipEmpresa(s) { return '<span class="sigla-badge sigla-' + esc(s) + '">' + esc(etiquetaEmpresa(s)) + '</span>'; }
  function hhmm(t) { return t ? String(t).slice(0, 5) : ''; }
  function trunc(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
  function estadoBadge(e) { return badge(P.etiqueta(CAT.ESTADOS, e), CAT.ESTADO_COLOR[e] || '#718096'); }
  function estadoParBadge(e) { return badge(CAT.ESTADO_P[e] || e, CAT.ESTADO_P_COLOR[e] || '#718096'); }
  function canalChip(c) { return '<span class="pr-canal" style="--c:' + esc(CAT.CANAL_COLOR[c] || '#4a5568') + '">' + esc(P.etiqueta(CAT.CANALES, c)) + '</span>'; }
  function redesTxt(arr) {
    return (arr || []).map(function (r) { var x = CAT.REDES.filter(function (y) { return y[0] === r; })[0]; return '<span title="' + esc(x ? x[1] : r) + '">' + esc(x ? x[2] : r) + '</span>'; }).join(' · ');
  }
  function nombreDe(id) { return id ? (nombres[id] || 'Usuario fuera del equipo') : ''; }
  function atrasada(z) { return z.fecha < hoy && CAT.CERRADAS.indexOf(z.estado) < 0; }
  function editable() { return puede && !!actual && actual.estado !== 'cerrada'; }
  function sumarDias(f, n) { var d = P.fecha(f); d.setDate(d.getDate() + n); return P.iso(d); }
  function ordenPiezas(a, b) {
    return a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : (hhmm(a.hora) || '99') < (hhmm(b.hora) || '99') ? -1 : (hhmm(a.hora) || '99') > (hhmm(b.hora) || '99') ? 1 : a.id - b.id;
  }
  function mesInput(mes) { return mes ? mes.slice(0, 7) : ''; }

  // ══════════════ Lista de parrillas ══════════════
  async function cargarLista(primera) {
    try {
      var rs = await Promise.all([
        fetchAll('mercadeo_parrillas', '*', 'id'),
        fetchAll('mercadeo_parrilla_piezas', 'id,parrilla_id,estado,fecha,formato,publico', 'id'),
        _sb.rpc('list_equipo_mercadeo'),
      ]);
      if (rs[0].error) throw rs[0].error;
      if (rs[1].error) throw rs[1].error;
      parrillas = rs[0].data;
      piezasTodas = rs[1].data;
      // El directorio es para mostrar nombres: si falla, la página sigue con «Usuario fuera del equipo».
      if (!rs[2].error && rs[2].data) {
        equipo = rs[2].data;
        nombres = {};
        equipo.forEach(function (u) { nombres[u.id] = u.nombre; });
      }
    } catch (err) {
      if (primera) {
        $('estado-carga').innerHTML = 'No se pudieron cargar las parrillas: ' + esc(errMsg(err)) +
          '<br><button class="btn-primary" style="margin-top:12px" data-act="reintentar">Reintentar</button>';
      } else {
        showToast('Error al actualizar: ' + errMsg(err), '#e74c3c');
      }
      return false;
    }
    resumir();
    sugerencias();
    if (primera) {
      $('estado-carga').style.display = 'none';
      rellenarFiltrosLista();
    }
    if (!actual) { $('vista-lista').style.display = ''; renderLista(); }
    return true;
  }

  function resumir() {
    resumen = {};
    parrillas.forEach(function (p) { resumen[p.id] = { total: 0, publicadas: 0, atrasadas: 0, porAprobar: 0, descartadas: 0 }; });
    piezasTodas.forEach(function (z) {
      var r = resumen[z.parrilla_id];
      if (!r) return;
      if (z.estado === 'descartada') { r.descartadas++; return; }
      r.total++;
      if (z.estado === 'publicada') r.publicadas++;
      else if (z.fecha < hoy) r.atrasadas++;
      if (z.estado === 'por_aprobar') r.porAprobar++;
    });
  }

  // Sugerencias de formato y público: lo más usado en todas las parrillas + una base.
  function sugerencias() {
    ['formato', 'publico'].forEach(function (campo) {
      var cuenta = {}, texto = {};
      piezasTodas.forEach(function (z) {
        var v = String(z[campo] || '').trim();
        if (!v) return;
        var k = P.sinTildes(v);
        cuenta[k] = (cuenta[k] || 0) + 1;
        if (!texto[k]) texto[k] = v;
      });
      var lista = Object.keys(cuenta).sort(function (a, b) { return cuenta[b] - cuenta[a]; }).slice(0, 40).map(function (k) { return texto[k]; });
      if (campo === 'formato') FORMATOS_BASE.forEach(function (f) { if (!lista.some(function (x) { return P.sinTildes(x) === P.sinTildes(f); })) lista.push(f); });
      $('z-dl-' + campo).innerHTML = lista.map(function (v) { return '<option value="' + esc(v) + '">'; }).join('');
    });
  }

  function rellenarFiltrosLista() {
    $('f-empresa').innerHTML = '<option value="">Todas</option>' + CAT.EMPRESAS.map(function (s) { return '<option value="' + s + '">' + esc(etiquetaEmpresa(s)) + '</option>'; }).join('');
    var anios = {};
    parrillas.forEach(function (p) { anios[p.mes.slice(0, 4)] = true; });
    anios[hoy.slice(0, 4)] = true;
    $('f-anio').innerHTML = '<option value="">Todos</option>' + Object.keys(anios).sort().reverse().map(function (a) { return '<option value="' + a + '">' + a + '</option>'; }).join('');
    $('f-estado').innerHTML = '<option value="">Todos</option>' + Object.keys(CAT.ESTADO_P).map(function (k) { return '<option value="' + k + '">' + esc(CAT.ESTADO_P[k]) + '</option>'; }).join('');
  }

  function avanceHtml(r) {
    if (!r.total) return '<span class="mk-sin">Sin piezas</span>';
    var pct = Math.round(r.publicadas * 100 / r.total);
    return '<div class="pr-avance" title="' + r.publicadas + ' de ' + r.total + ' piezas publicadas"><div class="pr-avance-bar"><i style="width:' + pct + '%"></i></div>' +
      '<span>' + r.publicadas + '/' + r.total + ' publicadas</span></div>';
  }

  function renderLista() {
    renderCobertura();
    var fe = $('f-empresa').value, fa = $('f-anio').value, fs = $('f-estado').value;
    var lista = parrillas.filter(function (p) {
      return (!fe || p.empresa === fe) && (!fa || p.mes.slice(0, 4) === fa) && (!fs || p.estado === fs);
    }).sort(function (a, b) {
      return a.mes < b.mes ? 1 : a.mes > b.mes ? -1 : CAT.EMPRESAS.indexOf(a.empresa) - CAT.EMPRESAS.indexOf(b.empresa);
    });
    $('pl-ct').textContent = '(' + lista.length + (lista.length !== parrillas.length ? ' de ' + parrillas.length : '') + ')';
    if (!lista.length) {
      $('pl-body').innerHTML = '<tr><td colspan="7" class="empty">' + (parrillas.length ? 'Ninguna parrilla coincide con los filtros.' :
        'Aún no hay parrillas. ' + (puede ? 'Crea la primera con «➕ Nueva parrilla» o trae la de Excel con «⬆ Importar desde Excel».' : '')) + '</td></tr>';
      return;
    }
    $('pl-body').innerHTML = lista.map(function (p) {
      var r = resumen[p.id] || { total: 0, publicadas: 0, atrasadas: 0, porAprobar: 0 };
      var estr = (p.seccion_permanente ? '<div><strong>' + esc(trunc(p.seccion_permanente, 90)) + '</strong></div>' : '') +
        (p.estrategia ? '<div class="ef-help">' + esc(trunc(p.estrategia, 140)) + '</div>' : '') +
        (!p.seccion_permanente && !p.estrategia ? '<span class="mk-sin">Sin estrategia</span>' : '');
      return '<tr class="mk-click" tabindex="0" data-act="parrilla-abrir" data-id="' + p.id + '">' +
        '<td><strong>' + esc(P.mesTxt(p.mes)) + '</strong></td>' +
        '<td>' + chipEmpresa(p.empresa) + '</td>' +
        '<td>' + estr + '</td>' +
        '<td><strong>' + r.total + '</strong>' +
          (r.porAprobar ? ' <span class="kb-chip warn" title="Piezas esperando aprobación">' + r.porAprobar + ' por aprobar</span>' : '') +
          (r.atrasadas && p.estado !== 'cerrada' ? ' <span class="kb-chip urg" title="Piezas con fecha pasada que no se han publicado">⚠ ' + r.atrasadas + (r.atrasadas === 1 ? ' atrasada' : ' atrasadas') + '</span>' : '') + '</td>' +
        '<td>' + avanceHtml(r) + '</td>' +
        '<td>' + estadoParBadge(p.estado) + '</td>' +
        '<td><div class="mk-actions">' +
          (puede ? '<button class="btn-ver pr-btn-sec" data-act="parrilla-duplicar" data-id="' + p.id + '" title="Nueva parrilla con este mismo encabezado (estrategia, pilares, redes…)">⧉ Duplicar</button>' : '') +
          '<button class="btn-ver" data-act="parrilla-abrir" data-id="' + p.id + '">Abrir</button></div></td>' +
        '</tr>';
    }).join('');
  }

  // Mes actual y siguiente: qué empresas ya tienen su parrilla.
  function renderCobertura() {
    var meses = [hoy.slice(0, 7) + '-01'];
    meses.push(P.mesSiguiente(meses[0]));
    var empresas = CAT.EMPRESAS.filter(function (s, i) { return i < 5 || parrillas.some(function (p) { return p.empresa === s; }); });
    $('pl-cobertura').innerHTML = '<div class="card-head"><h3>¿Qué empresas ya tienen su parrilla?</h3></div><div class="pr-cob">' + meses.map(function (mes, i) {
      return '<div class="pr-cob-fila"><span class="pr-cob-mes">' + (i ? 'Próximo mes' : 'Este mes') + ' · <strong>' + esc(P.mesTxt(mes)) + '</strong></span><span class="pr-cob-chips">' +
        empresas.map(function (s) {
          var p = parrillas.filter(function (x) { return x.empresa === s && x.mes === mes; })[0];
          if (p) {
            return '<button class="pr-cob-chip" data-act="parrilla-abrir" data-id="' + p.id + '" style="--c:' + CAT.ESTADO_P_COLOR[p.estado] + '" title="Abrir la parrilla">' +
              esc(etiquetaEmpresa(s)) + ' · ' + esc(CAT.ESTADO_P[p.estado]) + '</button>';
          }
          return puede
            ? '<button class="pr-cob-chip falta" data-act="parrilla-nueva" data-id="' + s + '|' + mes + '" title="Crear la parrilla de ' + esc(etiquetaEmpresa(s)) + ' para ' + esc(P.mesTxt(mes)) + '">' + esc(etiquetaEmpresa(s)) + ' · sin parrilla ＋</button>'
            : '<span class="pr-cob-chip falta">' + esc(etiquetaEmpresa(s)) + ' · sin parrilla</span>';
        }).join('') + '</span></div>';
    }).join('') + '</div>';
  }

  function mostrarLista() {
    actual = null; piezas = []; semanas = {}; adjuntos = {};
    document.title = 'Mercadeo — Parrillas de contenido';
    $('vista-parrilla').style.display = 'none';
    $('vista-lista').style.display = '';
    renderLista();
  }

  // ══════════════ Parrilla abierta ══════════════
  async function abrirParrilla(id, push) {
    id = Number(id);
    if (!id) return;
    if (push) history.pushState({ parrilla: id }, '', location.pathname + '?parrilla=' + id);
    $('estado-carga').style.display = 'none';
    $('vista-lista').style.display = 'none';
    $('vista-parrilla').style.display = '';
    $('pr-titulo').textContent = '';
    $('pr-estado').innerHTML = '';
    $('pr-acciones').innerHTML = '';
    $('pr-cuerpo').style.display = 'none';
    $('pr-carga').style.display = '';
    $('pr-carga').textContent = 'Cargando…';
    // Cada parrilla abre en «Por semanas» y sin filtros (no se arrastran de la anterior).
    vista = 'semanas';
    ['z-f-canal', 'z-f-estado', 'z-f-resp', 'z-f-buscar'].forEach(function (k) { $(k).value = ''; });
    $('pr-semanas').innerHTML = ''; $('pr-calendario').innerHTML = ''; $('h-lista').innerHTML = '';
    actual = { id: id, estado: 'cargando' };
    await recargarParrilla(id, true);
  }

  async function recargarParrilla(id, primera) {
    var rs;
    try {
      rs = await Promise.all([
        _sb.from('mercadeo_parrillas').select('*').eq('id', id).maybeSingle(),
        fetchAll('mercadeo_parrilla_piezas', '*', 'id', function (q) { return q.eq('parrilla_id', id); }),
        _sb.from('mercadeo_parrilla_semanas').select('*').eq('parrilla_id', id),
        fetchAll('mercadeo_parrilla_adjuntos', 'id,pieza_id,storage_path,nombre_original,tipo_mime,tamano_bytes,subido_por_nombre,creado_en', 'id',
          function (q) { return q.eq('parrilla_id', id); }),
      ]);
    } catch (e) { rs = [{ error: e }, {}, {}, {}]; }
    if (!actual || actual.id !== id) return false;   // se volvió a la lista o se abrió otra mientras cargaba
    var err = rs[0].error || rs[1].error || rs[2].error || rs[3].error;
    if (err) {
      if (primera) {
        $('pr-carga').innerHTML = 'No se pudo cargar la parrilla: ' + esc(errMsg(err)) +
          '<br><button class="btn-primary" style="margin-top:12px" data-act="reintentar-parrilla">Reintentar</button>';
      } else showToast('Error al actualizar la parrilla: ' + errMsg(err), '#e74c3c');
      return false;
    }
    if (!rs[0].data) {
      $('pr-cuerpo').style.display = 'none';
      $('pr-carga').style.display = '';
      $('pr-carga').innerHTML = 'Esta parrilla ya no existe o no tienes acceso a ella.<br><button class="btn-primary" style="margin-top:12px" data-act="volver">← Volver a las parrillas</button>';
      $('pr-acciones').innerHTML = '';
      if (MODAL.isOpen('pieza-overlay')) MODAL.close('pieza-overlay');
      return false;
    }
    actual = rs[0].data;
    piezas = rs[1].data.sort(ordenPiezas);
    semanas = {};
    (rs[2].data || []).forEach(function (s) { semanas[s.lunes] = s; });
    adjuntos = {};
    rs[3].data.forEach(function (a) { (adjuntos[a.pieza_id] = adjuntos[a.pieza_id] || []).push(a); });
    $('pr-carga').style.display = 'none';
    $('pr-cuerpo').style.display = '';
    renderParrilla();
    if (piezaId && MODAL.isOpen('pieza-overlay')) pintarAdjuntos(piezaId);
    return true;
  }

  function renderParrilla() {
    document.title = 'Parrilla ' + etiquetaEmpresa(actual.empresa) + ' · ' + P.mesTxt(actual.mes) + ' — Mercadeo';
    $('pr-titulo').innerHTML = chipEmpresa(actual.empresa) + ' Parrilla de ' + esc(P.mesTxt(actual.mes));
    $('pr-estado').innerHTML = estadoParBadge(actual.estado);
    renderAcciones();
    renderEncabezado();
    renderStats();
    rellenarFiltrosParrilla();
    $('pr-nueva').style.display = editable() ? '' : 'none';
    renderVista();
  }

  function renderAcciones() {
    if (!puede) { $('pr-acciones').innerHTML = ''; return; }
    var b = [];
    function btn(estado, txt, cls, titulo) {
      return '<button class="' + cls + '" data-act="estado-parrilla" data-id="' + estado + '"' + (titulo ? ' title="' + esc(titulo) + '"' : '') + '>' + txt + '</button>';
    }
    if (actual.estado === 'borrador') b.push(btn('en_revision', '📤 Enviar a revisión', 'btn-primary sm', 'La parrilla queda lista para que la revisen y la aprueben'));
    if (actual.estado === 'en_revision') {
      b.push(btn('aprobada', '✔ Aprobar parrilla', 'btn-primary sm', 'Queda registrado quién la aprobó y cuándo'));
      b.push(btn('borrador', '↩ Devolver a borrador', 'btn-secondary pr-btn'));
    }
    if (actual.estado === 'aprobada') {
      b.push(btn('cerrada', '🔒 Cerrar mes', 'btn-secondary pr-btn', 'Congela la parrilla: ya no se agregan ni modifican piezas'));
      b.push(btn('en_revision', '↩ Volver a revisión', 'btn-secondary pr-btn'));
    }
    if (actual.estado === 'cerrada') b.push(btn('aprobada', '🔓 Reabrir', 'btn-secondary pr-btn', 'Vuelve a Aprobada para poder modificarla'));
    b.push('<button class="btn-secondary pr-btn" data-act="parrilla-duplicar" data-id="' + actual.id + '" title="Nueva parrilla con este mismo encabezado">⧉ Duplicar</button>');
    if (esAdmin || actual.estado === 'borrador') b.push('<button class="btn-danger" data-act="parrilla-eliminar">🗑 Eliminar</button>');
    $('pr-acciones').innerHTML = b.join('');
  }

  function renderEncabezado() {
    var a = actual;
    function kv(lbl, val, full) {
      return '<div class="pr-kv' + (full ? ' full' : '') + '"><span>' + esc(lbl) + '</span><div>' + (val || '<span class="mk-sin">—</span>') + '</div></div>';
    }
    var redes = (a.redes || []).map(function (r) { return '<span class="pr-red">' + esc(P.etiqueta(CAT.REDES, r)) + '</span>'; }).join(' ');
    var usados = {};
    piezas.forEach(function (z) { if (z.pilar && z.estado !== 'descartada') usados[z.pilar] = (usados[z.pilar] || 0) + 1; });
    var pilares = (a.pilares || []).map(function (x) { return '<span class="pr-pilar">' + esc(x) + (usados[x] ? ' <b>' + usados[x] + '</b>' : '') + '</span>'; }).join(' ');
    var vacio = !a.marca && !a.estrategia && !a.seccion_permanente && !a.audiencia && !a.productos_clave && !(a.pilares || []).length;
    var aprob = '';
    if (a.aprobada_por_nombre) aprob += '✔ Aprobada por <strong>' + esc(a.aprobada_por_nombre) + '</strong> el ' + esc(fmtDateTime(a.aprobada_en));
    if (a.cerrada_por_nombre) aprob += (aprob ? ' · ' : '') + '🔒 Cerrada por <strong>' + esc(a.cerrada_por_nombre) + '</strong> el ' + esc(fmtDateTime(a.cerrada_en));
    $('pr-encabezado').innerHTML =
      '<div class="card-head"><h3>Encabezado del mes</h3>' + (editable() ? '<button class="btn-secondary pr-btn" data-act="encabezado-editar">✏️ Editar encabezado</button>' : '') + '</div>' +
      (vacio && editable() ? '<div class="pr-enc-vacio">Aún sin encabezado: agrega la marca, la estrategia, la sección permanente y los pilares de contenido del mes.</div>' : '') +
      '<div class="pr-enc-grid">' +
        kv('Marca', esc(a.marca)) + kv('Sección permanente', esc(a.seccion_permanente)) +
        kv('Audiencia', esc(a.audiencia)) + kv('Productos clave', esc(a.productos_clave)) +
        kv('Estrategia', esc(a.estrategia), true) +
        kv('Redes', redes) + kv('Pilares de contenido', pilares) +
      '</div>' +
      '<div class="pr-enc-pie">' + (aprob ? '<div>' + aprob + '</div>' : '') + auditoriaHtml(a) + '</div>';
  }

  function renderStats() {
    var act = piezas.filter(function (z) { return z.estado !== 'descartada'; });
    var n = function (f) { return act.filter(f).length; };
    var pub = n(function (z) { return z.estado === 'publicada'; });
    var atr = n(atrasada);
    var porCanal = CAT.CANALES.map(function (c) { var k = n(function (z) { return z.canal === c[0]; }); return k ? k + ' ' + c[1].toLowerCase() : ''; }).filter(Boolean).join(' · ');
    var desc = piezas.length - act.length;
    function sc(cls, num, lbl, sub, titulo) {
      return '<div class="sc ' + cls + '"' + (titulo ? ' title="' + esc(titulo) + '"' : '') + '><div class="num">' + num + '</div><div class="lbl">' + esc(lbl) + '</div><div class="mk-sub">' + esc(sub || '') + '</div></div>';
    }
    $('pr-stats').innerHTML =
      sc('total', act.length, 'Piezas', porCanal + (desc ? (porCanal ? ' · ' : '') + desc + ' descartada(s)' : '')) +
      sc('pend', n(function (z) { return z.estado === 'por_aprobar'; }), 'Por aprobar', 'esperan aprobación del arte / copy') +
      sc('parcial', n(function (z) { return z.estado === 'lista' || z.estado === 'programada'; }), 'Listas o programadas', '') +
      sc('entregado', pub, 'Publicadas', act.length ? Math.round(pub * 100 / act.length) + ' % de la parrilla' : '') +
      sc('alerta', atr, 'Atrasadas', 'fecha pasada sin publicar', 'Piezas cuya fecha ya pasó y no están publicadas ni descartadas');
  }

  function rellenarFiltrosParrilla() {
    var sel = { canal: $('z-f-canal').value, estado: $('z-f-estado').value, resp: $('z-f-resp').value };
    $('z-f-canal').innerHTML = '<option value="">Todos</option>' + optsHtml(CAT.CANALES, sel.canal);
    $('z-f-estado').innerHTML = '<option value="">Todos</option><option value="pendientes"' + (sel.estado === 'pendientes' ? ' selected' : '') + '>Sin publicar</option>' +
      '<option value="atrasadas"' + (sel.estado === 'atrasadas' ? ' selected' : '') + '>⚠ Atrasadas</option>' + optsHtml(CAT.ESTADOS, sel.estado);
    var ids = {};
    piezas.forEach(function (z) { if (z.responsable) ids[z.responsable] = true; });
    equipo.forEach(function (u) { if (u.activo) ids[u.id] = true; });
    var pares = Object.keys(ids).map(function (id) { return [id, nombreDe(id)]; }).sort(function (a, b) { return a[1].localeCompare(b[1]); });
    $('z-f-resp').innerHTML = '<option value="">Todos</option><option value="__sin"' + (sel.resp === '__sin' ? ' selected' : '') + '>Sin responsable</option>' + optsHtml(pares, sel.resp);
  }

  function hayFiltro() { return !!($('z-f-canal').value || $('z-f-estado').value || $('z-f-resp').value || $('z-f-buscar').value.trim()); }
  function filtrarPiezas() {
    var fc = $('z-f-canal').value, fe = $('z-f-estado').value, fr = $('z-f-resp').value, fb = P.sinTildes($('z-f-buscar').value.trim());
    return piezas.filter(function (z) {
      if (fc && z.canal !== fc) return false;
      if (fe === 'pendientes' && CAT.CERRADAS.indexOf(z.estado) >= 0) return false;
      if (fe === 'atrasadas' && !atrasada(z)) return false;
      if (fe && fe !== 'pendientes' && fe !== 'atrasadas' && z.estado !== fe) return false;
      if (fr === '__sin' && z.responsable) return false;
      if (fr && fr !== '__sin' && z.responsable !== fr) return false;
      if (fb && P.sinTildes([z.tema, z.texto, z.pilar, z.formato, z.publico, z.objetivo].join(' ')).indexOf(fb) < 0) return false;
      return true;
    });
  }

  function renderVista() {
    var lista = filtrarPiezas();
    $('z-f-ct').textContent = hayFiltro() ? lista.length + ' de ' + piezas.length + ' piezas' : '';
    $('pr-filtros').style.display = vista === 'historial' ? 'none' : '';
    $('pr-semanas').style.display = vista === 'semanas' ? '' : 'none';
    $('pr-calendario').style.display = vista === 'calendario' ? '' : 'none';
    $('pr-historial').style.display = vista === 'historial' ? '' : 'none';
    [].forEach.call(document.querySelectorAll('[data-act="vista"]'), function (b) {
      var on = b.getAttribute('data-id') === vista;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    if (vista === 'semanas') renderSemanas(lista);
    else if (vista === 'calendario') renderCalendario(lista);
    else renderHistorial();
  }

  // Primer día de la semana dentro del mes en que tiene sentido agregar (hoy, si cae en esa semana).
  function diaParaNueva(s) { return hoy >= s.desde && hoy <= s.hasta ? hoy : s.desde; }

  function filaPieza(z) {
    var atr = atrasada(z), adj = (adjuntos[z.id] || []).length;
    var extras = (adj ? '<span class="pr-mini" title="' + adj + ' archivo(s)">📎 ' + adj + '</span>' : '') +
      (z.link_publicacion ? '<a class="pr-mini" href="' + esc(z.link_publicacion) + '" target="_blank" rel="noopener noreferrer" title="Abrir la publicación">🔗 Ver</a>' : '');
    return '<tr class="pr-fila mk-click c-' + esc(z.canal) + (z.estado === 'descartada' ? ' descartada' : '') + (atr ? ' atrasada' : '') + '" tabindex="0" data-act="pieza-abrir" data-id="' + z.id + '">' +
      '<td class="pr-c-fecha"><strong>' + esc(P.fechaCorta(z.fecha)) + '</strong>' + (z.hora ? '<div class="ef-help">' + esc(hhmm(z.hora)) + '</div>' : '') +
        (atr ? '<div class="pr-atrasada">⚠ Atrasada</div>' : '') + '</td>' +
      '<td class="pr-c-canal">' + canalChip(z.canal) + '<div class="pr-redes">' + redesTxt(z.redes) + '</div></td>' +
      '<td class="pr-c-tema"><div class="pr-tema">' + esc(z.tema) + '</div>' + (z.pilar ? '<span class="pr-pilar">' + esc(z.pilar) + '</span>' : '') + '</td>' +
      '<td class="pr-c-formato">' + esc(z.formato) + '</td>' +
      '<td class="pr-c-publico">' + esc(z.publico) + '</td>' +
      '<td class="pr-c-objetivo"><div class="pr-clamp">' + esc(z.objetivo) + '</div></td>' +
      '<td class="pr-c-copy"><div class="pr-clamp pr-clamp-4">' + (z.texto ? P.copyHtml(z.texto) : '<span class="mk-sin">Sin copy</span>') + '</div></td>' +
      '<td class="pr-c-estado">' + estadoBadge(z.estado) + (z.responsable ? '<div class="ef-help">' + esc(nombreDe(z.responsable)) + '</div>' : '') +
        (extras ? '<div class="pr-extras">' + extras + '</div>' : '') + '</td>' +
      '</tr>';
  }

  function renderSemanas(lista) {
    var filtro = hayFiltro(), ed = editable(), filas = '';
    P.semanasDelMes(actual.mes).forEach(function (s) {
      var dePieza = lista.filter(function (z) { return z.fecha >= s.desde && z.fecha <= s.hasta; });
      var tema = semanas[s.lunes] ? semanas[s.lunes].tema : '';
      if (filtro && !dePieza.length) return;
      filas += '<tr class="pr-sem"><td colspan="8"><div class="pr-sem-in"><span><strong>Semana ' + s.n + '</strong> · ' + esc(P.rangoTxt(s.desde, s.hasta)) +
        (tema ? ' — <span class="pr-sem-tema">' + esc(tema) + '</span>' : '') + '</span>' +
        (ed ? '<span class="pr-sem-btns"><button class="pr-sem-btn" data-act="semana-editar" data-id="' + s.lunes + '">✏️ ' + (tema ? 'Tema' : 'Poner tema') + '</button>' +
          '<button class="pr-sem-btn" data-act="pieza-nueva" data-fecha="' + diaParaNueva(s) + '">➕ Pieza</button></span>' : '') +
        '</div></td></tr>';
      if (!dePieza.length) filas += '<tr class="pr-vacia"><td colspan="8">Sin piezas esta semana.</td></tr>';
      dePieza.forEach(function (z) { filas += filaPieza(z); });
    });
    if (filtro && !filas) {
      $('pr-semanas').innerHTML = '<div class="card"><div class="empty">Ninguna pieza coincide con los filtros.</div></div>';
      return;
    }
    $('pr-semanas').innerHTML = '<div class="card"><div class="table-wrap pr-tabla-wrap"><table class="pr-tabla"><thead><tr>' +
      '<th class="pr-c-fecha">Fecha</th><th class="pr-c-canal">Canal / redes</th><th class="pr-c-tema">Producto / tema · pilar</th>' +
      '<th class="pr-c-formato">Formato</th><th class="pr-c-publico">Público objetivo</th><th class="pr-c-objetivo">Objetivo de la pieza</th>' +
      '<th class="pr-c-copy">Copy / texto</th><th class="pr-c-estado">Estado</th></tr></thead><tbody>' + filas + '</tbody></table></div></div>' +
      (piezas.length ? '' : '<div class="pr-ayuda">' + (ed ? 'Agrega la primera pieza con «➕ Nueva pieza» o con «➕ Pieza» en la semana que corresponda.' : 'Esta parrilla aún no tiene piezas.') + '</div>');
  }

  function renderCalendario(lista) {
    var ini = actual.mes, fin = P.finDeMes(actual.mes), ed = editable();
    var porDia = {};
    lista.forEach(function (z) { (porDia[z.fecha] = porDia[z.fecha] || []).push(z); });
    var DOW = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
    var html = '<div class="card"><div class="pr-cal">' + DOW.map(function (d) { return '<div class="pr-cal-dow">' + d + '</div>'; }).join('');
    P.semanasDelMes(actual.mes).forEach(function (s) {
      var tema = semanas[s.lunes] ? semanas[s.lunes].tema : '';
      if (tema) html += '<div class="pr-cal-sem"><strong>Semana ' + s.n + '</strong> — ' + esc(tema) + '</div>';
      for (var i = 0; i < 7; i++) {
        var d = sumarDias(s.lunes, i), fuera = d < ini || d > fin, zs = porDia[d] || [];
        html += '<div class="pr-cal-dia' + (fuera ? ' fuera' : '') + (d === hoy ? ' hoy' : '') + (zs.length ? '' : ' vacio') + '">' +
          '<div class="pr-cal-num"><span class="pr-cal-dnom">' + esc(P.fechaCorta(d).split(' ')[0]) + ' </span>' + Number(d.slice(8)) + '</div>' +
          zs.map(function (z) {
            return '<button class="pr-cal-chip' + (z.estado === 'descartada' ? ' descartada' : '') + (atrasada(z) ? ' atrasada' : '') + '" data-act="pieza-abrir" data-id="' + z.id + '" style="--c:' + (CAT.CANAL_COLOR[z.canal] || '#4a5568') + '"' +
              ' title="' + esc(P.etiqueta(CAT.CANALES, z.canal) + ' · ' + P.etiqueta(CAT.ESTADOS, z.estado) + ' · ' + z.tema) + '">' +
              '<i style="background:' + (CAT.ESTADO_COLOR[z.estado] || '#a0aec0') + '"></i><span>' + esc(z.tema) + '</span></button>';
          }).join('') +
          (!fuera && ed ? '<button class="pr-cal-add" data-act="pieza-nueva" data-fecha="' + d + '" aria-label="Agregar una pieza el ' + esc(P.fechaCorta(d)) + '">＋</button>' : '') +
          '</div>';
      }
    });
    html += '</div><div class="pr-cal-ley">' +
      CAT.CANALES.map(function (c) { return '<span><i style="background:' + CAT.CANAL_COLOR[c[0]] + '"></i>' + esc(c[1]) + '</span>'; }).join('') +
      '<span class="pr-cal-ley-sep">Punto = estado:</span>' +
      CAT.ESTADOS.map(function (e) { return '<span><b style="background:' + CAT.ESTADO_COLOR[e[0]] + '"></b>' + esc(e[1]) + '</span>'; }).join('') + '</div></div>';
    $('pr-calendario').innerHTML = html;
  }

  async function renderHistorial() {
    $('h-comentar').style.display = puede ? '' : 'none';
    $('h-lista').innerHTML = '<div class="mk-sin">Cargando…</div>';
    var id = actual.id;
    var res = await _sb.from('mercadeo_parrilla_bitacora').select('*').eq('parrilla_id', id).order('id', { ascending: false }).limit(500);
    if (!actual || actual.id !== id || vista !== 'historial') return;
    if (res.error) { $('h-lista').innerHTML = '<div class="mk-warn">No se pudo cargar el historial: ' + esc(errMsg(res.error)) + '</div>'; return; }
    $('h-lista').innerHTML = res.data.length ? res.data.map(bitHtml).join('') : '<div class="mk-sin">Sin actividad registrada.</div>';
  }

  // ══════════════ Bitácora ══════════════
  var CAMPO_T = {
    marca: 'marca', estrategia: 'estrategia', seccion_permanente: 'sección permanente', audiencia: 'audiencia', productos_clave: 'productos clave',
    redes: 'redes', pilares: 'pilares', fecha: 'fecha', hora: 'hora', canal: 'canal', tema: 'tema', pilar: 'pilar', formato: 'formato',
    publico: 'público', objetivo: 'objetivo', texto: 'copy', responsable: 'responsable', link_publicacion: 'link', publicada_fecha: 'fecha de publicación',
  };
  function valorBit(k, v) {
    if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return '—';
    if (k === 'fecha') return esc(P.fechaCorta(v));
    if (k === 'publicada_fecha') return esc(fmtDateOnly(v));
    if (k === 'hora') return esc(hhmm(v));
    if (k === 'canal') return esc(P.etiqueta(CAT.CANALES, v));
    if (k === 'redes') return esc(v.map(function (r) { return P.etiqueta(CAT.REDES, r); }).join(', '));
    if (k === 'pilares') return esc(v.join(', '));
    return esc(trunc(v, 90));
  }
  function cambiosTxt(c) {
    return Object.keys(c || {}).map(function (k) {
      var v = c[k], nom = CAMPO_T[k] || k;
      if (v && typeof v === 'object' && 'de' in v) return nom + ' (' + valorBit(k, v.de) + ' → ' + valorBit(k, v.a) + ')';
      return nom;
    }).join('; ');
  }
  function bitTexto(ev, enPieza) {
    var d = ev.detalle || {};
    var pieza = d.tema && !enPieza ? ' «' + esc(trunc(d.tema, 70)) + '»' : '';
    switch (ev.tipo) {
      case 'creacion': return 'Creó la parrilla de ' + esc(etiquetaEmpresa(d.empresa)) + ' · ' + esc(P.mesTxt(d.mes));
      case 'cambio_estado': return 'Parrilla: <strong>' + esc(CAT.ESTADO_P[d.de] || d.de) + '</strong> → <strong>' + esc(CAT.ESTADO_P[d.a] || d.a) + '</strong>';
      case 'cambio_datos': return 'Modificó el encabezado: ' + cambiosTxt(d);
      case 'semana': {
        var lunes = d.lunes, s = P.semanasDelMes(actual ? actual.mes : lunes).filter(function (x) { return x.lunes === lunes; })[0];
        var sem = s ? 'la semana ' + s.n + ' (' + esc(P.rangoTxt(s.desde, s.hasta)) + ')' : 'la semana del ' + esc(fmtDateOnly(lunes));
        return d.a ? 'Tema de ' + sem + ': «' + esc(d.a) + '»' : 'Quitó el tema de ' + sem + (d.de ? ' («' + esc(d.de) + '»)' : '');
      }
      case 'pieza_creada': return (enPieza ? 'Creó la pieza' : 'Agregó la pieza' + pieza) + ' (' + esc(P.fechaCorta(d.fecha)) + ' · ' + esc(P.etiqueta(CAT.CANALES, d.canal)) + ')';
      case 'pieza_estado': return (enPieza ? 'Estado' : 'Pieza' + pieza) + ': <strong>' + esc(P.etiqueta(CAT.ESTADOS, d.de)) + '</strong> → <strong>' + esc(P.etiqueta(CAT.ESTADOS, d.a)) + '</strong>';
      case 'pieza_datos': return 'Modificó ' + (enPieza ? '' : 'la pieza' + pieza + ': ') + cambiosTxt(d.cambios);
      case 'pieza_eliminada': return '🗑 Eliminó la pieza' + pieza + ' (' + esc(P.fechaCorta(d.fecha)) + ' · ' + esc(P.etiqueta(CAT.ESTADOS, d.estado)) + ')';
      case 'adjunto_agregado': return '📎 Adjuntó «' + esc(d.nombre) + '»' + (enPieza ? '' : ' a la pieza' + pieza);
      case 'adjunto_eliminado': return 'Eliminó el archivo «' + esc(d.nombre) + '»' + (enPieza ? '' : ' de la pieza' + pieza);
      case 'comentario': {
        var z = ev.pieza_id && !enPieza ? piezas.filter(function (x) { return x.id === ev.pieza_id; })[0] : null;
        return '💬 ' + (z ? '<span class="ef-help">Sobre «' + esc(trunc(z.tema, 60)) + '»:</span> ' : '') + '<span style="white-space:pre-wrap">' + esc(d.texto) + '</span>';
      }
      default: return esc(ev.tipo);
    }
  }
  function bitHtml(ev, enPieza) {
    return '<div class="bitacora-item"><div>' + bitTexto(ev, enPieza === true) + '</div><div class="meta">' + esc(ev.usuario_nombre || 'Sistema') + ' · ' + esc(fmtDateTime(ev.creado_en)) + '</div></div>';
  }

  // ══════════════ Estado y borrado de la parrilla ══════════════
  async function cambiarEstadoParrilla(nuevo) {
    var nom = etiquetaEmpresa(actual.empresa) + ' · ' + P.mesTxt(actual.mes);
    var activas = piezas.filter(function (z) { return z.estado !== 'descartada'; });
    var msg;
    if (nuevo === 'en_revision' && actual.estado === 'borrador') {
      if (!activas.length) { showToast('Agrega al menos una pieza antes de enviar la parrilla a revisión', '#e74c3c'); return; }
      msg = '¿Enviar a revisión la parrilla de ' + nom + '?';
    } else if (nuevo === 'aprobada' && actual.estado === 'en_revision') {
      msg = '¿Aprobar la parrilla de ' + nom + '?\n\nQuedará registrado que la aprobaste tú (' + (perfil.nombre || perfil.email) + ') y cuándo.';
    } else if (nuevo === 'cerrada') {
      var pend = activas.filter(function (z) { return z.estado !== 'publicada'; }).length;
      msg = '¿Cerrar la parrilla de ' + nom + '?\n\nAl cerrarla queda congelada: no se agregan, modifican ni eliminan piezas, temas ni archivos (se puede reabrir).' +
        (pend ? '\n\n⚠ Quedan ' + pend + ' pieza(s) sin publicar. Si no se van a publicar, márcalas como «Descartada» antes de cerrar.' : '');
    } else if (nuevo === 'aprobada' && actual.estado === 'cerrada') {
      msg = '¿Reabrir la parrilla de ' + nom + '? Vuelve a «Aprobada» y se puede modificar.';
    } else {
      msg = '¿Pasar la parrilla de ' + nom + ' a «' + CAT.ESTADO_P[nuevo] + '»?' + (actual.estado === 'aprobada' ? '\n\nSe quita la aprobación: habrá que aprobarla de nuevo.' : '');
    }
    if (!confirm(msg)) return;
    var res = await _sb.from('mercadeo_parrillas').update({ estado: nuevo }).eq('id', actual.id).select('*').maybeSingle();
    if (res.error) { fail('cambiar el estado', res.error); return; }
    if (!res.data) { showToast('No se pudo cambiar el estado (¿sin permiso?)', '#e74c3c'); return; }
    actual = res.data;
    renderParrilla();
    showToast('✅ Parrilla: ' + CAT.ESTADO_P[nuevo]);
  }

  async function eliminarParrilla() {
    var nom = etiquetaEmpresa(actual.empresa) + ' · ' + P.mesTxt(actual.mes);
    var nAdj = Object.keys(adjuntos).reduce(function (t, k) { return t + adjuntos[k].length; }, 0);
    if (!confirm('¿Eliminar la parrilla de ' + nom + '?\n\nSe borran sus ' + piezas.length + ' pieza(s), los temas de las semanas, ' + nAdj +
      ' archivo(s) y el historial. No se puede deshacer.')) return;
    var rutas = [];
    Object.keys(adjuntos).forEach(function (k) { adjuntos[k].forEach(function (a) { rutas.push(a.storage_path); }); });
    var res = await _sb.from('mercadeo_parrillas').delete().eq('id', actual.id).select('id');
    if (res.error) { fail('eliminar la parrilla', res.error); return; }
    if (!res.data || !res.data.length) { showToast('No se eliminó la parrilla (¿sin permiso?)', '#e74c3c'); return; }
    if (rutas.length) await _sb.storage.from('mercadeo-adjuntos').remove(rutas);
    showToast('🗑 Parrilla eliminada');
    history.pushState({}, '', location.pathname);
    mostrarLista();
    cargarLista(false);
  }

  // ══════════════ Encabezado (nueva / editar / duplicar) ══════════════
  function pintarRedesChecks(cont, sel, clase) {
    $(cont).innerHTML = CAT.REDES.map(function (r) {
      return '<label><input type="checkbox" class="' + clase + '" value="' + r[0] + '"' + ((sel || []).indexOf(r[0]) >= 0 ? ' checked' : '') + '> ' + esc(r[1]) + '</label>';
    }).join('');
  }
  function marcados(clase) { return [].slice.call(document.querySelectorAll('.' + clase + ':checked')).map(function (c) { return c.value; }); }

  // Última parrilla de una empresa antes de un mes (o la más reciente, si no hay mes).
  function anteriorDe(empresa, mes) {
    return parrillas.filter(function (p) { return p.empresa === empresa && (!mes || p.mes < mes); })
      .sort(function (a, b) { return a.mes < b.mes ? 1 : -1; })[0] || null;
  }
  // Primer mes libre para una empresa desde `mes`.
  function mesLibre(empresa, mes) {
    var m = mes, n = 0;
    while (n++ < 24 && parrillas.some(function (p) { return p.empresa === empresa && p.mes === m; })) m = P.mesSiguiente(m);
    return m;
  }

  function llenarEncabezado(p) {
    $('p-marca').value = p.marca || '';
    $('p-seccion').value = p.seccion_permanente || '';
    $('p-estrategia').value = p.estrategia || '';
    $('p-audiencia').value = p.audiencia || '';
    $('p-productos').value = p.productos_clave || '';
    pintarRedesChecks('p-redes', p.redes && p.redes.length ? p.redes : ['instagram', 'facebook'], 'p-red');
    encPilares = (p.pilares || []).slice();
    pintarPilares();
  }

  function abrirEncabezado(modo, base) {
    encModo = modo;
    var nuevo = modo !== 'editar';
    $('p-empresa').innerHTML = '<option value="">Elige la empresa…</option>' + CAT.EMPRESAS.map(function (s) { return '<option value="' + s + '">' + esc(etiquetaEmpresa(s)) + '</option>'; }).join('');
    $('p-empresa').disabled = !nuevo;
    $('p-mes').disabled = !nuevo;
    $('p-mes-help').textContent = nuevo ? 'Una parrilla por empresa y mes.' : 'La empresa y el mes no se cambian (crea otra parrilla).';
    if (modo === 'editar') {
      $('parrilla-titulo').textContent = '✏️ Encabezado de la parrilla';
      $('parrilla-meta').textContent = etiquetaEmpresa(actual.empresa) + ' · ' + P.mesTxt(actual.mes);
      $('p-empresa').value = actual.empresa;
      $('p-mes').value = mesInput(actual.mes);
      llenarEncabezado(actual);
      $('parrilla-aud').innerHTML = '';
    } else if (modo === 'duplicar') {
      $('parrilla-titulo').textContent = '⧉ Duplicar parrilla';
      $('parrilla-meta').textContent = 'Copia el encabezado de ' + etiquetaEmpresa(base.empresa) + ' · ' + P.mesTxt(base.mes) + ' (las piezas no se copian)';
      $('p-empresa').value = base.empresa;
      $('p-mes').value = mesInput(mesLibre(base.empresa, P.mesSiguiente(base.mes)));
      llenarEncabezado(base);
      $('parrilla-aud').textContent = 'Las piezas no se copian: sus fechas son de otro mes.';
    } else {
      $('parrilla-titulo').textContent = '➕ Nueva parrilla';
      $('parrilla-meta').textContent = 'Se crea en borrador; luego agregas las piezas.';
      $('p-empresa').value = base && base.empresa || '';
      $('p-mes').value = mesInput(base && base.mes || P.mesSiguiente(hoy.slice(0, 7) + '-01'));
      llenarEncabezado({});
      $('parrilla-aud').textContent = '';
    }
    actualizarCopiar();
    MODAL.open('parrilla-overlay', nuevo && !$('p-empresa').value ? 'p-empresa' : 'p-marca');
  }

  // «Copiar el encabezado de la última parrilla» (solo al crear): la anterior de la misma empresa.
  function actualizarCopiar() {
    var box = $('p-copiar-box');
    if (encModo !== 'nuevo' || !$('p-empresa').value) { box.style.display = 'none'; return; }
    var ant = anteriorDe($('p-empresa').value, $('p-mes').value ? $('p-mes').value + '-01' : null);
    box.style.display = ant ? '' : 'none';
    if (ant) {
      $('p-copiar').setAttribute('data-id', ant.id);
      $('p-copiar-help').textContent = 'Trae marca, estrategia, sección, audiencia, productos, redes y pilares de ' + P.mesTxt(ant.mes) + '.';
    }
  }

  function pintarPilares() {
    var usados = {};
    if (encModo === 'editar') piezas.forEach(function (z) { if (z.pilar) usados[P.sinTildes(z.pilar)] = (usados[P.sinTildes(z.pilar)] || 0) + 1; });
    $('p-pilares').innerHTML = encPilares.map(function (n, i) {
      var u = usados[P.sinTildes(n)];
      return '<span class="ev-prod"><span>' + esc(n) + (u ? ' <small>(' + u + ')</small>' : '') + '</span><button type="button" data-act="pilar-quitar" data-id="' + i + '"' +
        (u ? ' disabled title="Lo usan ' + u + ' pieza(s): cámbialas antes de quitarlo"' : '') + ' aria-label="Quitar ' + esc(n) + '">✕</button></span>';
    }).join('');
  }
  function agregarPilar() {
    var n = $('p-pilar-in').value.replace(/\s+/g, ' ').trim();
    if (!n) return;
    if (n.length < 2) { showToast('El pilar debe tener al menos 2 caracteres', '#e74c3c'); return; }
    if (encPilares.some(function (x) { return P.sinTildes(x) === P.sinTildes(n); })) { showToast('«' + n + '» ya está en la lista', '#e67e22'); $('p-pilar-in').value = ''; return; }
    if (encPilares.length >= 30) { showToast('Máximo 30 pilares por parrilla', '#e74c3c'); return; }
    encPilares.push(n);
    $('p-pilar-in').value = '';
    pintarPilares();
    $('p-pilar-in').focus();
  }

  function leerEncabezado() {
    return {
      marca: $('p-marca').value.trim(), estrategia: $('p-estrategia').value.trim(), seccion_permanente: $('p-seccion').value.trim(),
      audiencia: $('p-audiencia').value.trim(), productos_clave: $('p-productos').value.trim(), redes: marcados('p-red'), pilares: encPilares.slice(),
    };
  }

  async function guardarEncabezado() {
    if (guardando) return;
    // Un pilar escrito y sin «Agregar» también cuenta.
    if ($('p-pilar-in').value.trim()) agregarPilar();
    var d = leerEncabezado();
    if (!d.redes.length) { showToast('Marca al menos una red social', '#e74c3c'); return; }
    guardando = true;
    $('p-guardar').disabled = true;
    try {
      if (encModo === 'editar') {
        var cambios = {};
        Object.keys(d).forEach(function (k) {
          var a = d[k], b = actual[k];
          if (Array.isArray(a) ? a.join('|') !== (b || []).join('|') : a !== (b || '')) cambios[k] = a;
        });
        if (!Object.keys(cambios).length) { MODAL.close('parrilla-overlay'); return; }
        var res = await _sb.from('mercadeo_parrillas').update(cambios).eq('id', actual.id).select('*').maybeSingle();
        if (res.error) { fail('guardar el encabezado', res.error); return; }
        if (!res.data) { showToast('No se guardó (¿sin permiso?)', '#e74c3c'); return; }
        actual = res.data;
        MODAL.close('parrilla-overlay');
        renderParrilla();
        showToast('✅ Encabezado guardado');
        return;
      }
      var empresa = $('p-empresa').value, mesV = $('p-mes').value;
      if (!empresa) { showToast('Elige la empresa', '#e74c3c'); $('p-empresa').focus(); return; }
      if (!/^\d{4}-\d{2}$/.test(mesV)) { showToast('Elige el mes', '#e74c3c'); $('p-mes').focus(); return; }
      var mes = mesV + '-01';
      var ya = parrillas.filter(function (p) { return p.empresa === empresa && p.mes === mes; })[0];
      if (ya) { showToast('Ya existe la parrilla de ' + etiquetaEmpresa(empresa) + ' de ' + P.mesTxt(mes) + ': ábrela desde la lista', '#e74c3c'); return; }
      var ins = await _sb.from('mercadeo_parrillas').insert(Object.assign({ empresa: empresa, mes: mes }, d)).select('*').single();
      if (ins.error) {
        if (ins.error.code === '23505') showToast('Ya existe la parrilla de ' + etiquetaEmpresa(empresa) + ' de ' + P.mesTxt(mes) + ' (la creó alguien más): recarga la lista', '#e74c3c');
        else fail('crear la parrilla', ins.error);
        return;
      }
      MODAL.close('parrilla-overlay');
      showToast('✅ Parrilla creada');
      await cargarLista(false);
      abrirParrilla(ins.data.id, true);
    } finally {
      guardando = false;
      $('p-guardar').disabled = false;
    }
  }

  // ══════════════ Tema de la semana ══════════════
  function abrirSemana(lunes) {
    var s = P.semanasDelMes(actual.mes).filter(function (x) { return x.lunes === lunes; })[0];
    if (!s) return;
    semanaLunes = lunes;
    $('semana-meta').textContent = 'Semana ' + s.n + ' · ' + P.rangoTxt(s.desde, s.hasta) + ' · ' + etiquetaEmpresa(actual.empresa);
    $('s-tema').value = semanas[lunes] ? semanas[lunes].tema : '';
    MODAL.open('semana-overlay', 's-tema');
  }
  async function guardarSemana() {
    if (guardando) return;
    var t = $('s-tema').value.replace(/\s+/g, ' ').trim(), ex = semanas[semanaLunes], res = null;
    guardando = true;
    try {
      if (!t && ex) res = await _sb.from('mercadeo_parrilla_semanas').delete().eq('id', ex.id);
      else if (t && ex && t !== ex.tema) res = await _sb.from('mercadeo_parrilla_semanas').update({ tema: t }).eq('id', ex.id);
      else if (t && !ex) res = await _sb.from('mercadeo_parrilla_semanas').insert({ parrilla_id: actual.id, lunes: semanaLunes, tema: t });
      if (res && res.error) { fail('guardar el tema', res.error); return; }
      MODAL.close('semana-overlay');
      if (res) { await recargarParrilla(actual.id, false); showToast('✅ Tema de la semana guardado'); }
    } finally { guardando = false; }
  }

  // ══════════════ Pieza ══════════════
  function piezaPorId(id) { return piezas.filter(function (z) { return z.id === id; })[0] || null; }

  function llenarSelectsPieza(z) {
    $('z-canal').innerHTML = optsHtml(CAT.CANALES, z.canal || 'feed');
    $('z-estado').innerHTML = optsHtml(CAT.ESTADOS, z.estado || 'idea');
    var activos = equipo.filter(function (u) { return u.activo; }).map(function (u) { return [u.id, u.nombre]; });
    if (z.responsable && !activos.some(function (p) { return p[0] === z.responsable; })) activos.push([z.responsable, nombreDe(z.responsable) + ' (inactivo)']);
    $('z-resp').innerHTML = '<option value="">Sin responsable</option>' + optsHtml(activos, z.responsable || '');
    var pil = (actual.pilares || []).map(function (x) { return [x, x]; });
    if (z.pilar && !pil.some(function (p) { return p[0] === z.pilar; })) pil.push([z.pilar, z.pilar]);
    $('z-pilar').innerHTML = '<option value="">Sin pilar</option>' + optsHtml(pil, z.pilar || '') + (editable() ? '<option value="__nuevo">➕ Nuevo pilar…</option>' : '');
    $('z-pilar-nuevo-box').style.display = 'none';
  }

  // opciones: { fecha, base } para una pieza nueva (base = datos a copiar al duplicar).
  function abrirPieza(id, opciones) {
    opciones = opciones || {};
    var z = id ? piezaPorId(Number(id)) : null;
    if (id && !z) { showToast('La pieza ya no existe', '#e74c3c'); return; }
    piezaId = z ? z.id : null;
    piezaOrig = z;
    var b = z || opciones.base || {};
    var ed = editable();
    llenarSelectsPieza(b);
    var fecha = b.fecha || opciones.fecha || (hoy >= actual.mes && hoy <= P.finDeMes(actual.mes) ? hoy : actual.mes);
    $('z-fecha').min = actual.mes; $('z-fecha').max = P.finDeMes(actual.mes);
    $('z-fecha').value = fecha;
    $('z-hora').value = hhmm(b.hora);
    pintarRedesChecks('z-redes', b.redes && b.redes.length ? b.redes : (actual.redes || ['instagram']), 'z-red');
    $('z-tema').value = b.tema || '';
    $('z-formato').value = b.formato || '';
    $('z-publico').value = b.publico || '';
    $('z-objetivo').value = b.objetivo || '';
    $('z-texto').value = b.texto || '';
    $('z-link').value = z ? (z.link_publicacion || '') : '';
    $('z-pubfecha').max = hoy;
    $('z-pubfecha').value = z && z.publicada_fecha ? z.publicada_fecha : (fecha < hoy ? fecha : hoy);
    $('pieza-titulo').textContent = z ? (P.fechaCorta(z.fecha) + ' · ' + trunc(z.tema, 70)) : (opciones.base ? '⧉ Pieza duplicada (sin guardar)' : '➕ Nueva pieza');
    $('pieza-meta').innerHTML = esc(etiquetaEmpresa(actual.empresa) + ' · ' + P.mesTxt(actual.mes)) + (z ? ' · ' + estadoBadge(z.estado) : '');
    $('z-aviso').innerHTML = actual.estado === 'cerrada'
      ? '<div class="mk-flag">🔒 La parrilla está cerrada: la pieza es de solo consulta. Reábrela para modificarla.</div>'
      : (z && atrasada(z) ? '<div class="mk-flag">⚠ La fecha de esta pieza ya pasó y no está publicada: publícala, cámbiale la fecha o márcala como «Descartada».</div>' : '');
    // Campos: deshabilitados si la parrilla está cerrada o si no gestiona (solo-lectura.js también los bloquea).
    [].forEach.call(document.querySelectorAll('#pieza-overlay .form-grid .ef, #pieza-overlay .form-grid input[type=checkbox]'), function (c) { c.disabled = !ed; });
    $('z-guardar').style.display = ed ? '' : 'none';
    $('z-eliminar').style.display = z && ed ? '' : 'none';
    $('z-duplicar').style.display = z && ed ? '' : 'none';
    $('z-existente').style.display = z ? '' : 'none';
    $('z-comentar').style.display = puede ? '' : 'none';
    previa(false);
    contarCopy();
    actualizarPubFecha();
    if (z) {
      pintarAdjuntos(z.id);
      cargarBitacoraPieza(z.id);
      $('z-audit').innerHTML = auditoriaHtml(z);
    } else {
      $('z-bitacora').innerHTML = '';
      $('z-adjuntos').innerHTML = '';
      $('z-audit').innerHTML = '';
    }
    if (!MODAL.isOpen('pieza-overlay')) MODAL.open('pieza-overlay', z || !ed ? null : 'z-tema');
  }

  function actualizarPubFecha() {
    var pub = $('z-estado').value === 'publicada';
    $('z-pubfecha-box').style.display = pub ? '' : 'none';
    $('z-pub-quien').textContent = piezaOrig && piezaOrig.publicada_por_nombre && piezaOrig.estado === 'publicada'
      ? 'Marcada como publicada por ' + piezaOrig.publicada_por_nombre + ' el ' + fmtDateTime(piezaOrig.publicada_en) : 'Por defecto, hoy.';
  }
  function contarCopy() {
    var n = $('z-texto').value.length;
    $('z-texto-ct').innerHTML = n + ' caracteres' + (n > 2200 ? ' · <span class="mk-warn" style="display:inline">Instagram admite hasta 2.200 caracteres en el texto de una publicación</span>' : '');
  }
  function previa(on) {
    $('z-previa').style.display = on ? '' : 'none';
    $('z-texto').style.display = on ? 'none' : '';
    $('z-previa-btn').setAttribute('aria-pressed', on ? 'true' : 'false');
    $('z-previa-btn').textContent = on ? '✏️ Editar texto' : '👁 Vista previa';
    if (on) $('z-previa').innerHTML = $('z-texto').value.trim() ? P.copyHtml($('z-texto').value) : '<span class="mk-sin">Sin copy</span>';
  }
  async function copiarCopy() {
    var t = P.copyPlano($('z-texto').value).trim();
    if (!t) { showToast('No hay copy para copiar', '#e67e22'); return; }
    try {
      await navigator.clipboard.writeText(t);
    } catch (_e) {
      var ta = document.createElement('textarea');
      ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (_e2) { ok = false; }
      ta.remove();
      if (!ok) { showToast('El navegador no dejó copiar: selecciona el texto y usa Ctrl+C', '#e67e22'); return; }
    }
    showToast('📋 Texto copiado (sin asteriscos), listo para pegar en la red social');
  }

  function leerPieza() {
    var estado = $('z-estado').value, pil = $('z-pilar').value;
    return {
      fecha: $('z-fecha').value, hora: $('z-hora').value || null, canal: $('z-canal').value, redes: marcados('z-red'),
      tema: $('z-tema').value.trim(), pilar: pil && pil !== '__nuevo' ? pil : null,
      formato: $('z-formato').value.trim(), publico: $('z-publico').value.trim(), objetivo: $('z-objetivo').value.trim(), texto: $('z-texto').value.trim(),
      estado: estado, responsable: $('z-resp').value || null, link_publicacion: $('z-link').value.trim() || null,
      publicada_fecha: estado === 'publicada' ? ($('z-pubfecha').value || hoy) : null,
    };
  }
  function validarPieza(d) {
    if (!d.fecha || d.fecha < actual.mes || d.fecha > P.finDeMes(actual.mes)) return ['La fecha debe estar dentro de ' + P.mesTxt(actual.mes), 'z-fecha'];
    if (d.tema.length < 3) return ['Escribe el producto / tema (al menos 3 caracteres)', 'z-tema'];
    if (!d.redes.length) return ['Marca al menos una red social', 'z-redes'];
    if (CAT.CON_COPY.indexOf(d.estado) >= 0 && !d.texto) return ['Escribe el copy antes de pasar la pieza a «' + P.etiqueta(CAT.ESTADOS, d.estado) + '»', 'z-texto'];
    if (d.estado === 'publicada' && d.publicada_fecha > hoy) return ['La fecha de publicación no puede ser futura', 'z-pubfecha'];
    if (d.link_publicacion && !/^https?:\/\/\S+$/i.test(d.link_publicacion)) return ['El link debe empezar por https:// (cópialo de la publicación)', 'z-link'];
    return null;
  }
  function igual(k, a, b) {
    if (k === 'redes') return (a || []).join('|') === (b || []).join('|');
    if (k === 'hora') return hhmm(a) === hhmm(b);
    return (a === null || a === undefined ? '' : String(a)) === (b === null || b === undefined ? '' : String(b));
  }

  async function guardarPieza() {
    if (guardando || !editable()) return;
    var d = leerPieza(), e = validarPieza(d);
    if (e) {
      showToast(e[0], '#e74c3c');
      previa(false);
      var f = $(e[1]); if (f) { if (f.focus) f.focus(); if (f.scrollIntoView) f.scrollIntoView({ block: 'center' }); }
      return;
    }
    guardando = true;
    $('z-guardar').disabled = true;
    try {
      if (!piezaId) {
        var ins = await _sb.from('mercadeo_parrilla_piezas').insert(Object.assign({ parrilla_id: actual.id }, d)).select('*').single();
        if (ins.error) { fail('agregar la pieza', ins.error); return; }
        piezas.push(ins.data);
        piezas.sort(ordenPiezas);
        renderParrilla();
        showToast('✅ Pieza agregada' + (ins.data.estado === 'idea' ? '' : ''));
        // Queda abierta para adjuntar el arte o comentar.
        abrirPieza(ins.data.id);
        return;
      }
      var cambios = {};
      Object.keys(d).forEach(function (k) {
        if (k === 'publicada_fecha' && d.estado !== 'publicada') return;   // la BD la limpia sola
        if (!igual(k, d[k], piezaOrig[k])) cambios[k] = d[k];
      });
      if (!Object.keys(cambios).length) { MODAL.close('pieza-overlay'); return; }
      var res = await _sb.from('mercadeo_parrilla_piezas').update(cambios).eq('id', piezaId).select('*').maybeSingle();
      if (res.error) { fail('guardar la pieza', res.error); return; }
      if (!res.data) { showToast('No se guardó la pieza (¿sin permiso o ya no existe?)', '#e74c3c'); return; }
      piezas = piezas.map(function (z) { return z.id === res.data.id ? res.data : z; }).sort(ordenPiezas);
      MODAL.close('pieza-overlay');
      renderParrilla();
      showToast('✅ Pieza guardada');
    } finally {
      guardando = false;
      $('z-guardar').disabled = false;
    }
  }

  async function eliminarPieza() {
    var z = piezaOrig;
    if (!z) return;
    var arch = adjuntos[z.id] || [];
    if (!confirm('¿Eliminar la pieza «' + trunc(z.tema, 80) + '» (' + P.fechaCorta(z.fecha) + ')?' + (arch.length ? '\n\nTambién se borran sus ' + arch.length + ' archivo(s).' : '') +
      '\n\nNo se puede deshacer. Si solo no se va a publicar, mejor márcala como «Descartada».')) return;
    var res = await _sb.from('mercadeo_parrilla_piezas').delete().eq('id', z.id).select('id');
    if (res.error) { fail('eliminar la pieza', res.error); return; }
    if (!res.data || !res.data.length) { showToast('No se eliminó la pieza', '#e74c3c'); return; }
    if (arch.length) await _sb.storage.from('mercadeo-adjuntos').remove(arch.map(function (a) { return a.storage_path; }));
    piezas = piezas.filter(function (x) { return x.id !== z.id; });
    delete adjuntos[z.id];
    MODAL.close('pieza-overlay');
    renderParrilla();
    showToast('🗑 Pieza eliminada');
  }

  function duplicarPieza() {
    var base = leerPieza();
    base.estado = 'idea';
    MODAL.close('pieza-overlay');
    abrirPieza(null, { base: base });
  }

  async function crearPilarDesdePieza() {
    var n = $('z-pilar-nuevo').value.replace(/\s+/g, ' ').trim();
    if (n.length < 2) { showToast('Escribe el nombre del pilar (al menos 2 caracteres)', '#e74c3c'); return; }
    var ya = (actual.pilares || []).filter(function (x) { return P.sinTildes(x) === P.sinTildes(n); })[0];
    if (!ya) {
      if ((actual.pilares || []).length >= 30) { showToast('La parrilla ya tiene 30 pilares', '#e74c3c'); return; }
      var res = await _sb.from('mercadeo_parrillas').update({ pilares: (actual.pilares || []).concat([n]) }).eq('id', actual.id).select('*').maybeSingle();
      if (res.error) { fail('agregar el pilar', res.error); return; }
      if (!res.data) { showToast('No se agregó el pilar', '#e74c3c'); return; }
      actual = res.data;
      renderEncabezado();
      ya = n;
      showToast('✅ Pilar «' + n + '» agregado a la parrilla');
    }
    var sel = leerPieza();
    llenarSelectsPieza(Object.assign({}, sel, { pilar: ya }));
    $('z-estado').value = sel.estado;
    $('z-pilar-nuevo').value = '';
  }

  // ── Archivos y comentarios de la pieza ──
  function fmtTam(b) { return b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round((b || 0) / 1024)) + ' KB'; }
  function nombreSeguro(n) { return String(n).replace(/[^a-zA-Z0-9._-]/g, '_').slice(-120); }
  function pintarAdjuntos(id) {
    var ads = adjuntos[id] || [], ed = editable();
    $('z-adjuntos').innerHTML = ads.length ? ads.map(function (a) {
      return '<div class="adjunto-item"><span>📎 ' + esc(a.nombre_original) + ' <span class="tag">' + esc(fmtTam(a.tamano_bytes)) + '</span> <span class="tag">' + esc(a.subido_por_nombre || '') + '</span></span>' +
        '<span class="mk-actions"><button class="btn-ver" data-act="adj-abrir" data-path="' + esc(a.storage_path) + '">Abrir</button>' +
        (ed ? '<button class="btn-danger" data-act="adj-eliminar" data-id="' + a.id + '" aria-label="Eliminar ' + esc(a.nombre_original) + '">🗑</button>' : '') + '</span></div>';
    }).join('') : '<div class="mk-sin">Sin archivos.</div>';
    $('z-subir-box').style.display = ed ? '' : 'none';
  }
  async function recargarAdjuntos() {
    var res = await fetchAll('mercadeo_parrilla_adjuntos', 'id,pieza_id,storage_path,nombre_original,tipo_mime,tamano_bytes,subido_por_nombre,creado_en', 'id',
      function (q) { return q.eq('parrilla_id', actual.id); });
    if (res.error) { fail('actualizar los archivos', res.error); return; }
    adjuntos = {};
    res.data.forEach(function (a) { (adjuntos[a.pieza_id] = adjuntos[a.pieza_id] || []).push(a); });
  }
  async function subirArchivos(files, input) {
    var id = piezaId;
    if (!id || !files.length) return;
    if ((adjuntos[id] || []).length + files.length > MAX_ADJ) { showToast('Una pieza admite hasta ' + MAX_ADJ + ' archivos', '#e74c3c'); input.value = ''; return; }
    input.disabled = true;
    $('z-adjuntos').insertAdjacentHTML('beforeend', '<div class="mk-sin" id="z-subiendo">Subiendo ' + files.length + ' archivo(s)…</div>');
    var ok = 0, errores = [];
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      if (f.size > MAX_ARCHIVO) { errores.push(f.name + ' (supera 25 MB)'); continue; }
      var path = 'parrilla_' + actual.id + '/pieza_' + id + '/' + Date.now() + '-' + i + '-' + nombreSeguro(f.name);
      var up = await _sb.storage.from('mercadeo-adjuntos').upload(path, f, { cacheControl: '3600', upsert: false });
      if (up.error) { errores.push(f.name + ' (' + errMsg(up.error) + ')'); continue; }
      var ins = await _sb.from('mercadeo_parrilla_adjuntos').insert({ pieza_id: id, parrilla_id: actual.id, storage_path: path, nombre_original: f.name, tipo_mime: f.type || null, tamano_bytes: f.size });
      if (ins.error) { await _sb.storage.from('mercadeo-adjuntos').remove([path]); errores.push(f.name + ' (' + errMsg(ins.error) + ')'); continue; }
      ok++;
    }
    input.value = '';
    input.disabled = false;
    await recargarAdjuntos();
    if (piezaId === id) { pintarAdjuntos(id); cargarBitacoraPieza(id); }
    renderVista();
    if (errores.length) showToast('No se pudo subir: ' + errores.join(', '), '#e74c3c');
    else if (ok) showToast('✅ ' + ok + ' archivo(s) adjuntado(s)');
  }
  async function abrirAdjunto(path) {
    var res = await _sb.storage.from('mercadeo-adjuntos').createSignedUrl(path, 3600);
    if (res.error || !res.data) { fail('abrir el archivo', res.error || { message: 'sin URL' }); return; }
    window.open(res.data.signedUrl, '_blank', 'noopener');
  }
  async function eliminarAdjunto(id) {
    var a = null;
    Object.keys(adjuntos).forEach(function (k) { adjuntos[k].forEach(function (x) { if (x.id === id) a = x; }); });
    if (!a || !confirm('¿Eliminar el archivo «' + a.nombre_original + '»?')) return;
    var res = await _sb.from('mercadeo_parrilla_adjuntos').delete().eq('id', id).select('id');
    if (res.error) { fail('eliminar el archivo', res.error); return; }
    if (!res.data || !res.data.length) { showToast('No se eliminó el archivo', '#e74c3c'); return; }
    await _sb.storage.from('mercadeo-adjuntos').remove([a.storage_path]);
    adjuntos[a.pieza_id] = (adjuntos[a.pieza_id] || []).filter(function (x) { return x.id !== id; });
    if (piezaId === a.pieza_id) { pintarAdjuntos(a.pieza_id); cargarBitacoraPieza(a.pieza_id); }
    renderVista();
  }
  async function cargarBitacoraPieza(id) {
    $('z-bitacora').innerHTML = '<div class="mk-sin">Cargando…</div>';
    var res = await _sb.from('mercadeo_parrilla_bitacora').select('*').eq('pieza_id', id).order('id', { ascending: false });
    if (piezaId !== id) return;
    if (res.error) { $('z-bitacora').innerHTML = '<div class="mk-warn">No se pudo cargar el historial: ' + esc(errMsg(res.error)) + '</div>'; return; }
    $('z-bitacora').innerHTML = res.data.length ? res.data.map(function (ev) { return bitHtml(ev, true); }).join('') : '<div class="mk-sin">Sin actividad registrada.</div>';
  }
  async function comentar(dePieza) {
    var campo = $(dePieza ? 'z-coment-txt' : 'h-coment-txt'), txt = campo.value.trim();
    if (!txt) { showToast('Escribe el comentario', '#e74c3c'); campo.focus(); return; }
    var res = await _sb.from('mercadeo_parrilla_bitacora').insert({ parrilla_id: actual.id, pieza_id: dePieza ? piezaId : null, tipo: 'comentario', detalle: { texto: txt } });
    if (res.error) { fail('comentar', res.error); return; }
    campo.value = '';
    if (dePieza) cargarBitacoraPieza(piezaId);
    else renderHistorial();
  }

  // ══════════════ Exportar ══════════════
  async function exportarExcel(btn) {
    btn.disabled = true;
    var txt = btn.textContent;
    btn.textContent = '⏳ Preparando…';
    try {
      await P.exportarExcel(actual, piezas.slice().sort(ordenPiezas), semanas, nombres);
      showToast('⬇ Parrilla descargada en Excel');
    } catch (err) {
      fail('exportar a Excel', err);
    } finally {
      btn.disabled = false;
      btn.textContent = txt;
    }
  }
  function exportarPdf() {
    try { P.verPdf(actual, piezas.slice().sort(ordenPiezas), semanas, nombres, perfil.nombre || perfil.email); }
    catch (err) { fail('generar el PDF', err); }
  }

  // ══════════════ Importar desde Excel ══════════════
  function abrirImportar() {
    importado = null; importArchivo = '';
    $('i-file').value = '';
    $('i-estado').innerHTML = '';
    $('i-previa').style.display = 'none';
    $('i-importar').disabled = true;
    $('i-importar').textContent = 'Importar';
    $('i-pie').textContent = '';
    $('i-pasadas').checked = false;
    MODAL.open('importar-overlay', 'i-file');
  }
  async function leerArchivoImport(file) {
    importado = null;
    $('i-previa').style.display = 'none';
    $('i-importar').disabled = true;
    if (!file) return;
    if (!/\.xlsx$/i.test(file.name)) {
      $('i-estado').innerHTML = '<div class="mk-flag">Solo se leen archivos <strong>.xlsx</strong>. Si el archivo es .xls (Excel antiguo) o de Google Sheets, ábrelo y guárdalo/descárgalo como .xlsx.</div>';
      return;
    }
    if (file.size > 15 * 1024 * 1024) { $('i-estado').innerHTML = '<div class="mk-flag">El archivo pesa más de 15 MB: no parece una parrilla.</div>'; return; }
    $('i-estado').innerHTML = '<div class="mk-sin">Leyendo el archivo…</div>';
    try {
      importado = await P.leerExcel(file);
      importArchivo = file.name;
    } catch (err) {
      $('i-estado').innerHTML = '<div class="mk-flag">No se pudo leer el archivo: ' + esc(err && err.message ? err.message : String(err)) + '</div>';
      return;
    }
    $('i-estado').innerHTML = '';
    $('i-empresa').innerHTML = '<option value="">Elige la empresa…</option>' + CAT.EMPRESAS.map(function (s) { return '<option value="' + s + '">' + esc(etiquetaEmpresa(s)) + '</option>'; }).join('');
    $('i-empresa').value = P.empresaDe([importado.titulo, importado.marca, file.name, importado.hoja].join(' '));
    $('i-mes').value = mesInput(P.sugerirMes(importado));
    pintarRedesChecks('i-redes', ['instagram', 'facebook'], 'i-red');
    $('i-previa').style.display = '';
    previsualizarImport();
  }
  function previsualizarImport() {
    if (!importado) return;
    var empresa = $('i-empresa').value, mesV = $('i-mes').value, mes = /^\d{4}-\d{2}$/.test(mesV) ? mesV + '-01' : null;
    var redes = marcados('i-red');
    var arm = mes ? P.armarFechas(importado, mes, equipo, redes.length ? redes : ['instagram']) : { piezas: [], semanas: [], pilares: [], avisos: ['Elige el mes.'] };
    // Mes ya pasado (p. ej. al pasar al panel las parrillas anteriores): opción de dar por publicadas las que estaban Listas o Programadas.
    var pasadas = arm.piezas.filter(function (z) { return z.fecha < hoy && (z.estado === 'lista' || z.estado === 'programada'); });
    $('i-pasadas-box').style.display = pasadas.length ? '' : 'none';
    $('i-pasadas-txt').textContent = 'Ya pasó su fecha: marcar como «Publicadas» las ' + pasadas.length + ' pieza(s) que en el Excel estaban Listas o Programadas ' +
      '(fecha de publicación = la de la pieza). Si no lo marcas, entran con su estado y figuran como atrasadas.';
    if (pasadas.length && $('i-pasadas').checked) pasadas.forEach(function (z) { z.estado = 'publicada'; z.publicada_fecha = z.fecha; });
    importado._arm = arm;
    var existe = empresa && mes && parrillas.filter(function (p) { return p.empresa === empresa && p.mes === mes; })[0];
    function linea(lbl, v) { return v ? '<div class="mk-kv"><span>' + esc(lbl) + '</span><span>' + esc(trunc(v, 160)) + '</span></div>' : ''; }
    $('i-resumen').innerHTML = '<h4>Lo que se encontró en «' + esc(importArchivo) + '» (hoja «' + esc(importado.hoja) + '»)</h4>' +
      linea('Título', importado.titulo) + linea('Marca', importado.marca) + linea('Estrategia', importado.estrategia) +
      linea('Sección permanente', importado.seccion) + linea('Audiencia', importado.audiencia) + linea('Productos clave', importado.productos) +
      '<div class="mk-kv"><span>Piezas que se importan</span><span>' + arm.piezas.length + '</span></div>' +
      '<div class="mk-kv"><span>Semanas con tema</span><span>' + arm.semanas.length + '</span></div>' +
      '<div class="mk-kv"><span>Pilares</span><span>' + esc(arm.pilares.join(', ') || '—') + '</span></div>';
    var avisos = importado.avisos.concat(arm.avisos);
    if (existe) avisos.unshift('Ya existe la parrilla de ' + etiquetaEmpresa(empresa) + ' de ' + P.mesTxt(mes) + ': elige otro mes o elimina esa parrilla primero.');
    if (!empresa) avisos.unshift('Elige la empresa (no se pudo deducir del archivo).');
    $('i-avisos').innerHTML = avisos.length ? '<div class="mk-flag pr-i-avisos"><strong>Revisa:</strong><ul>' + avisos.slice(0, 40).map(function (a) { return '<li>' + esc(a) + '</li>'; }).join('') +
      (avisos.length > 40 ? '<li>… y ' + (avisos.length - 40) + ' aviso(s) más.</li>' : '') + '</ul></div>' : '';
    $('i-body').innerHTML = arm.piezas.map(function (z) {
      var canal = P.etiqueta(CAT.CANALES, z.canal), est = P.etiqueta(CAT.ESTADOS, z.estado);
      return '<tr><td>' + z._fila + '</td><td>' + esc(P.fechaCorta(z.fecha)) + (z.hora ? ' ' + esc(z.hora) : '') + '</td>' +
        '<td>' + esc(canal) + (z._canalTexto && P.sinTildes(z._canalTexto) !== P.sinTildes(canal) ? '<div class="ef-help">«' + esc(z._canalTexto) + '»</div>' : '') + '</td>' +
        '<td>' + esc(trunc(z.tema, 90)) + '</td><td>' + esc(z.pilar || '') + '</td>' +
        '<td>' + esc(est) + (z._estadoTexto && P.sinTildes(z._estadoTexto) !== P.sinTildes(est) ? '<div class="ef-help">«' + esc(z._estadoTexto) + '»</div>' : '') + '</td></tr>';
    }).join('') || '<tr><td colspan="6" class="mk-sin">Ninguna pieza para importar con este mes.</td></tr>';
    var listo = puede && empresa && mes && !existe && arm.piezas.length && redes.length;
    $('i-importar').disabled = !listo;
    $('i-pie').textContent = listo ? 'Se crea la parrilla de ' + etiquetaEmpresa(empresa) + ' · ' + P.mesTxt(mes) + ' en borrador con ' + arm.piezas.length + ' pieza(s).' : '';
  }
  async function importarConfirmar() {
    if (!importado || !importado._arm || guardando) return;
    var empresa = $('i-empresa').value, mes = $('i-mes').value + '-01', arm = importado._arm, redes = marcados('i-red');
    guardando = true;
    $('i-importar').disabled = true;
    $('i-importar').textContent = '⏳ Importando…';
    var idNueva = null;
    try {
      var ins = await _sb.from('mercadeo_parrillas').insert({
        empresa: empresa, mes: mes, marca: importado.marca.slice(0, P.LIMITES.marca), estrategia: importado.estrategia.slice(0, P.LIMITES.estrategia),
        seccion_permanente: importado.seccion.slice(0, P.LIMITES.seccion), audiencia: importado.audiencia.slice(0, P.LIMITES.audiencia),
        productos_clave: importado.productos.slice(0, P.LIMITES.productos), redes: redes, pilares: arm.pilares,
      }).select('id').single();
      if (ins.error) throw ins.error;
      idNueva = ins.data.id;
      if (arm.semanas.length) {
        var rs = await _sb.from('mercadeo_parrilla_semanas').insert(arm.semanas.map(function (s) { return { parrilla_id: idNueva, lunes: s.lunes, tema: s.tema }; }));
        if (rs.error) throw rs.error;
      }
      var filas = arm.piezas.map(function (z) {
        var o = { parrilla_id: idNueva };
        Object.keys(z).forEach(function (k) { if (k.charAt(0) !== '_') o[k] = z[k]; });
        return o;
      });
      var rp = await _sb.from('mercadeo_parrilla_piezas').insert(filas);
      if (rp.error) throw rp.error;
      await _sb.from('mercadeo_parrilla_bitacora').insert({ parrilla_id: idNueva, tipo: 'comentario',
        detalle: { texto: '📥 Importada desde el archivo «' + importArchivo + '» (' + filas.length + ' piezas, ' + arm.semanas.length + ' temas de semana).' } });
      MODAL.close('importar-overlay');
      showToast('✅ Parrilla importada: ' + filas.length + ' piezas');
      await cargarLista(false);
      abrirParrilla(idNueva, true);
    } catch (err) {
      // Si la parrilla alcanzó a crearse, se borra para no dejarla a medias (es un borrador).
      if (idNueva) await _sb.from('mercadeo_parrillas').delete().eq('id', idNueva);
      if (err && err.code === '23505') showToast('Ya existe la parrilla de ' + etiquetaEmpresa(empresa) + ' de ' + P.mesTxt(mes) + ' (la creó alguien más)', '#e74c3c');
      else fail('importar la parrilla', err);
      $('i-importar').disabled = false;
    } finally {
      guardando = false;
      $('i-importar').textContent = 'Importar';
    }
  }

  // ══════════════ Eventos de la página ══════════════
  function volver() {
    history.pushState({}, '', location.pathname);
    mostrarLista();
    cargarLista(false);
  }
  var ACCIONES = {
    'reintentar': function () { location.reload(); },
    'reintentar-parrilla': function () { if (actual) abrirParrilla(actual.id, false); },
    'limpiar': function () { $('f-empresa').value = ''; $('f-anio').value = ''; $('f-estado').value = ''; renderLista(); },
    'volver': volver,
    'parrilla-abrir': function (id) { abrirParrilla(id, true); },
    'parrilla-nueva': function (id) {
      var p = id ? id.split('|') : [];
      abrirEncabezado('nuevo', p.length === 2 ? { empresa: p[0], mes: p[1] } : null);
    },
    'parrilla-duplicar': function (id) { var p = parrillas.filter(function (x) { return x.id === Number(id); })[0] || (actual && actual.id === Number(id) ? actual : null); if (p) abrirEncabezado('duplicar', p); },
    'parrilla-guardar': guardarEncabezado,
    'parrilla-eliminar': eliminarParrilla,
    'estado-parrilla': function (estado) { cambiarEstadoParrilla(estado); },
    'encabezado-editar': function () { abrirEncabezado('editar'); },
    'copiar-anterior': function (id) {
      var p = parrillas.filter(function (x) { return x.id === Number(id); })[0];
      if (p) { llenarEncabezado(p); showToast('Encabezado de ' + P.mesTxt(p.mes) + ' copiado: ajústalo y guarda'); }
    },
    'pilar-agregar': agregarPilar,
    'pilar-quitar': function (i) { encPilares.splice(Number(i), 1); pintarPilares(); },
    'vista': function (v) { vista = v; renderVista(); },
    'filtros-limpiar': function () { ['z-f-canal', 'z-f-estado', 'z-f-resp', 'z-f-buscar'].forEach(function (k) { $(k).value = ''; }); renderVista(); },
    'semana-editar': abrirSemana,
    'semana-guardar': guardarSemana,
    'pieza-abrir': function (id) { abrirPieza(Number(id)); },
    'pieza-nueva': function (id, el) { abrirPieza(null, { fecha: el.getAttribute('data-fecha') || null }); },
    'pieza-guardar': guardarPieza,
    'pieza-eliminar': eliminarPieza,
    'pieza-duplicar': duplicarPieza,
    'pilar-crear': crearPilarDesdePieza,
    'vista-previa': function () { previa($('z-previa').style.display === 'none'); },
    'copiar-copy': copiarCopy,
    'adj-abrir': function (id, el) { abrirAdjunto(el.getAttribute('data-path')); },
    'adj-eliminar': function (id) { eliminarAdjunto(Number(id)); },
    'comentar-pieza': function () { comentar(true); },
    'comentar-parrilla': function () { comentar(false); },
    'exportar-excel': function (id, el) { exportarExcel(el); },
    'exportar-pdf': exportarPdf,
    'importar': abrirImportar,
    'importar-confirmar': importarConfirmar,
    'cerrar-modal': function (id) { MODAL.close(id || MODAL.top()); },
  };

  document.addEventListener('click', function (e) {
    var el = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!el) return;
    // Un botón o enlace dentro de una fila clicable no abre la fila.
    if (el.tagName === 'TR' && e.target.closest('button, a')) return;
    var fn = ACCIONES[el.getAttribute('data-act')];
    if (fn) fn(el.getAttribute('data-id'), el, e);
  });

  ['f-empresa', 'f-anio', 'f-estado'].forEach(function (id) { $(id).addEventListener('change', renderLista); });
  ['z-f-canal', 'z-f-estado', 'z-f-resp'].forEach(function (id) { $(id).addEventListener('change', renderVista); });
  $('z-f-buscar').addEventListener('input', renderVista);
  $('p-empresa').addEventListener('change', actualizarCopiar);
  $('p-mes').addEventListener('change', actualizarCopiar);
  $('p-pilar-in').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); agregarPilar(); } });
  $('z-pilar').addEventListener('change', function () {
    var nuevo = this.value === '__nuevo';
    $('z-pilar-nuevo-box').style.display = nuevo ? '' : 'none';
    if (nuevo) $('z-pilar-nuevo').focus();
  });
  $('z-pilar-nuevo').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); crearPilarDesdePieza(); } });
  $('z-estado').addEventListener('change', actualizarPubFecha);
  $('z-texto').addEventListener('input', contarCopy);
  $('z-files').addEventListener('change', function () { subirArchivos(this.files, this); });
  $('i-file').addEventListener('change', function () { leerArchivoImport(this.files[0]); });
  ['i-empresa', 'i-mes', 'i-pasadas'].forEach(function (id) { $(id).addEventListener('change', previsualizarImport); });
  $('i-redes').addEventListener('change', previsualizarImport);
  MODAL.onClose = function (id) {
    if (id === 'pieza-overlay') { piezaId = null; piezaOrig = null; previa(false); }
    if (id === 'importar-overlay') importado = null;
  };
  window.addEventListener('popstate', function () {
    var id = Number(new URLSearchParams(location.search).get('parrilla'));
    [].slice.call(document.querySelectorAll('.overlay.show')).forEach(function (o) { MODAL.close(o.id); });
    if (id) abrirParrilla(id, false);
    else { mostrarLista(); cargarLista(false); }
  });

  // Actualización en vivo entre las personas del equipo (sin tocar lo que se esté escribiendo en un formulario abierto).
  function programarRecarga() {
    clearTimeout(recargaTimer);
    recargaTimer = setTimeout(function () {
      if (guardando) { programarRecarga(); return; }
      if (actual && actual.id && actual.estado !== 'cargando') recargarParrilla(actual.id, false);
      else if (!actual) cargarLista(false);
    }, 700);
  }
  try {
    _sb.channel('mercadeo-parrillas')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'mercadeo_parrillas' }, programarRecarga)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'mercadeo_parrilla_piezas' }, programarRecarga)
      .subscribe();
  } catch (e) { /* sin Realtime: queda la recarga al volver a la pestaña */ }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) programarRecarga(); });

  // Filas clicables: también con el teclado (Tab + Enter).
  document.addEventListener('keydown', function (e) {
    if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.matches && e.target.matches('tr.mk-click[data-act]')) { e.preventDefault(); e.target.click(); }
  });

  // Enlace directo ?parrilla=<id>: no se muestra la lista mientras carga.
  var param = Number(new URLSearchParams(location.search).get('parrilla'));
  if (param) actual = { id: param, estado: 'cargando' };
  var ok = await cargarLista(true);
  if (ok && param) abrirParrilla(param, false);
})();
