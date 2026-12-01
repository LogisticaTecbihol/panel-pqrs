-- ============================================================
-- 0046 · Chía Abagó en PQRS y Encuesta de Satisfacción.
--
-- Chía Abagó tiene su propio Google Form «Peticiones, Quejas y Reclamos /
-- Encuestas de satisfacción CHI ABAGO» (creado el 2026-09-02) y hasta ahora el
-- panel solo aceptaba las 5 empresas del holding: un envío de ese Form con el
-- script puente se rechazaba («empresa_sigla inválida»).
--
-- Se usa el MISMO código que ya tiene en Mercadeo/Eventos (migración 0032):
-- 'CHIA_ABAGO'. El folio queda 'PQRS-CHIA_ABAGO-000001'; el guion bajo no
-- rompe el split_part(folio, '-', 3) del consecutivo.
--
-- Lo demás de Mercadeo NO cambia: Chía Abagó sigue siendo una empresa
-- «adicional» allá (sin CRM, presupuesto ni «Todo el holding»).
-- ============================================================

ALTER TABLE public.pqrs
  DROP CONSTRAINT pqrs_empresa_sigla_check,
  ADD CONSTRAINT pqrs_empresa_sigla_check
    CHECK (empresa_sigla IN ('PARCELAR','GREEN','RESO','IASO','IAS','CHIA_ABAGO'));

ALTER TABLE public.encuestas_satisfaccion
  DROP CONSTRAINT encuestas_satisfaccion_empresa_sigla_check,
  ADD CONSTRAINT encuestas_satisfaccion_empresa_sigla_check
    CHECK (empresa_sigla IN ('PARCELAR','GREEN','RESO','IASO','IAS','CHIA_ABAGO'));

-- Misma definición vigente (0005), solo cambia la lista de empresas.
CREATE OR REPLACE FUNCTION public.generar_consecutivo_pqrs(p_empresa_sigla text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_nuevo int;
BEGIN
  IF p_empresa_sigla IS NULL OR p_empresa_sigla NOT IN ('PARCELAR','GREEN','RESO','IASO','IAS','CHIA_ABAGO') THEN
    RAISE EXCEPTION 'Empresa inválida: %', p_empresa_sigla;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('pqrs_consec:' || p_empresa_sigla));

  SELECT COALESCE(MAX(split_part(folio, '-', 3)::int), 0) + 1
    INTO v_nuevo
    FROM pqrs
   WHERE empresa_sigla = p_empresa_sigla
     AND split_part(folio, '-', 3) ~ '^[0-9]+$';

  RETURN 'PQRS-' || p_empresa_sigla || '-' || lpad(v_nuevo::text, 6, '0');
END;
$$;

REVOKE ALL ON FUNCTION public.generar_consecutivo_pqrs(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generar_consecutivo_pqrs(text) TO service_role;

NOTIFY pgrst, 'reload schema';
