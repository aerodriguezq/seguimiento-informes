-- Varias devoluciones por cuenta de cobro. Cada devolución queda con su
-- número, fecha, motivo y la fecha en que se recibió corregida; una vez
-- cerrada (recibida corregida) ya no se modifica.
--
-- Las columnas fecha_devolucion, motivo_devolucion y fecha_recepcion_corregida
-- de cuentas_cobro se conservan como copia de la ÚLTIMA devolución: de ahí
-- leen la tabla, los campos obligatorios por estado y la plantilla de Excel.
CREATE TABLE IF NOT EXISTS cuenta_cobro_devoluciones (
  devolucion_id BIGSERIAL PRIMARY KEY,
  cuenta_id BIGINT NOT NULL REFERENCES cuentas_cobro(cuenta_id) ON DELETE CASCADE,
  numero INTEGER NOT NULL CHECK (numero > 0),
  fecha_devolucion DATE,
  motivo TEXT NOT NULL DEFAULT '',
  fecha_recepcion_corregida DATE,
  creada_por TEXT,
  creada_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (cuenta_id, numero)
);

-- La devolución que ya tenía cada cuenta pasa a ser la No. 1.
INSERT INTO cuenta_cobro_devoluciones (cuenta_id, numero, fecha_devolucion, motivo, fecha_recepcion_corregida, creada_en)
SELECT cc.cuenta_id, 1, cc.fecha_devolucion, cc.motivo_devolucion, cc.fecha_recepcion_corregida, cc.updated_at
FROM cuentas_cobro cc
WHERE (cc.fecha_devolucion IS NOT NULL OR cc.motivo_devolucion <> '' OR cc.fecha_recepcion_corregida IS NOT NULL)
ON CONFLICT (cuenta_id, numero) DO NOTHING;
