# Panel PQRS + Mercadeo

Panel interno del holding con dos áreas:

- **PQRS**: gestión de Peticiones, Quejas, Reclamos y Sugerencias (y Encuesta de
  Satisfacción) recibidas por los 5 Google Forms. El Form externo NO se
  reemplaza: este repo solo trae las respuestas hacia Supabase y da un panel
  interno para gestionarlas.
- **Mercadeo** (módulo `mercadeo`): Tablero kanban de tareas del Departamento de
  Mercadeo y CRM de Mercadeo (leads, actividades = calendario maestro,
  presupuesto, indicadores), Eventos (solicitudes de eventos, formato MC-ISO-FO01) y Parrillas de contenido
  (redes sociales, una por empresa y mes), para las 5 empresas. El CRM se migró desde panel-pedidos (donde ya no existe). Detalle más abajo.

## Stack

- Frontend: HTML estático + CSS + JavaScript vanilla (sin frameworks), mismo
  sistema de diseño visual que `panel-pedidos`.
- Backend: Supabase (auth, Postgres, Storage, Edge Functions).
- Proyecto Supabase: `kvfqcymeihglohkcckdp` (organización `tecbihol`, la misma
  del panel de pedidos, proyecto separado).
- Repositorio: GitHub `LogisticaTecbihol/panel-pqrs`.
- Puente de datos: Google Apps Script (uno por cada uno de los 5 Forms) ->
  Edge Function `ingest-formulario`. Ver `google-apps-script/ingest-template.gs`.

## Estructura

- `index.html` — redirige a `panel/login.html`.
- `panel/` — páginas del panel interno: login, **inicio** (tarjetas de módulos), dashboard/detalle (PQRS),
  encuestas, **mercadeo** (tablero), **crm**, **eventos** (solicitudes de eventos), **parrillas** (parrillas de contenido),
  **indicadores** (KPI del tablero), usuarios.
- `js/panel/` — lógica de cada página.
- `js/shared/supabase-client.js` — cliente Supabase + utilidades comunes (`fetchAll`, `parseMonto`,
  fechas sin desfase de zona horaria, `errMsg`, `auditoriaHtml`...).
- `js/shared/modal.js` — modales accesibles (foco, Escape, trampa de foco) de las páginas de Mercadeo.
- `js/shared/equipo-color.js` — color por responsable (`EQUIPO_COLOR`), compartido por el Tablero y los Indicadores.
- `css/panel.css` — estilos (sistema de diseño del holding).
- `supabase/migrations/` — migraciones SQL, aplicadas con el MCP de Supabase
  (`apply_migration`), igual que en panel-pedidos.
- `supabase/functions/` — Edge Functions (`ingest-formulario`, `create-user-pqrs`, `solicitud-mercadeo-pedidos`,
  `notificar-solicitante`, `solicitud-evento-pedidos`, `notificar-evento-solicitante`, `impacto-evento`).
- `google-apps-script/` — plantilla del script puente (se despliega manualmente
  en el editor de Apps Script de cada Form, no vía CI), `aviso-correo.gs` (aviso por correo opcional desde Google)
  y `reenviar-respuestas-fallidas.gs`.
- `scripts/importar_historico_pqrs.mjs` — script de un solo uso para importar
  el histórico de respuestas ya existentes (Node.js, no forma parte de la app).
- `.github/workflows/keep-alive.yml` — evita que Supabase pause el proyecto
  por inactividad (Free Plan).

## Convenciones

- El idioma del código y UI es español.
- No hay formulario público: toda escritura a `pqrs` y `encuestas_satisfaccion`
  pasa por `ingest-formulario` con `service_role`, nunca por una policy RLS
  directa a `anon`/`authenticated`.
- Roles del equipo interno: `admin` (todo, incluida gestión de usuarios),
  `gestor` (gestiona PQRS: estado, asignación, notas, adjuntos), `lector`
  (solo lectura), `mercadeo` (equipo de Mercadeo: Tablero y CRM, sin acceso a PQRS salvo que un admin le
  asigne el módulo `pqrs`, que es de solo lectura). Un `lector` con el módulo `mercadeo` ve Mercadeo pero no gestiona
  ni figura en el equipo (ver «Acceso de solo lectura a Mercadeo», migración 0043).
- Permisos por módulo: `usuarios_pqrs.modulos` (`'pqrs'`, `'mercadeo'`, `'sst'`, `'encuestas'`); el rol
  `mercadeo` siempre lleva el suyo (CHECK), igual que `sst`. Un gestor/lector puede recibir un módulo sin
  cambiar de rol. `AUTH.hasModule(key)`; cada página declara su módulo con
  `<body data-modulo="...">` y los enlaces/tarjetas con `data-modulo` se ocultan
  si no lo tiene. En BD: `user_has_module_pqrs('mercadeo')` (admin siempre pasa).
  La seguridad real es la RLS; el guard de página es solo UX. Única particularidad: `pqrs` además
  la traen por rol `gestor` y `lector` (no se guarda en `modulos`); ver «PQRS como módulo» más abajo.
- **Encuestas es un módulo aparte** (migración 0028), de SOLO LECTURA y sin rol propio: el admin lo ve
  siempre; lector, gestor, mercadeo y sst lo ven solo si tienen `'encuestas'` en `modulos` (ya NO por
  su rol). La policy `encuestas_satisfaccion_select` usa `user_has_module_pqrs('encuestas')`; editar,
  borrar y el historial de ediciones siguen siendo solo de admin. Al aplicarla no había gestores ni lectores.
- Valores almacenados en códigos ASCII (`en_produccion`, `diseno`...) con mapa de
  etiquetas en el JS: una tilde en un CHECK ya causó un bug (migración 0008).
- Empresas válidas (fijas, hardcodeadas en CHECK constraints y en el JS del
  panel, no una tabla catálogo): `PARCELAR`, `GREEN`, `RESO`, `IASO`, `IAS`. PQRS y Encuestas aceptan además
  `CHIA_ABAGO` (migración 0046, ver «Chía Abagó en PQRS»); Mercadeo la trata como empresa adicional (0032). `POLINIZANDO` existe solo en
  Parrillas y en las tareas del Tablero que nacen de sus piezas (migración 0055, ver «Parrillas · empresa Polinizando»).

## Corte de fecha: Dashboard de PQRS, Tablero y Encuestas desde el 1-ene-2026 (sin migración, 2026-12-03 / Encuestas 2026-12-04)

Pedido del usuario: el Dashboard de PQRS (`dashboard.html`), el Tablero de Mercadeo (`mercadeo.html`) y Encuestas (`encuestas.html`, sus dos
pestañas; pedido del 2026-12-04) solo muestran los registros CREADOS (`creado_en`) desde el 1 de enero de 2026, medianoche de Colombia. La fecha vive en UN solo lugar: `FECHA_CORTE_PANEL`
(`'2026-01-01T00:00:00-05:00'`) y `FECHA_CORTE_PANEL_TXT` en `supabase-client.js`; para moverla, cambiar esas dos constantes y subir la
versión de `supabase-client.js` en todas las páginas.
- **Es un filtro de la consulta** (`.gte('creado_en', FECHA_CORTE_PANEL)`), no de la BD ni de la RLS: lo anterior sigue en la base. En
  `dashboard.js` aplica a la lista y a las tarjetas de conteo; en `mercadeo.js` a las tareas y a las solicitudes de evento de la columna
  «Por aprobar». Las páginas lo dicen: «N de M · desde el 1 de enero de 2026» (Dashboard) y «Tareas creadas desde el 1 de enero de 2026»
  (`#kb-corte`, barra del Tablero).
- **Encuestas** (`encuestas.js`, constante `CORTE` = el día de `FECHA_CORTE_PANEL`): la consulta de `fetchAll` lleva el `.gte`, así que
  Respuestas, Indicadores y el modal Editar del admin solo conocen las respuestas desde el corte. El contador dice «N de M · desde el 1 de
  enero de 2026» y el periodo de Indicadores «todo, desde el …». Además: Desde/Hasta tienen `min` en el corte; los periodos rápidos que
  empezarían antes («Últimos 12 meses») arrancan en el corte; el botón «Todo el histórico» pasó a «Todo»; **no hay comparativo** si el periodo
  anterior de igual duración empieza antes del corte (saldría contra cero: hoy pasa con «Año en curso» y «Últimos 12 meses») y el aviso del
  periodo lo explica; la gráfica mensual no dibuja meses anteriores al corte (mostraría «—» como si no hubiera respuestas) y la nota lo dice;
  las definiciones de la página lo explican (spans `.def-corte`, llenados desde `FECHA_CORTE_PANEL_TXT`).
- **No aplica** en el detalle de una PQRS (`detalle.html?id=` sigue abriendo una anterior por su enlace), ni en Indicadores,
  CRM, Eventos ni Parrillas. Un enlace `mercadeo.html?tarea=<id>` a una tarea anterior no abre nada (no hay ninguna hoy).
- Al aplicarlo: PQRS 29 de 44 visibles (las 15 ocultas, de sep–dic 2025, estaban todas Cerradas); Tablero sin cambios (la tarea más
  antigua es del 15-oct-2026). Encuestas (2026-12-04): 35 de 51 visibles (las 16 ocultas son del 30-sep al 24-nov de 2025; la primera de 2026
  es del 1-jun-2026).
- Encuestas probado con un arnés de navegador y un Supabase simulado (borde 31-dic-2025 23:59:59 / 1-ene-2026 00:00 de Colombia, filtro
  enviado en la consulta, los cuatro periodos rápidos, Desde anterior al corte, comparativo con y sin periodo anterior válido, solo Hasta,
  gráfica mensual recortada, editar una respuesta). **No probado con una sesión real.**
- Probado con un arnés de navegador y un Supabase simulado (borde 31-dic-2025 23:59:59 y 1-ene-2026 00:00 de Colombia, conteos, tarea y
  solicitud de evento de 2025 ocultas, escritorio y móvil). **No probado con una sesión real.**

## Usuarios: editar rol y módulos (migración 0026)

`panel/usuarios.html` + `js/panel/usuarios.js` (solo admin). El botón **Editar** de cada fila abre un modal con
rol y módulos (`pqrs`, `mercadeo`, `sst`, `encuestas`), un resumen de «Cambios / Tendrá acceso a» y **Guardar cambios** (ya no hay
autoguardado por clic). Activar/Desactivar sigue en la fila, con `confirm()`. El modal relee la fila antes de abrir.
Reglas de la interfaz: el rol que lleva su módulo (`mercadeo`, `sst`) lo fija; el admin ve todos marcados y se
guarda con `modulos = []`; al salir de un rol con módulo propio (o de admin) ese módulo se desmarca por defecto
(el admin puede volver a marcarlo); volver al rol original restaura lo guardado. `encuestas` no tiene rol propio
(se marca aparte, para cualquier rol); `pqrs` se marca para Mercadeo/SST y la traen sola Lector y Gestor (casilla fija,
no se guarda). `create-user-pqrs` v8 acepta los cuatro módulos. El cambio se ve al recargar (el perfil se lee en
cada carga de página, no hace falta volver a iniciar sesión).

La seguridad está en la BD (la policy `usuarios_pqrs_update` sigue siendo «solo admin»); 0026 agrega:
- `trg_usuarios_proteger` (BEFORE UPDATE): `id` nunca cambia; `email` y `created_at` no cambian con sesión; **sin
  auto-edición** (con sesión no se cambia el propio rol/módulos/activo; el nombre sí); **siempre ≥1 admin activo**
  (con `pg_advisory_xact_lock`, para que dos admins no se degraden a la vez); normaliza `modulos`.
- `trg_usuarios_proteger_baja` (BEFORE DELETE): no se borra al último admin activo (llega por la cascada de `auth.users`).
- `usuarios_pqrs_auditoria` + `trg_usuarios_auditar`: una fila por cambio de rol/módulos/activo con `antes`/`despues`,
  quién (`hecho_por`, nombre copiado; «Sistema» sin sesión) y cuándo. Solo la leen los admins; no hay pantalla que la
  muestre (consultar con SQL). No registra altas (las hace `create-user-pqrs` con service_role) ni cambios de nombre.
- Sin sesión (`auth.uid() IS NULL`: service_role, SQL del dashboard) se salta auto-edición y columnas fijas, pero NO
  la regla del último admin.
Probado en SQL dentro de una transacción revertida (`DO` + `SET LOCAL ROLE authenticated` + `request.jwt.claims`).

## PQRS como módulo asignable (migración 0029)

Antes PQRS salía solo del rol (`admin`/`gestor`/`lector`) y un usuario `mercadeo` o `sst` no podía recibirla. Ahora
`'pqrs'` es un módulo válido de `usuarios_pqrs.modulos`, **de SOLO LECTURA**: da lista, detalle, adjuntos, bitácora y
descarga de adjuntos de gestión. Gestionar (estado, responsable, fecha límite, notas, adjuntos nuevos) sigue siendo de
los roles `admin`/`gestor` y borrar de `admin`; quien deba gestionar necesita el rol Gestor (puede llevar además el
módulo `mercadeo`). Los roles `gestor` y `lector` traen PQRS por sí solos y NO se guarda en `modulos` (la interfaz y
`create-user-pqrs` lo descartan: si se guardara, un cambio de rol posterior le dejaría el acceso).

- `user_has_module_pqrs('pqrs')` = admin, rol `gestor`/`lector`, o `'pqrs'` en `modulos` (igual que `AUTH.hasModule('pqrs')`).
- Las 4 policies de lectura (`pqrs_select`, `pqrs_adjuntos_select`, `pqrs_bitacora_select` y
  `pqrs_gestion_adjuntos_select` en `storage.objects`) usan esa función; las de escritura NO cambian.
- `AUTH.canEdit()` sigue siendo admin/gestor, así que el detalle de un usuario con solo el módulo queda de solo lectura.
- Al aplicarla nadie tenía `'pqrs'` en `modulos`: no cambió el acceso de nadie hasta que un admin lo marca.
- Probado en SQL en una transacción revertida (sin módulo: 0 filas; con módulo: lee todo y UPDATE/INSERT bloqueados; inactivo:
  0 filas; lector solo lee; gestor sin cambios) y la interfaz en navegador con un Supabase simulado.

### Directorio de responsables (migración 0030)

`usuarios_pqrs` solo deja leer la propia fila a quien no es admin, y el dashboard y el detalle la leían directo: un
gestor/lector/usuario con el módulo veía en blanco el nombre de todo responsable que no fuera él, un gestor solo podía
asignarse PQRS a sí mismo, la bitácora guardaba la asignación con el nombre vacío («Asignado a sin asignar») y, si el
responsable no estaba en la lista (p. ej. inactivo), el selector quedaba vacío y guardar solo un cambio de estado dejaba
`responsable_id = null` sin que nadie lo pidiera. Ahora ambas pantallas llaman al RPC `list_equipo_pqrs()` (mismo patrón que
`list_equipo_mercadeo()`): devuelve solo `id`, `nombre` (o el correo si no tiene) y `activo`, vacío si el llamador no tiene
acceso a PQRS, con las personas que tienen acceso a PQRS (admin, gestor, lector o módulo `pqrs`) más cualquiera que figure
como responsable de alguna PQRS aunque ya no tenga acceso. Los inactivos vienen para resolver nombres; el filtro y el selector
listan solo a los activos, y el selector del detalle conserva al responsable actual con la marca «(inactivo)». Cambio visible
para el admin: su lista de responsables ya no incluye a quien no tiene acceso a PQRS (hoy Mercadeo/SST sin el módulo), que de
todas formas no podría abrir la PQRS que se le asignara. `anon` no puede ejecutarlo. Sin cambios de policies.
**Desde la migración 0058 el Responsable de la PQRS ya no es una persona** (ver la sección siguiente): el dashboard ya no llama a
`list_equipo_pqrs()`; el detalle sí, solo para el responsable de cada acción del plan de la acción correctiva.

### Responsable = área responsable (migración 0058, aplicada el 2026-12-04)

Pedido del usuario: en «Gestión interna» del detalle, el campo **Responsable** ofrece las mismas opciones que la pregunta «Área o servicio
relacionado» del Google Form (Producción, Servicio al cliente, Ventas, Estado del producto, Logística (entregas, despachos y el personal de
entrega), Pos venta, Otro), en vez de una persona. Decisiones del usuario: **reemplaza** a la persona (no se suman los dos) y **empieza vacío**
(«Sin asignar»; lo elige el equipo, no se copia el área que eligió el cliente).
- **BD**: columna `pqrs.area_responsable` (NULL = sin asignar) con CHECK de los mismos 7 códigos ASCII de `area_relacionada`. Escriben
  admin/gestor (policy `pqrs_update` de siempre; `guard_pqrs_datos_remitente` no la protege). `responsable_id` sigue en la BD sin uso en la
  interfaz (al aplicarla ninguna PQRS tenía persona asignada ni había eventos de asignación).
- **Bitácora del servidor**: `trg_pqrs_area_responsable_bitacora` (AFTER UPDATE OF area_responsable, SECURITY DEFINER, sin EXECUTE para
  `authenticated`/`anon`) deja `asignacion` con `detalle = {campo: 'area_responsable', de, a}` a nombre de quien cambió («Sistema» sin sesión).
  El navegador ya no inserta el evento de asignación (sí sigue insertando `cambio_estado`). `detalle.js` dibuja «Área responsable: X → Y» y
  conserva el texto viejo («Asignado a <persona>») para eventos anteriores.
- **Interfaz**: la lista vive en `AREAS_PQRS` de `supabase-client.js` (`value` = código, `label` = texto del Form, `corto` = tablas y
  filtros) con `etiquetaAreaPqrs(code, corto)`; la usan el selector de Responsable, el de «Área relacionada» (admin) y su texto para los
  demás. Bajo el selector: «El cliente indicó: <área relacionada>». Solo viaja `area_responsable` si cambió. El Dashboard muestra el área
  en la columna Responsable (y la etiqueta con tilde en la columna Área), y el filtro Responsable tiene las 7 áreas + «Sin asignar».
  Las opciones del Responsable se agregan una sola vez (antes `cargar()` las volvía a agregar tras cada guardado y quedaban repetidas).
- Probado en SQL en una transacción revertida (gestor asigna y quita con evento a su nombre; valor inválido → 23514; mismo valor y otra
  columna sin evento; lector lee pero no escribe; Mercadeo sin el módulo no escribe; admin asigna; sin sesión → «Sistema»; `authenticated` no
  ejecuta la función) y la interfaz con un arnés de navegador y un Supabase simulado (opciones del Form, guardar, cambiar, quitar, cambio de
  estado sin reenviar el área, error del servidor, lector en solo lectura, evento viejo de persona, Dashboard: columna, filtro con «Sin
  asignar» y orden). Tras aplicarla: columna y trigger creados, sin advertencias nuevas del asesor de seguridad. **No probado con una sesión real.**

### Registro de gestión (migración 0039)

Cada PQRS tiene en `panel/detalle.html` (`js/panel/detalle.js`) una sección propia, **Registro de gestión**, entre «Gestión interna» y
«Adjuntos»: una fila de `pqrs_gestiones` por cada acción hecha con la PQRS. Campos: `fecha_gestion` (cuándo SE HIZO; por defecto hoy, se
puede anotar una anterior, nunca futura en hora de Colombia), `tipo` (códigos ASCII: `llamada`, `correo`, `whatsapp`, `visita`, `reunion`,
`revision_interna`, `escalamiento`, `respuesta_cliente`, `correccion` (migración 0040), `solucion`, `otra`; etiquetas en `TIPO_GESTION` del JS), `descripcion` (qué se hizo,
3–2000) y `resultado` (en qué quedó / qué sigue, opcional, ≤ 1000). Es distinto de las notas de la bitácora, que siguen existiendo para texto libre.

- **Permisos** (RLS): lee quien tiene el módulo `pqrs` (`user_has_module_pqrs('pqrs')`); escribe `admin`/`gestor`; borra solo `admin`. No hay
  UPDATE (ni policy ni GRANT): es evidencia, como las notas; si algo quedó mal se registra otra gestión o el admin elimina la errónea.
- **Lo sella el servidor** (`trg_pqrs_gestiones_antes`): `creado_por`, `creado_por_nombre`, `creado_en`; el navegador no los puede falsificar.
- **Bitácora automática** (`trg_pqrs_gestiones_bitacora`, SECURITY DEFINER): cada gestión registrada o eliminada deja un evento
  `gestion_registrada` / `gestion_eliminada` en `pqrs_bitacora`; el de eliminación conserva el texto borrado. Esos dos tipos NO están en la policy
  de INSERT de `pqrs_bitacora`, así que solo los puede escribir el trigger. Al borrar una PQRS entera (cascada) no se intenta anotar el evento.
