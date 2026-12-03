-- 0056 · Parrillas: la pieza con responsable tiene su tarea en el Tablero, asignada a esa persona.
--
-- Pedido del usuario (2026-12-03): «en el tablero de tareas deberían reflejarse por responsable las piezas de las parrillas
-- que le fueron asignadas». Opción elegida por el usuario: TAREA REAL automática (cuenta en Indicadores y se mueve en el
-- Tablero), aceptando la excepción a la regla 0045 («solo Laura asigna responsables»): quien pone el responsable de una pieza
-- en Parrillas asigna también su tarea de diseño.
--
-- 1. mercadeo_tareas_asignacion (0045): deja pasar el cambio de responsables que hace la sincronización de una pieza (GUC
--    mercadeo.asignando_desde_parrilla; solo lo fijan las funciones de esta migración, el navegador no puede).
-- 2. mercadeo_parrilla_sync_responsable(pieza, anterior):
--    · si la pieza tiene tarea abierta, en la tarea se quita a la persona anterior y se agrega la nueva (los demás responsables
--      que haya puesto Laura se conservan; sin responsable en la pieza, solo se quita al anterior);
--    · si no tiene tarea abierta, tiene responsable, está en Idea / En diseño / Por aprobar y la parrilla no está cerrada, nace la
--      tarea de diseño (los mismos datos que el botón «Crear tarea de diseño», 0053) asignada a esa persona.
--    Lista / Programada (el diseño ya está hecho), Publicada y Descartada no crean tarea.
-- 3. trg_tarea_responsable (AFTER INSERT OR UPDATE OF responsable en mercadeo_parrilla_piezas) la llama. Nunca bloquea la pieza:
--    si la tarea no se puede crear o actualizar, WARNING (la pieza se guarda igual y el modal muestra «Sin tarea»).
-- 4. mercadeo_parrilla_crear_tarea (el botón): la tarea nace con el responsable de la pieza.
-- 5. Relleno: las piezas que ya tienen responsable.
--
-- Una sola dirección: cambiar los responsables en el Tablero NO cambia el responsable de la pieza. La sincronización de estado
-- de 0053 no cambia (Publicada → tarea Entregada; Descartada o eliminada → Cancelada).

-- ── 1. Regla de asignación (0045) con la excepción de la sincronización de parrillas ──
CREATE OR REPLACE FUNCTION public.mercadeo_tareas_asignacion()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_nuevo  uuid[];
  v_viejo  uuid[];
  v_nombre text;
BEGIN
  -- Puente de Pedidos, SQL de mantenimiento y triggers sin sesión.
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  -- La tarea que el trigger de eventos crea al aprobar nace asignada por defecto (mercadeo_responsable_eventos).
  IF COALESCE(current_setting('mercadeo.creando_tarea_evento', true), '') = 'on' THEN RETURN NEW; END IF;
  -- El responsable de una pieza de parrilla se lleva a su tarea (migración 0056).
  IF COALESCE(current_setting('mercadeo.asignando_desde_parrilla', true), '') = 'on' THEN RETURN NEW; END IF;
  IF auth.uid() = public.mercadeo_asignador_id() THEN RETURN NEW; END IF;

  SELECT COALESCE(array_agg(DISTINCT x ORDER BY x), '{}'::uuid[]) INTO v_nuevo FROM unnest(COALESCE(NEW.responsables, '{}'::uuid[])) AS x;
  IF TG_OP = 'INSERT' THEN
    v_viejo := '{}'::uuid[];
  ELSE
    SELECT COALESCE(array_agg(DISTINCT x ORDER BY x), '{}'::uuid[]) INTO v_viejo FROM unnest(COALESCE(OLD.responsables, '{}'::uuid[])) AS x;
  END IF;

  IF v_nuevo IS DISTINCT FROM v_viejo THEN
    SELECT COALESCE(NULLIF(u.nombre, ''), u.email) INTO v_nombre FROM usuarios_pqrs u WHERE u.id = public.mercadeo_asignador_id();
    RAISE EXCEPTION 'Solo % puede asignar responsables a las tareas del Tablero', COALESCE(v_nombre, 'la persona encargada')
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$function$;

