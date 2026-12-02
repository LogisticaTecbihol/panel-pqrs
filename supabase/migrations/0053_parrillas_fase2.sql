-- ============================================================
-- Parrillas de contenido · FASE 2: fichas de producto, tarea en el Tablero, calendario maestro
--
--  1. Fichas técnicas de producto (la segunda hoja del Excel de la parrilla, «RESUMEN TÉCNICO DE PRODUCTOS»):
--     mercadeo_productos_ficha = catálogo POR EMPRESA que se reutiliza mes a mes (producto, tipo, registro ICA, composición,
--     modo de acción / beneficios, dosis; activa o no). Nombre único por empresa (sin distinguir mayúsculas). Una ficha que usa
--     alguna parrilla no se borra (se desactiva).
--     mercadeo_parrilla_productos = los productos clave de UNA parrilla, con su «rol en la sección y efecto sinérgico» de ese mes.
--     La ficha debe ser de la misma empresa y estar activa al agregarla; hasta 20 por parrilla; con la parrilla cerrada no se tocan.
--  2. Tarea de diseño en el Tablero desde una pieza: RPC mercadeo_parrilla_crear_tarea(pieza) (SECURITY INVOKER: la RLS del
--     Tablero decide quién crea). La tarea nace en «Recibido», tipo Redes, clase Mejora (o Calendario aprobado si la parrilla está
--     en el calendario maestro: la regla del Tablero lo calcula por actividad_id), sin responsables (solo Laura asigna, 0045),
--     fecha límite = el día antes de la publicación y un brief armado con mercadeo_parrilla_brief(). mercadeo_tareas.parrilla_pieza_id
--     liga la tarea con su pieza (solo lo fija la RPC; una tarea abierta por pieza). Sincronización (nunca bloquea la pieza; si
--     falla queda un WARNING): pieza Publicada → su tarea abierta pasa a Entregada / Publicada; pieza Descartada o eliminada → su
--     tarea abierta se cancela. La bitácora de la parrilla registra «tarea_creada».
--  3. Calendario maestro (CRM > Actividades): al APROBAR la parrilla se crea (o se reactiva) una actividad tipo «digital»
--     «Parrilla de contenido · EMPRESA · Mes Año» con en_calendario = true, y queda en mercadeo_parrillas.actividad_id (solo la fija
--     el trigger). Volver a revisión la saca del calendario (en_calendario = false); cerrar la parrilla cierra la actividad y reabrir
--     la vuelve a «en ejecución»; eliminar la parrilla cancela la actividad. Solo para las 5 empresas del holding (el CRM no acepta
--     Chía Abagó ni Tecbihol: esas parrillas no entran al calendario).
--
-- Idempotente. Aplicar con apply_migration (MCP) ANTES de publicar el frontend.
-- ============================================================

-- ── 0. Ayudantes de texto ────────────────────────────────────
CREATE OR REPLACE FUNCTION public.mercadeo_mes_txt(p date)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = public
AS $$
  SELECT (ARRAY['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'])[extract(month FROM p)::int]
         || ' ' || extract(year FROM p)::int
$$;

CREATE OR REPLACE FUNCTION public.mercadeo_dia_txt(p date)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = public
AS $$
  SELECT (ARRAY['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'])[extract(dow FROM p)::int + 1] || ' ' || to_char(p, 'DD/MM/YYYY')
$$;

