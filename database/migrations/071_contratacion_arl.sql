-- Sección ARL de Contratación: lo necesario para diligenciar la plantilla de
-- afiliación de trabajadores independientes de Positiva
-- (public/plantillas/arl-trabajador-independiente.xlsx). Ver
-- server/contratacion-arl.ts.

-- Lo que pide la plantilla y no está en el resto de la ficha (tipo de
-- documento, fecha de nacimiento, sexo, correo, dirección, municipio de
-- residencia, AFP y, si es distinta a la de la empresa, la actividad
-- económica que define el riesgo). Se llena una vez y sirve para cada
-- afiliación, con cualquier empresa.
ALTER TABLE contratistas ADD COLUMN IF NOT EXISTS datos_arl JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Código de ocupación (hoja CARGO-OCUPACIÓN) por cargo: se pone una vez para
-- "Profesional social" y sirve para todas las personas del proyecto con ese
-- cargo. cargo va normalizado (claveCargo).
CREATE TABLE IF NOT EXISTS contratacion_ocupaciones (
  proyecto_id BIGINT NOT NULL REFERENCES proyectos(proyecto_id) ON DELETE CASCADE,
  cargo TEXT NOT NULL,
  codigo TEXT NOT NULL CHECK (codigo ~ '^[0-9]{3,4}$'),
  actualizado_por TEXT,
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (proyecto_id, cargo)
);

-- Empresas a nombre de las cuales se afilia (la primera, Lintec). Solo un
-- administrador las edita. Los códigos van en config (ver EmpresaArl).
CREATE TABLE IF NOT EXISTS arl_empresas (
  empresa_id BIGSERIAL PRIMARY KEY,
  nombre TEXT NOT NULL CHECK (nombre <> ''),
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  activa BOOLEAN NOT NULL DEFAULT TRUE,
  actualizado_por TEXT,
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Primera empresa contratante (Centro Técnico Linda Rosas Lintec S.A.S.), con
-- el NIT sin dígito de verificación. Los códigos se llenan desde la sección
-- ARL (solo administradores); la plantilla no se descarga sin ellos.
INSERT INTO arl_empresas (nombre, config)
SELECT 'Lintec', '{"tipoDocumento":"NI","nit":"901646211","actividadEconomica":"","actividadCentroTrabajo":"","tipoContrato":null,"naturaleza":null,"subEmpresa":"","suministraTransporte":"N","taxista":"NO"}'::jsonb
WHERE NOT EXISTS (SELECT 1 FROM arl_empresas);

-- Cada vez que una persona sale en una plantilla descargada queda una
-- afiliación "Descargada"; se pasa a "Confirmada" cuando Positiva la acepta
-- (eso marca la ARL en el checklist). Se guarda copia del nombre y el NIT de
-- la empresa para que el historial no cambie si la empresa se edita.
CREATE TABLE IF NOT EXISTS arl_afiliaciones (
  afiliacion_id BIGSERIAL PRIMARY KEY,
  contratista_id BIGINT NOT NULL REFERENCES contratistas(contratista_id) ON DELETE CASCADE,
  empresa_id BIGINT REFERENCES arl_empresas(empresa_id) ON DELETE SET NULL,
  empresa_nombre TEXT NOT NULL,
  nit TEXT NOT NULL,
  actividad_economica TEXT NOT NULL DEFAULT '',
  estado TEXT NOT NULL DEFAULT 'Descargada' CHECK (estado IN ('Descargada', 'Confirmada', 'Anulada')),
  descargada_por TEXT,
  descargada_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  confirmada_por TEXT,
  confirmada_en TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_arl_afiliaciones_contratista ON arl_afiliaciones (contratista_id, descargada_en);
