-- Documentos de Google Drive de cada cuenta de cobro. Se vincula una carpeta
-- (o un solo archivo) y la app lee cada documento con el OCR de Google para
-- identificar qué es (cuenta de cobro, informe de actividades, planilla...).
--
-- Va en tablas aparte (no como columnas de cuentas_cobro) para que la ventana
-- de Contratación siga funcionando aunque esta migración no se haya corrido.
CREATE TABLE IF NOT EXISTS cuenta_cobro_drive (
  cuenta_id BIGINT PRIMARY KEY REFERENCES cuentas_cobro(cuenta_id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  drive_id TEXT NOT NULL,
  es_carpeta BOOLEAN NOT NULL,
  nombre TEXT NOT NULL DEFAULT '',
  vinculada_por TEXT,
  vinculada_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revisada_en TIMESTAMPTZ
);

-- Un registro por archivo encontrado. tipo NULL = aún sin leer; tipo_manual
-- es la corrección de una persona y manda sobre lo que dijo el OCR.
-- modificado es el modifiedTime de Drive: si cambia, el archivo se vuelve a leer.
CREATE TABLE IF NOT EXISTS cuenta_cobro_documentos (
  cuenta_id BIGINT NOT NULL REFERENCES cuentas_cobro(cuenta_id) ON DELETE CASCADE,
  file_id TEXT NOT NULL,
  nombre TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  tamano BIGINT,
  modificado TEXT NOT NULL DEFAULT '',
  enlace TEXT NOT NULL DEFAULT '',
  tipo TEXT,
  tipo_manual TEXT,
  texto TEXT NOT NULL DEFAULT '',
  cedula_encontrada BOOLEAN,
  error TEXT NOT NULL DEFAULT '',
  leido_en TIMESTAMPTZ,
  PRIMARY KEY (cuenta_id, file_id)
);