-- ── 2. Sincronización pieza → tarea ──
CREATE OR REPLACE FUNCTION public.mercadeo_parrilla_sync_responsable(p_pieza bigint, p_anterior uuid)
 RETURNS bigint
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  z mercadeo_parrilla_piezas%ROWTYPE;
  p mercadeo_parrillas%ROWTYPE;
  v_id bigint;
  v_resp uuid[];
  v_nuevo uuid[];
  v_canal text;
BEGIN
  SELECT * INTO z FROM mercadeo_parrilla_piezas WHERE id = p_pieza;
  IF NOT FOUND THEN RETURN NULL; END IF;

  -- Con tarea abierta: cambiar a la persona en la tarea.
  SELECT t.id, t.responsables INTO v_id, v_resp FROM mercadeo_tareas t
   WHERE t.parrilla_pieza_id = p_pieza AND t.estado IN ('solicitada', 'confirmada', 'en_produccion', 'en_validacion')
   ORDER BY t.id DESC LIMIT 1;
  IF v_id IS NOT NULL THEN
    v_nuevo := COALESCE(v_resp, '{}'::uuid[]);
    IF p_anterior IS NOT NULL AND p_anterior IS DISTINCT FROM z.responsable THEN v_nuevo := array_remove(v_nuevo, p_anterior); END IF;
    IF z.responsable IS NOT NULL AND NOT (z.responsable = ANY (v_nuevo)) THEN v_nuevo := v_nuevo || z.responsable; END IF;
    IF v_nuevo IS DISTINCT FROM v_resp THEN
      PERFORM set_config('mercadeo.asignando_desde_parrilla', 'on', true);
      UPDATE mercadeo_tareas SET responsables = v_nuevo WHERE id = v_id;
      PERFORM set_config('mercadeo.asignando_desde_parrilla', '', true);
    END IF;
    RETURN v_id;
  END IF;

  -- Sin tarea abierta: nace la tarea de diseño, solo si hay trabajo pendiente.
  IF z.responsable IS NULL OR z.estado NOT IN ('idea', 'en_diseno', 'por_aprobar') THEN RETURN NULL; END IF;
  SELECT * INTO p FROM mercadeo_parrillas WHERE id = z.parrilla_id;
  IF NOT FOUND OR p.estado = 'cerrada' THEN RETURN NULL; END IF;
  v_canal := CASE z.canal WHEN 'feed' THEN 'Feed' WHEN 'reel' THEN 'Reel' WHEN 'historia' THEN 'Historia' WHEN 'en_vivo' THEN 'En vivo' ELSE 'Pieza' END;
  PERFORM set_config('mercadeo.creando_tarea_parrilla', p_pieza::text, true);
  PERFORM set_config('mercadeo.asignando_desde_parrilla', 'on', true);
  INSERT INTO mercadeo_tareas (titulo, descripcion, tipo, prioridad, urgente, empresas, fecha_limite, actividad_id, parrilla_pieza_id, responsables)
  VALUES (left(v_canal || ' ' || to_char(z.fecha, 'DD/MM') || ' · ' || z.tema || ' · ' || mercadeo_parrilla_empresa_txt(p.empresa), 200),
          mercadeo_parrilla_brief(p_pieza), 'redes', 'mejora', false, ARRAY[p.empresa], z.fecha - 1, p.actividad_id, p_pieza, ARRAY[z.responsable])
  RETURNING id INTO v_id;
  PERFORM set_config('mercadeo.creando_tarea_parrilla', '', true);
  PERFORM set_config('mercadeo.asignando_desde_parrilla', '', true);
  RETURN v_id;
END;
$function$;
-- Solo la usan el trigger y el relleno: nadie la llama desde el navegador.
REVOKE ALL ON FUNCTION public.mercadeo_parrilla_sync_responsable(bigint, uuid) FROM PUBLIC, anon, authenticated;

