-- Varias observaciones por persona sobre su proceso de contratación, cada
-- una con su subsanación (una por observación) y, opcionalmente, los puntos
-- del checklist de documentos a los que se refiere, cada uno con su nota.
--
-- contratistas.observaciones se conserva: la app la mantiene como todas las
-- observaciones unidas (una por línea, con su subsanación si ya la tiene),
-- para la tabla y para exportar/importar la plantilla de Excel.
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

-- La observación de texto libre que ya tenía cada persona pasa a ser la
-- primera de su lista.
INSERT INTO contratista_observaciones (contratista_id, texto, creada_en)
SELECT c.contratista_id, c.observaciones, c.updated_at
FROM contratistas c
WHERE c.observaciones <> ''
  AND NOT EXISTS (SELECT 1 FROM contratista_observaciones o WHERE o.contratista_id = c.contratista_id);