- El detalle solo relee gestiones y bitácora tras registrar/eliminar (`recargarGestiones`), no toda la página. Si la consulta falla, la sección lo dice
  en vez de mostrarse vacía.
- Probado en SQL en una transacción revertida (gestor inserta y el sello no se falsifica; fecha futura, descripción corta y tipo inválido se rechazan;
  Mercadeo/SST sin módulo no leen ni escriben; con el módulo `pqrs` solo leen; el gestor no borra ni edita; el admin borra y queda el evento;
  borrar la PQRS con gestiones no falla) y la interfaz en navegador con un Supabase simulado (gestor, admin, lector, falla de consulta y móvil).

### Análisis y acción correctiva (ISO 9001:2015 · 10.2, migración 0040)

Sección propia del detalle de la PQRS («Análisis y acción correctiva», justo debajo del Registro de gestión) que sigue la cláusula 10.2 de ISO 9001:2015.
No hay un formato interno de la empresa en el repo: se tomaron los literales de 10.2.1 y 10.2.2; si existe un procedimiento propio (con códigos o campos
distintos) se alinean los nombres. Correspondencia: **a)** reaccionar/corregir y tratar las consecuencias = el Registro de gestión (tipo «Corrección inmediata /
contención»); **b)** evaluar la necesidad, revisar y analizar, causas y casos similares = evaluación + análisis de causa; **c)** implementar = plan de acción;
**d)** revisar la eficacia = verificación; **e)** y **f)** riesgos/oportunidades y cambios al sistema de gestión = dos respuestas obligatorias al cerrar; **10.2.2**
información documentada = todo queda sellado por el servidor y en la bitácora.

- **Tablas**: `pqrs_acciones_correctivas` (UNA por PQRS, visible como `AC-<id>`; sin fila = «Pendiente de evaluar») y `pqrs_accion_plan` (qué, quién, fecha compromiso,
  hecha + evidencia). Estados: `no_requiere`, `en_analisis`, `en_ejecucion`, `en_verificacion`, `cerrada`.
- **Flujo y exigencias** (todo en el trigger `pqrs_ac_reglas`, no en el navegador): `en_analisis → en_ejecucion` exige método, análisis, causa raíz, casos similares,
  ≥ 1 acción en el plan y la fecha de verificación programada DESPUÉS de la última acción; `en_ejecucion → en_verificacion` exige todas las acciones hechas con evidencia;
  `en_verificacion → cerrada` exige resultado «eficaz», fecha, cómo se verificó, y responder si se actualizan riesgos/oportunidades y si hay cambios al SGC (con detalle si «sí»);
  «no eficaz» reabre el análisis (`→ en_analisis`) y lo verificado queda en la bitácora; `cerrada` es FINAL y solo un admin la reabre. `no_requiere ↔ en_analisis` permite reevaluar
  (con plan registrado no se vuelve a «no requiere»). Al cambiar de estado solo viaja el estado: los demás campos se guardan antes (`acGuardar`), y cada bloque de campos
  solo se edita en el estado que le toca.
- **Permisos** (RLS): lee quien tiene el módulo `pqrs`; escriben `admin`/`gestor`; la acción correctiva NO se borra desde la aplicación (no hay DELETE; solo se va con la PQRS);
  las acciones del plan se eliminan solo en análisis/ejecución y mientras no estén hechas. Sellan el servidor: quién evaluó, verificó y cerró, y quién/cuándo marcó cada acción.
- **Bitácora automática** (`trg_pqrs_ac_bitacora`): tipo `accion_correctiva` (evaluada, cada cambio de estado, y la verificación previa al reabrir). Ese tipo NO está en la policy de
  INSERT de `pqrs_bitacora`: solo lo escribe el trigger.
- **Aviso, no bloqueo**: al pasar la PQRS a Resuelto/Cerrado sin haber evaluado la necesidad de acción correctiva, `detalle.js` pide confirmar. No se bloquea porque la verificación
  de eficacia llega semanas después y la acción puede seguir abierta con la PQRS ya cerrada. Si se quiere un bloqueo duro, es una regla en un trigger de `pqrs`.
- Sin vista de conjunto todavía: no hay listado de acciones correctivas abiertas/vencidas por empresa (se consulta por PQRS o con SQL).
- Probado en SQL en una transacción revertida (48 casos: sellos forjados, cada transición válida e inválida, plan, reabrir por no eficaz y por admin, permisos por rol y módulo,
  bitácora, borrado en cascada) y la interfaz en navegador con un Supabase simulado (pendiente, análisis, ejecución, verificación, cierre, lector, falla de consulta y móvil).

## Chía Abagó en PQRS (migración 0046, aplicada el 2026-12-01)

Chía Abagó tiene su propio Google Form, «Peticiones, Quejas y Reclamos / Encuestas de satisfacción CHI ABAGO» (creado el 2026-09-02,
dueño soportepqr.agro). Antes el panel lo rechazaba («empresa_sigla inválida»). Ahora PQRS y Encuestas aceptan el código `CHIA_ABAGO`, el
mismo de Mercadeo/Eventos:
- **BD**: `pqrs_empresa_sigla_check`, `encuestas_satisfaccion_empresa_sigla_check` y `generar_consecutivo_pqrs` (folio `PQRS-CHIA_ABAGO-000001`).
- **`ingest-formulario` v7**: `EMPRESAS_VALIDAS` la incluye.
- **Panel**: opción «CHÍA ABAGÓ» en los filtros de Empresa de `dashboard.html` y `encuestas.html`; el modal Editar de Encuestas usa
  `EMPRESAS_PQRS` (`supabase-client.js`: las 5 + `CHIA_ABAGO`). Las insignias de PQRS/Encuestas muestran `etiquetaEmpresa()`. `EMPRESAS`
  (lo que usa Mercadeo) NO cambia: allá Chía Abagó sigue siendo adicional (sin CRM, presupuesto ni «Todo el holding»).
- **En Google** (hecho por el usuario el 2026-12-01): `ingest-template.gs` con `EMPRESA_SIGLA = 'CHIA_ABAGO'`, la Script Property
  `INGEST_SHARED_SECRET`, `crearTrigger` y `probarConexion` (creó la PQRS de prueba `PQRS-CHIA_ABAGO-000001`, borrada ese mismo día con SQL; el siguiente folio real vuelve a ser el 000001). Con `reenviar-respuestas-fallidas.gs`
  (`REENVIO_DESDE = 2026-09-02`) llegaron las 4 encuestas que el Form ya tenía (9-sep a 20-oct, con su fecha real); no había PQRS reales.
- Probado en SQL en una transacción revertida (folio y siguiente, PQRS + bitácora + encuesta de Chía Abagó; IAS/PARCELAR siguen su numeración;
  `TECBIHOL` y `OTROS` rechazados; `authenticated` no ejecuta el consecutivo). Interfaz con un arnés de navegador y un Supabase simulado
  (dashboard con filtro, detalle, encuestas: lista, filtro, modal Editar e Indicadores). La función desplegada responde 401 sin secreto; `probarConexion` y el reenvío funcionaron
  contra producción. El activador `onFormSubmit` ya funciona: entre el 9 y el 11-dic-2026 llegaron solas 3 encuestas reales (al 2026-12-11 aún no hay PQRS reales).
Avisos por correo de este Form: ver «Avisos por correo a los contactos de cada empresa» (0059).

### Avisos por correo a los contactos de cada empresa (migración 0059, aplicada el 2026-12-11; `ingest-formulario` v8)

Pedido del usuario: que cada PQRS y cada Encuesta nueva del Form de Chía Abagó se avise por correo a dos contactos (uno de Chía Abagó y operaciones).
Antes solo avisaban las PQRS, siempre a `NOTIFY_TEAM_EMAILS` (todas las empresas), y las encuestas a nadie.
- **Tabla `pqrs_avisos_correo`**: una fila por empresa y correo (`empresa_sigla` de PQRS, `correo` en minúsculas, `avisar_pqrs`, `avisar_encuestas`, `activo`;
  única por empresa+correo). Sirve para cualquier empresa: basta agregar filas. **Se administra con SQL** (sin pantalla); la lee solo `ingest-formulario`
  (service_role); un admin la puede leer, nadie escribe desde el navegador. **Los correos NO van en el repo** (se cargaron con un INSERT aparte): consultar la tabla.
  Para quitar a alguien: `activo = false`.
- **`ingest-formulario` v8**: tras registrar (nunca con `creado_en`, la importación histórica) busca los contactos activos de la empresa con el aviso de ese tipo y
  envía **un correo por destinatario** (si Resend rechaza a uno, los demás igual lo reciben), 600 ms entre envíos (límite de 2/s de Resend). En PQRS, quien ya
  recibió el aviso del equipo no recibe un segundo. El correo de encuesta lleva municipio, asesor, canal, las 6 calificaciones con color, el promedio, los
  comentarios y «⚠ con calificación baja» (algún 1 o 2) en el asunto. Ningún fallo de correo hace fallar el registro. El HTML de los dos correos ahora escapa
  lo que viene del Form (antes iba tal cual) y muestra «Chía Abagó» en vez de la sigla. Si `RESEND_API_KEY`/`NOTIFY_TEAM_EMAILS` faltan ya no se anota
  «aviso enviado» en la bitácora (antes sí, sin haber enviado nada).
- **Bitácora de la PQRS**: `notificacion_enviada` lleva `destino` (`equipo` o `empresa`, con `empresa`, `enviados`, `total`); `detalle.js` la muestra como
  «Aviso por correo enviado: al equipo» / «…: a los contactos de CHÍA ABAGÓ» (los eventos anteriores, sin `destino`, salen como del equipo). Las encuestas no
  tienen bitácora: el resultado queda solo en el log de la función («Aviso (encuestas) de CHIA_ABAGO: enviado a N de M contactos»).
- **Remitente de Resend**: al aplicarlo `RESEND_FROM` NO estaba configurado (los avisos de oct-2026 salieron de `onboarding@resend.dev`). Con ese remitente de
  pruebas Resend solo entrega al dueño de la cuenta (hoy el correo de operaciones), así que **el contacto de Gmail de Chía Abagó no recibe nada hasta verificar un
  dominio en Resend** (resend.com > Domains, registros DNS) y guardar el secreto `RESEND_FROM` (p. ej. `PQRS <pqrs@dominio-verificado>`). Mientras tanto el rechazo
  queda en el log como «no se pudo enviar al contacto i de N: Resend respondió 403…» y la PQRS/encuesta se registra igual.
  **Decisión del usuario (2026-12-11): ese contacto se avisa desde Google** (ver «Aviso por correo desde Apps Script», abajo) y su fila de
  `pqrs_avisos_correo` quedó `activo = false` para que Resend no lo intente (ni lo duplique si un día se verifica el dominio). La fila de operaciones
  sigue activa: recibe las PQRS por el aviso del equipo y las encuestas por esta tabla.
- Probado: la función en Node con Supabase y Resend simulados (14 casos: equipo + empresa sin repetir, HTML escapado, equipo caído, Resend rechaza a uno, sin
  API key, tabla inexistente, importación histórica, otra empresa, encuesta con y sin calificación baja, Resend caído, encuesta inválida, secreto incorrecto);
  la tabla en SQL en una transacción revertida (mayúsculas, formato, lista con coma, empresa ajena, sin ningún aviso, repetido; admin lee y no escribe, no-admin
  no ve filas, `anon` sin acceso). Tras desplegar: responde 401 sin secreto, el código desplegado es el del repo y el asesor de seguridad no muestra advertencias
  nuevas. **No probado con una respuesta real del Form** (el primer envío real lo confirma).

### Aviso por correo desde Apps Script (sin migración, 2026-12-11)

`google-apps-script/aviso-correo.gs`: archivo opcional que se agrega al proyecto de Apps Script de un Form (junto a la plantilla) para avisar cada respuesta
con `MailApp`, desde la cuenta de Google dueña del trigger, a las direcciones de la Script Property `AVISO_CORREOS` (separadas por comas; **nunca en el código**,
el repo es público). No depende de Resend ni de un dominio. Hoy: Form de Chía Abagó → el contacto de Gmail de Chía Abagó.
- `onFormSubmit` de `ingest-template.gs` llama a `avisarPorCorreo(payload, folio, error)` después de registrar en el panel, y también si el registro falló
  (el correo dice «⚠ … sin registrar en el panel» con el motivo; luego el error se relanza como siempre). La llamada va con `typeof avisarPorCorreo === 'function'`:
  los Forms sin `aviso-correo.gs` o sin la propiedad funcionan igual que antes. `reenviar-respuestas-fallidas.gs` usa `enviarAIngest` directo: el reenvío no avisa.
- PQRS: folio, tipo, área (con su texto), urgencia (🔴 en el asunto si es ALTO), fecha del evento, nombre, identificación, contacto, si desea respuesta, ciudad,
  producto/lote, pedido, descripción, comentarios y enlaces a los adjuntos de Drive (que solo abre quien tenga acceso a esos archivos). Encuesta: lo mismo que el
  correo del panel. Todo escapado; los campos vacíos no salen. Nunca lanza excepciones (cuota agotada o error de MailApp → solo el log de ejecución).
- `probarAviso()`: manda un PQRS y una encuesta de EJEMPLO a `AVISO_CORREOS` sin tocar el panel, y sirve para autorizar el permiso de enviar correo.
  **Ese permiso lo debe dar la MISMA cuenta que instaló el trigger**: mientras no lo haga, el trigger falla con «Se requiere autorización» y las respuestas no
  llegan al panel (se recuperan con `reenviar-respuestas-fallidas.gs`).
- Probado en Node con los servicios de Google simulados (10 casos: PQRS y encuesta con el payload armado desde respuestas del Form, registro fallido, sin la
  propiedad, sin el archivo, MailApp caído, cuota agotada, falla al leer el Form, `probarAviso` con y sin propiedad). **Instalado por el usuario el 2026-12-11** en el
  proyecto del Form de Chía Abagó (cuenta dueña del script: la de soporte PQR de Chía Abagó): `AVISO_CORREOS` configurada, permiso de enviar correo autorizado y
  `probarAviso` entregó los dos correos de prueba. **El aviso de una respuesta real todavía no se ha visto**: se confirma en Apps Script > Ejecuciones
  («Aviso por correo enviado a 1 destinatario(s)») con la primera respuesta del Form.

## Configuración pendiente tras clonar (secretos del Edge Function)

Configurar con `supabase secrets set` (o desde el dashboard del proyecto,
Edge Functions > Secrets) antes de que el puente funcione en producción:

- `INGEST_SHARED_SECRET` — el mismo valor que se guarda como Script Property
  en cada copia del script de Apps Script.
- `RESEND_API_KEY` y `NOTIFY_TEAM_EMAILS` (lista separada por comas) — para el
  aviso por correo al equipo cuando llega un PQRS nuevo. Si no se configuran,
  el registro se guarda igual, solo no se envía el correo.
- `PANEL_BASE_URL` (opcional) — URL base del panel para el link del correo de
  aviso; por defecto `https://logisticatecbihol.github.io/panel-pqrs`.
- `RESEND_FROM` (opcional, pero necesario para avisar a correos de fuera) — remitente de
  un dominio verificado en Resend. Sin él se usa `onboarding@resend.dev`, que solo entrega al
  dueño de la cuenta de Resend. Los contactos por empresa están en la tabla `pqrs_avisos_correo` (0059).

## Módulo Mercadeo

Migraciones 0012–0014 (aplicadas con `apply_migration`; el MCP no las aplica con el push):

- **0012** rol `mercadeo`, `modulos`, `user_has_module_pqrs()`, RPC `list_equipo_mercadeo()`
  (directorio del equipo: `usuarios_pqrs` solo deja leer la propia fila a un no-admin) y
  endurecimiento del bucket `pqrs-gestion-adjuntos`.
- **0013 CRM**: `mercadeo_leads`, `_leads_seguimiento`, `_actividades` (con `en_calendario`),
  `_presupuesto`, `_presupuesto_gastos`, `_comerciales` (catálogo, sin login: los comerciales NO usan
  este panel y mercadeo registra el seguimiento por ellos). Triggers: auditoría
  (`mercadeo_set_auditoria`), transiciones/fechas del lead selladas por el servidor (estados solo
  avanzan; reasignar/recalificar no los reinicia), `touch_lead_on_seguimiento`; cron
  `mercadeo-cerrar-leads-inactivos` (pg_cron, cierre automático a 90 días).
- **0014 Tablero**: `mercadeo_tareas`, `_tarea_bitacora` (eventos de sistema por trigger, no
  falsificables; el cliente solo inserta comentarios), `_tarea_adjuntos`, bucket privado
  `mercadeo-adjuntos`, Realtime sobre `mercadeo_tareas`.

### Acceso de solo lectura a Mercadeo (migración 0043, aplicada el 2026-11-23)

Antes, el módulo `mercadeo` daba lectura Y escritura a cualquiera que lo tuviera (todas las policies usaban `user_has_module_pqrs('mercadeo')`).
Ahora se distingue **ver** de **gestionar**, con el mismo criterio que en PQRS («lector = solo lectura»), sin clave de módulo ni rol nuevos:

- **Ve todo Mercadeo** (Tablero, CRM, Eventos, Indicadores, adjuntos, bitácoras, asistentes): `user_has_module_pqrs('mercadeo')`, sin cambios.
- **Gestiona** (crear, mover, editar, borrar, subir, comentar, cambiar estados): `user_can_manage_mercadeo()` = admin, o módulo `mercadeo` con un rol
  **distinto de `lector`**. Los roles `mercadeo`, `gestor` y `sst` con el módulo siguen igual. Todas las policies de INSERT/UPDATE/DELETE de las tablas
  `mercadeo_*` y las de INSERT/DELETE del bucket `mercadeo-adjuntos` usan esa función. Las seis tablas del CRM que tenían una sola policy `FOR ALL`
  (`_actividades`, `_comerciales`, `_leads`, `_leads_seguimiento`, `_presupuesto`, `_presupuesto_gastos`) ahora tienen `_select` / `_insert` / `_update` / `_delete`.
- **No es parte del equipo**: `list_equipo_mercadeo()` excluye a los `lector`. Un lector no sale en el filtro de responsable, la leyenda de color, la
  «Carga por responsable» de los Indicadores, los selectores de «asignar a» ni el checklist de eventos. Si alguien con tareas asignadas pasa a Lector, sus tareas
  viejas mostrarán «Usuario inactivo» (no hay hoy ningún caso).
- **No cambia**: la campanita (los triggers de aviso siguen llegando a quien tenga el módulo, lector incluido), `mercadeo_responsable_eventos()` (Laura) ni
  `impacto-evento` (solo consulta; la usa también el lector).
- **Edge Functions** `notificar-solicitante` y `notificar-evento-solicitante` (v2): exigen `user_can_manage_mercadeo()` en vez del módulo; un lector no puede avisar al solicitante.
- **Interfaz** (`js/shared/solo-lectura.js`, cargado después de `auth.js` en `mercadeo.html`, `crm.html`, `eventos.html` e `indicadores.html`; `AUTH.canManageMercadeo()` /
  `AUTH.soloLecturaMercadeo()`): aviso azul «Acceso de solo lectura», clase `mk-solo-lectura` en `<body>`, y se oculta todo `[data-act]` que NO esté en la lista blanca de
  acciones de consulta de esa página (objeto `SEGURAS`; **al agregar un botón de consulta nuevo hay que sumarlo ahí**, uno de escritura queda oculto solo). Los campos de los
  modales (`.overlay`) se deshabilitan con un `MutationObserver` (los de subida de archivos se ocultan; un campo que deba seguir activo lleva `data-lectura`, p. ej. `#asis-buscar`) y
  las tarjetas del Tablero no se arrastran. `eventos-asistentes.js` oculta el formulario y avisa que el acceso es de solo lectura. La RLS es la seguridad real; esto es solo UX.
