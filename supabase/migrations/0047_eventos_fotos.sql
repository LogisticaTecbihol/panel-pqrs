-- ============================================================
-- Eventos: FOTOGRAFÍAS DE SOPORTE del evento realizado (se agregan al cerrarlo y salen en el PDF)
--
-- Al pulsar «🔒 Cerrar evento» se abre un paso previo donde Mercadeo sube las fotos que prueban que el evento se hizo (montaje,
-- asistentes, material entregado…). Esas fotos se imprimen en el PDF del evento («Registro fotográfico»). También se ven y se
-- agregan desde el paso 7 del modal mientras el evento está Realizado.
--
--  1. Tabla mercadeo_evento_fotos, APARTE de mercadeo_evento_adjuntos a propósito: esa la lee la función puente
--     `solicitud-evento-pedidos` (acción `listar`) y el solicitante de Pedidos la ve; las fotos no salen del panel (pueden mostrar
--     a los asistentes). Mismo bucket privado `mercadeo-adjuntos`, ruta evento_<id>/fotos/<ts>-<n>-<nombre>.
--  2. Reglas (trigger): solo se suben o borran con el evento REALIZADA. Al cerrarlo quedan congeladas (igual que el evento);
--     si el evento vuelve a En preparación, se conservan pero no se tocan hasta que vuelva a Realizada. Quién subió y cuándo lo
--     sella la BD; la ruta debe estar en la carpeta de fotos del evento; solo imágenes JPEG/PNG/WebP de hasta 10 MB (la interfaz
--     las reduce a JPEG de máximo 1600 px antes de subirlas); máximo 30 por evento.
--  3. Bitácora del evento: tipo nuevo 'foto', solo al ELIMINAR una (las altas llevan su propio sello en la fila). El puente de
--     Pedidos filtra la bitácora por tipo, así que no lo ve.
--  4. RLS: el módulo `mercadeo` las ve; sube y borra quien gestiona Mercadeo (user_can_manage_mercadeo(), migración 0043);
--     no hay UPDATE (es evidencia: se borra y se vuelve a subir); anon no entra.
--
-- Los objetos del Storage no los toca la BD: la interfaz borra el archivo después de borrar la fila, y al eliminar el evento
-- borra también los de sus fotos (la fila se va en cascada). Idempotente. Aplicar con apply_migration (MCP) ANTES de publicar el frontend.
-- ============================================================

-- ── 1. Tabla ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.mercadeo_evento_fotos (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  evento_id         bigint NOT NULL REFERENCES public.mercadeo_eventos(id) ON DELETE CASCADE,
  storage_path      text NOT NULL,
  nombre_original   text NOT NULL,
  tipo_mime         text NOT NULL,
  tamano_bytes      bigint NOT NULL,
  ancho             integer,
  alto              integer,
  subido_por        uuid REFERENCES public.usuarios_pqrs(id) ON DELETE SET NULL,
  subido_por_nombre text,
  creado_en         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mercadeo_evento_fotos_nombre_check CHECK (char_length(btrim(nombre_original)) BETWEEN 1 AND 255),
  CONSTRAINT mercadeo_evento_fotos_ruta_check CHECK (char_length(storage_path) BETWEEN 1 AND 500),
  CONSTRAINT mercadeo_evento_fotos_mime_check CHECK (tipo_mime IN ('image/jpeg', 'image/png', 'image/webp')),
  CONSTRAINT mercadeo_evento_fotos_tamano_check CHECK (tamano_bytes > 0 AND tamano_bytes <= 10485760),
  CONSTRAINT mercadeo_evento_fotos_dim_check CHECK ((ancho IS NULL OR ancho BETWEEN 1 AND 20000) AND (alto IS NULL OR alto BETWEEN 1 AND 20000))
);
CREATE INDEX IF NOT EXISTS mercadeo_evento_fotos_evento ON public.mercadeo_evento_fotos (evento_id);
CREATE INDEX IF NOT EXISTS mercadeo_evento_fotos_subido_por ON public.mercadeo_evento_fotos (subido_por);
COMMENT ON TABLE public.mercadeo_evento_fotos IS
  'Fotografías de soporte de un evento realizado (se agregan al cerrarlo). Salen en el PDF del evento; no se exponen a Pedidos.';

-- ── 2. Reglas ────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.mercadeo_evento_fotos_reglas()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_evento  bigint;
  v_estado  text;
  v_nombre  text;
  v_prefijo text;
