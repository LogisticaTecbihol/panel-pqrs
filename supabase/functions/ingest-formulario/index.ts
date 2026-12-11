// ingest-formulario
//
// Llamada SOLO por el puente de Google Apps Script (google-apps-script/ingest-template.gs),
// nunca por un navegador. Maneja las dos ramas del mismo Google Form:
//   - tipo_registro = 'pqrs'     -> tabla pqrs (+ pqrs_adjuntos + pqrs_bitacora + aviso por correo)
//   - tipo_registro = 'encuesta' -> tabla encuestas_satisfaccion (sin folio; aviso solo a los contactos de la empresa)
//
// Avisos por correo (Resend). Nunca hacen fallar el registro: si el correo falla, la respuesta ya quedó guardada.
//   - Equipo interno: secreto NOTIFY_TEAM_EMAILS, todas las PQRS (no las encuestas).
//   - Contactos de cada empresa (migración 0059): tabla pqrs_avisos_correo, PQRS y/o encuestas de ESA empresa.
//     Un correo por destinatario, para que si Resend rechaza uno los demás igual lo reciban. Quien ya
//     recibió el aviso del equipo no recibe un segundo.
//
// Autenticación: header x-ingest-secret comparado contra el secreto guardado con
// `supabase secrets set INGEST_SHARED_SECRET=...` -- nunca la service_role key completa
// llega al script de Apps Script (principio de mínimo privilegio).

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, x-ingest-secret',
}

// Las 5 del holding + Chía Abagó, que tiene su propio Form de PQRS (migración 0046).
const EMPRESAS_VALIDAS = ['PARCELAR', 'GREEN', 'RESO', 'IASO', 'IAS', 'CHIA_ABAGO']
const TIPOS_SOLICITUD = ['Petición', 'Queja', 'Reclamo', 'Sugerencia']
const AREAS = ['Produccion', 'Servicio al cliente', 'Ventas', 'Estado del producto', 'Logistica', 'Pos venta', 'Otro']
const URGENCIAS = ['ALTO', 'MEDIO', 'BAJA']
const CANALES = ['Directo', 'Distribuidor autorizado', 'Tienda agropecuaria local', 'Otro']

// Nombre legible en los correos (las del holding van con su sigla, como en el panel).
const EMPRESA_NOMBRE: Record<string, string> = { CHIA_ABAGO: 'Chía Abagó' }
function nombreEmpresa(sigla: string): string {
  return EMPRESA_NOMBRE[sigla] || sigla
}

// Mismas etiquetas que encuestas.js (CAMPO_LABEL), en el orden del Form.
const CALIFICACIONES_LABEL: [string, string][] = [
  ['calificacion_calidad_producto', 'Calidad del producto'],
  ['calificacion_atencion_asesor_tecnico', 'Atención del asesor técnico'],
  ['calificacion_atencion_servicio_logistica', 'Atención logística'],
  ['calificacion_tiempos_respuesta', 'Tiempos de respuesta'],
  ['calificacion_relacion_calidad_precio', 'Relación calidad-precio'],
  ['calificacion_satisfaccion_general', 'Satisfacción general'],
]

