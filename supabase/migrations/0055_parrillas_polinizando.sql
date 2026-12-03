-- ============================================================
-- Parrillas de contenido: empresa POLINIZANDO
--
-- Pedido del usuario (2026-12-02): en el formulario de nueva parrilla, la opción «Polinizando» en Empresa.
-- Polinizando NO es del holding (sin PQRS, CRM, calendario maestro ni presupuesto) y no entra en Eventos: solo tiene parrillas,
-- sus fichas de producto y la tarea de diseño que nace de una pieza en el Tablero.
--
--  1. mercadeo_parrillas.empresa y mercadeo_productos_ficha.empresa: + POLINIZANDO.
--  2. mercadeo_tareas.empresas: + POLINIZANDO (la tarea de una pieza lleva empresas = {empresa de la parrilla}; sin esto
--     «Crear tarea de diseño en el Tablero» fallaría para Polinizando).
--  3. Nombre legible «Polinizando» en mercadeo_parrilla_empresa_txt (brief y título de la tarea) y en mercadeo_empresa_nombre.
--  mercadeo_eventos NO cambia: un evento de Polinizando sigue sin aceptarse.
--
-- Idempotente. Aplicar con apply_migration (MCP) ANTES de publicar el frontend.
-- ============================================================

ALTER TABLE public.mercadeo_parrillas DROP CONSTRAINT IF EXISTS mercadeo_parrillas_empresa_check;
ALTER TABLE public.mercadeo_parrillas ADD CONSTRAINT mercadeo_parrillas_empresa_check
  CHECK (empresa = ANY (ARRAY['PARCELAR', 'GREEN', 'RESO', 'IASO', 'IAS', 'CHIA_ABAGO', 'TECBIHOL', 'POLINIZANDO']));

ALTER TABLE public.mercadeo_productos_ficha DROP CONSTRAINT IF EXISTS mercadeo_productos_ficha_empresa_check;
ALTER TABLE public.mercadeo_productos_ficha ADD CONSTRAINT mercadeo_productos_ficha_empresa_check
  CHECK (empresa = ANY (ARRAY['PARCELAR', 'GREEN', 'RESO', 'IASO', 'IAS', 'CHIA_ABAGO', 'TECBIHOL', 'POLINIZANDO']));

ALTER TABLE public.mercadeo_tareas DROP CONSTRAINT IF EXISTS mercadeo_tareas_empresas_check;
ALTER TABLE public.mercadeo_tareas ADD CONSTRAINT mercadeo_tareas_empresas_check
  CHECK (cardinality(empresas) >= 1
         AND empresas <@ ARRAY['PARCELAR', 'GREEN', 'RESO', 'IASO', 'IAS', 'CHIA_ABAGO', 'TECBIHOL', 'OTROS', 'POLINIZANDO']);

CREATE OR REPLACE FUNCTION public.mercadeo_parrilla_empresa_txt(p text)
RETURNS text
LANGUAGE sql
IMMUTABLE PARALLEL SAFE
SET search_path TO 'public'
AS $function$
  SELECT CASE p WHEN 'CHIA_ABAGO' THEN 'Chía Abagó' WHEN 'TECBIHOL' THEN 'Tecbihol' WHEN 'POLINIZANDO' THEN 'Polinizando' ELSE p END
$function$;

CREATE OR REPLACE FUNCTION public.mercadeo_empresa_nombre(p_empresa text, p_otra text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $function$
  SELECT CASE p_empresa
    WHEN 'CHIA_ABAGO' THEN 'Chía Abagó'
    WHEN 'TECBIHOL' THEN 'Tecbihol'
    WHEN 'POLINIZANDO' THEN 'Polinizando'
    WHEN 'OTROS' THEN 'Otros: ' || COALESCE(NULLIF(btrim(p_otra), ''), '—')
    ELSE p_empresa END
$function$;

NOTIFY pgrst, 'reload schema';
