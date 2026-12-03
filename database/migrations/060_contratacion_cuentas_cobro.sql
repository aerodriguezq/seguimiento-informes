-- Seguimiento del personal contratado y de sus cuentas de cobro (plantilla
-- "Seguimiento contratacion (VF).xlsx").
--
-- La ventana se activa por proyecto: una fila en contratacion_proyectos =
-- activa. Va en su propia tabla (no como columna de proyectos) para que
-- /api/projects no dependa de esta migración. Desactivarla solo borra esa
-- fila -- el personal y las cuentas quedan guardados.
CREATE TABLE IF NOT EXISTS contratacion_proyectos (
  proyecto_id BIGINT PRIMARY KEY REFERENCES proyectos(proyecto_id) ON DELETE CASCADE,
  activado_por TEXT,
  activado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Cada persona pertenece a un solo proyecto.
CREATE TABLE IF NOT EXISTS contratistas (
  contratista_id BIGSERIAL PRIMARY KEY,
  proyecto_id BIGINT NOT NULL REFERENCES proyectos(proyecto_id) ON DELETE CASCADE,
  numero INTEGER NOT NULL,
  nombres TEXT NOT NULL,
  apellidos TEXT NOT NULL DEFAULT '',
  cedula TEXT NOT NULL DEFAULT '',
  celular TEXT NOT NULL DEFAULT '',
  celular2 TEXT NOT NULL DEFAULT '',
  cargo TEXT NOT NULL DEFAULT '',
  municipio TEXT NOT NULL DEFAULT '',
  honorarios_mensuales NUMERIC CHECK (honorarios_mensuales >= 0),
  fecha_solicitud_documentos DATE,
  documentos_completos TEXT NOT NULL DEFAULT 'Pendiente' CHECK (documentos_completos IN ('Sí', 'No', 'Pendiente')),
  fecha_solicitud_juridica DATE,
  fecha_recepcion_contrato DATE,
  numero_contrato TEXT NOT NULL DEFAULT '',
  fecha_inicio DATE,
  observaciones TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (proyecto_id, numero)
);
-- La cédula puede faltar (la plantilla llega sin ellas), pero si está no se
-- puede repetir dentro del mismo proyecto.
CREATE UNIQUE INDEX IF NOT EXISTS idx_contratistas_cedula ON contratistas (proyecto_id, cedula) WHERE cedula <> '';

-- Una cuenta de cobro por persona y mes (periodo = primer día del mes).
CREATE TABLE IF NOT EXISTS cuentas_cobro (
  cuenta_id BIGSERIAL PRIMARY KEY,
  contratista_id BIGINT NOT NULL REFERENCES contratistas(contratista_id) ON DELETE CASCADE,
  numero INTEGER NOT NULL,
  periodo DATE NOT NULL CHECK (EXTRACT(DAY FROM periodo) = 1),
  estado TEXT NOT NULL DEFAULT 'Pendiente por radicar' CHECK (estado IN (
    'Pendiente por radicar', 'Recibida', 'En revisión', 'Devuelta con observaciones',
    'Corregida / recibida de nuevo', 'Aprobada', 'Enviada a pago', 'Pagada'
  )),
  fecha_recepcion DATE,
  fecha_devolucion DATE,
  motivo_devolucion TEXT NOT NULL DEFAULT '',
  fecha_recepcion_corregida DATE,
  fecha_aprobacion DATE,
  fecha_envio_pago DATE,
  observaciones TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (contratista_id, numero),
  UNIQUE (contratista_id, periodo)
);