-- Nombre legible de la empresa (mercadeo_empresa_nombre no la puede ejecutar `authenticated` y la RPC corre como quien la llama).
CREATE OR REPLACE FUNCTION public.mercadeo_parrilla_empresa_txt(p text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = public
AS $$
  SELECT CASE p WHEN 'CHIA_ABAGO' THEN 'Chía Abagó' WHEN 'TECBIHOL' THEN 'Tecbihol' ELSE p END
$$;

-- ── 1. Fichas técnicas de producto ───────────────────────────
CREATE TABLE IF NOT EXISTS public.mercadeo_productos_ficha (
  id                    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  empresa               text NOT NULL,
  nombre                text NOT NULL,
  tipo                  text NOT NULL DEFAULT '',
  registro_ica          text NOT NULL DEFAULT '',
  composicion           text NOT NULL DEFAULT '',
  beneficios            text NOT NULL DEFAULT '',
  dosis                 text NOT NULL DEFAULT '',
  activo                boolean NOT NULL DEFAULT true,
  creado_por            uuid,
  creado_por_nombre     text,
  creado_en             timestamptz,
  modificado_por        uuid,
  modificado_por_nombre text,
  modificado_en         timestamptz,
  CONSTRAINT mercadeo_productos_ficha_empresa_check CHECK (empresa IN ('PARCELAR', 'GREEN', 'RESO', 'IASO', 'IAS', 'CHIA_ABAGO', 'TECBIHOL')),
  CONSTRAINT mercadeo_productos_ficha_nombre_check CHECK (char_length(btrim(nombre)) BETWEEN 2 AND 100),
  CONSTRAINT mercadeo_productos_ficha_textos_check CHECK (
    char_length(tipo) <= 200 AND char_length(registro_ica) <= 60 AND char_length(composicion) <= 1500
    AND char_length(beneficios) <= 2000 AND char_length(dosis) <= 500)
);
CREATE UNIQUE INDEX IF NOT EXISTS mercadeo_productos_ficha_nombre_uq ON public.mercadeo_productos_ficha (empresa, lower(btrim(nombre)));
COMMENT ON TABLE public.mercadeo_productos_ficha IS
  'Mercadeo. Ficha técnica de un producto (catálogo por empresa) que se usa en las parrillas de contenido. Migración 0053.';

CREATE OR REPLACE FUNCTION public.mercadeo_productos_ficha_reglas()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.empresa IS DISTINCT FROM OLD.empresa
     AND EXISTS (SELECT 1 FROM mercadeo_parrilla_productos WHERE producto_id = NEW.id) THEN
    RAISE EXCEPTION 'La ficha ya está en parrillas de %: no se cambia de empresa (crea otra ficha)', OLD.empresa;
  END IF;
  NEW.nombre := regexp_replace(btrim(COALESCE(NEW.nombre, '')), '\s+', ' ', 'g');
  NEW.tipo := btrim(COALESCE(NEW.tipo, ''));
  NEW.registro_ica := btrim(COALESCE(NEW.registro_ica, ''));
  NEW.composicion := btrim(COALESCE(NEW.composicion, ''));
  NEW.beneficios := btrim(COALESCE(NEW.beneficios, ''));
  NEW.dosis := btrim(COALESCE(NEW.dosis, ''));
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.mercadeo_productos_ficha_reglas() FROM PUBLIC, anon, authenticated;

-- ── 2. Productos clave de cada parrilla (con su rol del mes) ─
CREATE TABLE IF NOT EXISTS public.mercadeo_parrilla_productos (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parrilla_id bigint NOT NULL REFERENCES public.mercadeo_parrillas(id) ON DELETE CASCADE,
  producto_id bigint NOT NULL REFERENCES public.mercadeo_productos_ficha(id) ON DELETE RESTRICT,
  rol         text NOT NULL DEFAULT '',
  creado_en   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mercadeo_parrilla_productos_rol_check CHECK (char_length(rol) <= 1500),
  CONSTRAINT mercadeo_parrilla_productos_uq UNIQUE (parrilla_id, producto_id)
);
CREATE INDEX IF NOT EXISTS mercadeo_parrilla_productos_producto ON public.mercadeo_parrilla_productos (producto_id);
COMMENT ON TABLE public.mercadeo_parrilla_productos IS
  'Mercadeo. Productos clave de una parrilla de contenido, con su rol en la sección ese mes. Migración 0053.';

-- Este trigger se crea después del de las fichas porque lo consulta.
DROP TRIGGER IF EXISTS trg_auditoria ON public.mercadeo_productos_ficha;
CREATE TRIGGER trg_auditoria
  BEFORE INSERT OR UPDATE ON public.mercadeo_productos_ficha
  FOR EACH ROW EXECUTE FUNCTION public.mercadeo_set_auditoria();
DROP TRIGGER IF EXISTS trg_reglas ON public.mercadeo_productos_ficha;
CREATE TRIGGER trg_reglas
  BEFORE INSERT OR UPDATE ON public.mercadeo_productos_ficha
  FOR EACH ROW EXECUTE FUNCTION public.mercadeo_productos_ficha_reglas();

CREATE OR REPLACE FUNCTION public.mercadeo_parrilla_productos_reglas()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_par mercadeo_parrillas%ROWTYPE;
  v_fic mercadeo_productos_ficha%ROWTYPE;
BEGIN
  SELECT * INTO v_par FROM mercadeo_parrillas WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.parrilla_id ELSE NEW.parrilla_id END;
  IF NOT FOUND THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;   -- cascada al borrar la parrilla
    RAISE EXCEPTION 'La parrilla no existe';
  END IF;
  IF v_par.estado = 'cerrada' THEN
    RAISE EXCEPTION 'La parrilla está cerrada: reábrela para cambiar sus productos';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;

  IF TG_OP = 'UPDATE' AND (NEW.parrilla_id IS DISTINCT FROM OLD.parrilla_id OR NEW.producto_id IS DISTINCT FROM OLD.producto_id) THEN
    RAISE EXCEPTION 'Se cambia el rol, no el producto ni la parrilla (quita el producto y agrega otro)';
  END IF;
  SELECT * INTO v_fic FROM mercadeo_productos_ficha WHERE id = NEW.producto_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'La ficha del producto no existe'; END IF;
  IF v_fic.empresa <> v_par.empresa THEN
    RAISE EXCEPTION 'La ficha «%» es de % y la parrilla de %', v_fic.nombre, v_fic.empresa, v_par.empresa;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT v_fic.activo THEN RAISE EXCEPTION 'La ficha «%» está desactivada', v_fic.nombre; END IF;
    IF (SELECT count(*) FROM mercadeo_parrilla_productos WHERE parrilla_id = NEW.parrilla_id) >= 20 THEN
      RAISE EXCEPTION 'Una parrilla admite hasta 20 productos clave';
    END IF;
    NEW.creado_en := now();
  ELSE
    NEW.creado_en := OLD.creado_en;
  END IF;
  NEW.rol := btrim(COALESCE(NEW.rol, ''));
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.mercadeo_parrilla_productos_reglas() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_reglas ON public.mercadeo_parrilla_productos;
CREATE TRIGGER trg_reglas
  BEFORE INSERT OR UPDATE OR DELETE ON public.mercadeo_parrilla_productos
  FOR EACH ROW EXECUTE FUNCTION public.mercadeo_parrilla_productos_reglas();

-- ── 3. Bitácora: tipos nuevos ────────────────────────────────
ALTER TABLE public.mercadeo_parrilla_bitacora DROP CONSTRAINT IF EXISTS mercadeo_parrilla_bitacora_tipo_check;
ALTER TABLE public.mercadeo_parrilla_bitacora ADD CONSTRAINT mercadeo_parrilla_bitacora_tipo_check CHECK (tipo IN
  ('creacion', 'cambio_estado', 'cambio_datos', 'semana', 'pieza_creada', 'pieza_estado', 'pieza_datos', 'pieza_eliminada',
   'adjunto_agregado', 'adjunto_eliminado', 'comentario', 'producto', 'tarea_creada', 'calendario'));

CREATE OR REPLACE FUNCTION public.mercadeo_parrilla_productos_bitacora()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_nombre text;
BEGIN
  SELECT nombre INTO v_nombre FROM mercadeo_productos_ficha WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.producto_id ELSE NEW.producto_id END;
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM mercadeo_parrillas WHERE id = OLD.parrilla_id) THEN
      INSERT INTO mercadeo_parrilla_bitacora (parrilla_id, tipo, detalle) VALUES (OLD.parrilla_id, 'producto', jsonb_build_object('accion', 'quitado', 'nombre', v_nombre));
    END IF;
  ELSIF TG_OP = 'INSERT' THEN
    INSERT INTO mercadeo_parrilla_bitacora (parrilla_id, tipo, detalle) VALUES (NEW.parrilla_id, 'producto', jsonb_build_object('accion', 'agregado', 'nombre', v_nombre));
  ELSIF NEW.rol IS DISTINCT FROM OLD.rol THEN
    INSERT INTO mercadeo_parrilla_bitacora (parrilla_id, tipo, detalle) VALUES (NEW.parrilla_id, 'producto', jsonb_build_object('accion', 'rol', 'nombre', v_nombre));
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.mercadeo_parrilla_productos_bitacora() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_bitacora ON public.mercadeo_parrilla_productos;
CREATE TRIGGER trg_bitacora
  AFTER INSERT OR UPDATE OR DELETE ON public.mercadeo_parrilla_productos
  FOR EACH ROW EXECUTE FUNCTION public.mercadeo_parrilla_productos_bitacora();

