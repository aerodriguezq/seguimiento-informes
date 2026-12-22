-- "Aprobación" pasa a ser dos pasos independientes: el del área de ejecución
-- y el del área jurídica (antes era una sola fecha, sin distinguir quién la
-- dio). Lo que ya tenía fecha_aprobacion se copia a las dos columnas nuevas,
-- para que esas cuentas no queden marcadas de repente como incompletas.
-- fecha_aprobacion se deja (sin usar) por si hay que volver atrás.
ALTER TABLE cuentas_cobro ADD COLUMN IF NOT EXISTS fecha_aprobacion_ejecucion DATE;
ALTER TABLE cuentas_cobro ADD COLUMN IF NOT EXISTS fecha_aprobacion_juridica DATE;

UPDATE cuentas_cobro SET fecha_aprobacion_ejecucion = fecha_aprobacion, fecha_aprobacion_juridica = fecha_aprobacion
WHERE fecha_aprobacion IS NOT NULL AND fecha_aprobacion_ejecucion IS NULL AND fecha_aprobacion_juridica IS NULL;
