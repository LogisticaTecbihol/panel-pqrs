-- ============================================================
-- Mercadeo: PARRILLAS DE CONTENIDO (redes sociales), una por empresa y mes
--
-- Reemplaza el Excel «PARRILLA <MES> <EMPRESA>.xlsx» con el que Mercadeo planea las publicaciones del mes: encabezado (marca,
-- estrategia, sección permanente, audiencia, productos clave), semanas con un tema propio y una fila por pieza (fecha, canal,
-- producto / tema, pilar, formato, público, objetivo, copy y estado). Página panel/parrillas.html (js/panel/parrillas.js).
--
--  1. mercadeo_parrillas: UNA por empresa y mes (las 5 del holding + Chía Abagó y Tecbihol; «Otros» no aplica). Estados:
--     borrador → en_revision → aprobada → cerrada, con retrocesos en_revision → borrador, aprobada → en_revision y
--     cerrada → aprobada (reabrir). Enviar a revisión exige al menos una pieza que no esté descartada. Quién aprobó y quién
--     cerró (y cuándo) lo sella la BD. Empresa y mes no cambian. Cerrada = congelada: ni el encabezado, ni las semanas, ni las
--     piezas, ni sus archivos se tocan hasta reabrirla. La borra un admin, o quien gestiona Mercadeo mientras sea borrador.
--     `pilares`: la lista de pilares de contenido del mes (se copia al duplicar la parrilla); no se puede quitar uno que use una pieza.
--     `redes`: redes por defecto de las piezas nuevas.
--  2. mercadeo_parrilla_semanas: el tema de cada semana (lunes a domingo), por el lunes de la semana. Sin fila = sin tema.
--  3. mercadeo_parrilla_piezas: la fecha debe caer en el mes de la parrilla; el pilar debe estar en la lista de la parrilla.
--     Estados: idea → en_diseno → por_aprobar → lista → programada → publicada (+ descartada), sin orden obligatorio. Desde
--     «por aprobar» el copy es obligatorio; «publicada» lleva la fecha real de publicación (por defecto hoy, nunca futura) y la BD
--     sella quién la marcó y cuándo. Hasta 200 piezas por parrilla.
--  4. mercadeo_parrilla_adjuntos: el arte final y demás archivos de cada pieza (bucket privado `mercadeo-adjuntos`, ruta
--     parrilla_<id>/pieza_<id>/<ts>-<n>-<nombre>; 25 MB c/u, hasta 20 por pieza; sin UPDATE). La BD no borra los objetos del
--     Storage: la interfaz los remueve al eliminar el archivo, la pieza o la parrilla.
--  5. mercadeo_parrilla_bitacora: la escriben los triggers (creación, cambios de estado y de datos, semanas, piezas, archivos); el
--     navegador solo inserta comentarios. Usuario y fecha los sella la BD.
--  6. RLS (regla de la migración 0043): ve el módulo `mercadeo`; escribe quien gestiona Mercadeo (user_can_manage_mercadeo(): el
--     Lector solo consulta); anon no entra.
--
-- Idempotente. Aplicar con apply_migration (MCP) ANTES de publicar el frontend.
-- ============================================================

-- ── 0. Ayudantes ─────────────────────────────────────────────
-- Lista de pilares válida: hasta 30, de 2 a 100 caracteres cada uno.
CREATE OR REPLACE FUNCTION public.mercadeo_parrilla_pilares_validos(p text[])
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = public
AS $$
  SELECT p IS NOT NULL
     AND cardinality(p) <= 30
     AND NOT EXISTS (
       SELECT 1 FROM unnest(p) AS x
        WHERE x IS NULL OR char_length(btrim(x)) < 2 OR char_length(x) > 100
     )
$$;

