(async function () {
  await AUTH.authReady;

  var _all = [];
  var SIN_AREA = '__sin';   // valor del filtro «Sin asignar»

  var ESTADO_BADGE = { 'Nuevo': 'b-nuevo', 'En proceso': 'b-proceso', 'Resuelto': 'b-resuelto', 'Cerrado': 'b-cerrado' };
  var URGENCIA_BADGE = { 'ALTO': 'b-alerta', 'MEDIO': 'b-medio', 'BAJA': 'b-baja' };
  var URGENCIA_RANK = { 'ALTO': 3, 'MEDIO': 2, 'BAJA': 1 };
  var ESTADO_RANK = { 'Nuevo': 1, 'En proceso': 2, 'Resuelto': 3, 'Cerrado': 4 };

  var _sortKey = 'creado_en';
  var _sortDir = 'desc';

  async function cargar() {
    // Solo las PQRS creadas desde FECHA_CORTE_PANEL (1-ene-2026; supabase-client.js). Las anteriores no salen en la lista ni en los conteos.
    var pqrsRes = await _sb.from('pqrs').select('*').gte('creado_en', FECHA_CORTE_PANEL).order('creado_en', { ascending: false });

    if (pqrsRes.error) { showToast('Error al cargar PQRS: ' + pqrsRes.error.message, '#e74c3c'); return; }

    _all = pqrsRes.data || [];

    var params = new URLSearchParams(location.search);
    var folio = params.get('folio');
    if (folio) document.getElementById('f-buscar').value = folio;

    render();
  }

  // «Responsable» = área responsable (migración 0058), no una persona.
  function nombreResponsable(r) { return etiquetaAreaPqrs(r.area_responsable, true); }

  // Filtro Responsable: las 7 áreas del Google Form + «Sin asignar».
  (function () {
    var selResp = document.getElementById('f-responsable');
    AREAS_PQRS.concat([{ value: SIN_AREA, corto: 'Sin asignar' }]).forEach(function (a) {
      var opt = document.createElement('option');
      opt.value = a.value; opt.textContent = a.corto;
      selResp.appendChild(opt);
    });
  })();

  function filtrar() {
    var fe = document.getElementById('f-empresa').value;
    var ft = document.getElementById('f-tipo').value;
    var fa = document.getElementById('f-area').value;
    var fs = document.getElementById('f-estado').value;
    var fu = document.getElementById('f-urgencia').value;
    var fr = document.getElementById('f-responsable').value;
    var fb = document.getElementById('f-buscar').value.trim().toLowerCase();

    return _all.filter(function (r) {
      if (fe && r.empresa_sigla !== fe) return false;
      if (ft && r.tipo_solicitud !== ft) return false;
      if (fa && r.area_relacionada !== fa) return false;
      if (fs && r.estado !== fs) return false;
      if (fu && r.urgencia !== fu) return false;
      if (fr && (fr === SIN_AREA ? !!r.area_responsable : r.area_responsable !== fr)) return false;
      if (fb) {
        var hay = (r.folio + ' ' + r.contacto + ' ' + (r.nombre_completo || '') + ' ' + r.descripcion).toLowerCase();
        if (hay.indexOf(fb) === -1) return false;
      }
      return true;
    });
  }

  function ordenar(rows) {
    var key = _sortKey;
    var dir = _sortDir === 'asc' ? 1 : -1;
    return rows.slice().sort(function (a, b) {
      var va, vb;
      if (key === 'urgencia') { va = URGENCIA_RANK[a.urgencia] || 0; vb = URGENCIA_RANK[b.urgencia] || 0; }
      else if (key === 'estado') { va = ESTADO_RANK[a.estado] || 0; vb = ESTADO_RANK[b.estado] || 0; }
      else if (key === 'responsable') { va = nombreResponsable(a).toLowerCase(); vb = nombreResponsable(b).toLowerCase(); }
      else if (key === 'creado_en') { va = new Date(a.creado_en).getTime(); vb = new Date(b.creado_en).getTime(); }
      else { va = (a[key] || '').toString().toLowerCase(); vb = (b[key] || '').toString().toLowerCase(); }
      if (va < vb) return -1 * dir;
      if (va > vb) return 1 * dir;
      return 0;
    });
  }

  function actualizarIconosOrden() {
    document.querySelectorAll('thead th.sortable').forEach(function (th) {
      th.classList.remove('sort-asc', 'sort-desc');
      if (th.getAttribute('data-sort') === _sortKey) th.classList.add(_sortDir === 'asc' ? 'sort-asc' : 'sort-desc');
    });
  }

  function render() {
    var rows = ordenar(filtrar());

    var stats = { Nuevo: 0, 'En proceso': 0, Resuelto: 0, Cerrado: 0 };
    _all.forEach(function (r) { if (stats[r.estado] !== undefined) stats[r.estado]++; });
    document.getElementById('stats').innerHTML =
      '<div class="sc recibido"><div class="num">' + stats.Nuevo + '</div><div class="lbl">Nuevos</div></div>' +
      '<div class="sc parcial"><div class="num">' + stats['En proceso'] + '</div><div class="lbl">En proceso</div></div>' +
      '<div class="sc entregado"><div class="num">' + stats.Resuelto + '</div><div class="lbl">Resueltos</div></div>' +
      '<div class="sc total"><div class="num">' + _all.length + '</div><div class="lbl">Total</div></div>';

    var tbody = document.getElementById('tbody');
    document.getElementById('count-tag').textContent = rows.length + ' de ' + _all.length + ' · desde el ' + FECHA_CORTE_PANEL_TXT;
    document.getElementById('empty-msg').style.display = rows.length ? 'none' : '';

    tbody.innerHTML = rows.map(function (r) {
      return '<tr>' +
        '<td><strong>' + escHtml(r.folio) + '</strong></td>' +
        '<td><span class="sigla-badge sigla-' + r.empresa_sigla + '">' + escHtml(etiquetaEmpresa(r.empresa_sigla)) + '</span></td>' +
        '<td>' + escHtml(r.nombre_completo || '') + '</td>' +
        '<td>' + escHtml(r.tipo_solicitud) + '</td>' +
        '<td>' + escHtml(etiquetaAreaPqrs(r.area_relacionada, true)) + '</td>' +
        '<td>' + escHtml(r.producto_lote || '') + '</td>' +
        '<td><span class="badge ' + (URGENCIA_BADGE[r.urgencia] || '') + '">' + r.urgencia + '</span></td>' +
        '<td><span class="badge ' + (ESTADO_BADGE[r.estado] || '') + '">' + escHtml(r.estado) + '</span></td>' +
        '<td>' + escHtml(nombreResponsable(r)) + '</td>' +
        '<td>' + fmtDate(r.creado_en) + '</td>' +
        '<td><a class="btn-ver" href="detalle.html?id=' + r.id + '">Ver</a></td>' +
        '</tr>';
    }).join('');
  }

  ['f-empresa', 'f-tipo', 'f-area', 'f-estado', 'f-urgencia', 'f-responsable'].forEach(function (id) {
    document.getElementById(id).addEventListener('change', render);
  });
  document.getElementById('f-buscar').addEventListener('input', render);
  document.getElementById('btn-clear-filters').addEventListener('click', function () {
    ['f-empresa', 'f-tipo', 'f-area', 'f-estado', 'f-urgencia', 'f-responsable'].forEach(function (id) { document.getElementById(id).value = ''; });
    document.getElementById('f-buscar').value = '';
    render();
  });

  document.querySelectorAll('thead th.sortable').forEach(function (th) {
    th.addEventListener('click', function () {
      var key = th.getAttribute('data-sort');
      if (_sortKey === key) {
        _sortDir = _sortDir === 'asc' ? 'desc' : 'asc';
      } else {
        _sortKey = key;
        _sortDir = key === 'creado_en' ? 'desc' : 'asc';
      }
      actualizarIconosOrden();
      render();
    });
  });
  actualizarIconosOrden();

  cargar();
})();