- **Usuarios**: el resumen del modal Editar dice «… (solo lectura)» y explica la regla cuando el rol es Lector con Mercadeo. Para que alguien gestione basta cambiarlo a Gestor o Mercadeo.
- Hoy: **Evelyn Jimenez** (`rol = 'lector'`, `modulos = ['mercadeo']`) es la única con este perfil.
- Probado en SQL en una transacción revertida con la sesión simulada de Evelyn, Laura (gestor), Diana (rol mercadeo), Admin y un usuario SST sin el módulo: Evelyn lee 44 tareas
  y 10 eventos pero INSERT → 42501, UPDATE/DELETE → 0 filas y Storage → 42501; Laura, Diana y Admin escriben igual que antes; SST no ve nada; el directorio no incluye a Evelyn. La interfaz con un
  arnés de navegador y un Supabase simulado (Tablero con modal, Eventos con sus 7 pasos y asistentes, CRM en sus cuatro pestañas, Indicadores; y Laura sin cambios). **No probado con la
  sesión real de Evelyn**, ni el flujo de subir archivos de un gestor tras el cambio de policies de Storage.

### Solicitudes desde panel-pedidos (migración 0019)

Un usuario de panel-pedidos (otro proyecto Supabase, otra auth) diligencia un formulario allá y la
solicitud nace aquí como tarea en la primera columna (estado `solicitada`, cuya etiqueta es
**"Recibido"**; el código no cambia). Puente: Edge Function `solicitud-mercadeo-pedidos`
(`verify_jwt=false`, secreto `PEDIDOS_BRIDGE_SECRET`, distinto de `INGEST_SHARED_SECRET`), llamada
SOLO por la función `solicitud-mercadeo` de panel-pedidos (server→server, sin CORS). Acciones
`preparar` (URLs firmadas de subida a `mercadeo-adjuntos`, ruta `solicitudes/<request_id>/…`),
`crear` (idempotente por `origen_ref`) y `listar` ("Mis solicitudes", lista blanca de campos).

- Columnas nuevas en `mercadeo_tareas`: `origen` (`panel_mercadeo`|`panel_pedidos`), `origen_ref`,
  `solicitante_*`, `a_nombre_de_*`, `asunto` (9 códigos), `fecha_tentativa` (NO es compromiso:
  la fecha comprometida sigue siendo `fecha_limite`). El trigger `mercadeo_tareas_origen` solo deja
  fijar `origen='panel_pedidos'` sin sesión (service_role) y vuelve inmutables esas columnas.
- `tipo` del Tablero se llena por mapeo fijo desde el asunto (en la función); prioridad `mejora`,
  `urgente=false`: clase y aval los define Mercadeo.
- Bitácora: `respuesta_solicitante` es lo único (más los cambios de estado) que se le muestra al
  solicitante; los comentarios internos NUNCA salen.
- Adjuntos subidos desde Pedidos: `subido_por` NULL + `subido_por_nombre`.
- Aprobación previa (migración 0021): la solicitud se aprueba en panel-pedidos ANTES de existir aquí;
  la función `crear` se llama ya con `aprobacion: true`, `numero_origen` (SM-<n>) y `aprobada_por`
  (columnas `origen_numero`, `aprobada_por_nombre`, `aprobada_en`, inmutables). Por eso el trigger de
  origen ya no valida "fecha tentativa >= hoy" (la aprobación puede tardar; se valida al ENVIAR).
  Acción `firmar`: URLs de lectura para que el aprobador revise adjuntos antes de aprobar.
- Asunto "Otros" (migración 0020): el solicitante escribe el asunto → `asunto_otro` (3-100 car.,
  solo con `asunto = 'otros'`, inmutable); lo exigen las dos Edge Functions y el título de la tarea
  pasa a `Otros: <asunto escrito> · <empresa> · <solicitante>`.
- Productos relacionados (sin migración): el solicitante los elige en Pedidos (del maestro, por nombre sin presentación, o escritos a mano; opcional, hasta 20 de 2–100 car.). La tarea
  no tiene columna propia: `solicitud-mercadeo-pedidos` (`crear`) los valida (`productosLista`) y los pone en el encabezado del brief, `Productos relacionados: A, B`, junto a
  «Empresa» y «Departamento / Área». Ver también «Productos relacionados» de Eventos (migración 0038).
- Rechazo por Mercadeo y avisos (migración 0022):
  - Estado nuevo `rechazada` (fuera de las columnas, como `cancelada`; estado FINAL). Solo para
    tareas de Pedidos y mientras no estén entregadas/canceladas; motivo obligatorio (3–500). Quién y
    cuándo (`rechazada_por_nombre`, `rechazada_en`) los pone el trigger `trg_rechazo`, no el
    navegador. Botón "❌ Rechazar solicitud" en el detalle de la tarjeta.
  - La unicidad de `origen_ref` es PARCIAL (no cuenta las rechazadas): el solicitante corrige y
    reenvía en Pedidos, y al aprobarse de nuevo llega una tarea NUEVA con el mismo `origen_ref`
    (la rechazada queda como historial; `crear` y `listar` de la función la ignoran).
  - Campanita del equipo (`mercadeo_notificaciones`, RLS: cada quien lee/marca las suyas; las crea el
    trigger `trg_notificar_solicitud` al entrar una tarea `panel_pedidos` a cada usuario activo admin
    o con módulo `mercadeo`; Realtime). La dibuja `js/panel/auth.js` en todas las páginas y abre
    `mercadeo.html?tarea=<id>`. Al llegar un aviso suena el mismo tono que la campanita de
    panel-pedidos; el navegador solo permite sonar tras un clic/tecla en ESA carga de página (una
    recarga lo reinicia), así que si el aviso llega antes el toast lo dice en vez de fallar en silencio.
  - Aviso al solicitante: tras cada cambio de estado / rechazo / respuesta el Tablero llama a la Edge
    Function `notificar-solicitante` (`verify_jwt=true`, exige módulo `mercadeo`), que arma el aviso
    con lo que hay en la BD (nunca con lo que dice el navegador) y lo reenvía con
    `PEDIDOS_BRIDGE_SECRET` a la función `solicitud-mercadeo-aviso` de pedidos (`PEDIDOS_AVISO_URL`
    opcional). Si falla, el cambio ya quedó guardado y el Tablero solo avisa. No hay `pg_net`: el
    envío lo dispara la interfaz, no un trigger.
  - El solicitante EDITA su solicitud (migración 0023) hasta que se entregue o cancele. Los datos de
    origen de una tarea son inmutables (`trg_origen`), así que si ya estaba en el Tablero la tarjeta se
    RETIRA (acción `retirar` de `solicitud-mercadeo-pedidos`, solo con el secreto del puente): pasa a
    `rechazada` con motivo "Retirada por el solicitante…" y el nombre del solicitante
    (`trg_rechazo` respeta el nombre solo si no hay `auth.uid()`; con sesión sale del perfil). Al
    aprobarse de nuevo llega como tarea NUEVA. `trg_notificar_retiro` avisa a la campanita
    (`solicitud_modificada`, "↩ Solicitud retirada del Tablero…") solo cuando lo hace el puente.
    `retirar` es idempotente y se niega (409) si la tarea ya está entregada o cancelada.

Reglas de priorización (MKT-DOC-00 §B.5, MKT-P-04), aplicadas en el trigger `mercadeo_tareas_reglas`:
clase 1 calendario > 2 soporte a ventas > 3 mejora > 4 exploratorio; una tarea vinculada a una
actividad APROBADA en calendario (`mercadeo_actividades.en_calendario`) es clase 1; **urgente fuera
de calendario** cuenta como excepción (KPI de excepciones) y su aval (Comité de Mercadeo / Gerencia
General + referencia + motivo) es **OPCIONAL** desde la migración 0033, a discreción de Mercadeo; si se
diligencia algún dato se sella quién y cuándo, y si no, no hay sello ni evento `aval_registrado`; sin brief (descripción) y fecha límite no se sale
de "solicitada". La cola de cada columna se ordena por regla (no a mano): arrastrar solo cambia de
columna (HTML5 DnD; en táctil/teclado, botones ◀ ▶). Los KPI (pestaña Indicadores del CRM) se
calculan en el cliente.

### Asignación de responsables: solo Laura Sanchez (migración 0045, aplicada el 2026-11-25)

Solo la persona asignadora (hoy **Laura Sanchez**) puede fijar o cambiar `mercadeo_tareas.responsables`; el resto del equipo sigue creando, moviendo y editando tareas, pero no toca ese campo.
La regla es de la BD; la interfaz solo la refleja.

- `mercadeo_asignador_id()` es el ÚNICO lugar con el id de quien asigna. Para cambiar de persona: `CREATE OR REPLACE` de esa función con otro `usuarios_pqrs.id` (igual que `mercadeo_responsable_eventos()`, 0037).
- `trg_asignacion` (BEFORE INSERT OR UPDATE, `mercadeo_tareas_asignacion`): con sesión de usuario que no sea el asignador, si el CONJUNTO de responsables cambia (tarea nueva con responsables, o edición que agrega, quita o cambia),
  rechaza con 42501 «Solo Laura Sanchez puede asignar responsables a las tareas del Tablero». El orden no cuenta (reenviar la misma lista no falla). **Ni el admin está exento** (la regla es «la única persona»); si debe poder asignar,
  se agrega a la condición del trigger y a `mercadeo_quien_asigna()`. Pasan sin restricción el puente de Pedidos y el SQL de mantenimiento (sin `auth.uid()`) y la tarea que el trigger de eventos crea al aprobar, que nace asignada
  por defecto a Laura (lleva el GUC `mercadeo.creando_tarea_evento`).
- RPC `mercadeo_quien_asigna()` (`id`, `nombre`, `yo`; solo `authenticated` con acceso a Mercadeo): `mercadeo.js` la llama en `cargar` y, si `yo` es falso, `checksResponsables` deshabilita las casillas y muestra «🔒 Solo Laura Sanchez asigna
  responsables…» (`#t-resp-ayuda`). Si el RPC falla (p. ej. migración sin aplicar) no se deshabilita nada y la BD decide. Las casillas deshabilitadas conservan lo marcado, así que guardar otros campos no envía `responsables`.
- **No cambia** lo ya asignado, ni la bitácora (`asignacion`), ni el checklist de actividades de Eventos (su «responsable» es otra cosa), ni los filtros del Tablero.
- Probado en SQL en una transacción revertida con sesiones simuladas: Diana (rol mercadeo) crea sin responsables y edita otros campos, pero asignar, crear con responsables y quitarlos → 42501; mismo conjunto en otro orden pasa; Laura asigna y
  crea con responsables; Admin → 42501; Diana aprueba un evento y la tarea nace con Laura; sin sesión asigna; el RPC responde a Diana (`yo = false`) y a Laura (`yo = true`), vacío para SST sin el módulo y rechaza a `anon`. La interfaz con un
  arnés de navegador y un Supabase simulado (Diana con casillas deshabilitadas y sin `responsables` en el UPDATE, Laura asignando, RPC caído). **No probado con las sesiones reales de Laura ni de Diana.**
- Aplicar la migración ANTES de publicar el frontend: con la regla activa y el frontend viejo, quien no es Laura ve las casillas habilitadas y recibe el error al guardar.
- **Excepción: piezas de parrilla (migración 0056)**: quien pone el responsable de una pieza en Parrillas asigna también su tarea de diseño (GUC `mercadeo.asignando_desde_parrilla`,
  que solo fijan `mercadeo_parrilla_sync_responsable` y `mercadeo_parrilla_crear_tarea`). Ver «Parrillas · tarea del Tablero por responsable». En el Tablero la regla sigue igual.

### Color por responsable e Indicadores

- **Color por responsable** (`js/shared/equipo-color.js`): paleta fija de 12 tonos asignada por POSICIÓN al ordenar los
  ids de `list_equipo_mercadeo()`; los inactivos conservan su casilla pero se ven en gris. Agregar a alguien al módulo
  puede recolorear a quien tenga un id mayor (si se quieren colores fijos: columna de color en `usuarios_pqrs`). El Tablero
  tiñe la tarjeta (un responsable) o pone una franja dividida (varios) y tiene una leyenda que filtra por responsable.
- **Indicadores** (`panel/indicadores.html` + `js/panel/indicadores.js`, mismo permiso `mercadeo`, sin migración, solo
  lectura): rango Desde/Hasta (por defecto el mes en curso) con filtros de empresa y responsable y comparativo contra el
  periodo anterior de igual duración. Cuatro grupos: Volumen y flujo, Tiempos (confirmación, ciclo, tiempo por etapa con el
  historial `cambio_estado` de la bitácora, antigüedad), Cumplimiento (a tiempo, calendario/urgentes, vencidas) y Carga por
  responsable. Gráficos con barras CSS (sin librerías). Las definiciones de "a tiempo" y "confirmada en ≤ 24 h" son las de
  CRM > Indicadores salvo que aquí también se excluyen las rechazadas del % de confirmación (el CRM las cuenta como tarde).
  "Abiertas / vencidas / antigüedad" son foto de hoy, no del periodo. Todo se calcula en el cliente con `fetchAll`.
- **Tareas de prueba** (migración 0025): columna `mercadeo_tareas.excluir_indicadores`. Un ADMIN la marca desde el detalle de
  la tarjeta (casilla "No contar en los indicadores"; el trigger `trg_excluir_indicadores` rechaza a cualquiera que no sea
  admin y una tarea nueva de un no-admin nace en false). La tarea sigue en el Tablero (chip 🧪 Prueba) y conserva su historial,
  pero Indicadores y CRM > Indicadores la ignoran (filtro en el cliente: `indicadores.js` y `crm.js`). Cada cambio queda en la
  bitácora como `cambio_datos`. Las tarjetas-resumen del propio Tablero NO aplican el filtro. Marcadas el 2026-10-19: #47, #51
  y #55 (pruebas de Diana Marquez / PARCELAR, todas rechazadas), con un UPDATE aparte, no dentro de la migración.

### Eventos (migración 0031)

`panel/eventos.html` + `js/panel/eventos.js`, mismo permiso `mercadeo` (sin clave de módulo nueva; el enlace «Eventos» va en
el menú de todas las páginas y hay tarjeta en Inicio). Digitaliza el formato **MC-ISO-FO01 «Solicitud de eventos» v1** (6 secciones)
y el *Manual de procesos y procedimiento de EVENTOS* (carpeta «PROCEDIMIENTOS MERCADEO» del Escritorio).

- **Tablas**: `mercadeo_eventos` (consecutivo visible `EV-<id>`; listas de opciones en códigos ASCII con CHECK `<@`:
  `objetivos`, `canales`, `materiales`, `logistica`, cada una con su texto «Otros»; `desglose_gastos` jsonb de `{concepto, valor}`),
  `mercadeo_evento_bitacora`, `mercadeo_evento_adjuntos` y (0041) `mercadeo_evento_checklist_adjuntos` (mismo bucket privado `mercadeo-adjuntos`, rutas `evento_<id>/…` y,
  desde Pedidos, `eventos/<request_id>/…`). `mercadeo_tareas.evento_id` liga la tarea del Tablero (índice único: una por evento).
- **Flujo**: `radicada → en_revision → aprobada → en_preparacion → realizada → cerrada`; `rechazada` solo antes de aprobar;
  `cancelada` mientras no esté cerrada. `rechazada`/`cancelada`/`cerrada` son FINALES (el trigger rechaza cualquier edición).
  No se vuelve a revisión una vez aprobada; entre aprobada/en_preparación/realizada se puede retroceder. `cerrada` exige
  `realizada` y la fecha de llegada de la base de datos de asistentes (`bd_asistentes_fecha`) o `bd_no_aplica`.
- **Lo sella el servidor** (triggers `trg_auditoria`, `trg_origen`, `trg_reglas`, `trg_bitacora`): quién y cuándo
  aprobó/rechazó/canceló/realizó/cerró, `respondida_en` (primera respuesta), origen, bitácora de sistema; motivo obligatorio
  (3–500) al rechazar y cancelar. El navegador solo inserta comentarios (y respuestas al solicitante en eventos de Pedidos).
- **Política de 15 días**: NO bloquea (decisión del usuario; el manual dice «rechazo automático»). Columnas generadas
  `dias_anticipacion = fecha_evento - fecha_radicacion` y `extemporanea (< 15)`; la interfaz la muestra como advertencia ⚠ y
  alimenta el KPI «Oportunidad». `fecha_radicacion` = fecha en que LLEGÓ la solicitud: por defecto hoy, editable al digitar
  (queda en la bitácora) y fija el puente cuando viene de Pedidos (la del envío del solicitante, no la de la aprobación previa).
- **Tarea automática**: al pasar a `aprobada` el trigger `trg_tarea` crea en el Tablero una tarea tipo `evento`, clase
  `soporte_ventas`, `fecha_limite = fecha_evento - 1`, empresa del evento y un brief armado con `mercadeo_evento_brief()`
  (materiales, canales, logística y objetivos pedidos); la bitácora del evento registra `tarea_creada`. Al `cancelada` se cancela
  su tarea si sigue abierta. **Al `realizada` su tarea abierta pasa a `entregada`** (migración 0044, aplicada el 2026-11-25; antes la tarea se quedaba en «Recibido» para siempre y
  figuraba como vencida): solo avanza, así que si el evento retrocede de Realizada la tarea NO se devuelve sola (se mueve la tarjeta a mano); no toca tareas ya entregadas, canceladas ni rechazadas;
  y la sincronización nunca bloquea marcar el evento (si la tarea no se puede mover, p. ej. alguien le borró el brief en «Recibido», el evento queda realizado, la tarea donde estaba y sale un WARNING).
  Efecto en Indicadores: `entregada_en` lo sella el servidor con la hora del cambio, y como `fecha_limite` de la tarea es el día ANTES del evento, una tarea de evento siempre cuenta como entregada
  «tarde» (y confirmada fuera de 24 h, porque pasa de Recibido a Entregada de un salto). Si se quiere que cuenten a tiempo, hay que dejar que `mercadeo_tareas_reglas` respete una fecha de entrega
  fijada por el trigger del evento (hoy no lo hace). La migración también pasó a Entregada las 5 tareas de eventos ya realizados (EV-5 a EV-9: tareas #80, #101, #102, #103 y #106; con la hora de la
  migración, no la del evento). Probado en SQL en una transacción revertida (sesión de admin: evento a Realizada mueve la tarea y deja el `cambio_estado` en su bitácora; retroceso no la devuelve; tarea sin brief
  no bloquea el evento; tarea cancelada no se toca). `evento_id` solo lo puede fijar ese trigger (GUC `mercadeo.creando_tarea_evento`). La tarjeta del
  La tarea nace ASIGNADA por defecto a Laura Sanchez (migración 0037): `mercadeo_responsable_eventos()` devuelve su id solo si sigue activa y con acceso a
  Mercadeo (si no, la tarea nace sin responsable como antes); para cambiar de persona basta un `CREATE OR REPLACE` de esa función con otro `usuarios_pqrs.id`.
  Solo aplica a eventos (no a las solicitudes generales a Mercadeo) y el equipo puede cambiar o ampliar el responsable desde la tarjeta. La tarjeta del
  Tablero muestra el chip 🎪 EV-n y su detalle enlaza al evento. Borrar un evento (solo admin) deja viva la tarea (`ON DELETE SET NULL`).
- **Formulario por pasos**: el modal se divide en 6 pasos (Solicitante · Evento · Objetivos y público · Requerimientos · Presupuesto · Aprobación y
  seguimiento) con barra clicable y Anterior/Siguiente. La navegación es LIBRE (el modal también sirve para revisar eventos ya registrados); un paso ya visto
  muestra ✓ o ! según esté completo, y al guardar o cambiar de estado se revisan todos los pasos y se lleva al primero con error (`validarPaso` / `revisar`
  en `eventos.js`). El pie del modal (acciones de estado y Guardar) se ve en todos los pasos.
- **Formulario ALINEADO con panel-pedidos** (migración 0035; cuando uno cambie, cambiar el otro): Empresa es el primer campo; `Departamento / Área`, `Plataforma` y
  `Segmentación` son listas con «Otros/Otra» + campo obligatorio (objeto `LISTAS` en `eventos.js`; se guarda el texto escrito, no «Otros»); el lugar son
  `lugar_municipio` + `lugar_departamento` (lista oficial `js/shared/colombia-geo.js` con el buscador `js/shared/autocomplete.js`), `lugar_distribuidor` +
  `lugar_distribuidor_nit` (texto libre: aquí NO hay lista de clientes, vive en Pedidos) y `lugar_finca`. `lugar` sigue siendo el texto armado con esas partes
  (`lugarTexto`; lo usan el brief, la lista y la búsqueda). Municipio+departamento son obligatorios en físico/híbrido, así que un evento anterior con
  `lugar` libre pide completarlos al guardar o cambiar de estado (se le muestra el texto anterior). La Segmentación reemplaza a segmento demográfico, segmentación
  profesional y nivel de conocimiento: se guarda en `segmento_profesional`; las otras dos columnas se conservan en BD y se muestran de solo lectura si traen datos.
  Las opciones de Logística (incl. `presencia_mercadeo`, migración 0034) deben coincidir con las de Pedidos.
