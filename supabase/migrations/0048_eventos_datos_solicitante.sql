-- ============================================================
-- Eventos de Pedidos: lo que diligenció el solicitante no lo cambia Mercadeo
--
-- Antes, en un evento llegado desde panel-pedidos (origen = 'panel_pedidos') solo eran inmutables los
-- datos de origen y la fecha de radicación (trg_origen); cualquier usuario que gestiona Mercadeo podía
-- cambiar el resto de lo que escribió el solicitante (nombre, descripción, fecha, lugar, productos,
-- presupuesto...), y el PDF que el solicitante ve en Pedidos lo mostraba como si fuera suyo. Pasó con
-- datos reales (EV-6, EV-7 y EV-9, nov-2026).
--
-- Ahora las secciones 1 a 5 del formato MC-ISO-FO01 (Solicitante, Evento, Objetivos y público,
-- Requerimientos, Presupuesto) de un evento de Pedidos solo las corrige un ADMIN (decisión del usuario
-- del 2026-12-01: tras la aprobación el solicitante ya no puede editar en Pedidos, solo enviar
-- observaciones, y sin esa salida un error de digitación quedaría para siempre). Cada corrección queda
-- en la bitácora del evento (cambio_datos, trg_bitacora).
--
-- Mercadeo sigue gestionando todo lo suyo: estado y motivos, base de datos de asistentes, checklist,
-- fotos, adjuntos, asistentes, comentarios y respuestas al solicitante (otras columnas / tablas).
--
-- Pasan sin restricción: el puente de Pedidos y el SQL de mantenimiento (sin auth.uid()), y los eventos
-- digitados en el panel (origen 'panel_mercadeo').
--
-- El trigger se llama trg_solicitante para dispararse DESPUÉS de trg_reglas (orden alfabético): compara
-- los valores ya normalizados (btrim, desglose...), así que reenviar lo mismo con otro formato no falla.
--
-- Requiere 0031-0047. Idempotente. Aplicar ANTES de publicar el frontend (que ya no envía esos campos
-- para quien no es admin); con el frontend viejo, un no-admin que cambie uno de ellos recibe el error.
-- ============================================================

CREATE OR REPLACE FUNCTION public.mercadeo_eventos_datos_solicitante()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  -- Columna -> etiqueta del formulario (secciones 1 a 5). fecha_radicacion ya la protege trg_origen.
  v_campos constant jsonb := jsonb_build_object(
    'empresa', 'Empresa', 'empresa_otra', 'Nombre de la empresa',
    'solicitante_nombre', 'Nombre del solicitante', 'solicitante_area', 'Departamento / Área',
    'solicitante_correo', 'Correo', 'solicitante_telefono', 'Teléfono',
    'fecha_limite_aprobacion', 'Fecha límite de aprobación',
    'nombre', 'Nombre del evento', 'descripcion', 'Descripción', 'fecha_evento', 'Fecha del evento',
    'hora_inicio', 'Hora de inicio', 'hora_fin', 'Hora de fin', 'modalidad', 'Modalidad',
    'lugar', 'Lugar', 'lugar_municipio', 'Municipio', 'lugar_departamento', 'Departamento',
    'lugar_distribuidor', 'Distribuidor o cliente', 'lugar_distribuidor_nit', 'NIT del distribuidor',
    'lugar_finca', 'Finca', 'plataforma', 'Plataforma',
    'objetivos', 'Objetivos', 'objetivos_otro', 'Otros objetivos', 'productos', 'Productos relacionados',
    'publico_objetivo', 'Público objetivo', 'segmento_demografico', 'Segmento demográfico',
    'segmento_profesional', 'Segmentación', 'nivel_conocimiento', 'Nivel de conocimiento',
    'total_invitados', 'Total de invitados', 'asistentes_presencial', 'Asistentes presenciales',
    'asistentes_virtual', 'Asistentes virtuales',
    'canales', 'Canales', 'canales_otro', 'Otros canales', 'materiales', 'Materiales',
    'materiales_otro', 'Otros materiales', 'logistica', 'Logística', 'logistica_otro', 'Otra logística',
    'presupuesto_estimado', 'Presupuesto estimado', 'total_solicitado', 'Total solicitado',
    'desglose_gastos', 'Desglose de gastos');
  v_old jsonb;
  v_new jsonb;
  v_col text;
  v_cambiados text[] := '{}';
BEGIN
  IF OLD.origen IS DISTINCT FROM 'panel_pedidos' OR auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  IF get_user_role_pqrs() = 'admin' THEN
    RETURN NEW;
  END IF;

  v_old := to_jsonb(OLD);
  v_new := to_jsonb(NEW);
  FOR v_col IN SELECT jsonb_object_keys(v_campos) LOOP
    IF v_old->v_col IS DISTINCT FROM v_new->v_col THEN
      v_cambiados := v_cambiados || (v_campos->>v_col);
    END IF;
  END LOOP;

  -- Sin ERRCODE 42501 a propósito: errMsg() (supabase-client.js) lo cambiaría por «No tienes permiso…» y se
  -- perdería qué campos fueron; como las demás reglas de negocio de los triggers, el texto se muestra tal cual.
  IF cardinality(v_cambiados) > 0 THEN
    RAISE EXCEPTION 'Estos datos los diligenció el solicitante en panel-pedidos y solo un administrador puede corregirlos: %',
      array_to_string(v_cambiados, ', ');
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.mercadeo_eventos_datos_solicitante() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_solicitante ON public.mercadeo_eventos;
CREATE TRIGGER trg_solicitante
  BEFORE UPDATE ON public.mercadeo_eventos
  FOR EACH ROW EXECUTE FUNCTION public.mercadeo_eventos_datos_solicitante();

COMMENT ON FUNCTION public.mercadeo_eventos_datos_solicitante() IS
  'En eventos de origen panel_pedidos, solo un admin (o el puente / SQL sin sesión) cambia lo que diligenció el solicitante (secciones 1 a 5 del formato).';