-- ── 4. Calendario maestro: la parrilla aprobada es una actividad del CRM ─
ALTER TABLE public.mercadeo_parrillas ADD COLUMN IF NOT EXISTS actividad_id bigint REFERENCES public.mercadeo_actividades(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS mercadeo_parrillas_actividad ON public.mercadeo_parrillas (actividad_id);

-- Misma función de 0052 más la sincronización con el calendario maestro.
CREATE OR REPLACE FUNCTION public.mercadeo_parrillas_reglas()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_nombre text;
  v_n      integer;
  v_txt    text;
  v_hoy    date := (now() AT TIME ZONE 'America/Bogota')::date;
  v_holding boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF auth.uid() IS NOT NULL AND OLD.estado <> 'borrador'
       AND NOT EXISTS (SELECT 1 FROM usuarios_pqrs WHERE id = auth.uid() AND rol = 'admin' AND activo) THEN
      RAISE EXCEPTION 'Solo un administrador puede eliminar una parrilla que ya salió de borrador';
    END IF;
    -- La actividad del calendario maestro no se borra (puede tener presupuesto o tareas): se cancela.
    IF OLD.actividad_id IS NOT NULL THEN
      UPDATE mercadeo_actividades SET estado = 'cancelada', en_calendario = false
       WHERE id = OLD.actividad_id AND estado <> 'cerrada';
    END IF;
    RETURN OLD;
  END IF;

  SELECT COALESCE(NULLIF(nombre, ''), email) INTO v_nombre FROM usuarios_pqrs WHERE id = auth.uid();
  v_nombre := COALESCE(v_nombre, 'Sistema');

  NEW.marca := btrim(COALESCE(NEW.marca, ''));
  NEW.estrategia := btrim(COALESCE(NEW.estrategia, ''));
  NEW.seccion_permanente := btrim(COALESCE(NEW.seccion_permanente, ''));
  NEW.audiencia := btrim(COALESCE(NEW.audiencia, ''));
  NEW.productos_clave := btrim(COALESCE(NEW.productos_clave, ''));
  NEW.redes := mercadeo_parrilla_lista_limpia(NEW.redes);
  NEW.pilares := mercadeo_parrilla_lista_limpia(NEW.pilares);

  IF TG_OP = 'INSERT' THEN
    NEW.estado := 'borrador';
    NEW.aprobada_por := NULL; NEW.aprobada_por_nombre := NULL; NEW.aprobada_en := NULL;
    NEW.cerrada_por := NULL; NEW.cerrada_por_nombre := NULL; NEW.cerrada_en := NULL;
    NEW.actividad_id := NULL;
    RETURN NEW;
  END IF;

  IF NEW.empresa IS DISTINCT FROM OLD.empresa OR NEW.mes IS DISTINCT FROM OLD.mes THEN
    RAISE EXCEPTION 'La empresa y el mes de una parrilla no se cambian (crea otra parrilla)';
  END IF;
  NEW.aprobada_por := OLD.aprobada_por; NEW.aprobada_por_nombre := OLD.aprobada_por_nombre; NEW.aprobada_en := OLD.aprobada_en;
  NEW.cerrada_por := OLD.cerrada_por; NEW.cerrada_por_nombre := OLD.cerrada_por_nombre; NEW.cerrada_en := OLD.cerrada_en;
  -- La actividad solo la fija este trigger; quitarla (NULL) se permite porque es lo que hace el ON DELETE SET NULL si la borran en el CRM.
  IF NEW.actividad_id IS NOT NULL THEN NEW.actividad_id := OLD.actividad_id; END IF;

  IF OLD.estado = 'cerrada' AND NEW.estado = 'cerrada'
     AND (NEW.marca, NEW.estrategia, NEW.seccion_permanente, NEW.audiencia, NEW.productos_clave, NEW.redes, NEW.pilares)
         IS DISTINCT FROM (OLD.marca, OLD.estrategia, OLD.seccion_permanente, OLD.audiencia, OLD.productos_clave, OLD.redes, OLD.pilares) THEN
    RAISE EXCEPTION 'La parrilla está cerrada: reábrela para modificarla';
  END IF;

  IF NEW.estado IS DISTINCT FROM OLD.estado THEN
    IF (OLD.estado || '>' || NEW.estado) NOT IN
       ('borrador>en_revision', 'en_revision>borrador', 'en_revision>aprobada', 'aprobada>en_revision', 'aprobada>cerrada', 'cerrada>aprobada') THEN
      RAISE EXCEPTION 'La parrilla no puede pasar de «%» a «%»', mercadeo_parrilla_estado_t(OLD.estado), mercadeo_parrilla_estado_t(NEW.estado);
    END IF;
    IF OLD.estado = 'borrador' THEN
      SELECT count(*) INTO v_n FROM mercadeo_parrilla_piezas WHERE parrilla_id = NEW.id AND estado <> 'descartada';
      IF v_n = 0 THEN
        RAISE EXCEPTION 'Agrega al menos una pieza antes de enviar la parrilla a revisión';
      END IF;
    END IF;
    IF NEW.estado = 'aprobada' AND OLD.estado = 'en_revision' THEN
      NEW.aprobada_por := auth.uid(); NEW.aprobada_por_nombre := v_nombre; NEW.aprobada_en := now();
    ELSIF NEW.estado IN ('borrador', 'en_revision') THEN
      NEW.aprobada_por := NULL; NEW.aprobada_por_nombre := NULL; NEW.aprobada_en := NULL;
    END IF;
    IF NEW.estado = 'cerrada' THEN
      NEW.cerrada_por := auth.uid(); NEW.cerrada_por_nombre := v_nombre; NEW.cerrada_en := now();
    ELSIF OLD.estado = 'cerrada' THEN
      NEW.cerrada_por := NULL; NEW.cerrada_por_nombre := NULL; NEW.cerrada_en := NULL;
    END IF;

    -- Calendario maestro (solo las 5 empresas del holding: el CRM no acepta otras).
    v_holding := NEW.empresa IN ('PARCELAR', 'GREEN', 'RESO', 'IASO', 'IAS');
    IF v_holding AND NEW.estado = 'aprobada' AND OLD.estado = 'en_revision' THEN
      IF NEW.actividad_id IS NOT NULL AND EXISTS (SELECT 1 FROM mercadeo_actividades WHERE id = NEW.actividad_id) THEN
        UPDATE mercadeo_actividades
           SET en_calendario = true,
               estado = CASE WHEN NEW.mes > v_hoy THEN 'planificada' ELSE 'en_ejecucion' END
         WHERE id = NEW.actividad_id;
      ELSE
        INSERT INTO mercadeo_actividades (nombre, tipo, empresas, fecha_solicitud, fecha_inicio, fecha_fin, responsable, estado, objetivo, en_calendario, observaciones)
        VALUES ('Parrilla de contenido · ' || NEW.empresa || ' · ' || mercadeo_mes_txt(NEW.mes), 'digital', ARRAY[NEW.empresa], v_hoy,
                NEW.mes, (NEW.mes + interval '1 month' - interval '1 day')::date,
                (SELECT id FROM usuarios_pqrs WHERE id = auth.uid()),
                CASE WHEN NEW.mes > v_hoy THEN 'planificada' ELSE 'en_ejecucion' END,
                left(COALESCE(NULLIF(NEW.estrategia, ''), NEW.seccion_permanente), 2000), true,
                'Creada al aprobar la parrilla de contenido en el panel (Mercadeo > Parrillas). Se sincroniza sola con el estado de la parrilla.')
        RETURNING id INTO NEW.actividad_id;
      END IF;
    ELSIF NEW.actividad_id IS NOT NULL THEN
      IF NEW.estado IN ('en_revision', 'borrador') THEN
        UPDATE mercadeo_actividades SET en_calendario = false WHERE id = NEW.actividad_id;
      ELSIF NEW.estado = 'cerrada' THEN
        UPDATE mercadeo_actividades SET estado = 'cerrada' WHERE id = NEW.actividad_id AND estado <> 'cancelada';
      ELSIF NEW.estado = 'aprobada' AND OLD.estado = 'cerrada' THEN
        UPDATE mercadeo_actividades SET estado = 'en_ejecucion', en_calendario = true WHERE id = NEW.actividad_id AND estado <> 'cancelada';
      END IF;
    END IF;
  END IF;

  IF NEW.pilares IS DISTINCT FROM OLD.pilares THEN
    SELECT string_agg(DISTINCT p.pilar, '», «') INTO v_txt
      FROM mercadeo_parrilla_piezas p
     WHERE p.parrilla_id = NEW.id AND p.pilar IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM unnest(NEW.pilares) x WHERE lower(x) = lower(p.pilar));
    IF v_txt IS NOT NULL THEN
      RAISE EXCEPTION 'No se puede quitar el pilar «%»: lo usan piezas de esta parrilla (cámbialas primero)', v_txt;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.mercadeo_parrillas_reglas() FROM PUBLIC, anon, authenticated;

