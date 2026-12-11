-- ══════════════════════════════════════════════════════════════
-- 0060 · Encuestas: «Nombre Completo o Razón Social» del cliente
-- ══════════════════════════════════════════════════════════════
-- Pedido del usuario (2026-12-11): el Google Form de Chía Abagó tiene una pregunta nueva en la rama de la Encuesta de
-- satisfacción, «Nombre Completo o Razón Social», y el panel de Encuestas debe mostrarla.
--
-- · Columna `encuestas_satisfaccion.nombre_completo` (opcional, 1–200 caracteres). La llena `ingest-formulario` (v9) con lo que
--   manda el Apps Script del Form (`construirPayloadEncuesta`); las respuestas anteriores y los Forms sin la pregunta quedan en NULL.
-- · El admin la puede corregir desde «Editar» como el municipio o el asesor: `encuestas_satisfaccion_edicion()` (0027) se reescribe
--   desde su definición vigente para normalizarla (espacios; vacío = NULL), limitarla a 200 y anotarla en el historial.
--   Las calificaciones y la fecha siguen sin poder modificarse.

ALTER TABLE public.encuestas_satisfaccion
  ADD COLUMN IF NOT EXISTS nombre_completo text;

ALTER TABLE public.encuestas_satisfaccion
  DROP CONSTRAINT IF EXISTS encuestas_satisfaccion_nombre_completo_check;
ALTER TABLE public.encuestas_satisfaccion
  ADD CONSTRAINT encuestas_satisfaccion_nombre_completo_check
  CHECK (nombre_completo IS NULL OR char_length(nombre_completo) BETWEEN 1 AND 200);

COMMENT ON COLUMN public.encuestas_satisfaccion.nombre_completo IS
  'Nombre completo o razón social del cliente (pregunta opcional del Form; migración 0060). NULL si no la respondió o el Form no la tiene.';

CREATE OR REPLACE FUNCTION public.encuestas_satisfaccion_edicion()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_nombre  text;
  v_cambios jsonb := '{}'::jsonb;
  v_campo   text;
BEGIN
  -- service_role / SQL de mantenimiento: sin sesión no hay a quién auditar.
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF get_user_role_pqrs() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Solo un administrador puede editar las respuestas de la encuesta.';
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.creado_en IS DISTINCT FROM OLD.creado_en THEN
    RAISE EXCEPTION 'La fecha de recepción de una respuesta no se puede modificar.';
  END IF;

  IF ROW(NEW.calificacion_calidad_producto, NEW.calificacion_atencion_asesor_tecnico,
         NEW.calificacion_atencion_servicio_logistica, NEW.calificacion_tiempos_respuesta,
         NEW.calificacion_relacion_calidad_precio, NEW.calificacion_satisfaccion_general)
     IS DISTINCT FROM
     ROW(OLD.calificacion_calidad_producto, OLD.calificacion_atencion_asesor_tecnico,
         OLD.calificacion_atencion_servicio_logistica, OLD.calificacion_tiempos_respuesta,
         OLD.calificacion_relacion_calidad_precio, OLD.calificacion_satisfaccion_general)
  THEN
    RAISE EXCEPTION 'Las calificaciones de una respuesta no se pueden modificar.';
  END IF;

  -- Normaliza solo lo que cambió: el dato histórico trae espacios sobrantes y un
  -- recorte masivo aparecería como "cambios" que el admin no hizo.
  IF NEW.municipio IS DISTINCT FROM OLD.municipio THEN
    NEW.municipio := btrim(NEW.municipio);
  END IF;
  IF NEW.nombre_completo IS DISTINCT FROM OLD.nombre_completo THEN
    NEW.nombre_completo := NULLIF(btrim(regexp_replace(COALESCE(NEW.nombre_completo, ''), '\s+', ' ', 'g')), '');
  END IF;
  IF NEW.asesor_nombre IS DISTINCT FROM OLD.asesor_nombre THEN
    NEW.asesor_nombre := NULLIF(btrim(COALESCE(NEW.asesor_nombre, '')), '');
  END IF;
  IF NEW.canal_adquisicion_otro IS DISTINCT FROM OLD.canal_adquisicion_otro THEN
    NEW.canal_adquisicion_otro := NULLIF(btrim(COALESCE(NEW.canal_adquisicion_otro, '')), '');
  END IF;
  IF NEW.comentarios_adicionales IS DISTINCT FROM OLD.comentarios_adicionales THEN
    NEW.comentarios_adicionales := NULLIF(btrim(COALESCE(NEW.comentarios_adicionales, '')), '');
  END IF;

  -- El texto de "Otro" solo tiene sentido con el canal 'Otro'.
  IF NEW.canal_adquisicion <> 'Otro' AND NEW.canal_adquisicion_otro IS NOT NULL THEN
    NEW.canal_adquisicion_otro := NULL;
  END IF;

  IF btrim(NEW.municipio) = '' THEN
    RAISE EXCEPTION 'El municipio es obligatorio.';
  END IF;
  IF length(NEW.municipio) > 100 OR length(COALESCE(NEW.asesor_nombre, '')) > 100
     OR length(COALESCE(NEW.canal_adquisicion_otro, '')) > 100 THEN
    RAISE EXCEPTION 'Municipio, asesor y canal "Otro" admiten máximo 100 caracteres.';
  END IF;
  IF length(COALESCE(NEW.nombre_completo, '')) > 200 THEN
    RAISE EXCEPTION 'El nombre o razón social admite máximo 200 caracteres.';
  END IF;
  IF length(COALESCE(NEW.comentarios_adicionales, '')) > 2000 THEN
    RAISE EXCEPTION 'Los comentarios admiten máximo 2000 caracteres.';
  END IF;

  -- Qué cambió de verdad.
  FOREACH v_campo IN ARRAY ARRAY['empresa_sigla', 'nombre_completo', 'municipio', 'asesor_nombre',
                                 'canal_adquisicion', 'canal_adquisicion_otro', 'comentarios_adicionales']
  LOOP
    IF (to_jsonb(NEW) -> v_campo) IS DISTINCT FROM (to_jsonb(OLD) -> v_campo) THEN
      v_cambios := v_cambios || jsonb_build_object(v_campo,
        jsonb_build_object('antes', to_jsonb(OLD) -> v_campo, 'despues', to_jsonb(NEW) -> v_campo));
    END IF;
  END LOOP;

  IF v_cambios = '{}'::jsonb THEN
    -- Nada cambió: no se sella ni se registra (y se descarta lo que mande el navegador).
    NEW.modificado_por        := OLD.modificado_por;
    NEW.modificado_por_nombre := OLD.modificado_por_nombre;
    NEW.modificado_en         := OLD.modificado_en;
    RETURN NEW;
  END IF;

  SELECT COALESCE(NULLIF(nombre, ''), email) INTO v_nombre FROM usuarios_pqrs WHERE id = auth.uid();
  v_nombre := COALESCE(v_nombre, 'Administrador');

  NEW.modificado_por        := auth.uid();
  NEW.modificado_por_nombre := v_nombre;
  NEW.modificado_en         := now();

  INSERT INTO encuestas_satisfaccion_historial (encuesta_id, modificado_por, modificado_por_nombre, modificado_en, cambios)
  VALUES (OLD.id, NEW.modificado_por, v_nombre, NEW.modificado_en, v_cambios);

  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.encuestas_satisfaccion_edicion() FROM PUBLIC, anon, authenticated;