- **Productos relacionados** (migración 0038; paso 3 «Objetivos y público»): columna `mercadeo_eventos.productos text[]` (hasta 20 nombres de 2 a 100 caracteres; el CHECK
  `mercadeo_eventos_productos_check` usa `mercadeo_productos_validos()` y también cubre las escrituras directas del navegador). Desde Pedidos los eligen del maestro de productos
  por NOMBRE, sin la presentación («CALIMAN X LITRO» → «CALIMAN»), o los escriben a mano; aquí no hay maestro, así que el formulario (`eventos.js`: `productos`,
  `pintarProductos`, `agregarProducto`) es de texto libre con chips, alineado con el de Pedidos (si cambias uno, cambia el otro). La migración reescribe `mercadeo_evento_brief()`
  (agrega «Productos relacionados:» con una línea por producto, solo si hay) y `mercadeo_eventos_bitacora()` (`productos` entra en la lista de campos que se anotan como cambio),
  ambas desde su definición vigente. El PDF del evento, la búsqueda de la lista y la etiqueta del historial de cambios (`CAMPO_T`) lo incluyen. El brief de la tarea se arma al aprobar:
  cambiar los productos después no lo reescribe (igual que el resto de campos). Los eventos anteriores quedan con la lista vacía. Aplicar la migración ANTES de redesplegar
  `solicitud-evento-pedidos` y de publicar el frontend (el formulario ya envía `productos` al guardar).
- **Checklist de actividades** (migración 0036; paso 6 «Actividades» del modal, «Aprobación y seguimiento» pasó al 7): tabla `mercadeo_evento_checklist`
  (NO es `mercadeo_actividades`, que es el calendario del CRM). Cada actividad lleva texto libre (3–300), casilla «hecha», responsable (`list_equipo_mercadeo()`),
  fecha límite opcional y notas (≤ 1000). Se guarda al instante, sin el botón Guardar del formulario. «Sugerir desde lo solicitado» crea una actividad por cada
  canal, material y logística pedidos (y sus «Otros»), con `origen_clave` para no repetirlas. El trigger `mercadeo_evento_checklist_reglas` solo deja escribir con el
  evento En revisión / Aprobada / En preparación / Realizada y sella quién creó y quién/cuándo marcó «hecha»; la bitácora del evento registra el tipo `actividad`
  (agregada a mano, completada, reabierta, eliminada). La función puente `listar` entrega solo el AVANCE (`actividades_total` / `actividades_hechas`) para
  mostrárselo al solicitante en Pedidos. Las actividades con su responsable, fecha límite y quién la marcó salen SOLO por la acción `pdf` del puente (el PDF del evento en Pedidos,
  decisión del 2026-12-01; ver «PDF de la solicitud»); desde el 2026-12-03 (decisión del usuario) el PDF también lleva las notas de cada actividad, aquí y en Pedidos (no la pantalla de Pedidos).
  - **Lo pedido por el solicitante no se pierde** (nov-2026, sin migración; `eventos.js`: `sugerenciasChk`, `pedidoChkHtml`, `sembrarPedidoEnChecklist`): lo que el solicitante marcó
    en Pedidos (canales, materiales, logística y sus «Otros»; Pedidos no tiene otro campo de «actividades») ya no depende de acordarse de «Sugerir desde lo solicitado». (1) El paso 6
    abre con el panel **«Lo que pidió el solicitante»**: cada ítem con su situación en el checklist (Sin actividad / En el checklist / ✔ Hecha), «➕ Al checklist» por ítem y
    «➕ Agregar las N pendientes»; se ve desde `radicada` y en solo lectura una vez cerrado. (2) Al pasar de `radicada` a En revisión / Aprobada, `cambiarEstado` siembra solo una actividad por
    ítem (`origen_clave`), DESPUÉS del cambio de estado (la BD solo deja escribir el checklist En revisión … Realizada); si falla, el estado ya quedó y un aviso naranja manda al panel.
    Es del cliente, no un trigger: un evento que cambie de estado por otra vía (SQL) no se siembra, pero el panel lo muestra pendiente. (3) El texto de un «Otro» que no cabe en los
    300 caracteres de la actividad ya no se corta en silencio: la actividad lleva el inicio y las `notas` el texto completo. (4) Una actividad sugerida cuyo ítem el solicitante/Mercadeo
    quitó después de la solicitud se marca «ya no figura en la solicitud» (no se borra). Los eventos que ya estaban en revisión o más NO se rellenaron: el panel les muestra lo pendiente
    y se agrega con un clic. Probado con un arnés de navegador y un Supabase simulado (siembra al poner en revisión, falla del insert, agregar uno y todos, hecha/en curso/ya no figura,
    cerrada, sin ítems, móvil). No probado contra el servidor real.
  - **Adjuntos por actividad** (migración 0041, nov-2026): cada actividad lleva sus archivos de evidencia (flyer, fotos del montaje, cotizaciones…) con el botón «📎 Adjuntar
    archivos» (varios a la vez; 25 MB c/u, hasta 20 por actividad) y, por archivo, Abrir y 🗑. Tabla APARTE `mercadeo_evento_checklist_adjuntos` (no `mercadeo_evento_adjuntos`) a
    propósito: esa la lee `listar` de `solicitud-evento-pedidos` y la imprime el PDF, y la evidencia interna no debía llegarle al solicitante. **Cambió el 2026-12-01
    (decisión del usuario)**: el PDF del evento muestra su vista previa en «Evidencia de las actividades», en pqrs y también en Pedidos (la acción `pdf` del puente la
    entrega; `listar` sigue sin ella). Ver «Vista previa de los adjuntos». Mismo bucket `mercadeo-adjuntos`, ruta `evento_<id>/actividad_<id>/<ts>-<n>-<nombre>`; sin cambios en las policies de
    Storage. El trigger `mercadeo_evento_chk_adj_reglas` (BEFORE INSERT/DELETE) saca `evento_id` de la actividad, sella `subido_por`/`subido_por_nombre`/`creado_en`, exige la
    misma ventana de estados del checklist (En revisión … Realizada), que la ruta empiece por `evento_<id>/` y no lleve `..`, y el tope de 20 por actividad; el CHECK de la fila
    limita el tamaño a 25 MB. RLS: el módulo `mercadeo` lee, sube y borra; NO hay UPDATE (ni policy ni GRANT: es evidencia, se borra y se vuelve a subir). La bitácora del evento
    registra `adjunto_agregado` / `adjunto_eliminado` con `actividad` (trigger `trg_chk_adj_bitacora`; al eliminar la actividad o el evento en cascada no se anota cada archivo).
    **La BD no borra los objetos del Storage**: `eliminarActividad` y `eliminarEvento` (`eventos.js`) releen las rutas de la BD y las remueven del bucket. En la interfaz
    (`adjActividadHtml` / `pintarAdjActividad` / `subirAdjuntosActividad`) el bloque de archivos se redibuja solo, sin tocar lo que se esté escribiendo en otras filas; con el
    evento fuera de la ventana de estados o ya cerrado queda de solo lectura (solo Abrir). Si falla la carga de los archivos, el checklist sigue y se avisa.
    Probado en SQL en una transacción revertida (12 casos: sellos no falsificables, ruta de otro evento / con `..`, actividad inexistente, > 25 MB, archivo 21, UPDATE bloqueado,
    borrado + bitácora, SST sin acceso, anon, evento cancelado, cascada por actividad y por evento) y la interfaz en navegador con un Supabase simulado (subida de varios, durante la
    subida, > 25 MB, fallo de Storage, fallo de BD con limpieza del objeto, límite de 20, borrar archivo, borrar actividad con sus archivos, solo lectura, fallo de carga, móvil).
    No probado contra el servidor real: el botón de subida con archivos reales hacia Storage.
- **Registro de asistentes** (migración 0042, nov-2026; `js/panel/eventos-asistentes.js` + modal `#asistentes-overlay` de `eventos.html`): digitaliza la **Planilla de asistencia** en
  papel que firman los asistentes (IASO «Registro de asistencia»: nombre completo, cédula, cultivo principal, vereda o ubicación, hectáreas, teléfono, correo y «¿ha usado productos
  orgánicos/biorracionales?» Sí/No; la firma queda en el papel y no se digitaliza). Botón «👥 Asistentes · N» en cada fila (desde Aprobada; el N sale del RPC
  `mercadeo_evento_asistentes_conteo()`, que si falla solo deja el botón sin número) y «👥 Asistentes» en el pie del modal del evento; el bloque «Base de datos de asistentes» (evento
  Realizada/Cerrada) muestra cuántos hay. El modal tiene el formulario de una persona (mismo orden de columnas que la planilla; **solo el nombre es obligatorio**, porque la planilla
  llega incompleta), el resumen (registrados, hectáreas, cuántos ya usaron orgánicos, cuántos sin cédula), buscador, editar (reusa el formulario) y eliminar, y **«⬇ Descargar para Excel»**
  (CSV con `;` y BOM, las mismas columnas de la planilla; celdas que empiezan por `= @` o `+ -` no numéricos llevan `'` delante). Cada persona se guarda al instante; el módulo se cargó como
  `var EVENTO_ASISTENTES` (igual que `EVENTO_IMPACTO`) y sus botones usan `data-aa`, no `data-act`, para no pasar por el despachador de `eventos.js`.
  - **Indicador en la lista** (nov-2026, sin migración; `eventos.js` `render`, CSS `.kb-chip.asis-ok`): junto al nombre de cada evento que ya tiene al menos un asistente sale el chip verde «👥 N asistentes» (con
    1, «👥 1 asistente»). Sale de `asisConteo` (el mismo RPC `mercadeo_evento_asistentes_conteo()` del botón), así que no depende del estado: un evento cancelado que alcanzó a tener planilla también lo muestra, y se
    actualiza al instante al agregar o eliminar desde el modal. Si el RPC falla no hay indicador (la lista sigue). Probado con un arnés de navegador y un Supabase simulado; no contra el servidor real.
  - **Tabla** `mercadeo_evento_asistentes` (APARTE de `mercadeo_evento_adjuntos` y del checklist, a propósito: son DATOS PERSONALES —cédula, teléfono, correo— y la función puente
    `solicitud-evento-pedidos` y el PDF no los leían; **desde el 2026-12-01 salen completos en el PDF y en panel-pedidos**, ver «Lista de asistentes en el PDF y en panel-pedidos»). Trigger `mercadeo_evento_asistentes_reglas` (BEFORE INSERT/UPDATE/DELETE): solo escribe con el
    evento **Aprobada / En preparación / Realizada** (Cerrada y las demás quedan de solo lectura; la lista queda congelada al cerrar); normaliza el texto (vacío = sin dato, correo en minúsculas);
    **la misma cédula no se repite dentro de un evento** (se compara sin puntos, guiones ni espacios, `cedula_clave`, con índice único parcial de respaldo; la misma cédula en otro evento sí
    se permite; sin cédula no hay control de repetidos); tope de 2000 por evento; `creado_por*` / `modificado_por*` los sella el servidor y «modificado por» solo cambia si algo cambió de
    verdad; `evento_id` no cambia nunca (se fija ANTES de las comprobaciones: la primera versión validaba contra el `evento_id` que mandara el navegador, lo destapó la prueba).
  - **Fecha de la base de datos desde el registro** (migración 0049, **aplicada el 2026-12-01**, versión `eventos_bd_desde_asistentes`): si el evento está Realizado, sin
    `bd_asistentes_fecha` y sin «no aplica», la fecha pasa a ser el día (Colombia) del primer asistente registrado desde el día del evento: al registrar
    un asistente (`trg_asistentes_bd`, AFTER INSERT; nunca bloquea el registro: si falla, WARNING) y al marcar el evento Realizado (`trg_bd_asistentes`,
    BEFORE UPDATE OF estado, corre antes de `trg_reglas`). Nunca pisa una fecha puesta ni «no aplica»; sigue editable; queda como `cambio_datos` en la
    bitácora. Al aplicarla rellenó EV-5 (24 asistentes) y EV-6 (3) con 2026-11-30, a nombre de «Sistema» en la bitácora; por eso cuentan como entregadas
    fuera de plazo en el KPI «Retorno de la base de datos» (decisión del usuario). `eventos.js` (`refrescarBd`, `sincronizarBd`) relee la fecha tras registrar un asistente y
    la pone en el formulario abierto si quien edita no tocó esos campos (también tras la recarga automática, desde `cargar`). Probado en SQL en una transacción
    revertida (10 casos) y la interfaz con un arnés de navegador y un Supabase simulado (formulario abierto: la fecha llega al formulario, «Guardar» no la
    reenvía y «Cerrar» ya no pide la base de datos; fecha escrita a mano antes de registrar se respeta y se guarda; desde la lista sin formulario; relectura
    caída sin error; evento Aprobado y «no aplica» sin relectura; evento con fecha futura; segundo asistente sin relectura; recarga con el formulario abierto). Tras aplicarla: triggers creados, las tres funciones
    sin EXECUTE para `authenticated`/`anon` y sin advertencias nuevas del asesor de seguridad. **No probado con una sesión real**: registrar un asistente en un
    evento Realizado sin fecha desde el panel publicado.
  - **Teléfono de 10 dígitos exactos** (migración 0050, **aplicada el 2026-12-01**, versión `eventos_asistentes_telefono_10_digitos`; pedido del usuario 2026-12-01: primero «máximo 10, como un celular
    de Colombia» y luego «exigir 10 exactos»): sigue siendo opcional, pero si se escribe debe tener 10 dígitos (los fijos también desde 2021: 601 + el número). Se
    cuentan solo los dígitos (espacios y guiones se permiten; un «+57» delante suma 2 y no pasa; el antiguo mínimo de 7 desaparece). `eventos-asistentes.js`
    (`TEL_DIGITOS`, `telDigitos`) lo valida antes de guardar con «El teléfono debe tener 10 dígitos … Tiene N.» y el campo trae el ejemplo `p. ej. 3001234567`; en la BD
    es el CHECK `mercadeo_evento_asis_telefono_digitos_check`, **NOT VALID** a propósito: las dos filas que ya no la cumplían (EV-6 `30024337610`, 11 dígitos; EV-5
    `311464101`, 9; no se sabe qué dígito sobra o falta) no bloquean la migración ni se corrigen solas, pero editar a esas personas exige corregir el teléfono, y la
    tabla del modal las marca en rojo con ⚠ (`celdaTel`). Cuando no quede ninguna, `VALIDATE CONSTRAINT` (probado: pasa tras corregir las dos). Probado en SQL en una
    transacción revertida (10 dígitos, con espacios y guion, fijo 601…, vacío, sin teléfono; rechazados 11, 9, 7, +57 y texto; editar las dos filas viejas sin y con
    corrección; sin sesión) y la interfaz con un arnés de navegador y un Supabase simulado (11, 9, 7 y +57 no se envían y dejan el cursor en el teléfono; vacío, fijo
    y 10 con guiones se guardan; las filas viejas salen con ⚠, no se guardan sin corregir y al corregir se quita la marca).
  - **Municipio del asistente** (migración 0051, **aplicada el 2026-12-01**, versión `eventos_asistentes_municipio`; pedido del usuario 2026-12-01): columnas `municipio` + `departamento` (opcionales,
    van juntas: CHECK `mercadeo_evento_asis_geo_check`; 2–80 caracteres cada una). En el formulario es UN campo «Municipio» (`#asis-muni`) con el buscador `initAutocomplete`
    sobre la lista oficial `COLOMBIA_DEPTOS_MUNIS` (la misma del lugar del evento): busca en «municipio + departamento» (p. ej. «union nari»), muestra primero los que empiezan
    por lo escrito y deja «Municipio, Departamento» en el campo. Escrito a mano también vale si corresponde a UN solo municipio («cachipay», «la union - narino»); si el nombre
    se repite («La Unión» está en 4 departamentos) o no existe, no se guarda y lo dice (`resolverMunicipio`). Como en 0035, **la lista solo se exige en el navegador**: la BD no
    tiene tabla de municipios. Con la lista abierta, Escape solo la cierra (no el modal). La tabla tiene la columna «Municipio» (con el departamento debajo), el buscador de la
    lista y el CSV («Municipio», «Departamento») lo incluyen. La migración reescribe `mercadeo_evento_asistentes_reglas()` desde la definición vigente: limpia espacios de las dos
    columnas y las cuenta para «modificado por». Los asistentes ya registrados quedan sin municipio. Probado en SQL en una transacción revertida (alta y limpieza, vacíos → NULL,
    uno sin el otro, > 80, agregar/quitar en una fila vieja, mismos datos no cambian el sello, cédula repetida sigue, `anon` sin acceso) y la interfaz con un arnés de navegador y
    un Supabase simulado (sugerencias, elegir con mouse y con flechas + Enter sin enviar el formulario, escrito único, ambiguo, inexistente, vacío, editar sin tocarlo, cambiarlo y
    quitarlo, Escape, buscar por departamento, CSV, celular). Tras aplicar 0050 y 0051: restricciones y columnas creadas, la función conserva el tope de 2000 y la regla
    de cédula, sin advertencias nuevas del asesor de seguridad, y una prueba revertida contra producción (alta con municipio y teléfono de 10, rechazo de 9 dígitos y de
    municipio sin departamento). Siguen fuera de la regla del teléfono las filas 13 (EV-5) y 26 (EV-6). **No probado con una sesión real** desde el panel publicado.
  - **Bitácora**: tipo nuevo `asistente`, solo al ELIMINAR a alguien (nombre, sin cédula: la bitácora sobrevive a la fila); las altas no se registran una por una. Al borrar el evento entero
    (cascada) no se anota nada. `evTexto` de `eventos.js` lo dibuja.
  - **RLS**: el módulo `mercadeo` (y admin) lee, inserta, edita y borra; SST sin el módulo y `anon` no ven nada (el RPC es `SECURITY INVOKER`, pasa por la RLS).
  - **Sin firma ni escaneo**: no hay subida de la foto/escaneo de la planilla firmada (evidencia de que sí asistieron); si se quiere, es una tabla de adjuntos aparte como la 0041, no
    `mercadeo_evento_adjuntos`. Tampoco hay «imprimir la planilla en blanco con el encabezado del evento», ni expositor/tema propios (el tema es el nombre del evento).
  - Probado en SQL con la migración y las pruebas dentro de UNA transacción que termina en `RAISE EXCEPTION` (nada se guarda): alta y normalización, sellos no falsificables, cédula repetida
    (otro formato) y en otro evento, evento cancelado/cerrado, 6 CHECK, vacíos → NULL, update sin cambios y con cambios, update con `evento_id` ajeno, delete + bitácora, SST y `anon`, cascada
    por evento (también cerrado). La interfaz, con un arnés de navegador y un Supabase simulado (alta con teclado, duplicado, validaciones, editar/cancelar, buscar, eliminar, evento cerrado en
    solo lectura, contenido y BOM del CSV, falla de carga + Reintentar, cambio de estado con el modal abierto, doble envío, RPC de conteo roto, apilado con el modal del evento + Escape, móvil).
    Migración **aplicada el 2026-11-23** (versión `eventos_asistentes`, con el MCP; tabla vacía, RLS y 4 policies, 2 triggers, RPC de conteo y el tipo `asistente` en la bitácora; sin advertencias
    nuevas del asesor de seguridad). **No probado contra el servidor real**: el modal con la sesión de un usuario real (el frontend se publica después de la migración; sin ella el botón
    abriría el modal pero la carga avisaría del error).
