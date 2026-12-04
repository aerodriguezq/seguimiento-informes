-- Varias observaciones por cuenta de cobro (cada una con autor y fecha) e
-- historial de cambios de la cuenta.
--
-- cuentas_cobro.observaciones se conserva: la app la mantiene como todas las
-- observaciones unidas (una por línea), para la tabla y para exportar/importar
-- la plantilla de Excel.
CREATE TABLE IF NOT EXISTS cuenta_cobro_observaciones (
  observacion_id BIGSERIAL PRIMARY KEY,
  cuenta_id BIGINT NOT NULL REFERENCES cuentas_cobro(cuenta_id) ON DELETE CASCADE,
  texto TEXT NOT NULL CHECK (texto <> ''),
  autor_email TEXT,
  creada_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cuenta_cobro_observaciones ON cuenta_cobro_observaciones (cuenta_id, creada_en);

-- La observación que ya tenía cada cuenta pasa a ser la primera de su lista.
INSERT INTO cuenta_cobro_observaciones (cuenta_id, texto, creada_en)
SELECT cc.cuenta_id, cc.observaciones, cc.updated_at
FROM cuentas_cobro cc
WHERE cc.observaciones <> ''
  AND NOT EXISTS (SELECT 1 FROM cuenta_cobro_observaciones o WHERE o.cuenta_id = cc.cuenta_id);

-- accion: creada, editada, observacion, observacion_eliminada, documentos.
-- cambios: [{campo, antes, despues}] de los datos de la cuenta.
CREATE TABLE IF NOT EXISTS cuenta_cobro_historial (
  historial_id BIGSERIAL PRIMARY KEY,
  cuenta_id BIGINT NOT NULL REFERENCES cuentas_cobro(cuenta_id) ON DELETE CASCADE,
  ocurrido_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  autor_email TEXT,
  accion TEXT NOT NULL,
  detalle TEXT NOT NULL DEFAULT '',
  cambios JSONB NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS idx_cuenta_cobro_historial ON cuenta_cobro_historial (cuenta_id, ocurrido_en);
