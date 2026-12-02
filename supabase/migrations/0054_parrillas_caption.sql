-- ============================================================
-- Parrillas de contenido: campo CAPTION de la pieza (texto enriquecido)
--
-- Pedido del usuario (2026-12-02): un campo «Caption» en el formulario de la pieza, aparte del «Copy / texto y elementos interactivos»,
-- con texto enriquecido. En la interfaz es un editor con negrita, cursiva, viñetas y emojis; en la BD se guarda como TEXTO con las
-- mismas marcas del copy (**negrita**, *cursiva*, ***ambas***, «• » al inicio de línea; un asterisco o una barra invertida escritos
-- por la persona van escapados: \* y \\), NO como HTML: así nunca se guarda ni se pinta HTML de otra persona (no hay riesgo de
-- inyectar código), sale igual en el Excel y el PDF, y «Copiar caption» lo entrega sin marcas. La conversión vive en parrillas-lib.js.
--
--  1. mercadeo_parrilla_piezas.caption text NOT NULL DEFAULT '' (hasta 8.000 caracteres con las marcas; la interfaz avisa
--     pasados 2.200 de texto, el límite de Instagram).
--  2. Bitácora: un cambio del caption se anota como «caption» (sin el texto, igual que el copy).
--  3. Brief de la tarea del Tablero (mercadeo_parrilla_brief): agrega «Caption:» sin las marcas.
--
-- Idempotente. Aplicar con apply_migration (MCP) ANTES de publicar el frontend.
-- ============================================================

ALTER TABLE public.mercadeo_parrilla_piezas ADD COLUMN IF NOT EXISTS caption text NOT NULL DEFAULT '';
ALTER TABLE public.mercadeo_parrilla_piezas DROP CONSTRAINT IF EXISTS mercadeo_parrilla_piezas_caption_check;
ALTER TABLE public.mercadeo_parrilla_piezas ADD CONSTRAINT mercadeo_parrilla_piezas_caption_check CHECK (char_length(caption) <= 8000);

-- Bitácora de la pieza: la de 0052 + el caption.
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
$$;
REVOKE ALL ON FUNCTION public.mercadeo_parrilla_piezas_bitacora() FROM PUBLIC, anon, authenticated;

-- Brief de la tarea: el de 0053 + el caption (sin asteriscos).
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
        || E'\nCopy / texto:\n' || COALESCE(NULLIF(z.texto, ''), '(todavía sin copy: ver la pieza en Mercadeo > Parrillas)')
        -- Caption sin las marcas: \\ y \* son una barra y un asterisco escritos por la persona; los demás asteriscos son formato.
        || COALESCE(E'\n\nCaption:\n' || NULLIF(btrim(replace(replace(regexp_replace(
             replace(replace(z.caption, '\\', chr(2)), '\*', chr(1)), '\*+', '', 'g'), chr(1), '*'), chr(2), '\')), ''), '');
  RETURN left(v_txt, 10000);
END;
$$;
REVOKE ALL ON FUNCTION public.mercadeo_parrilla_brief(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mercadeo_parrilla_brief(bigint) TO authenticated;

NOTIFY pgrst, 'reload schema';