- **Fotografías de soporte al cerrar** (migración 0047, dic-2026; `js/panel/eventos-fotos.js` + modal `#cierre-overlay` de `eventos.html`): «🔒 Cerrar evento» ya no cierra de una
  (ni pide `confirm()`): valida el formulario y la base de datos de asistentes (si falta, `pedirBaseDatos` lleva al paso 7, resalta en rojo el recuadro «Base de datos de asistentes»
  y deja el cursor en la fecha, o en «No aplica» si la fecha está deshabilitada) y abre el diálogo «Cerrar evento», con la galería de fotos, «📷 Agregar fotografías» (varias a la vez; en el
  celular ofrece la cámara) y el botón que cierra. Cerrar sin fotos se permite, con aviso; el botón se deshabilita mientras suben. La misma galería sale en el paso 7 («📷 Fotografías del
  evento», visible en Realizada y Cerrada). Las fotos salen en el **PDF** del evento, sección «Registro fotográfico del evento»: dos por fila, tres filas por hoja, ajustadas sin deformar,
  con quién la subió y cuándo (también desde el Tablero, que usa el mismo `EVENTO_PDF.ver`).
  - **Tabla** `mercadeo_evento_fotos`, APARTE de `mercadeo_evento_adjuntos` (esa la lee el puente `listar` y la ve el solicitante). Las fotos solo salen del panel dentro del PDF del evento: la
    acción `pdf` del puente las entrega con URL firmada de 10 min para que Pedidos arme el mismo PDF (decisión del 2026-12-01). Bucket `mercadeo-adjuntos`, ruta
    `evento_<id>/fotos/<ts>-<n>-<nombre>.jpg`. Trigger `mercadeo_evento_fotos_reglas`: solo se sube o borra con el evento **Realizada** (al cerrar quedan fijas; si vuelve a En preparación se
    conservan pero no se tocan), la ruta debe estar en `evento_<id>/fotos/` y sin `..`, tope de **30 por evento**, sella `subido_por*`/`creado_en`. CHECK: solo `image/jpeg|png|webp`, ≤ 10 MB.
    Sin UPDATE (es evidencia). RLS: ve el módulo `mercadeo`; sube y borra `user_can_manage_mercadeo()` (el Lector solo las ve y las abre). Bitácora: tipo nuevo `foto`, solo al ELIMINAR
    (`accion`, `nombre`, `subida_por`); el puente filtra la bitácora por tipo, así que no le llega. Al borrar el evento, `eliminarEvento` borra también los objetos del Storage de sus fotos.
  - **Reducción en el navegador**: antes de subir, cada foto pasa por `EVENTO_PDF.reducirImagen` (en `eventos-pdf.js`, compartida con el PDF): JPEG de máximo 1600 px, calidad 0,82, fondo
    blanco, con la orientación EXIF ya aplicada (`<img>` la respeta). Una foto de celular de 4–8 MB queda en unos cientos de KB. Se aceptan originales de hasta 40 MB. El HEIC del iPhone no lo lee
    Chrome/Windows: se rechaza con «usa JPG o PNG» (desde el iPhone, Safari ya entrega JPEG). Si la fila no se guarda, el archivo subido se borra. Para el PDF se vuelven a reducir a 1100 px
    (calidad 0,72): 30 fotos ≈ 7 hojas y unos cientos de KB. Si la consulta de fotos falla, la galería avisa con «Reintentar», el cierre pide confirmar y el PDF sale igual diciéndolo.
  - Probado en SQL con la migración y las pruebas en una transacción que termina en `RAISE EXCEPTION` (sello no falsificable, ruta ajena / con `..` / fuera de `fotos/`, PDF y > 10 MB por CHECK,
    evento En preparación, UPDATE bloqueado, tope 30, Evelyn lee pero no escribe (RLS 42501), SST y `anon` sin acceso, Diana borra y queda la bitácora, cerrada congela alta y borrado, cascada por
    evento abierto y cerrado). La interfaz con un arnés de navegador y un Supabase simulado (abrir el cierre sin y con base de datos, subir JPEG 4000×3000 → 1600×1200, PNG vertical, texto y
    HEIC rechazados, botón deshabilitado durante la subida, eliminar, PDF con 3 y con 30 fotos revisado página por página, cerrar con fotos sin confirm extra, cerrar sin fotos cancelando y
    aceptando, consulta de fotos caída, insert fallido con limpieza del archivo, tope de 30, Lector, móvil). Migración **aplicada el 2026-12-01** (versión `eventos_fotos`, con el MCP:
    tabla vacía, RLS y 3 policies, 2 triggers, tipo `foto` en la bitácora; sin advertencias nuevas del asesor de seguridad). **No probado contra el servidor real**: subir fotos con una
    sesión real hacia Storage, ni el PDF con fotos reales (el frontend se publica después de la migración).
- **PDF de la solicitud** (`js/panel/eventos-pdf.js`: `EVENTO_PDF.solicitud` arma el documento y `EVENTO_PDF.ver` lo abre; ese archivo también guarda la ÚNICA copia de los
  catálogos `CAT` y `ESTADO_T`, que `eventos.js` usa): botón «📄 PDF» en cada fila de la lista de Eventos y «📄 Ver PDF» en el pie del modal, y en el **Tablero** el chip
  «📄 PDF» de cada tarjeta de tarea de evento y el botón «📄 Ver PDF del evento» en su detalle (`mercadeo.html` también carga jsPDF y `eventos-pdf.js`). Abre en una
  pestaña nueva (si el navegador la bloquea, se descarga) un PDF carta con TODAS las especificaciones guardadas del evento: estado y aprobaciones, las secciones 1–5 del
  formato MC-ISO-FO01, archivos adjuntos, el checklist de actividades con su avance y el detalle de cada una (ver «Detalle de las actividades») y, en Realizada/Cerrada, el registro fotográfico (migración 0047). Refleja lo guardado, no lo que se esté editando en el
  formulario. jsPDF 2.5.2 + autotable 3.8.4 (CDN, como SST); solo caracteres Latin-1: `L()` limpia emojis y comillas tipográficas de lo que escriben las personas.
  - **Vista previa de los adjuntos** (dic-2026, sin migración; bloque `PDFJS` … `prepararAdjuntos` de `eventos-pdf.js`): bajo la lista de «Archivos adjuntos» (`mercadeo_evento_adjuntos`; no la
    evidencia de cada actividad ni las fotos, que tienen su sección) sale un facsímil de cada archivo, tres por fila, con su nombre y «tipo - páginas - tamaño»: la imagen reducida, o la
    PRIMERA página de los PDF, dibujada con **pdf.js 3.11.174** (cdn.jsdelivr.net, cargado solo si hay un PDF adjunto). Se carga con scripts normales y el worker como script (pdf.js usa
    ese «worker falso» en la página y no crea un Web Worker: así funciona con la CSP de Pedidos); `isEvalSupported: false` cierra CVE-2024-4367 (un PDF malicioso no ejecuta código en el
    panel); `intent: 'print'` porque el PDF se abre en una pestaña nueva y la del panel queda en segundo plano, donde el navegador pausa requestAnimationFrame y el modo normal se colgaba
    hasta el plazo. Excel, Word y demás salen como ficha con el tipo («Sin vista previa para este tipo de archivo»); también hay ficha con el motivo si el PDF tiene contraseña, está dañado,
    pesa más de 20 MB, tarda más de 25 s o ya no está en Storage. Nada se guarda: se arma cada vez. En Pedidos, la acción `pdf` del puente entrega cada adjunto con `tipo_mime` y URL firmada
    de 10 min (sin la ruta interna); **los usuarios de Pedidos ven la primera página de cada adjunto del evento, también los que subió Mercadeo**. Probado con un arnés de navegador (PDF con
    fuentes estándar, PDF real de 5 páginas, PNG, XLSX, con contraseña, dañado, > 20 MB, faltante, sin tipo MIME) en pqrs y en la copia de Pedidos con su CSP real, con la pestaña en segundo
    plano. No probado con archivos reales de Storage ni con la función desplegada.
  - **Evidencia de las actividades** (dic-2026, pedido con EV-9, cuyos 4 archivos están en actividades del checklist y no en «Archivos adjuntos»): debajo de la tabla del
    checklist, la misma vista previa de los archivos de `mercadeo_evento_checklist_adjuntos` (0041), agrupada por actividad en el orden del checklist («Actividad: … (N archivos)»).
    Usa `cuadricula()` de `solicitud`, compartida con los adjuntos; la sección solo se dibuja si llega `ctx.vistasActividades`. **También en el PDF de Pedidos** (decisión del usuario,
    2026-12-01): la acción `pdf` del puente (v9) pone los archivos de cada actividad DENTRO de su fila del checklist (`archivos: [{nombre_original, tamano_bytes, tipo_mime, url}]`, URL
    firmada de 10 min, sin la ruta interna; `archivos_error` en cada fila si la consulta o la firma fallan). Así la función `solicitud-evento` de Pedidos, que reenvía `checklist` tal cual,
    no se tocó ni se redesplegó. Si la consulta falla, la sección lo dice. Probado: el puente en Node con un Supabase simulado (archivos por actividad, sin rutas ni notas, solo del evento,
    consulta y firma caídas, solicitud ajena → 404) y los dos PDF con un arnés que reproduce EV-9 (el de Pedidos con su CSP real).
  - **Detalle de las actividades** (pedido del usuario 2026-12-03, sin migración): en la tabla del checklist, la celda «Actividad» lleva debajo del texto las **notas** de la actividad
    («Notas: …», el texto libre del paso 6) y los **nombres de sus archivos** de evidencia («Archivo: …» / «Archivos (N): …»; la vista previa sigue en «Evidencia de las actividades»).
    `solicitud` los saca de cada fila (`notas`, `archivos`); en pqrs `ver` le pone `archivos` a una COPIA de cada fila (los de `mercadeo_evento_checklist_adjuntos`, el mismo campo que el
    puente da a Pedidos; si esa consulta falla, sin nombres). **También en el PDF de Pedidos, con las notas** (decisión del usuario, 2026-12-03; antes las notas eran solo de Mercadeo): la
    acción `pdf` del puente (v12) agrega `notas` a cada fila del checklist y la función `solicitud-evento` de Pedidos la reenvía tal cual (no se tocó). La pantalla de Pedidos sigue mostrando
    solo el avance y los archivos; las notas salen solo en el PDF. **Lo que Mercadeo escriba en las notas lo lee el solicitante.** `solicitud` se copió igual a Pedidos (`js/eventos-pdf.js`,
    `?v=20261203a`). Probado con un arnés de navegador leyendo el PDF con pdf.js (notas con emoji y comillas, vacías y nulas, actividad con 1 y 2 archivos, sin archivos, consulta de archivos
    caída) y el puente en Node con un Supabase simulado (notas en cada fila, el resto igual). No probado con datos reales.
  - **El mismo PDF en panel-pedidos** (dic-2026, sin migración): Solicitudes de Eventos (`solicitudes-eventos.html`) muestra este PDF al solicitante, a nombre de quién se hizo y a los aprobadores
    de una solicitud que ya llegó aquí (cualquier estado). Pedidos tiene una COPIA (`js/eventos-pdf.js` de ese repo) con los ayudantes de texto, `reducirImagen`, `solicitud`, `avisoPestana` y
    `nombreArchivo` copiados tal cual (comprobado: mismos bytes); solo cambia cómo llegan los datos. **Si cambias el PDF aquí, copia el cambio allá.** Los datos los da la acción `pdf` de
    `solicitud-evento-pedidos` (solo con el secreto del puente; la llama la función `solicitud-evento` de Pedidos, que comprueba el permiso): busca el evento por `id` **y** `origen_ref`, devuelve
    la fila con la lista blanca `COLS_PDF` (**si `solicitud` usa otra columna de `mercadeo_eventos`, agrégala ahí**; si no, en Pedidos sale vacía), el checklist con sus `notas` (v12), solo `{id, nombre}` de los
    responsables (mismo criterio que `list_equipo_mercadeo()`), los adjuntos y las fotos con URL firmada de lectura de 10 min, la evidencia de cada actividad dentro del checklist (v9) y el
    número de asistentes dentro de `evento` (v10) y la lista completa de asistentes en `asistentes` (v11, ver «Lista de asistentes en el PDF y en panel-pedidos»).
    Desplegar `solicitud-evento-pedidos` ANTES que `solicitud-evento` de Pedidos (si no, Pedidos responde «Mercadeo todavía no tiene habilitado el PDF del evento»).
  - **Asistentes registrados** (dic-2026, sin migración): en «Estado y aprobaciones», la fila «Asistentes registrados: N personas registradas en la planilla de asistencia» cuando el
    Registro de asistentes (0042) tiene al menos una persona, en cualquier estado del evento (la lista completa va en su propia sección, punto siguiente). No es una columna:
    `ver` (pqrs) la saca del largo de la lista y la agrega a una COPIA de la fila como `asistentes_registrados`; para Pedidos, la acción `pdf` del puente (v10)
    la pone DENTRO de `evento` (la función `solicitud-evento` de Pedidos reenvía `evento` tal cual). `null` = no se pudo contar (la fila dice «No se pudo consultar» y el
    PDF sale igual); 0 o sin el campo (puente anterior) = sin fila. Probado: el puente en Node con un Supabase simulado (cuenta solo los del evento, sin datos personales, 0, consulta caída) y
    el PDF con un arnés de navegador (1, 3, 0, 1.500, consulta caída, evento Aprobada, sin el campo, la fila del llamador no se modifica). No probado contra el servidor real.
  - **Lista de asistentes en el PDF y en panel-pedidos** (decisión del usuario, 2026-12-01; sin migración): el Registro de asistentes deja de ser solo de Mercadeo. **Todos los datos** de la
    planilla (nombre, cédula, cultivo, municipio y departamento, vereda, hectáreas, teléfono, correo y orgánicos; sin ids, sellos de quién registró ni `cedula_clave`) los ven, además del módulo
    `mercadeo`, **las mismas personas que el PDF en Pedidos** (solicitante, a nombre de quién y aprobadores; la función `solicitud-evento` de Pedidos lo comprueba), **en el detalle de la solicitud,
    en su descarga a Excel y en el PDF del evento** (también el que se genera aquí). Solo para eventos que llegaron desde Pedidos (filtro `id` + `origen_ref`).
    - **PDF** (`solicitud`, copiado tal cual a Pedidos): sección «Registro de asistentes (N personas)» antes del registro fotográfico, tabla de 10 columnas en letra 6,8 que se repite en cada hoja
      (No., nombre, cédula, cultivo, municipio con el departamento debajo, vereda, ha, teléfono, correo, orgánicos). `ctx.asistentes` / `ctx.asistentesError`: sin lista no hay sección; si la consulta
      falla, la sección lo dice y el PDF sale igual. 1.200 asistentes ≈ 38 hojas. `ver` (pqrs) los lee con `fetchAll` (`COLS_ASISTENTES`, de a 1000).
    - **Puente** `solicitud-evento-pedidos` v11, acción `pdf`: `asistentes` (lista blanca `COLS_ASISTENTES`, de a 1000 con `range` porque un evento admite 2000) y `asistentes_error`; el número
      sigue en `evento.asistentes_registrados`. No hay acción nueva: el detalle de Pedidos ya pedía `pdf` al abrirse (para «Archivos del evento en Mercadeo») y usa esa misma respuesta.
    - **Pedidos** (`solicitud-evento` reenvía `asistentes`/`asistentes_error`; `solicitudes-eventos.js`: `evPintarAsistentesMercadeo`, `evDescargarAsistentesCsv`): sección «Asistentes registrados»
      en el detalle, tabla con scroll y encabezado fijo, aviso de uso de datos personales y «⬇ Descargar para Excel» (CSV con `;` y BOM, mismas columnas que la descarga de aquí). Solo lectura.
    - El aviso del modal de asistentes de aquí dice ahora quién más ve esos datos.
    - Desplegar en este orden: `solicitud-evento-pedidos` (pqrs) → `solicitud-evento` (Pedidos) → los dos frontends. Con el puente anterior Pedidos no recibe la lista y muestra «todavía no ha registrado».
      **Desplegado el 2026-12-01**: puente v11 y `solicitud-evento` v12 de Pedidos (ambas responden 401 sin credenciales; la de Pedidos arranca y contesta «No autenticado» con la clave pública).
    - Probado: el puente en Node con un Supabase simulado (lista blanca, solo el evento, 0, consulta caída, 1.001 y 2.000 asistentes paginados); el PDF de pqrs con un arnés de navegador leído con pdf.js
      (4 asistentes con tildes, emoji, comillas, fórmula y ha 0; 1.200; consulta caída; sin asistentes) y la pantalla de Pedidos con su CSP real y una función simulada (tabla, HTML escapado, CSV con BOM y
      fórmula neutralizada, PDF con la tabla, lista con error, `pdf` caído + Reintentar, lista vacía, función anterior sin el campo). **No probado contra el servidor real.**
- **Columna «Por aprobar» del Tablero** (`mercadeo.js`, sin migración): las solicitudes con estado `radicada` / `en_revision` se ven en el Tablero desde que llegan, en una
  columna de SOLO LECTURA a la izquierda de «Recibido» (borde punteado, chip «⏳ Pendiente de aprobación»). NO son tareas: no se arrastran (las listas con `data-estado` son
  las únicas que reciben), no tienen responsable ni color, y no cuentan en Indicadores / CRM > Indicadores ni en «Tareas abiertas»; solo suman a la tarjeta-resumen «Eventos por
  aprobar» (con cuántas pasan de 48 h hábiles). El clic es un enlace a `eventos.html?evento=<id>`, donde se revisa/aprueba/rechaza (flujo sin cambios). Al aprobarse, el trigger crea
  la tarea real en «Recibido» y la provisional desaparece (Realtime sobre `mercadeo_eventos`). Los filtros que solo tiene una tarea (responsable, clase, asunto, urgentes) la ocultan;
  Empresa, Origen, Tipo=Evento y Buscar sí aplican. Si la consulta de eventos falla, el Tablero sigue con sus tareas y avisa. Probado con un arnés de navegador y una BD simulada.
- **Disposición del Tablero** (`panel.css` `.kb-*` + `mercadeo.js`, sin migración): `.kb-card, .kb-ev { flex-shrink: 0 }` — `.kb-list` es una columna flex con altura
  limitada y las tarjetas con varios responsables (`.um`) llevan `overflow:hidden`, lo que les quitaba el alto mínimo y el navegador las aplastaba hasta dejar solo la franja
  de color (no quitar esa regla). Las columnas son fluidas (`flex: 1 1 var(--kb-w)`, mínimo 250px / 220px en compacta, tope 420px), la página lleva `<body class="kb-page">`
  para que `#main` use todo el ancho (hasta 2200px; las demás páginas conservan 1400px) y cada columna mide casi toda la pantalla (`100dvh - 110px`) y hace scroll por dentro.
  **Vista compacta** (botón de la barra sobre el tablero, junto a «Nueva tarea», que antes estaba en los filtros): clase `kb-compacto` en `#kb-board` (no re-renderiza, así que
  no mueve el scroll); deja título (2 líneas), empresa, fecha y responsables, y conserva solo el sello de origen y los chips 🔥 Urgente y ⏱ de aviso (`.kb-origen` / `.urg` / `.warn`); el resto, incluido el 📄 PDF
  del evento, se ve al abrir la tarjeta. En dispositivos sin hover (táctil) se conservan los botones ◀ ▶. **Plegar «Por aprobar»**: el botón ◀ de su cabecera la deja en una tira
  de 46px (título vertical y contador; clic en cualquier parte de la tira la abre). Ambas preferencias se guardan en `localStorage` de ESE navegador (`mk_tablero_vista_compacta`,
  `mk_tablero_por_aprobar_plegada`). Probado con un arnés de navegador y una BD simulada a 1500px y en móvil.
