-- 0057 · Parrillas: la pieza avanza sola cuando su tarea de diseño avanza en el Tablero.
--
-- Pedido del usuario (2026-12-03), tras preguntar si lo que se hace con la tarea en el Tablero se refleja en Parrillas (no se reflejaba:
-- 0053 y 0056 solo van de la pieza a la tarea). Aprobó esta correspondencia, SOLO HACIA ADELANTE:
--   tarea Confirmada o En producción → pieza En diseño (si estaba en Idea)
--   tarea En validación / aprobación → pieza Por aprobar
--   tarea Entregada / Publicada      → pieza Lista
-- · Nunca retrocede: si la pieza ya va más adelante (p. ej. Programada) o la tarea vuelve a una columna anterior, la pieza no cambia.
-- · Desde «Por aprobar» la pieza exige el copy (0052): sin copy avanza solo hasta «En diseño» (el Tablero lo avisa).
-- · No toca piezas Descartadas ni de parrillas Cerradas (congeladas). Recibido, Cancelada y Rechazada no mueven la pieza.
-- · Nunca bloquea el movimiento de la tarea: si la pieza no se puede cambiar, WARNING.
-- · No hay bucle: la pieza solo mueve la tarea al pasar a Publicada / Descartada (0053), estados que esta regla nunca pone; y la tarea
--   Entregada por una pieza Publicada no la devuelve a Lista (solo hacia adelante).
-- · La bitácora de la parrilla anota el cambio de estado de la pieza (a nombre de quien movió la tarea) con `desde_tarea` = número de la tarea.

-- ── 1. Tarea → pieza ──
CREATE OR REPLACE FUNCTION public.mercadeo_tareas_parrilla_avance()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  z       mercadeo_parrilla_piezas%ROWTYPE;
  v_par   text;
  v_meta  text;
  v_orden text[] := ARRAY['idea', 'en_diseno', 'por_aprobar', 'lista', 'programada', 'publicada'];
BEGIN
  IF NEW.parrilla_pieza_id IS NULL OR NEW.estado IS NOT DISTINCT FROM OLD.estado THEN RETURN NULL; END IF;
  v_meta := CASE NEW.estado WHEN 'confirmada' THEN 'en_diseno' WHEN 'en_produccion' THEN 'en_diseno'
                            WHEN 'en_validacion' THEN 'por_aprobar' WHEN 'entregada' THEN 'lista' END;
  IF v_meta IS NULL THEN RETURN NULL; END IF;
  BEGIN
    SELECT * INTO z FROM mercadeo_parrilla_piezas WHERE id = NEW.parrilla_pieza_id;
    IF NOT FOUND OR z.estado = 'descartada' THEN RETURN NULL; END IF;
    SELECT estado INTO v_par FROM mercadeo_parrillas WHERE id = z.parrilla_id;
    IF v_par = 'cerrada' THEN RETURN NULL; END IF;
    -- Sin copy la pieza no puede pasar de «En diseño».
    IF v_meta IN ('por_aprobar', 'lista') AND btrim(COALESCE(z.texto, '')) = '' THEN v_meta := 'en_diseno'; END IF;
    IF array_position(v_orden, v_meta) <= COALESCE(array_position(v_orden, z.estado), 99) THEN RETURN NULL; END IF;
    PERFORM set_config('mercadeo.estado_desde_tarea', NEW.id::text, true);
    UPDATE mercadeo_parrilla_piezas SET estado = v_meta WHERE id = z.id;
    PERFORM set_config('mercadeo.estado_desde_tarea', '', true);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'No se pudo avanzar la pieza % con la tarea %: %', NEW.parrilla_pieza_id, NEW.id, SQLERRM;
  END;
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public.mercadeo_tareas_parrilla_avance() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_parrilla_avance ON public.mercadeo_tareas;
CREATE TRIGGER trg_parrilla_avance AFTER UPDATE OF estado ON public.mercadeo_tareas
  FOR EACH ROW WHEN (NEW.parrilla_pieza_id IS NOT NULL) EXECUTE FUNCTION public.mercadeo_tareas_parrilla_avance();