-- Bitácora de la parrilla: igual que en 0052 + «calendario» cuando entra al calendario maestro.
CREATE OR REPLACE FUNCTION public.mercadeo_parrillas_bitacora()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cambios jsonb := '{}'::jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO mercadeo_parrilla_bitacora (parrilla_id, tipo, detalle)
    VALUES (NEW.id, 'creacion', jsonb_build_object('empresa', NEW.empresa, 'mes', NEW.mes));
    RETURN NULL;
  END IF;
  IF NEW.estado IS DISTINCT FROM OLD.estado THEN
    INSERT INTO mercadeo_parrilla_bitacora (parrilla_id, tipo, detalle)
    VALUES (NEW.id, 'cambio_estado', jsonb_build_object('de', OLD.estado, 'a', NEW.estado));
  END IF;
  IF NEW.actividad_id IS NOT NULL AND NEW.actividad_id IS DISTINCT FROM OLD.actividad_id THEN
    INSERT INTO mercadeo_parrilla_bitacora (parrilla_id, tipo, detalle)
    VALUES (NEW.id, 'calendario', jsonb_build_object('accion', 'agregada', 'actividad_id', NEW.actividad_id,
            'nombre', (SELECT nombre FROM mercadeo_actividades WHERE id = NEW.actividad_id)));
  END IF;
  IF NEW.marca IS DISTINCT FROM OLD.marca THEN v_cambios := v_cambios || jsonb_build_object('marca', jsonb_build_object('de', OLD.marca, 'a', NEW.marca)); END IF;
  IF NEW.estrategia IS DISTINCT FROM OLD.estrategia THEN v_cambios := v_cambios || jsonb_build_object('estrategia', jsonb_build_object('de', OLD.estrategia, 'a', NEW.estrategia)); END IF;
  IF NEW.seccion_permanente IS DISTINCT FROM OLD.seccion_permanente THEN v_cambios := v_cambios || jsonb_build_object('seccion_permanente', jsonb_build_object('de', OLD.seccion_permanente, 'a', NEW.seccion_permanente)); END IF;
  IF NEW.audiencia IS DISTINCT FROM OLD.audiencia THEN v_cambios := v_cambios || jsonb_build_object('audiencia', jsonb_build_object('de', OLD.audiencia, 'a', NEW.audiencia)); END IF;
  IF NEW.productos_clave IS DISTINCT FROM OLD.productos_clave THEN v_cambios := v_cambios || jsonb_build_object('productos_clave', jsonb_build_object('de', OLD.productos_clave, 'a', NEW.productos_clave)); END IF;
  IF NEW.redes IS DISTINCT FROM OLD.redes THEN v_cambios := v_cambios || jsonb_build_object('redes', jsonb_build_object('de', to_jsonb(OLD.redes), 'a', to_jsonb(NEW.redes))); END IF;
  IF NEW.pilares IS DISTINCT FROM OLD.pilares THEN v_cambios := v_cambios || jsonb_build_object('pilares', jsonb_build_object('de', to_jsonb(OLD.pilares), 'a', to_jsonb(NEW.pilares))); END IF;
  IF v_cambios <> '{}'::jsonb THEN
    INSERT INTO mercadeo_parrilla_bitacora (parrilla_id, tipo, detalle) VALUES (NEW.id, 'cambio_datos', v_cambios);
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.mercadeo_parrillas_bitacora() FROM PUBLIC, anon, authenticated;