- **Agrupación por responsable** (nov-2026, sin migración; `mercadeo.js`: `agruparPorResponsable` / `grupoHtml`, CSS `.kb-grupo*`): dentro de cada columna las tarjetas van en subgrupos,
  uno por responsable, cada uno con su cabecera (avatar, nombre y conteo; tinte del color de la persona si es una sola). Es la vista fija del Tablero (no hay interruptor de agrupación). Una tarea con
  VARIOS responsables va en UN solo grupo propio (el de ese conjunto, p. ej. «Ana Pérez, Luis Gómez»), no repetida en cada persona: así los conteos de la columna suman y mover/arrastrar
  sigue operando sobre una única tarjeta. Los grupos van en orden alfabético por nombre y «Sin responsable» al final; un responsable que ya no está en el equipo sale como «Usuario inactivo». Dentro
  de cada grupo se conserva la cola por regla de `comparar` (urgente, clase, fecha límite, antigüedad), así que **la prioridad ya no se lee de arriba abajo de toda la columna, solo dentro de cada
  persona**. La cabecera queda pegada (`position: sticky; top: -8px`, el padding de `.kb-list`; `-6px` en compacta) mientras se recorre el grupo. El destino de soltar sigue siendo la
  `.kb-list[data-estado]` (los grupos son hijos suyos), así que soltar sobre una cabecera o una tarjeta funciona. No afecta a «Por aprobar» (no son tareas, no tienen responsable) ni a la tabla de
  canceladas. Probado con un arnés de navegador y una BD simulada (1500px, compacta, filtro por responsable, mover con ◀ ▶, soltar, tareas con 0/1/varios responsables y ex-integrante, móvil).
  - **Contraer / desplegar por responsable, TODO CONTRAÍDO POR DEFECTO** (acción `grupo-plegar`): la cabecera de cada grupo es un `<button>` (`aria-expanded`, con ▾/▸) que muestra u oculta las tarjetas de ESA persona en ESA columna;
    al abrir el Tablero solo se ven las cabeceras con su conteo (vista de resumen) y cada persona abre lo que quiere ver. Lo que se recuerda es lo ABIERTO: una clave `<estado>|<ids de los responsables>` (`claveGrupo`)
    en `localStorage` de ese navegador (`mk_tablero_grupos_abiertos`, igual que las otras preferencias de vista; nada va a la BD ni lo comparte el equipo; la clave `mk_tablero_grupos_plegados` de la primera
    versión, que guardaba lo contrario, ya no se lee). Un grupo nuevo (alguien recibe su primera tarea en esa columna) nace contraído. Cambia solo ese grupo (clase `plegado`, sin `render()`), así que las columnas
    conservan su scroll; las tarjetas contraídas siguen en el DOM con `display:none` (no se enfocan con Tab) y cualquier `render()` (filtros, Realtime) respeta el estado. **Mover una tarjeta, o crear/guardar
    una tarea, despliega el grupo donde cae** (`abrirGrupo`, desde `moverA` y `guardarTarea`), para que quien actúa la vea llegar. Una tarea que otra persona del equipo mueva o cree en un grupo que tú tienes
    contraído solo suma al conteo. Un grupo contraído puede ocultar urgentes o vencidas, y una búsqueda o filtro tampoco abre los grupos (los hallazgos quedan tras una cabecera contraída): no hay aviso en la cabecera ni
    botón «desplegar todo» (con 15 grupos abrir cada uno es un clic; se recuerda). `grupo-plegar` está en la lista blanca `SEGURAS` de `solo-lectura.js` (es de consulta): el Lector también contrae y despliega.
    Probado con el arnés (todo contraído al cargar, abrir y persistir tras recargar, clave vieja ignorada, `render()` por filtro, scroll de otra columna, mover a grupo nuevo y a grupo contraído existente,
    crear una tarea, Enter con teclado, Lector con acceso de solo lectura, compacta).
- **Sello de origen y filtro «Origen»** (dic-2026, sin migración; `mercadeo.js`: `origenDe`, `tarjetaHtml`; CSS `.kb-origen`): cada tarjeta lleva primero un sello con color propio según de
  dónde viene: **🎪 Evento EV-n** (verde azulado), **🗓️ Parrilla** (morado; es el botón que abre la pieza, `parrilla-pieza`) y **📥 Pedidos** (ámbar); las creadas a mano no llevan sello.
  Un evento gana a una parrilla y ésta a Pedidos (`origenDe`). El sello se ve también en la vista compacta y conserva su color sobre el tinte del responsable (el fondo es el color del
  responsable y el borde izquierdo la clase de prioridad, por eso el origen va en el sello). La regla que aclara las etiquetas en tarjetas de un solo responsable (`.kb-card.u1 .kb-chip`) ya no
  toca los botones ni el sello: antes dejaba «🗓️ Parrilla» y «📄 PDF» en letra blanca sobre fondo casi blanco. El filtro «Origen» ofrece 🎪 Eventos, 🗓️ Parrillas, 📥 Solicitudes de Pedidos y
  Creadas a mano (antes «Desde Pedidos» / «Creadas aquí»); en la columna «Por aprobar», las solicitudes de evento salen con «Eventos» y, si llegaron de Pedidos, con «Solicitudes de Pedidos».
  Probado con el arnés y el Supabase simulado (una tarea de cada origen, con uno y con varios responsables, urgente, vista compacta, los cuatro filtros, Lector). No probado con una sesión real.
- **Impacto en ventas** (nov-2026, sin migración; `js/panel/eventos-impacto.js` + modal `#impacto-overlay` de `eventos.html`): botón «📈 Ventas» en cada fila (salvo
  rechazados/cancelados) y «📈 Impacto en ventas» en el pie del modal. Cruza el evento con las ventas de panel-pedidos para ver si lo vendido cambió después de él. Solo lectura, nada se guarda.
  Cadena: navegador → Edge Function `impacto-evento` (`verify_jwt=true`, exige módulo `mercadeo`; solo recibe `evento_id` y lee de la BD fecha, empresa, municipio,
  `lugar_distribuidor_nit` y `productos`) → `ventas-evento-resumen` del proyecto de PEDIDOS (`verify_jwt=false`, secreto `PQRS_BRIDGE_SECRET` allá = `PEDIDOS_BRIDGE_SECRET` aquí;
  `PEDIDOS_VENTAS_URL` opcional). **La función de Pedidos devuelve solo agregados** (sumas, conteos y fechas; sin nombres de clientes ni líneas). Su código vive en el repo de
  Pedidos (`supabase/functions/ventas-evento-resumen/`: `index.ts` + `calculo.js`, este último puro y probado aparte en un navegador con 62 casos). **Hay que desplegar PRIMERO
  `ventas-evento-resumen` en Pedidos y luego `impacto-evento` aquí**; sin la primera la pantalla muestra «Pedidos todavía no tiene habilitada la consulta de ventas».
  Desplegadas el 2026-11-11 (versión 1 de cada una, con el MCP de Supabase): ambas responden 401 sin credenciales y la de Pedidos arranca bien.
  - **Qué compara**: lo vendido en los N días desde el evento (el día del evento cuenta) contra los N días anteriores (N = 30/60/90 o lo transcurrido, mismo número de días en ambos lados),
    para cuatro alcances: **distribuidor** (por NIT sin dígito de verificación: Pedidos guarda al mismo cliente con y sin DV y con nombres distintos, p. ej. «TODO RIEGO LA VILLA» y
    «VARGAS AGUILERA INGRITH YOHANA» son el mismo NIT), **zona** (municipio sin tildes; «Bogotá D.C.» = «Bogota»), **productos del evento en la zona** (nombre sin presentación y sin
    guiones: «BA-BOR-ZINC X LITRO» = «BABORZINC») y, como CONTROL, **el resto de la empresa** (ni distribuidor ni zona) y esos mismos productos fuera de la zona. La «diferencia neta» =
    variación del alcance − variación de su control (en puntos porcentuales): descuenta temporada, clima y precios que afectan a todos.
  - **Qué cuenta**: líneas de `Pedidos` de la empresa del evento (`Nombre_Empresa` por la tabla `empresas` de Pedidos), sin `Estado_2 = 'Anulado'`; incluye las históricas. Es lo PEDIDO (`Valor_Total`),
    no lo facturado ni lo cobrado. Solo las 5 empresas del holding venden por Pedidos: Chía Abagó, Tecbihol y «Otros» responden «sin cruce».
  - **Evento futuro**: devuelve la LÍNEA BASE (últimos 30/60/90 días hasta hoy, con promedio semanal) para compararla después; no hace falta guardar una foto, la base se recalcula de Pedidos.
  - **Honestidad de la lectura**: la pantalla avisa que es correlación, marca «Confianza baja» (ventana < 28 días, < 5 pedidos antes, < 3 después, o un solo pedido que pesa ≥ 50 %) y nunca
    dice «alta». Si el evento sigue «aprobada» y no «realizada» avisa que hay que confirmar que se hizo. Gráfico semanal CSS (semana 0 = la del evento; la última barra puede ser parcial).
  - **Límites conocidos**: no separa el efecto del evento del de otras acciones (visitas del comercial, promociones, redes) ni de un pedido grande aislado; el NIT debe estar bien escrito en el evento
    (sin DV o con DV, pero sin errores); líneas de la zona sin NIT en Pedidos no se asignan al distribuidor (la pantalla dice cuántas); es una consulta en vivo (se repite cada vez que se abre).
  - Probado: el cálculo con 62 casos (NIT con/sin DV, anuladas, ventanas parciales, evento futuro, semana parcial, pedido mayor); la pantalla con un arnés de navegador y una Edge Function simulada
    (resultado, línea base, sin cruce, error con «Reintentar», pocos datos, móvil). Las cifras del caso real (EV-5, Villa de Leyva, 29-oct) se verificaron con SQL directo contra Pedidos con
    las mismas definiciones. **Probado de punta a punta el 2026-11-11** (navegador con sesión real → `impacto-evento` → `ventas-evento-resumen`, desde la consola con
    `_sb.functions.invoke('impacto-evento', { body: { evento_id: 5 } })`): devolvió `ok: true`, fase `posterior`, 14 días; distribuidor $1.620.242 (4 pedidos) → $8.033.016 (6 pedidos; el mayor
    pesa 66 %), resto de PARCELAR $70.029.581 → $34.577.014; coincide al peso con el SQL directo contra Pedidos (el «resto después» ya incluía pedidos que entraron tras la primera consulta). Lo que NO se
    probó en vivo: el botón y el modal contra el servidor real (el frontend no estaba publicado; se probaron con un arnés y una Edge Function simulada).
- **KPI del encabezado** (cliente, sin festivos): Por atender (y cuántas pasan de 48 h hábiles sin respuesta), eventos de los
  próximos 30 días, Oportunidad del mes (≥ 15 días) y Retorno de la base de datos (entregada en ≤ 3 días hábiles tras el evento,
  últimos 90 días; «no aplica» no cuenta). Cada evento realizado sin base de datos y con plazo vencido se marca en la lista.
- **Desde panel-pedidos** (mismo patrón que «Solicitudes desde panel-pedidos»): Edge Function `solicitud-evento-pedidos`
  (`verify_jwt=false`, secreto `PEDIDOS_BRIDGE_SECRET`; acciones `preparar`, `crear`, `firmar`, `listar`, `observar`, `retirar`, `pdf`),
  llamada SOLO por la función `solicitud-evento` de panel-pedidos tras la aprobación previa allá; `crear` es idempotente por
  `origen_ref` (índice único parcial que no cuenta rechazadas ni canceladas: el solicitante corrige y reenvía → evento NUEVO).
  Un evento de Pedidos solo se puede `retirar` mientras sea `radicada`/`en_revision` (pasa a `cancelada` con el motivo y el nombre del
  solicitante; `trg_notificar_retiro` avisa a la campanita); ya aprobado, los cambios se piden con `observar`. Campanita del equipo:
  `mercadeo_notificaciones.evento_id` + tipos `evento_recibido`, `evento_retirado`, `evento_observacion` (abren `eventos.html?evento=<id>`).
  Aviso al solicitante: tras cada cambio de estado / rechazo / respuesta la interfaz llama a `notificar-evento-solicitante`
  (`verify_jwt=true`, exige módulo `mercadeo`), que arma el aviso desde la BD y lo reenvía a `solicitud-evento-aviso` de pedidos
  (`PEDIDOS_EVENTO_AVISO_URL` opcional). Si falla, el cambio ya quedó guardado y solo se informa.
- **Lo que diligenció el solicitante de Pedidos solo lo corrige un admin** (migración 0048, aplicada el 2026-12-01): antes, en un evento de `panel_pedidos` solo
  eran fijos los datos de origen y `fecha_radicacion` (`trg_origen`); cualquiera que gestiona Mercadeo cambiaba el resto (pasó con EV-6, EV-7 y EV-9: fecha límite
  y presupuesto/desglose, sin observación del solicitante) y el PDF del solicitante lo mostraba como suyo. Ahora el trigger `trg_solicitante`
  (`mercadeo_eventos_datos_solicitante()`, BEFORE UPDATE; se llama así para dispararse DESPUÉS de `trg_reglas` y comparar valores ya normalizados) rechaza
  cualquier cambio a las columnas de los pasos 1 a 5 (Solicitante, Evento, Objetivos y público, Requerimientos, Presupuesto: la lista vive en la función y en
  `CAMPOS_SOLICITANTE` de `eventos.js`; **si se agrega una columna a esas secciones, agregarla en los dos**) con un mensaje que nombra los campos. Sin ERRCODE 42501
  a propósito: `errMsg()` lo cambiaría por «No tienes permiso…». Pasan: el **admin** (decisión del usuario: tras aprobar, el solicitante ya no edita en Pedidos y
  sin esa salida un error quedaría para siempre; queda en la bitácora `cambio_datos`), el puente y el SQL sin sesión, y los eventos `panel_mercadeo`. Mercadeo
  sigue gestionando estado, motivos, base de datos de asistentes, checklist, fotos, adjuntos, asistentes, comentarios y respuestas. Interfaz (`eventos.js`:
  `solicitanteFijo`, `bloquearSolicitante`): para quien no es admin los pasos 1 a 5 quedan deshabilitados (fondo gris, `#evento-overlay .ef:disabled`),
  `diferencias()` nunca los envía, `revisar()`/`renderPasos()` no los validan, y el recuadro «📥 Solicitud desde Pedidos» lo explica (al admin le dice que
  puede corregir). Las ediciones viejas de EV-6/7/9 NO se revirtieron (el desglose original de EV-9 no se puede recuperar: la bitácora solo anota que cambió).
  Probado en SQL en una transacción revertida (Diana y Laura bloqueadas por campo, mismos valores con otro formato pasan, estado y base de datos pasan,
  `fecha_radicacion` sigue fija en silencio, admin y sin sesión corrigen con bitácora, evento propio editable, evento cancelado con su mensaje de siempre) y
  otra vez contra producción tras aplicarla; la interfaz con un arnés de navegador y un Supabase simulado (Mercadeo: guardar sin cambios, campo forzado no viaja,
  Realizado y Aprobada envían solo el estado y siembran el checklist; Admin corrige; evento digitado aquí editable; cancelado; móvil). **No probado con las
  sesiones reales** de Laura/Diana ni del admin. Con el frontend viejo (antes de publicar) un no-admin que edite un dato del solicitante recibe el error.
- **Empresas adicionales** (migración 0032): además de las 5 del holding, un evento puede ser de `CHIA_ABAGO` («Chía Abagó»),
  `TECBIHOL` («Tecbihol») u `OTROS`. Con `OTROS` el nombre escrito va en `mercadeo_eventos.empresa_otra` (3–100 car.; el CHECK
  `mercadeo_eventos_empresa_otra_check` lo exige solo con `OTROS` y el trigger `mercadeo_eventos_reglas` lo normaliza). La función
  `mercadeo_empresa_nombre(empresa, otra)` da el nombre legible (`Otros: <nombre>`) y lo usan el brief y el título de la tarea.
  El Tablero las acepta: `mercadeo_tareas_empresas_check` admite los 8 códigos y la tarea de un evento lleva `empresas = {empresa}`
  (con `OTROS` el nombre escrito solo sale en el título y el brief, no en el chip). En el JS: `EMPRESAS_EXTRA` y `etiquetaEmpresa()`
  en `supabase-client.js`; Tablero, Indicadores y CRM las muestran como chips/filtros propios, pero «Todo el holding» sigue marcando solo
  las 5. Desde Pedidos la función `solicitud-evento` las ofrece (`empresas_extra`) a TODO el que puede enviar, sin depender de sus
  empresas asignadas, y `solicitud-evento-pedidos` exige `empresa_otra` con `OTROS`.
- Probado en SQL con transacciones revertidas (`DO` + `SET LOCAL ROLE authenticated` + `request.jwt.claims`): insert y rechazos,
  sellos no falsificables, creación/cancelación de la tarea, ciclo hasta `cerrada`, RLS (usuario `sst` sin acceso, borrar solo admin),
  puente (origen, avisos, retiro, reenvío con el mismo `origen_ref`). La interfaz se probó con un arnés de navegador y una BD simulada.

### Parrillas de contenido (migración 0052, aplicada el 2026-12-02)

`panel/parrillas.html` + `js/panel/parrillas.js` (página) + `js/panel/parrillas-lib.js` (catálogos, semanas, importar/exportar Excel y PDF),
mismo permiso `mercadeo` (enlace «Parrillas» en el menú de todas las páginas, entre Eventos e Indicadores, y tarjeta en Inicio). Reemplaza el
Excel «PARRILLA <MES> <EMPRESA>.xlsx» con el que Mercadeo planea las publicaciones de redes del mes (el de referencia fue «PARRILLA AGOSTO
PARCELAR.xlsx»: encabezado MARCA / SECCIÓN PERMANENTE / AUDIENCIA / PRODUCTOS CLAVE, filas «--- SEMANA n (10 al 16 de Agosto) — tema ---» y
columnas FECHA, CANAL / TIPO, PRODUCTO / TEMA, PILAR DE CONTENIDO, FORMATO, PÚBLICO OBJETIVO, OBJETIVO DE LA PIEZA, COPY / TEXTO… y ESTADO).
Es la Fase 1 que aprobó el usuario el 2026-12-02 con las recomendaciones propuestas; la Fase 2 (fichas, tarea al Tablero, calendario maestro e
indicadores) está más abajo, en «Parrillas · Fase 2».

- **Tablas**: `mercadeo_parrillas` (UNA por empresa y mes, `UNIQUE (empresa, mes)`, `mes` = día 1; empresas: las 5 + `CHIA_ABAGO`, `TECBIHOL` y `POLINIZANDO` (0055), sin `OTROS`;
  encabezado, `redes` por defecto de las piezas nuevas y `pilares` = lista de pilares del mes, hasta 30), `mercadeo_parrilla_semanas` (tema por `lunes`;
  sin fila = sin tema), `mercadeo_parrilla_piezas` (fecha dentro del mes, `hora` opcional, `canal` feed|reel|historia|en_vivo|otro, `redes`
  instagram|facebook|tiktok|linkedin|youtube|whatsapp, `tema`, `pilar` de la lista de la parrilla, `formato`, `publico`, `objetivo`, `texto` = el copy,
  `estado`, `responsable`, `link_publicacion`, `publicada_fecha`), `mercadeo_parrilla_adjuntos` (arte final; bucket `mercadeo-adjuntos`, ruta
  `parrilla_<id>/pieza_<id>/…`, 25 MB, 20 por pieza, sin UPDATE) y `mercadeo_parrilla_bitacora`.
- **Estados de la parrilla**: `borrador → en_revision → aprobada → cerrada`, con `en_revision → borrador`, `aprobada → en_revision` (quita la aprobación)
  y `cerrada → aprobada` (reabrir). Enviar a revisión exige ≥ 1 pieza no descartada. Quién aprobó / cerró lo sella la BD. **Aprueba cualquiera que gestiona
  Mercadeo** (el usuario no dijo quién; si debe ser solo Laura o gerencia, es una condición en `mercadeo_parrillas_reglas`). **Cerrada = congelada**: ni
  encabezado, ni semanas, ni piezas, ni archivos (los comentarios sí). Borra la parrilla un admin, o quien gestiona mientras sea borrador; la interfaz
  borra antes los objetos del Storage.
- **Estados de la pieza** (sin orden obligatorio): `idea`, `en_diseno`, `por_aprobar`, `lista`, `programada`, `publicada`, `descartada`. Desde «por aprobar»
  el copy es obligatorio (CHECK + trigger). `publicada` lleva `publicada_fecha` (por defecto hoy, nunca futura) y la BD sella quién/cuándo. «Atrasada» (solo en
  la interfaz) = fecha pasada sin publicar ni descartar. No se quita de la lista un pilar que use una pieza; el pilar de la pieza toma la escritura de la lista.
- **Bitácora** (triggers SECURITY DEFINER): `creacion`, `cambio_estado`, `cambio_datos` (encabezado), `semana`, `pieza_creada`, `pieza_estado`, `pieza_datos`
  (objetivo y copy solo como «cambió»), `pieza_eliminada` (con `pieza_id` NULL y el id en `detalle`), `adjunto_agregado` / `_eliminado`. El navegador solo inserta
  `comentario` (de la parrilla o de una pieza).
- **RLS** (regla 0043): ve el módulo `mercadeo`; escribe `user_can_manage_mercadeo()` (Evelyn, Lector, solo consulta); anon nada. Realtime sobre
  `mercadeo_parrillas` y `mercadeo_parrilla_piezas`. `solo-lectura.js` tiene la lista blanca de `parrillas.html` (al agregar un botón de consulta, sumarlo ahí).
