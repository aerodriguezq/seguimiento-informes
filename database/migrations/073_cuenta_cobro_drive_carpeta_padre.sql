-- Cuando el enlace pegado es la carpeta del contratista (con una subcarpeta
-- "Cuenta #N" por cuenta de cobro), suele haber además documentos sueltos en
-- esa misma carpeta -- comunes a todas las cuentas, como la cédula, el RUT o
-- la certificación bancaria -- que no viven dentro de ninguna subcarpeta.
-- Antes no se leían para ninguna cuenta. carpeta_padre_id guarda el id de esa
-- carpeta general para que revisarCarpeta también traiga esos sueltos.
ALTER TABLE cuenta_cobro_drive
  ADD COLUMN IF NOT EXISTS carpeta_padre_id TEXT;
