// Fotografías de soporte de un evento realizado (Eventos, migración 0047).
//
// Al pulsar «🔒 Cerrar evento» se abre el diálogo #cierre-overlay, donde Mercadeo sube las fotos que muestran que el evento se hizo y
// luego confirma el cierre. Las mismas fotos se ven (y, con el evento Realizado, se agregan o quitan) en el paso 7 del modal del evento,
// y salen en el PDF del evento («Registro fotográfico», js/panel/eventos-pdf.js). Al cerrar el evento quedan fijas (lo impone la BD).
//
// Antes de subir, cada foto se reduce a JPEG de máximo 1600 px (una foto de celular de 4–8 MB queda en unos cientos de KB: el bucket es
// del plan gratuito y el PDF las descarga todas). Tabla mercadeo_evento_fotos; archivos en el bucket privado mercadeo-adjuntos, ruta
// evento_<id>/fotos/<ts>-<n>-<nombre>.jpg. Si la fila no se guarda, el archivo subido se borra. No salen a Pedidos.
//
// La galería se dibuja en uno o varios contenedores a la vez (montar): el del paso 7 y el del diálogo de cierre muestran lo mismo.
// Los botones usan data-act (foto-abrir, foto-eliminar, fotos-reintentar) y los despacha eventos.js; el campo de archivo se escucha aquí.
// Depende de supabase-client.js (escHtml, fmtDateTime, errMsg, showToast) y de eventos-pdf.js (EVENTO_PDF.reducirImagen).
var EVENTO_FOTOS = (function () {
  var TABLA = 'mercadeo_evento_fotos';
  var BUCKET = 'mercadeo-adjuntos';
  var MAX_FOTOS = 30;                       // igual que el trigger
  var MAX_ORIGINAL = 40 * 1024 * 1024;      // lo que se acepta elegir; lo que se sube es la versión reducida
  var LADO = 1600, CALIDAD = 0.82;
  var TIPOS = /^image\//;
  // st = { sb, evento, fotos: [filas], urls: { storage_path: url }, locales: [object URLs], subiendo, cargando, error, token }
  var st = null;
  var contenedores = [];

  function esc(v) { return escHtml(v === null || v === undefined ? '' : String(v)); }
  function soloLectura() { return typeof AUTH !== 'undefined' && !!AUTH.soloLecturaMercadeo && AUTH.soloLecturaMercadeo(); }
  function editable() { return !!st && st.evento.estado === 'realizada' && !soloLectura(); }
  function nombreSeguro(n) { return String(n).replace(/\.[^.]*$/, '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60) || 'foto'; }

  // ── Dibujo ──
  function html() {
    if (!st) return '';
    if (st.cargando) return '<div class="mk-sin">Cargando fotografías…</div>';
    if (st.error) {
      return '<div class="mk-warn">No se pudieron cargar las fotografías: ' + esc(st.error) + '</div>' +
        '<button type="button" class="btn-secondary" style="margin-top:8px" data-act="fotos-reintentar">Reintentar</button>';
    }
    var edit = editable(), n = st.fotos.length;
    var h = '';
    if (n) {
      h += '<div class="ev-fotos">' + st.fotos.map(function (f, i) {
        var url = st.urls[f.storage_path];
        return '<figure class="ev-foto">' +
          '<button type="button" class="ev-foto-img" data-act="foto-abrir" data-path="' + esc(f.storage_path) + '" title="Ver la foto en tamaño completo" aria-label="Ver la foto ' + (i + 1) + ' en tamaño completo">' +
            (url ? '<img src="' + esc(url) + '" alt="Foto ' + (i + 1) + ' del evento" loading="lazy">' : '<span class="ev-foto-sin">Sin vista previa</span>') + '</button>' +
          '<figcaption><span>Foto ' + (i + 1) + ' · ' + esc(f.subido_por_nombre || '—') + '<br>' + esc(fmtDateTime(f.creado_en)) + '</span>' +
            (edit ? '<button type="button" class="btn-danger" data-act="foto-eliminar" data-id="' + esc(f.id) + '" aria-label="Eliminar la foto ' + (i + 1) + '">🗑</button>' : '') +
          '</figcaption></figure>';
      }).join('') + '</div>';
    } else if (!st.subiendo) {
      h += '<div class="mk-sin">' + (st.evento.estado === 'cerrada' ? 'El evento se cerró sin fotografías.' : 'Aún no hay fotografías.') + '</div>';
    }
    if (st.subiendo) h += '<div class="ev-foto-sub" role="status">⏳ Subiendo ' + st.subiendo + ' foto' + (st.subiendo === 1 ? '' : 's') + '…</div>';
    if (edit) {
      if (n + st.subiendo >= MAX_FOTOS) h += '<div class="ef-help">El evento ya tiene el máximo de ' + MAX_FOTOS + ' fotografías.</div>';
      else {
        h += '<label class="btn-secondary ev-foto-add">📷 Agregar fotografías' +
          '<input type="file" class="ev-foto-input" accept="image/*" multiple aria-label="Agregar fotografías del evento"></label>' +
          '<div class="ef-help">Puedes elegir varias a la vez (JPG, PNG o WebP; desde el celular también la cámara). Se reducen antes de subirlas. Máximo ' + MAX_FOTOS + ' por evento.</div>';
      }
    }
    return h;
  }

  function pintar() {
    var h = html();
    contenedores.forEach(function (el) { if (document.contains(el)) el.innerHTML = h; });
    if (st && typeof st.onCambio === 'function') st.onCambio(st.fotos.length, st.subiendo);
  }

  function montar(el) {
    if (!el || contenedores.indexOf(el) >= 0) return;
    contenedores.push(el);
    el.addEventListener('change', function (ev) {
      var inp = ev.target;
      if (inp && inp.classList && inp.classList.contains('ev-foto-input')) subir(inp.files, inp);
    });
    if (st) el.innerHTML = html();
  }

  // ── Carga ──
  // o = { sb, evento, onCambio(total, subiendo) }. Si ya está abierto el mismo evento, solo refresca el estado del evento (no relee).
  async function abrir(o) {
    if (st && st.evento.id === o.evento.id && !st.error) {
      st.evento = o.evento;
      if (o.onCambio) st.onCambio = o.onCambio;
      pintar();
      return;
    }
    soltar();
    st = { sb: o.sb, evento: o.evento, fotos: [], urls: {}, locales: [], subiendo: 0, cargando: true, error: '', token: {}, onCambio: o.onCambio };
    await cargar();
  }

  async function cargar() {
    if (!st) return;
    var token = st.token = {};
    st.cargando = true; st.error = '';
    pintar();
    var r = await st.sb.from(TABLA).select('*').eq('evento_id', st.evento.id).order('id', { ascending: true });
    if (!st || st.token !== token) return;   // se cerró o cambió de evento mientras cargaba
    st.cargando = false;
    if (r.error) { st.error = errMsg(r.error); pintar(); return; }
    st.fotos = r.data || [];
    var rutas = st.fotos.map(function (f) { return f.storage_path; }).filter(function (p) { return !st.urls[p]; });
    if (rutas.length) {
      var u = await st.sb.storage.from(BUCKET).createSignedUrls(rutas, 3600);
      if (!st || st.token !== token) return;
      // Sin URL firmada la foto se ve como «Sin vista previa»; la lista sigue y se puede abrir con el clic.
      if (!u.error && u.data) u.data.forEach(function (x) { if (x && x.signedUrl && !x.error) st.urls[x.path] = x.signedUrl; });
    }
    pintar();
  }

  function soltar() {
    if (st) {
      st.locales.forEach(function (u) { try { URL.revokeObjectURL(u); } catch (_e) { /* nada */ } });
      st.token = null;
    }
    st = null;
    contenedores.forEach(function (el) { if (document.contains(el)) el.innerHTML = ''; });
  }

  // ── Subir ──
  function aBlob(canvas) {
    return new Promise(function (res, rej) {
      canvas.toBlob(function (b) { if (b) res(b); else rej(new Error('no se pudo convertir la imagen')); }, 'image/jpeg', CALIDAD);
    });
  }

  async function subir(files, input) {
    var lista = [].slice.call(files || []);   // copia: al vaciar el input la FileList se vacía también
    if (input) input.value = '';               // así se puede volver a elegir la misma foto
    if (!st || !editable() || !lista.length) return;
    var errores = [];
    var cupo = MAX_FOTOS - st.fotos.length - st.subiendo;
    if (lista.length > cupo) {
      errores.push((lista.length - Math.max(cupo, 0)) + ' foto(s) de más (máximo ' + MAX_FOTOS + ' por evento)');
      lista = lista.slice(0, Math.max(cupo, 0));
    }
    if (!lista.length) { showToast('No se pudo subir: ' + errores.join(', '), '#e74c3c'); return; }
    var yo = st, eventoId = st.evento.id, ok = 0;
    yo.subiendo += lista.length;
    pintar();
    for (var i = 0; i < lista.length; i++) {
      var f = lista[i], path = null;
      try {
        if (!TIPOS.test(f.type || '') && !/\.(jpe?g|png|webp|heic|heif|gif|bmp)$/i.test(f.name || '')) { errores.push(f.name + ' (no es una imagen)'); continue; }
        if (f.size > MAX_ORIGINAL) { errores.push(f.name + ' (supera 40 MB)'); continue; }
        var canvas;
        try { canvas = await EVENTO_PDF.reducirImagen(f, LADO); } catch (err) { errores.push(f.name + ' (' + err.message + ')'); continue; }
        var blob = await aBlob(canvas);
        path = 'evento_' + eventoId + '/fotos/' + Date.now() + '-' + i + '-' + nombreSeguro(f.name) + '.jpg';
        var up = await yo.sb.storage.from(BUCKET).upload(path, blob, { cacheControl: '3600', upsert: false, contentType: 'image/jpeg' });
        if (up.error) { errores.push(f.name + ' (' + errMsg(up.error) + ')'); continue; }
        var ins = await yo.sb.from(TABLA).insert({
          evento_id: eventoId, storage_path: path, nombre_original: String(f.name || 'foto.jpg').slice(0, 255),
          tipo_mime: 'image/jpeg', tamano_bytes: blob.size, ancho: canvas.width, alto: canvas.height,
        }).select('*').single();
        if (ins.error) {
          await yo.sb.storage.from(BUCKET).remove([path]);
          errores.push(f.name + ' (' + errMsg(ins.error) + ')');
          continue;
        }
        ok++;
        if (st === yo) {
          var local = URL.createObjectURL(blob);   // vista previa inmediata, sin pedir otra URL firmada
          yo.locales.push(local);
          yo.urls[path] = local;
          if (!yo.fotos.some(function (x) { return x.id === ins.data.id; })) yo.fotos.push(ins.data);
        }
      } catch (err) {
        if (path) { try { await yo.sb.storage.from(BUCKET).remove([path]); } catch (_e) { /* nada */ } }
        errores.push(f.name + ' (' + ((err && err.message) || 'error inesperado') + ')');
      } finally {
        yo.subiendo = Math.max(0, yo.subiendo - 1);
        if (st === yo) pintar();
      }
    }
    if (errores.length) showToast((ok ? 'Se subieron ' + ok + '. ' : '') + 'No se pudo subir: ' + errores.join(', '), '#e74c3c');
    else if (ok) showToast('✅ ' + ok + ' foto' + (ok === 1 ? '' : 's') + ' agregada' + (ok === 1 ? '' : 's'));
  }

  // ── Ver / eliminar ──
  async function verFoto(path) {
    if (!st) return;
    var w = window.open('', '_blank');
    var r = await st.sb.storage.from(BUCKET).createSignedUrl(path, 3600);
    if (r.error || !r.data) {
      if (w) w.close();
      showToast('Error al abrir la foto: ' + errMsg(r.error || { message: 'sin URL' }), '#e74c3c');
      return;
    }
    if (w) w.location.href = r.data.signedUrl; else window.open(r.data.signedUrl, '_blank', 'noopener');
  }

  async function eliminar(id) {
    if (!st || !editable()) return;
    var yo = st, idx = -1;
    yo.fotos.forEach(function (x, i) { if (x.id === id) idx = i; });
    if (idx < 0 || !confirm('¿Eliminar la foto ' + (idx + 1) + ' del evento? Queda constancia en el historial.')) return;
    var f = yo.fotos[idx];
    var res = await yo.sb.from(TABLA).delete().eq('id', id).select('id');
    if (res.error) { showToast('Error al eliminar la foto: ' + errMsg(res.error), '#e74c3c'); return; }
    if (!res.data || !res.data.length) { showToast('No se eliminó la foto: no tienes permiso o ya no existe', '#e74c3c'); return; }
    await yo.sb.storage.from(BUCKET).remove([f.storage_path]);
    yo.fotos = yo.fotos.filter(function (x) { return x.id !== id; });
    if (st === yo) pintar();
  }

  return {
    MAX: MAX_FOTOS,
    montar: montar, abrir: abrir, soltar: soltar, recargar: cargar, subir: subir, verFoto: verFoto, eliminar: eliminar,
    // Para el diálogo de cierre: cuántas fotos hay, si quedan subidas o la carga en curso, y si la carga falló.
    total: function () { return st ? st.fotos.length : 0; },
    subiendo: function () { return st ? st.subiendo : 0; },
    cargando: function () { return !!st && st.cargando; },
    error: function () { return st ? st.error : ''; },
  };
})();