- **Interfaz**: lista con «¿Qué empresas ya tienen su parrilla?» (mes actual y siguiente, con ➕ para crear la que falta; en verde con ✓ la empresa que ya tiene parrilla en cualquier estado, borrador incluido, con un punto del color de su estado, y en rojo punteado la que no; leyenda en la cabecera), filtros, avance de publicadas y
  «⧉ Duplicar» (nueva parrilla con el mismo encabezado y pilares; las piezas no se copian). La parrilla abierta (`?parrilla=<id>`) muestra encabezado, KPIs,
  y tres vistas: **Por semanas** (tabla como el Excel, franja oscura por semana con su tema), **Calendario** del mes y **Historial**. El modal de la pieza tiene
  vista previa del copy (`**negrita**`, `*cursiva*`), «📋 Copiar texto» (sin asteriscos, para pegar en Instagram/Facebook), aviso de > 2.200 caracteres,
  «➕ Nuevo pilar…» que lo agrega a la parrilla, archivos, comentarios e historial de la pieza, Duplicar y Eliminar.
- **Calendario de todas las parrillas** (pedido del usuario 2026-12-03, sin migración; pestaña «🗓️ Calendario» de la lista, entre «Parrillas» e «Indicadores»;
  `parrillas.js`: `initCalendarioGeneral`, `renderCalendarioGeneral`, `abrirPiezaDeCalendario`; CSS `.pr-calg-*`): las piezas de TODAS las empresas de un mes en una
  cuadrícula lunes–domingo (la vista «Calendario» de una parrilla muestra solo la suya). Cada pieza toma el color de su empresa (clase `sigla-*`: fondo y borde), lleva
  la empresa, la hora si la tiene y el tema; el punto es su estado y el borde rojo, atrasada. Mes con ◀ ▶ / «Este mes», filtros de empresa, canal y estado, y
  «Ver descartadas» (ocultas por defecto). Encabezado con piezas, empresas, publicadas y atrasadas del mes. El clic abre la pieza en su parrilla y «← Parrillas»
  regresa al calendario en el mismo mes. Solo consulta (`calg-mes` y `calg-pieza` están en la lista blanca de `solo-lectura.js`); no crea piezas. Usa `piezasTodas`
  (la consulta de la lista ahora trae también `tema` y `hora`). En el celular se ve como lista por día, sin los días vacíos.
  **Mes | Semana** (pedido del usuario 2026-12-03): la vista **Semana** (`renderSemanaCal`, CSS `.pr-calw-*`) muestra siete columnas de lunes a domingo con cada pieza
  completa (empresa, hora, tema sin recortar, canal · formato, redes, estado y «atrasada») y, arriba, el **tema de la semana** de cada parrilla
  (`mercadeo_parrilla_semanas`, que la lista ahora también carga en `semanasTodas`; si esa consulta falla, la semana lo dice y las piezas se ven igual). Una semana que
  cruza meses trae las piezas de las dos parrillas. ◀ ▶ mueven una semana y «Hoy» va a la actual; el campo Mes muestra el mes de la semana (el de su jueves) y al
  elegir otro mes va a su primera semana con esa misma regla. En la vista Mes, el número de cada día lleva a su semana (`calg-semana`). Al pasar de Mes a Semana se va
  a la semana de hoy (si es el mes actual) o a la primera del mes; de Semana a Mes, al mes de esa semana. `calg-modo` y `calg-semana` están en la lista blanca de solo lectura.
  **Mes y semana** (pedido del usuario 2026-12-03, «ver mes-semana en una sola visualización»; reemplazó a una primera versión «Mes por semanas», con el mes en filas
  de semana, que no le gustó; `renderMesSemanaCal`, CSS `.pr-calmw-*`): arriba el mes en cuadrícula compacta (la misma de la vista Mes, `htmlMesCal`) con la semana elegida
  resaltada; un clic en cualquier parte de un día elige su semana (`calg-semana-sel`) y baja al detalle. Debajo, en la misma pantalla, el detalle de esa semana (`htmlSemanaCal`,
  el mismo de la vista Semana: temas de cada parrilla y siete columnas con la pieza completa) con «‹ Anterior / Siguiente ›» (`calg-semana-mover`; al cruzar de mes, el mes de
  arriba la sigue). ◀ ▶ del mes, «Hoy» y el campo Mes ponen la semana de hoy o la primera del mes; pasar a la vista Semana conserva la semana elegida. En el celular solo se
  ve el detalle de la semana (la cuadrícula del mes se oculta). Los tres modos (Mes · Mes y semana · Semana; código `mes_semanas`) se recuerdan en `localStorage` de ese
  navegador (`mk_parrillas_calendario_modo`). Por defecto, Mes. `calg-semana-sel` y `calg-semana-mover` están en la lista blanca de solo lectura.
  **El calendario de cada parrilla** (pedido del usuario 2026-12-03; vista «📅 Calendario» de la parrilla abierta; `renderCalendario`, `htmlMesPc`, `cabSemanaPc`,
  `htmlSemanaPc`, `tarjetaPc`, CSS `.pr-calw-canal`, `.pr-calw-add`) tiene las mismas tres vistas (Mes · Mes y semana · Semana, botones en la cabecera del calendario), solo
  con el mes de la parrilla y las piezas de sus filtros. Como todas son de la misma empresa, el color es el del canal (como antes). Mes: la cuadrícula con la franja del
  tema de cada semana y el número del día lleva a la vista Semana. Semana y el detalle de «Mes y semana»: «Semana n · rango», ‹ Anterior / Siguiente › sin salir del mes
  (deshabilitados en la primera y la última), el tema de la semana con «✏️ Tema / Poner tema» y la pieza completa (canal, hora, tema, formato · pilar, redes,
  responsable, estado, atrasada); los días de otro mes salen en gris. Quien edita agrega una pieza con «＋» (Mes) o «＋ Pieza» (Semana) en el día. La vista elegida es
  la MISMA para los dos calendarios (`calModo`, misma clave de `localStorage`, que ahora se lee al cargar el módulo con `modoCalGuardado()`). `pc-modo`, `pc-semana`,
  `pc-semana-sel` y `pc-semana-mover` están en la lista blanca de solo lectura. Probado con el arnés y el Supabase simulado (tres vistas, ‹ ›, clic en un día, ＋ Pieza
  con su fecha, poner tema, filtro de canal, vista compartida con el calendario general, Lector, celular). **No probado con una sesión real.**
- **Importar desde Excel** (ExcelJS 4.4.0 de cdn.jsdelivr.net, cargado solo al importar/exportar): reconoce las columnas por su título (no por posición), el
  encabezado por las etiquetas «MARCA:», «SECCIÓN PERMANENTE:»…, las filas de semana y fechas como «Martes 11/08» o fechas de Excel. Deduce empresa (título /
  marca / nombre del archivo) y mes/año (el año en que coinciden los días de la semana escritos); el usuario los confirma. Canal y estado se mapean de texto
  («Feed (Video)» → Reel / video, «Listo» → Lista, «Programado» → Programada). Crea la parrilla en borrador y deja un comentario «📥 Importada desde…»; si algo
  falla a mitad, borra la parrilla. Si el mes ya pasó, ofrece marcar como Publicadas las piezas Listas/Programadas. No importa en una parrilla existente.
- **Exportar**: «⬇ Excel» con el mismo formato del archivo de Mercadeo (más Redes, Responsable y Link; se puede volver a importar) y «📄 PDF» carta horizontal
  (jsPDF; emojis y asteriscos se quitan del texto).
- Probado: la migración en SQL con 31 casos en una transacción revertida (sellos, estados, mes, pilares, copy, cerrada, Evelyn/SST/anon, cascadas, bitácora) y una
  prueba de humo revertida tras aplicarla; la interfaz con un arnés de navegador y un Supabase simulado (lista, cobertura, crear/duplicar/eliminar, semanas,
  calendario, pieza: validaciones, publicar, pilar nuevo, archivos, comentarios, copiar copy, estados de la parrilla, cerrada en solo lectura, Lector, fallas de
  carga y de Storage, importar el Excel real de agosto —15 piezas, 3 temas, 11 pilares— y exportar a Excel ida y vuelta y PDF, móvil). **No probado con una sesión
  real** ni la subida de archivos a Storage del servidor.

### Parrillas · listas con «Otro» (sin migración, 2026-12-02)

Pedido del usuario: los campos que en el Excel se repiten con pocas variantes son listas con opción «Otro». Catálogos en `parrillas-lib.js` (`CAT.FORMATOS`,
`CAT.PUBLICOS`, `CAT.PILARES_SUGERIDOS`), aprobados tal como se propusieron; para cambiarlos basta editar esas listas (en la BD se guarda el TEXTO de la opción o el
escrito en «Otro», no códigos).
- **Formato** (pieza): desplegable agrupado por canal — Feed: Imagen única, Carrusel, Infografía · Reel / video: Video reel · Historia: informativa, con encuesta, con
  cuestionario (quiz), con caja de preguntas, con botón de contacto, paso a paso · En vivo: Transmisión en vivo — más «Otro…» con campo de texto. Un valor guardado que no
  coincide exacto con una opción (p. ej. «Carrusel (3 slides)» de antes) se muestra como «Otro» con su texto: nada se reescribe solo.
- **Público objetivo** (pieza) y **Audiencia** (encabezado): casillas (varias) Agricultores, Agrónomos, Aplicadores, Exportadores, Almacenes y distribuidores,
  Comercializadores, Toda la comunidad + «Otro» con texto. Se guarda «Agricultores, Agrónomos[, otro]» en el orden de la lista; `publicoPartes` también entiende el
  texto del Excel («Agricultores y Agrónomos», «Agrónomos y Cultivadores» → Agricultores + Agrónomos), y comparar con `publicoNormal` evita reenviar un cambio que solo
  es de escritura. «Otro» marcado sin texto no se guarda.
- **Pilares sugeridos**: botones «＋» en el encabezado con los del Excel (Educativo / Fisiología, Producto, Interacción, Confianza, Comercial B2B, Comunidad,
  Práctico / Cuidado, Sostenibilidad / Calidad, Guía de aplicación, Solución integrada); se ocultan los que ya están.
- **Sección permanente por empresa** (pedido del usuario 2026-12-03; `CAT.SECCION_PERMANENTE` en `parrillas-lib.js`): al marcar la empresa en el formulario
  de nueva parrilla (también con el ➕ de la cobertura) su campo se llena con la de esa empresa: PARCELAR «Rompiendo mitos», Chía Abagó «Producto de la semana»,
  IASO «Agrotip de la semana», RESO «Diagnóstico Reso», GREEN «El beneficio Green de la semana», IAS «Fisiología de la semana»; Tecbihol y Polinizando no tienen
  (queda vacío). Lo escrito a mano en el campo de una empresa se recuerda (`secPorEmp`) aunque se desmarque y se vuelva a marcar. «Copiar el encabezado de la
  última» trae la sección de esa parrilla y, si estaba vacía, pone la de la empresa. Al Duplicar, `seccionPorEmpresa()` solo reemplaza el campo vacío o una de
  esas secciones al cambiar de empresa. Editar el encabezado e importar desde Excel no cambian.
- **Nueva parrilla para varias empresas y sin Marca** (pedido del usuario 2026-12-03, sin migración; `parrillas.js`: `pintarEmpresas`, `empresasCambiaron`,
  `pintarSecciones`, `guardarEncabezado`; CSS `.pr-emp-*`, `.pr-secciones`): en «➕ Nueva parrilla» la empresa son casillas (`#p-empresas`) y se pueden marcar
  varias: se crea UNA parrilla por empresa marcada, todas del mismo mes, en un solo `insert` (si una ya existe —la creó alguien más— no se crea ninguna y el
  formulario sigue abierto). Las que ya tienen parrilla en el mes elegido salen deshabilitadas con «ya tiene» y cambiar de mes desmarca las que pasen a tenerla.
  Con varias marcadas hay un campo de sección permanente por empresa; estrategia, audiencia, productos clave, redes y pilares se copian igual a todas (se ajustan
  después en cada una). El botón dice «Crear N parrillas»; con una sola se abre la parrilla como antes y con varias se queda en la lista con el aviso. «Copiar el
  encabezado de la última» solo aparece con UNA empresa marcada; sus productos clave solo entran en la parrilla de esa misma empresa (`copiarProductos` filtra).
  Duplicar sigue siendo de una empresa (lista). **Marca** ya no se diligencia: no está en Nueva ni en Duplicar (ni la copia «Copiar el encabezado»), y al editar
  solo aparece si la parrilla ya trae una (p. ej. importada del Excel), para corregirla o borrarla; el encabezado de la parrilla solo la muestra si existe. La
  columna `marca` sigue en la BD (vacía por defecto); el Excel y el PDF usan el nombre de la empresa cuando no hay marca, y el importador la sigue leyendo.
  Probado con el arnés y el Supabase simulado (3 empresas con sección editada, copiar encabezado + segunda empresa, una sola, sin empresa, cambio de mes, choque
  23505 sin crear ninguna, editar con y sin marca, duplicar, celular). **No probado con una sesión real.**
- **Pieza nueva con los datos de la parrilla** (pedido del usuario 2026-12-03, sin migración; `parrillas.js`: `porDefectoPieza`, `avisoPorDefecto`,
  `pintarContextoTema`; CSS `.pr-prellenado`, `.pr-tema-ctx`): una pieza NUEVA (no la duplicada ni una existente) sale con las **redes** de la parrilla (como antes),
  el **público objetivo** = la **audiencia** del encabezado (mismas casillas; el texto del Excel se entiende con `publicoPartes`) y, si la parrilla tiene **un solo
  pilar**, ese pilar. Un aviso azul arriba del formulario dice qué se tomó del encabezado y bajo el público hay una ayuda; todo se puede cambiar antes de guardar.
  Tema, formato, objetivo, copy, hora y responsable son propios de cada pieza y no se llenan. Bajo «Producto / tema» (en toda pieza) va el contexto: el **tema de la
  semana** de la fecha elegida (se actualiza al cambiar la fecha), la **sección permanente** y los **productos clave** (el texto del encabezado o, si no hay, las fichas);
  el campo sugiere (datalist) las fichas del mes, cada parte del texto de productos clave (separadas por `+ , ;`) y la sección permanente. Probado con el arnés y el
  Supabase simulado (valores tomados y guardados, cambio de fecha, pieza existente y duplicada sin aviso, parrilla con un pilar y sin audiencia). **No probado con una sesión real.**
- **Importar**: el formato del Excel se lleva a la opción por palabras clave (`formatoDe`; la vista previa muestra «Video reel ← «Video REEL Educativo…»»; lo que no
  se reconoce entra tal cual = «Otro») y público y audiencia se normalizan. Con el Excel de agosto, los 15 formatos caen en la lista. El detalle «(3 slides)» o
  «Educativo y Dinámico» ya no va en el formato.
- **Indicadores**: tarjetas nuevas «Por formato» y «Por público objetivo».
- Probado con el arnés y el Supabase simulado (valor viejo como «Otro» sin reenvío, elegir de la lista, «Otro» vacío en formato y en público, casillas + otro,
  audiencia y pilar sugerido en el encabezado, importar el Excel real, indicadores, Lector con los campos bloqueados). No probado con una sesión real.

### Parrillas · Fase 2 (migración 0053, aplicada el 2026-12-02)

Pedida por el usuario el mismo día. Cuatro piezas:

- **Fichas técnicas de producto** (la segunda hoja del Excel, «RESUMEN TÉCNICO DE PRODUCTOS»): `mercadeo_productos_ficha` es un catálogo POR EMPRESA
  (producto, tipo, registro ICA, composición, modo de acción / beneficios, dosis, activa); nombre único por empresa sin distinguir mayúsculas. Una ficha que usa
  alguna parrilla no se borra (FK RESTRICT → se desactiva) ni cambia de empresa. `mercadeo_parrilla_productos` = los **productos clave de una parrilla** con su
  «rol en la sección y efecto sinérgico» de ese mes (hasta 20; la ficha debe ser de la misma empresa y estar activa al agregarla; con la parrilla cerrada no se
  tocan; bitácora `producto`). Interfaz: botón «🧪 Fichas de productos» (lista) y «🧪 Fichas de <EMPRESA>…» (parrilla) abren el catálogo (`#fichas-overlay`:
  filtro, buscar, ver desactivadas, nueva / editar / desactivar / eliminar si no está en uso; el Lector solo «Ver»); la tarjeta «Productos clave del mes» de la
  parrilla agrega una ficha y pide su rol (`#rol-overlay`); el modal de la pieza muestra las fichas del mes en «📚 Fichas…» para escribir el copy. Al **duplicar**
  una parrilla (o «copiar el encabezado de la última») también se copian sus productos clave con su rol. **Importar** lee la hoja de fichas si existe (columnas
  por título) y usa la ficha guardada si ya existe o la crea; **exportar** a Excel agrega la hoja «PRODUCTOS <EMPRESA> - FICHA» y el PDF la sección de productos.
- **Tarea de diseño en el Tablero desde una pieza**: botón «🗂️ Crear tarea de diseño en el Tablero» en el modal de la pieza → RPC
  `mercadeo_parrilla_crear_tarea(pieza)` (**SECURITY INVOKER**: la RLS del Tablero decide quién; usa `mercadeo_parrilla_empresa_txt` porque
  `mercadeo_empresa_nombre` no la puede ejecutar `authenticated`). La tarea nace en «Recibido», tipo Redes, clase Mejora (Calendario aprobado si la parrilla está en
  el calendario maestro: la regla del Tablero lo calcula por `actividad_id`), con el responsable de la pieza (desde 0056; antes nacía **sin responsables** y la asignaba Laura), fecha límite = día antes de publicar y brief
  de `mercadeo_parrilla_brief()` (se arma al crear; no se reescribe si la pieza cambia). `mercadeo_tareas.parrilla_pieza_id` (solo lo fija la RPC con el GUC
  `mercadeo.creando_tarea_parrilla`; índice único parcial: una tarea abierta por pieza). **Sincronización** (nunca bloquea la pieza; WARNING si falla): pieza
  Publicada → tarea abierta a Entregada; Descartada o eliminada → tarea abierta Cancelada (al eliminar es un BEFORE DELETE porque el ON DELETE SET NULL corre antes que
  un AFTER). La fila de la pieza muestra «🗂️ #N» y el modal el estado, el responsable y «Abrir en el Tablero». En el **Tablero** (`mercadeo.js`) la tarjeta lleva el chip
  «🗓️ Parrilla» (`data-act="parrilla-pieza"`, en la lista blanca del Lector) que abre `parrillas.html?pieza=<id>`, y su detalle explica la sincronización.
- **Calendario maestro**: al aprobar la parrilla, `mercadeo_parrillas_reglas` crea (o reactiva) la actividad tipo `digital` «Parrilla de contenido · EMPRESA · Mes Año»
  con `en_calendario = true` y la guarda en `mercadeo_parrillas.actividad_id` (solo el trigger la fija). Volver a revisión → `en_calendario = false`; cerrar → actividad
  `cerrada`; reabrir → `en_ejecucion`; eliminar la parrilla → actividad `cancelada`. **Solo las 5 del holding** (el CRM no acepta Chía Abagó ni Tecbihol: esas parrillas
  no entran y sus tareas cuentan como fuera de calendario). El encabezado de la parrilla lo dice y enlaza a `crm.html#actividades` (`crm.js` ahora abre la pestaña del
  `#hash`). Bitácora `calendario` y `tarea_creada`. Decisión tomada por Claude con la recomendación aceptada: aprobar la parrilla = entrar al calendario maestro.
- **Indicadores de cumplimiento**: pestaña «📊 Indicadores de cumplimiento» de la lista (cliente, sin migración). Filtros empresa y rango de meses (por defecto los
  últimos 6). KPIs: piezas planeadas, cumplimiento (publicadas ÷ exigibles; exigible = no descartada con fecha pasada o ya publicada), publicadas a tiempo
  (`publicada_fecha` ≤ fecha), atraso promedio, atrasadas ahora y descartadas; barras por empresa, por mes, por canal, por pilar, por red y por responsable; y parrillas
  aprobadas antes de su mes y sin aprobar con el mes ya empezado. Definiciones en «¿Cómo se calculan?».