-- ── 2. Bitácora de la pieza: el cambio de estado que viene de la tarea lleva su número ──
CREATE OR REPLACE FUNCTION public.mercadeo_parrilla_piezas_bitacora()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_c   jsonb := '{}'::jsonb;
  v_de  text;
  v_a   text;
  v_tarea text := NULLIF(current_setting('mercadeo.estado_desde_tarea', true), '');
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM mercadeo_parrillas WHERE id = OLD.parrilla_id) THEN
      INSERT INTO mercadeo_parrilla_bitacora (parrilla_id, pieza_id, tipo, detalle)
      VALUES (OLD.parrilla_id, NULL, 'pieza_eliminada',
              jsonb_build_object('pieza', OLD.id, 'tema', OLD.tema, 'fecha', OLD.fecha, 'estado', OLD.estado));
    END IF;
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT' THEN
    INSERT INTO mercadeo_parrilla_bitacora (parrilla_id, pieza_id, tipo, detalle)
    VALUES (NEW.parrilla_id, NEW.id, 'pieza_creada',
            jsonb_build_object('tema', NEW.tema, 'fecha', NEW.fecha, 'canal', NEW.canal, 'estado', NEW.estado));
    RETURN NULL;
  END IF;

  IF NEW.estado IS DISTINCT FROM OLD.estado THEN
    INSERT INTO mercadeo_parrilla_bitacora (parrilla_id, pieza_id, tipo, detalle)
    VALUES (NEW.parrilla_id, NEW.id, 'pieza_estado', jsonb_build_object('tema', NEW.tema, 'de', OLD.estado, 'a', NEW.estado)
            || CASE WHEN v_tarea ~ '^[0-9]+$' THEN jsonb_build_object('desde_tarea', v_tarea::bigint) ELSE '{}'::jsonb END);
  END IF;
  IF NEW.fecha IS DISTINCT FROM OLD.fecha THEN v_c := v_c || jsonb_build_object('fecha', jsonb_build_object('de', OLD.fecha, 'a', NEW.fecha)); END IF;
  IF NEW.hora IS DISTINCT FROM OLD.hora THEN v_c := v_c || jsonb_build_object('hora', jsonb_build_object('de', OLD.hora, 'a', NEW.hora)); END IF;
  IF NEW.canal IS DISTINCT FROM OLD.canal THEN v_c := v_c || jsonb_build_object('canal', jsonb_build_object('de', OLD.canal, 'a', NEW.canal)); END IF;
  IF NEW.redes IS DISTINCT FROM OLD.redes THEN v_c := v_c || jsonb_build_object('redes', jsonb_build_object('de', to_jsonb(OLD.redes), 'a', to_jsonb(NEW.redes))); END IF;
  IF NEW.tema IS DISTINCT FROM OLD.tema THEN v_c := v_c || jsonb_build_object('tema', jsonb_build_object('de', OLD.tema, 'a', NEW.tema)); END IF;
  IF NEW.pilar IS DISTINCT FROM OLD.pilar THEN v_c := v_c || jsonb_build_object('pilar', jsonb_build_object('de', OLD.pilar, 'a', NEW.pilar)); END IF;
  IF NEW.formato IS DISTINCT FROM OLD.formato THEN v_c := v_c || jsonb_build_object('formato', jsonb_build_object('de', OLD.formato, 'a', NEW.formato)); END IF;
  IF NEW.publico IS DISTINCT FROM OLD.publico THEN v_c := v_c || jsonb_build_object('publico', jsonb_build_object('de', OLD.publico, 'a', NEW.publico)); END IF;
  IF NEW.objetivo IS DISTINCT FROM OLD.objetivo THEN v_c := v_c || jsonb_build_object('objetivo', true); END IF;
  IF NEW.texto IS DISTINCT FROM OLD.texto THEN v_c := v_c || jsonb_build_object('texto', true); END IF;
  IF NEW.caption IS DISTINCT FROM OLD.caption THEN v_c := v_c || jsonb_build_object('caption', true); END IF;
  IF NEW.responsable IS DISTINCT FROM OLD.responsable THEN
    SELECT COALESCE(NULLIF(nombre, ''), email) INTO v_de FROM usuarios_pqrs WHERE id = OLD.responsable;
    SELECT COALESCE(NULLIF(nombre, ''), email) INTO v_a FROM usuarios_pqrs WHERE id = NEW.responsable;
    v_c := v_c || jsonb_build_object('responsable', jsonb_build_object('de', v_de, 'a', v_a));
  END IF;
  IF NEW.link_publicacion IS DISTINCT FROM OLD.link_publicacion THEN v_c := v_c || jsonb_build_object('link_publicacion', jsonb_build_object('de', OLD.link_publicacion, 'a', NEW.link_publicacion)); END IF;
  IF NEW.publicada_fecha IS DISTINCT FROM OLD.publicada_fecha AND NEW.estado = 'publicada' AND OLD.estado = 'publicada' THEN
    v_c := v_c || jsonb_build_object('publicada_fecha', jsonb_build_object('de', OLD.publicada_fecha, 'a', NEW.publicada_fecha));
  END IF;
  IF v_c <> '{}'::jsonb THEN
    INSERT INTO mercadeo_parrilla_bitacora (parrilla_id, pieza_id, tipo, detalle)
    VALUES (NEW.parrilla_id, NEW.id, 'pieza_datos', jsonb_build_object('tema', NEW.tema, 'cambios', v_c));
  END IF;
  RETURN NULL;
END;
$function$;

-- Sin relleno: al aplicarla la única tarea de parrilla (#137) estaba en «Recibido», que no mueve la pieza.