// Todo lo que viene del Form se escapa antes de ir al HTML del correo.
function esc(valor: unknown): string {
  return String(valor ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

// "a@x.com, B@y.com" -> ['a@x.com', 'b@y.com'] (sin vacíos ni repetidos).
function listaCorreos(valor: string | undefined | null): string[] {
  return [...new Set(String(valor || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean))]
}

const pausa = (ms: number) => new Promise((r) => setTimeout(r, ms))

// Los Forms no siempre usan la palabra sola: p. ej. el de IAS ofrece
// "Queja (Relacionada con el servicio o atención)". Se reconoce por la primera
// palabra, sin importar tildes ni mayúsculas, y se guarda el valor canónico.
function normalizarTipoSolicitud(valor: unknown): string | null {
  if (typeof valor !== 'string') return null
  const v = valor.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim()
  const prefijos: [string, string][] = [
    ['peticion', 'Petición'],
    ['queja', 'Queja'],
    ['reclamo', 'Reclamo'],
    ['sugerencia', 'Sugerencia'],
  ]
  for (const [prefijo, canonico] of prefijos) {
    if (v.startsWith(prefijo)) return canonico
  }
  return null
}

// Cada rechazo queda en el log de la función (los logs de Supabase solo guardan el
// código 400; el motivo, que antes solo veía el Apps Script del Form, se pierde).
// Solo el motivo: nunca se registra el contenido del PQRS (datos personales).
function badRequest(message: string) {
  console.error('ingest-formulario rechazó (400):', message)
  return new Response(JSON.stringify({ ok: false, error: message }), {
    status: 400,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const secretHeader = req.headers.get('x-ingest-secret')
    const expectedSecret = Deno.env.get('INGEST_SHARED_SECRET')
    if (!expectedSecret || secretHeader !== expectedSecret) {
      console.error('ingest-formulario rechazó (401): secreto ausente o incorrecto')
      return new Response(JSON.stringify({ ok: false, error: 'No autorizado' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const body = await req.json()
    const { tipo_registro, empresa_sigla } = body

    if (!EMPRESAS_VALIDAS.includes(empresa_sigla)) {
      return badRequest(`empresa_sigla inválida: ${empresa_sigla}`)
    }

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
      { auth: { autoRefreshToken: false, persistSession: false } }
    )

    if (tipo_registro === 'pqrs') {
      return await handlePqrs(supabaseAdmin, body)
    } else if (tipo_registro === 'encuesta') {
      return await handleEncuesta(supabaseAdmin, body)
    } else {
      return badRequest(`tipo_registro inválido: ${tipo_registro}`)
    }
  } catch (error) {
    console.error('ingest-formulario error:', error?.message, error)
    return new Response(JSON.stringify({ ok: false, error: error.message }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})

async function handlePqrs(supabaseAdmin: ReturnType<typeof createClient>, body: any) {
  const {
    empresa_sigla,
    nombre_completo,
    contacto,
    identificacion_cliente,
    tipo_solicitud: tipoSolicitudRaw,
    fecha_evento,
    area_relacionada,
    referencia_pedido,
    producto_lote,
    ciudad_departamento,
    descripcion,
    urgencia,
    desea_respuesta,
    comentarios_adicionales,
    creado_en, // opcional: solo lo usa el script de importación histórica
    adjuntos, // [{drive_file_id, nombre, tipo_mime, tamano_bytes, url}]
  } = body

  const tipo_solicitud = normalizarTipoSolicitud(tipoSolicitudRaw)

  if (!contacto) return badRequest('contacto es requerido')
  if (!tipo_solicitud || !TIPOS_SOLICITUD.includes(tipo_solicitud)) return badRequest(`tipo_solicitud inválido: ${tipoSolicitudRaw}`)
  if (!AREAS.includes(area_relacionada)) return badRequest(`area_relacionada inválida: ${area_relacionada}`)
  if (!descripcion) return badRequest('descripcion es requerida')
  if (!URGENCIAS.includes(urgencia)) return badRequest(`urgencia inválida: ${urgencia}`)
  if (typeof desea_respuesta !== 'boolean') return badRequest('desea_respuesta debe ser boolean')

  const { data: folio, error: folioError } = await supabaseAdmin.rpc('generar_consecutivo_pqrs', {
    p_empresa_sigla: empresa_sigla,
  })
  if (folioError) throw folioError

  const insertRow: Record<string, unknown> = {
    folio,
    empresa_sigla,
    nombre_completo: nombre_completo || null,
    contacto,
    identificacion_cliente: identificacion_cliente || null,
    tipo_solicitud,
    fecha_evento: fecha_evento || null,
    area_relacionada,
    referencia_pedido: referencia_pedido || null,
    producto_lote: producto_lote || null,
    ciudad_departamento: ciudad_departamento || null,
    descripcion,
    urgencia,
    desea_respuesta,
    comentarios_adicionales: comentarios_adicionales || null,
  }
  if (creado_en) insertRow.creado_en = creado_en // solo importación histórica

  const { data: pqrsRow, error: insertError } = await supabaseAdmin
    .from('pqrs')
    .insert(insertRow)
    .select('id, folio')
    .single()
  if (insertError) throw insertError

  if (Array.isArray(adjuntos) && adjuntos.length > 0) {
    const adjuntosRows = adjuntos
      .filter((a: any) => a && a.url)
      .slice(0, 5)
      .map((a: any) => ({
        pqrs_id: pqrsRow.id,
        origen: 'cliente_drive',
        drive_file_id: a.drive_file_id || null,
        drive_url: a.url,
        nombre_original: a.nombre || null,
        tipo_mime: a.tipo_mime || null,
        tamano_bytes: a.tamano_bytes || null,
      }))
    if (adjuntosRows.length > 0) {
      const { error: adjError } = await supabaseAdmin.from('pqrs_adjuntos').insert(adjuntosRows)
      if (adjError) throw adjError
    }
  }

  const { error: bitacoraError } = await supabaseAdmin.from('pqrs_bitacora').insert({
    pqrs_id: pqrsRow.id,
    tipo_evento: 'creacion',
    detalle: { origen: creado_en ? 'importacion_historica' : 'formulario_google' },
  })
  if (bitacoraError) throw bitacoraError

  // Avisos por correo. Nunca deben hacer fallar la respuesta: el registro
  // ya quedó guardado pase lo que pase con el correo.
  if (!creado_en) {
    const correo = { subject: '', html: '' }
    let equipoAvisado: string[] = []
    try {
      Object.assign(correo, correoPqrs(pqrsRow.folio, { ...body, tipo_solicitud }))
      equipoAvisado = await enviarAvisoEquipo(correo.subject, correo.html)
      if (equipoAvisado.length > 0) {
        await supabaseAdmin.from('pqrs_bitacora').insert({
          pqrs_id: pqrsRow.id,
          tipo_evento: 'notificacion_enviada',
          detalle: { canal: 'resend', destino: 'equipo' },
        })
      }
    } catch (mailError) {
      console.error('No se pudo enviar el aviso por correo al equipo:', mailError?.message ?? mailError)
    }

    try {
      const r = await avisarContactosEmpresa(supabaseAdmin, empresa_sigla, 'pqrs', correo.subject, correo.html, equipoAvisado)
      if (r.enviados > 0) {
        await supabaseAdmin.from('pqrs_bitacora').insert({
          pqrs_id: pqrsRow.id,
          tipo_evento: 'notificacion_enviada',
          detalle: { canal: 'resend', destino: 'empresa', empresa: empresa_sigla, enviados: r.enviados, total: r.total },
        })
      }
    } catch (mailError) {
      console.error('No se pudo enviar el aviso por correo a los contactos de la empresa:', mailError?.message ?? mailError)
    }
  }

  return new Response(JSON.stringify({ ok: true, folio: pqrsRow.folio }), {
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

async function handleEncuesta(supabaseAdmin: ReturnType<typeof createClient>, body: any) {
  const {
    empresa_sigla,
    nombre_completo, // opcional (migración 0060): «Nombre Completo o Razón Social» del Form
    municipio,
    asesor_nombre,
    canal_adquisicion,
    canal_adquisicion_otro,
    calificacion_calidad_producto,
    calificacion_atencion_asesor_tecnico,
    calificacion_atencion_servicio_logistica,
    calificacion_tiempos_respuesta,
    calificacion_relacion_calidad_precio,
    calificacion_satisfaccion_general,
    comentarios_adicionales,
    creado_en, // opcional: solo importación histórica
  } = body

  if (!municipio) return badRequest('municipio es requerido')
  if (!CANALES.includes(canal_adquisicion)) return badRequest(`canal_adquisicion inválido: ${canal_adquisicion}`)

  const calificaciones = {
    calificacion_calidad_producto,
    calificacion_atencion_asesor_tecnico,
    calificacion_atencion_servicio_logistica,
    calificacion_tiempos_respuesta,
    calificacion_relacion_calidad_precio,
    calificacion_satisfaccion_general,
  }
  for (const [campo, valor] of Object.entries(calificaciones)) {
    if (typeof valor !== 'number' || valor < 1 || valor > 5) {
      return badRequest(`${campo} debe ser un número entre 1 y 5`)
    }
  }

  const insertRow: Record<string, unknown> = {
    empresa_sigla,
    nombre_completo: nombreCliente(nombre_completo),
    municipio,
    asesor_nombre: asesor_nombre || null,
    canal_adquisicion,
    canal_adquisicion_otro: canal_adquisicion_otro || null,
    ...calificaciones,
    comentarios_adicionales: comentarios_adicionales || null,
  }
  if (creado_en) insertRow.creado_en = creado_en

  const { error } = await supabaseAdmin.from('encuestas_satisfaccion').insert(insertRow)
  if (error) throw error

  // Aviso a los contactos de la empresa (el equipo interno no recibe encuestas). Nunca hace fallar la respuesta.
  if (!creado_en) {
    try {
      const correo = correoEncuesta(body)
      await avisarContactosEmpresa(supabaseAdmin, empresa_sigla, 'encuestas', correo.subject, correo.html, [])
    } catch (mailError) {
      console.error('No se pudo enviar el aviso de la encuesta por correo:', mailError?.message ?? mailError)
    }
  }

  return new Response(JSON.stringify({ ok: true }), {
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function panelBaseUrl(): string {
  return Deno.env.get('PANEL_BASE_URL') || 'https://logisticatecbihol.github.io/panel-pqrs'
}

function correoPqrs(folio: string, body: any): { subject: string; html: string } {
  const descripcionCorta = String(body.descripcion || '').slice(0, 500)
  const urgenciaTag = body.urgencia === 'ALTO' ? ' 🔴 URGENCIA ALTA' : ''
  const empresa = nombreEmpresa(body.empresa_sigla)

  const html = `
    <h2>Nuevo PQRS: ${esc(folio)}${urgenciaTag}</h2>
    <p><b>Empresa:</b> ${esc(empresa)}</p>
    <p><b>Tipo:</b> ${esc(body.tipo_solicitud)} &mdash; <b>Área:</b> ${esc(body.area_relacionada)} &mdash; <b>Urgencia:</b> ${esc(body.urgencia)}</p>
    <p><b>Fecha del evento:</b> ${esc(body.fecha_evento || '—')}</p>
    ${body.desea_respuesta ? `<p><b>Contacto:</b> ${esc(body.contacto)}</p>` : ''}
    <p><b>Descripción:</b> ${esc(descripcionCorta)}</p>
    <p><b>Adjuntos:</b> ${(body.adjuntos || []).length}</p>
    <p><a href="${panelBaseUrl()}/panel/dashboard.html?folio=${encodeURIComponent(folio)}">Ver en el panel</a></p>
  `
  return { subject: `Nuevo PQRS ${folio} (${empresa})`, html }
}

// Nombre o razón social del cliente en una encuesta: espacios colapsados, vacío = null y máximo 200 caracteres
// (lo que exige el CHECK de la columna). Se recorta en vez de rechazar: la encuesta no se pierde por un nombre largo.
function nombreCliente(valor: unknown): string | null {
  if (valor === null || valor === undefined) return null
  const limpio = String(valor).replace(/\s+/g, ' ').trim()
  return limpio ? Array.from(limpio).slice(0, 200).join('') : null
}

function correoEncuesta(body: any): { subject: string; html: string } {
  const empresa = nombreEmpresa(body.empresa_sigla)
  const cliente = nombreCliente(body.nombre_completo)
  const notas = CALIFICACIONES_LABEL.map(([campo]) => Number(body[campo]))
  const promedio = notas.reduce((a, b) => a + b, 0) / notas.length
  const promedioTxt = promedio.toFixed(1).replace('.', ',')
  const baja = notas.some((n) => n <= 2)
  const canal = body.canal_adquisicion === 'Otro' && body.canal_adquisicion_otro
    ? `Otro: ${body.canal_adquisicion_otro}`
    : body.canal_adquisicion

  const filas = CALIFICACIONES_LABEL.map(([campo, label]) => {
    const n = Number(body[campo])
    const color = n <= 2 ? '#b42318' : n === 3 ? '#b54708' : '#067647'
    return `<tr><td style="padding:2px 12px 2px 0">${esc(label)}</td>` +
      `<td style="padding:2px 0;font-weight:bold;color:${color}">${n} de 5</td></tr>`
  }).join('')

  const html = `
    <h2>Nueva encuesta de satisfacción: ${esc(empresa)}${baja ? ' ⚠ con calificación baja' : ''}</h2>
    ${cliente ? `<p><b>Nombre o razón social:</b> ${esc(cliente)}</p>` : ''}
    <p><b>Municipio:</b> ${esc(body.municipio)}</p>
    ${body.asesor_nombre ? `<p><b>Asesor:</b> ${esc(body.asesor_nombre)}</p>` : ''}
    <p><b>Dónde adquirió los productos:</b> ${esc(canal)}</p>
    <table style="border-collapse:collapse">${filas}</table>
    <p><b>Promedio:</b> ${promedioTxt} de 5</p>
    ${body.comentarios_adicionales ? `<p><b>Comentarios:</b> ${esc(String(body.comentarios_adicionales).slice(0, 1000))}</p>` : ''}
    <p><a href="${panelBaseUrl()}/panel/encuestas.html">Ver en el panel</a></p>
  `
  return {
    subject: `${baja ? '⚠ ' : ''}Nueva encuesta de satisfacción (${empresa}) · promedio ${promedioTxt}`,
    html,
  }
}

async function enviarCorreo(apiKey: string, to: string[], subject: string, html: string) {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: Deno.env.get('RESEND_FROM') || 'PQRS <onboarding@resend.dev>',
      to,
      subject,
      html,
    }),
  })
  if (!res.ok) {
    throw new Error(`Resend respondió ${res.status}: ${await res.text()}`)
  }
}

// Devuelve a quiénes se envió (vacío si no está configurado).
async function enviarAvisoEquipo(subject: string, html: string): Promise<string[]> {
  const apiKey = Deno.env.get('RESEND_API_KEY')
  const to = listaCorreos(Deno.env.get('NOTIFY_TEAM_EMAILS'))
  if (!apiKey || to.length === 0) {
    console.log('RESEND_API_KEY o NOTIFY_TEAM_EMAILS no configurados; se omite el aviso por correo al equipo.')
    return []
  }
  await enviarCorreo(apiKey, to, subject, html)
  return to
}

// Aviso a los contactos de la empresa (tabla pqrs_avisos_correo, migración 0059). Un correo por
// destinatario: con el remitente de pruebas de Resend (onboarding@resend.dev) o un dominio sin
// verificar, Resend rechaza a quien no sea el dueño de la cuenta, y así ese rechazo no le quita el
// aviso a los demás. `yaAvisados` = quienes ya lo recibieron en el aviso del equipo.
async function avisarContactosEmpresa(
  supabaseAdmin: ReturnType<typeof createClient>,
  empresaSigla: string,
  tipo: 'pqrs' | 'encuestas',
  subject: string,
  html: string,
  yaAvisados: string[],
): Promise<{ enviados: number; total: number }> {
  if (!subject) return { enviados: 0, total: 0 }

  const { data, error } = await supabaseAdmin
    .from('pqrs_avisos_correo')
    .select('correo')
    .eq('empresa_sigla', empresaSigla)
    .eq('activo', true)
    .eq(tipo === 'pqrs' ? 'avisar_pqrs' : 'avisar_encuestas', true)
  if (error) throw error

  const destinatarios = listaCorreos((data || []).map((f: any) => f.correo).join(','))
    .filter((c) => !yaAvisados.includes(c))
  if (destinatarios.length === 0) return { enviados: 0, total: 0 }

  const apiKey = Deno.env.get('RESEND_API_KEY')
  if (!apiKey) {
    console.log('RESEND_API_KEY no configurado; se omite el aviso por correo a los contactos de la empresa.')
    return { enviados: 0, total: destinatarios.length }
  }

  let enviados = 0
  for (let i = 0; i < destinatarios.length; i++) {
    // Resend admite 2 envíos por segundo; el del equipo acaba de salir.
    await pausa(600)
    try {
      await enviarCorreo(apiKey, [destinatarios[i]], subject, html)
      enviados++
    } catch (e) {
      console.error(`Aviso (${tipo}) de ${empresaSigla}: no se pudo enviar al contacto ${i + 1} de ${destinatarios.length}:`, e?.message ?? e)
    }
  }
  console.log(`Aviso (${tipo}) de ${empresaSigla}: enviado a ${enviados} de ${destinatarios.length} contactos.`)
  return { enviados, total: destinatarios.length }
}
