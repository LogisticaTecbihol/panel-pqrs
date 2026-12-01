-- ============================================================
-- Eventos: la fecha de la base de datos de asistentes sale del Registro de asistentes
--
-- Antes eran dos datos sueltos: `mercadeo_eventos.bd_asistentes_fecha` (cuándo llegó la base de datos de
-- asistentes; se llenaba a mano en el paso 7 y la exige el cierre) y el Registro de asistentes
-- (`mercadeo_evento_asistentes`, migración 0042, la planilla digitada). Registrar asistentes no llenaba la
-- fecha y el PDF decía «Base de datos de asistentes: Pendiente» junto a «Asistentes registrados: 24»
-- (EV-5 y EV-6, digitados el 30-nov sin fecha). Decisión del usuario (2026-12-01): conectarlos.
--
-- Regla: si el evento está REALIZADO, la fecha está vacía y no está marcado «no aplica», la fecha pasa a ser
-- el día (hora de Colombia) del primer asistente registrado desde el día del evento. Los registrados ANTES del
-- día del evento no cuentan (la base de datos llega después del evento; además trg_reglas no acepta una
-- fecha anterior al evento). Sigue siendo editable a mano y nunca pisa una fecha ya puesta ni «no aplica».
--   1. Al registrar un asistente (AFTER INSERT en mercadeo_evento_asistentes) con el evento Realizado.
--   2. Al marcar el evento como Realizado (BEFORE UPDATE en mercadeo_eventos) si ya tenía asistentes
--      registrados (p. ej. se digitó la planilla con el evento aún En preparación).
--   3. Una vez, a los eventos ya Realizados con asistentes y sin fecha (hoy EV-5 y EV-6 -> 2026-11-30).
--
-- El paso 1 nunca bloquea el registro del asistente: si la actualización del evento falla (p. ej. un evento
-- viejo con un dato que trg_reglas ya no acepta), el asistente queda guardado, la fecha sigue vacía y sale un
-- WARNING. El cambio queda en la bitácora del evento como cambio_datos (trg_bitacora) a nombre de quien registró
-- el asistente (o «Sistema» en el paso 3).
--
-- Requiere 0031-0048. Idempotente.
-- ============================================================

-- Día del primer asistente registrado desde el día del evento (NULL si no hay).
CREATE OR REPLACE FUNCTION public.mercadeo_evento_bd_desde_asistentes(p_evento_id bigint, p_fecha_evento date)
RETURNS date
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT min((a.creado_en AT TIME ZONE 'America/Bogota')::date)
  FROM mercadeo_evento_asistentes a
  WHERE a.evento_id = p_evento_id
    AND (a.creado_en AT TIME ZONE 'America/Bogota')::date >= p_fecha_evento
$$;
REVOKE ALL ON FUNCTION public.mercadeo_evento_bd_desde_asistentes(bigint, date) FROM PUBLIC, anon, authenticated;

-- ── 1. Al registrar un asistente ──────────────────────────────
CREATE OR REPLACE FUNCTION public.mercadeo_evento_asistentes_bd()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ev record;
  v_fecha date;
BEGIN
  SELECT id, estado, fecha_evento, bd_asistentes_fecha, bd_no_aplica INTO v_ev
  FROM mercadeo_eventos WHERE id = NEW.evento_id;
  IF NOT FOUND OR v_ev.estado <> 'realizada' OR v_ev.bd_asistentes_fecha IS NOT NULL OR v_ev.bd_no_aplica THEN
    RETURN NULL;
  END IF;
  v_fecha := mercadeo_evento_bd_desde_asistentes(v_ev.id, v_ev.fecha_evento);
  IF v_fecha IS NULL THEN RETURN NULL; END IF;
  BEGIN
    UPDATE mercadeo_eventos SET bd_asistentes_fecha = v_fecha
    WHERE id = v_ev.id AND estado = 'realizada' AND bd_asistentes_fecha IS NULL AND NOT bd_no_aplica;
  EXCEPTION WHEN others THEN
    RAISE WARNING 'EV-%: no se pudo llenar la fecha de la base de datos de asistentes: %', v_ev.id, SQLERRM;
  END;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.mercadeo_evento_asistentes_bd() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_asistentes_bd ON public.mercadeo_evento_asistentes;
CREATE TRIGGER trg_asistentes_bd
  AFTER INSERT ON public.mercadeo_evento_asistentes
  FOR EACH ROW EXECUTE FUNCTION public.mercadeo_evento_asistentes_bd();

-- ── 2. Al marcar el evento como Realizado ─────────────────────
-- Se llama trg_bd_asistentes para dispararse ANTES de trg_reglas (orden alfabético), que valida la fecha
-- (solo con el evento Realizado/Cerrado y entre el día del evento y hoy) como si la hubiera escrito una persona.
CREATE OR REPLACE FUNCTION public.mercadeo_eventos_bd_al_realizar()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.estado = 'realizada' AND OLD.estado IS DISTINCT FROM 'realizada'
     AND NEW.bd_asistentes_fecha IS NULL AND NOT COALESCE(NEW.bd_no_aplica, false) THEN
    NEW.bd_asistentes_fecha := mercadeo_evento_bd_desde_asistentes(NEW.id, NEW.fecha_evento);
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.mercadeo_eventos_bd_al_realizar() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_bd_asistentes ON public.mercadeo_eventos;
CREATE TRIGGER trg_bd_asistentes
  BEFORE UPDATE OF estado ON public.mercadeo_eventos
  FOR EACH ROW EXECUTE FUNCTION public.mercadeo_eventos_bd_al_realizar();

-- ── 3. Eventos ya realizados con asistentes y sin fecha ───────
UPDATE public.mercadeo_eventos e
SET bd_asistentes_fecha = public.mercadeo_evento_bd_desde_asistentes(e.id, e.fecha_evento)
WHERE e.estado = 'realizada'
  AND e.bd_asistentes_fecha IS NULL
  AND NOT e.bd_no_aplica
  AND public.mercadeo_evento_bd_desde_asistentes(e.id, e.fecha_evento) IS NOT NULL;