BEGIN
  v_evento := CASE WHEN TG_OP = 'DELETE' THEN OLD.evento_id ELSE NEW.evento_id END;
  SELECT estado INTO v_estado FROM mercadeo_eventos WHERE id = v_evento;

  -- Si el evento ya no existe, el borrado viene en cascada: se deja pasar.
  IF TG_OP = 'DELETE' AND v_estado IS NULL THEN
    RETURN OLD;
  END IF;
  IF v_estado IS NULL THEN
    RAISE EXCEPTION 'El evento no existe';
  END IF;
  IF v_estado <> 'realizada' THEN
    RAISE EXCEPTION 'Las fotografías del evento solo se agregan o eliminan mientras el evento está Realizado (al cerrarlo quedan fijas)';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  -- La ruta debe estar en la carpeta de fotos del evento (nunca apuntar al archivo de otro evento ni salirse con «..»).
  v_prefijo := 'evento_' || v_evento || '/fotos/';
  IF left(COALESCE(NEW.storage_path, ''), length(v_prefijo)) <> v_prefijo OR position('..' IN NEW.storage_path) > 0 THEN
    RAISE EXCEPTION 'La ruta de la foto no corresponde al evento';
  END IF;

  IF (SELECT count(*) FROM mercadeo_evento_fotos f WHERE f.evento_id = v_evento) >= 30 THEN
    RAISE EXCEPTION 'Un evento admite hasta 30 fotografías';
  END IF;

  SELECT COALESCE(NULLIF(nombre, ''), email) INTO v_nombre FROM usuarios_pqrs WHERE id = auth.uid();
  NEW.nombre_original := btrim(COALESCE(NEW.nombre_original, ''));
  NEW.subido_por := auth.uid();
  NEW.subido_por_nombre := COALESCE(v_nombre, 'Sistema');
  NEW.creado_en := now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.mercadeo_evento_fotos_reglas() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_fotos_reglas ON public.mercadeo_evento_fotos;
CREATE TRIGGER trg_fotos_reglas
  BEFORE INSERT OR DELETE ON public.mercadeo_evento_fotos
  FOR EACH ROW EXECUTE FUNCTION public.mercadeo_evento_fotos_reglas();

-- ── 3. Bitácora ──────────────────────────────────────────────
ALTER TABLE public.mercadeo_evento_bitacora DROP CONSTRAINT IF EXISTS mercadeo_evento_bitacora_tipo_evento_check;
ALTER TABLE public.mercadeo_evento_bitacora ADD CONSTRAINT mercadeo_evento_bitacora_tipo_evento_check CHECK (tipo_evento IN
  ('creacion','cambio_estado','cambio_datos','comentario','respuesta_solicitante','observacion_solicitante',
   'adjunto_agregado','adjunto_eliminado','tarea_creada','actividad','asistente','foto'));

-- Solo se deja constancia de quién ELIMINÓ una foto. Si se está borrando el evento entero (cascada) no se registra: la bitácora también se borra.
CREATE OR REPLACE FUNCTION public.mercadeo_evento_fotos_bitacora()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM mercadeo_eventos WHERE id = OLD.evento_id) THEN
    INSERT INTO mercadeo_evento_bitacora (evento_id, tipo_evento, detalle)
    VALUES (OLD.evento_id, 'foto', jsonb_build_object('accion', 'eliminada', 'nombre', OLD.nombre_original,
                                                      'subida_por', OLD.subido_por_nombre, 'subida_en', OLD.creado_en));
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.mercadeo_evento_fotos_bitacora() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_fotos_bitacora ON public.mercadeo_evento_fotos;
CREATE TRIGGER trg_fotos_bitacora
  AFTER DELETE ON public.mercadeo_evento_fotos
  FOR EACH ROW EXECUTE FUNCTION public.mercadeo_evento_fotos_bitacora();

-- ── 4. RLS ───────────────────────────────────────────────────
ALTER TABLE public.mercadeo_evento_fotos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.mercadeo_evento_fotos FROM anon, authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.mercadeo_evento_fotos TO authenticated;   -- sin UPDATE: es evidencia

DROP POLICY IF EXISTS "mercadeo_evento_fotos_select" ON public.mercadeo_evento_fotos;
CREATE POLICY "mercadeo_evento_fotos_select" ON public.mercadeo_evento_fotos FOR SELECT TO authenticated
  USING ((SELECT public.user_has_module_pqrs('mercadeo')));
DROP POLICY IF EXISTS "mercadeo_evento_fotos_insert" ON public.mercadeo_evento_fotos;
CREATE POLICY "mercadeo_evento_fotos_insert" ON public.mercadeo_evento_fotos FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.user_can_manage_mercadeo()));
DROP POLICY IF EXISTS "mercadeo_evento_fotos_delete" ON public.mercadeo_evento_fotos;
CREATE POLICY "mercadeo_evento_fotos_delete" ON public.mercadeo_evento_fotos FOR DELETE TO authenticated
  USING ((SELECT public.user_can_manage_mercadeo()));

NOTIFY pgrst, 'reload schema';
