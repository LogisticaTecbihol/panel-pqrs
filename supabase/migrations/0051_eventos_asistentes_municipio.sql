-- ============================================================
-- Registro de asistentes: municipio (y su departamento) de cada asistente
--
-- Pedido del usuario (2026-12-01): un campo «Municipio» en el formulario de asistentes que se busque en el listado
-- de municipios y departamentos de Colombia. Se guardan las dos partes por separado, igual que el lugar del evento
-- (`lugar_municipio` / `lugar_departamento`, migración 0035), para poder contar asistentes por municipio después.
--
-- La lista oficial vive en el navegador (`js/shared/colombia-geo.js`, la misma del formulario del evento) y es ahí
-- donde se exige elegir un municipio de la lista (`eventos-asistentes.js`); la BD, como en 0035, solo limita el largo
-- y exige que vengan los dos o ninguno. Es opcional (la planilla en papel no lo trae siempre) y los asistentes ya
-- registrados quedan sin municipio.
--
-- Reescribe mercadeo_evento_asistentes_reglas() desde su definición vigente (0042): solo agrega la limpieza de
-- espacios de las dos columnas nuevas (vacío = NULL) y las cuenta como cambio para «modificado por».
--
-- Requiere 0042. Idempotente.
-- ============================================================

ALTER TABLE public.mercadeo_evento_asistentes
  ADD COLUMN IF NOT EXISTS municipio    text,
  ADD COLUMN IF NOT EXISTS departamento text;

ALTER TABLE public.mercadeo_evento_asistentes DROP CONSTRAINT IF EXISTS mercadeo_evento_asis_municipio_check;
ALTER TABLE public.mercadeo_evento_asistentes
  ADD CONSTRAINT mercadeo_evento_asis_municipio_check CHECK (municipio IS NULL OR char_length(municipio) BETWEEN 2 AND 80);
ALTER TABLE public.mercadeo_evento_asistentes DROP CONSTRAINT IF EXISTS mercadeo_evento_asis_departamento_check;
ALTER TABLE public.mercadeo_evento_asistentes
  ADD CONSTRAINT mercadeo_evento_asis_departamento_check CHECK (departamento IS NULL OR char_length(departamento) BETWEEN 2 AND 80);
ALTER TABLE public.mercadeo_evento_asistentes DROP CONSTRAINT IF EXISTS mercadeo_evento_asis_geo_check;
ALTER TABLE public.mercadeo_evento_asistentes
  ADD CONSTRAINT mercadeo_evento_asis_geo_check CHECK ((municipio IS NULL) = (departamento IS NULL));

COMMENT ON COLUMN public.mercadeo_evento_asistentes.municipio IS 'Municipio del asistente, de la lista oficial de Colombia (js/shared/colombia-geo.js; validado en el formulario). Opcional.';
COMMENT ON COLUMN public.mercadeo_evento_asistentes.departamento IS 'Departamento del municipio del asistente. Va siempre junto con municipio.';

CREATE OR REPLACE FUNCTION public.mercadeo_evento_asistentes_reglas()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_evento bigint;
  v_estado text;
  v_nombre text;
  v_dup    text;
BEGIN
  IF TG_OP = 'UPDATE' THEN NEW.evento_id := OLD.evento_id; END IF;
  v_evento := CASE WHEN TG_OP = 'DELETE' THEN OLD.evento_id ELSE NEW.evento_id END;
  SELECT estado INTO v_estado FROM mercadeo_eventos WHERE id = v_evento;

  IF TG_OP = 'DELETE' AND v_estado IS NULL THEN
    RETURN OLD;
  END IF;
  IF v_estado IS NULL OR v_estado NOT IN ('aprobada', 'en_preparacion', 'realizada') THEN
    RAISE EXCEPTION 'Los asistentes solo se registran o modifican mientras el evento está Aprobada, En preparación o Realizada';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  SELECT COALESCE(NULLIF(nombre, ''), email) INTO v_nombre FROM usuarios_pqrs WHERE id = auth.uid();
  v_nombre := COALESCE(v_nombre, 'Sistema');

  NEW.nombre    := btrim(regexp_replace(COALESCE(NEW.nombre, ''), '\s+', ' ', 'g'));
  NEW.cedula    := NULLIF(btrim(regexp_replace(COALESCE(NEW.cedula, ''), '\s+', ' ', 'g')), '');
  NEW.cultivo   := NULLIF(btrim(regexp_replace(COALESCE(NEW.cultivo, ''), '\s+', ' ', 'g')), '');
  NEW.municipio    := NULLIF(btrim(regexp_replace(COALESCE(NEW.municipio, ''), '\s+', ' ', 'g')), '');
  NEW.departamento := NULLIF(btrim(regexp_replace(COALESCE(NEW.departamento, ''), '\s+', ' ', 'g')), '');
  NEW.vereda    := NULLIF(btrim(regexp_replace(COALESCE(NEW.vereda, ''), '\s+', ' ', 'g')), '');
  NEW.telefono  := NULLIF(btrim(regexp_replace(COALESCE(NEW.telefono, ''), '\s+', ' ', 'g')), '');
  NEW.correo    := NULLIF(lower(btrim(COALESCE(NEW.correo, ''))), '');
  NEW.cedula_clave := CASE WHEN NEW.cedula IS NULL THEN NULL
                           ELSE NULLIF(regexp_replace(lower(NEW.cedula), '[^a-z0-9]', '', 'g'), '') END;

  IF NEW.cedula_clave IS NOT NULL THEN
    SELECT a.nombre INTO v_dup
      FROM mercadeo_evento_asistentes a
     WHERE a.evento_id = NEW.evento_id
       AND a.cedula_clave = NEW.cedula_clave
       AND (TG_OP = 'INSERT' OR a.id <> NEW.id)
     LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'La cédula % ya está registrada en este evento (%)', NEW.cedula, v_dup;
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF (SELECT count(*) FROM mercadeo_evento_asistentes a WHERE a.evento_id = NEW.evento_id) >= 2000 THEN
      RAISE EXCEPTION 'Un evento admite hasta 2000 asistentes registrados';
    END IF;
    NEW.creado_por := auth.uid();
    NEW.creado_por_nombre := v_nombre;
    NEW.creado_en := now();
    NEW.modificado_por := auth.uid();
    NEW.modificado_por_nombre := v_nombre;
    NEW.modificado_en := now();
  ELSE
    NEW.creado_por := OLD.creado_por;
    NEW.creado_por_nombre := OLD.creado_por_nombre;
    NEW.creado_en := OLD.creado_en;
    IF (NEW.nombre, NEW.cedula, NEW.cultivo, NEW.municipio, NEW.departamento, NEW.vereda, NEW.hectareas, NEW.telefono, NEW.correo, NEW.usa_organicos)
         IS NOT DISTINCT FROM
       (OLD.nombre, OLD.cedula, OLD.cultivo, OLD.municipio, OLD.departamento, OLD.vereda, OLD.hectareas, OLD.telefono, OLD.correo, OLD.usa_organicos) THEN
      NEW.modificado_por := OLD.modificado_por;
      NEW.modificado_por_nombre := OLD.modificado_por_nombre;
      NEW.modificado_en := OLD.modificado_en;
    ELSE
      NEW.modificado_por := auth.uid();
      NEW.modificado_por_nombre := v_nombre;
      NEW.modificado_en := now();
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
