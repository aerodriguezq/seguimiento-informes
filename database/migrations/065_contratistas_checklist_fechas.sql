-- Contratistas: checklist, fecha de fin del contrato y liquidación anticipada.
--
-- checklist: afiliación a la ARL, contrato firmado en físico, copia digital
-- del contrato e instructivo entregado. Cada punto marcado guarda quién lo
-- marcó y cuándo; uno sin marcar no aparece:
--   {"arl": {"por": "correo@...", "en": "2026-12-05"}, ...}
--
-- fecha_fin y fecha_liquidacion (si el contrato se liquida antes) sirven para
-- calcular cuántas cuentas de cobro debe tener la persona: una por mes, desde
-- el mes de inicio hasta el de fin (o el de la liquidación).
ALTER TABLE contratistas ADD COLUMN IF NOT EXISTS checklist JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE contratistas ADD COLUMN IF NOT EXISTS fecha_fin DATE;
ALTER TABLE contratistas ADD COLUMN IF NOT EXISTS fecha_liquidacion DATE;
ALTER TABLE contratistas ADD COLUMN IF NOT EXISTS motivo_liquidacion TEXT NOT NULL DEFAULT '';