-- ── 5. Tarea del Tablero ligada a una pieza ──────────────────
ALTER TABLE public.mercadeo_tareas ADD COLUMN IF NOT EXISTS parrilla_pieza_id bigint REFERENCES public.mercadeo_parrilla_piezas(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS mercadeo_tareas_parrilla_pieza ON public.mercadeo_tareas (parrilla_pieza_id);
-- Una sola tarea ABIERTA por pieza (una cancelada o rechazada no cuenta: se puede crear otra).
CREATE UNIQUE INDEX IF NOT EXISTS mercadeo_tareas_parrilla_pieza_uq ON public.mercadeo_tareas (parrilla_pieza_id)
  WHERE parrilla_pieza_id IS NOT NULL AND estado NOT IN ('cancelada', 'rechazada');

-- parrilla_pieza_id solo lo fija la RPC (GUC con el id de la pieza); después no cambia (sí se puede quitar: ON DELETE SET NULL).
CREATE OR REPLACE FUNCTION public.mercadeo_tareas_parrilla_pieza()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.parrilla_pieza_id IS NOT NULL
       AND COALESCE(current_setting('mercadeo.creando_tarea_parrilla', true), '') <> NEW.parrilla_pieza_id::text THEN
      NEW.parrilla_pieza_id := NULL;
    END IF;
  ELSIF NEW.parrilla_pieza_id IS NOT NULL THEN
    NEW.parrilla_pieza_id := OLD.parrilla_pieza_id;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.mercadeo_tareas_parrilla_pieza() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_parrilla_pieza ON public.mercadeo_tareas;
CREATE TRIGGER trg_parrilla_pieza
  BEFORE INSERT OR UPDATE ON public.mercadeo_tareas
  FOR EACH ROW EXECUTE FUNCTION public.mercadeo_tareas_parrilla_pieza();

-- La bitácora de la parrilla anota la tarea creada.
CREATE OR REPLACE FUNCTION public.mercadeo_tareas_parrilla_bitacora()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_z mercadeo_parrilla_piezas%ROWTYPE;
BEGIN
  IF NEW.parrilla_pieza_id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO v_z FROM mercadeo_parrilla_piezas WHERE id = NEW.parrilla_pieza_id;
  IF FOUND THEN
    INSERT INTO mercadeo_parrilla_bitacora (parrilla_id, pieza_id, tipo, detalle)
    VALUES (v_z.parrilla_id, v_z.id, 'tarea_creada', jsonb_build_object('tarea_id', NEW.id, 'tema', v_z.tema));
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.mercadeo_tareas_parrilla_bitacora() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_parrilla_bitacora ON public.mercadeo_tareas;
CREATE TRIGGER trg_parrilla_bitacora
  AFTER INSERT ON public.mercadeo_tareas
  FOR EACH ROW EXECUTE FUNCTION public.mercadeo_tareas_parrilla_bitacora();

-- Brief de la tarea: todo lo que el diseñador necesita de la pieza (se arma al crear la tarea; si la pieza cambia después, no se reescribe).
CREATE OR REPLACE FUNCTION public.mercadeo_parrilla_brief(p_pieza bigint)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  z mercadeo_parrilla_piezas%ROWTYPE;
  p mercadeo_parrillas%ROWTYPE;
  v_canal text; v_redes text; v_semana text; v_prod text; v_txt text;
BEGIN
  SELECT * INTO z FROM mercadeo_parrilla_piezas WHERE id = p_pieza;
  IF NOT FOUND THEN RETURN ''; END IF;
  SELECT * INTO p FROM mercadeo_parrillas WHERE id = z.parrilla_id;
  v_canal := CASE z.canal WHEN 'feed' THEN 'Feed' WHEN 'reel' THEN 'Reel / video' WHEN 'historia' THEN 'Historia' WHEN 'en_vivo' THEN 'En vivo' ELSE 'Otro' END;
  SELECT string_agg(CASE r WHEN 'instagram' THEN 'Instagram' WHEN 'facebook' THEN 'Facebook' WHEN 'tiktok' THEN 'TikTok' WHEN 'linkedin' THEN 'LinkedIn'
                           WHEN 'youtube' THEN 'YouTube' WHEN 'whatsapp' THEN 'WhatsApp' ELSE r END, ', ' ORDER BY o)
    INTO v_redes FROM unnest(z.redes) WITH ORDINALITY AS u(r, o);
  SELECT tema INTO v_semana FROM mercadeo_parrilla_semanas
   WHERE parrilla_id = p.id AND lunes = z.fecha - ((extract(isodow FROM z.fecha)::int) - 1);
  SELECT string_agg(f.nombre, ', ' ORDER BY pp.id) INTO v_prod
    FROM mercadeo_parrilla_productos pp JOIN mercadeo_productos_ficha f ON f.id = pp.producto_id WHERE pp.parrilla_id = p.id;
  v_txt := 'Pieza de la parrilla de contenido ' || mercadeo_parrilla_empresa_txt(p.empresa) || ' · ' || mercadeo_mes_txt(p.mes) || E'\n'
        || 'Publicación: ' || mercadeo_dia_txt(z.fecha) || COALESCE(' ' || to_char(z.hora, 'HH24:MI'), '') || ' · ' || v_canal
        || COALESCE(' · ' || v_redes, '') || E'\n'
        || 'Producto / tema: ' || z.tema || E'\n'
        || COALESCE('Pilar de contenido: ' || z.pilar || E'\n', '')
        || COALESCE('Formato: ' || NULLIF(z.formato, '') || E'\n', '')
        || COALESCE('Público objetivo: ' || NULLIF(z.publico, '') || E'\n', '')
        || COALESCE('Tema de la semana: ' || v_semana || E'\n', '')
        || COALESCE('Sección permanente: ' || NULLIF(p.seccion_permanente, '') || E'\n', '')
        || COALESCE('Productos clave del mes: ' || v_prod || E'\n', '')
        || COALESCE(E'\nObjetivo de la pieza:\n' || NULLIF(z.objetivo, '') || E'\n', '')
        || E'\nCopy / texto:\n' || COALESCE(NULLIF(z.texto, ''), '(todavía sin copy: ver la pieza en Mercadeo > Parrillas)');
  RETURN left(v_txt, 10000);
END;
$$;
REVOKE ALL ON FUNCTION public.mercadeo_parrilla_brief(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mercadeo_parrilla_brief(bigint) TO authenticated;

-- RPC: crea la tarea de diseño de una pieza. SECURITY INVOKER: la RLS del Tablero (user_can_manage_mercadeo) decide quién puede.
CREATE OR REPLACE FUNCTION public.mercadeo_parrilla_crear_tarea(p_pieza bigint)
RETURNS bigint
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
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
  INSERT INTO mercadeo_tareas (titulo, descripcion, tipo, prioridad, urgente, empresas, fecha_limite, actividad_id, parrilla_pieza_id)
  VALUES (left(v_canal || ' ' || to_char(z.fecha, 'DD/MM') || ' · ' || z.tema || ' · ' || mercadeo_parrilla_empresa_txt(p.empresa), 200),
          mercadeo_parrilla_brief(p_pieza), 'redes', 'mejora', false, ARRAY[p.empresa], z.fecha - 1, p.actividad_id, p_pieza)
  RETURNING id INTO v_id;
  PERFORM set_config('mercadeo.creando_tarea_parrilla', '', true);
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.mercadeo_parrilla_crear_tarea(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mercadeo_parrilla_crear_tarea(bigint) TO authenticated;

-- Sincronización pieza → tarea (nunca bloquea la pieza).
CREATE OR REPLACE FUNCTION public.mercadeo_parrilla_piezas_tarea()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    BEGIN
      UPDATE mercadeo_tareas SET estado = 'cancelada'
       WHERE parrilla_pieza_id = OLD.id AND estado IN ('solicitada', 'confirmada', 'en_produccion', 'en_validacion');
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'No se pudo cancelar la tarea de la pieza %: %', OLD.id, SQLERRM;
    END;
    RETURN OLD;
  END IF;
  IF NEW.estado = 'publicada' AND OLD.estado <> 'publicada' THEN
    BEGIN
      UPDATE mercadeo_tareas SET estado = 'entregada'
       WHERE parrilla_pieza_id = NEW.id AND estado IN ('solicitada', 'confirmada', 'en_produccion', 'en_validacion');
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'No se pudo pasar a Entregada la tarea de la pieza %: %', NEW.id, SQLERRM;
    END;
  ELSIF NEW.estado = 'descartada' AND OLD.estado <> 'descartada' THEN
    BEGIN
      UPDATE mercadeo_tareas SET estado = 'cancelada'
       WHERE parrilla_pieza_id = NEW.id AND estado IN ('solicitada', 'confirmada', 'en_produccion', 'en_validacion');
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'No se pudo cancelar la tarea de la pieza %: %', NEW.id, SQLERRM;
    END;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.mercadeo_parrilla_piezas_tarea() FROM PUBLIC, anon, authenticated;

-- AFTER UPDATE (publicada / descartada) y BEFORE DELETE (al borrar, el ON DELETE SET NULL de la tarea corre antes que un AFTER).
DROP TRIGGER IF EXISTS trg_tarea ON public.mercadeo_parrilla_piezas;
CREATE TRIGGER trg_tarea
  AFTER UPDATE OF estado ON public.mercadeo_parrilla_piezas
  FOR EACH ROW EXECUTE FUNCTION public.mercadeo_parrilla_piezas_tarea();
DROP TRIGGER IF EXISTS trg_tarea_baja ON public.mercadeo_parrilla_piezas;
CREATE TRIGGER trg_tarea_baja
  BEFORE DELETE ON public.mercadeo_parrilla_piezas
  FOR EACH ROW EXECUTE FUNCTION public.mercadeo_parrilla_piezas_tarea();

-- ── 6. RLS de las tablas nuevas ──────────────────────────────
ALTER TABLE public.mercadeo_productos_ficha ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mercadeo_parrilla_productos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.mercadeo_productos_ficha, public.mercadeo_parrilla_productos FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.mercadeo_productos_ficha, public.mercadeo_parrilla_productos TO authenticated;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['mercadeo_productos_ficha', 'mercadeo_parrilla_productos'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING ((SELECT public.user_has_module_pqrs(''mercadeo'')))', t || '_select', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_insert', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK ((SELECT public.user_can_manage_mercadeo()))', t || '_insert', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_update', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING ((SELECT public.user_can_manage_mercadeo())) WITH CHECK ((SELECT public.user_can_manage_mercadeo()))', t || '_update', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_delete', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING ((SELECT public.user_can_manage_mercadeo()))', t || '_delete', t);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
