-- Hasta ahora google_drive_sessions solo guardaba la cuenta de Google
-- conectada, sin importar quién (de la app) la conectó -- Contratación
-- usaba "la más reciente de toda la tabla" para todo el mundo, así que
-- quien subía un certificado a Drive terminaba usando la cuenta de Google
-- de la última persona que conectó Drive, no la suya propia.
ALTER TABLE google_drive_sessions ADD COLUMN IF NOT EXISTS app_user_email VARCHAR(320);
