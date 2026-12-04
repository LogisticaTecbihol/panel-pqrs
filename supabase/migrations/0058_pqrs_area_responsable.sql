-- ══════════════════════════════════════════════════════════════
-- 0058 · «Responsable» de una PQRS = área responsable
-- ══════════════════════════════════════════════════════════════
-- Pedido del usuario (2026-12-04): en «Gestión interna» del detalle de una PQRS, el campo «Responsable» ofrece las mismas
-- opciones que la pregunta «Área o servicio relacionado» del Google Form (Producción, Servicio al cliente, Ventas, Estado del
-- producto, Logística, Pos venta, Otro), en vez de una persona del equipo. Empieza vacío («Sin asignar»): lo elige el equipo.
--
-- · Columna nueva `pqrs.area_responsable` con los MISMOS códigos ASCII que `area_relacionada` (lo que eligió el cliente, que
--   sigue igual en «Datos»). `responsable_id` (la persona) se conserva en la BD pero la interfaz ya no la usa; al aplicar esta
--   migración ninguna PQRS tenía persona asignada.
-- · Quién la cambia: la policy `pqrs_update` de siempre (admin / gestor). El trigger `guard_pqrs_datos_remitente` no la
--   protege (no es un dato del remitente), así que el gestor la puede cambiar.
-- · Bitácora: cada cambio deja un evento `asignacion` con `detalle = {campo: 'area_responsable', de, a}`, escrito por el
--   servidor (no por el navegador) a nombre de quien hizo el cambio («Sistema» sin sesión).

ALTER TABLE public.pqrs ADD COLUMN IF NOT EXISTS area_responsable text;

ALTER TABLE public.pqrs DROP CONSTRAINT IF EXISTS pqrs_area_responsable_check;
ALTER TABLE public.pqrs ADD CONSTRAINT pqrs_area_responsable_check CHECK (
  area_responsable IS NULL OR area_responsable = ANY (ARRAY[
    'Produccion', 'Servicio al cliente', 'Ventas', 'Estado del producto', 'Logistica', 'Pos venta', 'Otro'
  ])
);

COMMENT ON COLUMN public.pqrs.area_responsable IS
  'Área responsable de atender la PQRS (las 7 áreas del Google Form, mismos códigos que area_relacionada). NULL = sin asignar. Migración 0058.';

CREATE OR REPLACE FUNCTION public.pqrs_area_responsable_bitacora()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_nombre text;
BEGIN
  IF NEW.area_responsable IS DISTINCT FROM OLD.area_responsable THEN
    SELECT COALESCE(NULLIF(nombre, ''), email) INTO v_nombre FROM usuarios_pqrs WHERE id = auth.uid();
    INSERT INTO pqrs_bitacora (pqrs_id, tipo_evento, usuario_id, usuario_nombre, detalle)
    VALUES (NEW.id, 'asignacion', auth.uid(), COALESCE(v_nombre, 'Sistema'),
            jsonb_build_object('campo', 'area_responsable', 'de', OLD.area_responsable, 'a', NEW.area_responsable));
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.pqrs_area_responsable_bitacora() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_pqrs_area_responsable_bitacora ON public.pqrs;
CREATE TRIGGER trg_pqrs_area_responsable_bitacora
  AFTER UPDATE OF area_responsable ON public.pqrs
  FOR EACH ROW EXECUTE FUNCTION public.pqrs_area_responsable_bitacora();

NOTIFY pgrst, 'reload schema';
