-- La conexión COMPARTIDA de Google (la de Fuentes Drive, que usan
-- Reportes, Alertas, Catálogos, Proyectos, las copias y los barridos) se
-- escogía como "la fila más reciente de toda la tabla". Esa tabla también
-- recibe una fila por cada inicio de sesión normal (Contratación usa la
-- cuenta de cada persona) y, sin revisar sesión, una por cada cuenta de
-- Google que pasara por "Conectar Google Drive" -- así que cualquiera,
-- incluso alguien sin usuario en la app, podía quedar como la cuenta
-- compartida. Desde ahora solo cuenta como compartida una fila marcada
-- aquí, y solo un administrador puede crearla.
ALTER TABLE google_drive_sessions ADD COLUMN IF NOT EXISTS es_compartida BOOLEAN NOT NULL DEFAULT FALSE;

-- Las filas ya guardadas por "Conectar Google Drive" se reconocen porque
-- ese flujo (y solo ese) pide permiso de enviar correo con Gmail. Después
-- de correr esto, revisar en Fuentes Drive que la cuenta conectada sea la
-- esperada; si no, desconectar y volver a conectar como administrador.
UPDATE google_drive_sessions
SET es_compartida = TRUE
WHERE token_json LIKE '%auth/gmail.send%';

CREATE INDEX IF NOT EXISTS google_drive_sessions_compartida_idx
  ON google_drive_sessions (created_at DESC) WHERE es_compartida = TRUE;
