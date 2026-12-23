-- Enlace a la carpeta de Drive del contratista (la que tiene sus
-- subcarpetas "Cuenta #N" y los sueltos generales -- cédula, RUT,
-- certificación bancaria), para abrirla desde Datos personales sin tener
-- que ir a buscarla cuenta por cuenta.
ALTER TABLE contratistas
  ADD COLUMN IF NOT EXISTS carpeta_drive TEXT NOT NULL DEFAULT '';
