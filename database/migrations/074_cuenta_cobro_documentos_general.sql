-- Marca los documentos que vienen de la carpeta general del contratista (no
-- de la subcarpeta propia de la cuenta) -- cédula, RUT, certificación
-- bancaria -- para que la pantalla los distinga de los documentos propios de
-- esa cuenta de cobro. Ver carpeta_padre_id en 073.
ALTER TABLE cuenta_cobro_documentos
  ADD COLUMN IF NOT EXISTS general BOOLEAN NOT NULL DEFAULT FALSE;
