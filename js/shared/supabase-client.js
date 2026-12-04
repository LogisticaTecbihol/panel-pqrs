// Cliente Supabase compartido + utilidades comunes del panel PQRS.
// Mismo patrón que js/shared.js del panel de pedidos: cliente único global,
// anon key pública (protegida por RLS, no por secreto).

var SUPABASE_URL = 'https://kvfqcymeihglohkcckdp.supabase.co';
var SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imt2ZnFjeW1laWhnbG9oa2Nja2RwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk0OTQyNjksImV4cCI6MjEwNTA3MDI2OX0.kdutwtsqpUDC6v9r7FPWTSKLFW62SMGy_1F41Fcv8Mk';

var _sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

// Escapa HTML antes de interpolar en innerHTML (mismo helper que shared.js del panel de pedidos).
function escHtml(s) {
  if (s === null || s === undefined) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtDate(d) {
  if (!d) return '';
  var dt = new Date(d);
  if (isNaN(dt)) return '';
  return dt.toLocaleDateString('es-CO', { year: 'numeric', month: '2-digit', day: '2-digit' });
}

function fmtDateTime(d) {
  if (!d) return '';
  var dt = new Date(d);
  if (isNaN(dt)) return '';
  return dt.toLocaleString('es-CO', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function showToast(msg, color) {
  var el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.style.background = color || '#1a5276';
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(function () { el.classList.remove('show'); }, 3200);
}

var EMPRESAS = [
  { sigla: 'PARCELAR', nombre: 'PARCELAR DE COLOMBIA SAS' },
  { sigla: 'GREEN', nombre: 'GREEN AGROSOLUCIONES DE COLOMBIA SAS' },
  { sigla: 'RESO', nombre: 'SOLUCIONES INTEGRALES RESO SAS' },
  { sigla: 'IASO', nombre: 'INSUMOS AGROPECUARIOS SOSTENIBLES SAS' },
  { sigla: 'IAS', nombre: 'INSUMOS AGROPECUARIOS DE LA SABANA SAS' },
];

function nombreEmpresa(sigla) {
  var e = EMPRESAS.filter(function (x) { return x.sigla === sigla; })[0];
  return e ? e.nombre : sigla;
}

// Empresas ADICIONALES de los Eventos (migración 0032): no son del holding (no tienen usuarios, PQRS, CRM ni presupuesto);
// solo etiquetan el evento y la tarea del Tablero que nace al aprobarlo. «OTROS» lleva el nombre escrito (empresa_otra).
var EMPRESAS_EXTRA = [
  { sigla: 'CHIA_ABAGO', nombre: 'Chía Abagó', etiqueta: 'CHÍA ABAGÓ' },
  { sigla: 'TECBIHOL', nombre: 'Tecbihol', etiqueta: 'TECBIHOL' },
  { sigla: 'OTROS', nombre: 'Otros', etiqueta: 'OTROS' },
];

// Empresas que reciben PQRS y Encuesta de Satisfacción (migración 0046): las 5 del holding + Chía Abagó, que tiene su
// propio Google Form. Solo para las páginas de PQRS/Encuestas; Mercadeo sigue usando EMPRESAS (Chía Abagó es «adicional» allá).
var EMPRESAS_PQRS = EMPRESAS.map(function (e) { return e.sigla; }).concat(['CHIA_ABAGO']);

// Empresas que solo tienen PARRILLAS de contenido (migración 0055): no son del holding ni de Eventos (mercadeo_eventos no las
// acepta), pero la tarea de diseño que nace de una pieza las lleva, así que el Tablero y sus Indicadores también las muestran.
var EMPRESAS_PARRILLAS = [
  { sigla: 'POLINIZANDO', nombre: 'Polinizando', etiqueta: 'POLINIZANDO' },
];

// Fecha de corte del Dashboard de PQRS, el Tablero de Mercadeo (pedido del usuario 2026-12-03) y Encuestas (2026-12-04): solo se
// muestran los registros CREADOS (creado_en) desde el 1 de enero de 2026, medianoche de Colombia (UTC-5). Es un filtro de la consulta de
// esas páginas, no de la BD: el detalle de una PQRS anterior sigue abriendo por su enlace, e Indicadores, CRM, Eventos y Parrillas no lo aplican.
var FECHA_CORTE_PANEL = '2026-01-01T00:00:00-05:00';
var FECHA_CORTE_PANEL_TXT = '1 de enero de 2026';

// Áreas de una PQRS: las 7 opciones de la pregunta «Área o servicio relacionado» del Google Form, con el código ASCII que se guarda
// (CHECK de pqrs.area_relacionada y, desde la migración 0058, de pqrs.area_responsable). label = texto del Form; corto = tablas y filtros.
var AREAS_PQRS = [
  { value: 'Produccion', label: 'Producción', corto: 'Producción' },
  { value: 'Servicio al cliente', label: 'Servicio al cliente', corto: 'Servicio al cliente' },
  { value: 'Ventas', label: 'Ventas', corto: 'Ventas' },
  { value: 'Estado del producto', label: 'Estado del producto', corto: 'Estado del producto' },
  { value: 'Logistica', label: 'Logística (entregas, despachos y el personal de entrega)', corto: 'Logística' },
  { value: 'Pos venta', label: 'Pos venta', corto: 'Pos venta' },
  { value: 'Otro', label: 'Otro', corto: 'Otro' },
];

// Texto de un código de área (corto: true para tablas y filtros). Vacío si no hay área; el código tal cual si no se conoce.
function etiquetaAreaPqrs(code, corto) {
  if (!code) return '';
  var a = AREAS_PQRS.filter(function (x) { return x.value === code; })[0];
  return a ? (corto ? a.corto : a.label) : code;
}

// Texto corto de una empresa para chips y filtros: la sigla del holding o la etiqueta de las adicionales.
function etiquetaEmpresa(sigla) {
  var e = EMPRESAS_EXTRA.concat(EMPRESAS_PARRILLAS).filter(function (x) { return x.sigla === sigla; })[0];
  return e ? e.etiqueta : sigla;
}

// ── Utilidades del área de Mercadeo ───────────────────────────

// Hoy en hora LOCAL como 'YYYY-MM-DD' (toISOString() usa UTC y adelanta el día en Colombia por la noche).
function today() {
  var d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

// Fecha 'YYYY-MM-DD' (columna date) -> Date local a medianoche. new Date('2026-09-15') se interpreta
// como UTC y en Colombia mostraría el día anterior; por eso fmtDate() no sirve para columnas date.
function parseDateOnly(s) {
  var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

function fmtDateOnly(s) {
  if (!s) return '';
  var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s));
  return m ? m[3] + '/' + m[2] + '/' + m[1] : fmtDate(s);
}

// Días calendario entre dos fechas 'YYYY-MM-DD' (b - a), o null si alguna no es válida.
function diasEntre(a, b) {
  var da = parseDateOnly(a), db = parseDateOnly(b);
  if (!da || !db) return null;
  return Math.round((db.getTime() - da.getTime()) / 86400000);
}

function fmtMoney(n) {
  return '$' + Math.round(Number(n) || 0).toLocaleString('es-CO');
}

// Convierte lo que se digita en un campo de monto a número, entendiendo el formato colombiano
// (puntos de miles, coma decimal): '3.500.000' -> 3500000, '1.234,56' -> 1234.56, '$ 500000' -> 500000.
// Devuelve NaN si no es un número. (El CRM original usaba .replace(/[^\d.]/g,'') y guardaba 0 con '3.500.000'.)
function parseMonto(txt) {
  var s = String(txt === null || txt === undefined ? '' : txt).replace(/[$\s]/g, '');
  if (!s || !/^[\d.,]+$/.test(s)) return NaN;
  var hasDot = s.indexOf('.') >= 0, hasComma = s.indexOf(',') >= 0;
  if (hasDot && hasComma) {
    // El último separador es el decimal; el otro es de miles.
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (hasComma) {
    s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  } else if (hasDot) {
    if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  }
  var n = Number(s);
  return isFinite(n) ? n : NaN;
}

// Minúsculas sin tildes, para búsquedas.
function norm(s) {
  return String(s === null || s === undefined ? '' : s).toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '');
}

// Lee TODAS las filas de una tabla (PostgREST corta en 1000 sin avisar). build(q) añade filtros.
// Devuelve { data } o { error }.
async function fetchAll(table, cols, orderCol, build) {
  var out = [], from = 0, step = 1000;
  for (;;) {
    var q = _sb.from(table).select(cols || '*').order(orderCol || 'id', { ascending: true }).range(from, from + step - 1);
    if (build) q = build(q);
    var res = await q;
    if (res.error) return { error: res.error };
    out = out.concat(res.data);
    if (res.data.length < step) break;
    from += step;
  }
  return { data: out };
}

// "Creado por X el … · Modificado por Y el …" a partir de las columnas de auditoría del registro.
function auditoriaHtml(r) {
  var partes = [];
  if (r.creado_por_nombre || r.creado_en) {
    partes.push('Creado por ' + escHtml(r.creado_por_nombre || '—') + (r.creado_en ? ' el ' + escHtml(fmtDateTime(r.creado_en)) : ''));
  }
  if (r.modificado_en && r.modificado_en !== r.creado_en) {
    partes.push('Modificado por ' + escHtml(r.modificado_por_nombre || '—') + ' el ' + escHtml(fmtDateTime(r.modificado_en)));
  }
  return partes.length ? '<div class="mk-aud">' + partes.join(' · ') + '</div>' : '';
}

// Mensaje legible para un error de Supabase/PostgREST. Los RAISE EXCEPTION de los triggers
// (reglas de negocio, en español) se muestran tal cual.
function errMsg(error) {
  if (!error) return 'Error desconocido';
  var m = error.message || String(error);
  if (error.code === '42501' || /row-level security/i.test(m)) return 'No tienes permiso para esta acción.';
  if (error.code === '23505') return 'Ya existe un registro igual (duplicado).';
  if (error.code === '23503') return 'No se puede completar: hay registros relacionados que lo impiden.';
  return m;
}
