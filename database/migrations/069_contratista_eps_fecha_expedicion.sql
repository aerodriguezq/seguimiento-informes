-- EPS y fecha de expedición de la cédula de cada contratista -- se usan
-- para consultar automáticamente su certificado de aportes en los portales
-- de los operadores de PILA (ver server/contratacion-certificados.ts).
ALTER TABLE contratistas
  ADD COLUMN IF NOT EXISTS eps TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS fecha_expedicion_cedula DATE;
