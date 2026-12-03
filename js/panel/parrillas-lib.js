// ══════════════════════════════════════════════════════════════
// Parrillas de contenido (migración 0052): catálogos, fechas y archivos
// ══════════════════════════════════════════════════════════════
// Lo usa js/panel/parrillas.js. Aquí vive:
//  - Los catálogos (códigos ASCII de la BD → etiquetas) y los ayudantes de fechas/semanas.
//  - IMPORTAR el Excel con el que Mercadeo maneja hoy la parrilla («PARRILLA <MES> <EMPRESA>.xlsx»): encabezado (MARCA:, SECCIÓN
//    PERMANENTE:, AUDIENCIA:, PRODUCTOS CLAVE:), fila de títulos (FECHA, CANAL / TIPO, PRODUCTO / TEMA, PILAR DE CONTENIDO, FORMATO,
//    PÚBLICO OBJETIVO, OBJETIVO DE LA PIEZA, COPY / TEXTO…, ESTADO) y filas «--- SEMANA n (10 al 16 de Agosto) — tema ---». Las columnas
//    se reconocen por su título, no por su posición.
//  - EXPORTAR la parrilla a Excel con ese mismo formato (más Redes, Responsable y Link) y a PDF.
// ExcelJS 4.4.0 se carga solo al importar o exportar (cdn.jsdelivr.net); jsPDF + autotable ya vienen en la página.
var PARRILLAS = (function () {
  var CAT = {
    ESTADO_P: { borrador: 'Borrador', en_revision: 'En revisión', aprobada: 'Aprobada', cerrada: 'Cerrada' },
    ESTADO_P_COLOR: { borrador: '#718096', en_revision: '#2980b9', aprobada: '#16a085', cerrada: '#4a5568' },
    ESTADOS: [['idea', 'Idea'], ['en_diseno', 'En diseño'], ['por_aprobar', 'Por aprobar'], ['lista', 'Lista'],
      ['programada', 'Programada'], ['publicada', 'Publicada'], ['descartada', 'Descartada']],
    ESTADO_COLOR: { idea: '#a0aec0', en_diseno: '#8e44ad', por_aprobar: '#e67e22', lista: '#2980b9', programada: '#0e7490', publicada: '#27ae60', descartada: '#718096' },
    CANALES: [['feed', 'Feed'], ['reel', 'Reel / video'], ['historia', 'Historia'], ['en_vivo', 'En vivo'], ['otro', 'Otro']],
    CANAL_COLOR: { feed: '#1a5276', reel: '#c2410c', historia: '#b7791f', en_vivo: '#c0392b', otro: '#4a5568' },
    REDES: [['instagram', 'Instagram', 'IG'], ['facebook', 'Facebook', 'FB'], ['tiktok', 'TikTok', 'TT'], ['linkedin', 'LinkedIn', 'IN'],
      ['youtube', 'YouTube', 'YT'], ['whatsapp', 'WhatsApp', 'WA']],
    // Empresas con parrilla: las 5 del holding + Chía Abagó y Tecbihol (CHECK de mercadeo_parrillas).
    EMPRESAS: ['PARCELAR', 'GREEN', 'RESO', 'IASO', 'IAS', 'CHIA_ABAGO', 'TECBIHOL', 'POLINIZANDO'],
    // Sección permanente de cada empresa: el formulario de nueva parrilla la pone al elegir la empresa (se puede cambiar).
    // Tecbihol y Polinizando no tienen: el campo queda vacío.
    SECCION_PERMANENTE: { PARCELAR: 'Rompiendo mitos', CHIA_ABAGO: 'Producto de la semana', IASO: 'Agrotip de la semana',
      RESO: 'Diagnóstico Reso', GREEN: 'El beneficio Green de la semana', IAS: 'Fisiología de la semana' },
    // Estados que exigen copy (igual que el trigger) y los que ya no cuentan como pendientes.
    CON_COPY: ['por_aprobar', 'lista', 'programada', 'publicada'],
    CERRADAS: ['publicada', 'descartada'],
    // Estados de la tarea del Tablero ligada a una pieza (mismas etiquetas que mercadeo.js).
    TAREA_T: { solicitada: 'Recibido', confirmada: 'Confirmada', en_produccion: 'En producción', en_validacion: 'En validación / aprobación',
      entregada: 'Entregada / Publicada', cancelada: 'Cancelada', rechazada: 'Rechazada' },
    TAREA_COLOR: { solicitada: '#e67e22', confirmada: '#2980b9', en_produccion: '#8e44ad', en_validacion: '#0e7490', entregada: '#27ae60', cancelada: '#a0aec0', rechazada: '#c0392b' },
    HOLDING: ['PARCELAR', 'GREEN', 'RESO', 'IASO', 'IAS'],
    // Listas de los formularios (tomadas del Excel de la parrilla de agosto de Parcelar), con «Otro» para lo que no esté. Se guarda el texto
    // de la opción (o el escrito en «Otro»): no hay códigos en la BD, así que cambiar una lista no exige migración.
    FORMATOS: [
      ['Feed', ['Imagen única', 'Carrusel', 'Infografía']],
      ['Reel / video', ['Video reel']],
      ['Historia', ['Historia informativa', 'Historia con encuesta', 'Historia con cuestionario (quiz)', 'Historia con caja de preguntas',
        'Historia con botón de contacto', 'Historia paso a paso']],
      ['En vivo', ['Transmisión en vivo']],
    ],
    PUBLICOS: ['Agricultores', 'Agrónomos', 'Aplicadores', 'Exportadores', 'Almacenes y distribuidores', 'Comercializadores', 'Toda la comunidad'],
    PILARES_SUGERIDOS: ['Educativo / Fisiología', 'Producto', 'Interacción', 'Confianza', 'Comercial B2B', 'Comunidad', 'Práctico / Cuidado',
      'Sostenibilidad / Calidad', 'Guía de aplicación', 'Solución integrada'],
  };
  var MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  var DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  var LIMITES = { tema: 300, formato: 150, publico: 300, objetivo: 1000, texto: 6000, caption: 8000, pilar: 100, marca: 150, estrategia: 1000, seccion: 300, audiencia: 300, productos: 500 };

  function etiqueta(lista, k) { var c = lista.filter(function (x) { return x[0] === k; })[0]; return c ? c[1] : k; }
  function p2(n) { return String(n).padStart(2, '0'); }
  function iso(d) { return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); }
  function fecha(s) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; }
  function sinTildes(s) { return String(s === null || s === undefined ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }
  function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

  // «Agosto 2026» a partir de '2026-08-01'.
  function mesTxt(mes) { var d = fecha(mes); return d ? cap(MESES[d.getMonth()]) + ' ' + d.getFullYear() : ''; }
  function mesSiguiente(mes) { var d = fecha(mes); return d ? iso(new Date(d.getFullYear(), d.getMonth() + 1, 1)) : ''; }
  function finDeMes(mes) { var d = fecha(mes); return d ? iso(new Date(d.getFullYear(), d.getMonth() + 1, 0)) : ''; }
  // «Martes 11/08».
  function fechaCorta(f) { var d = fecha(f); return d ? DIAS[d.getDay()] + ' ' + p2(d.getDate()) + '/' + p2(d.getMonth() + 1) : ''; }
  function diaCorto(f) { var d = fecha(f); return d ? DIAS[d.getDay()].slice(0, 3) + ' ' + p2(d.getDate()) + '/' + p2(d.getMonth() + 1) : ''; }
  // Lunes de la semana de una fecha.
  function lunesDe(f) { var d = fecha(f); if (!d) return ''; d.setDate(d.getDate() - (d.getDay() + 6) % 7); return iso(d); }
  // «10 al 16 de agosto» (recortado al mes); «31 de agosto» si es un solo día.
  function rangoTxt(desde, hasta) {
    var a = fecha(desde), b = fecha(hasta);
    if (!a || !b) return '';
    if (desde === hasta) return a.getDate() + ' de ' + MESES[a.getMonth()];
    return a.getDate() + (a.getMonth() !== b.getMonth() ? ' de ' + MESES[a.getMonth()] : '') + ' al ' + b.getDate() + ' de ' + MESES[b.getMonth()];
  }
  // Semanas (lunes a domingo) que tocan el mes, numeradas desde 1; desde/hasta recortados al mes.
  function semanasDelMes(mes) {
    var ini = fecha(mes);
    if (!ini) return [];
    var fin = new Date(ini.getFullYear(), ini.getMonth() + 1, 0);
    var lunes = new Date(ini.getFullYear(), ini.getMonth(), 1 - (ini.getDay() + 6) % 7);
    var out = [], n = 1;
    while (lunes <= fin) {
      var dom = new Date(lunes.getFullYear(), lunes.getMonth(), lunes.getDate() + 6);
      out.push({ n: n++, lunes: iso(lunes), desde: iso(lunes < ini ? ini : lunes), hasta: iso(dom > fin ? fin : dom) });
      lunes = new Date(lunes.getFullYear(), lunes.getMonth(), lunes.getDate() + 7);
    }
    return out;
  }

  // ── Formato y público: listas con «Otro» ──
  function formatosPlanos() { return CAT.FORMATOS.reduce(function (a, g) { return a.concat(g[1]); }, []); }
  // La opción de la lista que corresponde EXACTAMENTE al texto (sin mayúsculas ni tildes), o null.
  function formatoOpcion(t) {
    var n = sinTildes(String(t || '').trim());
    return n ? formatosPlanos().filter(function (o) { return sinTildes(o) === n; })[0] || null : null;
  }
  // Al importar: la opción más parecida por palabras clave («Video REEL Educativo» → Video reel), o null si no se reconoce.
  function formatoDe(t) {
    var n = sinTildes(t);
    if (!n.trim()) return null;
    var exacta = formatoOpcion(t);
    if (exacta) return exacta;
    if (n.indexOf('vivo') >= 0 || n.indexOf('live') >= 0) return 'Transmisión en vivo';
    if (n.indexOf('historia') >= 0 || n.indexOf('stor') >= 0) {
      if (n.indexOf('encuesta') >= 0 || n.indexOf('sticker') >= 0) return 'Historia con encuesta';
      if (n.indexOf('cuestionario') >= 0 || n.indexOf('quiz') >= 0 || n.indexOf('trivia') >= 0) return 'Historia con cuestionario (quiz)';
      if (n.indexOf('caja') >= 0 || n.indexOf('pregunta') >= 0) return 'Historia con caja de preguntas';
      if (n.indexOf('boton') >= 0 || n.indexOf('contacto') >= 0 || n.indexOf('enlace') >= 0 || n.indexOf('link') >= 0) return 'Historia con botón de contacto';
      if (n.indexOf('paso a paso') >= 0) return 'Historia paso a paso';
      return 'Historia informativa';
    }
    if (n.indexOf('reel') >= 0 || n.indexOf('video') >= 0) return 'Video reel';
    if (n.indexOf('carrusel') >= 0 || n.indexOf('slides') >= 0) return 'Carrusel';
    if (n.indexOf('infografia') >= 0 || n.indexOf('guia de dosis') >= 0) return 'Infografía';
    if (n.indexOf('imagen') >= 0 || n.indexOf('grafica') >= 0 || n.indexOf('post') >= 0) return 'Imagen única';
    return null;
  }
  var PUBLICO_CLAVES = [
    ['Agricultores', ['agricultor', 'cultivador', 'productor', 'campesino', 'caficultor', 'floricultor']],
    ['Agrónomos', ['agronomo']],
    ['Aplicadores', ['aplicador', 'fumigador']],
    ['Exportadores', ['exportador']],
    ['Almacenes y distribuidores', ['almacen', 'distribuidor', 'tienda']],
    ['Comercializadores', ['comercializador']],
    ['Toda la comunidad', ['comunidad', 'todos', 'publico general']],
  ];
  // Texto guardado («Agricultores, Agrónomos» o el del Excel «Agricultores y Agrónomos») → { marcados (en el orden de la lista), otro }.
  function publicoPartes(t) {
    var marcados = {}, otros = [];
    String(t || '').split(/\s*(?:,|;|\/|\+|\s+y\s+|\s+e\s+)\s*/i).forEach(function (tok) {
      var n = sinTildes(tok).trim();
      if (!n) return;
      var hit = PUBLICO_CLAVES.filter(function (c) { return c[1].some(function (k) { return n.indexOf(k) >= 0; }); })[0];
      if (hit) marcados[hit[0]] = true;
      else if (otros.indexOf(tok.trim()) < 0) otros.push(tok.trim());
    });
    return { marcados: CAT.PUBLICOS.filter(function (o) { return marcados[o]; }), otro: otros.join(', ') };
  }
  function publicoTexto(marcados, otro) {
    var orden = CAT.PUBLICOS.filter(function (o) { return (marcados || []).indexOf(o) >= 0; });
    var o = String(otro || '').replace(/\s+/g, ' ').trim();
    return orden.concat(o ? [o] : []).join(', ');
  }
  // Mismo contenido aunque esté escrito distinto («Agricultores y Agrónomos» = «Agricultores, Agrónomos»).
  function publicoNormal(t) { var p = publicoPartes(t); return publicoTexto(p.marcados, p.otro); }

  // El copy se escribe como en el Excel: **negrita** y *cursiva*. En pantalla se ven así; al copiarlo para Instagram/Facebook
  // (que no los interpretan) se quitan los asteriscos.
  function copyHtml(t) {
    var h = escHtml(t || '');
    h = h.replace(/\*\*([^\n]+?)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>');
    return h.replace(/\n/g, '<br>');
  }
  function copyPlano(t) {
    return String(t || '').replace(/\*\*([^\n]+?)\*\*/g, '$1').replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1$2');
  }

  // ══════════════ Caption (texto enriquecido, migración 0054) ══════════════
  // En pantalla es un editor con negrita, cursiva, viñetas y emojis; se guarda como TEXTO con marcas, nunca como HTML:
  // **negrita**, *cursiva*, ***las dos***; la viñeta es el carácter «• » al inicio de la línea. Las marcas se leen como
  // interruptores (** cambia la negrita, * la cursiva, *** las dos) dentro de cada línea; una marca que no se cierra en su línea
  // es un asterisco literal. Así el orden de las marcas no importa y lo que escribe el editor siempre se vuelve a leer igual.
  // Un asterisco o una barra invertida que la persona ESCRIBIÓ se guardan escapados (\* y \\) para no confundirlos con marcas.
  // Texto con marcas → líneas de tramos [{ t, b, i }].
  function captionTramos(md) {
    return String(md || '').replace(/\r\n?/g, '\n').split('\n').map(function (linea) {
      var partes = linea.split(/(\\[\\*]|\*+)/);   // índices impares = escapes o corridas de asteriscos
      function marca(k) { return partes[k].charAt(0) === '*' ? partes[k].length : 0; }
      var cb = 0, ci = 0, k, n;
      for (k = 1; k < partes.length; k += 2) {
        n = marca(k);
        if (n === 2 || n === 3) cb++;
        if (n === 1 || n === 3) ci++;
      }
      var sinB = -1, sinI = -1;   // la última marca de un estilo que queda impar se toma literal
      if (cb % 2) for (k = partes.length - 2; k > 0; k -= 2) { n = marca(k); if (n === 2 || n === 3) { sinB = k; break; } }
      if (ci % 2) for (k = partes.length - 2; k > 0; k -= 2) { n = marca(k); if (n === 1 || n === 3) { sinI = k; break; } }
      var b = false, i = false, tramos = [];
      function poner(t) {
        if (!t) return;
        var u = tramos[tramos.length - 1];
        if (u && u.b === b && u.i === i) u.t += t; else tramos.push({ t: t, b: b, i: i });
      }
      partes.forEach(function (p, j) {
        if (!(j % 2)) { poner(p); return; }
        if (p.charAt(0) === '\\') { poner(p.charAt(1)); return; }
        var n = p.length;
        if (n > 3) { poner(p); return; }
        var tb = (n === 2 || n === 3) && j !== sinB, ti = (n === 1 || n === 3) && j !== sinI;
        poner(((n === 2 || n === 3) && !tb ? '**' : '') + ((n === 1 || n === 3) && !ti ? '*' : ''));
        if (tb) b = !b;
        if (ti) i = !i;
      });
      return tramos;
    });
  }
  // Líneas de tramos → texto con marcas. Los espacios de los bordes quedan fuera de las marcas («**hola** mundo»), los espacios
  // al final de cada línea y las líneas vacías del principio y del final se quitan.
  function captionTexto(lineas) {
    return lineas.map(function (tramos) {
      var s = '', b = false, i = false, pend = '';
      tramos.forEach(function (r) {
        var m = /^(\s*)([\s\S]*?)(\s*)$/.exec(r.t || '');
        if (!m[2]) { pend += r.t || ''; return; }
        var cierra = (i && !r.i ? '*' : '') + (b && !r.b ? '**' : ''), abre = (r.b && !b ? '**' : '') + (r.i && !i ? '*' : '');
        s += cierra + pend + m[1] + abre + m[2].replace(/[\\*]/g, '\\$&');
        b = r.b; i = r.i; pend = m[3];
      });
      return s + (i ? '*' : '') + (b ? '**' : '');
    }).join('\n').replace(/^\n+|\n+$/g, '');
  }
  // Mismo caption aunque esté escrito distinto (para no reenviar un cambio que solo es de escritura).
  function captionCanon(md) { return captionTexto(captionTramos(md)); }
  function captionPlano(md) {
    return captionTramos(md).map(function (l) { return l.map(function (r) { return r.t; }).join(''); }).join('\n').trim();
  }
  // bloques = true: una <div> por línea (así lo arma el editor); si no, líneas separadas con <br> (tabla, vista previa).
  function captionHtml(md, bloques) {
    var lineas = captionTramos(md).map(function (tramos) {
      return tramos.map(function (r) {
        var h = escHtml(r.t);
        if (r.i) h = '<i>' + h + '</i>';
        if (r.b) h = '<b>' + h + '</b>';
        return h;
      }).join('');
    });
    if (lineas.length === 1 && !lineas[0]) return '';
    return bloques ? lineas.map(function (h) { return '<div>' + (h || '<br>') + '</div>'; }).join('') : lineas.join('<br>');
  }
  // Contenido del editor (contenteditable) → texto con marcas. Solo se toman texto, saltos de línea, negrita y cursiva:
  // cualquier otro formato (subrayado, colores, enlaces, tamaños) se descarta.
  // html = true para HTML pegado de otra parte (Word, Google Docs): ahí los saltos y espacios repetidos del código no cuentan.
  function captionDeDom(raiz, html) {
    var lineas = [[]];
    function actual() { return lineas[lineas.length - 1]; }
    function nueva() { lineas.push([]); }
    function poner(t, b, i) {
      t = String(t);
      if (html) t = t.replace(/[ \t\r\n\f]+/g, ' ');
      t.replace(/ /g, ' ').split('\n').forEach(function (p, k) {
        if (k) nueva();
        if (html && !actual().length) p = p.replace(/^ +/, '');
        if (!p) return;
        var l = actual(), u = l[l.length - 1];
        if (u && u.b === b && u.i === i) u.t += p; else l.push({ t: p, b: b, i: i });
      });
    }
    var BLOQUE = /^(DIV|P|LI|UL|OL|H[1-6]|BLOCKQUOTE|PRE|SECTION|ARTICLE|HEADER|FOOTER|TABLE|TR)$/;
    function recorrer(n, b, i) {
      if (n.nodeType === 3) { poner(n.nodeValue, b, i); return; }
      if (n.nodeType !== 1) return;
      var tag = n.nodeName;
      if (tag === 'BR') { nueva(); return; }
      if (/^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT)$/.test(tag)) return;
      if (tag === 'B' || tag === 'STRONG') b = true;
      if (tag === 'I' || tag === 'EM') i = true;
      var st = n.style;
      if (st) {
        var fw = st.fontWeight;
        if (fw === 'bold' || fw === 'bolder' || +fw >= 600) b = true;
        else if (fw === 'normal' || fw === 'lighter' || (+fw && +fw < 600)) b = false;
        if (st.fontStyle === 'italic' || st.fontStyle === 'oblique') i = true;
        else if (st.fontStyle === 'normal') i = false;
      }
      var bloque = BLOQUE.test(tag);
      if (bloque && actual().length) nueva();
      if (tag === 'LI') poner('• ', false, false);
      for (var c = n.firstChild; c; c = c.nextSibling) recorrer(c, b, i);
      if (bloque && actual().length) nueva();
    }
    for (var c = raiz.firstChild; c; c = c.nextSibling) recorrer(c, false, false);
    return captionTexto(lineas);
  }
  // Celda de Excel → texto con marcas (los tramos en negrita/cursiva del Excel se conservan).
  function captionDeCelda(v) {
    if (v && typeof v === 'object' && Array.isArray(v.richText)) {
      var lineas = [[]];
      v.richText.forEach(function (r) {
        var f = r.font || {};
        String(r.text || '').replace(/\r\n?/g, '\n').split('\n').forEach(function (p, k) {
          if (k) lineas.push([]);
          if (p) lineas[lineas.length - 1].push({ t: p, b: !!f.bold, i: !!f.italic });
        });
      });
      return captionTexto(lineas);
    }
    return captionCanon(txt(valorCelda(v)));
  }
  // Texto con marcas → valor de celda de ExcelJS con texto enriquecido (negrita y cursiva de verdad en el Excel).
  function captionACelda(md) {
    var runs = [];
    captionTramos(md).forEach(function (l, k) {
      if (k) runs.push({ text: '\n' });
      l.forEach(function (r) {
        var run = { text: r.t };
        if (r.b || r.i) run.font = { bold: r.b, italic: r.i };
        runs.push(run);
      });
    });
    if (!runs.some(function (r) { return r.font; })) return captionPlano(md);
    return { richText: runs };
  }

  // ══════════════ ExcelJS (se carga al usarlo) ══════════════
  var EXCELJS_URL = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
  var cargandoExcel = null;
  function cargarExcelJS() {
    if (window.ExcelJS) return Promise.resolve();
    if (cargandoExcel) return cargandoExcel;
    cargandoExcel = new Promise(function (ok, mal) {
      var s = document.createElement('script');
      s.src = EXCELJS_URL;
      s.onload = function () { window.ExcelJS ? ok() : mal(new Error('No se pudo cargar la librería de Excel')); };
      s.onerror = function () { cargandoExcel = null; mal(new Error('No se pudo cargar la librería de Excel (¿sin conexión a internet?)')); };
      document.head.appendChild(s);
    });
    return cargandoExcel;
  }

  // Texto de una celda de ExcelJS (texto enriquecido, hipervínculo, fórmula o valor simple). Las fechas se devuelven como Date.
  function valorCelda(v) {
    if (v === null || v === undefined) return '';
    if (v instanceof Date) return v;
    if (typeof v === 'object') {
      if (Array.isArray(v.richText)) return v.richText.map(function (r) { return r.text || ''; }).join('');
      if (v.text !== undefined) return valorCelda(v.text);
      if (v.result !== undefined) return valorCelda(v.result);
      return '';
    }
    return String(v);
  }
  function txt(v) { return v instanceof Date ? '' : String(v).replace(/\r\n?/g, '\n').trim(); }

  // Columnas por su título (en este orden de prioridad: «PÚBLICO OBJETIVO» es público, no objetivo).
  var COLUMNAS = [
    ['fecha', function (t) { return t === 'fecha' || t.indexOf('fecha') === 0; }],
    ['hora', function (t) { return t === 'hora' || t.indexOf('hora ') === 0; }],
    ['canal', function (t) { return t.indexOf('canal') >= 0 || t === 'tipo'; }],
    ['tema', function (t) { return t.indexOf('tema') >= 0 || t.indexOf('producto') >= 0; }],
    ['pilar', function (t) { return t.indexOf('pilar') >= 0; }],
    ['formato', function (t) { return t.indexOf('formato') >= 0; }],
    ['publico', function (t) { return t.indexOf('publico') >= 0 || t.indexOf('audiencia') >= 0; }],
    ['objetivo', function (t) { return t.indexOf('objetivo') >= 0; }],
    ['caption', function (t) { return t.indexOf('caption') >= 0 || t.indexOf('pie de foto') >= 0; }],
    ['texto', function (t) { return t.indexOf('copy') >= 0 || t.indexOf('texto') >= 0; }],
    ['estado', function (t) { return t === 'estado' || t.indexOf('estado') === 0; }],
    ['redes', function (t) { return t.indexOf('redes') >= 0 || t.indexOf('red social') >= 0; }],
    ['responsable', function (t) { return t.indexOf('responsable') >= 0; }],
    ['link', function (t) { return t.indexOf('link') >= 0 || t.indexOf('enlace') >= 0 || t.indexOf('url') === 0; }],
  ];

  function canalDe(t) {
    var n = sinTildes(t);
    if (!n) return 'feed';
    if (n.indexOf('historia') >= 0 || n.indexOf('story') >= 0 || n.indexOf('stories') >= 0) return 'historia';
    if (n.indexOf('vivo') >= 0 || n.indexOf('live') >= 0) return 'en_vivo';
    if (n.indexOf('video') >= 0 || n.indexOf('reel') >= 0) return 'reel';
    if (n.indexOf('feed') >= 0 || n.indexOf('post') >= 0 || n.indexOf('carrusel') >= 0 || n.indexOf('grafica') >= 0 || n.indexOf('imagen') >= 0) return 'feed';
    return 'otro';
  }
  function estadoDe(t) {
    var n = sinTildes(t);
    if (!n) return 'idea';
    if (n.indexOf('publicad') >= 0) return 'publicada';
    if (n.indexOf('programad') >= 0) return 'programada';
    if (n.indexOf('por aprobar') >= 0 || n.indexOf('revision') >= 0 || n.indexOf('aprobacion') >= 0) return 'por_aprobar';
    if (n.indexOf('list') === 0 || n.indexOf('aprobad') >= 0 || n.indexOf('terminad') >= 0) return 'lista';
    if (n.indexOf('diseno') >= 0 || n.indexOf('produccion') >= 0 || n.indexOf('proceso') >= 0) return 'en_diseno';
    if (n.indexOf('descart') >= 0 || n.indexOf('cancel') >= 0) return 'descartada';
    return 'idea';
  }
  function redesDe(t) {
    var n = sinTildes(t), out = [];
    var claves = { instagram: ['instagram', ' ig', 'ig '], facebook: ['facebook', ' fb', 'fb '], tiktok: ['tiktok', 'tik tok'], linkedin: ['linkedin'], youtube: ['youtube'], whatsapp: ['whatsapp'] };
    Object.keys(claves).forEach(function (k) {
      if (claves[k].some(function (c) { return (' ' + n + ' ').indexOf(c) >= 0; })) out.push(k);
    });
    return out;
  }
  // Nombre legible: la razón social de las 5 del holding; el nombre de la lista de adicionales para las demás (Chía Abagó, Polinizando…).
  function nombreEmp(s) {
    var x = EMPRESAS_EXTRA.concat(EMPRESAS_PARRILLAS).filter(function (e) { return e.sigla === s; })[0];
    return x ? x.nombre : nombreEmpresa(s);
  }
  // Empresa a partir del título / marca / nombre del archivo.
  function empresaDe(t) {
    var n = ' ' + sinTildes(t).replace(/[^a-z0-9]+/g, ' ') + ' ';
    if (n.indexOf(' parcelar ') >= 0) return 'PARCELAR';
    if (n.indexOf(' green ') >= 0) return 'GREEN';
    if (n.indexOf(' chia ') >= 0 || n.indexOf(' abago ') >= 0) return 'CHIA_ABAGO';
    if (n.indexOf(' tecbihol ') >= 0) return 'TECBIHOL';
    if (n.indexOf(' polinizando ') >= 0) return 'POLINIZANDO';
    if (n.indexOf(' iaso ') >= 0 || n.indexOf('agropecuarios sostenibles') >= 0) return 'IASO';
    if (n.indexOf(' reso ') >= 0) return 'RESO';
    if (n.indexOf(' ias ') >= 0 || n.indexOf('agropecuarios de la sabana') >= 0) return 'IAS';
    return '';
  }
  function mesDeTexto(t) {
    var n = sinTildes(t);
    for (var i = 0; i < 12; i++) if (new RegExp('(^|[^a-z])' + MESES[i] + '([^a-z]|$)').test(n)) return i;
    return -1;
  }
  // Fecha de la columna FECHA: un Date de Excel o un texto como «Martes 11/08», «11/08/2026», «11-08».
  function leerFecha(v) {
    if (v instanceof Date && !isNaN(v)) {
      // ExcelJS da las fechas en UTC: se toman día/mes/año UTC para no correr un día en Colombia.
      return { dia: v.getUTCDate(), mes: v.getUTCMonth(), anio: v.getUTCFullYear(), dow: null, hora: '' };
    }
    var s = txt(v), m = /(\d{1,2})\s*[\/.-]\s*(\d{1,2})(?:\s*[\/.-]\s*(\d{2,4}))?/.exec(s);
    if (!m) return null;
    var dia = +m[1], mes = +m[2] - 1, anio = m[3] ? +m[3] : null;
    if (anio !== null && anio < 100) anio += 2000;
    if (dia < 1 || dia > 31 || mes < 0 || mes > 11) return null;
    var n = sinTildes(s), dow = null;
    ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'].forEach(function (d, i) { if (n.indexOf(d) >= 0) dow = i; });
    var h = /(\d{1,2}):(\d{2})/.exec(s.slice(m.index + m[0].length));
    return { dia: dia, mes: mes, anio: anio, dow: dow, hora: h ? p2(+h[1]) + ':' + h[2] : '' };
  }
  function cortar(s, max, campo, fila, avisos) {
    if (s.length <= max) return s;
    avisos.push('Fila ' + fila + ': «' + campo + '» tenía ' + s.length + ' caracteres; se guardaron los primeros ' + max + '.');
    return s.slice(0, max);
  }

  // Lee el archivo y devuelve lo que encontró (sin fechas resueltas: eso lo hace armarFechas con el año/mes elegidos).
  async function leerExcel(file) {
    await cargarExcelJS();
    var wb = new window.ExcelJS.Workbook();
    await wb.xlsx.load(await file.arrayBuffer());
    var hoja = null, filaTit = 0, cols = {};
    wb.worksheets.some(function (ws) {
      var maxF = Math.min(ws.rowCount, 80);
      for (var r = 1; r <= maxF; r++) {
        var c = {}, row = ws.getRow(r);
        for (var k = 1; k <= Math.min(ws.columnCount || 30, 30); k++) {
          var t = sinTildes(txt(valorCelda(row.getCell(k).value)));
          if (!t) continue;
          for (var j = 0; j < COLUMNAS.length; j++) {
            if (!c[COLUMNAS[j][0]] && COLUMNAS[j][1](t)) { c[COLUMNAS[j][0]] = k; break; }
          }
        }
        if (c.fecha && c.tema) { hoja = ws; filaTit = r; cols = c; return true; }
      }
      return false;
    });
    if (!hoja) throw new Error('No se encontró la fila de títulos (debe tener al menos «FECHA» y «PRODUCTO / TEMA»). ¿Es el formato de la parrilla?');

    var res = { hoja: hoja.name, titulo: '', marca: '', estrategia: '', seccion: '', audiencia: '', productos: '', mesTexto: -1,
      semanas: [], filas: [], avisos: [], columnas: Object.keys(cols) };

    // Encabezado: lo que está arriba de la fila de títulos.
    var ETIQ = { 'marca': 'marca', 'seccion permanente': 'seccion', 'seccion': 'seccion', 'audiencia': 'audiencia', 'productos clave': 'productos', 'productos': 'productos', 'estrategia': 'estrategia' };
    var textosArriba = [];
    for (var r = 1; r < filaTit; r++) {
      var row = hoja.getRow(r), celdas = [];
      for (var k = 1; k <= Math.min(hoja.columnCount || 30, 30); k++) celdas.push(txt(valorCelda(row.getCell(k).value)));
      for (k = 0; k < celdas.length; k++) {
        var t = celdas[k];
        if (!t) continue;
        var et = sinTildes(t).replace(/\s*:\s*$/, '');
        if (/:\s*$/.test(t) && ETIQ[et]) {
          var val = '';
          for (var j = k + 1; j < celdas.length; j++) if (celdas[j] && celdas[j] !== t) { val = celdas[j]; break; }
          if (val && !res[ETIQ[et]]) res[ETIQ[et]] = val;
          continue;
        }
        // Las celdas combinadas repiten el texto: solo la primera vez.
        if (textosArriba.indexOf(t) < 0 && Object.keys(ETIQ).every(function (e) { return res[ETIQ[e]] !== t; })) textosArriba.push(t);
      }
    }
    textosArriba.forEach(function (t) {
      if (!res.titulo && /parrilla/i.test(t)) { res.titulo = t; return; }
      if (!res.estrategia && t !== res.titulo) {
        // «Estrategia … | 3 Pubs/semana + Historias | Mes: Agosto» → sin el «Mes: …»
        res.estrategia = t.split('|').map(function (x) { return x.trim(); }).filter(function (x) { return x && !/^mes\s*:/i.test(x); }).join(' | ');
      }
      if (res.mesTexto < 0) { var mm = /mes\s*:\s*([a-záéíóú]+)/i.exec(t); if (mm) res.mesTexto = mesDeTexto(mm[1]); }
    });
    if (res.mesTexto < 0) res.mesTexto = mesDeTexto(res.titulo);

    // Filas de piezas y de semanas.
    var semana = null;
    for (r = filaTit + 1; r <= hoja.rowCount; r++) {
      var fila = hoja.getRow(r);
      var get = function (key) { return cols[key] ? valorCelda(fila.getCell(cols[key]).value) : ''; };
      var vFecha = get('fecha'), tFecha = txt(vFecha);
      var todo = [];
      for (k = 1; k <= Math.min(hoja.columnCount || 30, 30); k++) { var tt = txt(valorCelda(fila.getCell(k).value)); if (tt) todo.push(tt); }
      if (!todo.length && !(vFecha instanceof Date)) continue;
      var primero = todo[0] || '';
      // Fila de semana: «--- SEMANA 1 (10 al 16 de Agosto) — tema ---» (combinada a lo ancho).
      if (!(vFecha instanceof Date) && (/^\s*-{2,}/.test(primero) || /^\s*semana\s*\d/i.test(primero)) && !leerFecha(tFecha && /semana/i.test(tFecha) ? '' : tFecha)) {
        var limpio = primero.replace(/^[\s-]+|[\s-]+$/g, '');
        var rango = /\(\s*(\d{1,2})\s*(?:al|a|-)\s*(\d{1,2})/i.exec(limpio);
        var tema = limpio.replace(/^semana\s*\d*\s*(\([^)]*\))?\s*[—–-]*\s*/i, '').trim();
        semana = { dia: rango ? +rango[1] : null, tema: tema.slice(0, 300), fila: r };
        res.semanas.push(semana);
        continue;
      }
      var f = leerFecha(vFecha);
      var temaP = txt(get('tema'));
      if (!f) { res.avisos.push('Fila ' + r + ': no se entendió la fecha «' + (tFecha || '(vacía)') + '»; la fila no se importa.'); continue; }
      if (temaP.length < 3) { res.avisos.push('Fila ' + r + ': sin «Producto / tema»; la fila no se importa.'); continue; }
      var pz = {
        fila: r, f: f, semana: semana,
        canalTexto: txt(get('canal')),
        canal: canalDe(txt(get('canal'))),
        tema: cortar(temaP, LIMITES.tema, 'Producto / tema', r, res.avisos),
        pilar: txt(get('pilar')).replace(/\s+/g, ' ').slice(0, LIMITES.pilar),
        formato: cortar(txt(get('formato')), LIMITES.formato, 'Formato', r, res.avisos),
        publico: cortar(txt(get('publico')), LIMITES.publico, 'Público', r, res.avisos),
        objetivo: cortar(txt(get('objetivo')), LIMITES.objetivo, 'Objetivo', r, res.avisos),
        texto: cortar(txt(get('texto')), LIMITES.texto, 'Copy', r, res.avisos),
        caption: cols.caption ? cortar(captionDeCelda(fila.getCell(cols.caption).value), LIMITES.caption, 'Caption', r, res.avisos) : '',
        estadoTexto: txt(get('estado')),
        estado: estadoDe(txt(get('estado'))),
        redes: redesDe(txt(get('redes'))),
        responsable: txt(get('responsable')),
        link: txt(get('link')),
        hora: f.hora || (function () { var h = /(\d{1,2}):(\d{2})/.exec(txt(get('hora'))); return h ? p2(+h[1]) + ':' + h[2] : ''; })(),
      };
      if (pz.pilar.length === 1) pz.pilar = '';
      if (pz.link && !/^https?:\/\/\S+$/i.test(pz.link)) pz.link = '';
      if (CAT.CON_COPY.indexOf(pz.estado) >= 0 && !pz.texto) {
        res.avisos.push('Fila ' + r + ': estaba «' + pz.estadoTexto + '» pero sin copy; entra como «Idea».');
        pz.estado = 'idea';
      }
      res.filas.push(pz);
    }
    if (!res.filas.length) throw new Error('El archivo no tiene piezas que se puedan importar (filas con fecha y tema debajo de los títulos).');
    res.fichas = leerFichas(wb, hoja, res.avisos);
    return res;
  }

  // Hoja de fichas técnicas («RESUMEN TÉCNICO DE PRODUCTOS»): títulos PRODUCTO, TIPO DE PRODUCTO, REGISTRO ICA, COMPOSICIÓN PRINCIPAL,
  // MODO DE ACCIÓN / BENEFICIOS CLAVE, ROL EN LA SECCIÓN Y EFECTO SINÉRGICO (y DOSIS, si existe). Es opcional.
  var COLS_FICHA = [
    ['nombre', function (t) { return t === 'producto' || (t.indexOf('producto') === 0 && t.indexOf('tipo') < 0 && t.indexOf('clave') < 0); }],
    ['tipo', function (t) { return t.indexOf('tipo') >= 0; }],
    ['registro_ica', function (t) { return t.indexOf('registro') >= 0 || t === 'ica'; }],
    ['composicion', function (t) { return t.indexOf('composicion') >= 0; }],
    ['beneficios', function (t) { return t.indexOf('modo de accion') >= 0 || t.indexOf('beneficio') >= 0; }],
    ['rol', function (t) { return t.indexOf('rol ') === 0 || t === 'rol' || t.indexOf('sinergi') >= 0; }],
    ['dosis', function (t) { return t.indexOf('dosis') >= 0; }],
  ];
  var LIM_FICHA = { nombre: 100, tipo: 200, registro_ica: 60, composicion: 1500, beneficios: 2000, rol: 1500, dosis: 500 };
  function leerFichas(wb, hojaParrilla, avisos) {
    var out = [];
    wb.worksheets.forEach(function (ws) {
      if (ws === hojaParrilla || out.length) return;
      var maxF = Math.min(ws.rowCount, 40), fila = 0, cols = {};
      for (var r = 1; r <= maxF && !fila; r++) {
        var c = {}, row = ws.getRow(r);
        for (var k = 1; k <= Math.min(ws.columnCount || 20, 20); k++) {
          var t = sinTildes(txt(valorCelda(row.getCell(k).value)));
          if (!t) continue;
          for (var j = 0; j < COLS_FICHA.length; j++) if (!c[COLS_FICHA[j][0]] && COLS_FICHA[j][1](t)) { c[COLS_FICHA[j][0]] = k; break; }
        }
        if (c.nombre && (c.registro_ica || c.composicion || c.beneficios)) { fila = r; cols = c; }
      }
      if (!fila) return;
      for (r = fila + 1; r <= ws.rowCount; r++) {
        var rw = ws.getRow(r), f = {};
        Object.keys(cols).forEach(function (key) {
          var v = txt(valorCelda(rw.getCell(cols[key]).value));
          if (v.length > LIM_FICHA[key]) { avisos.push('Fichas, fila ' + r + ': «' + key + '» se recortó a ' + LIM_FICHA[key] + ' caracteres.'); v = v.slice(0, LIM_FICHA[key]); }
          f[key] = v;
        });
        if (!f.nombre) continue;
        if (f.nombre.length < 2) { avisos.push('Fichas, fila ' + r + ': nombre de producto muy corto; no se importa.'); continue; }
        f.nombre = f.nombre.replace(/\s+/g, ' ');
        if (out.some(function (x) { return sinTildes(x.nombre) === sinTildes(f.nombre); })) continue;
        if (out.length >= 20) { avisos.push('Fichas: más de 20 productos; solo se importan los primeros 20.'); break; }
        out.push(f);
      }
    });
    return out;
  }

  // Mes y año más probables: el mes que más se repite en las fechas (o el del título); el año, el que hace coincidir más días de
  // la semana escritos («Martes 11/08») y, si empatan, el más cercano a hoy.
  function sugerirMes(res) {
    var cuenta = {}, conAnio = {};
    res.filas.forEach(function (p) { cuenta[p.f.mes] = (cuenta[p.f.mes] || 0) + 1; if (p.f.anio) conAnio[p.f.anio] = (conAnio[p.f.anio] || 0) + 1; });
    var mes = res.mesTexto;
    var top = Object.keys(cuenta).sort(function (a, b) { return cuenta[b] - cuenta[a]; })[0];
    if (top !== undefined) mes = +top;
    if (mes < 0) mes = new Date().getMonth();
    var hoy = new Date(), y0 = hoy.getFullYear(), mejor = null;
    var anios = Object.keys(conAnio);
    if (anios.length) {
      mejor = +anios.sort(function (a, b) { return conAnio[b] - conAnio[a]; })[0];
    } else {
      [y0 - 1, y0, y0 + 1].forEach(function (y) {
        var pts = res.filas.filter(function (p) { return p.f.mes === mes && p.f.dow !== null && new Date(y, mes, p.f.dia).getDay() === p.f.dow; }).length;
        var dist = Math.abs(new Date(y, mes, 15) - hoy);
        if (!mejor || pts > mejor.pts || (pts === mejor.pts && dist < mejor.dist)) mejor = { y: y, pts: pts, dist: dist };
      });
      mejor = mejor.y;
    }
    return iso(new Date(mejor, mes, 1));
  }

  // Con el mes elegido: fecha de cada pieza (el día del Excel en ese mes/año), semanas con su lunes, pilares y avisos.
  function armarFechas(res, mes, equipo, redesDefecto) {
    var ini = fecha(mes), y = ini.getFullYear(), m = ini.getMonth(), ult = new Date(y, m + 1, 0).getDate();
    var avisos = [], piezas = [], pilares = [], noCoincide = 0;
    var hoy = today();
    res.filas.forEach(function (p) {
      if (p.f.mes !== m) { avisos.push('Fila ' + p.fila + ': la fecha es de ' + MESES[p.f.mes] + ', no de ' + MESES[m] + '; la fila no se importa.'); return; }
      if (p.f.dia > ult) { avisos.push('Fila ' + p.fila + ': ' + MESES[m] + ' no tiene día ' + p.f.dia + '; la fila no se importa.'); return; }
      var d = new Date(y, m, p.f.dia);
      if (p.f.dow !== null && d.getDay() !== p.f.dow) noCoincide++;
      var pilar = p.pilar;
      if (pilar) {
        var ya = pilares.filter(function (x) { return sinTildes(x) === sinTildes(pilar); })[0];
        if (ya) pilar = ya;
        else if (pilares.length < 30) pilares.push(pilar);
        else { avisos.push('Fila ' + p.fila + ': ya hay 30 pilares; el pilar «' + pilar + '» no se importa.'); pilar = ''; }
      }
      var resp = null;
      if (p.responsable) {
        var n = sinTildes(p.responsable);
        var u = (equipo || []).filter(function (x) { return sinTildes(x.nombre) === n; })[0] ||
          (equipo || []).filter(function (x) { return sinTildes(x.nombre).indexOf(n) >= 0 || n.indexOf(sinTildes(x.nombre)) >= 0; })[0];
        if (u) resp = u.id; else avisos.push('Fila ' + p.fila + ': el responsable «' + p.responsable + '» no es del equipo de Mercadeo; queda sin responsable.');
      }
      var fIso = iso(d);
      piezas.push({
        fecha: fIso, hora: p.hora || null, canal: p.canal, redes: p.redes.length ? p.redes : redesDefecto.slice(),
        // Formato y público se llevan a las listas del formulario; un formato que no se reconoce entra tal cual (queda como «Otro»).
        tema: p.tema, pilar: pilar || null, formato: (formatoDe(p.formato) || p.formato).slice(0, LIMITES.formato),
        publico: publicoNormal(p.publico).slice(0, LIMITES.publico), objetivo: p.objetivo, texto: p.texto, caption: p.caption || '',
        _formatoTexto: p.formato,
        estado: p.estado, responsable: resp, link_publicacion: p.link || null,
        publicada_fecha: p.estado === 'publicada' ? (fIso < hoy ? fIso : hoy) : null,
        _fila: p.fila, _canalTexto: p.canalTexto, _estadoTexto: p.estadoTexto,
      });
    });
    if (noCoincide) avisos.unshift(noCoincide + ' fecha(s) no coinciden con el día de la semana escrito en el Excel en ' + MESES[m] + ' de ' + y + ': revisa el año.');
    // Tema de cada semana, por su lunes: el día del rango «(10 al 16 …)» o, si no lo tiene, la primera pieza que le sigue.
    var semanas = [], vistos = {};
    res.semanas.forEach(function (s) {
      if (!s.tema) return;
      var base = null;
      if (s.dia && s.dia <= ult) base = iso(new Date(y, m, s.dia));
      else {
        var sig = piezas.filter(function (pz) { return res.filas.some(function (f) { return f.fila === pz._fila && f.semana === s; }); })[0];
        if (sig) base = sig.fecha;
      }
      if (!base) { avisos.push('Fila ' + s.fila + ': no se pudo ubicar la semana «' + s.tema.slice(0, 60) + '»; su tema no se importa.'); return; }
      var lunes = lunesDe(base);
      if (vistos[lunes]) return;
      vistos[lunes] = true;
      semanas.push({ lunes: lunes, tema: s.tema });
    });
    return { piezas: piezas, semanas: semanas, pilares: pilares, avisos: avisos };
  }

  // ══════════════ Exportar a Excel (mismo formato que el archivo de Mercadeo) ══════════════
  var AZUL = 'FF0A2540', AZUL_SEM = 'FF1A3B5C', NARANJA = 'FFFFF3E0';
  function nombreBase(par) {
    return ('PARRILLA ' + MESES[fecha(par.mes).getMonth()].toUpperCase() + ' ' + fecha(par.mes).getFullYear() + ' ' + etiquetaEmpresa(par.empresa))
      .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 _-]+/g, '').trim();
  }
  // productos: [{ nombre, tipo, registro_ica, composicion, beneficios, dosis, rol }] (fichas de la parrilla, migración 0053).
  async function exportarExcel(par, piezas, semanas, nombres, productos) {
    await cargarExcelJS();
    var wb = new window.ExcelJS.Workbook();
    wb.creator = 'Panel de Mercadeo';
    var nomHoja = ('PARRILLA ' + etiquetaEmpresa(par.empresa) + ' - ' + MESES[fecha(par.mes).getMonth()].toUpperCase()).replace(/[\[\]:*?\/\\]/g, '').slice(0, 31);
    var ws = wb.addWorksheet(nomHoja, { views: [{ state: 'frozen', ySplit: 9 }] });
    [15, 18, 28, 22, 24, 28, 28, 55, 50, 15, 18, 18, 30].forEach(function (w, i) { ws.getColumn(i + 1).width = w; });
    var blanco = { argb: 'FFFFFFFF' };
    var titulo = 'PARRILLA DE CONTENIDO DIGITAL - ' + (par.marca || nombreEmp(par.empresa));
    ws.getCell('B2').value = titulo; ws.mergeCells('B2:M2');
    ws.getCell('B2').font = { bold: true, size: 14, color: { argb: AZUL } };
    ws.getCell('B3').value = (par.estrategia ? par.estrategia + ' | ' : '') + 'Mes: ' + cap(MESES[fecha(par.mes).getMonth()]) + ' ' + fecha(par.mes).getFullYear();
    ws.mergeCells('B3:M3');
    ws.getCell('B3').font = { italic: true, color: { argb: 'FF4A5568' } };
    var enc = [
      ['B5', 'MARCA:', 'C5', par.marca || nombreEmp(par.empresa), 'C5:D5'], ['E5', 'SECCIÓN PERMANENTE:', 'F5', par.seccion_permanente, 'F5:H5'],
      ['B6', 'AUDIENCIA:', 'C6', par.audiencia, 'C6:D6'], ['E6', 'PRODUCTOS CLAVE:', 'F6', par.productos_clave, 'F6:H6'],
      ['B7', 'REDES:', 'C7', (par.redes || []).map(function (r) { return etiqueta(CAT.REDES, r); }).join(', '), 'C7:D7'],
      ['E7', 'ESTADO:', 'F7', estadoParrillaTxt(par), 'F7:H7'],
    ];
    enc.forEach(function (e) {
      ws.getCell(e[0]).value = e[1]; ws.getCell(e[0]).font = { bold: true, color: { argb: AZUL } };
      ws.getCell(e[2]).value = e[3] || ''; ws.mergeCells(e[4]);
      ws.getCell(e[2]).alignment = { wrapText: true, vertical: 'top' };
    });
    if ((par.pilares || []).length) {
      ws.getCell('J5').value = 'PILARES:'; ws.getCell('J5').font = { bold: true, color: { argb: AZUL } };
      ws.getCell('K5').value = par.pilares.join(', '); ws.mergeCells('K5:M6');
      ws.getCell('K5').alignment = { wrapText: true, vertical: 'top' };
    }
    var TIT = ['FECHA', 'CANAL / TIPO', 'PRODUCTO / TEMA', 'PILAR DE CONTENIDO', 'FORMATO', 'PÚBLICO OBJETIVO', 'OBJETIVO DE LA PIEZA',
      'COPY / TEXTO Y ELEMENTOS INTERACTIVOS', 'CAPTION', 'ESTADO', 'REDES', 'RESPONSABLE', 'LINK DE PUBLICACIÓN'];
    var filaT = ws.getRow(9);
    TIT.forEach(function (t, i) {
      var c = filaT.getCell(i + 1);
      c.value = t; c.font = { bold: true, color: blanco }; c.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: AZUL } };
    });
    filaT.height = 30;
    var r = 10;
    semanasDelMes(par.mes).forEach(function (s) {
      var dePieza = piezas.filter(function (p) { return p.fecha >= s.desde && p.fecha <= s.hasta; });
      var tema = semanas[s.lunes] ? semanas[s.lunes].tema : '';
      if (!dePieza.length && !tema) return;
      ws.mergeCells('A' + r + ':M' + r);
      var c = ws.getCell('A' + r);
      c.value = '--- SEMANA ' + s.n + ' (' + rangoTxt(s.desde, s.hasta).replace(/ de ([a-z]+)$/, function (_m, mm) { return ' de ' + cap(mm); }) + ')' + (tema ? ' — ' + tema : '') + ' ---';
      c.font = { bold: true, color: blanco }; c.alignment = { wrapText: true, vertical: 'middle' };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: AZUL_SEM } };
      ws.getRow(r).height = 22;
      r++;
      dePieza.forEach(function (p) {
        var fila = ws.getRow(r);
        fila.values = [fechaCorta(p.fecha) + (p.hora ? ' ' + String(p.hora).slice(0, 5) : ''), etiqueta(CAT.CANALES, p.canal), p.tema, p.pilar || '',
          p.formato, p.publico, p.objetivo, p.texto, '', etiqueta(CAT.ESTADOS, p.estado),
          (p.redes || []).map(function (x) { return etiqueta(CAT.REDES, x); }).join(', '), p.responsable ? (nombres[p.responsable] || '') : '', p.link_publicacion || ''];
        fila.eachCell({ includeEmpty: true }, function (cc, n) {
          if (n > 13) return;
          cc.alignment = { wrapText: true, vertical: 'top' };
          if (p.canal === 'historia') cc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NARANJA } };
        });
        if (p.caption) fila.getCell(9).value = captionACelda(p.caption);
        if (p.link_publicacion) fila.getCell(13).value = { text: p.link_publicacion, hyperlink: p.link_publicacion };
        r++;
      });
    });
    if ((productos || []).length) hojaFichas(wb, par, productos);
    var buf = await wb.xlsx.writeBuffer();
    var blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = nombreBase(par) + '.xlsx';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
  }

  // Segunda hoja: «RESUMEN TÉCNICO DE PRODUCTOS» como en el Excel de Mercadeo (más Dosis).
  function hojaFichas(wb, par, productos) {
    var nom = ('PRODUCTOS ' + etiquetaEmpresa(par.empresa) + ' - FICHA').replace(/[\[\]:*?\/\\]/g, '').slice(0, 31);
    var ws = wb.addWorksheet(nom);
    [4, 18, 25, 15, 32, 45, 35, 25].forEach(function (w, i) { ws.getColumn(i + 1).width = w; });
    ws.getCell('B2').value = 'RESUMEN TÉCNICO DE PRODUCTOS — ' + (par.marca || nombreEmp(par.empresa));
    ws.getCell('B2').font = { bold: true, size: 13, color: { argb: AZUL } };
    var tit = ['PRODUCTO', 'TIPO DE PRODUCTO', 'REGISTRO ICA', 'COMPOSICIÓN PRINCIPAL', 'MODO DE ACCIÓN / BENEFICIOS CLAVE', 'ROL EN LA SECCIÓN Y EFECTO SINÉRGICO', 'DOSIS'];
    tit.forEach(function (t, i) {
      var c = ws.getRow(4).getCell(i + 2);
      c.value = t; c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: AZUL } };
    });
    ws.getRow(4).height = 30;
    productos.forEach(function (f, i) {
      var row = ws.getRow(5 + i);
      [f.nombre, f.tipo, f.registro_ica, f.composicion, f.beneficios, f.rol, f.dosis].forEach(function (v, k) {
        var c = row.getCell(k + 2);
        c.value = v || ''; c.alignment = { wrapText: true, vertical: 'top' };
        if (k === 0) c.font = { bold: true };
      });
    });
  }

  function estadoParrillaTxt(par) {
    var t = CAT.ESTADO_P[par.estado] || par.estado;
    if (par.estado === 'aprobada' && par.aprobada_por_nombre) t += ' por ' + par.aprobada_por_nombre + (par.aprobada_en ? ' el ' + fmtDateTime(par.aprobada_en) : '');
    if (par.estado === 'cerrada' && par.cerrada_por_nombre) t += ' por ' + par.cerrada_por_nombre + (par.cerrada_en ? ' el ' + fmtDateTime(par.cerrada_en) : '');
    return t;
  }

  // ══════════════ PDF (jsPDF + autotable, solo Latin-1) ══════════════
  function L(v) {
    if (v === null || v === undefined) return '';
    return String(v)
      .replace(/[‘’‚]/g, "'").replace(/[“”„]/g, '"')
      .replace(/[–—]/g, '-').replace(/…/g, '...').replace(/[•●]/g, '-')
      .replace(/[  -​ ]/g, ' ')
      .replace(/[^\n -~¡-ÿ]/g, '')
      .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
  }
  function pdf(par, piezas, semanas, nombres, generadoPor, productos) {
    var jsPDF = window.jspdf && window.jspdf.jsPDF;
    if (!jsPDF) throw new Error('La librería de PDF no cargó; recarga la página');
    var doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'letter' });
    if (typeof doc.autoTable !== 'function') throw new Error('El complemento de tablas del PDF aún no cargó. Intenta de nuevo.');
    var W = doc.internal.pageSize.getWidth(), M = 10;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.setTextColor(10, 37, 64);
    doc.text(L('Parrilla de contenido digital - ' + (par.marca || nombreEmp(par.empresa))), M, 14);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(74, 85, 104);
    doc.text(L(etiquetaEmpresa(par.empresa) + ' - ' + mesTxt(par.mes) + ' - Estado: ' + estadoParrillaTxt(par)), M, 19.5);
    var info = [
      ['Estrategia', par.estrategia], ['Sección permanente', par.seccion_permanente], ['Audiencia', par.audiencia],
      ['Productos clave', par.productos_clave], ['Redes', (par.redes || []).map(function (r) { return etiqueta(CAT.REDES, r); }).join(', ')],
      ['Pilares', (par.pilares || []).join(', ')],
    ].filter(function (x) { return x[1]; });
    var y = 23;
    if (info.length) {
      doc.autoTable({
        startY: y, margin: { left: M, right: M }, theme: 'plain', styles: { fontSize: 8, cellPadding: 0.8, textColor: [45, 55, 72] },
        columnStyles: { 0: { fontStyle: 'bold', cellWidth: 34, textColor: [10, 37, 64] } },
        body: info.map(function (x) { return [L(x[0]) + ':', L(x[1])]; }),
      });
      y = doc.lastAutoTable.finalY + 3;
    }
    // Productos clave del mes con su ficha técnica (migración 0053).
    if ((productos || []).length) {
      doc.autoTable({
        startY: y, margin: { left: M, right: M }, rowPageBreak: 'avoid',
        head: [['Producto clave', 'Tipo / registro ICA', 'Composición principal', 'Modo de acción / beneficios', 'Rol este mes y dosis']],
        body: productos.map(function (f) {
          return [L(f.nombre), L([f.tipo, f.registro_ica].filter(Boolean).join('\n')), L(f.composicion), L(f.beneficios),
            L([f.rol, f.dosis ? 'Dosis: ' + f.dosis : ''].filter(Boolean).join('\n'))];
        }),
        styles: { fontSize: 7, cellPadding: 1.2, valign: 'top', overflow: 'linebreak', lineColor: [226, 232, 240], lineWidth: 0.1 },
        headStyles: { fillColor: [10, 37, 64], textColor: 255, fontStyle: 'bold' },
        columnStyles: { 0: { cellWidth: 28, fontStyle: 'bold' }, 1: { cellWidth: 38 } },
      });
      y = doc.lastAutoTable.finalY + 4;
    }
    var body = [];
    semanasDelMes(par.mes).forEach(function (s) {
      var dePieza = piezas.filter(function (p) { return p.fecha >= s.desde && p.fecha <= s.hasta; });
      var tema = semanas[s.lunes] ? semanas[s.lunes].tema : '';
      if (!dePieza.length && !tema) return;
      body.push([{ content: L('SEMANA ' + s.n + ' (' + rangoTxt(s.desde, s.hasta) + ')' + (tema ? ' - ' + tema : '')), colSpan: 6,
        styles: { fillColor: [26, 59, 92], textColor: 255, fontStyle: 'bold' } }]);
      dePieza.forEach(function (p) {
        var det = [p.tema];
        if (p.pilar) det.push('Pilar: ' + p.pilar);
        if (p.formato) det.push('Formato: ' + p.formato);
        if (p.publico) det.push('Público: ' + p.publico);
        var fila = [
          L(fechaCorta(p.fecha) + (p.hora ? ' ' + String(p.hora).slice(0, 5) : '')),
          L(etiqueta(CAT.CANALES, p.canal) + '\n' + (p.redes || []).map(function (x) { return etiqueta(CAT.REDES, x); }).join(', ')),
          L(det.join('\n')), L(p.objetivo),
          L([copyPlano(p.texto), p.caption ? 'Caption:\n' + captionPlano(p.caption) : ''].filter(Boolean).join('\n\n')),
          L(etiqueta(CAT.ESTADOS, p.estado) + (p.responsable && nombres[p.responsable] ? '\n' + nombres[p.responsable] : '') +
            (p.estado === 'publicada' && p.publicada_fecha ? '\n' + fmtDateOnly(p.publicada_fecha) : '')),
        ];
        if (p.canal === 'historia') fila = fila.map(function (c) { return { content: c, styles: { fillColor: [255, 243, 224] } }; });
        body.push(fila);
      });
    });
    if (!body.length) body.push([{ content: 'La parrilla aún no tiene piezas.', colSpan: 6, styles: { halign: 'center', textColor: [113, 128, 150] } }]);
    doc.autoTable({
      startY: y, margin: { left: M, right: M, bottom: 14 }, rowPageBreak: 'auto',
      head: [['Fecha', 'Canal / redes', 'Producto / tema', 'Objetivo de la pieza', 'Copy / texto y caption', 'Estado']],
      body: body,
      styles: { fontSize: 7.2, cellPadding: 1.4, valign: 'top', overflow: 'linebreak', lineColor: [226, 232, 240], lineWidth: 0.1 },
      headStyles: { fillColor: [10, 37, 64], textColor: 255, fontStyle: 'bold' },
      columnStyles: { 0: { cellWidth: 20, fontStyle: 'bold' }, 1: { cellWidth: 22 }, 2: { cellWidth: 52 }, 3: { cellWidth: 42 }, 5: { cellWidth: 24 } },
    });
    var total = doc.internal.getNumberOfPages(), ahora = fmtDateTime(new Date());
    for (var i = 1; i <= total; i++) {
      doc.setPage(i); doc.setFontSize(7); doc.setTextColor(160, 174, 192);
      doc.text(L('Generado' + (generadoPor ? ' por ' + generadoPor : '') + ' el ' + ahora + ' - Panel de Mercadeo'), M, doc.internal.pageSize.getHeight() - 6);
      doc.text('Página ' + i + ' de ' + total, W - M, doc.internal.pageSize.getHeight() - 6, { align: 'right' });
    }
    return doc;
  }
  // Abre el PDF en una pestaña nueva (se abre dentro del clic para que el navegador no la bloquee); si la bloquea, se descarga.
  function verPdf(par, piezas, semanas, nombres, generadoPor, productos) {
    var w = window.open('', '_blank');
    try {
      var doc = pdf(par, piezas, semanas, nombres, generadoPor, productos);
      if (w) w.location.href = doc.output('bloburl');
      else doc.save(nombreBase(par) + '.pdf');
    } catch (err) {
      if (w) w.close();
      throw err;
    }
  }

  return {
    CAT: CAT, MESES: MESES, LIMITES: LIMITES, etiqueta: etiqueta, iso: iso, fecha: fecha, sinTildes: sinTildes,
    mesTxt: mesTxt, mesSiguiente: mesSiguiente, finDeMes: finDeMes, fechaCorta: fechaCorta, diaCorto: diaCorto, lunesDe: lunesDe,
    rangoTxt: rangoTxt, semanasDelMes: semanasDelMes, copyHtml: copyHtml, copyPlano: copyPlano,
    captionHtml: captionHtml, captionPlano: captionPlano, captionCanon: captionCanon, captionDeDom: captionDeDom, estadoParrillaTxt: estadoParrillaTxt,
    empresaDe: empresaDe, leerExcel: leerExcel, sugerirMes: sugerirMes, armarFechas: armarFechas,
    formatoOpcion: formatoOpcion, formatoDe: formatoDe, publicoPartes: publicoPartes, publicoTexto: publicoTexto, publicoNormal: publicoNormal,
    exportarExcel: exportarExcel, verPdf: verPdf, pdf: pdf,
  };
})();
