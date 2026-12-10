-- Observaciones sobre el proceso de contratación de una persona (aparte del
-- texto libre en contratistas.observaciones), cada una con su subsanación
-- (una por observación) y, opcionalmente, los puntos del checklist de
-- documentos a los que se refiere, cada uno con su propia nota.
--
-- subsanada_en NULL = la observación sigue pendiente; con valor = ya se
-- subsanó (subsanacion_texto/subsanacion_autor_email quedan con ese detalle).
CREATE TABLE IF NOT EXISTS contratista_observaciones (
  observacion_id BIGSERIAL PRIMARY KEY,
  contratista_id BIGINT NOT NULL REFERENCES contratistas(contratista_id) ON DELETE CASCADE,
  texto TEXT NOT NULL CHECK (texto <> ''),
  documentos JSONB NOT NULL DEFAULT '[]',
  autor_email TEXT,
  creada_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  subsanacion_texto TEXT,
  subsanacion_autor_email TEXT,
  subsanada_en TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_contratista_observaciones ON contratista_observaciones (contratista_id, creada_en);
