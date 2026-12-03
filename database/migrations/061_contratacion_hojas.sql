-- Google Sheets (o Excel en Drive) desde el que se importa el personal de
-- cada proyecto. Va aparte de contratacion_proyectos para que el enlace se
-- conserve si la ventana se desactiva y se vuelve a activar.
CREATE TABLE IF NOT EXISTS contratacion_hojas (
  proyecto_id BIGINT PRIMARY KEY REFERENCES proyectos(proyecto_id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  nombre TEXT NOT NULL DEFAULT '',
  leida_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