-- ── 3. Trigger en las piezas ──
CREATE OR REPLACE FUNCTION public.mercadeo_parrilla_piezas_responsable()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.responsable IS NULL THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' AND NEW.responsable IS NOT DISTINCT FROM OLD.responsable THEN RETURN NULL; END IF;
  BEGIN
    PERFORM public.mercadeo_parrilla_sync_responsable(NEW.id, CASE WHEN TG_OP = 'UPDATE' THEN OLD.responsable END);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'No se pudo llevar el responsable de la pieza % a su tarea del Tablero: %', NEW.id, SQLERRM;
  END;
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public.mercadeo_parrilla_piezas_responsable() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_tarea_responsable ON public.mercadeo_parrilla_piezas;
CREATE TRIGGER trg_tarea_responsable AFTER INSERT OR UPDATE OF responsable ON public.mercadeo_parrilla_piezas
  FOR EACH ROW EXECUTE FUNCTION public.mercadeo_parrilla_piezas_responsable();

-- ── 4. El botón «Crear tarea de diseño» (0053): la tarea nace con el responsable de la pieza ──
CREATE OR REPLACE FUNCTION public.mercadeo_parrilla_crear_tarea(p_pieza bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  z mercadeo_parrilla_piezas%ROWTYPE;
  p mercadeo_parrillas%ROWTYPE;
  v_id bigint;
  v_canal text;
BEGIN
  IF NOT public.user_can_manage_mercadeo() THEN
    RAISE EXCEPTION 'No tienes permiso para crear tareas en el Tablero' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO z FROM mercadeo_parrilla_piezas WHERE id = p_pieza;
  IF NOT FOUND THEN RAISE EXCEPTION 'La pieza no existe'; END IF;
  SELECT * INTO p FROM mercadeo_parrillas WHERE id = z.parrilla_id;
  IF p.estado = 'cerrada' THEN RAISE EXCEPTION 'La parrilla está cerrada: reábrela para crear tareas'; END IF;
  IF z.estado IN ('publicada', 'descartada') THEN
    RAISE EXCEPTION 'La pieza ya está «%»: no necesita tarea de diseño', mercadeo_parrilla_estado_t(z.estado);
  END IF;
  SELECT id INTO v_id FROM mercadeo_tareas WHERE parrilla_pieza_id = p_pieza AND estado NOT IN ('cancelada', 'rechazada') LIMIT 1;
  IF v_id IS NOT NULL THEN RAISE EXCEPTION 'La pieza ya tiene la tarea #% en el Tablero', v_id; END IF;
  v_canal := CASE z.canal WHEN 'feed' THEN 'Feed' WHEN 'reel' THEN 'Reel' WHEN 'historia' THEN 'Historia' WHEN 'en_vivo' THEN 'En vivo' ELSE 'Pieza' END;
  PERFORM set_config('mercadeo.creando_tarea_parrilla', p_pieza::text, true);
  PERFORM set_config('mercadeo.asignando_desde_parrilla', 'on', true);
  INSERT INTO mercadeo_tareas (titulo, descripcion, tipo, prioridad, urgente, empresas, fecha_limite, actividad_id, parrilla_pieza_id, responsables)
  VALUES (left(v_canal || ' ' || to_char(z.fecha, 'DD/MM') || ' · ' || z.tema || ' · ' || mercadeo_parrilla_empresa_txt(p.empresa), 200),
          mercadeo_parrilla_brief(p_pieza), 'redes', 'mejora', false, ARRAY[p.empresa], z.fecha - 1, p.actividad_id, p_pieza,
          CASE WHEN z.responsable IS NULL THEN '{}'::uuid[] ELSE ARRAY[z.responsable] END)
  RETURNING id INTO v_id;
  PERFORM set_config('mercadeo.creando_tarea_parrilla', '', true);
  PERFORM set_config('mercadeo.asignando_desde_parrilla', '', true);
  RETURN v_id;
END;
$function$;

-- ── 5. Relleno: piezas que ya tienen responsable ──
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT id FROM mercadeo_parrilla_piezas WHERE responsable IS NOT NULL ORDER BY id LOOP
    PERFORM public.mercadeo_parrilla_sync_responsable(r.id, NULL);
  END LOOP;
END $$;