- Probado: la migración en SQL en una transacción revertida (fichas: repetida, OTROS, otra empresa, desactivada, borrar usada, cambiar empresa; calendario: crear al aprobar,
  forjar `actividad_id`, revisión, re-aprobar sin duplicar, cerrar, reabrir, Chía Abagó sin actividad, borrar → cancelada; tarea: campos, brief, segunda tarea, forjar
  `parrilla_pieza_id` al crear y editar, publicada → entregada, descartada y eliminada → cancelada, nueva tras cancelar, cerrada; Evelyn sin escribir) y una prueba de humo
  tras aplicarla; la interfaz con el arnés y el Supabase simulado (productos y rol, catálogo, aprobar → calendario, crear tarea con cambios sin guardar, publicar → entregada,
  indicadores, duplicar con productos, importar el Excel real con y sin fichas previas, exportar con la hoja de fichas ida y vuelta, PDF, chip del Tablero → pieza, Lector,
  móvil). **No probado con una sesión real.**

### Parrillas · Caption con texto enriquecido (migración 0054, aplicada el 2026-12-02)

Pedido del usuario: campo **Caption** en el formulario de la pieza, aparte del «Copy / texto y elementos interactivos», con texto enriquecido.
- **BD**: `mercadeo_parrilla_piezas.caption text NOT NULL DEFAULT ''` (CHECK ≤ 8.000 caracteres contando las marcas). La bitácora anota `caption` como cambio
  (sin el texto, igual que el copy) y `mercadeo_parrilla_brief()` agrega «Caption:» sin marcas al brief de la tarea del Tablero (se arma al crear la tarea).
- **Se guarda como TEXTO con marcas, nunca como HTML** (así no se guarda ni se pinta HTML ajeno): `**negrita**`, `*cursiva*`, `***ambas***`, la viñeta es el carácter
  «• » al inicio de la línea, y un asterisco o una barra invertida que la persona escribió van escapados (`\*`, `\\`). Las marcas se leen como interruptores dentro de
  cada línea (el orden no importa); una marca que no se cierra en su línea es literal. Toda la conversión vive en `parrillas-lib.js` (`captionTramos` / `captionTexto`,
  `captionHtml`, `captionPlano`, `captionCanon`, `captionDeDom`, `captionDeCelda`, `captionACelda`); el brief en SQL reproduce el quitado de marcas.
- **Editor** (`parrillas.js`, bloque «Caption: editor de texto enriquecido»; `#z-caption` es un `contenteditable`): barra con Negrita, Cursiva (también Ctrl+B / Ctrl+I),
  Viñeta (pone o quita «• » al inicio del párrafo), Quitar formato y una paleta de emojis; Ctrl+U se bloquea (el subrayado no se guarda). **Pegar** desde Word / Google Docs /
  una página conserva solo texto, negrita, cursiva y saltos de línea (el HTML pegado pasa por `DOMParser` + `captionDeDom` y se vuelve a pintar escapado; imágenes, scripts y
  enlaces se descartan). Contador de caracteres de texto con aviso pasados 2.200 (Instagram) y bloqueo al guardar pasados 8.000 con marcas. «📋 Copiar caption» lo copia sin
  marcas (está en la lista blanca de `solo-lectura.js`). Guardar sin tocarlo no lo reenvía (`igual` compara con `captionCanon`). Con la parrilla cerrada o para el Lector, el
  editor queda de solo lectura y sin barra.
- **Tabla, búsqueda, PDF y Excel**: la celda «Copy / texto · caption» muestra el caption debajo del copy (etiqueta «Caption»); el buscador lo incluye; el PDF lo pone en la
  columna «Copy / texto y caption». El **Excel** tiene la columna **CAPTION** junto al copy (I; Estado, Redes, Responsable y Link se corren a J–M) con negrita y cursiva
  REALES de Excel (texto enriquecido de la celda); al importar, la columna se reconoce por el título «CAPTION» y el formato de la celda vuelve a marcas. El Excel de
  agosto (sin esa columna) se importa igual que antes, con el caption vacío.
- Probado: la migración en SQL en una transacción revertida (guardar, vacío por defecto, > 8.000, bitácora, brief sin marcas, sin caption no sale en el brief, Lector no edita)
  y una prueba de humo revertida tras aplicarla; las conversiones en Node (50 casos: marcas pegadas, anidadas, sin cerrar, escapes, ida y vuelta, celdas de Excel); la interfaz con el
  arnés y el Supabase simulado (escribir con teclado y barra, viñeta que pone y quita, emojis, Ctrl+U, pegar HTML de Google Docs con `<img onerror>`/`<script>`/enlace y texto plano
  con asteriscos, guardar y reabrir sin reenvío, búsqueda, duplicar, 8.001 y 2.300 caracteres, Lector, exportar a Excel → importar como otra parrilla, PDF, Excel de agosto, celular).
  **No probado con una sesión real.**

### Parrillas · empresa Polinizando (migración 0055, aplicada el 2026-12-02)

Pedido del usuario: opción «Polinizando» en Empresa del formulario de nueva parrilla. Código `POLINIZANDO`, nombre «Polinizando». NO es del holding ni de Eventos:
- **BD**: la aceptan `mercadeo_parrillas_empresa_check`, `mercadeo_productos_ficha_empresa_check` (sus fichas de producto) y `mercadeo_tareas_empresas_check` (la tarea de
  diseño que nace de una pieza lleva `empresas = {POLINIZANDO}`; sin esto «Crear tarea de diseño» fallaría). `mercadeo_parrilla_empresa_txt` y `mercadeo_empresa_nombre` dan
  «Polinizando» (título y brief de la tarea). `mercadeo_eventos_empresa_check` NO cambia: no hay eventos de Polinizando. Como no es del holding, su parrilla aprobada no entra al
  calendario maestro del CRM (sus tareas cuentan como fuera de calendario), igual que Chía Abagó y Tecbihol.
- **JS**: `EMPRESAS_PARRILLAS` en `supabase-client.js` (aparte de `EMPRESAS_EXTRA`, que usa el formulario de Eventos); `etiquetaEmpresa()` la conoce. Parrillas la tiene en
  `CAT.EMPRESAS` (formulario, filtros, importar —reconoce «polinizando» en el título o el archivo—, fichas, indicadores); el Excel y el PDF usan `nombreEmp()` (nombre legible de
  las adicionales, antes salía la sigla). El Tablero (`mercadeo.js`) y sus Indicadores (`indicadores.js`) la suman a su lista de empresas (`EXTRA`): chip, filtro y casilla
  del formulario de la tarea. Chip `.sigla-POLINIZANDO` (ámbar). Se subió la versión de `supabase-client.js` y `panel.css` en todas las páginas.
- Para agregar otra empresa «solo de parrillas»: los tres CHECK de arriba, las dos funciones de nombre y `EMPRESAS_PARRILLAS`.
- Probado en SQL en una transacción revertida (Diana crea la parrilla, una ficha, el producto clave, una pieza y su tarea —empresas, título y brief con «Polinizando»—; aprobada
  sin actividad en el calendario; misma empresa y mes rechazada; `OTROS` sigue rechazada; Evelyn no crea; Eventos sin cambios; permisos de las funciones intactos) y la interfaz con el
  arnés y el Supabase simulado (formulario, filtro, crear parrilla, pieza y tarea, Excel con «Polinizando», Tablero: chip, filtro y casilla marcada). **No probado con una sesión real.**

### Parrillas · tarea del Tablero por responsable (migración 0056, aplicada el 2026-12-03)

Pedido del usuario: «en el tablero de tareas deberían reflejarse por responsable las piezas de las parrillas que le fueron asignadas». Opción elegida: **tarea real
automática** (cuenta en Indicadores y se mueve en el Tablero), aceptando la excepción a la regla 0045 («solo Laura asigna»).
- **BD**: trigger `trg_tarea_responsable` (AFTER INSERT OR UPDATE OF responsable en `mercadeo_parrilla_piezas`, función `mercadeo_parrilla_piezas_responsable`, SECURITY DEFINER) →
  `mercadeo_parrilla_sync_responsable(pieza, anterior)` (sin EXECUTE para `authenticated`/`anon`): si la pieza tiene tarea abierta (Recibido … En validación), en la tarea se quita
  al responsable anterior y se agrega el nuevo (quien Laura haya agregado en el Tablero se conserva; quitar el responsable de la pieza solo quita a esa persona); si no tiene, y la
  pieza tiene responsable, está en Idea / En diseño / Por aprobar y la parrilla no está cerrada, **nace la tarea de diseño** (los mismos datos del botón de 0053) asignada a esa
  persona. Lista / Programada (diseño hecho), Publicada y Descartada no crean tarea. **Nunca bloquea la pieza**: si la tarea falla, WARNING. Una sola dirección: cambiar los
  responsables en el Tablero no cambia la pieza. El botón «Crear tarea de diseño» (`mercadeo_parrilla_crear_tarea`) también la crea con el responsable de la pieza.
  `mercadeo_tareas_asignacion` (0045) deja pasar el cambio con el GUC `mercadeo.asignando_desde_parrilla` (el navegador no lo puede fijar); el cambio queda en la bitácora de la
  tarea como `asignacion` a nombre de quien editó la pieza. La sincronización de estado de 0053 no cambia (Publicada → Entregada; Descartada o eliminada → Cancelada).
- **Relleno al aplicarla**: la única pieza con responsable (RESO, enero 2027, «DIAGNÓSTICO RESO #1», de Laura) recibió la tarea **#137**.
- **Interfaz** (`parrillas.js`: `pintarTarea`, `refrescarTareas`, `EST_DISENO`): al guardar una pieza cuyo responsable cambió se releen sus tareas y el aviso dice «tarea #N creada en
  el Tablero a nombre de …» o «la tarea #N quedó a nombre de …»; si la tarea debía nacer y no aparece, aviso naranja «no se pudo crear su tarea: usa Crear tarea de diseño».
  Ayudas bajo «Responsable» y en la sección de la tarea. En el Tablero (`mercadeo.js`) el recuadro de la tarea de parrilla explica la sincronización; las tareas salen en el grupo
  de su responsable (agrupación existente, sin cambios).
- Probado en SQL en una transacción revertida (alta con responsable, cambio de persona conservando a quien agregó Laura, quitar responsable, Diana asignando directo en el Tablero
  → 42501 y el GUC no queda encendido, pieza Lista sin tarea y el botón con el responsable, botón sin responsable y luego poner uno, Publicada + cambio a la vez, Descartada, Admin,
  Evelyn bloqueada, sync sin permiso para `authenticated`, bitácora) y una prueba de humo revertida en producción tras aplicarla (sin advertencias nuevas del asesor de seguridad);
  la interfaz con el arnés y el Supabase simulado (crear con responsable, cambiar, pieza nueva, falla de la tarea, botón, pieza Lista, Tablero agrupado y detalle, Lector).
  **No probado con una sesión real.**

### Parrillas · la pieza avanza con su tarea del Tablero (migración 0057, aplicada el 2026-12-03)

Pedido del usuario tras preguntar si lo que se hace con la tarea en el Tablero se refleja en Parrillas (antes no: 0053 y 0056 solo van de la pieza a la tarea).
Correspondencia aprobada, **solo hacia adelante**: tarea Confirmada o En producción → pieza En diseño; En validación / aprobación → Por aprobar; Entregada / Publicada → Lista.
- **BD**: `trg_parrilla_avance` (AFTER UPDATE OF estado en `mercadeo_tareas`, solo con `parrilla_pieza_id`; función `mercadeo_tareas_parrilla_avance`, SECURITY DEFINER, sin EXECUTE
  para `authenticated`/`anon`). Nunca retrocede la pieza (si ya va más adelante, p. ej. Programada, o la tarea vuelve a una columna anterior, no cambia); **sin copy no pasa de En diseño**
  (desde Por aprobar el copy es obligatorio); no toca piezas Descartadas ni parrillas Cerradas; Recibido, Cancelada y Rechazada no mueven la pieza; nunca bloquea el movimiento de la
  tarea (WARNING). No hay bucle: la pieza solo mueve la tarea al pasar a Publicada / Descartada (0053), estados que esta regla nunca pone. El cambio queda en la bitácora de la parrilla
  como `pieza_estado` a nombre de quien movió la tarea, con `desde_tarea` (GUC `mercadeo.estado_desde_tarea`, que solo fija esta función; `mercadeo_parrilla_piezas_bitacora` reescrita
  desde su definición vigente). Sin relleno: al aplicarla la única tarea de parrilla (#137) estaba en Recibido.
- **Tablero** (`mercadeo.js`: `avisoPieza`, `PIEZA_META`): tras mover una tarea de parrilla (flechas, arrastre o el modal) relee la pieza y avisa «La pieza de la parrilla quedó «…»», o en
  naranja «sigue «En diseño»: le falta el copy para pasar a «…»». El recuadro del detalle de la tarea explica la correspondencia.
- **Parrillas** (`parrillas.js`): Realtime también sobre `mercadeo_tareas` (solo filas con `parrilla_pieza_id` y con una parrilla abierta), así el chip «🗂️ #N» y la sección de la tarea
  se actualizan solos; la bitácora dice «(al mover la tarea #N en el Tablero)» con enlace; la sección de la tarea explica la correspondencia. Si la ventana de la pieza está abierta cuando la
  pieza cambia de estado por la tarea, su selector de estado no se refresca (guardar otros campos no reenvía el estado).
- Probado en SQL en una transacción revertida (Confirmada → En diseño, En validación sin copy se queda, retroceso de la tarea sin efecto, con copy → Por aprobar → Lista, bitácora con
  `desde_tarea` y usuario, pieza Programada no cambia, pieza Publicada → tarea Entregada sin bucle, Laura como gestora, GUC apagado al final) y una prueba de humo revertida en producción tras
  aplicarla (#137 y parrilla cerrada; sin advertencias nuevas del asesor de seguridad); la interfaz con el arnés y el Supabase simulado (avance con las flechas del Tablero, avisos, bitácora
  con enlace, ayuda en la pieza). **No probado con una sesión real.**

## Encuestas > pestaña Indicadores

`panel/encuestas.html` + `js/panel/encuestas.js` tienen dos pestañas (Respuestas / Indicadores; `#indicadores` abre la segunda).
Sin migración ni escritura: solo lee `encuestas_satisfaccion` (con `fetchAll`, desde el 1-ene-2026: ver «Corte de fecha») y calcula en el cliente. Los filtros Empresa / Desde /
Hasta son compartidos por las dos pestañas y filtran por fecha LOCAL (`_f`). Definiciones: satisfecho = 4 o 5 (CSAT), insatisfecho = 1 o 2;
semáforo del promedio contra la meta 4,5 (ámbar desde 4,0), constantes `META` / `META_MEDIA` / `MIN_N` al inicio del JS. El comparativo
con el periodo anterior de igual duración solo existe si hay Desde y Hasta. Secciones: KPIs, tendencia mensual (12 meses, solo respeta
Empresa), distribución, calificación por pregunta, segmentos (empresa, canal, asesor, municipio; con menos de 5 respuestas se ve en
gris) y alertas (respuestas con algún 1 o 2). Asesor y municipio se agrupan sin mayúsculas ni tildes. Reutiliza las clases `.ind-*`
de los Indicadores de Mercadeo (más `.enc-*`) y el CSS de `.mk-tabs`.

### Edición de respuestas (solo admin, migración 0027)

Antes la tabla era inmutable. Ahora un ADMIN puede corregir desde la pestaña Respuestas (botón "✏️ Editar" + modal) empresa, nombre o razón
social del cliente (0060), municipio, asesor, canal (y su texto "Otro") y comentarios. Las 6 calificaciones y `creado_en` NO se editan: lo impide el trigger
`trg_encuestas_satisfaccion_edicion` con un RAISE, aunque la policy lo dejara pasar. La policy `encuestas_satisfaccion_update` es solo
`get_user_role_pqrs() = 'admin'`; el botón solo se dibuja con `AUTH.isAdmin()` (UX), la seguridad es la BD. El trigger sella
`modificado_por` / `modificado_por_nombre` / `modificado_en` (el navegador no los puede falsificar), normaliza espacios solo en lo que
cambió (el histórico trae espacios sobrantes y no deben contarse como cambios) y guarda el antes/después en
`encuestas_satisfaccion_historial` (SELECT solo admin; nadie escribe ahí salvo el trigger). Sin sesión (service_role: `ingest-formulario`,
importación, SQL de mantenimiento) el trigger no interviene. Si nada cambió no se sella ni se registra. El cliente solo envía los campos
modificados. Las respuestas editadas llevan el chip "✏️ Editada" (tooltip con quién y cuándo) en Respuestas y en las alertas de Indicadores;
los indicadores usan los valores corregidos. Dos admins editando a la vez: gana el último guardado (el historial conserva ambos cambios).

**Corregir una calificación** (excepción, solo por SQL): la interfaz y el trigger la siguen bloqueando. Sin sesión el trigger no interviene, así que la corrección
se hace con un UPDATE que también fija `modificado_por = NULL`, `modificado_por_nombre` (quién la pidió y por qué) y `modificado_en = now()`, más una fila en
`encuestas_satisfaccion_historial` con `cambios = {"<campo>": {"antes": x, "despues": y}}` (el modal solo entiende ese formato: el motivo va en el nombre). Así sale
el chip «✏️ Editada» y el historial. Hecho una vez, el 2026-12-11: respuesta **#53** (Chía Abagó, 9-dic-2026), «Atención asesor técnico» 1 → 5, pedido por
Operaciones porque el texto de las opciones de esa pregunta estaba mal en el Form (el cliente quiso poner 5). Desde 0060 el historial del modal nombra las
calificaciones con su etiqueta («Atención asesor técnico: 1 → 5»; antes salía el nombre de la columna).

### Nombre o razón social del cliente (migración 0060, aplicada el 2026-12-11; `ingest-formulario` v9)

Pedido del usuario: el Form de Chía Abagó tiene una pregunta nueva en la rama de la Encuesta, «Nombre Completo o Razón Social», y el panel no la mostraba.
- **BD**: `encuestas_satisfaccion.nombre_completo` (opcional, 1–200, CHECK `encuestas_satisfaccion_nombre_completo_check`). `encuestas_satisfaccion_edicion()`
  reescrita desde su definición vigente: el admin la corrige desde «Editar» (espacios colapsados, vacío = NULL, máximo 200) y queda en el historial. Las
  respuestas anteriores quedan en NULL.
- **Apps Script** (`ingest-template.gs`): `construirPayloadEncuesta` la busca con el mismo prefijo de la PQRS (`nombreCompletoPrefijo` = «Nombre Completo»);
  solo llegan las respuestas de la rama elegida, así que no se cruza con la de la PQRS. Un Form sin esa pregunta en la Encuesta manda null.
  `aviso-correo.gs` la pone primero en el correo de la encuesta. **Hay que pegar el cambio en el proyecto de Apps Script del Form** (no se despliega solo).
- **`ingest-formulario` v9**: la guarda (espacios colapsados, recortada a 200 para no perder la encuesta) y la pone en el correo de Resend de la encuesta.
- **Panel** (`encuestas.js`, `encuestas.html`): columna «Nombre o razón social» en Respuestas y en las alertas de Indicadores; campo en el modal Editar
  (primero, con el foco). Sin buscador ni segmento por cliente.
- Probado: SQL en una transacción revertida (alta, vacío y > 200 rechazados por el CHECK, admin la normaliza y la borra, > 200 al editar, calificación sigue
  bloqueada, historial, no-admin 0 filas, `authenticated` no ejecuta la función); la función en Node con Supabase y Resend simulados (19 casos, 5 nuevos); el
  Apps Script con los servicios de Google simulados (14 casos, 4 nuevos); la página con un arnés de navegador y un Supabase simulado (tabla escapada, editar,
  sin cambios, borrar, error del servidor, historial, alertas, Lector, celular). Tras aplicarla: columna, CHECK y trigger listos, la función desplegada es la
  del repo y responde 401 sin secreto, sin advertencias nuevas del asesor de seguridad. **No probado con una respuesta real del Form.**

Pruebas: no hay suite en el repo. Para verificar la UI se usó jsdom con un cliente Supabase
simulado en memoria; la RLS y los triggers se probaron en SQL dentro de transacciones que se revierten
(`DO` + `SET LOCAL ROLE authenticated` + `RAISE EXCEPTION` final).

Servidor local: usar `python -m http.server` (no `npx serve`: reescribe `/login.html` a `/login` y el
check `pathname.endsWith('login.html')` de `auth.js` entra en bucle de redirección).

Ver el plan completo en `~/.claude/plans/a-partir-de-un-adaptive-cosmos.md` (PQRS) y
`~/.claude/plans/c-users-melim-onedrive-desktop-procedim-unified-hinton.md` (Mercadeo).
