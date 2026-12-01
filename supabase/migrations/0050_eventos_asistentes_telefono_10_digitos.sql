-- ============================================================
-- Registro de asistentes: el teléfono tiene exactamente 10 dígitos
--
-- Pedido del usuario (2026-12-01): validar el teléfono de la planilla de asistencia como un número de celular de
-- Colombia: primero «máximo 10 dígitos» y luego «exigir 10 exactos» (desde 2021 los fijos también tienen 10: 601 + el
-- número). Antes solo había un mínimo de 7 dígitos en el navegador y un tope de 40 CARACTERES en la BD
-- (mercadeo_evento_asis_telefono_check, migración 0042); quedaron un celular con 11 dígitos en EV-6 y uno con 9 en EV-5.
-- El teléfono sigue siendo opcional (NULL pasa).
--
-- Se cuentan solo los dígitos: espacios, guiones o paréntesis siguen permitidos (el trigger 0042 ya normaliza los
-- espacios), pero un «+57» delante suma 2 dígitos y no pasa. El navegador (`eventos-asistentes.js`) lo valida antes
-- con un mensaje claro; esto es el respaldo para cualquier escritura directa.
--
-- NOT VALID a propósito: las dos filas que ya existen fuera de la regla (EV-6 con 11 dígitos, EV-5 con 9) no bloquean
-- la migración ni se corrigen solas (no se sabe qué dígito sobra o falta). La regla aplica a todo lo nuevo y a toda
-- edición: al editar a esas personas hay que corregir el teléfono (la pantalla lo marca con ⚠). Cuando ya no quede ninguna, se puede validar con
--   ALTER TABLE public.mercadeo_evento_asistentes VALIDATE CONSTRAINT mercadeo_evento_asis_telefono_digitos_check;
--
-- Requiere 0042. Idempotente.
-- ============================================================

ALTER TABLE public.mercadeo_evento_asistentes DROP CONSTRAINT IF EXISTS mercadeo_evento_asis_telefono_digitos_check;
ALTER TABLE public.mercadeo_evento_asistentes
  ADD CONSTRAINT mercadeo_evento_asis_telefono_digitos_check
  CHECK (telefono IS NULL OR char_length(regexp_replace(telefono, '[^0-9]', '', 'g')) = 10) NOT VALID;
