-- Historial de cambios en las fechas de contrato del contratista: fecha de
-- inicio, fecha de fin, liquidación anticipada y su motivo. Sirve para dejar
-- registrado por qué se movió una fecha (prórroga, otrosí, terminación
-- anticipada), quién lo hizo y cuándo. Independiente del historial de las
-- cuentas de cobro (cuenta_cobro_historial).
CREATE TABLE IF NOT EXISTS contratista_historial (
  historial_id BIGSERIAL PRIMARY KEY,
  contratista_id BIGINT NOT NULL REFERENCES contratistas(contratista_id) ON DELETE CASCADE,
  ocurrido_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  autor_email TEXT,
  detalle TEXT NOT NULL DEFAULT '',
  cambios JSONB NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS idx_contratista_historial ON contratista_historial (contratista_id, ocurrido_en);
