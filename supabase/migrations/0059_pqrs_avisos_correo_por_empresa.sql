-- ══════════════════════════════════════════════════════════════
-- 0059 · Avisos por correo a los contactos de cada empresa
-- ══════════════════════════════════════════════════════════════
-- Pedido del usuario (2026-12-11): cuando llegue una PQRS o una Encuesta de satisfacción del Google Form de Chía Abagó,
-- avisar por correo a los contactos de esa empresa. Hasta ahora `ingest-formulario` solo avisaba las PQRS, y siempre a la
-- misma lista (secreto `NOTIFY_TEAM_EMAILS`, todas las empresas); las encuestas no avisaban a nadie.
--
-- · Tabla `pqrs_avisos_correo`: una fila por empresa y correo, con qué avisos recibe (PQRS, encuestas o ambos) y si está
--   activo. La lee SOLO `ingest-formulario` (service_role) al registrar cada respuesta del Form. Sirve para cualquier
--   empresa de PQRS: basta agregar filas.
-- · Es aparte de `NOTIFY_TEAM_EMAILS`, que sigue recibiendo todas las PQRS como antes (y ninguna encuesta). Un correo que
--   esté en las dos listas recibe un solo aviso.
-- · Los correos NO van en esta migración (el repositorio es público): se cargan con un INSERT aparte.
-- · Sin pantalla todavía: se administra con SQL. Un admin la puede leer; nadie escribe desde el navegador.

CREATE TABLE IF NOT EXISTS public.pqrs_avisos_correo (
  id               bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  empresa_sigla    text        NOT NULL
                   CHECK (empresa_sigla IN ('PARCELAR', 'GREEN', 'RESO', 'IASO', 'IAS', 'CHIA_ABAGO')),
  -- En minúsculas y sin espacios, para que la misma dirección no se repita escrita distinto.
  correo           text        NOT NULL
                   CHECK (correo = lower(btrim(correo)) AND correo ~ '^[^@[:space:],;<>]+@[^@[:space:],;<>]+\.[^@[:space:],;<>]+$'),
  avisar_pqrs      boolean     NOT NULL DEFAULT true,
  avisar_encuestas boolean     NOT NULL DEFAULT true,
  activo           boolean     NOT NULL DEFAULT true,
  creado_en        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pqrs_avisos_correo_algun_aviso CHECK (avisar_pqrs OR avisar_encuestas),
  CONSTRAINT pqrs_avisos_correo_unico UNIQUE (empresa_sigla, correo)
);

COMMENT ON TABLE public.pqrs_avisos_correo IS
  'Contactos de cada empresa que reciben por correo el aviso de cada PQRS y/o Encuesta de satisfacción nueva del Google Form. '
  'La lee ingest-formulario (service_role); se administra con SQL. Aparte del secreto NOTIFY_TEAM_EMAILS (todas las PQRS).';

ALTER TABLE public.pqrs_avisos_correo ENABLE ROW LEVEL SECURITY;

-- Supabase otorga por defecto todo a anon/authenticated en tablas nuevas de public: aquí solo lee un admin (por RLS).
REVOKE ALL ON TABLE public.pqrs_avisos_correo FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.pqrs_avisos_correo TO authenticated;

DROP POLICY IF EXISTS "pqrs_avisos_correo_select" ON public.pqrs_avisos_correo;
CREATE POLICY "pqrs_avisos_correo_select" ON public.pqrs_avisos_correo
  FOR SELECT TO authenticated
  USING ((select get_user_role_pqrs()) = 'admin');
