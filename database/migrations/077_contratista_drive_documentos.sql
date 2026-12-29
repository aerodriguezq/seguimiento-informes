-- Documentos sueltos leídos directamente de la carpeta de Drive del
-- contratista (contratistas.carpeta_drive) -- cédula, RUT, certificación
-- bancaria -- para quien todavía no tiene ninguna cuenta de cobro vinculada
-- (si ya tiene una, esos mismos documentos se leen por el camino de
-- cuenta_cobro_documentos con general = TRUE, ver 074). Independiente de esa
-- tabla: cuando el contratista por fin tenga una cuenta vinculada a la misma
-- carpeta, fetchDocumentosGenerales prefiere esa copia sobre esta.
CREATE TABLE IF NOT EXISTS contratista_drive_documentos (
  contratista_id BIGINT NOT NULL REFERENCES contratistas(contratista_id) ON DELETE CASCADE,
  file_id TEXT NOT NULL,
  nombre TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  tamano BIGINT,
  modificado TEXT NOT NULL DEFAULT '',
  enlace TEXT NOT NULL DEFAULT '',
  tipo TEXT,
  tipo_manual TEXT,
  texto TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  leido_en TIMESTAMPTZ,
  PRIMARY KEY (contratista_id, file_id)
);
