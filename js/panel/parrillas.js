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

  // ── Estado ──
  var parrillas = [], resumen = {}, piezasTodas = [];
  var equipo = [], nombres = {};
  var actual = null, piezas = [], semanas = {}, adjuntos = {};   // parrilla abierta
  var vista = 'semanas';
  var piezaId = null, piezaOrig = null, guardando = false;
  var encModo = null, encPilares = [];
  var semanaLunes = null;
  var importado = null, importArchivo = '';
  // Fase 2 (migración 0053): fichas de producto, productos clave de la parrilla, tareas del Tablero y calendario maestro.
  var fichas = [], fichaById = {}, ppTodas = [], fichasError = '';
  var productos = [], tareasPorPieza = {}, actividad = null, extrasError = '';
  var listaVista = 'parrillas', fichaEditId = null, rolPpId = null, encCopiarDe = null;
  var secPorEmp = {};   // nueva parrilla: sección permanente escrita por empresa (las demás, la de CAT.SECCION_PERMANENTE)
  var recargaTimer = null;
  // Calendario de todas las parrillas (pestaña «Calendario» de la lista): por mes o por semana.
  var calMes = null, calLunes = null, calModo = modoCalGuardado(), semanasTodas = [], semanasError = '';
  // Vista de los calendarios (el de todas las parrillas y el de cada parrilla) recordada en este navegador.
  function modoCalGuardado() {
    try { var m = localStorage.getItem('mk_parrillas_calendario_modo'); if (['mes', 'mes_semanas', 'semana'].indexOf(m) >= 0) return m; } catch (e) { /* sin localStorage */ }
    return 'mes';
  }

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
        fetchAll('mercadeo_parrilla_piezas', 'id,parrilla_id,estado,fecha,hora,tema,formato,publico,canal,pilar,redes,responsable,publicada_fecha', 'id'),
        _sb.rpc('list_equipo_mercadeo'),
        fetchAll('mercadeo_productos_ficha', '*', 'id'),
        fetchAll('mercadeo_parrilla_productos', 'id,parrilla_id,producto_id', 'id'),
        fetchAll('mercadeo_parrilla_semanas', 'id,parrilla_id,lunes,tema', 'id'),
      ]);
      if (rs[0].error) throw rs[0].error;
      if (rs[1].error) throw rs[1].error;
      parrillas = rs[0].data;
      piezasTodas = rs[1].data;
      // Las fichas son un complemento: si la consulta falla, la página sigue sin ellas y lo dice donde se usan.
      fichasError = rs[3].error ? errMsg(rs[3].error) : (rs[4].error ? errMsg(rs[4].error) : '');
      fichas = rs[3].error ? [] : rs[3].data;
      ppTodas = rs[4].error ? [] : rs[4].data;
      // Los temas de la semana solo se ven en el calendario por semana: si fallan, se dice ahí.
      semanasError = rs[5].error ? errMsg(rs[5].error) : '';
      semanasTodas = rs[5].error ? [] : rs[5].data;
      fichaById = {};
      fichas.forEach(function (f) { fichaById[f.id] = f; });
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
    if (primera) {
      $('estado-carga').style.display = 'none';
      rellenarFiltrosLista();
    }
    if (primera) { initIndicadores(); initCalendarioGeneral(); }
    if (!actual) {
      $('vista-lista').style.display = ''; renderLista();
      if (listaVista === 'indicadores') renderIndicadores();
      if (listaVista === 'calendario') renderCalendarioGeneral();
    }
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
    $('pl-cobertura').innerHTML = '<div class="card-head"><h3>¿Qué empresas ya tienen su parrilla?</h3>' +
      '<span class="pr-cob-ley"><span class="pr-cob-chip tiene">✓ Con parrilla (cualquier estado)</span><span class="pr-cob-chip falta">Sin parrilla</span></span></div>' +
      '<div class="pr-cob">' + meses.map(function (mes, i) {
      return '<div class="pr-cob-fila"><span class="pr-cob-mes">' + (i ? 'Próximo mes' : 'Este mes') + ' · <strong>' + esc(P.mesTxt(mes)) + '</strong></span><span class="pr-cob-chips">' +
        empresas.map(function (s) {
          var p = parrillas.filter(function (x) { return x.empresa === s && x.mes === mes; })[0];
          if (p) {
            // Verde = ya tiene parrilla (también en borrador); el punto lleva el color de su estado.
            return '<button class="pr-cob-chip tiene" data-act="parrilla-abrir" data-id="' + p.id + '" title="Abrir la parrilla">' +
              '<span class="pr-cob-punto" style="background:' + CAT.ESTADO_P_COLOR[p.estado] + '"></span>✓ ' +
              esc(etiquetaEmpresa(s)) + ' · ' + esc(CAT.ESTADO_P[p.estado]) + '</button>';
          }
          return puede
            ? '<button class="pr-cob-chip falta" data-act="parrilla-nueva" data-id="' + s + '|' + mes + '" title="Crear la parrilla de ' + esc(etiquetaEmpresa(s)) + ' para ' + esc(P.mesTxt(mes)) + '">' + esc(etiquetaEmpresa(s)) + ' · sin parrilla ＋</button>'
            : '<span class="pr-cob-chip falta">' + esc(etiquetaEmpresa(s)) + ' · sin parrilla</span>';
        }).join('') + '</span></div>';
    }).join('') + '</div>';
  }

  function mostrarLista() {
    actual = null; piezas = []; semanas = {}; adjuntos = {}; productos = []; tareasPorPieza = {}; actividad = null;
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
    productos = []; tareasPorPieza = {}; actividad = null; $('pr-productos').innerHTML = '';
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
    await cargarExtras(id);
    if (!actual || actual.id !== id) return false;
    $('pr-carga').style.display = 'none';
    $('pr-cuerpo').style.display = '';
    renderParrilla();
    if (piezaId && MODAL.isOpen('pieza-overlay')) { pintarAdjuntos(piezaId); if (piezaOrig) pintarTarea(piezaOrig); }
    return true;
  }

  // Productos clave (con su ficha), tareas del Tablero de las piezas y actividad del calendario maestro. Si algo falla, la parrilla
  // se muestra igual y el aviso sale en la sección afectada.
  async function cargarExtras(id) {
    var ids = piezas.map(function (z) { return z.id; });
    var rs = await Promise.all([
      _sb.from('mercadeo_parrilla_productos').select('id,parrilla_id,producto_id,rol').eq('parrilla_id', id).order('id', { ascending: true }),
      ids.length ? fetchAll('mercadeo_tareas', 'id,titulo,estado,parrilla_pieza_id,responsables,fecha_limite', 'id', function (q) { return q.in('parrilla_pieza_id', ids); })
        : Promise.resolve({ data: [] }),
      actual.actividad_id ? _sb.from('mercadeo_actividades').select('id,nombre,en_calendario,estado').eq('id', actual.actividad_id).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    extrasError = '';
    productos = rs[0].error ? [] : rs[0].data;
    if (rs[0].error) extrasError = errMsg(rs[0].error);
    tareasPorPieza = {};
    // Por pieza, la tarea abierta o entregada más reciente (una cancelada o rechazada solo si no hay otra).
    (rs[1].error ? [] : rs[1].data).forEach(function (t) {
      var ya = tareasPorPieza[t.parrilla_pieza_id];
      var vale = function (x) { return x.estado !== 'cancelada' && x.estado !== 'rechazada'; };
      if (!ya || (vale(t) && !vale(ya)) || (vale(t) === vale(ya) && t.id > ya.id)) tareasPorPieza[t.parrilla_pieza_id] = t;
    });
    if (rs[1].error) extrasError = extrasError || errMsg(rs[1].error);
    actividad = rs[2].error ? null : rs[2].data;
  }

  function renderParrilla() {
    document.title = 'Parrilla ' + etiquetaEmpresa(actual.empresa) + ' · ' + P.mesTxt(actual.mes) + ' — Mercadeo';
    $('pr-titulo').innerHTML = chipEmpresa(actual.empresa) + ' Parrilla de ' + esc(P.mesTxt(actual.mes));
    $('pr-estado').innerHTML = estadoParBadge(actual.estado);
    renderAcciones();
    renderEncabezado();
    renderProductos();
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
    var vacio = !a.estrategia && !a.seccion_permanente && !a.audiencia && !a.productos_clave && !(a.pilares || []).length;
    var aprob = '';
    if (a.aprobada_por_nombre) aprob += '✔ Aprobada por <strong>' + esc(a.aprobada_por_nombre) + '</strong> el ' + esc(fmtDateTime(a.aprobada_en));
    if (a.cerrada_por_nombre) aprob += (aprob ? ' · ' : '') + '🔒 Cerrada por <strong>' + esc(a.cerrada_por_nombre) + '</strong> el ' + esc(fmtDateTime(a.cerrada_en));
    $('pr-encabezado').innerHTML =
      '<div class="card-head"><h3>Encabezado del mes</h3>' + (editable() ? '<button class="btn-secondary pr-btn" data-act="encabezado-editar">✏️ Editar encabezado</button>' : '') + '</div>' +
      (vacio && editable() ? '<div class="pr-enc-vacio">Aún sin encabezado: agrega la estrategia, la sección permanente, la audiencia y los pilares de contenido del mes.</div>' : '') +
      '<div class="pr-enc-grid">' +
        (a.marca ? kv('Marca', esc(a.marca)) : '') + kv('Sección permanente', esc(a.seccion_permanente)) +
        kv('Audiencia', esc(a.audiencia)) + kv('Productos clave', esc(a.productos_clave)) +
        kv('Estrategia', esc(a.estrategia), true) +
        kv('Redes', redes) + kv('Pilares de contenido', pilares) +
      '</div>' +
      '<div class="pr-enc-pie">' + (aprob ? '<div>' + aprob + '</div>' : '') + calendarioHtml(a) + auditoriaHtml(a) + '</div>';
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
      if (fb && P.sinTildes([z.tema, z.texto, P.captionPlano(z.caption), z.pilar, z.formato, z.publico, z.objetivo].join(' ')).indexOf(fb) < 0) return false;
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
      (z.link_publicacion ? '<a class="pr-mini" href="' + esc(z.link_publicacion) + '" target="_blank" rel="noopener noreferrer" title="Abrir la publicación">🔗 Ver</a>' : '') +
      (tareaAbierta(tareasPorPieza[z.id]) ? '<a class="pr-mini" href="mercadeo.html?tarea=' + tareasPorPieza[z.id].id + '" title="Tarea en el Tablero: ' +
        esc(CAT.TAREA_T[tareasPorPieza[z.id].estado] || '') + '">🗂️ #' + tareasPorPieza[z.id].id + '</a>' : '');
    return '<tr class="pr-fila mk-click c-' + esc(z.canal) + (z.estado === 'descartada' ? ' descartada' : '') + (atr ? ' atrasada' : '') + '" tabindex="0" data-act="pieza-abrir" data-id="' + z.id + '">' +
      '<td class="pr-c-fecha"><strong>' + esc(P.fechaCorta(z.fecha)) + '</strong>' + (z.hora ? '<div class="ef-help">' + esc(hhmm(z.hora)) + '</div>' : '') +
        (atr ? '<div class="pr-atrasada">⚠ Atrasada</div>' : '') + '</td>' +
      '<td class="pr-c-canal">' + canalChip(z.canal) + '<div class="pr-redes">' + redesTxt(z.redes) + '</div></td>' +
      '<td class="pr-c-tema"><div class="pr-tema">' + esc(z.tema) + '</div>' + (z.pilar ? '<span class="pr-pilar">' + esc(z.pilar) + '</span>' : '') + '</td>' +
      '<td class="pr-c-formato">' + esc(z.formato) + '</td>' +
      '<td class="pr-c-publico">' + esc(z.publico) + '</td>' +
      '<td class="pr-c-objetivo"><div class="pr-clamp">' + esc(z.objetivo) + '</div></td>' +
      '<td class="pr-c-copy"><div class="pr-clamp pr-clamp-4">' + (z.texto ? P.copyHtml(z.texto) : '<span class="mk-sin">Sin copy</span>') + '</div>' +
        (z.caption ? '<div class="pr-cap-mini"><span class="pr-cap-tag">Caption</span><div class="pr-clamp">' + P.captionHtml(z.caption) + '</div></div>' : '') + '</td>' +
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
      '<th class="pr-c-copy">Copy / texto · caption</th><th class="pr-c-estado">Estado</th></tr></thead><tbody>' + filas + '</tbody></table></div></div>' +
      (piezas.length ? '' : '<div class="pr-ayuda">' + (ed ? 'Agrega la primera pieza con «➕ Nueva pieza» o con «➕ Pieza» en la semana que corresponda.' : 'Esta parrilla aún no tiene piezas.') + '</div>');
  }

  // ── Calendario de la parrilla abierta ──
  // Las mismas tres vistas que el calendario de todas las parrillas (Mes · Mes y semana · Semana; la elegida se recuerda para los
  // dos, `calModo`), pero solo con su mes y con las piezas de los filtros de la parrilla. Como todas son de la misma empresa, el
  // color es el del canal. El clic abre la pieza; quien edita agrega una pieza con «＋» en un día y pone el tema de la semana.
  var pcLunes = null;   // semana elegida (vistas «Semana» y «Mes y semana»)
  function renderCalendario(lista) {
    var sems = P.semanasDelMes(actual.mes);
    if (!sems.some(function (s) { return s.lunes === pcLunes; })) pcLunes = (sems.filter(function (s) { return s.lunes === P.lunesDe(hoy); })[0] || sems[0]).lunes;
    var ordenada = lista.slice().sort(function (a, b) {
      var ha = hhmm(a.hora) || '99', hb = hhmm(b.hora) || '99';
      return a.fecha !== b.fecha ? (a.fecha < b.fecha ? -1 : 1) : ha !== hb ? (ha < hb ? -1 : 1) : a.id - b.id;
    });
    var porDia = {};
    ordenada.forEach(function (z) { (porDia[z.fecha] = porDia[z.fecha] || []).push(z); });
    var cMes = { lista: ordenada, porDia: porDia, emps: {}, fe: actual.empresa };
    var modos = [['mes', 'Mes', 'El mes en una cuadrícula'], ['mes_semanas', 'Mes y semana', 'El mes arriba y, debajo, la semana que elijas con la pieza completa'],
      ['semana', 'Semana', 'Una semana con la pieza completa']];
    var barra = '<div class="pr-calg-modo" role="group" aria-label="Ver por mes, mes y semana, o por semana">' + modos.map(function (m) {
      return '<button type="button"' + (calModo === m[0] ? ' class="active" aria-pressed="true"' : ' aria-pressed="false"') + ' data-act="pc-modo" data-id="' + m[0] + '" title="' + esc(m[2]) + '">' + m[1] + '</button>';
    }).join('') + '</div>';
    var cabMes = '<div class="card-head"><h3>' + esc(P.mesTxt(actual.mes)) + ' <span class="pr-calg-res">· ' + resumenCal(cMes) + '</span></h3>' + barra + '</div>';
    var html;
    if (calModo === 'semana') html = '<div class="card">' + cabSemanaPc(cMes, sems, barra) + htmlSemanaPc(cMes, pcLunes) + leyendaPc() + '</div>';
    else if (calModo === 'mes_semanas') {
      html = '<div class="card pr-calmw-mes">' + cabMes + '<div class="pr-calmw-ayuda">Clic en un día para ver su semana abajo.</div>' + htmlMesPc(cMes, pcLunes, true) + leyendaPc() + '</div>' +
        '<div class="card pr-calmw-sem" id="pc-semana-det">' + cabSemanaPc(cMes, sems, '') + htmlSemanaPc(cMes, pcLunes) + '</div>';
    } else html = '<div class="card">' + cabMes + htmlMesPc(cMes, null, false) + leyendaPc() + '</div>';
    $('pr-calendario').innerHTML = html;
  }
  // Cuadrícula del mes con la franja del tema de cada semana. selLunes: la semana resaltada; elegir: el clic en un día la elige
  // para el detalle de abajo («Mes y semana») en vez de abrir la vista «Semana».
  function htmlMesPc(c, selLunes, elegir) {
    var ini = actual.mes, fin = P.finDeMes(actual.mes), ed = editable(), act = elegir ? 'pc-semana-sel' : 'pc-semana';
    var html = '<div class="pr-cal' + (elegir ? ' pr-cal-elegir' : '') + '">' + DOW_CORTO.map(function (d) { return '<div class="pr-cal-dow">' + d + '</div>'; }).join('');
    P.semanasDelMes(actual.mes).forEach(function (s) {
      var tema = semanas[s.lunes] ? semanas[s.lunes].tema : '', sel = s.lunes === selLunes, rango = P.rangoTxt(s.lunes, sumarDias(s.lunes, 6));
      if (tema) html += '<div class="pr-cal-sem"><strong>Semana ' + s.n + '</strong> — ' + esc(tema) + '</div>';
      for (var i = 0; i < 7; i++) {
        var d = sumarDias(s.lunes, i), fuera = d < ini || d > fin, zs = c.porDia[d] || [];
        html += '<div class="pr-cal-dia' + (fuera ? ' fuera' : '') + (d === hoy ? ' hoy' : '') + (zs.length ? '' : ' vacio') + (sel ? ' sel' : '') + '"' +
          (elegir ? ' data-act="pc-semana-sel" data-id="' + s.lunes + '"' : '') + '>' +
          '<div class="pr-cal-num"><button type="button" class="pr-calg-dianum" data-act="' + act + '" data-id="' + s.lunes + '"' + (elegir && sel ? ' aria-current="true"' : '') +
          ' title="' + (elegir ? 'Ver abajo la semana del ' : 'Ver la semana del ') + esc(rango) + '"><span class="pr-cal-dnom">' + esc(P.fechaCorta(d).split(' ')[0]) + ' </span>' + Number(d.slice(8)) + '</button></div>' +
          zs.map(function (z) {
            return '<button class="pr-cal-chip' + (z.estado === 'descartada' ? ' descartada' : '') + (atrasada(z) ? ' atrasada' : '') + '" data-act="pieza-abrir" data-id="' + z.id + '" style="--c:' + (CAT.CANAL_COLOR[z.canal] || '#4a5568') + '"' +
              ' title="' + esc(tipPiezaPc(z)) + '"><i style="background:' + (CAT.ESTADO_COLOR[z.estado] || '#a0aec0') + '"></i><span>' + (z.hora ? esc(hhmm(z.hora)) + ' ' : '') + esc(z.tema) + '</span></button>';
          }).join('') +
          (!fuera && ed ? '<button class="pr-cal-add" data-act="pieza-nueva" data-fecha="' + d + '" aria-label="Agregar una pieza el ' + esc(P.fechaCorta(d)) + '">＋</button>' : '') +
          '</div>';
      }
    });
    return html + '</div>';
  }
  // Encabezado de la semana elegida: rango, resumen, ‹ Anterior / Siguiente › (sin salir del mes de la parrilla) y el tema.
  function cabSemanaPc(cMes, sems, barra) {
    var idx = sems.map(function (s) { return s.lunes; }).indexOf(pcLunes), s = sems[idx], fin = sumarDias(pcLunes, 6);
    var zs = cMes.lista.filter(function (z) { return z.fecha >= pcLunes && z.fecha <= fin; });
    var tema = semanas[pcLunes] ? semanas[pcLunes].tema : '', ed = editable();
    return '<div class="card-head"><h3>Semana ' + s.n + ' · ' + esc(rangoSemana(pcLunes, fin)) + ' <span class="pr-calg-res">· ' + resumenCal({ lista: zs, emps: {}, fe: actual.empresa }) + '</span></h3>' +
      '<span class="pr-calmw-nav"><button type="button" class="btn-secondary pr-btn" data-act="pc-semana-mover" data-id="-1"' + (idx > 0 ? '' : ' disabled') + '>‹ Anterior</button>' +
      '<button type="button" class="btn-secondary pr-btn" data-act="pc-semana-mover" data-id="1"' + (idx < sems.length - 1 ? '' : ' disabled') + '>Siguiente ›</button>' + barra + '</span></div>' +
      '<div class="pr-calw-temas"><span class="pr-calw-temas-t">Tema de la semana:</span>' + (tema ? '<span>' + esc(tema) + '</span>' : '<span class="mk-sin">Sin tema</span>') +
        (ed ? '<button type="button" class="btn-secondary pr-btn pr-calw-tema-btn" data-act="semana-editar" data-id="' + pcLunes + '">✏️ ' + (tema ? 'Tema' : 'Poner tema') + '</button>' : '') + '</div>';
  }
  // Siete columnas con la pieza completa; los días que no son del mes de la parrilla salen en gris.
  function htmlSemanaPc(c, lunes) {
    var ini = actual.mes, fin = P.finDeMes(actual.mes), ed = editable(), html = '<div class="pr-calw">';
    for (var i = 0; i < 7; i++) {
      var d = sumarDias(lunes, i), fuera = d < ini || d > fin, zs = c.porDia[d] || [];
      html += '<div class="pr-calw-dia' + (fuera ? ' fuera' : '') + (d === hoy ? ' hoy' : '') + (zs.length ? '' : ' vacio') + '">' +
        '<div class="pr-calw-cab">' + DOW_CORTO[i] + ' <strong>' + Number(d.slice(8)) + '</strong> ' + MES_CORTO[Number(d.slice(5, 7)) - 1] + (d === hoy ? ' · hoy' : '') + '</div>' +
        (zs.length ? zs.map(tarjetaPc).join('') : '<div class="pr-calw-sin">' + (fuera ? 'Otro mes' : '—') + '</div>') +
        (!fuera && ed ? '<button type="button" class="pr-calw-add" data-act="pieza-nueva" data-fecha="' + d + '" aria-label="Agregar una pieza el ' + esc(P.fechaCorta(d)) + '">＋ Pieza</button>' : '') +
        '</div>';
    }
    return html + '</div>';
  }
  function tarjetaPc(z) {
    var atr = atrasada(z);
    var redes = (z.redes || []).map(function (r) { var x = CAT.REDES.filter(function (y) { return y[0] === r; })[0]; return x ? x[2] : r; }).join(' · ');
    return '<button class="pr-calw-card pr-calw-canal' + (z.estado === 'descartada' ? ' descartada' : '') + (atr ? ' atrasada' : '') + '" data-act="pieza-abrir" data-id="' + z.id + '"' +
      ' style="--c:' + (CAT.CANAL_COLOR[z.canal] || '#4a5568') + '" title="' + esc(tipPiezaPc(z)) + '">' +
      '<span class="pr-calw-top"><b>' + esc(P.etiqueta(CAT.CANALES, z.canal)) + '</b>' + (z.hora ? '<span>' + esc(hhmm(z.hora)) + '</span>' : '') + '</span>' +
      '<span class="pr-calw-tema">' + esc(z.tema) + '</span>' +
      ((z.formato || z.pilar) ? '<span class="pr-calw-meta">' + esc([z.formato, z.pilar].filter(Boolean).join(' · ')) + '</span>' : '') +
      (redes ? '<span class="pr-calw-meta">' + esc(redes) + '</span>' : '') +
      (z.responsable ? '<span class="pr-calw-meta">👤 ' + esc(nombreDe(z.responsable)) + '</span>' : '') +
      '<span class="pr-calw-est"><i style="background:' + (CAT.ESTADO_COLOR[z.estado] || '#a0aec0') + '"></i>' + esc(P.etiqueta(CAT.ESTADOS, z.estado)) +
        (atr ? ' · <em>atrasada</em>' : '') + '</span></button>';
  }
  function tipPiezaPc(z) {
    return P.etiqueta(CAT.CANALES, z.canal) + ' · ' + P.etiqueta(CAT.ESTADOS, z.estado) + (z.hora ? ' · ' + hhmm(z.hora) : '') + (atrasada(z) ? ' · atrasada' : '') + ' — ' + z.tema;
  }
  function leyendaPc() {
    return '<div class="pr-cal-ley">' + CAT.CANALES.map(function (c) { return '<span><i style="background:' + CAT.CANAL_COLOR[c[0]] + '"></i>' + esc(c[1]) + '</span>'; }).join('') +
      '<span class="pr-cal-ley-sep">Punto = estado:</span>' +
      CAT.ESTADOS.map(function (e) { return '<span><b style="background:' + CAT.ESTADO_COLOR[e[0]] + '"></b>' + esc(e[1]) + '</span>'; }).join('') +
      '<span class="pr-cal-ley-sep">Borde rojo = atrasada</span></div>';
  }
  function cambiarModoPc(m) {
    if (m === calModo || ['mes', 'mes_semanas', 'semana'].indexOf(m) < 0) return;
    calModo = m;
    try { localStorage.setItem('mk_parrillas_calendario_modo', m); } catch (e) { /* sin localStorage: no se recuerda */ }
    if (calMes) pintarModoCal();   // los botones del calendario de todas las parrillas
    renderVista();
  }
  // Elegir la semana (clic en un día, o ‹ › sin salir del mes). irSemana: además pasa a la vista «Semana».
  function elegirSemanaPc(lunes, desplazar, irSemana) {
    if (!P.semanasDelMes(actual.mes).some(function (s) { return s.lunes === lunes; })) return;
    pcLunes = lunes;
    if (irSemana && calModo !== 'semana') { cambiarModoPc('semana'); return; }
    renderVista();
    var det = $('pc-semana-det');
    if (desplazar && det && det.getBoundingClientRect().top > window.innerHeight - 140) det.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
    publico: 'público', objetivo: 'objetivo', texto: 'copy', caption: 'caption', responsable: 'responsable', link_publicacion: 'link', publicada_fecha: 'fecha de publicación',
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
      case 'pieza_estado': return (enPieza ? 'Estado' : 'Pieza' + pieza) + ': <strong>' + esc(P.etiqueta(CAT.ESTADOS, d.de)) + '</strong> → <strong>' + esc(P.etiqueta(CAT.ESTADOS, d.a)) + '</strong>' +
        (d.desde_tarea ? ' <span class="ef-help">(al mover la tarea <a href="mercadeo.html?tarea=' + encodeURIComponent(d.desde_tarea) + '">#' + esc(d.desde_tarea) + '</a> en el Tablero)</span>' : '');
      case 'pieza_datos': return 'Modificó ' + (enPieza ? '' : 'la pieza' + pieza + ': ') + cambiosTxt(d.cambios);
      case 'pieza_eliminada': return '🗑 Eliminó la pieza' + pieza + ' (' + esc(P.fechaCorta(d.fecha)) + ' · ' + esc(P.etiqueta(CAT.ESTADOS, d.estado)) + ')';
      case 'adjunto_agregado': return '📎 Adjuntó «' + esc(d.nombre) + '»' + (enPieza ? '' : ' a la pieza' + pieza);
      case 'adjunto_eliminado': return 'Eliminó el archivo «' + esc(d.nombre) + '»' + (enPieza ? '' : ' de la pieza' + pieza);
      case 'producto':
        return '🧪 ' + ({ agregado: 'Agregó el producto clave', quitado: 'Quitó el producto clave', rol: 'Cambió el rol del producto' }[d.accion] || 'Producto') + ' «' + esc(d.nombre) + '»';
      case 'tarea_creada':
        return '🗂️ Creó la tarea <a href="mercadeo.html?tarea=' + encodeURIComponent(d.tarea_id) + '"><strong>#' + esc(d.tarea_id) + '</strong></a> en el Tablero' + (enPieza ? '' : ' para la pieza' + pieza);
      case 'calendario':
        return '📅 Entró al calendario maestro del CRM como <a href="crm.html#actividades">«' + esc(d.nombre) + '»</a>';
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

  // ══════════════ Formato y público: listas con «Otro» (CAT.FORMATOS / CAT.PUBLICOS) ══════════════
  // Se guarda el texto de la opción o el escrito en «Otro». Un valor guardado que no está en la lista se muestra como «Otro» con su texto.
  function pintarFormato(valor) {
    var v = String(valor || '').trim(), opc = P.formatoOpcion(v);
    $('z-formato').innerHTML = '<option value="">Sin definir</option>' + CAT.FORMATOS.map(function (g) {
      return '<optgroup label="' + esc(g[0]) + '">' + g[1].map(function (o) { return '<option value="' + esc(o) + '">' + esc(o) + '</option>'; }).join('') + '</optgroup>';
    }).join('') + '<option value="__otro">Otro…</option>';
    $('z-formato').value = v ? (opc || '__otro') : '';
    $('z-formato-otro').value = v && !opc ? v : '';
    actualizarFormatoOtro();
  }
  function actualizarFormatoOtro() { $('z-formato-otro').style.display = $('z-formato').value === '__otro' ? '' : 'none'; }
  function leerFormato() {
    var v = $('z-formato').value;
    return v === '__otro' ? $('z-formato-otro').value.replace(/\s+/g, ' ').trim() : v;
  }
  function pintarPublico(cont, otroId, clase, valor) {
    var pp = P.publicoPartes(valor);
    $(cont).innerHTML = CAT.PUBLICOS.map(function (o) {
      return '<label><input type="checkbox" class="' + clase + '" value="' + esc(o) + '"' + (pp.marcados.indexOf(o) >= 0 ? ' checked' : '') + '> ' + esc(o) + '</label>';
    }).join('') + '<label><input type="checkbox" class="' + clase + '-otro" data-otro="' + otroId + '"' + (pp.otro ? ' checked' : '') + '> Otro</label>';
    $(otroId).value = pp.otro;
    $(otroId).style.display = pp.otro ? '' : 'none';
  }
  function leerPublico(clase, otroId) {
    var otro = document.querySelector('.' + clase + '-otro');
    return P.publicoTexto(marcados(clase), otro && otro.checked ? $(otroId).value : '');
  }
  function otroSinTexto(clase, otroId) {
    var otro = document.querySelector('.' + clase + '-otro');
    return !!(otro && otro.checked && !$(otroId).value.trim());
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
    pintarPublico('p-audiencia', 'p-audiencia-otro', 'p-aud', p.audiencia);
    $('p-productos').value = p.productos_clave || '';
    pintarRedesChecks('p-redes', p.redes && p.redes.length ? p.redes : ['instagram', 'facebook'], 'p-red');
    encPilares = (p.pilares || []).slice();
    pintarPilares();
  }

  // Modos: 'nuevo' (una o varias empresas con casillas: una parrilla por empresa), 'duplicar' (una empresa, lista) y 'editar'.
  // La marca ya no se diligencia: solo aparece al editar una parrilla que la trae (p. ej. importada del Excel); el Excel y el
  // PDF usan el nombre de la empresa cuando no hay marca.
  function abrirEncabezado(modo, base) {
    encModo = modo;
    encCopiarDe = modo === 'duplicar' && base ? base.id : null;
    secPorEmp = {};
    var nuevo = modo === 'nuevo';
    $('p-empresa').innerHTML = '<option value="">Elige la empresa…</option>' + CAT.EMPRESAS.map(function (s) { return '<option value="' + s + '">' + esc(etiquetaEmpresa(s)) + '</option>'; }).join('');
    $('p-empresa').disabled = modo === 'editar';
    $('p-mes').disabled = modo === 'editar';
    $('p-empresa-box').style.display = nuevo ? 'none' : '';
    $('p-empresas-box').style.display = nuevo ? '' : 'none';
    $('p-seccion-box').style.display = nuevo ? 'none' : '';
    $('p-secciones').style.display = nuevo ? '' : 'none';
    $('p-marca-box').style.display = modo === 'editar' && actual.marca ? '' : 'none';
    $('p-guardar').textContent = 'Guardar';
    $('p-mes-help').textContent = modo !== 'editar' ? 'Una parrilla por empresa y mes.' : 'La empresa y el mes no se cambian (crea otra parrilla).';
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
      $('p-mes').value = mesInput(base && base.mes || P.mesSiguiente(hoy.slice(0, 7) + '-01'));
      llenarEncabezado({});
      pintarEmpresas(base && base.empresa ? [base.empresa] : []);
      $('parrilla-aud').textContent = '';
    }
    actualizarCopiar();
    var foco = 'p-seccion';
    if (nuevo) {
      var marc = empresasMarcadas(), libre = document.querySelector('#p-empresas .p-emp:not(:disabled)');
      foco = marc.length ? 'p-sec-' + marc[0] : libre ? libre.id : 'p-mes';
    }
    MODAL.open('parrilla-overlay', foco);
  }

  // Sección permanente de la empresa elegida en la lista (duplicar; CAT.SECCION_PERMANENTE). Solo reemplaza lo que no
  // escribió la persona: el campo vacío o la sección de otra empresa que se puso sola. Lo escrito a mano no se toca.
  function seccionPorEmpresa() {
    if (encModo !== 'duplicar') return;
    var actualTxt = P.sinTildes($('p-seccion').value.trim());
    var puesta = !actualTxt || Object.keys(CAT.SECCION_PERMANENTE).some(function (k) { return P.sinTildes(CAT.SECCION_PERMANENTE[k]) === actualTxt; });
    if (puesta) $('p-seccion').value = CAT.SECCION_PERMANENTE[$('p-empresa').value] || '';
  }

  // ── Nueva parrilla: varias empresas ──
  // Casillas de empresa; la que ya tiene su parrilla en el mes elegido queda deshabilitada («ya tiene»).
  function empresasMarcadas() { return marcados('p-emp'); }
  function pintarEmpresas(marcar) {
    var mes = /^\d{4}-\d{2}$/.test($('p-mes').value) ? $('p-mes').value + '-01' : '';
    var sel = marcar || empresasMarcadas();
    $('p-empresas').innerHTML = CAT.EMPRESAS.map(function (s) {
      var ya = !!mes && parrillas.some(function (p) { return p.empresa === s && p.mes === mes; });
      return '<label class="pr-emp-op' + (ya ? ' ya' : '') + '"' + (ya ? ' title="Ya tiene su parrilla de ' + esc(P.mesTxt(mes)) + '"' : '') + '>' +
        '<input type="checkbox" class="p-emp" id="p-emp-' + s + '" value="' + s + '"' + (!ya && sel.indexOf(s) >= 0 ? ' checked' : '') + (ya ? ' disabled' : '') + '> ' +
        '<span class="sigla-badge sigla-' + s + '">' + esc(etiquetaEmpresa(s)) + '</span>' + (ya ? '<small>ya tiene</small>' : '') + '</label>';
    }).join('');
    empresasCambiaron();
  }
  // Tras marcar/desmarcar o cambiar de mes: secciones, ayuda, texto del botón y «Copiar el encabezado».
  function empresasCambiaron() {
    var emps = empresasMarcadas(), n = emps.length;
    var mes = /^\d{4}-\d{2}$/.test($('p-mes').value) ? ' de ' + P.mesTxt($('p-mes').value + '-01') : '';
    pintarSecciones(emps);
    $('p-empresas-help').textContent = n > 1
      ? 'Se crearán ' + n + ' parrillas' + mes + ', una por empresa. Cada una lleva la sección permanente de su empresa; lo demás del encabezado se copia igual a todas y luego se ajusta en cada una.'
      : 'Puedes marcar varias: se crea una parrilla por empresa, todas del mismo mes.';
    $('p-guardar').textContent = n > 1 ? 'Crear ' + n + ' parrillas' : 'Guardar';
    actualizarCopiar();
  }
  // Sección permanente de cada empresa marcada: la de CAT.SECCION_PERMANENTE, salvo que la persona la haya cambiado (secPorEmp).
  function seccionDe(emp) { return Object.prototype.hasOwnProperty.call(secPorEmp, emp) ? secPorEmp[emp] : (CAT.SECCION_PERMANENTE[emp] || ''); }
  function pintarSecciones(emps) {
    $('p-secciones').innerHTML = !emps.length
      ? '<div style="grid-column:1/-1"><span class="ef-label">Sección permanente</span><div class="ef-help">Marca la empresa para ver su sección permanente.</div></div>'
      : emps.map(function (s) {
        return '<div><label class="ef-label" for="p-sec-' + s + '">Sección permanente' + (emps.length > 1 ? ' · <span class="sigla-badge sigla-' + s + '">' + esc(etiquetaEmpresa(s)) + '</span>' : '') + '</label>' +
          '<input class="ef p-sec" id="p-sec-' + s + '" data-emp="' + s + '" maxlength="300" autocomplete="off" value="' + esc(seccionDe(s)) + '" placeholder="p. ej. Rompiendo Mitos del Agro"></div>';
      }).join('');
  }

  // «Copiar el encabezado de la última parrilla» (solo al crear y con UNA empresa marcada): la anterior de esa empresa.
  function actualizarCopiar() {
    var box = $('p-copiar-box');
    var emps = encModo === 'nuevo' ? empresasMarcadas() : [];
    if (emps.length !== 1) { box.style.display = 'none'; return; }
    var ant = anteriorDe(emps[0], /^\d{4}-\d{2}$/.test($('p-mes').value) ? $('p-mes').value + '-01' : null);
    box.style.display = ant ? '' : 'none';
    if (ant) {
      $('p-copiar').setAttribute('data-id', ant.id);
      $('p-copiar-help').textContent = 'Trae estrategia, sección, audiencia, productos, redes y pilares de ' + P.mesTxt(ant.mes) + '.';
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
    pintarSugeridos();
  }
  function pintarSugeridos() {
    var sug = CAT.PILARES_SUGERIDOS.filter(function (x) { return !encPilares.some(function (y) { return P.sinTildes(y) === P.sinTildes(x); }); });
    $('p-pilares-sug').innerHTML = sug.length && encPilares.length < 30 ? '<span class="ef-help">Sugeridos:</span> ' + sug.map(function (x) {
      return '<button type="button" class="pr-sug" data-act="pilar-sugerido" data-id="' + esc(x) + '">＋ ' + esc(x) + '</button>';
    }).join('') : '';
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
    var d = {
      estrategia: $('p-estrategia').value.trim(), seccion_permanente: $('p-seccion').value.trim(),
      audiencia: leerPublico('p-aud', 'p-audiencia-otro'), productos_clave: $('p-productos').value.trim(), redes: marcados('p-red'), pilares: encPilares.slice(),
    };
    if ($('p-marca-box').style.display !== 'none') d.marca = $('p-marca').value.trim();   // solo al editar una parrilla que ya la trae
    return d;
  }

  async function guardarEncabezado() {
    if (guardando) return;
    // Un pilar escrito y sin «Agregar» también cuenta.
    if ($('p-pilar-in').value.trim()) agregarPilar();
    var d = leerEncabezado();
    if (!d.redes.length) { showToast('Marca al menos una red social', '#e74c3c'); return; }
    if (otroSinTexto('p-aud', 'p-audiencia-otro')) { showToast('Escribe la otra audiencia o desmarca «Otro»', '#e74c3c'); $('p-audiencia-otro').focus(); return; }
    guardando = true;
    $('p-guardar').disabled = true;
    try {
      if (encModo === 'editar') {
        var cambios = {};
        Object.keys(d).forEach(function (k) {
          var a = d[k], b = actual[k];
          if (k === 'audiencia' && P.publicoNormal(a) === P.publicoNormal(b)) return;   // mismo contenido, escrito distinto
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
      // Nueva: una parrilla por empresa marcada (todas del mismo mes, en UN insert: si una falla no se crea ninguna). Duplicar: la de la lista.
      var varias = encModo === 'nuevo';
      var emps = varias ? empresasMarcadas() : ($('p-empresa').value ? [$('p-empresa').value] : []), mesV = $('p-mes').value;
      if (!emps.length) {
        showToast(varias ? 'Marca al menos una empresa' : 'Elige la empresa', '#e74c3c');
        var primera = varias ? document.querySelector('#p-empresas .p-emp:not(:disabled)') : $('p-empresa');
        if (primera) primera.focus();
        return;
      }
      if (!/^\d{4}-\d{2}$/.test(mesV)) { showToast('Elige el mes', '#e74c3c'); $('p-mes').focus(); return; }
      var mes = mesV + '-01';
      var nombres = function (l) { return l.map(etiquetaEmpresa).join(', '); };
      var ya = emps.filter(function (e) { return parrillas.some(function (p) { return p.empresa === e && p.mes === mes; }); });
      if (ya.length) { showToast('Ya existe la parrilla de ' + nombres(ya) + ' de ' + P.mesTxt(mes) + ': ábrela desde la lista', '#e74c3c'); return; }
      var filas = emps.map(function (e) {
        return Object.assign({ empresa: e, mes: mes }, d, varias ? { seccion_permanente: seccionDe(e).trim() } : {});
      });
      var ins = await _sb.from('mercadeo_parrillas').insert(filas).select('*');
      if (ins.error) {
        if (ins.error.code === '23505') {
          showToast(emps.length > 1 ? 'Alguna de esas empresas ya tiene su parrilla de ' + P.mesTxt(mes) + ' (la creó alguien más): no se creó ninguna; recarga la lista'
            : 'Ya existe la parrilla de ' + etiquetaEmpresa(emps[0]) + ' de ' + P.mesTxt(mes) + ' (la creó alguien más): recarga la lista', '#e74c3c');
        } else fail(emps.length > 1 ? 'crear las parrillas' : 'crear la parrilla', ins.error);
        return;
      }
      var creadas = ins.data || [];
      if (!creadas.length) { showToast('No se creó la parrilla (¿sin permiso?)', '#e74c3c'); return; }
      MODAL.close('parrilla-overlay');
      // Los productos clave copiados solo entran en la parrilla de su misma empresa (copiarProductos filtra por empresa).
      if (encCopiarDe) for (var ci = 0; ci < creadas.length; ci++) await copiarProductos(encCopiarDe, creadas[ci]);
      await cargarLista(false);
      if (creadas.length === 1) {
        showToast('✅ Parrilla creada');
        abrirParrilla(creadas[0].id, true);
      } else {
        showToast('✅ ' + creadas.length + ' parrillas creadas de ' + P.mesTxt(mes) + ': ' + nombres(emps));
      }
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
    var nueva = !z && !opciones.base;
    var b = z || opciones.base || porDefectoPieza();
    var ed = editable();
    llenarSelectsPieza(b);
    var fecha = b.fecha || opciones.fecha || (hoy >= actual.mes && hoy <= P.finDeMes(actual.mes) ? hoy : actual.mes);
    $('z-fecha').min = actual.mes; $('z-fecha').max = P.finDeMes(actual.mes);
    $('z-fecha').value = fecha;
    $('z-hora').value = hhmm(b.hora);
    pintarRedesChecks('z-redes', b.redes && b.redes.length ? b.redes : (actual.redes || ['instagram']), 'z-red');
    $('z-tema').value = b.tema || '';
    pintarFormato(b.formato);
    pintarPublico('z-publico', 'z-publico-otro', 'z-pub', b.publico);
    $('z-objetivo').value = b.objetivo || '';
    $('z-texto').value = b.texto || '';
    pintarCaption(b.caption || '', ed);
    $('z-link').value = z ? (z.link_publicacion || '') : '';
    $('z-pubfecha').max = hoy;
    $('z-pubfecha').value = z && z.publicada_fecha ? z.publicada_fecha : (fecha < hoy ? fecha : hoy);
    $('pieza-titulo').textContent = z ? (P.fechaCorta(z.fecha) + ' · ' + trunc(z.tema, 70)) : (opciones.base ? '⧉ Pieza duplicada (sin guardar)' : '➕ Nueva pieza');
    $('pieza-meta').innerHTML = esc(etiquetaEmpresa(actual.empresa) + ' · ' + P.mesTxt(actual.mes)) + (z ? ' · ' + estadoBadge(z.estado) : '');
    $('z-aviso').innerHTML = actual.estado === 'cerrada'
      ? '<div class="mk-flag">🔒 La parrilla está cerrada: la pieza es de solo consulta. Reábrela para modificarla.</div>'
      : (z && atrasada(z) ? '<div class="mk-flag">⚠ La fecha de esta pieza ya pasó y no está publicada: publícala, cámbiale la fecha o márcala como «Descartada».</div>' : '') +
        (nueva && ed ? avisoPorDefecto(b) : '');
    $('z-publico-ayuda').style.display = nueva && ed && b.publico ? '' : 'none';
    pintarContextoTema();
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
    pintarFichasRef();
    if (z) {
      pintarTarea(z);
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

  // Pieza nueva: lo que se toma del encabezado de la parrilla. Redes (las de la parrilla), público objetivo (su audiencia) y, si la
  // parrilla tiene un solo pilar, ese pilar. Lo demás (tema, formato, objetivo, copy) es propio de cada pieza: el tema trae como
  // sugerencias los productos clave y la sección permanente, y debajo el tema de la semana de la fecha elegida.
  function porDefectoPieza() {
    var pil = actual.pilares || [];
    return { redes: (actual.redes || []).slice(), publico: actual.audiencia || '', pilar: pil.length === 1 ? pil[0] : '' };
  }
  function avisoPorDefecto(b) {
    var de = ['las redes'];
    if (b.publico) de.push('el público objetivo (audiencia)');
    if (b.pilar) de.push('el pilar (es el único)');
    return '<div class="pr-prellenado">📋 Tomado del encabezado de la parrilla: ' + de.join(', ').replace(/, ([^,]*)$/, ' y $1') + '. Ajústalo si esta pieza es distinta.</div>';
  }
  function pintarContextoTema() {
    var f = $('z-fecha').value, partes = [], sug = [];
    var lunes = /^\d{4}-\d{2}-\d{2}$/.test(f) ? P.lunesDe(f) : null;
    var s = lunes ? P.semanasDelMes(actual.mes).filter(function (x) { return x.lunes === lunes; })[0] : null;
    if (s && semanas[lunes] && semanas[lunes].tema) partes.push('<b>Tema de la semana ' + s.n + ':</b> ' + esc(semanas[lunes].tema));
    if (actual.seccion_permanente) { partes.push('<b>Sección permanente:</b> ' + esc(actual.seccion_permanente)); sug.push(actual.seccion_permanente); }
    // Productos clave: el texto del encabezado (o, si no hay, las fichas del mes); como sugerencias, las fichas y cada parte del texto.
    var prods = productosConFicha().filter(function (x) { return x.activo; }).map(function (x) { return x.nombre; });
    var txt = (actual.productos_clave || '').trim();
    if (txt || prods.length) partes.push('<b>Productos clave:</b> ' + esc(txt || prods.join(', ')));
    var vistos = {};
    sug = prods.concat(txt.split(/\s*[+,;]\s*/), sug).filter(function (x) {
      var k = P.sinTildes(x.trim());
      if (!k || vistos[k]) return false;
      vistos[k] = true;
      return true;
    }).map(function (x) { return x.trim(); });
    $('z-tema-sug').innerHTML = sug.map(function (x) { return '<option value="' + esc(x) + '"></option>'; }).join('');
    $('z-tema-ayuda').innerHTML = partes.join(' · ');
    $('z-tema-ayuda').style.display = partes.length ? '' : 'none';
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

  // ── Caption: editor de texto enriquecido (migración 0054) ──
  // Se guarda como texto con marcas (**negrita**, *cursiva*, «• »): P.captionDeDom lo lee del editor y P.captionHtml lo vuelve a
  // pintar escapado. Nunca se guarda ni se pega HTML ajeno: lo pegado pasa por la misma conversión.
  var EMOJIS = ['🌱', '🌿', '🌾', '🍃', '🌳', '🌽', '☕', '🍅', '🥑', '🍓', '🍌', '🥔', '💧', '☀️', '🌦️', '🐝', '🚜', '👨‍🌾', '👩‍🌾', '🧪',
    '🔬', '📈', '💪', '✅', '✨', '⭐', '🔥', '👉', '👇', '📍', '📞', '📲', '💬', '🛒', '🤝', '🙌', '👏', '😊', '❤️', '💚'];
  var capRango = null;   // última selección dentro del editor: los botones de la barra la usan aunque se pulsen con el teclado
  function capEl() { return $('z-caption'); }
  // Por el atributo (isContentEditable da false mientras el modal está oculto).
  function capEditable() { return capEl().getAttribute('contenteditable') === 'true'; }
  function enCaption(n) { var el = capEl(); return !!n && (n === el || el.contains(n)); }
  function leerCaption() { return P.captionDeDom(capEl()); }
  function pintarCaption(md, ed) {
    var el = capEl();
    el.innerHTML = P.captionHtml(md, true);
    el.contentEditable = ed ? 'true' : 'false';
    el.setAttribute('aria-readonly', ed ? 'false' : 'true');
    $('z-caption-barra').style.display = ed ? '' : 'none';
    $('z-caption-box').classList.toggle('solo-lectura', !ed);
    emojis(false);
    capRango = null;
    contarCaption();
  }
  function contarCaption() {
    var md = leerCaption(), n = P.captionPlano(md).length, max = P.LIMITES.caption;
    capEl().classList.toggle('vacio', !md && capEditable());
    $('z-caption-ct').innerHTML = (md ? n + ' caracteres' : (capEditable() ? '' : '<span class="mk-sin">Sin caption</span>')) +
      (n > 2200 ? ' · <span class="mk-warn" style="display:inline">Instagram admite hasta 2.200 caracteres en el texto de una publicación</span>' : '') +
      (md.length > max ? ' · <span class="mk-warn" style="display:inline">Supera el máximo de ' + max.toLocaleString('es-CO') + ' caracteres (contando el formato): así no se puede guardar</span>' : '');
    estadoBarra();
  }
  function estadoBarra() {
    var sel = window.getSelection(), dentro = sel && sel.rangeCount && enCaption(sel.anchorNode);
    ['bold', 'italic'].forEach(function (c) {
      var b = document.querySelector('#z-caption-barra [data-rte="' + c + '"]'), on = false;
      if (dentro) { try { on = document.queryCommandState(c); } catch (_e) { on = false; } }
      b.classList.toggle('on', !!on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  // Devuelve el foco al editor con la última selección (o el cursor al final si nunca se tocó).
  function capFoco() {
    var el = capEl(), sel = window.getSelection(), r = capRango;
    el.focus();
    if (!r || !enCaption(r.startContainer) || !enCaption(r.endContainer)) {
      r = document.createRange();
      r.selectNodeContents(el);
      r.collapse(false);
    }
    sel.removeAllRanges();
    sel.addRange(r);
  }
  // Pone o quita «• » al inicio del párrafo donde está el cursor.
  function capVineta() {
    var sel = window.getSelection();
    if (!sel.rangeCount || !enCaption(sel.anchorNode)) return;
    if (sel.modify) {
      var movio = true;
      sel.collapseToStart();
      try { sel.modify('move', 'backward', 'paragraphboundary'); } catch (_e) { try { sel.modify('move', 'backward', 'lineboundary'); } catch (_e2) { movio = false; } }
      if (movio) {
        try { sel.modify('extend', 'forward', 'character'); sel.modify('extend', 'forward', 'character'); } catch (_e3) { /* sin extender */ }
        if (sel.toString() === '• ') { document.execCommand('delete', false, null); return; }
        sel.collapseToStart();
      }
    }
    document.execCommand('insertText', false, '• ');
  }
  function capComando(c) {
    if (!editable() || !capEditable()) return;
    if (c === 'emojis') { emojis($('z-caption-emojis').style.display === 'none'); return; }
    capFoco();
    try { document.execCommand('styleWithCSS', false, false); } catch (_e) { /* navegador sin la opción */ }
    if (c === 'bold' || c === 'italic') document.execCommand(c, false, null);
    else if (c === 'limpiar') document.execCommand('removeFormat', false, null);
    else if (c === 'vineta') capVineta();
    contarCaption();
  }
  function emojis(on) {
    var box = $('z-caption-emojis');
    if (on && !box.innerHTML) {
      box.innerHTML = EMOJIS.map(function (e) { return '<button type="button" data-emoji="' + esc(e) + '" aria-label="Insertar ' + esc(e) + '">' + esc(e) + '</button>'; }).join('');
    }
    box.style.display = on ? '' : 'none';
    $('z-caption-emojis-btn').setAttribute('aria-expanded', on ? 'true' : 'false');
  }
  function insertarEmoji(e) {
    if (!editable() || !capEditable()) return;
    capFoco();
    document.execCommand('insertText', false, e);
    contarCaption();
  }
  // Pegar: lo copiado de Word, Google Docs o una página conserva solo texto, negrita, cursiva y saltos de línea.
  function capPegar(dt) {
    var html = dt ? dt.getData('text/html') : '', t = dt ? dt.getData('text/plain') : '';
    if (html) {
      var md = P.captionDeDom(new DOMParser().parseFromString(html, 'text/html').body, true);
      if (md) { document.execCommand('insertHTML', false, P.captionHtml(md)); contarCaption(); return; }
    }
    if (t) { document.execCommand('insertText', false, t.replace(/\r\n?/g, '\n')); contarCaption(); }
  }
  async function copiarCaption() {
    var t = P.captionPlano(leerCaption());
    if (!t) { showToast('No hay caption para copiar', '#e67e22'); return; }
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
    showToast('📋 Caption copiado, listo para pegar en la red social');
  }

  function leerPieza() {
    var estado = $('z-estado').value, pil = $('z-pilar').value;
    return {
      fecha: $('z-fecha').value, hora: $('z-hora').value || null, canal: $('z-canal').value, redes: marcados('z-red'),
      tema: $('z-tema').value.trim(), pilar: pil && pil !== '__nuevo' ? pil : null,
      formato: leerFormato(), publico: leerPublico('z-pub', 'z-publico-otro'), objetivo: $('z-objetivo').value.trim(), texto: $('z-texto').value.trim(),
      caption: leerCaption(), estado: estado, responsable: $('z-resp').value || null, link_publicacion: $('z-link').value.trim() || null,
      publicada_fecha: estado === 'publicada' ? ($('z-pubfecha').value || hoy) : null,
    };
  }
  function validarPieza(d) {
    if (!d.fecha || d.fecha < actual.mes || d.fecha > P.finDeMes(actual.mes)) return ['La fecha debe estar dentro de ' + P.mesTxt(actual.mes), 'z-fecha'];
    if (d.tema.length < 3) return ['Escribe el producto / tema (al menos 3 caracteres)', 'z-tema'];
    if (!d.redes.length) return ['Marca al menos una red social', 'z-redes'];
    if ($('z-formato').value === '__otro' && !d.formato) return ['Escribe el formato o elige uno de la lista', 'z-formato-otro'];
    if (otroSinTexto('z-pub', 'z-publico-otro')) return ['Escribe el otro público o desmarca «Otro»', 'z-publico-otro'];
    if (d.caption.length > P.LIMITES.caption) return ['El caption es demasiado largo: máximo ' + P.LIMITES.caption.toLocaleString('es-CO') + ' caracteres (contando el formato)', 'z-caption'];
    if (CAT.CON_COPY.indexOf(d.estado) >= 0 && !d.texto) return ['Escribe el copy antes de pasar la pieza a «' + P.etiqueta(CAT.ESTADOS, d.estado) + '»', 'z-texto'];
    if (d.estado === 'publicada' && d.publicada_fecha > hoy) return ['La fecha de publicación no puede ser futura', 'z-pubfecha'];
    if (d.link_publicacion && !/^https?:\/\/\S+$/i.test(d.link_publicacion)) return ['El link debe empezar por https:// (cópialo de la publicación)', 'z-link'];
    return null;
  }
  function igual(k, a, b) {
    if (k === 'publico') return P.publicoNormal(a) === P.publicoNormal(b);
    if (k === 'caption') return P.captionCanon(a) === P.captionCanon(b);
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
        var mNueva = ins.data.responsable ? await refrescarTareas(ins.data, null, true) : '';
        renderParrilla();
        showToast('✅ Pieza agregada' + mNueva, mNueva.indexOf('⚠') >= 0 ? '#e67e22' : '');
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
      var antes = tareasPorPieza[res.data.id];
      piezas = piezas.map(function (z) { return z.id === res.data.id ? res.data : z; }).sort(ordenPiezas);
      // El responsable y el estado mueven la tarea del Tablero en la BD (0053, 0056): se relee para mostrarla al día.
      var m = 'responsable' in cambios || 'estado' in cambios ? await refrescarTareas(res.data, antes, 'responsable' in cambios) : '';
      MODAL.close('pieza-overlay');
      renderParrilla();
      showToast('✅ Pieza guardada' + m, m.indexOf('⚠') >= 0 ? '#e67e22' : '');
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

  // ══════════════ Calendario maestro (migración 0053) ══════════════
  function calendarioHtml(a) {
    if (CAT.HOLDING.indexOf(a.empresa) < 0) {
      return '<div class="pr-cal-info">📅 ' + esc(etiquetaEmpresa(a.empresa)) + ' no está en el calendario maestro del CRM: las tareas de sus piezas cuentan como fuera de calendario.</div>';
    }
    if (actividad) {
      var en = actividad.en_calendario && actividad.estado !== 'cancelada';
      return '<div class="pr-cal-info' + (en ? ' ok' : '') + '">📅 ' + (en ? 'En el calendario maestro del CRM' : 'Actividad del CRM, fuera del calendario hasta que la parrilla se vuelva a aprobar') +
        ': <a href="crm.html#actividades">' + esc(actividad.nombre) + '</a>' + (en ? ' · las tareas de diseño de sus piezas cuentan como «Calendario aprobado».' : '') + '</div>';
    }
    if (a.actividad_id) return '';
    return '<div class="pr-cal-info">📅 Al aprobarla entra al calendario maestro del CRM y las tareas de diseño de sus piezas cuentan como «Calendario aprobado».</div>';
  }

  // ══════════════ Productos clave del mes (fichas, migración 0053) ══════════════
  function productosConFicha() {
    return productos.map(function (pp) {
      var f = fichaById[pp.producto_id] || {};
      return { id: pp.id, producto_id: pp.producto_id, nombre: f.nombre || ('Ficha #' + pp.producto_id), tipo: f.tipo || '', registro_ica: f.registro_ica || '',
        composicion: f.composicion || '', beneficios: f.beneficios || '', dosis: f.dosis || '', rol: pp.rol || '', activo: f.activo !== false };
    });
  }
  function fichaDato(lbl, v) {
    return v ? '<div class="pr-prod-dato"><span>' + esc(lbl) + '</span><div class="pr-clamp" title="' + esc(v) + '">' + esc(v) + '</div></div>' : '';
  }
  function renderProductos() {
    var ed = editable(), lista = productosConFicha(), usados = {};
    productos.forEach(function (pp) { usados[pp.producto_id] = true; });
    var disp = fichas.filter(function (f) { return f.empresa === actual.empresa && f.activo && !usados[f.id]; })
      .sort(function (a, b) { return a.nombre.localeCompare(b.nombre); });
    var add = ed && !fichasError ? '<span class="pr-prod-add"><select class="ef" id="pp-sel" aria-label="Ficha del producto a agregar"><option value="">' +
        (disp.length ? 'Elige una ficha…' : 'No hay más fichas activas de ' + esc(etiquetaEmpresa(actual.empresa))) + '</option>' +
        disp.map(function (f) { return '<option value="' + f.id + '">' + esc(f.nombre) + (f.registro_ica ? ' · ' + esc(f.registro_ica) : '') + '</option>'; }).join('') +
        '</select><button class="btn-primary sm" data-act="pp-agregar"' + (disp.length ? '' : ' disabled') + '>➕ Agregar</button></span>' : '';
    var cuerpo;
    if (fichasError || extrasError) cuerpo = '<div class="mk-warn" style="padding:10px 18px">No se pudieron cargar los productos clave: ' + esc(fichasError || extrasError) + '</div>';
    else if (!lista.length) {
      cuerpo = '<div class="pr-prod-vacio">' + (ed ? 'Sin productos clave. Agrega las fichas de los productos que se trabajan este mes (si no existen, créalas en «Fichas…»): ' +
        'quedan a mano al escribir el copy, entran al brief de las tareas y salen en el Excel y el PDF.' : 'Sin productos clave.') + '</div>';
    } else {
      cuerpo = '<div class="pr-prods">' + lista.map(function (x) {
        return '<div class="pr-prod"><div class="pr-prod-h"><strong>' + esc(x.nombre) + '</strong>' + (x.registro_ica ? ' <span class="kb-chip">' + esc(x.registro_ica) + '</span>' : '') +
          (x.activo ? '' : ' <span class="kb-chip warn">Ficha desactivada</span>') + '</div>' +
          (x.tipo ? '<div class="pr-prod-tipo">' + esc(x.tipo) + '</div>' : '') +
          fichaDato('Composición', x.composicion) + fichaDato('Modo de acción / beneficios', x.beneficios) + fichaDato('Dosis', x.dosis) +
          '<div class="pr-prod-rol"><b>Rol este mes:</b> ' + (x.rol ? esc(x.rol) : '<span class="mk-sin">sin definir</span>') + '</div>' +
          (ed ? '<div class="mk-actions pr-prod-acc"><button class="btn-secondary pr-btn" data-act="pp-rol" data-id="' + x.id + '">✏️ Rol</button>' +
            '<button class="btn-secondary pr-btn" data-act="pp-quitar" data-id="' + x.id + '" aria-label="Quitar ' + esc(x.nombre) + '">✕ Quitar</button></div>' : '') +
          '</div>';
      }).join('') + '</div>';
    }
    $('pr-productos').innerHTML = '<div class="card-head"><h3>🧪 Productos clave del mes <span style="font-weight:400;color:#718096">(' + lista.length + ')</span></h3>' +
      '<div class="mk-actions pr-prod-tools">' + add + '<button class="btn-secondary pr-btn" data-act="fichas-abrir" data-id="' + esc(actual.empresa) + '">🧪 Fichas de ' + esc(etiquetaEmpresa(actual.empresa)) + '…</button></div></div>' + cuerpo;
  }
  async function agregarProducto() {
    var id = Number($('pp-sel').value);
    if (!id) { showToast('Elige la ficha del producto', '#e67e22'); $('pp-sel').focus(); return; }
    var res = await _sb.from('mercadeo_parrilla_productos').insert({ parrilla_id: actual.id, producto_id: id }).select('*').single();
    if (res.error) { fail('agregar el producto', res.error); return; }
    productos.push(res.data);
    ppTodas.push({ id: res.data.id, parrilla_id: actual.id, producto_id: id });
    renderProductos();
    abrirRol(res.data.id);
  }
  function abrirRol(id) {
    var pp = productos.filter(function (x) { return x.id === Number(id); })[0];
    if (!pp) return;
    rolPpId = pp.id;
    $('rol-meta').textContent = (fichaById[pp.producto_id] || {}).nombre + ' · ' + etiquetaEmpresa(actual.empresa) + ' · ' + P.mesTxt(actual.mes);
    $('rol-txt').value = pp.rol || '';
    MODAL.open('rol-overlay', 'rol-txt');
  }
  async function guardarRol() {
    var pp = productos.filter(function (x) { return x.id === rolPpId; })[0];
    if (!pp) { MODAL.close('rol-overlay'); return; }
    var t = $('rol-txt').value.trim();
    if (t === (pp.rol || '')) { MODAL.close('rol-overlay'); return; }
    var res = await _sb.from('mercadeo_parrilla_productos').update({ rol: t }).eq('id', pp.id).select('*').maybeSingle();
    if (res.error) { fail('guardar el rol', res.error); return; }
    if (!res.data) { showToast('No se guardó el rol (¿sin permiso?)', '#e74c3c'); return; }
    pp.rol = res.data.rol;
    MODAL.close('rol-overlay');
    renderProductos();
    showToast('✅ Rol del producto guardado');
  }
  async function quitarProducto(id) {
    var pp = productos.filter(function (x) { return x.id === Number(id); })[0];
    if (!pp) return;
    if (!confirm('¿Quitar «' + ((fichaById[pp.producto_id] || {}).nombre || '') + '» de los productos clave de este mes?\n\nLa ficha sigue en el catálogo.')) return;
    var res = await _sb.from('mercadeo_parrilla_productos').delete().eq('id', pp.id).select('id');
    if (res.error) { fail('quitar el producto', res.error); return; }
    if (!res.data || !res.data.length) { showToast('No se quitó el producto', '#e74c3c'); return; }
    productos = productos.filter(function (x) { return x.id !== pp.id; });
    ppTodas = ppTodas.filter(function (x) { return x.id !== pp.id; });
    renderProductos();
  }
  // Al duplicar una parrilla (o copiar la anterior) también se copian sus productos clave con su rol, si las fichas siguen activas.
  async function copiarProductos(deId, aParrilla) {
    var res = await _sb.from('mercadeo_parrilla_productos').select('producto_id,rol').eq('parrilla_id', deId).order('id', { ascending: true });
    if (res.error) { showToast('La parrilla se creó, pero no se pudieron copiar sus productos clave: ' + errMsg(res.error), '#e67e22'); return; }
    var filas = (res.data || []).filter(function (x) { var f = fichaById[x.producto_id]; return f && f.activo && f.empresa === aParrilla.empresa; })
      .map(function (x) { return { parrilla_id: aParrilla.id, producto_id: x.producto_id, rol: x.rol || '' }; });
    if (!filas.length) return;
    var ins = await _sb.from('mercadeo_parrilla_productos').insert(filas);
    if (ins.error) showToast('La parrilla se creó, pero no se pudieron copiar sus productos clave: ' + errMsg(ins.error), '#e67e22');
  }

  // ══════════════ Catálogo de fichas ══════════════
  function opcionesEmpresas(conTodas) {
    return (conTodas ? '<option value="">Todas</option>' : '') + CAT.EMPRESAS.map(function (s) { return '<option value="' + s + '">' + esc(etiquetaEmpresa(s)) + '</option>'; }).join('');
  }
  function usoFicha(id) {
    var vistos = {};
    ppTodas.forEach(function (x) { if (x.producto_id === id) vistos[x.parrilla_id] = true; });
    return Object.keys(vistos).length;
  }
  function abrirFichas(empresa) {
    $('fx-empresa').innerHTML = opcionesEmpresas(true);
    $('fx-empresa').value = empresa && CAT.EMPRESAS.indexOf(empresa) >= 0 ? empresa : '';
    $('fx-f-empresa').innerHTML = opcionesEmpresas(false);
    cerrarFormFicha();
    renderFichas();
    MODAL.open('fichas-overlay', 'fx-buscar');
  }
  function renderFichas() {
    $('fx-estado').innerHTML = fichasError ? '<div class="mk-warn" style="margin-bottom:8px">No se pudieron cargar las fichas: ' + esc(fichasError) + '</div>' : '';
    var fe = $('fx-empresa').value, fb = P.sinTildes($('fx-buscar').value.trim()), inact = $('fx-inactivas').checked;
    var lista = fichas.filter(function (f) {
      return (!fe || f.empresa === fe) && (inact || f.activo) &&
        (!fb || P.sinTildes([f.nombre, f.registro_ica, f.tipo, f.composicion, f.beneficios].join(' ')).indexOf(fb) >= 0);
    }).sort(function (a, b) { return CAT.EMPRESAS.indexOf(a.empresa) - CAT.EMPRESAS.indexOf(b.empresa) || a.nombre.localeCompare(b.nombre); });
    $('fx-body').innerHTML = lista.length ? lista.map(function (f) {
      var uso = usoFicha(f.id);
      return '<tr' + (f.activo ? '' : ' class="pr-inactiva"') + '><td><strong>' + esc(f.nombre) + '</strong>' + (f.dosis ? '<div class="ef-help">Dosis: ' + esc(trunc(f.dosis, 80)) + '</div>' : '') + '</td>' +
        '<td>' + chipEmpresa(f.empresa) + '</td>' +
        '<td>' + esc(trunc(f.tipo, 90)) + (f.registro_ica ? '<div class="ef-help">' + esc(f.registro_ica) + '</div>' : '') + '</td>' +
        '<td><div class="pr-clamp" title="' + esc(f.composicion) + '">' + esc(f.composicion) + '</div></td>' +
        '<td>' + (uso ? uso + (uso === 1 ? ' parrilla' : ' parrillas') : '<span class="mk-sin">sin usar</span>') + '</td>' +
        '<td>' + (f.activo ? badge('Activa', '#27ae60') : badge('Desactivada', '#a0aec0')) + '</td>' +
        '<td><div class="mk-actions">' + (puede
          ? '<button class="btn-ver" data-act="ficha-editar" data-id="' + f.id + '">Editar</button>' +
            '<button class="btn-secondary pr-btn" data-act="ficha-activar" data-id="' + f.id + '">' + (f.activo ? 'Desactivar' : 'Activar') + '</button>' +
            (uso ? '' : '<button class="btn-danger" data-act="ficha-eliminar" data-id="' + f.id + '" aria-label="Eliminar la ficha ' + esc(f.nombre) + '">🗑</button>')
          : '<button class="btn-ver" data-act="ficha-ver" data-id="' + f.id + '">Ver</button>') + '</div></td></tr>';
    }).join('') : '<tr><td colspan="7" class="mk-sin">' + (fichas.length ? 'Ninguna ficha coincide.' :
      'Aún no hay fichas. Crea la primera con «➕ Nueva ficha» o impórtalas con la hoja de productos del Excel de la parrilla.') + '</td></tr>';
  }
  function abrirFormFicha(id) {
    var f = id ? fichaById[Number(id)] : null;
    fichaEditId = f ? f.id : null;
    $('fx-form-titulo').textContent = f ? (puede ? 'Editar ficha: ' : 'Ficha: ') + f.nombre : 'Nueva ficha';
    $('fx-f-empresa').value = f ? f.empresa : ($('fx-empresa').value || (actual && actual.empresa && CAT.EMPRESAS.indexOf(actual.empresa) >= 0 ? actual.empresa : CAT.EMPRESAS[0]));
    $('fx-f-empresa').disabled = !puede || !!(f && usoFicha(f.id));
    $('fx-f-nombre').value = f ? f.nombre : '';
    $('fx-f-tipo').value = f ? f.tipo : '';
    $('fx-f-ica').value = f ? f.registro_ica : '';
    $('fx-f-comp').value = f ? f.composicion : '';
    $('fx-f-benef').value = f ? f.beneficios : '';
    $('fx-f-dosis').value = f ? f.dosis : '';
    $('fx-f-activo').checked = f ? !!f.activo : true;
    $('fx-guardar').style.display = puede ? '' : 'none';
    $('fx-form').style.display = '';
    if (puede) $('fx-f-nombre').focus();
    $('fx-form').scrollIntoView({ block: 'nearest' });
  }
  function cerrarFormFicha() { fichaEditId = null; $('fx-form').style.display = 'none'; }
  function fichaRepetida(empresa, nombre, salvoId) {
    return fichas.filter(function (f) { return f.empresa === empresa && P.sinTildes(f.nombre) === P.sinTildes(nombre) && f.id !== salvoId; })[0] || null;
  }
  async function guardarFicha() {
    if (guardando || !puede) return;
    var d = {
      empresa: $('fx-f-empresa').value, nombre: $('fx-f-nombre').value.replace(/\s+/g, ' ').trim(), tipo: $('fx-f-tipo').value.trim(),
      registro_ica: $('fx-f-ica').value.trim(), composicion: $('fx-f-comp').value.trim(), beneficios: $('fx-f-benef').value.trim(),
      dosis: $('fx-f-dosis').value.trim(), activo: $('fx-f-activo').checked,
    };
    if (d.nombre.length < 2) { showToast('Escribe el nombre del producto (al menos 2 caracteres)', '#e74c3c'); $('fx-f-nombre').focus(); return; }
    var dup = fichaRepetida(d.empresa, d.nombre, fichaEditId);
    if (dup) { showToast('Ya existe la ficha «' + dup.nombre + '» de ' + etiquetaEmpresa(d.empresa), '#e74c3c'); return; }
    guardando = true;
    $('fx-guardar').disabled = true;
    try {
      var res = fichaEditId
        ? await _sb.from('mercadeo_productos_ficha').update(d).eq('id', fichaEditId).select('*').maybeSingle()
        : await _sb.from('mercadeo_productos_ficha').insert(d).select('*').single();
      if (res.error) { fail('guardar la ficha', res.error); return; }
      if (!res.data) { showToast('No se guardó la ficha (¿sin permiso?)', '#e74c3c'); return; }
      if (fichaEditId) fichas = fichas.map(function (f) { return f.id === res.data.id ? res.data : f; });
      else fichas.push(res.data);
      fichaById[res.data.id] = res.data;
      cerrarFormFicha();
      renderFichas();
      if (actual && actual.id && actual.estado !== 'cargando') renderProductos();
      showToast('✅ Ficha guardada');
    } finally {
      guardando = false;
      $('fx-guardar').disabled = false;
    }
  }
  async function activarFicha(id) {
    var f = fichaById[Number(id)];
    if (!f) return;
    var res = await _sb.from('mercadeo_productos_ficha').update({ activo: !f.activo }).eq('id', f.id).select('*').maybeSingle();
    if (res.error) { fail('cambiar la ficha', res.error); return; }
    if (!res.data) { showToast('No se cambió la ficha (¿sin permiso?)', '#e74c3c'); return; }
    fichas = fichas.map(function (x) { return x.id === f.id ? res.data : x; });
    fichaById[f.id] = res.data;
    renderFichas();
    if (actual && actual.id && actual.estado !== 'cargando') renderProductos();
  }
  async function eliminarFicha(id) {
    var f = fichaById[Number(id)];
    if (!f || !confirm('¿Eliminar la ficha «' + f.nombre + '» de ' + etiquetaEmpresa(f.empresa) + '? No se puede deshacer.')) return;
    var res = await _sb.from('mercadeo_productos_ficha').delete().eq('id', f.id).select('id');
    if (res.error) { fail('eliminar la ficha', res.error.code === '23503' ? { message: 'La usa alguna parrilla: desactívala en vez de eliminarla.' } : res.error); return; }
    if (!res.data || !res.data.length) { showToast('No se eliminó la ficha', '#e74c3c'); return; }
    fichas = fichas.filter(function (x) { return x.id !== f.id; });
    delete fichaById[f.id];
    renderFichas();
  }

  // ══════════════ Tarea de diseño en el Tablero (migraciones 0053 y 0056) ══════════════
  // Estados de la pieza en los que poner responsable crea sola la tarea (0056); en Lista / Programada el diseño ya está hecho.
  var EST_DISENO = ['idea', 'en_diseno', 'por_aprobar'];
  function tareaAbierta(t) { return !!t && t.estado !== 'cancelada' && t.estado !== 'rechazada'; }
  function pintarTarea(z) {
    var t = tareasPorPieza[z.id], ed = editable(), html;
    if (tareaAbierta(t)) {
      var resp = (t.responsables || []).map(nombreDe).join(', ');
      var abierta = ['entregada', 'cancelada', 'rechazada'].indexOf(t.estado) < 0;
      html = '<div class="pr-tarea"><a class="pr-tarea-n" href="mercadeo.html?tarea=' + t.id + '">Tarea #' + t.id + '</a> ' +
        badge(CAT.TAREA_T[t.estado] || t.estado, CAT.TAREA_COLOR[t.estado] || '#718096') +
        '<div class="ef-help">' + (resp ? 'Responsable: ' + esc(resp) : 'Sin responsable todavía: elige el responsable de la pieza (o lo asigna Laura en el Tablero)') +
        (t.fecha_limite ? ' · Fecha límite: ' + esc(fmtDateOnly(t.fecha_limite)) : '') + '</div>' +
        (abierta && ed ? '<div class="ef-help">El responsable de la pieza va a la tarea: si lo cambias aquí, también cambia allá (quien Laura agregue en el Tablero se conserva).</div>' : '') +
        '<div class="ef-help">Al publicar la pieza, la tarea pasa sola a «Entregada / Publicada»; si la descartas o la eliminas, se cancela.</div>' +
        (abierta ? '<div class="ef-help">Al mover la tarea en el Tablero, la pieza avanza sola (nunca retrocede): Confirmada o En producción → En diseño; ' +
          'En validación → Por aprobar; Entregada → Lista. Sin copy se queda en «En diseño».</div>' : '') +
        '<a class="btn-ver" href="mercadeo.html?tarea=' + t.id + '" style="margin-top:6px">Abrir en el Tablero</a></div>';
    } else {
      var previa = t ? '<div class="ef-help" style="margin-bottom:6px">La tarea #' + t.id + ' de esta pieza quedó «' + esc(CAT.TAREA_T[t.estado] || t.estado) + '».</div>' : '';
      if (ed && CAT.CERRADAS.indexOf(z.estado) < 0) {
        html = previa + '<button class="btn-primary sm" data-act="tarea-crear" id="z-tarea-crear">🗂️ Crear tarea de diseño en el Tablero</button>' +
          '<div class="ef-help">Nace en «Recibido» con un brief armado con lo guardado de la pieza (tema, formato, público, objetivo, copy, productos clave…); ' +
          'fecha límite: el día antes de publicar' + (actividad && actividad.en_calendario ? '; clase «Calendario aprobado» porque la parrilla está en el calendario maestro' : '') +
          '. Queda a nombre del responsable de la pieza' + (z.responsable ? ' (' + esc(nombreDe(z.responsable)) + ')' : '') + '.' +
          (EST_DISENO.indexOf(z.estado) >= 0 && !z.responsable ? ' Al elegir el responsable y guardar, la tarea se crea sola.' : '') + '</div>';
      } else html = previa + '<div class="mk-sin">Sin tarea en el Tablero.</div>';
    }
    $('z-tarea').innerHTML = html;
  }
  // Tras guardar una pieza: relee las tareas de la parrilla y arma el texto del aviso cuando cambió el responsable.
  async function refrescarTareas(z, antes, cambioResp) {
    await cargarExtras(actual.id);
    if (!cambioResp || !z.responsable) return '';
    var t = tareasPorPieza[z.id], quien = nombreDe(z.responsable);
    if (tareaAbierta(t) && ['entregada'].indexOf(t.estado) < 0) {
      return tareaAbierta(antes) && antes.id === t.id ? ' · 🗂️ la tarea #' + t.id + ' del Tablero quedó a nombre de ' + quien
        : ' · 🗂️ tarea #' + t.id + ' creada en el Tablero a nombre de ' + quien;
    }
    // La BD nunca bloquea la pieza: si la tarea no se pudo crear, se avisa aquí.
    if (!tareaAbierta(t) && EST_DISENO.indexOf(z.estado) >= 0 && actual.estado !== 'cerrada' && !extrasError) {
      return ' · ⚠ no se pudo crear su tarea en el Tablero: usa «Crear tarea de diseño»';
    }
    return '';
  }
  function hayCambiosPieza() {
    if (!piezaOrig) return false;
    var d = leerPieza();
    return Object.keys(d).some(function (k) { return !(k === 'publicada_fecha' && d.estado !== 'publicada') && !igual(k, d[k], piezaOrig[k]); });
  }
  async function crearTarea() {
    if (!piezaId || guardando) return;
    if (hayCambiosPieza() && !confirm('La pieza tiene cambios sin guardar. La tarea se crea con lo que ya está guardado.\n\n¿Crearla así?')) return;
    var id = piezaId;
    guardando = true;
    if ($('z-tarea-crear')) $('z-tarea-crear').disabled = true;
    try {
      var res = await _sb.rpc('mercadeo_parrilla_crear_tarea', { p_pieza: id });
      if (res.error) { fail('crear la tarea', res.error); if ($('z-tarea-crear')) $('z-tarea-crear').disabled = false; return; }
      showToast('🗂️ Tarea #' + res.data + ' creada en el Tablero');
      await cargarExtras(actual.id);
      renderVista();
      if (piezaId === id && piezaOrig) { pintarTarea(piezaOrig); cargarBitacoraPieza(id); }
    } finally { guardando = false; }
  }
  function pintarFichasRef() {
    var lista = productosConFicha();
    $('z-fichas-ct').textContent = '(' + lista.length + ')';
    $('z-fichas-box').style.display = lista.length ? '' : 'none';
    function dato(l, v) { return v ? '<div><b>' + esc(l) + ':</b> ' + esc(v) + '</div>' : ''; }
    $('z-fichas').innerHTML = lista.map(function (x) {
      return '<div class="pr-ficha-ref"><strong>' + esc(x.nombre) + '</strong>' + (x.registro_ica ? ' · ' + esc(x.registro_ica) : '') +
        (x.tipo ? '<div class="ef-help">' + esc(x.tipo) + '</div>' : '') + dato('Composición', x.composicion) + dato('Modo de acción / beneficios', x.beneficios) +
        dato('Dosis', x.dosis) + dato('Rol este mes', x.rol) + '</div>';
    }).join('');
  }

  // ══════════════ Calendario de todas las parrillas ══════════════
  // Las piezas de TODAS las empresas (la vista «Calendario» de una parrilla muestra solo la suya), por MES (cuadrícula) o por
  // SEMANA (siete columnas con la pieza completa y el tema de la semana de cada parrilla). El color de cada pieza es el de su
  // empresa (clase sigla-*), el punto es su estado y el clic la abre en su parrilla. Solo consulta.
  function initCalendarioGeneral() {
    calMes = hoy.slice(0, 7) + '-01';
    calLunes = P.lunesDe(hoy);
    $('cg-empresa').innerHTML = opcionesEmpresas(true);
    $('cg-canal').innerHTML = '<option value="">Todos</option>' + optsHtml(CAT.CANALES, '');
    $('cg-estado').innerHTML = '<option value="">Todos</option>' + optsHtml(CAT.ESTADOS, '');
    pintarModoCal();
  }
  // Mes al que «pertenece» una semana: el de su jueves (la semana del 30-nov al 6-dic es de diciembre).
  function mesDeSemana(lunes) { return sumarDias(lunes, 3).slice(0, 7) + '-01'; }
  // Primera semana de un mes con la misma regla (si el 1 cae viernes, su semana es del mes anterior).
  function primeraSemana(mes) { var l = P.lunesDe(mes); return mesDeSemana(l) === mes ? l : sumarDias(l, 7); }
  function pintarModoCal() {
    var sem = calModo === 'semana';
    [].forEach.call(document.querySelectorAll('[data-act="calg-modo"]'), function (b) {
      var on = b.getAttribute('data-id') === calModo;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    $('cg-prev').setAttribute('aria-label', sem ? 'Semana anterior' : 'Mes anterior'); $('cg-prev').title = sem ? 'Semana anterior' : 'Mes anterior';
    $('cg-next').setAttribute('aria-label', sem ? 'Semana siguiente' : 'Mes siguiente'); $('cg-next').title = sem ? 'Semana siguiente' : 'Mes siguiente';
    $('cg-hoy').title = sem ? 'Ir a esta semana' : 'Ir a este mes';
    $('cg-mes').value = mesInput(sem ? mesDeSemana(calLunes) : calMes);
  }
  var MODOS_CAL = ['mes', 'mes_semanas', 'semana'], LS_MODO_CAL = 'mk_parrillas_calendario_modo';
  function cambiarModoCal(m) {
    if (m === calModo || MODOS_CAL.indexOf(m) < 0) return;
    // Del mes a la semana: la de hoy si es este mes; si no, la primera del mes (desde «Mes y semana», la que estaba elegida).
    // De la semana al mes: el mes de esa semana.
    if (m === 'semana') { if (calModo !== 'mes_semanas') calLunes = calMes === hoy.slice(0, 7) + '-01' ? P.lunesDe(hoy) : primeraSemana(calMes); }
    else if (calModo === 'semana') calMes = mesDeSemana(calLunes);
    calModo = m;
    // La vista elegida se recuerda en este navegador (como las preferencias del Tablero).
    try { localStorage.setItem(LS_MODO_CAL, m); } catch (e) { /* sin localStorage: no se recuerda */ }
    pintarModoCal();
    renderCalendarioGeneral();
  }
  function moverCal(n) {
    n = Number(n);
    if (calModo === 'semana') calLunes = n ? sumarDias(calLunes, 7 * n) : P.lunesDe(hoy);
    else if (!n) { calMes = hoy.slice(0, 7) + '-01'; calLunes = P.lunesDe(hoy); }
    else { var d = P.fecha(calMes); calMes = P.iso(new Date(d.getFullYear(), d.getMonth() + n, 1)); }
    pintarModoCal();
    renderCalendarioGeneral();
  }
  function verSemanaCal(lunes) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(lunes || '')) return;
    calLunes = lunes; calModo = 'semana';
    pintarModoCal();
    renderCalendarioGeneral();
  }
  function ordenEmpresa(s) { var i = CAT.EMPRESAS.indexOf(s); return i < 0 ? 99 : i; }

  // Piezas entre dos fechas con los filtros de la pestaña, ordenadas por hora y empresa.
  function piezasCal(ini, fin) {
    var fe = $('cg-empresa').value, fc = $('cg-canal').value, fs = $('cg-estado').value, verDesc = $('cg-descartadas').checked;
    var parById = {};
    parrillas.forEach(function (p) { parById[p.id] = p; });
    var lista = piezasTodas.filter(function (z) {
      var p = parById[z.parrilla_id];
      return p && z.fecha >= ini && z.fecha <= fin && (!fe || p.empresa === fe) && (!fc || z.canal === fc) &&
        (fs ? z.estado === fs : (verDesc || z.estado !== 'descartada'));
    });
    lista.sort(function (a, b) {
      var ha = hhmm(a.hora) || '99', hb = hhmm(b.hora) || '99';
      if (ha !== hb) return ha < hb ? -1 : 1;
      return ordenEmpresa(parById[a.parrilla_id].empresa) - ordenEmpresa(parById[b.parrilla_id].empresa) || a.id - b.id;
    });
    var porDia = {}, emps = {};
    lista.forEach(function (z) { (porDia[z.fecha] = porDia[z.fecha] || []).push(z); emps[parById[z.parrilla_id].empresa] = true; });
    return { lista: lista, porDia: porDia, emps: emps, parById: parById, fe: fe, filtrado: !!(fe || fc || fs) };
  }
  // «N piezas de M empresas · P publicadas · A atrasadas» de un periodo.
  function resumenCal(c) {
    var activas = c.lista.filter(function (z) { return z.estado !== 'descartada'; });
    var nEmp = Object.keys(c.emps).length;
    var pub = activas.filter(function (z) { return z.estado === 'publicada'; }).length;
    var atr = activas.filter(atrasada).length;
    return !activas.length ? 'sin piezas' : activas.length + (activas.length === 1 ? ' pieza' : ' piezas') +
      (c.fe ? '' : ' de ' + nEmp + (nEmp === 1 ? ' empresa' : ' empresas')) + ' · ' + pub + (pub === 1 ? ' publicada' : ' publicadas') +
      (atr ? ' · <span class="pr-calg-atr">' + atr + (atr === 1 ? ' atrasada' : ' atrasadas') + '</span>' : '');
  }
  function vacioCal(c, periodo) {
    return c.lista.length ? '' : '<div class="pr-calg-vacio">No hay piezas ' + esc(periodo) + (c.filtrado ? ' con esos filtros' : '') + '.</div>';
  }
  function cabeceraCal(c, titulo, periodo) {
    return '<div class="card-head"><h3>' + esc(titulo) + ' <span class="pr-calg-res">· ' + resumenCal(c) + '</span></h3>' +
      '<span class="ef-help">Clic en una pieza para abrirla en su parrilla.</span></div>' + vacioCal(c, periodo);
  }
  function leyendaCal(c) {
    var empLey = CAT.EMPRESAS.filter(function (e) { return c.emps[e]; });
    return '<div class="pr-cal-ley">' +
      (empLey.length && !c.fe ? '<span class="pr-cal-ley-sep">Empresa:</span>' + empLey.map(function (e) { return '<span class="sigla-badge sigla-' + esc(e) + '">' + esc(etiquetaEmpresa(e)) + '</span>'; }).join('') : '') +
      '<span class="pr-cal-ley-sep">Punto = estado:</span>' +
      CAT.ESTADOS.map(function (e) { return '<span><b style="background:' + CAT.ESTADO_COLOR[e[0]] + '"></b>' + esc(e[1]) + '</span>'; }).join('') +
      '<span class="pr-cal-ley-sep">Borde rojo = atrasada</span></div>';
  }
  function tipPieza(z, emp) {
    return etiquetaEmpresa(emp) + ' · ' + P.etiqueta(CAT.CANALES, z.canal) + ' · ' + P.etiqueta(CAT.ESTADOS, z.estado) +
      (z.hora ? ' · ' + hhmm(z.hora) : '') + (atrasada(z) ? ' · atrasada' : '') + ' — ' + z.tema;
  }

  function renderCalendarioGeneral() {
    if (!calMes) return;
    if (calModo === 'semana') renderSemanaCal();
    else if (calModo === 'mes_semanas') renderMesSemanaCal();
    else renderMesCal();
  }

  // Cuadrícula compacta del mes (vistas «Mes» y «Mes y semana»). selLunes: la semana resaltada. elegir: el clic en un día elige su
  // semana para el detalle de abajo («Mes y semana») en vez de abrir la vista «Semana».
  function htmlMesCal(c, selLunes, elegir) {
    var ini = calMes, fin = P.finDeMes(calMes);
    function chip(z) {
      var emp = c.parById[z.parrilla_id].empresa;
      return '<button class="pr-calg-chip sigla-' + esc(emp) + (z.estado === 'descartada' ? ' descartada' : '') + (atrasada(z) ? ' atrasada' : '') + '" data-act="calg-pieza" data-id="' + z.id + '" title="' + esc(tipPieza(z, emp)) + '">' +
        '<i style="background:' + (CAT.ESTADO_COLOR[z.estado] || '#a0aec0') + '"></i>' + (c.fe ? '' : '<b>' + esc(etiquetaEmpresa(emp)) + '</b>') +
        '<span>' + (z.hora ? esc(hhmm(z.hora)) + ' ' : '') + esc(z.tema) + '</span></button>';
    }
    var act = elegir ? 'calg-semana-sel' : 'calg-semana';
    var html = '<div class="pr-cal' + (elegir ? ' pr-cal-elegir' : '') + '">' + DOW_CORTO.map(function (d) { return '<div class="pr-cal-dow">' + d + '</div>'; }).join('');
    P.semanasDelMes(calMes).forEach(function (s) {
      var sel = s.lunes === selLunes, rango = P.rangoTxt(s.lunes, sumarDias(s.lunes, 6));
      for (var i = 0; i < 7; i++) {
        var d = sumarDias(s.lunes, i), fuera = d < ini || d > fin, zs = c.porDia[d] || [];
        // El número del día (y en «Mes y semana» todo el día) lleva a su semana.
        html += '<div class="pr-cal-dia' + (fuera ? ' fuera' : '') + (d === hoy ? ' hoy' : '') + (zs.length ? '' : ' vacio') + (sel ? ' sel' : '') + '"' +
          (elegir ? ' data-act="calg-semana-sel" data-id="' + s.lunes + '"' : '') + '>' +
          '<div class="pr-cal-num"><button type="button" class="pr-calg-dianum" data-act="' + act + '" data-id="' + s.lunes + '"' + (elegir && sel ? ' aria-current="true"' : '') +
          ' title="' + (elegir ? 'Ver abajo la semana del ' : 'Ver la semana del ') + esc(rango) + '">' +
          '<span class="pr-cal-dnom">' + esc(P.fechaCorta(d).split(' ')[0]) + ' </span>' + Number(d.slice(8)) + '</button></div>' +
          zs.map(chip).join('') + '</div>';
      }
    });
    return html + '</div>';
  }
  function renderMesCal() {
    var c = piezasCal(calMes, P.finDeMes(calMes));
    $('cg-cuerpo').innerHTML = '<div class="card">' + cabeceraCal(c, P.mesTxt(calMes), 'en ' + P.mesTxt(calMes)) + htmlMesCal(c, null, false) + leyendaCal(c) + '</div>';
  }

  var DOW_CORTO = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
  var MES_CORTO = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  // Tema de la semana de cada parrilla (la franja «SEMANA n — tema» del Excel), de las empresas del filtro.
  function temasSemana(c, lunes) {
    return semanasTodas.filter(function (x) {
      var p = c.parById[x.parrilla_id];
      return x.lunes === lunes && p && (!c.fe || p.empresa === c.fe);
    }).sort(function (a, b) { return ordenEmpresa(c.parById[a.parrilla_id].empresa) - ordenEmpresa(c.parById[b.parrilla_id].empresa) || a.parrilla_id - b.parrilla_id; });
  }
  function temasHtml(c, temas) {
    return temas.map(function (x) {
      var emp = c.parById[x.parrilla_id].empresa;
      return '<span class="pr-calw-tema-emp"><span class="sigla-badge sigla-' + esc(emp) + '">' + esc(etiquetaEmpresa(emp)) + '</span>' + esc(x.tema) + '</span>';
    }).join('');
  }
  // La pieza completa (vistas «Semana» y «Mes y semana»).
  function tarjetaCal(c, z) {
    var emp = c.parById[z.parrilla_id].empresa, atr = atrasada(z);
    var redes = (z.redes || []).map(function (r) { var x = CAT.REDES.filter(function (y) { return y[0] === r; })[0]; return x ? x[2] : r; }).join(' · ');
    return '<button class="pr-calw-card sigla-' + esc(emp) + (z.estado === 'descartada' ? ' descartada' : '') + (atr ? ' atrasada' : '') + '" data-act="calg-pieza" data-id="' + z.id + '" title="' + esc(tipPieza(z, emp)) + '">' +
      '<span class="pr-calw-top"><b>' + esc(etiquetaEmpresa(emp)) + '</b>' + (z.hora ? '<span>' + esc(hhmm(z.hora)) + '</span>' : '') + '</span>' +
      '<span class="pr-calw-tema">' + esc(z.tema) + '</span>' +
      '<span class="pr-calw-meta">' + esc(P.etiqueta(CAT.CANALES, z.canal)) + (z.formato ? ' · ' + esc(z.formato) : '') + '</span>' +
      (redes ? '<span class="pr-calw-meta">' + esc(redes) + '</span>' : '') +
      '<span class="pr-calw-est"><i style="background:' + (CAT.ESTADO_COLOR[z.estado] || '#a0aec0') + '"></i>' + esc(P.etiqueta(CAT.ESTADOS, z.estado)) +
      (atr ? ' · <em>atrasada</em>' : '') + '</span></button>';
  }

  function rangoSemana(ini, fin) {
    return ini.slice(0, 4) === fin.slice(0, 4) ? P.rangoTxt(ini, fin) + ' de ' + fin.slice(0, 4)
      : P.rangoTxt(ini, ini) + ' de ' + ini.slice(0, 4) + ' al ' + P.rangoTxt(fin, fin) + ' de ' + fin.slice(0, 4);
  }
  // Tema de la semana de cada parrilla y las siete columnas con la pieza completa (vistas «Semana» y «Mes y semana»).
  function htmlSemanaCal(c, lunes) {
    var temas = temasSemana(c, lunes);
    var html = semanasError ? '<div class="pr-calw-temas"><span class="mk-warn">No se pudieron cargar los temas de la semana: ' + esc(semanasError) + '</span></div>' :
      temas.length ? '<div class="pr-calw-temas"><span class="pr-calw-temas-t">Tema de la semana:</span>' + temasHtml(c, temas) + '</div>' : '';
    html += '<div class="pr-calw">';
    for (var i = 0; i < 7; i++) {
      var d = sumarDias(lunes, i), zs = c.porDia[d] || [];
      html += '<div class="pr-calw-dia' + (d === hoy ? ' hoy' : '') + (zs.length ? '' : ' vacio') + '">' +
        '<div class="pr-calw-cab">' + DOW_CORTO[i] + ' <strong>' + Number(d.slice(8)) + '</strong> ' + MES_CORTO[Number(d.slice(5, 7)) - 1] + (d === hoy ? ' · hoy' : '') + '</div>' +
        (zs.length ? zs.map(function (z) { return tarjetaCal(c, z); }).join('') : '<div class="pr-calw-sin">—</div>') + '</div>';
    }
    return html + '</div>';
  }
  function renderSemanaCal() {
    var fin = sumarDias(calLunes, 6), c = piezasCal(calLunes, fin), rango = rangoSemana(calLunes, fin);
    $('cg-cuerpo').innerHTML = '<div class="card">' + cabeceraCal(c, 'Semana del ' + rango, 'en la semana del ' + rango) + htmlSemanaCal(c, calLunes) + leyendaCal(c) + '</div>';
  }

  // «Mes y semana»: arriba el mes compacto con la semana elegida resaltada (clic en cualquier día la cambia) y debajo el
  // detalle de esa semana con la pieza completa y su propio ‹ Anterior / Siguiente ›. En el celular solo se ve la semana.
  function semanaDelMesCal() {
    var lunes = P.semanasDelMes(calMes).map(function (s) { return s.lunes; });
    if (lunes.indexOf(calLunes) < 0) calLunes = calMes === hoy.slice(0, 7) + '-01' ? P.lunesDe(hoy) : lunes[0];
  }
  function renderMesSemanaCal() {
    semanaDelMesCal();
    var cMes = piezasCal(calMes, P.finDeMes(calMes));
    var fin = sumarDias(calLunes, 6), cSem = piezasCal(calLunes, fin), rango = rangoSemana(calLunes, fin);
    $('cg-cuerpo').innerHTML =
      '<div class="card pr-calmw-mes">' + cabeceraCal(cMes, P.mesTxt(calMes), 'en ' + P.mesTxt(calMes)) +
        '<div class="pr-calmw-ayuda">Clic en un día para ver su semana abajo.</div>' + htmlMesCal(cMes, calLunes, true) + leyendaCal(cMes) + '</div>' +
      '<div class="card pr-calmw-sem" id="cg-semana-det">' +
        '<div class="card-head"><h3>Semana del ' + esc(rango) + ' <span class="pr-calg-res">· ' + resumenCal(cSem) + '</span></h3>' +
          '<span class="pr-calmw-nav"><button type="button" class="btn-secondary pr-btn" data-act="calg-semana-mover" data-id="-1">‹ Anterior</button>' +
          '<button type="button" class="btn-secondary pr-btn" data-act="calg-semana-mover" data-id="1">Siguiente ›</button></span></div>' +
        vacioCal(cSem, 'en la semana del ' + rango) + htmlSemanaCal(cSem, calLunes) + '</div>';
  }
  // Elegir la semana del detalle (clic en un día del mes) o moverla una semana (si sale del mes, el mes la sigue).
  function elegirSemanaCal(lunes, desplazar) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(lunes || '')) return;
    calLunes = lunes;
    if (P.semanasDelMes(calMes).map(function (s) { return s.lunes; }).indexOf(calLunes) < 0) calMes = mesDeSemana(calLunes);
    pintarModoCal();
    renderCalendarioGeneral();
    // Si el detalle queda fuera de la pantalla, se lleva a la vista.
    var det = $('cg-semana-det');
    if (desplazar && det && det.getBoundingClientRect().top > window.innerHeight - 140) det.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function abrirPiezaDeCalendario(id) {
    var z = piezasTodas.filter(function (x) { return x.id === Number(id); })[0];
    if (!z) { showToast('La pieza ya no existe', '#e74c3c'); return; }
    await abrirParrilla(z.parrilla_id, true);
    if (actual && actual.id === z.parrilla_id && piezaPorId(z.id)) abrirPieza(z.id);
  }

  // ══════════════ Indicadores de cumplimiento ══════════════
  function mostrarListaVista(v) {
    listaVista = v;
    $('pl-parrillas').style.display = v === 'parrillas' ? '' : 'none';
    $('pl-indicadores').style.display = v === 'indicadores' ? '' : 'none';
    $('pl-calendario').style.display = v === 'calendario' ? '' : 'none';
    [].forEach.call(document.querySelectorAll('[data-act="lista-vista"]'), function (b) {
      var on = b.getAttribute('data-id') === v;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    if (v === 'indicadores') renderIndicadores();
    if (v === 'calendario') renderCalendarioGeneral();
  }
  function initIndicadores() {
    $('ki-empresa').innerHTML = opcionesEmpresas(true);
    var d = P.fecha(hoy.slice(0, 7) + '-01');
    $('ki-desde').value = P.iso(new Date(d.getFullYear(), d.getMonth() - 5, 1)).slice(0, 7);
    $('ki-hasta').value = hoy.slice(0, 7);
  }
  function fechaLocal(ts) { var d = new Date(ts); return isNaN(d) ? '' : P.iso(d); }
  function pctDe(a, b) { return b ? Math.round(a * 100 / b) : null; }
  function colorPct(p) { return p === null ? '#a0aec0' : p >= 90 ? '#27ae60' : p >= 70 ? '#d97706' : '#c0392b'; }
  function barras(items, vacio) {
    var max = items.reduce(function (m, i) { return Math.max(m, i.v); }, 0);
    if (!max) return '<div class="mk-sin">' + (vacio || 'Sin datos en el periodo.') + '</div>';
    return '<div class="ind-bars">' + items.map(function (i) {
      return '<div class="ind-bar-row"><span class="ind-bar-l" title="' + esc(i.label) + '">' + esc(i.label) + '</span>' +
        '<span class="ind-bar-t"><i style="width:' + (i.v / max * 100).toFixed(1) + '%;' + (i.color ? 'background:' + i.color : '') + '"></i></span>' +
        '<span class="ind-bar-v">' + i.txt + '</span></div>';
    }).join('') + '</div>';
  }
  function tarjeta(titulo, sub, html, full) {
    return '<div class="card' + (full ? ' full' : '') + '"><div class="card-head"><h3>' + esc(titulo) + '</h3>' + (sub ? '<span class="mk-sub">' + esc(sub) + '</span>' : '') +
      '</div><div class="mbody">' + html + '</div></div>';
  }
  function renderIndicadores() {
    var fe = $('ki-empresa').value, d = ($('ki-desde').value || '0000-01') + '-01', h = ($('ki-hasta').value || '9999-12') + '-01';
    if (d > h) { $('ki-cuerpo').innerHTML = '<div class="mk-flag">«Desde» es posterior a «Hasta».</div>'; return; }
    var pars = parrillas.filter(function (p) { return (!fe || p.empresa === fe) && p.mes >= d && p.mes <= h; });
    var parById = {};
    pars.forEach(function (p) { parById[p.id] = p; });
    var todas = piezasTodas.filter(function (z) { return parById[z.parrilla_id]; });
    var act = todas.filter(function (z) { return z.estado !== 'descartada'; });
    var exig = act.filter(function (z) { return z.fecha < hoy || z.estado === 'publicada'; });
    var pub = act.filter(function (z) { return z.estado === 'publicada'; });
    var aTiempo = pub.filter(function (z) { return z.publicada_fecha && z.publicada_fecha <= z.fecha; });
    var tarde = pub.filter(function (z) { return z.publicada_fecha && z.publicada_fecha > z.fecha; });
    var atraso = tarde.length ? tarde.reduce(function (s, z) { return s + diasEntre(z.fecha, z.publicada_fecha); }, 0) / tarde.length : null;
    var atr = act.filter(atrasada);
    var cumpl = pctDe(pub.length, exig.length), aT = pctDe(aTiempo.length, pub.length);
    function sc(cls, num, lbl, sub) { return '<div class="sc ' + cls + '"><div class="num">' + num + '</div><div class="lbl">' + esc(lbl) + '</div><div class="mk-sub">' + esc(sub || '') + '</div></div>'; }
    var html = '<div class="stats">' +
      sc('total', act.length, 'Piezas planeadas', pars.length + (pars.length === 1 ? ' parrilla' : ' parrillas')) +
      sc(cumpl === null ? 'info' : cumpl >= 90 ? 'entregado' : cumpl >= 70 ? 'pend' : 'alerta', cumpl === null ? '—' : cumpl + ' %', 'Cumplimiento', pub.length + ' publicadas de ' + exig.length + ' exigibles') +
      sc('parcial', aT === null ? '—' : aT + ' %', 'Publicadas a tiempo', aTiempo.length + ' de ' + pub.length) +
      sc('info', atraso === null ? '—' : (Math.round(atraso * 10) / 10).toLocaleString('es-CO') + ' d', 'Atraso promedio', tarde.length + ' publicadas tarde') +
      sc('alerta', atr.length, 'Atrasadas ahora', 'fecha pasada sin publicar') +
      sc('evpend', todas.length - act.length, 'Descartadas', todas.length ? pctDe(todas.length - act.length, todas.length) + ' % de lo planeado' : '') +
      '</div>';
    if (!todas.length) { $('ki-cuerpo').innerHTML = html + '<div class="card"><div class="empty">No hay piezas en las parrillas de ese periodo.</div></div>'; return; }

    function agrupar(clave, etiquetaDe) {
      var g = {};
      act.forEach(function (z) {
        var ks = clave(z);
        (Array.isArray(ks) ? ks : [ks]).forEach(function (k) {
          var r = g[k] = g[k] || { k: k, label: etiquetaDe(k), n: 0, exig: 0, pub: 0, atr: 0 };
          r.n++;
          if (z.fecha < hoy || z.estado === 'publicada') r.exig++;
          if (z.estado === 'publicada') r.pub++;
          if (atrasada(z)) r.atr++;
        });
      });
      return Object.keys(g).map(function (k) { return g[k]; });
    }
    function itemsCumpl(grupos) {
      return grupos.map(function (r) {
        var p = pctDe(r.pub, r.exig);
        return { label: r.label, v: p === null ? 0 : Math.max(p, 1), color: colorPct(p), txt: (p === null ? '—' : p + ' %') + ' <small>(' + r.pub + '/' + r.exig + ')</small>' };
      });
    }
    function itemsConteo(grupos) {
      return grupos.sort(function (a, b) { return b.n - a.n; }).map(function (r) {
        return { label: r.label, v: r.n, txt: r.n + ' <small>(' + r.pub + ' publ.' + (r.atr ? ', ' + r.atr + ' atras.' : '') + ')</small>' };
      });
    }
    var porEmpresa = agrupar(function (z) { return parById[z.parrilla_id].empresa; }, etiquetaEmpresa)
      .sort(function (a, b) { return CAT.EMPRESAS.indexOf(a.k) - CAT.EMPRESAS.indexOf(b.k); });
    var porMes = agrupar(function (z) { return parById[z.parrilla_id].mes; }, P.mesTxt).sort(function (a, b) { return a.k < b.k ? -1 : 1; });
    var porCanal = agrupar(function (z) { return z.canal; }, function (k) { return P.etiqueta(CAT.CANALES, k); });
    var porPilar = agrupar(function (z) { return z.pilar || '(sin pilar)'; }, function (k) { return k; });
    var porRed = agrupar(function (z) { return z.redes || []; }, function (k) { return P.etiqueta(CAT.REDES, k); });
    var porFormato = agrupar(function (z) { return z.formato || '(sin formato)'; }, function (k) { return k; });
    var porPublico = agrupar(function (z) {
      var pp = P.publicoPartes(z.publico), ks = pp.marcados.slice();
      if (pp.otro) ks.push('Otro');
      return ks.length ? ks : ['(sin público)'];
    }, function (k) { return k; });
    var porResp = agrupar(function (z) { return z.responsable || '__sin'; }, function (k) { return k === '__sin' ? 'Sin responsable' : nombreDe(k); });

    var aprob = pars.filter(function (p) { return p.aprobada_en; });
    var aTiempoPar = aprob.filter(function (p) { return fechaLocal(p.aprobada_en) < p.mes; });
    var sinAprobar = pars.filter(function (p) { return (p.estado === 'borrador' || p.estado === 'en_revision') && p.mes <= hoy; });
    var pAp = pctDe(aTiempoPar.length, aprob.length);
    var parHtml = '<div class="ind-mini"><div><b>' + pars.length + '</b><span>Parrillas</span></div>' +
      '<div><b>' + (pAp === null ? '—' : pAp + ' %') + '</b><span>Aprobadas antes del mes (' + aTiempoPar.length + '/' + aprob.length + ')</span></div>' +
      '<div><b>' + sinAprobar.length + '</b><span>Sin aprobar con el mes ya empezado</span></div></div>' +
      (sinAprobar.length ? '<div class="ind-note">Sin aprobar: ' + sinAprobar.map(function (p) { return esc(etiquetaEmpresa(p.empresa) + ' · ' + P.mesTxt(p.mes) + ' (' + CAT.ESTADO_P[p.estado] + ')'); }).join(', ') + '</div>' : '');

    html += '<div class="ind-grid">' +
      tarjeta('Cumplimiento por empresa', 'publicadas ÷ exigibles', barras(itemsCumpl(porEmpresa))) +
      tarjeta('Por mes', 'cumplimiento de cada mes', barras(itemsCumpl(porMes))) +
      tarjeta('Parrillas', 'aprobación', parHtml) +
      tarjeta('Por canal', 'piezas planeadas', barras(itemsConteo(porCanal))) +
      tarjeta('Por pilar de contenido', 'piezas planeadas', barras(itemsConteo(porPilar).slice(0, 15))) +
      tarjeta('Por red social', 'una pieza cuenta en cada red', barras(itemsConteo(porRed))) +
      tarjeta('Por formato', 'piezas planeadas', barras(itemsConteo(porFormato).slice(0, 15))) +
      tarjeta('Por público objetivo', 'una pieza cuenta en cada público', barras(itemsConteo(porPublico))) +
      tarjeta('Por responsable', 'piezas planeadas', barras(itemsConteo(porResp)), true) +
      '</div>';
    $('ki-cuerpo').innerHTML = html;
  }

  // ══════════════ Exportar ══════════════
  async function exportarExcel(btn) {
    btn.disabled = true;
    var txt = btn.textContent;
    btn.textContent = '⏳ Preparando…';
    try {
      await P.exportarExcel(actual, piezas.slice().sort(ordenPiezas), semanas, nombres, productosConFicha());
      showToast('⬇ Parrilla descargada en Excel');
    } catch (err) {
      fail('exportar a Excel', err);
    } finally {
      btn.disabled = false;
      btn.textContent = txt;
    }
  }
  function exportarPdf() {
    try { P.verPdf(actual, piezas.slice().sort(ordenPiezas), semanas, nombres, perfil.nombre || perfil.email, productosConFicha()); }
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
      '<div class="mk-kv"><span>Pilares</span><span>' + esc(arm.pilares.join(', ') || '—') + '</span></div>' + fichasImportHtml(empresa);
    var avisos = importado.avisos.concat(arm.avisos);
    if (existe) avisos.unshift('Ya existe la parrilla de ' + etiquetaEmpresa(empresa) + ' de ' + P.mesTxt(mes) + ': elige otro mes o elimina esa parrilla primero.');
    if (!empresa) avisos.unshift('Elige la empresa (no se pudo deducir del archivo).');
    $('i-avisos').innerHTML = avisos.length ? '<div class="mk-flag pr-i-avisos"><strong>Revisa:</strong><ul>' + avisos.slice(0, 40).map(function (a) { return '<li>' + esc(a) + '</li>'; }).join('') +
      (avisos.length > 40 ? '<li>… y ' + (avisos.length - 40) + ' aviso(s) más.</li>' : '') + '</ul></div>' : '';
    $('i-body').innerHTML = arm.piezas.map(function (z) {
      var canal = P.etiqueta(CAT.CANALES, z.canal), est = P.etiqueta(CAT.ESTADOS, z.estado);
      return '<tr><td>' + z._fila + '</td><td>' + esc(P.fechaCorta(z.fecha)) + (z.hora ? ' ' + esc(z.hora) : '') + '</td>' +
        '<td>' + esc(canal) + (z._canalTexto && P.sinTildes(z._canalTexto) !== P.sinTildes(canal) ? '<div class="ef-help">«' + esc(z._canalTexto) + '»</div>' : '') + '</td>' +
        '<td>' + esc(trunc(z.tema, 90)) + '</td>' +
        '<td>' + esc(z.formato) + (z._formatoTexto && P.sinTildes(z._formatoTexto) !== P.sinTildes(z.formato) ? '<div class="ef-help">«' + esc(z._formatoTexto) + '»</div>' : '') + '</td>' +
        '<td>' + esc(z.pilar || '') + '</td>' +
        '<td>' + esc(est) + (z._estadoTexto && P.sinTildes(z._estadoTexto) !== P.sinTildes(est) ? '<div class="ef-help">«' + esc(z._estadoTexto) + '»</div>' : '') + '</td></tr>';
    }).join('') || '<tr><td colspan="7" class="mk-sin">Ninguna pieza para importar con este mes.</td></tr>';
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
        seccion_permanente: importado.seccion.slice(0, P.LIMITES.seccion), audiencia: P.publicoNormal(importado.audiencia).slice(0, P.LIMITES.audiencia),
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
      var nFichas = await importarFichas(empresa, idNueva);
      await _sb.from('mercadeo_parrilla_bitacora').insert({ parrilla_id: idNueva, tipo: 'comentario',
        detalle: { texto: '📥 Importada desde el archivo «' + importArchivo + '» (' + filas.length + ' piezas, ' + arm.semanas.length + ' temas de semana' +
          (nFichas ? ', ' + nFichas + ' productos clave' : '') + ').' } });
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

  // ── Fichas de la hoja «RESUMEN TÉCNICO DE PRODUCTOS» del Excel (migración 0053) ──
  // Una ficha que ya existe para la empresa (mismo nombre, sin distinguir mayúsculas ni tildes) se usa tal cual; si no existe, se crea.
  function fichasImportHtml(empresa) {
    var lista = importado.fichas || [];
    if (!lista.length) return '';
    return '<div class="mk-kv"><span>Fichas de productos</span><span>' + lista.map(function (f) {
      var ya = empresa ? fichaRepetida(empresa, f.nombre, null) : null;
      return esc(f.nombre) + ' <small>(' + (!empresa ? '—' : ya ? (ya.activo ? 'ya existe: se usa la guardada' : 'existe desactivada: no se agrega') : 'nueva') + ')</small>';
    }).join(', ') + '</span></div>';
  }
  async function importarFichas(empresa, parrillaId) {
    var lista = importado.fichas || [], filas = [], errores = [];
    for (var i = 0; i < lista.length; i++) {
      var f = lista[i], ya = fichaRepetida(empresa, f.nombre, null);
      if (ya && !ya.activo) { errores.push(f.nombre + ' (ficha desactivada)'); continue; }
      if (!ya) {
        var ins = await _sb.from('mercadeo_productos_ficha').insert({ empresa: empresa, nombre: f.nombre, tipo: f.tipo || '', registro_ica: f.registro_ica || '',
          composicion: f.composicion || '', beneficios: f.beneficios || '', dosis: f.dosis || '' }).select('*').single();
        if (ins.error) { errores.push(f.nombre + ' (' + errMsg(ins.error) + ')'); continue; }
        ya = ins.data;
        fichas.push(ya);
        fichaById[ya.id] = ya;
      }
      filas.push({ parrilla_id: parrillaId, producto_id: ya.id, rol: f.rol || '' });
    }
    if (filas.length) {
      var rp = await _sb.from('mercadeo_parrilla_productos').insert(filas);
      if (rp.error) { errores.push('productos clave (' + errMsg(rp.error) + ')'); filas = []; }
    }
    if (errores.length) showToast('La parrilla se importó, pero no se agregaron estos productos: ' + errores.join(', '), '#e67e22');
    return filas.length;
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
      if (p) {
        llenarEncabezado(p);
        secPorEmp[p.empresa] = p.seccion_permanente || CAT.SECCION_PERMANENTE[p.empresa] || '';
        pintarSecciones(empresasMarcadas());
        encCopiarDe = p.id;
        showToast('Encabezado de ' + P.mesTxt(p.mes) + ' copiado (también sus productos clave): ajústalo y guarda'); }
    },
    'pilar-agregar': agregarPilar,
    'pilar-sugerido': function (nom) {
      if (encPilares.length >= 30 || encPilares.some(function (y) { return P.sinTildes(y) === P.sinTildes(nom); })) return;
      encPilares.push(nom);
      pintarPilares();
    },
    'pilar-quitar': function (i) { encPilares.splice(Number(i), 1); pintarPilares(); },
    'vista': function (v) { vista = v; renderVista(); },
    'pc-modo': cambiarModoPc,
    'pc-semana': function (lunes) { elegirSemanaPc(lunes, false, true); },
    'pc-semana-sel': function (lunes) { elegirSemanaPc(lunes, true, false); },
    'pc-semana-mover': function (n) { elegirSemanaPc(sumarDias(pcLunes, 7 * Number(n)), false, false); },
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
    'copiar-caption': copiarCaption,
    'adj-abrir': function (id, el) { abrirAdjunto(el.getAttribute('data-path')); },
    'adj-eliminar': function (id) { eliminarAdjunto(Number(id)); },
    'comentar-pieza': function () { comentar(true); },
    'comentar-parrilla': function () { comentar(false); },
    'exportar-excel': function (id, el) { exportarExcel(el); },
    'exportar-pdf': exportarPdf,
    'importar': abrirImportar,
    'importar-confirmar': importarConfirmar,
    'cerrar-modal': function (id) { MODAL.close(id || MODAL.top()); },
    'lista-vista': function (v) { mostrarListaVista(v); },
    'calg-mes': function (n) { moverCal(n); },
    'calg-modo': function (m) { cambiarModoCal(m); },
    'calg-semana': function (lunes) { verSemanaCal(lunes); },
    'calg-semana-sel': function (lunes) { elegirSemanaCal(lunes, true); },
    'calg-semana-mover': function (n) { elegirSemanaCal(sumarDias(calLunes, 7 * Number(n)), false); },
    'calg-pieza': function (id) { abrirPiezaDeCalendario(id); },
    'fichas-abrir': function (id) { abrirFichas(id); },
    'ficha-nueva': function () { abrirFormFicha(null); },
    'ficha-editar': function (id) { abrirFormFicha(id); },
    'ficha-ver': function (id) { abrirFormFicha(id); },
    'ficha-guardar': guardarFicha,
    'ficha-cancelar': cerrarFormFicha,
    'ficha-activar': function (id) { activarFicha(id); },
    'ficha-eliminar': function (id) { eliminarFicha(id); },
    'pp-agregar': agregarProducto,
    'pp-rol': function (id) { abrirRol(id); },
    'pp-rol-guardar': guardarRol,
    'pp-quitar': function (id) { quitarProducto(id); },
    'tarea-crear': crearTarea,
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
  ['cg-empresa', 'cg-canal', 'cg-estado', 'cg-descartadas'].forEach(function (id) { $(id).addEventListener('change', renderCalendarioGeneral); });
  $('cg-mes').addEventListener('change', function () {
    if (!this.value) { pintarModoCal(); return; }
    calMes = this.value + '-01';
    // Por semana: la primera semana de ese mes.
    if (calModo === 'semana') calLunes = primeraSemana(calMes);
    renderCalendarioGeneral();
  });
  ['z-f-canal', 'z-f-estado', 'z-f-resp'].forEach(function (id) { $(id).addEventListener('change', renderVista); });
  $('z-f-buscar').addEventListener('input', renderVista);
  $('p-empresa').addEventListener('change', function () { seccionPorEmpresa(); actualizarCopiar(); });
  $('p-mes').addEventListener('change', function () { if (encModo === 'nuevo') pintarEmpresas(); else actualizarCopiar(); });
  $('z-fecha').addEventListener('change', pintarContextoTema);
  $('p-empresas').addEventListener('change', function (e) { if (e.target.classList.contains('p-emp')) empresasCambiaron(); });
  $('p-secciones').addEventListener('input', function (e) { if (e.target.classList.contains('p-sec')) secPorEmp[e.target.getAttribute('data-emp')] = e.target.value; });
  $('p-pilar-in').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); agregarPilar(); } });
  $('z-pilar').addEventListener('change', function () {
    var nuevo = this.value === '__nuevo';
    $('z-pilar-nuevo-box').style.display = nuevo ? '' : 'none';
    if (nuevo) $('z-pilar-nuevo').focus();
  });
  $('z-pilar-nuevo').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); crearPilarDesdePieza(); } });
  $('z-estado').addEventListener('change', actualizarPubFecha);
  $('z-formato').addEventListener('change', function () { actualizarFormatoOtro(); if (this.value === '__otro') $('z-formato-otro').focus(); });
  // Casilla «Otro» de público y audiencia: muestra u oculta su campo de texto.
  document.addEventListener('change', function (e) {
    var otro = e.target && e.target.getAttribute && e.target.getAttribute('data-otro');
    if (!otro) return;
    $(otro).style.display = e.target.checked ? '' : 'none';
    if (e.target.checked) $(otro).focus(); else $(otro).value = '';
  });
  $('z-texto').addEventListener('input', contarCopy);
  // Caption: barra de formato (mousedown sin quitar el foco del editor), emojis, pegar y atajos.
  $('z-caption-barra').addEventListener('mousedown', function (e) { if (e.target.closest('[data-rte]')) e.preventDefault(); });
  $('z-caption-barra').addEventListener('click', function (e) { var b = e.target.closest('[data-rte]'); if (b) capComando(b.getAttribute('data-rte')); });
  $('z-caption-emojis').addEventListener('mousedown', function (e) { if (e.target.closest('[data-emoji]')) e.preventDefault(); });
  $('z-caption-emojis').addEventListener('click', function (e) { var b = e.target.closest('[data-emoji]'); if (b) insertarEmoji(b.getAttribute('data-emoji')); });
  capEl().addEventListener('input', contarCaption);
  capEl().addEventListener('paste', function (e) { e.preventDefault(); if (capEditable()) capPegar(e.clipboardData); });
  capEl().addEventListener('drop', function (e) { e.preventDefault(); if (capEditable()) { capFoco(); capPegar(e.dataTransfer); } });
  capEl().addEventListener('keydown', function (e) {
    // Subrayado y demás formatos no se guardan: mejor que no aparezcan.
    if ((e.ctrlKey || e.metaKey) && !e.altKey && /^[uU]$/.test(e.key)) e.preventDefault();
  });
  try { document.execCommand('defaultParagraphSeparator', false, 'div'); } catch (_e) { /* sin la opción */ }
  document.addEventListener('selectionchange', function () {
    var sel = window.getSelection();
    if (sel && sel.rangeCount && enCaption(sel.anchorNode)) { capRango = sel.getRangeAt(0).cloneRange(); estadoBarra(); }
  });
  $('z-files').addEventListener('change', function () { subirArchivos(this.files, this); });
  $('i-file').addEventListener('change', function () { leerArchivoImport(this.files[0]); });
  ['i-empresa', 'i-mes', 'i-pasadas'].forEach(function (id) { $(id).addEventListener('change', previsualizarImport); });
  $('i-redes').addEventListener('change', previsualizarImport);
  ['fx-empresa', 'fx-inactivas'].forEach(function (id) { $(id).addEventListener('change', renderFichas); });
  $('fx-buscar').addEventListener('input', renderFichas);
  ['ki-empresa', 'ki-desde', 'ki-hasta'].forEach(function (id) { $(id).addEventListener('change', renderIndicadores); });
  MODAL.onClose = function (id) {
    if (id === 'fichas-overlay') cerrarFormFicha();
    if (id === 'pieza-overlay') { piezaId = null; piezaOrig = null; previa(false); emojis(false); capRango = null; }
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
      // Tareas del Tablero ligadas a piezas: su estado y responsables se ven en la fila y en la pieza (0053, 0056, 0057).
      .on('postgres_changes', { event: '*', schema: 'public', table: 'mercadeo_tareas' }, function (p) {
        var r = (p && (p.new && p.new.parrilla_pieza_id ? p.new : p.old)) || {};
        if (r.parrilla_pieza_id && actual) programarRecarga();
      })
      .subscribe();
  } catch (e) { /* sin Realtime: queda la recarga al volver a la pestaña */ }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) programarRecarga(); });

  // Filas clicables: también con el teclado (Tab + Enter).
  document.addEventListener('keydown', function (e) {
    if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.matches && e.target.matches('tr.mk-click[data-act]')) { e.preventDefault(); e.target.click(); }
  });

  // Enlace directo ?parrilla=<id>: no se muestra la lista mientras carga.
  var param = Number(new URLSearchParams(location.search).get('parrilla'));
  var paramPieza = Number(new URLSearchParams(location.search).get('pieza'));
  if (param || paramPieza) actual = { id: param || -1, estado: 'cargando' };
  var ok = await cargarLista(true);
  // Enlace directo a una pieza (?pieza=<id>, desde la tarjeta del Tablero): abre su parrilla y la pieza.
  if (ok && paramPieza && !param) {
    var zp = piezasTodas.filter(function (z) { return z.id === paramPieza; })[0];
    if (zp) {
      param = zp.parrilla_id;
      history.replaceState({ parrilla: param }, '', location.pathname + '?parrilla=' + param);
    } else {
      actual = null;
      $('vista-lista').style.display = '';
      renderLista();
      showToast('La pieza ya no existe o no tienes acceso a ella', '#e74c3c');
    }
  }
  if (ok && param) {
    await abrirParrilla(param, false);
    if (paramPieza && piezaPorId(paramPieza)) abrirPieza(paramPieza);
  }
})();