-- Etiqueta legible de un estado (de parrilla o de pieza) para los mensajes de error.
CREATE OR REPLACE FUNCTION public.mercadeo_parrilla_estado_t(p text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = public
AS $$
  SELECT CASE p
    WHEN 'borrador' THEN 'Borrador' WHEN 'en_revision' THEN 'En revisión' WHEN 'aprobada' THEN 'Aprobada' WHEN 'cerrada' THEN 'Cerrada'
    WHEN 'idea' THEN 'Idea' WHEN 'en_diseno' THEN 'En diseño' WHEN 'por_aprobar' THEN 'Por aprobar' WHEN 'lista' THEN 'Lista'
    WHEN 'programada' THEN 'Programada' WHEN 'publicada' THEN 'Publicada' WHEN 'descartada' THEN 'Descartada'
    ELSE p END
$$;

-- Quita repetidos de una lista de texto conservando el orden de la primera aparición (sin distinguir mayúsculas) y limpia espacios.
CREATE OR REPLACE FUNCTION public.mercadeo_parrilla_lista_limpia(p text[])
RETURNS text[]
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = public
AS $$
  SELECT COALESCE(array_agg(v ORDER BY o), '{}'::text[])
    FROM (
      SELECT DISTINCT ON (lower(v)) v, o
        FROM (SELECT regexp_replace(btrim(x), '\s+', ' ', 'g') AS v, o
                FROM unnest(COALESCE(p, '{}'::text[])) WITH ORDINALITY AS u(x, o)
               WHERE x IS NOT NULL AND btrim(x) <> '') s
       ORDER BY lower(v), o
    ) d
$$;

-- ── 1. Parrillas ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.mercadeo_parrillas (
  id                    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  empresa               text NOT NULL,
  mes                   date NOT NULL,                 -- primer día del mes
  marca                 text NOT NULL DEFAULT '',
  estrategia            text NOT NULL DEFAULT '',
  seccion_permanente    text NOT NULL DEFAULT '',
  audiencia             text NOT NULL DEFAULT '',
  productos_clave       text NOT NULL DEFAULT '',
  redes                 text[] NOT NULL DEFAULT ARRAY['instagram', 'facebook']::text[],
  pilares               text[] NOT NULL DEFAULT '{}'::text[],
  estado                text NOT NULL DEFAULT 'borrador',
  aprobada_por          uuid,
  aprobada_por_nombre   text,
  aprobada_en           timestamptz,
  cerrada_por           uuid,
  cerrada_por_nombre    text,
  cerrada_en            timestamptz,
  creado_por            uuid,
  creado_por_nombre     text,
  creado_en             timestamptz,
  modificado_por        uuid,
  modificado_por_nombre text,
  modificado_en         timestamptz,
  CONSTRAINT mercadeo_parrillas_empresa_check CHECK (empresa IN ('PARCELAR', 'GREEN', 'RESO', 'IASO', 'IAS', 'CHIA_ABAGO', 'TECBIHOL')),
  CONSTRAINT mercadeo_parrillas_mes_check CHECK (extract(day FROM mes) = 1),
  CONSTRAINT mercadeo_parrillas_empresa_mes_uq UNIQUE (empresa, mes),
  CONSTRAINT mercadeo_parrillas_textos_check CHECK (
    char_length(marca) <= 150 AND char_length(estrategia) <= 1000 AND char_length(seccion_permanente) <= 300
    AND char_length(audiencia) <= 300 AND char_length(productos_clave) <= 500),
  CONSTRAINT mercadeo_parrillas_redes_check CHECK (
    cardinality(redes) BETWEEN 1 AND 6
    AND redes <@ ARRAY['instagram', 'facebook', 'tiktok', 'linkedin', 'youtube', 'whatsapp']::text[]),
  CONSTRAINT mercadeo_parrillas_pilares_check CHECK (public.mercadeo_parrilla_pilares_validos(pilares)),
  CONSTRAINT mercadeo_parrillas_estado_check CHECK (estado IN ('borrador', 'en_revision', 'aprobada', 'cerrada'))
);
COMMENT ON TABLE public.mercadeo_parrillas IS
  'Mercadeo. Parrilla de contenido de redes sociales: una por empresa y mes (encabezado, pilares y estado). Migración 0052.';

-- ── 2. Semanas (tema de cada semana) ─────────────────────────
CREATE TABLE IF NOT EXISTS public.mercadeo_parrilla_semanas (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parrilla_id bigint NOT NULL REFERENCES public.mercadeo_parrillas(id) ON DELETE CASCADE,
  lunes       date NOT NULL,
  tema        text NOT NULL,
  CONSTRAINT mercadeo_parrilla_semanas_lunes_check CHECK (extract(isodow FROM lunes) = 1),
  CONSTRAINT mercadeo_parrilla_semanas_tema_check CHECK (char_length(btrim(tema)) BETWEEN 1 AND 300),
  CONSTRAINT mercadeo_parrilla_semanas_uq UNIQUE (parrilla_id, lunes)
);
COMMENT ON TABLE public.mercadeo_parrilla_semanas IS
  'Mercadeo. Tema de cada semana (lunes a domingo) de una parrilla de contenido. Migración 0052.';

-- ── 3. Piezas ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.mercadeo_parrilla_piezas (
  id                    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parrilla_id           bigint NOT NULL REFERENCES public.mercadeo_parrillas(id) ON DELETE CASCADE,
  fecha                 date NOT NULL,
  hora                  time,
  canal                 text NOT NULL DEFAULT 'feed',
  redes                 text[] NOT NULL DEFAULT ARRAY['instagram', 'facebook']::text[],
  tema                  text NOT NULL,
  pilar                 text,
  formato               text NOT NULL DEFAULT '',
  publico               text NOT NULL DEFAULT '',
  objetivo              text NOT NULL DEFAULT '',
  texto                 text NOT NULL DEFAULT '',      -- el copy / texto y elementos interactivos
  estado                text NOT NULL DEFAULT 'idea',
  responsable           uuid REFERENCES public.usuarios_pqrs(id) ON DELETE SET NULL,
  link_publicacion      text,
  publicada_fecha       date,
  publicada_por         uuid,
  publicada_por_nombre  text,
  publicada_en          timestamptz,
  creado_por            uuid,
  creado_por_nombre     text,
  creado_en             timestamptz,
  modificado_por        uuid,
  modificado_por_nombre text,
  modificado_en         timestamptz,
  CONSTRAINT mercadeo_parrilla_piezas_canal_check CHECK (canal IN ('feed', 'reel', 'historia', 'en_vivo', 'otro')),
  CONSTRAINT mercadeo_parrilla_piezas_redes_check CHECK (
    cardinality(redes) BETWEEN 1 AND 6
    AND redes <@ ARRAY['instagram', 'facebook', 'tiktok', 'linkedin', 'youtube', 'whatsapp']::text[]),
  CONSTRAINT mercadeo_parrilla_piezas_tema_check CHECK (char_length(btrim(tema)) BETWEEN 3 AND 300),
  CONSTRAINT mercadeo_parrilla_piezas_pilar_check CHECK (pilar IS NULL OR char_length(btrim(pilar)) BETWEEN 2 AND 100),
  CONSTRAINT mercadeo_parrilla_piezas_textos_check CHECK (
    char_length(formato) <= 150 AND char_length(publico) <= 300 AND char_length(objetivo) <= 1000 AND char_length(texto) <= 6000),
  CONSTRAINT mercadeo_parrilla_piezas_estado_check CHECK (
    estado IN ('idea', 'en_diseno', 'por_aprobar', 'lista', 'programada', 'publicada', 'descartada')),
  CONSTRAINT mercadeo_parrilla_piezas_copy_check CHECK (
    estado IN ('idea', 'en_diseno', 'descartada') OR char_length(btrim(texto)) > 0),
  CONSTRAINT mercadeo_parrilla_piezas_link_check CHECK (
    link_publicacion IS NULL OR (char_length(link_publicacion) <= 500 AND link_publicacion ~* '^https?://[^\s]+$')),
  CONSTRAINT mercadeo_parrilla_piezas_publicada_check CHECK ((estado = 'publicada') = (publicada_fecha IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS mercadeo_parrilla_piezas_parrilla ON public.mercadeo_parrilla_piezas (parrilla_id, fecha);
CREATE INDEX IF NOT EXISTS mercadeo_parrilla_piezas_responsable ON public.mercadeo_parrilla_piezas (responsable);
COMMENT ON TABLE public.mercadeo_parrilla_piezas IS
  'Mercadeo. Una pieza (publicación o historia) de una parrilla de contenido. Migración 0052.';

-- ── 4. Archivos de cada pieza ────────────────────────────────
CREATE TABLE IF NOT EXISTS public.mercadeo_parrilla_adjuntos (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pieza_id          bigint NOT NULL REFERENCES public.mercadeo_parrilla_piezas(id) ON DELETE CASCADE,
  parrilla_id       bigint NOT NULL REFERENCES public.mercadeo_parrillas(id) ON DELETE CASCADE,
  storage_path      text NOT NULL,
  nombre_original   text NOT NULL,
  tipo_mime         text,
  tamano_bytes      bigint NOT NULL,
  subido_por        uuid REFERENCES public.usuarios_pqrs(id) ON DELETE SET NULL,
  subido_por_nombre text,
  creado_en         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mercadeo_parrilla_adjuntos_nombre_check CHECK (char_length(btrim(nombre_original)) BETWEEN 1 AND 255),
  CONSTRAINT mercadeo_parrilla_adjuntos_ruta_check CHECK (char_length(storage_path) BETWEEN 1 AND 500),
  CONSTRAINT mercadeo_parrilla_adjuntos_mime_check CHECK (tipo_mime IS NULL OR char_length(tipo_mime) <= 150),
  CONSTRAINT mercadeo_parrilla_adjuntos_tamano_check CHECK (tamano_bytes > 0 AND tamano_bytes <= 26214400)
);
CREATE INDEX IF NOT EXISTS mercadeo_parrilla_adjuntos_pieza ON public.mercadeo_parrilla_adjuntos (pieza_id);
CREATE INDEX IF NOT EXISTS mercadeo_parrilla_adjuntos_parrilla ON public.mercadeo_parrilla_adjuntos (parrilla_id);
CREATE INDEX IF NOT EXISTS mercadeo_parrilla_adjuntos_subido_por ON public.mercadeo_parrilla_adjuntos (subido_por);
COMMENT ON TABLE public.mercadeo_parrilla_adjuntos IS
  'Mercadeo. Archivos (arte final, borradores) de una pieza de la parrilla de contenido. Migración 0052.';

-- ── 5. Bitácora ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.mercadeo_parrilla_bitacora (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parrilla_id    bigint NOT NULL REFERENCES public.mercadeo_parrillas(id) ON DELETE CASCADE,
  pieza_id       bigint REFERENCES public.mercadeo_parrilla_piezas(id) ON DELETE SET NULL,
  tipo           text NOT NULL,
  usuario_id     uuid,
  usuario_nombre text,
  detalle        jsonb NOT NULL DEFAULT '{}'::jsonb,
  creado_en      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mercadeo_parrilla_bitacora_tipo_check CHECK (tipo IN
    ('creacion', 'cambio_estado', 'cambio_datos', 'semana', 'pieza_creada', 'pieza_estado', 'pieza_datos', 'pieza_eliminada',
     'adjunto_agregado', 'adjunto_eliminado', 'comentario')),
  CONSTRAINT mercadeo_parrilla_bitacora_texto_check CHECK (
    tipo <> 'comentario' OR char_length(btrim(COALESCE(detalle->>'texto', ''))) BETWEEN 1 AND 2000)
);
CREATE INDEX IF NOT EXISTS mercadeo_parrilla_bitacora_parrilla ON public.mercadeo_parrilla_bitacora (parrilla_id);
CREATE INDEX IF NOT EXISTS mercadeo_parrilla_bitacora_pieza ON public.mercadeo_parrilla_bitacora (pieza_id);
COMMENT ON TABLE public.mercadeo_parrilla_bitacora IS
  'Mercadeo. Historial de una parrilla de contenido (lo escriben los triggers; el navegador solo comenta). Migración 0052.';

-- ══════════════ Reglas ══════════════

-- ── Parrilla ──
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
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Sin sesión (SQL de mantenimiento) pasa. Con sesión: un admin siempre; quien gestiona, solo un borrador.
    IF auth.uid() IS NOT NULL AND OLD.estado <> 'borrador'
       AND NOT EXISTS (SELECT 1 FROM usuarios_pqrs WHERE id = auth.uid() AND rol = 'admin' AND activo) THEN
      RAISE EXCEPTION 'Solo un administrador puede eliminar una parrilla que ya salió de borrador';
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
    RETURN NEW;
  END IF;

  -- UPDATE
  IF NEW.empresa IS DISTINCT FROM OLD.empresa OR NEW.mes IS DISTINCT FROM OLD.mes THEN
    RAISE EXCEPTION 'La empresa y el mes de una parrilla no se cambian (crea otra parrilla)';
  END IF;
  -- Los sellos nunca vienen del navegador.
  NEW.aprobada_por := OLD.aprobada_por; NEW.aprobada_por_nombre := OLD.aprobada_por_nombre; NEW.aprobada_en := OLD.aprobada_en;
  NEW.cerrada_por := OLD.cerrada_por; NEW.cerrada_por_nombre := OLD.cerrada_por_nombre; NEW.cerrada_en := OLD.cerrada_en;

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
  END IF;

  -- No se quita de la lista un pilar que use alguna pieza.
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

DROP TRIGGER IF EXISTS trg_auditoria ON public.mercadeo_parrillas;
CREATE TRIGGER trg_auditoria
  BEFORE INSERT OR UPDATE ON public.mercadeo_parrillas
  FOR EACH ROW EXECUTE FUNCTION public.mercadeo_set_auditoria();
DROP TRIGGER IF EXISTS trg_reglas ON public.mercadeo_parrillas;
CREATE TRIGGER trg_reglas
  BEFORE INSERT OR UPDATE OR DELETE ON public.mercadeo_parrillas
  FOR EACH ROW EXECUTE FUNCTION public.mercadeo_parrillas_reglas();

-- ── Semanas ──
CREATE OR REPLACE FUNCTION public.mercadeo_parrilla_semanas_reglas()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_par mercadeo_parrillas%ROWTYPE;
  v_fin date;
BEGIN
  SELECT * INTO v_par FROM mercadeo_parrillas WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.parrilla_id ELSE NEW.parrilla_id END;
  IF NOT FOUND THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;   -- cascada al borrar la parrilla
    RAISE EXCEPTION 'La parrilla no existe';
  END IF;
  IF v_par.estado = 'cerrada' THEN
    RAISE EXCEPTION 'La parrilla está cerrada: reábrela para cambiar los temas de las semanas';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;

  IF TG_OP = 'UPDATE' AND (NEW.parrilla_id IS DISTINCT FROM OLD.parrilla_id OR NEW.lunes IS DISTINCT FROM OLD.lunes) THEN
    RAISE EXCEPTION 'El tema se cambia, pero no la semana ni la parrilla';
  END IF;
  v_fin := (v_par.mes + interval '1 month' - interval '1 day')::date;
  IF NEW.lunes > v_fin OR NEW.lunes + 6 < v_par.mes THEN
    RAISE EXCEPTION 'La semana no corresponde al mes de la parrilla';
  END IF;
  NEW.tema := btrim(COALESCE(NEW.tema, ''));
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.mercadeo_parrilla_semanas_reglas() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_reglas ON public.mercadeo_parrilla_semanas;
CREATE TRIGGER trg_reglas
  BEFORE INSERT OR UPDATE OR DELETE ON public.mercadeo_parrilla_semanas
  FOR EACH ROW EXECUTE FUNCTION public.mercadeo_parrilla_semanas_reglas();

-- ── Piezas ──
CREATE OR REPLACE FUNCTION public.mercadeo_parrilla_piezas_reglas()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_par    mercadeo_parrillas%ROWTYPE;
  v_nombre text;
  v_pilar  text;
  v_fin    date;
  v_hoy    date := (now() AT TIME ZONE 'America/Bogota')::date;
BEGIN
  SELECT * INTO v_par FROM mercadeo_parrillas WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.parrilla_id ELSE NEW.parrilla_id END;
  IF NOT FOUND THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;   -- cascada al borrar la parrilla
    RAISE EXCEPTION 'La parrilla no existe';
  END IF;
  IF v_par.estado = 'cerrada' THEN
    RAISE EXCEPTION 'La parrilla está cerrada: reábrela para agregar, modificar o eliminar piezas';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;

  IF TG_OP = 'UPDATE' AND NEW.parrilla_id IS DISTINCT FROM OLD.parrilla_id THEN
    RAISE EXCEPTION 'Una pieza no se cambia de parrilla';
  END IF;
  IF TG_OP = 'INSERT' AND (SELECT count(*) FROM mercadeo_parrilla_piezas WHERE parrilla_id = NEW.parrilla_id) >= 200 THEN
    RAISE EXCEPTION 'Una parrilla admite hasta 200 piezas';
  END IF;

  v_fin := (v_par.mes + interval '1 month' - interval '1 day')::date;
  IF NEW.fecha < v_par.mes OR NEW.fecha > v_fin THEN
    RAISE EXCEPTION 'La fecha de la pieza (%) debe estar dentro del mes de la parrilla', to_char(NEW.fecha, 'DD/MM/YYYY');
  END IF;

  NEW.tema := btrim(COALESCE(NEW.tema, ''));
  NEW.formato := btrim(COALESCE(NEW.formato, ''));
  NEW.publico := btrim(COALESCE(NEW.publico, ''));
  NEW.objetivo := btrim(COALESCE(NEW.objetivo, ''));
  NEW.texto := btrim(COALESCE(NEW.texto, ''));
  NEW.pilar := NULLIF(regexp_replace(btrim(COALESCE(NEW.pilar, '')), '\s+', ' ', 'g'), '');
  NEW.link_publicacion := NULLIF(btrim(COALESCE(NEW.link_publicacion, '')), '');
  NEW.redes := mercadeo_parrilla_lista_limpia(NEW.redes);

  -- El pilar sale de la lista de la parrilla (y queda con la escritura de la lista).
  IF NEW.pilar IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.pilar IS DISTINCT FROM OLD.pilar) THEN
    SELECT x INTO v_pilar FROM unnest(v_par.pilares) AS x WHERE lower(x) = lower(NEW.pilar) LIMIT 1;
    IF v_pilar IS NULL THEN
      RAISE EXCEPTION 'El pilar «%» no está en la lista de pilares de la parrilla', NEW.pilar;
    END IF;
    NEW.pilar := v_pilar;
  END IF;

  IF NEW.estado IN ('por_aprobar', 'lista', 'programada', 'publicada') AND NEW.texto = '' THEN
    RAISE EXCEPTION 'Escribe el copy / texto de la pieza antes de pasarla a «%»', mercadeo_parrilla_estado_t(NEW.estado);
  END IF;

  -- Publicación: fecha real (por defecto hoy, nunca futura); quién la marcó y cuándo lo sella la BD.
  IF NEW.estado = 'publicada' THEN
    IF TG_OP = 'INSERT' OR OLD.estado <> 'publicada' THEN
      SELECT COALESCE(NULLIF(nombre, ''), email) INTO v_nombre FROM usuarios_pqrs WHERE id = auth.uid();
      NEW.publicada_fecha := COALESCE(NEW.publicada_fecha, v_hoy);
      NEW.publicada_por := auth.uid();
      NEW.publicada_por_nombre := COALESCE(v_nombre, 'Sistema');
      NEW.publicada_en := now();
    ELSE
      NEW.publicada_fecha := COALESCE(NEW.publicada_fecha, OLD.publicada_fecha);
      NEW.publicada_por := OLD.publicada_por;
      NEW.publicada_por_nombre := OLD.publicada_por_nombre;
      NEW.publicada_en := OLD.publicada_en;
    END IF;
    IF NEW.publicada_fecha > v_hoy THEN
      RAISE EXCEPTION 'La fecha de publicación no puede ser futura';
    END IF;
  ELSE
    NEW.publicada_fecha := NULL; NEW.publicada_por := NULL; NEW.publicada_por_nombre := NULL; NEW.publicada_en := NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.mercadeo_parrilla_piezas_reglas() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_auditoria ON public.mercadeo_parrilla_piezas;
CREATE TRIGGER trg_auditoria
  BEFORE INSERT OR UPDATE ON public.mercadeo_parrilla_piezas
  FOR EACH ROW EXECUTE FUNCTION public.mercadeo_set_auditoria();
DROP TRIGGER IF EXISTS trg_reglas ON public.mercadeo_parrilla_piezas;
CREATE TRIGGER trg_reglas
  BEFORE INSERT OR UPDATE OR DELETE ON public.mercadeo_parrilla_piezas
  FOR EACH ROW EXECUTE FUNCTION public.mercadeo_parrilla_piezas_reglas();

-- ── Archivos ──
CREATE OR REPLACE FUNCTION public.mercadeo_parrilla_adjuntos_reglas()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_parrilla bigint;
  v_estado   text;
  v_nombre   text;
  v_prefijo  text;
BEGIN
  SELECT p.parrilla_id, r.estado INTO v_parrilla, v_estado
    FROM mercadeo_parrilla_piezas p JOIN mercadeo_parrillas r ON r.id = p.parrilla_id
   WHERE p.id = CASE WHEN TG_OP = 'DELETE' THEN OLD.pieza_id ELSE NEW.pieza_id END;
  IF v_parrilla IS NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;   -- cascada al borrar la pieza o la parrilla
    RAISE EXCEPTION 'La pieza no existe';
  END IF;
  IF v_estado = 'cerrada' THEN
    RAISE EXCEPTION 'La parrilla está cerrada: reábrela para agregar o eliminar archivos';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;

  NEW.parrilla_id := v_parrilla;
  v_prefijo := 'parrilla_' || v_parrilla || '/pieza_' || NEW.pieza_id || '/';
  IF left(COALESCE(NEW.storage_path, ''), length(v_prefijo)) <> v_prefijo OR position('..' IN NEW.storage_path) > 0 THEN
    RAISE EXCEPTION 'La ruta del archivo no corresponde a la pieza';
  END IF;
  IF (SELECT count(*) FROM mercadeo_parrilla_adjuntos a WHERE a.pieza_id = NEW.pieza_id) >= 20 THEN
    RAISE EXCEPTION 'Una pieza admite hasta 20 archivos';
  END IF;

  SELECT COALESCE(NULLIF(nombre, ''), email) INTO v_nombre FROM usuarios_pqrs WHERE id = auth.uid();
  NEW.nombre_original := btrim(COALESCE(NEW.nombre_original, ''));
  NEW.subido_por := auth.uid();
  NEW.subido_por_nombre := COALESCE(v_nombre, 'Sistema');
  NEW.creado_en := now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.mercadeo_parrilla_adjuntos_reglas() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_reglas ON public.mercadeo_parrilla_adjuntos;
CREATE TRIGGER trg_reglas
  BEFORE INSERT OR DELETE ON public.mercadeo_parrilla_adjuntos
  FOR EACH ROW EXECUTE FUNCTION public.mercadeo_parrilla_adjuntos_reglas();

-- ── Bitácora: sello de usuario y fecha; un comentario sobre una pieza debe ser de la misma parrilla ──
CREATE OR REPLACE FUNCTION public.mercadeo_parrilla_bitacora_antes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.pieza_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM mercadeo_parrilla_piezas WHERE id = NEW.pieza_id AND parrilla_id = NEW.parrilla_id) THEN
    RAISE EXCEPTION 'La pieza no pertenece a la parrilla';
  END IF;
  NEW.usuario_id := auth.uid();
  SELECT COALESCE(NULLIF(nombre, ''), email) INTO NEW.usuario_nombre FROM usuarios_pqrs WHERE id = auth.uid();
  NEW.usuario_nombre := COALESCE(NEW.usuario_nombre, 'Sistema');
  NEW.detalle := COALESCE(NEW.detalle, '{}'::jsonb);
  IF NEW.tipo = 'comentario' THEN
    NEW.detalle := jsonb_build_object('texto', btrim(COALESCE(NEW.detalle->>'texto', '')));
  END IF;
  NEW.creado_en := now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.mercadeo_parrilla_bitacora_antes() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_antes ON public.mercadeo_parrilla_bitacora;
CREATE TRIGGER trg_antes
  BEFORE INSERT ON public.mercadeo_parrilla_bitacora
  FOR EACH ROW EXECUTE FUNCTION public.mercadeo_parrilla_bitacora_antes();

-- ══════════════ Bitácora automática ══════════════

-- Parrilla: creación, cambio de estado y cambio de datos del encabezado.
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

DROP TRIGGER IF EXISTS trg_bitacora ON public.mercadeo_parrillas;
CREATE TRIGGER trg_bitacora
  AFTER INSERT OR UPDATE ON public.mercadeo_parrillas
  FOR EACH ROW EXECUTE FUNCTION public.mercadeo_parrillas_bitacora();

-- Semanas: cada tema puesto, cambiado o quitado.
CREATE OR REPLACE FUNCTION public.mercadeo_parrilla_semanas_bitacora()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM mercadeo_parrillas WHERE id = OLD.parrilla_id) THEN
      INSERT INTO mercadeo_parrilla_bitacora (parrilla_id, tipo, detalle)
      VALUES (OLD.parrilla_id, 'semana', jsonb_build_object('lunes', OLD.lunes, 'de', OLD.tema, 'a', NULL));
    END IF;
  ELSIF TG_OP = 'INSERT' OR NEW.tema IS DISTINCT FROM OLD.tema THEN
    INSERT INTO mercadeo_parrilla_bitacora (parrilla_id, tipo, detalle)
    VALUES (NEW.parrilla_id, 'semana', jsonb_build_object('lunes', NEW.lunes, 'de', CASE WHEN TG_OP = 'UPDATE' THEN OLD.tema END, 'a', NEW.tema));
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.mercadeo_parrilla_semanas_bitacora() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_bitacora ON public.mercadeo_parrilla_semanas;
CREATE TRIGGER trg_bitacora
  AFTER INSERT OR UPDATE OR DELETE ON public.mercadeo_parrilla_semanas
  FOR EACH ROW EXECUTE FUNCTION public.mercadeo_parrilla_semanas_bitacora();

-- Piezas: creada, cambio de estado, cambio de datos (el objetivo y el copy solo se anotan como «cambió», sin el texto) y eliminada.
CREATE OR REPLACE FUNCTION public.mercadeo_parrilla_piezas_bitacora()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_c   jsonb := '{}'::jsonb;
  v_de  text;
  v_a   text;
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
    VALUES (NEW.parrilla_id, NEW.id, 'pieza_estado', jsonb_build_object('tema', NEW.tema, 'de', OLD.estado, 'a', NEW.estado));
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
  IF NEW.responsable IS DISTINCT FROM OLD.responsable THEN
    SELECT COALESCE(NULLIF(nombre, ''), email) INTO v_de FROM usuarios_pqrs WHERE id = OLD.responsable;
    SELECT COALESCE(NULLIF(nombre, ''), email) INTO v_a FROM usuarios_pqrs WHERE id = NEW.responsable;
    v_c := v_c || jsonb_build_object('responsable', jsonb_build_object('de', v_de, 'a', v_a));
  END IF;
  IF NEW.link_publicacion IS DISTINCT FROM OLD.link_publicacion THEN v_c := v_c || jsonb_build_object('link_publicacion', jsonb_build_object('de', OLD.link_publicacion, 'a', NEW.link_publicacion)); END IF;
  -- La fecha de publicación solo se anota cuando se corrige (al marcar o desmarcar «publicada» ya queda el cambio de estado).
  IF NEW.publicada_fecha IS DISTINCT FROM OLD.publicada_fecha AND NEW.estado = 'publicada' AND OLD.estado = 'publicada' THEN
    v_c := v_c || jsonb_build_object('publicada_fecha', jsonb_build_object('de', OLD.publicada_fecha, 'a', NEW.publicada_fecha));
  END IF;
  IF v_c <> '{}'::jsonb THEN
    INSERT INTO mercadeo_parrilla_bitacora (parrilla_id, pieza_id, tipo, detalle)
    VALUES (NEW.parrilla_id, NEW.id, 'pieza_datos', jsonb_build_object('tema', NEW.tema, 'cambios', v_c));
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.mercadeo_parrilla_piezas_bitacora() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_bitacora ON public.mercadeo_parrilla_piezas;
CREATE TRIGGER trg_bitacora
  AFTER INSERT OR UPDATE OR DELETE ON public.mercadeo_parrilla_piezas
  FOR EACH ROW EXECUTE FUNCTION public.mercadeo_parrilla_piezas_bitacora();

-- Archivos: agregado y eliminado (al borrar la pieza o la parrilla en cascada no se anota cada archivo).
CREATE OR REPLACE FUNCTION public.mercadeo_parrilla_adjuntos_bitacora()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tema text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    SELECT tema INTO v_tema FROM mercadeo_parrilla_piezas WHERE id = OLD.pieza_id;
    IF v_tema IS NOT NULL THEN
      INSERT INTO mercadeo_parrilla_bitacora (parrilla_id, pieza_id, tipo, detalle)
      VALUES (OLD.parrilla_id, OLD.pieza_id, 'adjunto_eliminado',
              jsonb_build_object('nombre', OLD.nombre_original, 'tema', v_tema, 'subido_por', OLD.subido_por_nombre));
    END IF;
  ELSE
    SELECT tema INTO v_tema FROM mercadeo_parrilla_piezas WHERE id = NEW.pieza_id;
    INSERT INTO mercadeo_parrilla_bitacora (parrilla_id, pieza_id, tipo, detalle)
    VALUES (NEW.parrilla_id, NEW.pieza_id, 'adjunto_agregado', jsonb_build_object('nombre', NEW.nombre_original, 'tema', v_tema));
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.mercadeo_parrilla_adjuntos_bitacora() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_bitacora ON public.mercadeo_parrilla_adjuntos;
CREATE TRIGGER trg_bitacora
  AFTER INSERT OR DELETE ON public.mercadeo_parrilla_adjuntos
  FOR EACH ROW EXECUTE FUNCTION public.mercadeo_parrilla_adjuntos_bitacora();

-- ══════════════ RLS ══════════════
ALTER TABLE public.mercadeo_parrillas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mercadeo_parrilla_semanas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mercadeo_parrilla_piezas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mercadeo_parrilla_adjuntos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mercadeo_parrilla_bitacora ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.mercadeo_parrillas, public.mercadeo_parrilla_semanas, public.mercadeo_parrilla_piezas,
  public.mercadeo_parrilla_adjuntos, public.mercadeo_parrilla_bitacora FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.mercadeo_parrillas, public.mercadeo_parrilla_semanas,
  public.mercadeo_parrilla_piezas TO authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.mercadeo_parrilla_adjuntos TO authenticated;   -- sin UPDATE: se borra y se vuelve a subir
GRANT SELECT, INSERT ON TABLE public.mercadeo_parrilla_bitacora TO authenticated;          -- es historial: ni se edita ni se borra

-- Parrillas, semanas y piezas: ve el módulo; escribe quien gestiona Mercadeo.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['mercadeo_parrillas', 'mercadeo_parrilla_semanas', 'mercadeo_parrilla_piezas'] LOOP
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

DROP POLICY IF EXISTS "mercadeo_parrilla_adjuntos_select" ON public.mercadeo_parrilla_adjuntos;
CREATE POLICY "mercadeo_parrilla_adjuntos_select" ON public.mercadeo_parrilla_adjuntos FOR SELECT TO authenticated
  USING ((SELECT public.user_has_module_pqrs('mercadeo')));
DROP POLICY IF EXISTS "mercadeo_parrilla_adjuntos_insert" ON public.mercadeo_parrilla_adjuntos;
CREATE POLICY "mercadeo_parrilla_adjuntos_insert" ON public.mercadeo_parrilla_adjuntos FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.user_can_manage_mercadeo()));
DROP POLICY IF EXISTS "mercadeo_parrilla_adjuntos_delete" ON public.mercadeo_parrilla_adjuntos;
CREATE POLICY "mercadeo_parrilla_adjuntos_delete" ON public.mercadeo_parrilla_adjuntos FOR DELETE TO authenticated
  USING ((SELECT public.user_can_manage_mercadeo()));

-- Bitácora: la ve el módulo; el navegador solo agrega comentarios (lo demás lo escriben los triggers, SECURITY DEFINER).
DROP POLICY IF EXISTS "mercadeo_parrilla_bitacora_select" ON public.mercadeo_parrilla_bitacora;
CREATE POLICY "mercadeo_parrilla_bitacora_select" ON public.mercadeo_parrilla_bitacora FOR SELECT TO authenticated
  USING ((SELECT public.user_has_module_pqrs('mercadeo')));
DROP POLICY IF EXISTS "mercadeo_parrilla_bitacora_insert" ON public.mercadeo_parrilla_bitacora;
CREATE POLICY "mercadeo_parrilla_bitacora_insert" ON public.mercadeo_parrilla_bitacora FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.user_can_manage_mercadeo()) AND tipo = 'comentario');

-- ── Realtime: dos personas del equipo ven los cambios de la otra sin recargar ──
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables
                  WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'mercadeo_parrillas') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.mercadeo_parrillas;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables
                  WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'mercadeo_parrilla_piezas') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.mercadeo_parrilla_piezas;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
